#!/usr/bin/env bash
# Installs the imbbloh WhatsApp Toolkit cloud watcher on Ubuntu 22.04/24.04 (Oracle Cloud A1, Google Cloud e2-micro, …).
# Usage:  curl -fsSL https://raw.githubusercontent.com/imbbloh/acc/main/whatsapp-toolkit/watcher/install.sh | sudo bash
set -euo pipefail
BASE="https://raw.githubusercontent.com/imbbloh/acc/main/whatsapp-toolkit/watcher"
APP=/opt/imb-watcher
[ "$(id -u)" = 0 ] || { echo "Please run with sudo."; exit 1; }

if [ ! -s /etc/imb-watcher.env ]; then
  echo
  read -rsp "Paste your GitHub sync token (the same one the toolkit uses), then press Enter: " TOKEN </dev/tty; echo
  [ -n "$TOKEN" ] || { echo "No token given."; exit 1; }
  umask 077; printf 'GH_TOKEN=%s\n' "$TOKEN" > /etc/imb-watcher.env
fi

echo "==> Installing system packages (a few minutes)…"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates xvfb fonts-noto-color-emoji fonts-noto-cjk
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
timedatectl set-timezone Asia/Singapore || true

echo "==> Installing the watcher…"
id imbwatch >/dev/null 2>&1 || useradd -r -m -d /var/lib/imb-watcher -s /usr/sbin/nologin imbwatch
mkdir -p "$APP"
curl -fsSL "$BASE/watcher.mjs" -o "$APP/watcher.mjs"
cat > "$APP/package.json" <<'EOF'
{ "name": "imb-watcher", "private": true, "type": "module", "dependencies": { "playwright": "^1.49.0" } }
EOF
cd "$APP"
npm install --omit=dev --no-audit --no-fund
export PLAYWRIGHT_BROWSERS_PATH="$APP/browsers"
npx playwright install-deps chromium
npx playwright install chromium
chown -R imbwatch:imbwatch "$APP"

# swap keeps Chromium from being killed when memory runs short (3 GB on 1-GB servers like Google's e2-micro)
MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
SWAP=2G; [ "$MEM_MB" -lt 2000 ] && SWAP=3G
if ! swapon --show | grep -q /swapfile; then
  fallocate -l "$SWAP" /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab || true
fi

cat > /etc/systemd/system/imb-watcher.service <<EOF
[Unit]
Description=imbbloh WhatsApp Toolkit cloud watcher
After=network-online.target
Wants=network-online.target

[Service]
User=imbwatch
EnvironmentFile=/etc/imb-watcher.env
Environment=PLAYWRIGHT_BROWSERS_PATH=$APP/browsers
Environment=DATA_DIR=/var/lib/imb-watcher/profile
Environment=TZ=Asia/Singapore
WorkingDirectory=$APP
# pick up the newest watcher on every (re)start; keep the old one if GitHub can't be reached
ExecStartPre=-/bin/sh -c 'curl -fsSL "$BASE/watcher.mjs?t=\$\$(date +%%s)" -o $APP/watcher.mjs'
ExecStart=/usr/bin/xvfb-run -a -s "-screen 0 1280x900x24" /usr/bin/node $APP/watcher.mjs
Restart=always
RestartSec=20

[Install]
WantedBy=multi-user.target
EOF
# the ExecStartPre download runs as imbwatch, so it must be able to write the file
chown imbwatch:imbwatch "$APP/watcher.mjs"
systemctl daemon-reload
systemctl enable imb-watcher
systemctl restart imb-watcher

echo
echo "✅ Installed. The watcher is starting."
echo "   Next: open your orders page on a laptop – it will show a QR code within a minute."
echo "   On your phone: WhatsApp → Settings → Linked devices → Link a device, and scan it."
echo
echo "   Check on it any time:  sudo systemctl status imb-watcher    |    logs:  sudo journalctl -u imb-watcher -f"
