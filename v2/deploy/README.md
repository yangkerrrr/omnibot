# Optional host-side automatic deployment

This is a **staged** update to the existing guarded pull deployment. It is not installed by this repository. The production host does not compile Node/Vite or run `docker build`; compilation stays on hosted CI. The trusted `v2` push workflow now builds and tests on GitHub-hosted runners, uploads the Docker archive to an exact-commit GitHub Release, and only then completes green. PRs and manual workflow dispatches may test but cannot publish deploy assets. No self-hosted runner handles PR code.

## Trust boundary

- Only a successful **push** run of `omnibot-v2.yml` for the exact current `v2` head can deploy. A pull request, dispatch, failed run or old SHA cannot approve a release.
- The build job has read-only repository permissions. Only its dependent `publish-image` job receives `contents: write`, after the source scan, npm tests, Docker build and package upload all pass. The release and its asset are SHA-named; reruns may complete a missing asset but cannot overwrite a mismatched one.
- The host reads the public GitHub Actions and Release APIs without a GitHub token. It checks the release tag and target commit, the lightweight tag's actual commit, the GitHub Actions bot author/uploader, GitHub's asset SHA-256 digest, the downloaded bytes, and the loaded Docker image's revision label and `linux/amd64` platform. It never runs code from an arbitrary PR or compiles a Dockerfile. GitHub Release metadata is the provenance authority here; it is not an independent cryptographic attestation. Protect release-write permission as well as the `v2` branch.
- The Docker context excludes `.env`, runtime data, logs, node_modules and generated image archives. The source scanner rejects recognized secrets/runtime files. Public image assets must contain no operational configuration or private data.

## Safe installation sequence

1. **Pause the existing production poll timer before any workflow push.** The currently installed older script still invokes `docker build` and would try the unreliable host compile on a new commit. Preserve the live container and in-flight OAuth sessions until an operator chooses a safe restart window.
2. Review the sanitized public source diff and the mock rollback harness. Install the reviewed new poll script as a root-owned executable, with the same protected config, state directory and Docker access. Do not overwrite live Compose, `.env`, SQLite, old rollback tags or `active.sha`.
3. Push only the authorized workflow/script commit to `v2`, and wait for the **exact SHA's** hosted `verify` and `publish-image` jobs to pass. Confirm the matching public Release asset and its SHA-256 digest. A workflow permission/Release creation failure leaves the old service running and must not be bypassed with a private token on the host.
4. With the timer still paused, run the new poller once under the existing private config and verify image-only Compose parity, consistent SQLite backup, ready `/health`, exact image revision and unchanged data. On failure it restores the old image and checkpoint; fix the blocker before resuming the timer.
5. Resume one timer only after the manual check. A no-op poll on the current SHA must not restart the service. Protect `v2` and Release write access; review retained images, archives and SQLite backups periodically. No automatic pruning occurs.

## What the poller preserves

It retains the existing `flock`, private pending checkpoint, crash recovery, prior image identity, `active.sha`, database-source hash guard, Compose shape comparison, SQLite online backup with integrity check, readiness/image health check and rollback. Only the candidate acquisition changes from a host-side build to a digest-verified CI archive download and `docker load`. The host may clone the exact public source into its private staging directory only for the database-source hash guard; it does not build or execute that source. If GitHub is unavailable, the release is missing/mismatched, the branch advances during download, the image is wrong, or health fails, deployment stops safely.

The example systemd service/timer/config remain templates. They do not enable themselves and must be installed only after the real host's paths, ownership and rollback have been checked.
