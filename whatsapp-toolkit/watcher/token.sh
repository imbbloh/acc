#!/usr/bin/env bash
# Asks for the GitHub sync token on the server, checks it, and saves it for the watcher. The token is never shown.
[ "$(id -u)" = 0 ] || { echo "Please run with sudo."; exit 1; }
clear
while :; do
  read -rsp $'\n  Paste your GitHub sync token here (Cmd+V), then press Enter.\n  Nothing will show while you paste. That is normal.\n\n  > ' T </dev/tty; echo
  T=$(printf %s "$T" | tr -d '[:space:]')
  [ -n "$T" ] || { echo "  Nothing was pasted. Try again."; continue; }
  N=$(printf 'header = "Authorization: Bearer %s"\n' "$T" | curl -s -K - -A imb-watcher 'https://api.github.com/gists?per_page=100' | grep -c 'whatsapp-toolkit-sync.json' || true)
  [ "$N" -gt 0 ] && break
  echo "  That token did not work. Please copy it again and retry."
done
umask 077; printf 'GH_TOKEN=%s\n' "$T" > /etc/imb-watcher.env; unset T
printf '\n  TOKEN SAVED. You can go back to Claude and say "done".\n\n'
