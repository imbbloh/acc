#!/usr/bin/env bash
# Updates the cloud watcher to the newest version and restarts it.
# Usage:  curl -fsSL https://raw.githubusercontent.com/imbbloh/acc/main/whatsapp-toolkit/watcher/update.sh | sudo bash
set -euo pipefail
BASE="https://raw.githubusercontent.com/imbbloh/acc/main/whatsapp-toolkit/watcher"
APP=/opt/imb-watcher
curl -fsSL "$BASE/watcher.mjs?t=$(date +%s)" -o /tmp/imb-watcher.mjs
node --check /tmp/imb-watcher.mjs
install -o imbwatch -g imbwatch -m 644 /tmp/imb-watcher.mjs "$APP/watcher.mjs"
# fetch the newest watcher on every restart, past GitHub's cache
sed -i "s#^ExecStartPre=.*#ExecStartPre=-/bin/sh -c 'curl -fsSL \"$BASE/watcher.mjs?t=\$\$(date +%%s)\" -o $APP/watcher.mjs'#" /etc/systemd/system/imb-watcher.service
systemctl daemon-reload
systemctl restart imb-watcher
echo "✅ Watcher updated and restarted."
