# GitHub Actions integration

## Verify an installation

1. Commit **installproof.json** to the project you want to verify.
2. Copy [examples/verify-release.yml](../examples/verify-release.yml) into that project's **.github/workflows/** directory.
3. Use **Actions → Verify published installs → Run workflow** and enter a tag that already has public packages. Review the job summary and download the **installproof-report** artifact.

The action requires a Linux runner with Node.js 22 or later and a Docker daemon. The example pins InstallProof to a published commit. Update that pin deliberately when moving to another revision.

| Action input | Default | Behavior |
| --- | --- | --- |
| **expected** | Required | Release version or Git tag to check. |
| **config** | **installproof.json** | Config path relative to the checkout. |
| **fail-on-error** | **true** | Fails the check step when a completed report contains failed routes. Set to **false** to publish the report before setting the job verdict. |

The action exposes **report-dir** and **conclusion** after a report is written. The conclusion is **pass** or **fail**. The workflow should retain reports when a route fails. Use an artifact step with **always()** and a reason to skip upload when **report-dir** is empty.

### Run after automated publishing

The example listens for **release: published**. If a workflow creates your release using the repository **GITHUB_TOKEN**, that event does not start another workflow. Call InstallProof in a later job in the same workflow, or use **workflow_run** after the release workflow finishes. Run the job after all required publishing jobs have completed, especially when the GitHub Release and registry packages publish separately.

AUR and other distribution channels can update independently of GitHub Releases. A manual rerun or scheduled check shows whether the channel has caught up.

## Publish a status page and badge

[examples/release-watch.yml](../examples/release-watch.yml) checks the latest stable GitHub release after publication, daily, and on demand. It uploads the report, deploys GitHub Pages, and then fails the workflow verdict if any route failed.

1. Copy the workflow into your project's **.github/workflows/** directory.
2. In the project's **Settings → Pages**, select **GitHub Actions** as the publishing source.
3. Run **Verify published installs** once after publishing a stable GitHub release.
4. Link the badge to the report in your README:

~~~markdown
[![InstallProof](https://YOUR-OWNER.github.io/YOUR-PROJECT/badge.svg)](https://YOUR-OWNER.github.io/YOUR-PROJECT/)
~~~

For a repository with an existing Pages site, integrate the report into that site's build under a subdirectory and update the badge URL. The standalone workflow deploys its report at the site root.

The report timestamp and expected release identify the last completed deployment. For the runner's trust boundary and report contents, see the [security policy](../SECURITY.md).
