#!/usr/bin/env bash
set -euo pipefail

URL="http://127.0.0.1:4000/api/health"
STATE_FILE="/tmp/deepmeeting-web-4000.failcount"
THRESHOLD=3

# Curl with short timeout; treat any failure as unhealthy.
if curl -fsS -m 2 "$URL" >/dev/null 2>&1; then
  echo 0 >"$STATE_FILE"
  exit 0
fi

count=0
if [[ -f "$STATE_FILE" ]]; then
  count=$(cat "$STATE_FILE" 2>/dev/null || echo 0)
fi

count=$((count + 1))
echo "$count" >"$STATE_FILE"

ts=$(date "+%Y-%m-%d %H:%M:%S")

echo "[$ts] healthcheck failed ($count/$THRESHOLD): $URL" >&2

if [[ "$count" -lt "$THRESHOLD" ]]; then
  exit 0
fi

echo 0 >"$STATE_FILE"

echo "[$ts] threshold reached; restarting web dev" >&2

# Kill stuck next dev process (if any). launchd KeepAlive will restart it.
pid=""
if pid=$(pgrep -f "/Users/hongyang/Projects/deepmeeting/node_modules/\.bin/next dev -p 4000" | head -n 1); then
  if [[ -n "$pid" ]]; then
    echo "[$ts] killing PID=$pid" >&2
    kill -TERM "$pid" 2>/dev/null || true
    sleep 1
    kill -KILL "$pid" 2>/dev/null || true
  fi
fi
