# Optional host-side automatic deployment

This is a **staged** pull deployment, not an enabled service. It is for a server that can reach GitHub but cannot accept inbound GitHub webhooks. Only the trusted `v2` branch is eligible. A public PR runs hosted CI, never code on the Docker host. Each push runs the full test suite and validates a production Docker build in GitHub Actions. A five-minute host timer can then confirm that exact push SHA passed, independently build the same revision (with tests inside the Dockerfile), and replace only the OmniBot Compose service. Do not point this at `main`, which currently lacks the v2 bot.

## Preconditions before installation

- Review/protect the `v2` branch. Limit direct pushes and require `Verify OmniBot v2` CI before merging. Untrusted PRs must never run on a self-hosted runner. The GitHub Actions workflow uses hosted runners and no deployment credentials.
- Complete a **manual first deployment** of the sanitized v2 source. This script refuses to replace an unlabeled existing image or guess which commit it represents. Configure the protected live `.env` and Docker Compose yourself; do not copy `.env` or SQLite data from Git. If enabling the OAuth join gate later, set its three `JOIN_GATE_*_ID` pins only in that protected env, and test a real registered callback before narrowing channel access.
- Confirm the public GitHub Actions workflow API is reachable, and install `git`, `curl`, `jq`, `flock`, `python3`, Docker and Compose on the host. Give the timer account Docker access only after reviewing the root-equivalent risk. Keep `/etc/omnibot-autodeploy.conf` and the state directory root-owned and private.
- Verify the live Compose service's existing env file, data bind, ports and networks. The script uses an image-only Compose override and compares normalized `docker compose config` before rollout. It never overwrites the live compose, env or database.
- Verify the public-facing HTTPS proxy routes `/health` to the local service, but configure `OMNIBOT_HEALTH_URL` to a loopback HTTP URL. `/health` returns 503 until the Discord bot is ready.
- Before enabling the timer, manually populate the private state directory's `active.sha` with the exact **deployed** commit SHA and `db-source.sha256` with the SHA-256 of that commit's `v2/src/bot/db.ts`. The current image must have matching `org.opencontainers.image.revision` label. Test one dry poll with the same SHA; it should make no change.

## What a run does

1. Hold a local `flock`, read the remote `v2` head and require a **successful push-event** GitHub Actions run for precisely that SHA. No workflow dispatch or PR conclusion qualifies.
2. Clone that exact revision under the private state directory. If the database source file differs from the manually approved baseline, stop for migration review. Recheck branch head before build.
3. Build an immutable SHA-tagged image. The Dockerfile itself builds and runs the complete tests, without mounting production secrets or data.
4. Tag the currently running image for rollback and take a consistent SQLite online backup. Apply only an image override to the existing Compose service. The current env file, data bind, ports and network remain from live Compose.
5. Wait for `/health` to report a ready bot. On failure or interrupted pending rollout, restore the previous image and keep the previous SHA active. Never silently reset the database, delete old images, or prune backups.

This is a polling pipeline, so a successful push can take up to five minutes plus CI/build time to deploy. A changed DB source, failed CI/build/health, inaccessible GitHub, changed Compose configuration or missing checkpoint blocks deployment instead of guessing. Review retained images/backups periodically; no automatic cleanup is performed.

The `.service.example`, `.timer.example` and `.conf.example` files must be adapted and installed manually after the live host is inspected. Install `poll-and-deploy.sh` as a root-owned executable (for example, mode `0700`) at the `ExecStart` path in the service file. No service or timer is enabled by this repository. Keep the existing live source/env/data untouched until the manual first cutover is verified.
