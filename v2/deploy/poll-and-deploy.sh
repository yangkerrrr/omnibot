#!/usr/bin/env bash
# Poll a trusted branch's successful GitHub Actions run, verify its CI-built
# image archive, and replace only the configured Docker Compose service.
# Installation is deliberately manual; this script must never run in PR CI.
set -Eeuo pipefail
umask 077

repo='https://github.com/yangkerrrr/omnibot.git'
branch='v2'
workflow='omnibot-v2.yml'
service='omnibot'
live_compose="${OMNIBOT_LIVE_COMPOSE:?Set absolute live compose path}"
state_dir="${OMNIBOT_DEPLOY_STATE_DIR:?Set absolute private state directory}"
health_url="${OMNIBOT_HEALTH_URL:?Set local health URL}"
[[ "$live_compose" = /* && "$state_dir" = /* && "$health_url" == http://127.0.0.1:* ]] || { echo 'Invalid deploy paths or health URL' >&2; exit 2; }
[[ -f "$live_compose" && -f "$(dirname "$live_compose")/.env" && -d "$(dirname "$live_compose")/data" ]] || { echo 'Live compose, env or data directory missing' >&2; exit 2; }
for cmd in git curl jq docker flock sha256sum python3; do command -v "$cmd" >/dev/null || { echo "Missing $cmd" >&2; exit 2; }; done
mkdir -p "$state_dir/releases" "$state_dir/backups"
chmod 700 "$state_dir" "$state_dir/releases" "$state_dir/backups"
exec 9>"$state_dir/deploy.lock"
flock -n 9 || exit 0

compose() { docker compose -f "$live_compose" -f "$state_dir/image.override.yaml" "$@"; }
write_override() {
  local tag="$1"
  [[ "$tag" =~ ^omnibot-auto:[a-z0-9-]+$ ]] || { echo 'Invalid image tag' >&2; exit 2; }
  printf 'services:\n  %s:\n    image: %s\n' "$service" "$tag" >"$state_dir/image.override.yaml.tmp"
  mv -f "$state_dir/image.override.yaml.tmp" "$state_dir/image.override.yaml"
}
healthy() {
  local expected_image="$1" attempt body running_container running_image
  for ((attempt=0;attempt<30;attempt++)); do
    running_container="$(docker compose -f "$live_compose" ps -q "$service" 2>/dev/null || true)"
    running_image=""
    if [[ -n "$running_container" ]]; then running_image="$(docker inspect -f '{{.Image}}' "$running_container" 2>/dev/null || true)"; fi
    if [[ "$running_image" == "$expected_image" ]]; then
      body="$(curl --silent --fail --show-error --max-time 3 "$health_url" 2>/dev/null || true)"
      if [[ -n "$body" ]] && jq -e '.ok == true and .service == "omnibot"' <<<"$body" >/dev/null 2>&1; then return 0; fi
    fi
    sleep 3
  done
  return 1
}
rollback() {
  local previous_tag="$1" previous_sha="$2" previous_image="$3" restored_image
  echo 'New service failed health check; restoring previous image' >&2
  restored_image="$(docker image inspect -f '{{.Id}}' "$previous_tag")"
  [[ "$restored_image" == "$previous_image" ]] || { echo 'Previous image tag changed; manual intervention required' >&2; exit 1; }
  write_override "$previous_tag"
  compose up -d --no-build --no-deps "$service"
  healthy "$previous_image" || { echo 'Rollback health check FAILED; manual intervention required' >&2; exit 1; }
  # The process can die after updating active.sha but before clearing pending.
  # On retry the pending record, not active.sha, owns the rollback identity.
  printf '%s\n' "$previous_sha" >"$state_dir/active.sha.tmp"
  mv -f "$state_dir/active.sha.tmp" "$state_dir/active.sha"
  rm -f "$state_dir/pending"
  echo 'Previous image restored; new commit not marked active' >&2
}

# A crashed/terminated prior run cannot leave a candidate silently active.
if [[ -f "$state_dir/pending" ]]; then
  read -r interrupted_sha previous_tag previous_sha previous_image <"$state_dir/pending"
  [[ "$interrupted_sha" =~ ^[0-9a-f]{40}$ && "$previous_tag" =~ ^omnibot-auto:[a-z0-9-]+$ && "$previous_sha" =~ ^[0-9a-f]{40}$ && "$previous_image" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo 'Invalid pending checkpoint' >&2; exit 2; }
  rollback "$previous_tag" "$previous_sha" "$previous_image"
  exit 1
fi

[[ -f "$state_dir/active.sha" && -f "$state_dir/db-source.sha256" ]] || { echo 'Manual bootstrap required: active.sha and db-source.sha256' >&2; exit 2; }
active_sha="$(cat "$state_dir/active.sha")"
[[ "$active_sha" =~ ^[0-9a-f]{40}$ ]] || { echo 'Invalid active SHA' >&2; exit 2; }
current_container="$(docker compose -f "$live_compose" ps -q "$service")"
[[ -n "$current_container" ]] || { echo 'Live container missing' >&2; exit 2; }
current_image="$(docker inspect -f '{{.Image}}' "$current_container")"
[[ "$current_image" =~ ^sha256:[0-9a-f]{64}$ ]] || { echo 'Invalid live image identity' >&2; exit 2; }
current_label="$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$current_image")"
[[ "$current_label" == "$active_sha" ]] || { echo 'Live image does not match active checkpoint; manual reconciliation required' >&2; exit 2; }

target_sha="$(git ls-remote "$repo" "refs/heads/$branch" | awk '{print $1}')"
[[ "$target_sha" =~ ^[0-9a-f]{40}$ ]] || { echo 'Cannot verify remote branch SHA' >&2; exit 2; }
[[ "$target_sha" != "$active_sha" ]] || exit 0

# Public GitHub API; no user token or untrusted PR event may approve deployment.
api="https://api.github.com/repos/yangkerrrr/omnibot/actions/workflows/$workflow/runs?branch=$branch&event=push&head_sha=$target_sha&status=success&per_page=10"
ci="$(curl --silent --show-error --fail --max-time 15 -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28' "$api")"
jq -e --arg sha "$target_sha" --arg branch "$branch" '[.workflow_runs[] | select(.head_sha==$sha and .head_branch==$branch and .event=="push" and .status=="completed" and .conclusion=="success")] | length > 0' <<<"$ci" >/dev/null || exit 0

release="$state_dir/releases/$target_sha"
if [[ ! -d "$release/.git" ]]; then
  stage="$(mktemp -d "$state_dir/releases/.stage.XXXXXXXX")"
  git clone --quiet --depth 1 --branch "$branch" --single-branch "$repo" "$stage"
  [[ "$(git -C "$stage" rev-parse HEAD)" == "$target_sha" ]] || { echo 'Branch advanced during clone; retry next poll' >&2; exit 0; }
  mv "$stage" "$release"
fi
[[ "$(git -C "$release" rev-parse HEAD)" == "$target_sha" ]] || { echo 'Release checkout mismatch' >&2; exit 2; }
[[ -f "$release/v2/Dockerfile" && -f "$release/v2/src/bot/db.ts" ]] || { echo 'Missing expected v2 source' >&2; exit 2; }
db_hash="$(sha256sum "$release/v2/src/bot/db.ts" | awk '{print $1}')"
[[ "$db_hash" == "$(cat "$state_dir/db-source.sha256")" ]] || { echo 'Database source changed; manual migration review required' >&2; exit 2; }
[[ "$(git ls-remote "$repo" "refs/heads/$branch" | awk '{print $1}')" == "$target_sha" ]] || { echo 'Branch advanced; retry next poll' >&2; exit 0; }

image_tag="omnibot-auto:$target_sha"
release_tag="omnibot-v2-image-$target_sha"
asset_name="$release_tag.tar.gz"
release_api="https://api.github.com/repos/yangkerrrr/omnibot/releases/tags/$release_tag"
tag_api="https://api.github.com/repos/yangkerrrr/omnibot/git/ref/tags/$release_tag"
release_json="$(curl --silent --show-error --fail --max-time 15 -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28' "$release_api")"
tag_json="$(curl --silent --show-error --fail --max-time 15 -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28' "$tag_api")"
asset_url="https://github.com/yangkerrrr/omnibot/releases/download/$release_tag/$asset_name"
# The release is published only by the trusted push workflow after tests. The
# GitHub asset digest binds the bytes; the tag and image label bind the commit.
jq -e --arg sha "$target_sha" --arg tag "$release_tag" --arg name "$asset_name" --arg url "$asset_url" '
  .tag_name==$tag and .target_commitish==$sha and .draft==false and .prerelease==false and
  .author.login=="github-actions[bot]" and
  ([.assets[] | select(.name==$name)] | length)==1 and
  ([.assets[] | select(.name==$name and .state=="uploaded" and .browser_download_url==$url and
    (.digest | test("^sha256:[0-9a-f]{64}$")) and .uploader.login=="github-actions[bot]")] | length)==1
' <<<"$release_json" >/dev/null || { echo 'Release provenance mismatch' >&2; exit 2; }
jq -e --arg sha "$target_sha" --arg tag "refs/tags/$release_tag" '.ref==$tag and .object.type=="commit" and .object.sha==$sha' <<<"$tag_json" >/dev/null || { echo 'Release tag does not point to trusted commit' >&2; exit 2; }
asset_digest="$(jq -r --arg name "$asset_name" '.assets[] | select(.name==$name) | .digest' <<<"$release_json")"
archive="$release/$asset_name"
if [[ ! -f "$archive" || "sha256:$(sha256sum "$archive" | awk '{print $1}')" != "$asset_digest" ]]; then
  download_tmp="$(mktemp "$release/.image.XXXXXXXX")"
  if ! curl --silent --show-error --fail --location --proto '=https' --proto-redir '=https' --tlsv1.2 --max-time 1800 --retry 3 --retry-delay 2 --output "$download_tmp" "$asset_url"; then
    rm -f -- "$download_tmp"; echo 'CI image download failed; live service unchanged' >&2; exit 1
  fi
  [[ "sha256:$(sha256sum "$download_tmp" | awk '{print $1}')" == "$asset_digest" ]] || { rm -f -- "$download_tmp"; echo 'CI image digest mismatch; live service unchanged' >&2; exit 2; }
  mv -f -- "$download_tmp" "$archive"
fi
[[ "$(git ls-remote "$repo" "refs/heads/$branch" | awk '{print $1}')" == "$target_sha" ]] || { echo 'Branch advanced during image download; retry next poll' >&2; exit 0; }
# Production never executes npm, Vite or a Dockerfile. The archive is loaded
# only after both exact-head CI success and release digest/provenance checks.
docker load --input "$archive" >/dev/null
new_image_id="$(docker image inspect -f '{{.Id}}' "$image_tag")"
new_revision="$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image_tag")"
new_platform="$(docker image inspect -f '{{.Os}}/{{.Architecture}}' "$image_tag")"
[[ "$new_image_id" =~ ^sha256:[0-9a-f]{64}$ && "$new_revision" == "$target_sha" && "$new_platform" == 'linux/amd64' ]] || { echo 'Invalid CI image identity, revision or platform' >&2; exit 2; }

# `docker load` can report success while a containerd layer is not actually
# mountable. Exercise image creation and a tiny compiled-file read in a
# disposable, no-network, read-only container before touching live Compose,
# env, database, or the pending checkpoint. Never run the actual bot here.
preflight_id=''
cleanup_preflight() {
  if [[ -n "$preflight_id" ]]; then docker rm -f "$preflight_id" >/dev/null 2>&1 || true; fi
}
trap cleanup_preflight EXIT
if ! preflight_id="$(docker create --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --entrypoint /usr/local/bin/node "$image_tag" \
  -e 'const fs=require("node:fs"); for(const p of ["/app/dist/index.js","/app/public/index.html"]) fs.accessSync(p,fs.constants.R_OK)')"; then
  echo 'CI image cannot create an isolated container; live service unchanged' >&2; exit 2
fi
[[ "$preflight_id" =~ ^[0-9a-f]{64}$ ]] || { echo 'Invalid preflight container identity' >&2; exit 2; }
if ! docker start --attach "$preflight_id" >/dev/null; then
  echo 'CI image failed isolated compiled-file smoke; live service unchanged' >&2; exit 2
fi
docker rm -f "$preflight_id" >/dev/null
preflight_id=''
trap - EXIT

# Existing live compose remains authoritative for ports, env, data and networks.
old_tag="omnibot-auto:rollback-$active_sha"
docker image tag "$current_image" "$old_tag"
write_override "$image_tag"
base_config="$(docker compose -f "$live_compose" config --format json)"
new_config="$(compose config --format json)"
base_shape="$(jq -Sc --arg s "$service" 'del(.services[$s].image,.services[$s].build)' <<<"$base_config")"
new_shape="$(jq -Sc --arg s "$service" 'del(.services[$s].image,.services[$s].build)' <<<"$new_config")"
[[ "$base_shape" == "$new_shape" ]] || { echo 'Compose override would change more than image; stopped' >&2; exit 2; }

# Consistent online SQLite backup. Keep private and never overwrite live data.
live_db="$(dirname "$live_compose")/data/omnibot.sqlite"
[[ -f "$live_db" ]] || { echo 'Live database missing; stopped' >&2; exit 2; }
backup_tmp="$(mktemp "$state_dir/backups/.pending.XXXXXXXX")"
backup="$state_dir/backups/omnibot-$active_sha-to-$target_sha-${backup_tmp##*.}.sqlite"
if ! python3 - "$live_db" "$backup_tmp" <<'PY'
import sqlite3,sys
source=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True)
dest=sqlite3.connect(sys.argv[2])
try:
    source.backup(dest)
    if dest.execute('PRAGMA integrity_check').fetchall() != [('ok',)]:
        raise RuntimeError('SQLite backup integrity check failed')
finally:
    dest.close()
    source.close()
PY
then rm -f -- "$backup_tmp"; echo 'SQLite backup failed; live service unchanged' >&2; exit 1; fi
[[ -s "$backup_tmp" ]] || { rm -f -- "$backup_tmp"; echo 'SQLite backup is empty; live service unchanged' >&2; exit 1; }
mv -f "$backup_tmp" "$backup"
printf '%s %s %s %s\n' "$target_sha" "$old_tag" "$active_sha" "$current_image" >"$state_dir/pending.tmp"
mv -f "$state_dir/pending.tmp" "$state_dir/pending"

if ! compose up -d --no-build --no-deps "$service" || ! healthy "$new_image_id"; then
  rollback "$old_tag" "$active_sha" "$current_image"
  exit 1
fi
new_container="$(docker compose -f "$live_compose" ps -q "$service")"
new_image="$(docker inspect -f '{{.Image}}' "$new_container")"
[[ "$new_image" == "$new_image_id" ]] || { rollback "$old_tag" "$active_sha" "$current_image"; exit 1; }
printf '%s\n' "$target_sha" >"$state_dir/active.sha.tmp"
mv -f "$state_dir/active.sha.tmp" "$state_dir/active.sha"
rm -f "$state_dir/pending"
echo "Deployed verified commit $target_sha"
