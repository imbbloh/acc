#!/usr/bin/env bash
# Run in Oracle Cloud Shell: keeps a Pay As You Go account inside the Always Free limits.
# 1) quota: no servers other than the free ARM size (2 OCPU / 12 GB in total), at most 200 GB of disk   2) a $1 budget with an email alert
set -uo pipefail
export SUPPRESS_LABEL_WARNING=True
C="${OCI_TENANCY:?Run this in Oracle Cloud Shell}"
show() { grep -E '"(code|message)"' /tmp/g.err | head -2; }
ST='["zero compute-core quotas in tenancy","set compute-core quota standard-a1-core-count to 2 in tenancy","set compute-core quota standard-a1-core-regional-count to 2 in tenancy","zero compute-memory quotas in tenancy","set compute-memory quota standard-a1-memory-count to 12 in tenancy","set compute-memory quota standard-a1-memory-regional-count to 12 in tenancy","set block-storage quota total-storage-gb to 200 in tenancy"]'
Q=$(oci limits quota list -c "$C" --name stay-free 2>/dev/null | jq -r '.data[0].id // empty')
if [ -n "$Q" ]; then oci limits quota update --quota-id "$Q" --statements "$ST" --force >/dev/null 2>/tmp/g.err && echo "cap: ok (updated)" || { echo "cap: FAILED"; show; }
else oci limits quota create -c "$C" --name stay-free --description "Keep this account inside the Always Free limits" --statements "$ST" >/dev/null 2>/tmp/g.err && echo "cap: ok" || { echo "cap: FAILED"; show; }; fi
MAIL="${1:-$(oci iam user get --user-id "${OCI_CS_USER_OCID:-x}" 2>/dev/null | jq -r '.data.email // empty')}"
B=$(oci budgets budget budget list -c "$C" 2>/dev/null | jq -r '[.data[]? | select(."display-name"=="stay-free")][0].id // empty')
if [ -z "$B" ]; then B=$(oci budgets budget budget create -c "$C" --display-name stay-free --amount 1 --reset-period MONTHLY --target-type COMPARTMENT --targets "[\"$C\"]" 2>/tmp/g.err | jq -r '.data.id // empty'); fi
if [ -n "$B" ]; then echo "budget: ok"
  if [ "$(oci budgets budget alert-rule list --budget-id "$B" 2>/dev/null | jq -r '.data|length' 2>/dev/null || echo 0)" -gt 0 ] 2>/dev/null; then echo "alert: ok (already there)"
  elif [ -z "$MAIL" ]; then echo "alert: no email address found"
  else oci budgets budget alert-rule create --budget-id "$B" --display-name one-cent --type ACTUAL --threshold 1 --threshold-type PERCENTAGE --recipients "$MAIL" --message "Oracle has started charging for something. Check Billing > Cost Analysis." >/dev/null 2>/tmp/g.err && echo "alert: ok, goes to your Oracle email" || { echo "alert: FAILED"; show; }; fi
else echo "budget: FAILED"; show; fi
