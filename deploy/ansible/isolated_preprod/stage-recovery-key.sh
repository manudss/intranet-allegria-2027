#!/usr/bin/env bash
# Host-only staged proof; private key remains root-owned on the pinned VPS.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
[[ $(id -u) == 0 && $# == 0 ]]
base=/opt/alegria-production
key_dir=$base/.recovery-transport
[[ ! -L $base && $(stat -c '%u:%g:%a' "$base") == 0:0:750 && ! -L $key_dir ]]
[[ ! -e $base/.cutover-approved && ! -e $base/runtime.env && ! -e $base/migration.env ]]
[[ -z $(ss -Hlt 'sport = :18086') ]]
install -d -o root -g root -m 0700 "$key_dir"
[[ $(stat -c '%u:%g:%a' "$key_dir") == 0:0:700 ]]
exec 9>"$key_dir/lock"
flock -n 9
if [[ ! -e $key_dir/private.pem ]]; then
  tmp=$(mktemp "$key_dir/.key.XXXXXXXX")
  trap 'rm -f -- "$tmp"' EXIT
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$tmp" 2>"$key_dir/.gen.stderr"
  mv -n -- "$tmp" "$key_dir/private.pem"
  rm -f -- "$key_dir/.gen.stderr"
fi
[[ -f $key_dir/private.pem && ! -L $key_dir/private.pem && $(stat -c '%u:%g:%a' "$key_dir/private.pem") == 0:0:600 ]]
openssl pkey -in "$key_dir/private.pem" -check -noout
printf 'PROD_RECOVERY_HOST_KEY_PUBLIC_DER_B64=';
openssl pkey -in "$key_dir/private.pem" -pubout -outform DER | base64 -w0
printf '\n'
