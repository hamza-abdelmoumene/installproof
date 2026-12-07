#!/usr/bin/env bash
# Executed inside a disposable Linux container.
set -Eeuo pipefail
kind=$1
source=$2
command_name=$3
sha256=$4
shift 4
failure_code=20
trap 'exit "$failure_code"' ERR
export DEBIAN_FRONTEND=noninteractive PIPX_USE_EMOJI=0 LANG=C.UTF-8

ubuntu_packages() {
  apt-get -qq update >&2
  apt-get -qq install --no-install-recommends "$@" >&2
  useradd --create-home --shell /bin/bash proof
}

case "$kind" in
  pipx)
    ubuntu_packages ca-certificates pipx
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
    runuser -u proof -- git clone --depth 1 -- "https://aur.archlinux.org/$source.git" \
      /home/proof/package >&2
    cd /home/proof/package
    runuser -u proof -- makepkg --syncdeps --noconfirm >&2
    package_list=$(runuser -u proof -- makepkg --packagelist)
    mapfile -t packages <<< "$package_list"
    pacman -U --noconfirm -- "${packages[@]}" >&2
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
  binary)
    ubuntu_packages ca-certificates curl
    install -d -m 0755 /opt/installproof
    executable="/opt/installproof/$command_name"
    curl --disable --fail --silent --show-error --location --max-redirs 5 \
      --proto '=https' --proto-redir '=https' --max-filesize 268435456 \
      --output "$executable" -- "$source"
    if [[ -n $sha256 ]]; then
      printf '%s  %s\n' "$sha256" "$executable" | sha256sum --check --status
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
runuser -u proof -- "$executable" "$@" </dev/null
