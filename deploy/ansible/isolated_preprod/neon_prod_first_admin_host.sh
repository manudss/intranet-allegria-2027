#!/usr/bin/env bash
# Runs only via the reviewed operator workflow, with a dedicated one-use transport.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
unset DOCKER_HOST DOCKER_CONTEXT COMPOSE_PROJECT_NAME COMPOSE_FILE
[[ $EUID == 0 && $# -ge 1 && $# -le 3 ]]
mode=$1
slot=/opt/alegria-production-neon
scratch=/run/alegria-newprod-first-admin
cd "$slot"
[[ ! -L "$slot" && $(stat -c '%u:%g:%a' "$slot") == 0:0:700 ]]
[[ -f .transport-lock && ! -L .transport-lock ]]
exec 9<>.transport-lock
flock -n 9
for f in .release-current migration.env identity.env; do
  [[ -f $f && ! -L $f && $(stat -c '%u:%g:%a' "$f") == 0:0:600 ]]
done
[[ $(head -1 .release-current) == 'target=82c59bbe38ea580ac11b96fc0deb8270313fc946' ]]
image='ghcr.io/manudss/intranet-allegria-2027-vps-production@sha256:1b5c74bbd9984a51a26ffab6f26d12757101303f7893ef3d08ac10c3c434da06'
[[ $(tail -1 .release-current) == "migration=$image" ]]
[[ $(ss -Hlt 'sport = :18090' | awk '{print $4}') == 127.0.0.1:18090 ]]
[[ $(curl -fsS -m 12 http://127.0.0.1:18090/health | jq -r '.status=="ok" and .database=="up"') == true ]]
key=.first-admin-private.pem
case "$mode" in
  prepare)
    [[ $# == 3 && -z $2 && $3 == "$scratch" && ! -e $key && ! -L $key && ! -e .first-admin-attempted && ! -L .first-admin-attempted ]]
    tmp=$(mktemp .first-admin.XXXXXXXX)
    trap 'rm -f -- "$tmp"' EXIT
    if ! output=$(openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$tmp" 2>&1); then
      printf '%s\n' 'First-admin transport key generation failed.' >&2; exit 3
    fi
    unset output
    mv -T -- "$tmp" "$key"
    printf 'FIRST_ADMIN_PUBLIC_KEY='
    openssl pkey -in "$key" -pubout -outform DER | base64 -w0
    printf '\n'
    ;;
  verify-and-assign)
    [[ $# == 3 && $2 =~ ^[a-f0-9]{64}$ && $3 == "$scratch" && -d $scratch && ! -L $scratch ]]
    [[ -f $key && ! -L $key && $(stat -c '%u:%g:%a' "$key") == 0:0:600 && ! -e .first-admin-attempted && ! -L .first-admin-attempted ]]
    test "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")" = '82c59bbe38ea580ac11b96fc0deb8270313fc946'
    printf 'started\n' > .first-admin-attempted
    trap 'rm -f -- "$key"' EXIT
    /usr/bin/python3 -I "$scratch/neon_prod_first_admin_unseal.py" "$2" < "$scratch/packet" |
      timeout 145 docker run --rm -i --user node --network host --cap-drop ALL --security-opt no-new-privileges \
        --memory 512m --cpus 1 --read-only --env-file migration.env \
        --mount "type=bind,src=$scratch/neon_prod_first_admin_runner.mjs,dst=/app/neon_prod_first_admin_runner.mjs,readonly" \
        --mount "type=bind,src=$scratch/neon_prod_first_admin_tx.mjs,dst=/app/neon_prod_first_admin_tx.mjs,readonly" \
        "$image" node /app/neon_prod_first_admin_runner.mjs
    printf 'verified\n' > .first-admin-attempted
    ;;
  prepare-readonly)
    [[ $# == 3 && -z $2 && $3 == "$scratch" && ! -e $key && ! -L $key && -f .first-admin-attempted && ! -L .first-admin-attempted ]]
    k=.first-admin-smoke-private.pem
    [[ ! -e $k && ! -L $k ]]
    tmp=$(mktemp .first-admin-smoke.XXXXXXXX)
    trap 'rm -f -- "$tmp"' EXIT
    openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$tmp" 2>/dev/null
    mv -T -- "$tmp" "$k"
    printf 'FIRST_ADMIN_PUBLIC_KEY='
    openssl pkey -in "$k" -pubout -outform DER | base64 -w0
    printf '\n'
    ;;
  verify-readonly)
    k=.first-admin-smoke-private.pem
    [[ $# == 3 && $2 =~ ^[a-f0-9]{64}$ && $3 == "$scratch" && -d $scratch && ! -L $scratch ]]
    [[ -f $k && ! -L $k && $(stat -c '%u:%g:%a' "$k") == 0:0:600 && ! -e $key && ! -L $key && -f .first-admin-attempted && ! -L .first-admin-attempted ]]
    test "$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")" = '82c59bbe38ea580ac11b96fc0deb8270313fc946'
    trap 'rm -f -- "$k"' EXIT
    /usr/bin/python3 -I "$scratch/neon_prod_first_admin_unseal.py" "$2" readonly < "$scratch/packet" |
      timeout 120 docker run --rm -i --user node --network host --cap-drop ALL --security-opt no-new-privileges \
        --memory 256m --cpus 1 --read-only \
        --mount "type=bind,src=$scratch/neon_prod_first_admin_readonly.mjs,dst=/app/neon_prod_first_admin_readonly.mjs,readonly" \
        "$image" node /app/neon_prod_first_admin_readonly.mjs
    ;;
  *) exit 2 ;;
esac
