#!/usr/bin/env bash
# On the Google server, as root.   Step 1: oracle-try.sh key      makes the keys here and publishes only the PUBLIC half for step 2 (oracle-bot.sh)
#                                  Step 3: oracle-try.sh start <tenancy id> <user id>      starts trying every 3 minutes
#                                  oracle-try.sh remove      stops it and deletes the keys
set -euo pipefail
D=/var/lib/oracle-try; A=/opt/oracle-try; SRC="${SRC:-https://raw.githubusercontent.com/imbbloh/acc/main/whatsapp-toolkit/watcher}"
set -a; . /etc/imb-watcher.env; set +a
api() { curl -fsS -H "Authorization: Bearer $GH_TOKEN" -H 'Accept: application/vnd.github+json' "$@"; }
gist() { api 'https://api.github.com/gists?per_page=100' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const g=JSON.parse(s).find(x=>x.files["watcher-health.txt"]);console.log(g?g.id:"")})'; }
case "${1:-}" in
key)
  id oracletry >/dev/null 2>&1 || useradd -r -d $D -s /usr/sbin/nologin oracletry
  install -d -m 700 -o oracletry -g oracletry $D
  [ -s $D/api.pem ] || openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out $D/api.pem 2>/dev/null
  [ -s $D/ssh ] || ssh-keygen -q -t rsa -b 3072 -N '' -C google-server -f $D/ssh
  chown -R oracletry:oracletry $D; chmod 600 $D/api.pem $D/ssh
  G=$(gist); [ -n "$G" ] || { echo "report not found"; exit 1; }
  openssl pkey -in $D/api.pem -pubout | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.stringify({files:{"oracle-public-key.txt":{content:s}}})))' | api -X PATCH -d @- "https://api.github.com/gists/$G" >/dev/null
  echo "KEY READY $(openssl pkey -in $D/api.pem -pubout -outform DER | md5sum | cut -c1-8)";;
start)
  T="$2"; U="$3"; echo "check: $(printf %s "$T" | sha256sum | cut -c1-8) $(printf %s "$U" | sha256sum | cut -c1-8)"
  [ -z "${4:-}" ] || [ "$4" = "$(printf %s "$T$U" | sha256sum | cut -c1-8)" ] || { echo "IDS DO NOT MATCH"; exit 1; }
  G=$(gist); printf '{"tenancy":"%s","user":"%s","region":"ap-singapore-1","gist":"%s"}' "$T" "$U" "$G" > $D/config.json
  mkdir -p $A; curl -fsSL "$SRC/oracle-try.mjs" -o $A/oracle-try.mjs
  chown -R oracletry:oracletry $D; chmod 600 $D/config.json
  cat > /etc/systemd/system/oracle-try.service <<U1
[Unit]
Description=One try at the free Oracle server
After=network-online.target
ConditionPathExists=!$D/done
[Service]
Type=oneshot
User=oracletry
EnvironmentFile=/etc/imb-watcher.env
ExecStart=/usr/bin/node $A/oracle-try.mjs
TimeoutStartSec=170
Nice=10
MemoryMax=300M
ProtectSystem=strict
ReadWritePaths=$D
PrivateTmp=true
NoNewPrivileges=true
U1
  cat > /etc/systemd/system/oracle-try.timer <<U2
[Unit]
Description=Try for the free Oracle server every 3 minutes
[Timer]
OnBootSec=2min
OnUnitActiveSec=3min
[Install]
WantedBy=timers.target
U2
  systemctl daemon-reload; systemctl start oracle-try.service || true; systemctl enable --now oracle-try.timer 2>/dev/null
  journalctl -u oracle-try.service -n 4 --no-pager -o cat; systemctl is-active oracle-try.timer;;
remove)
  systemctl disable --now oracle-try.timer || true; rm -f /etc/systemd/system/oracle-try.*; systemctl daemon-reload; rm -rf $A $D; echo removed;;
*) echo "use: key | start <tenancy> <user> [check] | remove"; exit 1;;
esac
