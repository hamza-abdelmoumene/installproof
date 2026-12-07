# InstallProof

**Check what users actually install after you publish a release.**

InstallProof is a CLI and GitHub Action for release verification. It starts a clean container for each install route, runs the installed executable, and compares its version with the release tag. Each check produces a browser report you can publish alongside your release.

| Install route | Expected | Observed | Result |
| --- | --- | --- | --- |
| PyPI via pipx | v1.4.0 | 1.4.0 | Passed |
| Arch AUR | v1.4.0 | 1.3.2 | Version mismatch |
| GitHub release binary | v1.4.0 | Unavailable | Probe failed |

The table illustrates the report format. Generate the standalone HTML demo from this checkout:

~~~sh
node src/cli.js demo
~~~

Open `installproof-report/index.html`. Each check also emits `report.json`, `badge.svg`, and `summary.md`. No accounts or services are required to run the tool locally.

## Verify a release

You need **Node.js 22 or later** and access to a Docker daemon that can run `linux/amd64` containers. The CLI has no npm runtime dependencies.

1. Copy [examples/installproof.json](examples/installproof.json) to `installproof.json`.
2. Replace the example project and package names with your own. Delete any routes you do not distribute.
3. Run the check after your release is published.

~~~sh
node src/cli.js validate --expected v1.4.0
node src/cli.js check --expected v1.4.0
~~~

Check the actual download location in each route. The pipx and AUR routes install the current public package without pinning it to the expected version. The binary route can substitute `{tag}` in its URL. A leading lowercase `v` is ignored when versions are compared. Prerelease suffixes and build metadata participate in the comparison.

| Channel | Source | Environment |
| --- | --- | --- |
| `pipx` | Public PyPI distribution name | Ubuntu 24.04, using pipx |
| `aur` | Public AUR package base | Arch Linux, using makepkg and pacman |
| `binary` | Public HTTPS URL to a raw Linux amd64 executable or a `.tar.gz` containing one | Ubuntu 24.04 |

AUR packages can use dependencies available from Arch's official repositories. Release archives use an explicitly selected member. This release supports public, non-interactive CLI installers.

### Route settings

| Key | Required | Meaning |
| --- | --- | --- |
| `id`, `kind` | Yes | Unique route identifier and channel from the list above. |
| `source` | Yes | Package name or release asset URL. |
| `command` | Yes | Bare executable name provided by the package. |
| `versionArgs` | No | Arguments to pass to the executable. Defaults to `["--version"]`. |
| `versionStream` | No | Stream for version output. Defaults to `stdout`. Set `stderr` for CLIs that print their version there. |
| `versionPattern` | No | JavaScript regex matched against the complete trimmed version output. Include a named capture `(?<version>...)`. Defaults to a version alone or a one-line name followed by the version. |
| `timeoutSeconds` | No | Time budget per route, including the container startup. Defaults to 360, or 900 for AUR builds. |
| `sha256` | No | 64-character digest of the downloaded asset. A digest mismatch fails installation. |
| `archiveMember` | For `.tar.gz` | The literal member path listed by `tar -tzf`. InstallProof streams only that member into the executable file. |

Exit code `0` means every route verified. Code `1` means at least one route failed and a report was written. Code `2` indicates invalid configuration or a setup error. Pass `--verbose` to inspect the end of each installer log locally. Public reports contain the parsed version and an outcome description, with raw installer logs excluded.

For a compressed GitHub release, use a route like this:

~~~json
{
  "id": "linux",
  "kind": "binary",
  "source": "https://github.com/OWNER/REPO/releases/download/{tag}/your-cli-linux-amd64.tar.gz",
  "archiveMember": "bin/your-cli",
  "command": "your-cli"
}
~~~

## Run on GitHub Actions

Use a Linux runner with Node.js 22 or later. Commit your `installproof.json`, update `OWNER` to the InstallProof repository owner, and reference a published InstallProof tag or commit SHA.

~~~yaml
- uses: actions/checkout@v6
  with:
    persist-credentials: false
- uses: actions/setup-node@v6
  with:
    node-version: 22
- name: Verify install routes
  id: installproof
  uses: OWNER/installproof@v0.1.0
  with:
    expected: v1.4.0
- uses: actions/upload-artifact@v4
  if: always() && steps.installproof.outputs.report-dir != ''
  with:
    name: installproof-report
    path: ${{ steps.installproof.outputs.report-dir }}
~~~

With `fail-on-error: 'false'`, a completed check writes the `conclusion` output and lets subsequent steps publish the report even when a route fails. Configuration and infrastructure errors still fail the action. The action also writes a table to the workflow summary.

### Publish a status page and badge

[The release-watch workflow](examples/release-watch.yml) checks the latest stable GitHub release when you publish, daily, and on demand. It uploads the reports, deploys the status page to GitHub Pages, and marks the workflow red after the report has been published if a route failed to verify.

Copy the example into `.github/workflows/release-watch.yml`, update `OWNER`, and set the Pages source to **GitHub Actions**. This example owns the Pages site output. If you already publish a site from the same repository, merge the report files into that site's existing deployment under a subdirectory.

~~~markdown
[![InstallProof](https://YOUR-OWNER.github.io/YOUR-REPO/badge.svg)](https://YOUR-OWNER.github.io/YOUR-REPO/)
~~~

The badge reflects the last completed published check. The linked report shows the checked release and timestamp.

## Development

~~~sh
npm test
bash -n src/probe.sh
npm pack --dry-run
~~~

The CI workflow runs the test suite on Node.js 22 and 24. Its manual live mode exercises real PyPI and GitHub Release installations. To verify your own AUR route, point the CLI at your package and run it with Docker.

Run probes only against packages and release files you trust, preferably on a disposable runner. They execute downloaded code with network access. The Docker invocation passes no checkout mount or GitHub credentials. AUR builds can use container-local package manager privileges for dependency installation.

### AI-assisted development

InstallProof was built from scratch through an AI-assisted workflow, commonly called *vibe coding*. Codex helped design the project and generated the implementation, tests, and documentation. Review the source and run the automated checks before publishing changes.

## License

[MIT](LICENSE)
