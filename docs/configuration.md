# Configuration reference

Run **installproof init** in your project to generate a starting file.

Use an InstallProof JSON file with a project name and one to twelve routes. InstallProof defaults to **installproof.json** in the working directory. Pass **--config** to select a different file.

## Set up a route

| Field | Use |
| --- | --- |
| **id** | Required. Unique lowercase slug, up to 40 characters, starting with a letter. Use lowercase letters, digits, and hyphens. |
| **kind** | Required. One of **pipx**, **npm**, **cargo**, **aur**, **binary**, or **appimage**. |
| **source** | Required. Public package name (PyPI, npm, crates.io, or AUR package base) or, for **binary** and **appimage**, a public HTTPS download URL. In a URL, **{tag}** becomes the expected tag and **{version}** the tag without its leading **v**. |
| **command** | Required. Executable name installed by the route. Use the command name without a directory. |
| **versionArgs** | Optional. Argument array. Defaults to **["--version"]**. An empty array runs the command without arguments. |
| **versionStream** | Optional. Select **stdout** (default) or **stderr**. |
| **versionPattern** | Optional. JavaScript regex matched against the full trimmed output. Include a named capture group **(?<version>...)**. The default accepts a bare version or single-line output ending in a version. |
| **timeoutSeconds** | Optional. 1 to 1,800 seconds per route. Defaults to 1,200 for cargo, 900 for AUR, and 360 otherwise. Downloading the container image does not count. |
| **archiveMember** | Required when a binary route downloads a **.tar.gz**, **.tgz**, **.tar.xz**, or **.zip**. Exact file path as **tar -tf** or **unzip -l** lists it. |
| **aurDepends** | Optional for AUR routes. AUR packages to build and install first, in order, for a PKGBUILD whose dependencies are not all in Arch's official repositories. |
| **systemPackages** | Optional for every kind except AUR. Debian or Ubuntu packages to install first, such as **["libgl1"]** for an AppImage that expects a desktop's graphics libraries. |
| **sha256** | Optional for binary and AppImage routes. A 64-character hexadecimal SHA-256 digest of the downloaded file. For archives, hash the archive itself. |

Use a separate route for each package users can install. The registry and AUR adapters request the current package rather than pinning it to the expected version, so an older published package appears as a mismatch.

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

For AUR, set **kind** to **aur** and **source** to the AUR package base. The adapter installs the build dependencies available in Arch's official repositories. List any that exist only in the AUR in **aurDepends**, dependencies of dependencies first:

~~~json
{
  "id": "aur",
  "kind": "aur",
  "source": "your-aur-package",
  "command": "your-cli",
  "aurDepends": ["python-only-in-the-aur"]
}
~~~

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

Only the named member is streamed into the executable file. If **tar -tf** lists **./bin/your-cli**, use that spelling. For a raw executable URL, omit **archiveMember**. The version probe needs to run headlessly inside the container.

### AppImage

~~~json
{
  "id": "appimage",
  "kind": "appimage",
  "source": "https://github.com/YOUR-OWNER/YOUR-PROJECT/releases/download/{tag}/your-app-{version}-x86_64.AppImage",
  "command": "your-app",
  "systemPackages": ["libgl1", "libegl1"]
}
~~~

The image unpacks itself, since containers have no FUSE. It must answer its version command without a display.

## Wait for a release to spread

Registries take a few minutes to serve a new version, and the AUR waits for you. **check --wait 20m** repeats the routes that did not verify once a minute, for up to that long, and stops as soon as they all do. Routes that fail for another reason, such as a version command that crashes, are not retried. A route that needed more than one attempt says so in the report.

## Interpret a result

| Result | What to check |
| --- | --- |
| **Passed** | The installed command returned the expected version. |
| **Version mismatch** | Check which release the registry or distribution channel currently serves, and whether the executable embeds that version. |
| **Install failed** | Check the package name, artifact URL, archive member, checksum, or build dependencies. |
| **Probe failed** | Check the executable name, arguments, selected output stream, and version pattern. |
| **Timed out** | Check network access and build time, then adjust the route timeout if needed. |
| **Runner error** | Check daemon access, the container image, and its package repositories. |

Reports also come as **junit.xml** for CI systems that display test results.

Use **check --verbose** to read the end of each install log. Public reports include the parsed observed version and route outcome. Installer stdout and stderr stay out of the reports.
