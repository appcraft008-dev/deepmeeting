#!/usr/bin/env bash
set -euo pipefail
umask 077

# Installed by the VPS admin, outside repository-controlled source directories.
cd /opt/deepmeeting/release
target=$1
case "$target" in
  staging) project=deepmeeting_staging; app=/opt/deepmeeting/staging/app; port=4001; db=staging.db ;;
  production) project=deepmeeting_prod; app=/opt/deepmeeting/production/app; port=4000; db=production.db ;;
  *) exit 2 ;;
esac
if [[ ! "${SSH_ORIGINAL_COMMAND:-}" =~ ^release[[:space:]]([0-9]+)[[:space:]]([0-9]+)[[:space:]]([a-f0-9]{40})$ ]]; then
  echo 'Only a verified release request is accepted.' >&2
  exit 2
fi
run=${BASH_REMATCH[1]} attempt=${BASH_REMATCH[2]} commit=${BASH_REMATCH[3]}
IFS= read -r -t 10 token
[[ "$token" =~ ^[A-Za-z0-9_.-]+$ ]]

exec 9>"$target.lock"
flock -w 120 9
manifest="verified/$commit"
image="deepmeeting:release-$commit"
staging_run=()
if [[ "$target" == production ]]; then
  read -r staged_run staged_image < "$manifest"
  [[ "$staged_run" =~ ^[0-9]+$ ]]
  staging_run=("$staged_run")
  test "$(docker image inspect --format '{{.Id}}' "$image")" = "$staged_image"
  image="$staged_image"
fi
printf '%s\n' "$token" | python3 verify_github.py "$target" "$run" "$attempt" "$commit" "${staging_run[@]}"
test ! -e "$target-$run-$attempt.completed"

if [[ "$target" == staging ]]; then
  source=$(mktemp -d)
  trap 'rm -rf "$source"' EXIT
  # Resolve the source on GitHub so the runner cannot substitute its own archive.
  printf 'header = "Authorization: Bearer %s"\n' "$token" |
    curl --config - --fail --silent --show-error --location --max-time 120 \
      "https://api.github.com/repos/appcraft008-dev/deepmeeting/tarball/$commit" -o "$source/source.tgz"
  mkdir "$source/app"
  python3 - "$source" <<'PY'
import sys, tarfile
from pathlib import Path, PurePosixPath

root = Path(sys.argv[1])
with tarfile.open(root / "source.tgz") as archive:
    members = []
    for member in archive:
        parts = PurePosixPath(member.name).parts
        if not parts or ".." in parts or parts[0] == "/" or not (member.isdir() or member.isfile()):
            raise SystemExit("Unsafe source archive")
        if len(parts) > 1:
            member.name = str(PurePosixPath(*parts[1:]))
            members.append(member)
    archive.extractall(root / "app", members=members)
PY
  docker build -t "$image" "$source/app"
  docker run --rm --network none -e DATABASE_URL=file:/app/data/smoke.db "$image" \
    bash -ec 'mkdir -p data; npx prisma migrate deploy; node --import tsx scripts/staging-preview-smoke.mjs'
fi
unset token

export DEEPMEETING_IMAGE="$image" DEEPMEETING_ENV_FILE="$app/.env"
export DEEPMEETING_DATA_DIR="$app/data" DEEPMEETING_PORT="$port"
compose_files=(-f compose.yaml)
if [[ "$target" == staging ]]; then compose_files+=(-f staging.yaml); fi
compose() { docker compose -p "$project" "${compose_files[@]}" "$@"; }

test -s "$DEEPMEETING_DATA_DIR/$db"
mkdir -p "$app/../backups"
python3 - "$DEEPMEETING_DATA_DIR/$db" "$app/../backups/$db.$run-$attempt" <<'PY'
import sqlite3, sys
from pathlib import Path

with sqlite3.connect(Path(sys.argv[1]).as_uri() + '?mode=ro', uri=True) as source, sqlite3.connect(sys.argv[2]) as backup:
    source.backup(backup)
    if backup.execute("PRAGMA quick_check").fetchone() != ("ok",):
        raise SystemExit("SQLite backup did not pass quick_check")
PY
compose run --rm --no-deps -T migrate </dev/null
compose up -d --no-build web worker </dev/null
curl -fsS --retry 10 --retry-all-errors --retry-delay 2 "http://127.0.0.1:$port/api/health"
compose ps --status running --services | sort | diff -u <(printf 'web\nworker\n') -
if [[ "$target" == staging ]]; then
  mkdir -p verified
  printf '%s %s\n' "$run" "$(docker image inspect --format '{{.Id}}' "$image")" > "$manifest"
  printf '%s\n' "$commit" > /opt/deepmeeting/staging/browser-release.active
fi
touch "$target-$run-$attempt.completed"
printf 'Released %s to %s.\n' "$commit" "$target"
