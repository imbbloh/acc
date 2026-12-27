#!/usr/bin/env bash
# Updates the cloud watcher to the newest version and restarts it.
# Usage:  curl -fsSL https://raw.githubusercontent.com/imbbloh/acc/main/whatsapp-toolkit/watcher/update.sh | sudo bash
set -euo pipefail
BASE="https://raw.githubusercontent.com/imbbloh/acc/main/whatsapp-toolkit/watcher"
APP=/opt/imb-watcher
curl -fsSL "$BASE/watcher.mjs?t=$(date +%s)" -o /tmp/imb-watcher.mjs
node --check /tmp/imb-watcher.mjs
install -o imbwatch -g imbwatch -m 644 /tmp/imb-watcher.mjs "$APP/watcher.mjs"
# the watcher now updates itself (by commit), so the old fetch-on-restart line is removed – it could bring back a stale copy
sed -i '/^ExecStartPre=/d' /etc/systemd/system/imb-watcher.service
systemctl daemon-reload
systemctl restart imb-watcher
echo "✅ Watcher updated and restarted."
