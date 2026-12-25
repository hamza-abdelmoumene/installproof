# Changelog

This project follows [Semantic Versioning](https://semver.org).

## [0.2.0] - 2026-12-25

### Added

- **npm**, **crates.io**, and **AppImage** routes.
- **`installproof init`** writes the configuration, and with `--workflow` the GitHub workflow, from what your project already publishes.
- **`--wait`** keeps rechecking routes while a registry or the AUR catches up with a release.
- **Check history**: the report shows how each route did over the last 30 checks. `--history` can read the copy published on GitHub Pages, so a static status page keeps its own memory.
- `aurDepends` for AUR packages that need other AUR packages, and `systemPackages` for everything else.
- `--jobs` to check routes in parallel and `--only` to check some of them.
- `.tar.xz`, `.tgz`, and `.zip` release archives, and `{version}` in download URLs.
- JUnit output, and a dark theme for the report.
- An AUR package: `yay -S installproof`.

### Changed

- `--expected` defaults to the latest git tag. In the action it defaults to the release or tag that triggered the run, then to the latest release.
- Container images are fetched before a route's timer starts, so a slow download no longer reads as a package timing out.

### Fixed

- AUR packages without compiled code failed to install, because makepkg lists a debug package it never builds.
- A missing configuration file printed a raw filesystem error.

## [0.1.0] - 2026-12-09

Initial release: PyPI, AUR, and release-binary checks, HTML and JSON reports, a status badge, and a GitHub Action.

[0.2.0]: https://github.com/hamza-abdelmoumene/installproof/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/hamza-abdelmoumene/installproof/releases/tag/v0.1.0
