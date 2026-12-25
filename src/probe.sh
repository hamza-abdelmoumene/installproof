#!/usr/bin/env bash
# Executed inside a disposable Linux container.
set -Eeuo pipefail
kind=$1
source=$2
command_name=$3
sha256=$4
version_stream=$5
archive_member=$6
# Validated, space-separated names: AUR dependencies or distribution packages.
read -r -a extras <<< "$7"
shift 7
failure_code=23
trap 'exit "$failure_code"' ERR
export DEBIAN_FRONTEND=noninteractive PIPX_USE_EMOJI=0 LANG=C.UTF-8 NO_COLOR=1

debian_packages() {
  if (( $# )); then
    apt-get -qq update >&2
    apt-get -qq install --no-install-recommends "$@" >&2
  fi
  useradd --create-home --shell /bin/bash proof
}

download() {
  curl --disable --fail --silent --show-error --location --max-redirs 5 \
    --proto '=https' --proto-redir '=https' --max-filesize 536870912 \
    --retry 3 --retry-connrefused --output "$1" -- "$source"
  if [[ -n $sha256 ]]; then
    failure_code=24
    printf '%s  %s\n' "$sha256" "$1" | sha256sum --check --status
  fi
}

# Build an AUR package as a normal user and install what it produced. Leaves the
# built files in the global array "packages".
aur_install() {
  runuser -u proof -- git clone --depth 1 -- "https://aur.archlinux.org/$1.git" \
    "/home/proof/$1" >&2
  cd "/home/proof/$1"
  runuser -u proof -- makepkg --syncdeps --noconfirm >&2
  local list file
  list=$(runuser -u proof -- makepkg --packagelist)
  packages=()
  while IFS= read -r file; do
    # The list also names a -debug package that is only built for compiled code.
    if [[ -f $file ]]; then packages+=("$file"); fi
  done <<< "$list"
  (( ${#packages[@]} ))
  pacman -U --noconfirm -- "${packages[@]}" >&2
}

case "$kind" in
  pipx)
    debian_packages ca-certificates pipx "${extras[@]}"
    failure_code=20
    runuser -u proof -- env PIPX_HOME=/home/proof/venvs PIPX_BIN_DIR=/home/proof/bin \
      PIP_NO_INPUT=1 PIP_DISABLE_PIP_VERSION_CHECK=1 \
      pipx install "$source" >&2
    executable="/home/proof/bin/$command_name"
    ;;
  aur)
    pacman -Syu --needed --noconfirm git sudo >&2
    useradd --create-home --shell /bin/bash proof
    install -m 0440 /dev/null /etc/sudoers.d/installproof
    printf '%s\n' 'proof ALL=(root) NOPASSWD: /usr/bin/pacman' > /etc/sudoers.d/installproof
    for dependency in "${extras[@]}"; do
      failure_code=26
      aur_install "$dependency"
    done
    failure_code=20
    aur_install "$source"
    failure_code=21
    executable=$(type -P -- "$command_name")
    owner=$(pacman -Qoq -- "$executable")
    matched=false
    for package in "${packages[@]}"; do
      if [[ $(pacman -Qpq -- "$package") == "$owner" ]]; then
        matched=true
        break
      fi
    done
    [[ $matched == true ]]
    ;;
  npm)
    debian_packages "${extras[@]}"
    failure_code=20
    npm install --global --no-audit --no-fund --no-update-notifier --prefix /opt/installproof \
      -- "$source@latest" >&2
    executable="/opt/installproof/bin/$command_name"
    ;;
  cargo)
    debian_packages "${extras[@]}"
    failure_code=20
    cargo install --quiet --root /opt/installproof -- "$source" >&2
    executable="/opt/installproof/bin/$command_name"
    ;;
  appimage)
    debian_packages ca-certificates curl "${extras[@]}"
    install -d -m 0755 /opt/installproof
    failure_code=20
    executable="/opt/installproof/$command_name"
    download "$executable"
    chmod 0755 -- "$executable"
    # Containers have no FUSE; the AppImage runtime can unpack itself instead.
    export APPIMAGE_EXTRACT_AND_RUN=1
    ;;
  binary)
    tools=(ca-certificates curl)
    case "$source" in
      *.tar.xz) tools+=(xz-utils) ;;
      *.zip) tools+=(unzip) ;;
    esac
    debian_packages "${tools[@]}" "${extras[@]}"
    install -d -m 0755 /opt/installproof
    failure_code=20
    executable="/opt/installproof/$command_name"
    download=$(mktemp)
    download "$download"
    if [[ -n $archive_member ]]; then
      failure_code=25
      (
        ulimit -f 262144
        if [[ $source == *.zip ]]; then
          unzip -p "$download" "$archive_member" > "$executable"
        else
          tar --extract --auto-compress --to-stdout --occurrence=1 --no-wildcards \
            --file="$download" -- "$archive_member" > "$executable"
        fi
        [[ -s $executable ]]
      )
    else
      failure_code=20
      mv -- "$download" "$executable"
    fi
    chmod 0755 -- "$executable"
    ;;
  *)
    exit 20
    ;;
esac

failure_code=21
[[ -x $executable ]]
failure_code=22
cd /home/proof
if [[ $version_stream == stderr ]]; then
  runuser -u proof -- "$executable" "$@" </dev/null 3>&1 1>&2 2>&3 3>&-
else
  runuser -u proof -- "$executable" "$@" </dev/null
fi
