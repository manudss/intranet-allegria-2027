#!/usr/bin/env bash
set -euo pipefail
[[ $GITHUB_ACTIONS == true && $RUNNER_ENVIRONMENT == github-hosted && $GITHUB_REPOSITORY == manudss/intranet-allegria-2027 ]]
[[ $GITHUB_EVENT_NAME == workflow_dispatch && $GITHUB_REF == refs/heads/main && ${GITHUB_WORKFLOW_SHA:-} == "$GITHUB_SHA" ]]
[[ $(git rev-parse HEAD) == "$GITHUB_SHA" && $GITHUB_SHA =~ ^[a-f0-9]{40}$ && $GITHUB_RUN_ID =~ ^[1-9][0-9]*$ ]]
[[ ${ALEGRIA_MAILMAN_PROTECTED:-} == mailman-fixture-v1 ]]
[[ ${OVH_HOST:-} =~ ^[a-z0-9][a-z0-9.-]{0,252}$ && -n ${OVH_HOST_KEY:-} && -n ${OVH_KEY:-} ]]
action=${1:?operation required}
[[ $# == 1 ]]
work=$(mktemp -d "$RUNNER_TEMP/mailman-release.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
umask 077
printf '%s\n' "$OVH_HOST_KEY" > "$work/known_hosts"
printf '%s\n' "$OVH_KEY" > "$work/ssh"
unset OVH_HOST_KEY OVH_KEY
ansible_call() {
  local kind=$1 image=${2:-}
  python3 - "$kind" "$image" "$GITHUB_SHA" "$OVH_HOST" "$work" <<'PY' > "$work/params.json"
import json,sys
kind,image,revision,host,working=sys.argv[1:]
req={'protocol':'mailman-fixture-v1','action':kind}
if image: req.update(image=image, revision=revision)
print(json.dumps(dict(alegria_mailman_vps_enabled=True, alegria_mailman_vps_host=host,
  alegria_mailman_identity=working+'/ssh', alegria_mailman_known_hosts=working+'/known_hosts',
  alegria_mailman_request=req)))
PY
  ansible-playbook -i localhost, deploy/ansible/mailman-vps.yml -e "@$work/params.json"
}
case "$action" in
  preflight|test|status) ansible_call "$action"; exit 0;;
  install) ;;
  *) exit 2;;
esac
[[ -n ${MAILMAN_RELEASE_SIGNING_KEY:-} && -f "$RUNNER_TEMP/mailman-release/image.tar" && -f "$RUNNER_TEMP/mailman-release/id" ]]
ansible_call preflight
printf '%s\n' "$MAILMAN_RELEASE_SIGNING_KEY" > "$work/signing"
unset MAILMAN_RELEASE_SIGNING_KEY
image=$(<"$RUNNER_TEMP/mailman-release/id")
[[ $image =~ ^sha256:[a-f0-9]{64}$ && $(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha) == "$GITHUB_SHA" ]]
python3 - "$RUNNER_TEMP/mailman-release/image.tar" "$GITHUB_SHA" "$GITHUB_RUN_ID" "$image" > "$work/receipt" <<'PY'
import hashlib,json,sys
from pathlib import Path
file,rev,run,ident=sys.argv[1:]; p=Path(file)
size=p.stat().st_size
if not 0 < size <= 384 * 1024 ** 2: raise SystemExit('Archive exceeds the fixed admission size')
with p.open('rb') as f: digest=hashlib.file_digest(f, 'sha256').hexdigest()
r=dict(protocol='alegria-mailman-release-v1', repository='manudss/intranet-allegria-2027',
  workflow='.github/workflows/alegria-mailman-vps.yml', source_ref='refs/heads/main', revision=rev,
  run_id=run, architecture='linux/amd64', image_id=ident, archive_sha256=digest, bytes=size)
print(json.dumps(r,sort_keys=True,separators=(',',':')))
PY
ssh-keygen -Y sign -f "$work/signing" -n alegria-mailman-release-v1 "$work/receipt"
rm -f -- "$work/signing"
{ cat "$work/receipt"; base64 --wrap=0 "$work/receipt.sig"; printf '\n'; cat "$RUNNER_TEMP/mailman-release/image.tar"; } |
  timeout 255s /usr/bin/ssh -F /dev/null -T -o BatchMode=yes -o IdentitiesOnly=yes -o IdentityAgent=none \
    -o StrictHostKeyChecking=yes -o GlobalKnownHostsFile=/dev/null -o "UserKnownHostsFile=$work/known_hosts" \
    -o UpdateHostKeys=no -o ClearAllForwardings=yes -o ConnectTimeout=15 -i "$work/ssh" \
    "alegria-mailman@$OVH_HOST" alegria-mailman-import-v1 > "$work/import.json"
jq -e --arg image "$image" --arg sha "$GITHUB_SHA" --arg run "$GITHUB_RUN_ID" \
  '. == {protocol:"alegria-mailman-release-v1",status:"imported",image_id:$image,revision:$sha,run_id:$run}' "$work/import.json"
ansible_call plan "$image"
ansible_call apply "$image"
