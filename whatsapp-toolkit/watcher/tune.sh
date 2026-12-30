#!/usr/bin/env bash
# Makes a 1 GB server cope better with WhatsApp Web. Safe to run again.
# Undo: sudo systemctl disable --now imb-zram; sudo rm /etc/sysctl.d/90-imb.conf; sudo systemctl enable --now multipathd snapd networkd-dispatcher google-osconfig-agent
set -euo pipefail
# 1. compressed swap in memory (used first; the swap file on the slow disk stays as the last resort)
cat > /etc/systemd/system/imb-zram.service <<'U'
[Unit]
Description=Compressed swap in memory for the WhatsApp watcher
Before=imb-watcher.service
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/sh -c 'modprobe zram num_devices=1; echo 1 > /sys/block/zram0/reset; echo lz4 > /sys/block/zram0/comp_algorithm || true; echo 1100M > /sys/block/zram0/disksize; mkswap /dev/zram0; swapon -p 100 /dev/zram0'
ExecStop=/bin/sh -c 'swapoff /dev/zram0; echo 1 > /sys/block/zram0/reset'
[Install]
WantedBy=multi-user.target
U
printf 'vm.swappiness=150\nvm.page-cluster=0\nvm.watermark_scale_factor=50\n' > /etc/sysctl.d/90-imb.conf
sysctl -q -p /etc/sysctl.d/90-imb.conf
systemctl daemon-reload
swapon --show=NAME --noheadings | grep -q zram0 || systemctl enable --now imb-zram
systemctl enable imb-zram 2>/dev/null || true
# 2. background services this server doesn't use
for s in multipathd.socket multipathd snapd.socket snapd networkd-dispatcher google-osconfig-agent; do systemctl disable --now "$s" >/dev/null 2>&1 || true; done
echo "tuned:"; swapon --show; free -m
