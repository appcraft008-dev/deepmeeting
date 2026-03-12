#!/usr/bin/env bash
set -euo pipefail

WEB_PLIST="$HOME/Library/LaunchAgents/com.deepmeeting.web-dev.plist"
WD_PLIST="$HOME/Library/LaunchAgents/com.deepmeeting.web-watchdog.plist"
WORKER_PLIST="$HOME/Library/LaunchAgents/com.deepmeeting.worker.plist"

HEALTH_URL="http://127.0.0.1:4000/api/health"

echo "=== launchd jobs ==="
launchctl list 2>/dev/null | egrep "com\\.deepmeeting\\.(web-dev|web-watchdog|worker)" || echo "(none)"

echo

echo "=== web health ($HEALTH_URL) ==="
if curl -fsS -m 2 "$HEALTH_URL"; then
  echo
  echo "health: OK"
else
  echo "health: FAIL"
fi

echo

echo "=== log tails (last 40 lines) ==="
for f in \
  "/Users/hongyang/Projects/deepmeeting/data/logs/web-dev.out.log" \
  "/Users/hongyang/Projects/deepmeeting/data/logs/web-dev.err.log" \
  "/Users/hongyang/Projects/deepmeeting/data/logs/web-watchdog.out.log" \
  "/Users/hongyang/Projects/deepmeeting/data/logs/web-watchdog.err.log" \
  "/Users/hongyang/Projects/deepmeeting/data/logs/worker.out.log" \
  "/Users/hongyang/Projects/deepmeeting/data/logs/worker.err.log" \
; do
  echo "--- $f ---"
  if [[ -f "$f" ]]; then
    tail -n 40 "$f" || true
  else
    echo "(missing)"
  fi
done

echo

echo "=== launch agent files ==="
for p in "$WEB_PLIST" "$WD_PLIST" "$WORKER_PLIST"; do
  if [[ -f "$p" ]]; then
    echo "OK: $p"
  else
    echo "MISSING: $p"
  fi
done
