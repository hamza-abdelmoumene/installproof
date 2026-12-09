# Configuration reference

Use an InstallProof JSON file with a project name and one to twelve routes. InstallProof defaults to **installproof.json** in the working directory. Pass **--config** to select a different file.

## Set up a route

| Field | Use |
| --- | --- |
| **id** | Required. Unique lowercase slug, up to 40 characters, starting with a letter. Use lowercase letters, digits, and hyphens. |
| **kind** | Required. One of **pipx**, **aur**, or **binary**. |
| **source** | Required. Public PyPI distribution name, AUR package base, or public HTTPS download URL, depending on the kind. |
| **command** | Required. Executable name installed by the route. Use the command name without a directory. |
| **versionArgs** | Optional. Argument array. Defaults to **["--version"]**. An empty array runs the command without arguments. |
| **versionStream** | Optional. Select **stdout** (default) or **stderr**. |
| **versionPattern** | Optional. JavaScript regex matched against the full trimmed output. Include a named capture group **(?<version>...)**. The default accepts a bare version or single-line output ending in a version. |
| **timeoutSeconds** | Optional. 1 to 1,800 seconds per route, including container startup. Defaults to 360 for pipx and binary, 900 for AUR. |
| **archiveMember** | Required for a **.tar.gz** binary route. Exact file path from **tar -tzf**. |
| **sha256** | Optional for binary routes. A 64-character hexadecimal SHA-256 digest of the downloaded file. For archives, hash the archive itself. |

Use a separate route for each package users can install. The pipx and AUR adapters request the current package rather than pinning it to the expected version, so an older published package appears as a mismatch.

### Public package

~~~json
{
  "project": "Example CLI",
  "routes": [
    {
      "id": "pypi",
      "kind": "pipx",
      "source": "your-pypi-package",
      "command": "your-cli"
    }
  ]
}
~~~

For AUR, set **kind** to **aur** and **source** to the AUR package base. The adapter installs the build dependencies available in Arch's official repositories. A PKGBUILD that requires another AUR package needs a separate verification environment.

### Version output with extra text

If **your-cli version** prints **your-cli 1.4.0 (stable)** to stderr, add these properties to its route:

~~~json
{
  "versionArgs": ["version"],
  "versionStream": "stderr",
  "versionPattern": "your-cli (?<version>[0-9.]+) \\(stable\\)"
}
~~~

The comparison ignores one leading lowercase **v**. It treats prerelease suffixes and build metadata as part of the version. Use a plain expected tag such as **v1.4.0** or **2.0.0-rc.1**. Supply the tag exactly as it appears in a download path if your binary URL uses **{tag}**.

### Release tarball

~~~json
{
  "id": "linux-amd64",
  "kind": "binary",
  "source": "https://github.com/YOUR-OWNER/YOUR-PROJECT/releases/download/{tag}/your-cli-linux-amd64.tar.gz",
  "archiveMember": "bin/your-cli",
  "command": "your-cli"
}
~~~

Only the named member is streamed into the executable file. If **tar -tzf** lists **./bin/your-cli**, use that spelling. For a raw executable URL, omit **archiveMember**. The version probe needs to run headlessly inside the container.

## Interpret a result

| Result | What to check |
| --- | --- |
| **Passed** | The installed command returned the expected version. |
| **Version mismatch** | Check which release the registry or distribution channel currently serves, and whether the executable embeds that version. |
| **Install failed** | Check the package name, artifact URL, archive member, checksum, or build dependencies. |
| **Probe failed** | Check the executable name, arguments, selected output stream, and version pattern. |
| **Timed out** | Check network access and build time, then adjust the route timeout if needed. |
| **Runner error** | Check daemon access, the container image, and its package repositories. |

Use **check --verbose** to read the end of each install log. Public reports include the parsed observed version and route outcome. Installer stdout and stderr stay out of the reports.
