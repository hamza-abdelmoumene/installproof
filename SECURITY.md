# Security policy

## Report a vulnerability

Use **Report a vulnerability** on [InstallProof's Security advisories page](https://github.com/hamza-abdelmoumene/installproof/security/advisories) when private reporting is available. If the button is unavailable, open a public issue titled **Security contact request** and leave the technical details and affected data out of the issue.

Report the InstallProof commit or tag, how you ran it (local CLI or GitHub Action), which adapter was involved, and the impact you observed. Redact credentials, private URLs, and sensitive logs before sharing them privately.

## Execution model

InstallProof downloads and executes package installers and binaries in fresh Linux containers. The npm and cargo adapters install as root inside their container. The AUR adapter builds the selected PKGBUILD, and any **aurDepends**, as a non-root user and permits the build account to invoke the container's package manager for supported dependencies. The containers have network access. The Docker invocation does not mount the repository or Docker socket into the probe and does not pass workflow credentials to it.

Run checks against packages you trust on a disposable runner. Use release, schedule, or maintainer-dispatched workflows with read-only repository permissions. Keep install configurations from untrusted pull requests out of workflows that can access credentials or publishing permissions, and pin the InstallProof action to a reviewed commit.

## Published reports

HTML and JSON reports contain the project name, release tag, route IDs, observed versions, and status details. A **--history** source is treated as untrusted: only known fields and statuses are kept. The reports exclude raw installer logs, source URLs, and command arguments. The local CLI's **--verbose** flag prints the end of each installer log, so review those logs before sharing them.

A passing check confirms that an installed command reported the expected version in the test environment. It does not audit the package or attest to its provenance. For a specific binary asset, set **sha256** from a trusted digest to verify the downloaded bytes before execution.
