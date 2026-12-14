#!/bin/bash
# Keeps the live site's AI worker (`pnpm worker:hosted`) running on this Mac with a macOS launch agent:
# it starts when you log in, restarts if it stops, and keeps the Mac awake while it runs (caffeinate).
# The Mac still has to be on, logged in and plugged in. Run only one copy for the live site (one Mac).
#
#   bash scripts/hosted-worker-agent.sh install     # start now and at every login
#   bash scripts/hosted-worker-agent.sh status      # running or not, and the last log lines
#   bash scripts/hosted-worker-agent.sh logs        # follow the log
#   bash scripts/hosted-worker-agent.sh uninstall   # stop it and stop starting it at login
set -euo pipefail

LABEL="app.clothseeker.worker-hosted"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs/clothseeker"
LOG="$LOG_DIR/worker-hosted.log"
PROJECT="$(cd "$(dirname "$0")/.." && pwd)"
DOMAIN="gui/$(id -u)"

case "${1:-status}" in
  install)
    PNPM="$(command -v pnpm)" || { echo "pnpm wasn't found on PATH" >&2; exit 1; }
    [ -f "$PROJECT/.env.hosted.nosync" ] || { echo "$PROJECT/.env.hosted.nosync is missing (the live site's settings)" >&2; exit 1; }
    mkdir -p "$LOG_DIR" "$(dirname "$PLIST")"
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/caffeinate</string><string>-is</string>
    <string>$PNPM</string><string>worker:hosted</string>
  </array>
  <key>WorkingDirectory</key><string>$PROJECT</string>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$(dirname "$PNPM"):/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    launchctl bootstrap "$DOMAIN" "$PLIST"
    echo "Installed: the live worker runs now and at every login. Log: $LOG"
    ;;
  uninstall)
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"
    echo "Uninstalled: the live worker is stopped and won't start at login."
    ;;
  status)
    if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
      launchctl print "$DOMAIN/$LABEL" | grep -E "^\s*(state|pid|last exit code) =" || true
    else
      echo "Not installed."
    fi
    [ -f "$LOG" ] && { echo "--- last log lines:"; tail -5 "$LOG"; } || true
    ;;
  logs)
    tail -f "$LOG"
    ;;
  *)
    echo "usage: bash scripts/hosted-worker-agent.sh install|status|logs|uninstall" >&2
    exit 2
    ;;
esac
