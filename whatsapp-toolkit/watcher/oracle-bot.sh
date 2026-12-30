#!/usr/bin/env bash
# Step 2, in Oracle Cloud Shell:  oracle-bot.sh <address of the public key>     creates the limited user "wa-server-finder"
#                                 oracle-bot.sh remove                          deletes it again
# It may list and create servers and attach them to the existing network. It cannot delete anything, see billing, or sign in to the website.
set -uo pipefail
export SUPPRESS_LABEL_WARNING=True
C="${OCI_TENANCY:?Run this in Oracle Cloud Shell}"; N=wa-server-finder
q() { oci "$@" 2>/tmp/b.err; }
pick() { q "$@" | jq -r --arg n "$N" '[.data[]? | select(.name==$n)][0].id // empty'; }
fail() { echo "FAILED: $1"; grep -E '"(code|message)"' /tmp/b.err | head -3; exit 1; }
U=$(pick iam user list --all); G=$(pick iam group list --all); P=$(pick iam policy list -c "$C" --all)
if [ "${1:-}" = remove ]; then
  [ -z "$P" ] || q iam policy delete --policy-id "$P" --force
  if [ -n "$U" ]; then
    for f in $(q iam user api-key list --user-id "$U" | jq -r '.data[]?.fingerprint'); do q iam user api-key delete --user-id "$U" --fingerprint "$f" --force; done
    [ -z "$G" ] || q iam group remove-user --user-id "$U" --group-id "$G" --force
    q iam user delete --user-id "$U" --force
  fi
  [ -z "$G" ] || q iam group delete --group-id "$G" --force
  echo removed; exit 0
fi
curl -fsSL "${1:?address of the public key}" -o /tmp/bot.pub && grep -q 'BEGIN PUBLIC KEY' /tmp/bot.pub || { echo "FAILED: public key not found"; exit 1; }
echo "key $(openssl pkey -pubin -in /tmp/bot.pub -outform DER | md5sum | cut -c1-8)"
MAIL=$(q iam user get --user-id "$OCI_CS_USER_OCID" | jq -r '.data.email // empty')
[ -n "$U" ] || { q iam user create -c "$C" --name "$N" --description "Only looks for a free server for the WhatsApp watcher" ${MAIL:+--email "${MAIL/@/+oracle@}"} >/dev/null || fail user; U=$(pick iam user list --all); }
[ -n "$U" ] || fail "user not found"; echo "user ok"
[ -n "$G" ] || { q iam group create -c "$C" --name "$N" --description "Only looks for a free server" >/dev/null || fail group; G=$(pick iam group list --all); }
[ -n "$G" ] || fail "group not found"; echo "group ok"
q iam group add-user --user-id "$U" --group-id "$G" >/dev/null || grep -qi 'already' /tmp/b.err || fail membership
echo "member ok"
q iam user update-user-capabilities --user-id "$U" --can-use-api-keys true --can-use-console-password false --can-use-auth-tokens false --can-use-smtp-credentials false --can-use-customer-secret-keys false >/dev/null && echo "website sign-in off" || { echo "note: could not switch website sign-in off (no password exists anyway)"; }
ST="[\"Allow group $N to manage instances in tenancy where any {request.permission='INSTANCE_INSPECT', request.permission='INSTANCE_READ', request.permission='INSTANCE_CREATE'}\",\"Allow group $N to read instance-images in tenancy\",\"Allow group $N to use subnets in tenancy\",\"Allow group $N to use vnics in tenancy\",\"Allow group $N to inspect compartments in tenancy\"]"
[ -n "$P" ] || q iam policy create -c "$C" --name "$N" --description "List and create servers only" --statements "$ST" >/dev/null || fail policy
echo "policy ok"
q iam user api-key upload --user-id "$U" --key-file /tmp/bot.pub >/dev/null || grep -qiE 'already|exist' /tmp/b.err || fail "key upload"
echo "key ok"
echo "$C"; echo "$U"; echo "check $(printf %s "$C$U" | sha256sum | cut -c1-8)"
