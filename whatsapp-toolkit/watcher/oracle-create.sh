#!/usr/bin/env bash
# Run in Oracle Cloud Shell: creates the free "wa-watcher" server (Always Free ARM, 1 OCPU / 6 GB) with its own network.
# Safe to run again: it re-uses what already exists. Keeps trying while Oracle is out of free ARM capacity.
set -uo pipefail
export SUPPRESS_LABEL_WARNING=True
C="${OCI_TENANCY:?Run this in Oracle Cloud Shell}"; N=wa-watcher; KEY=~/.ssh/wa-watcher
q() { oci "$@" 2>/tmp/oci.err; }
first() { local v; v=$(q "$@" --raw-output); case "$v" in ocid1.*) echo "$v";; esac; }      # only a real Oracle ID counts
val() { local v; v=$(q "$@" --raw-output); [ "$v" = null ] && v=; echo "$v"; }
need() { [ -n "$1" ] || { echo "Stopped: could not create the $2"; tail -c 600 /tmp/oci.err; exit 1; }; }

mkdir -p ~/.ssh; [ -f "$KEY" ] || ssh-keygen -q -t rsa -b 3072 -N '' -C wa-watcher -f "$KEY"; [ -s "$KEY.pub" ] || { echo "Stopped: could not create the access key"; exit 1; }; chmod 600 "$KEY"; echo "key ok"

VCN=$(first network vcn list -c "$C" --display-name "$N" --query 'data[0].id')
[ -n "$VCN" ] || VCN=$(first network vcn create -c "$C" --display-name "$N" --cidr-blocks '["10.0.0.0/16"]' --wait-for-state AVAILABLE --query 'data.id'); need "$VCN" network
IGW=$(first network internet-gateway list -c "$C" --vcn-id "$VCN" --query 'data[0].id')
[ -n "$IGW" ] || IGW=$(first network internet-gateway create -c "$C" --vcn-id "$VCN" --is-enabled true --display-name "$N" --wait-for-state AVAILABLE --query 'data.id'); need "$IGW" "internet gateway"
RT=$(first network vcn get --vcn-id "$VCN" --query 'data."default-route-table-id"')
q network route-table update --rt-id "$RT" --force --route-rules "[{\"destination\":\"0.0.0.0/0\",\"destinationType\":\"CIDR_BLOCK\",\"networkEntityId\":\"$IGW\"}]" >/dev/null || need "" route
SUB=$(first network subnet list -c "$C" --vcn-id "$VCN" --query 'data[0].id')
[ -n "$SUB" ] || SUB=$(first network subnet create -c "$C" --vcn-id "$VCN" --display-name "$N" --cidr-block 10.0.0.0/24 --wait-for-state AVAILABLE --query 'data.id'); need "$SUB" subnet
echo "network ok"

IMG=$(first compute image list -c "$C" --operating-system 'Canonical Ubuntu' --operating-system-version 24.04 --shape VM.Standard.A1.Flex --sort-by TIMECREATED --sort-order DESC --query 'data[0].id'); need "$IMG" "system image"
mapfile -t ADS < <(q iam availability-domain list -c "$C" | jq -r '.data[].name')

find_vm() { q compute instance list -c "$C" --display-name "$N" | jq -r '[.data[]? | select(."lifecycle-state" | IN("RUNNING","PROVISIONING","STARTING"))][0].id // empty'; }
VM=$(find_vm); n=0
while [ -z "$VM" ]; do
  for AD in "${ADS[@]}"; do
    n=$((n+1))
    VM=$(first --no-retry compute instance launch -c "$C" --availability-domain "$AD" --shape VM.Standard.A1.Flex --shape-config '{"ocpus":1,"memoryInGBs":6}' \
      --image-id "$IMG" --subnet-id "$SUB" --assign-public-ip true --display-name "$N" --ssh-authorized-keys-file "$KEY.pub" --query 'data.id')
    [ -n "$VM" ] && break
    if grep -qiE 'out of (host )?capacity|TooManyRequests|InternalError|QuotaExceeded|timed out' /tmp/oci.err; then echo "$(TZ=Asia/Singapore date +%H:%M:%S) try $n: $(grep -oiE 'out of (host )?capacity|TooManyRequests|InternalError|QuotaExceeded|timed out' /tmp/oci.err | head -1) - next try in 2 min"
    else echo "Stopped:"; tail -c 900 /tmp/oci.err; exit 1; fi
  done
  [ -n "$VM" ] || { sleep 120; VM=$(find_vm); }
done
echo "server created, waiting for it to start"
for i in $(seq 40); do [ "$(val compute instance get --instance-id "$VM" --query 'data."lifecycle-state"')" = RUNNING ] && break; sleep 8; done
IP=$(val compute instance list-vnics --instance-id "$VM" --query 'data[0]."public-ip"')
echo "$IP" > ~/wa-watcher.ip
printf 'Host wa\n  HostName %s\n  User ubuntu\n  IdentityFile %s\n  StrictHostKeyChecking accept-new\n  ServerAliveInterval 30\n' "$IP" "$KEY" > ~/.ssh/config; chmod 600 ~/.ssh/config
echo "READY. Connect with:  ssh wa"
