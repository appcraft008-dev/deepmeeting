#!/usr/bin/env bash
set -euo pipefail

WEB_PLIST="$HOME/Library/LaunchAgents/com.deepmeeting.web-dev.plist"
WD_PLIST="$HOME/Library/LaunchAgents/com.deepmeeting.web-watchdog.plist"
WORKER_PLIST="$HOME/Library/LaunchAgents/com.deepmeeting.worker.plist"

HEALTH_URL="http://127.0.0.1:4000/api/health"

unload_if_loaded() {
  local plist="$1"
  launchctl unload -w "$plist" 2>/dev/null || true
}

load_required() {
  local plist="$1"
  if [[ ! -f "$plist" ]]; then
    echo "Missing plist: $plist" >&2
    exit 1
  fi
  launchctl load -w "$plist"
}

echo "Unloading jobs (best-effort)..."
unload_if_loaded "$WD_PLIST"
unload_if_loaded "$WEB_PLIST"
unload_if_loaded "$WORKER_PLIST"

sleep 1

echo "Loading jobs..."
load_required "$WEB_PLIST"
load_required "$WD_PLIST"
load_required "$WORKER_PLIST"

echo "Waiting for web health..."
for i in {1..20}; do
  if curl -fsS -m 2 "$HEALTH_URL" >/dev/null 2>&1; then
    echo "OK: web healthy ($HEALTH_URL)"
    exit 0
  fi
  sleep 0.5
  echo "...retry $i"
done

echo "FAIL: web still unhealthy after restart" >&2
exit 2
