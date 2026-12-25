#!/usr/bin/env bash
# For the reviewed combined branch, never an OVH runner and never real keys.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${ALEGRIA_EPHEMERAL_CI:-} == yes ]]
cd -- "$(dirname -- "$0")/../../.."
root=/opt/alegria-mailman-managed
[[ ! -e "$root" && ! -L "$root" ]]
[[ -z $(docker ps -aq --filter label=com.docker.compose.project=alegria-mailman-fixture) ]]
work=$(mktemp -d)
sudo install -d -m 0700 "$root"
trap 'sudo rm -rf -- "$root"; rm -rf -- "$work"' EXIT
revision=$(git rev-parse HEAD)
[[ $revision =~ ^[a-f0-9]{40}$ ]]
tag="alegria-mailman-import:$revision"
docker build --platform linux/amd64 --iidfile "$work/id" -t "$tag" \
  --label "org.opencontainers.image.revision=$revision" -f deploy/ansible/mailman/Dockerfile .
docker image save --platform=linux/amd64 -o "$work/image.tar" "$tag"
image=$(<"$work/id")
docker image rm "$tag"
if docker image inspect "$tag"; then exit 1; fi
ssh-keygen -q -t ed25519 -N '' -f "$work/fixture-signer"
printf 'alegria-mailman-release %s\n' "$(cat "$work/fixture-signer.pub")" > "$work/signers"
sudo install -m 0600 "$work/signers" "$root/release.allowed_signers"
python3 - "$revision" "$image" "$work/image.tar" <<'PY' > "$work/header"
import hashlib,json,sys
from pathlib import Path
rev,image,path=sys.argv[1:]; p=Path(path)
with p.open('rb') as f: digest=hashlib.file_digest(f, 'sha256').hexdigest()
r=dict(protocol='alegria-mailman-release-v1', repository='manudss/intranet-allegria-2027',
  workflow='.github/workflows/alegria-mailman-vps.yml', source_ref='refs/heads/main', revision=rev,
  run_id='123', architecture='linux/amd64', image_id=image, archive_sha256=digest, bytes=p.stat().st_size)
print(json.dumps(r,sort_keys=True,separators=(',',':')))
PY
ssh-keygen -Y sign -f "$work/fixture-signer" -n alegria-mailman-release-v1 "$work/header"
transfer() {
  cat "$1"
  base64 --wrap=0 "$work/header.sig"
  printf '\n'
  cat "$work/image.tar"
}
sed 's/"run_id":"123"/"run_id":"124"/' "$work/header" > "$work/bad-header"
# Header mismatches must fail before reading bytes. Disable shell pipefail only for that negative test,
# so the exit status is the importer rather than a possible SIGPIPE from the sender.
if (set +o pipefail; transfer "$work/bad-header" | sudo -n /usr/bin/python3 -I deploy/ansible/mailman/import_oci.py); then
  echo 'Unexpected acceptance of a receipt not signed by the fixture issuer'; exit 1
fi
if docker image inspect "$tag"; then exit 1; fi
transfer "$work/header" | sudo -n /usr/bin/python3 -I deploy/ansible/mailman/import_oci.py |
  jq -e --arg rev "$revision" --arg img "$image" '.status == "imported" and .revision == $rev and .image_id == $img'
[[ $(docker image inspect "$tag" --format '{{.Id}}') == "$image" ]]
sudo -n test -f "$root/verified-import.json"
[[ -z $(docker ps -aq --filter label=com.docker.compose.project=alegria-mailman-fixture) ]]
printf '%s\n' 'Private Mailman import fixture: exact signed Docker archive loaded; no service started.'
