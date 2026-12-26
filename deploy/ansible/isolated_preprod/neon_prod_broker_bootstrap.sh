#!/usr/bin/env bash
# First install only, through reviewed GitHub Actions. A blank Caddy import is not activation.
set -euo pipefail
umask 077
stage=prerequisites
trap 'printf "BROKER_DARK_STOP %s\n" "$stage"' ERR
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
unset SSH_ORIGINAL_COMMAND DOCKER_HOST DOCKER_CONTEXT COMPOSE_FILE COMPOSE_PROJECT_NAME
[[ $EUID == 0 && $# == 1 && $1 == /run/alegria-neon-prod-broker-install ]]
scratch=$1
[[ ! -L $scratch && $(stat -c '%u:%g:%a' "$scratch") == 0:0:700 ]]
slot=/opt/alegria-production-neon
[[ ! -L $slot && $(stat -c '%u:%g:%a' "$slot") == 0:0:700 ]]
for f in .release-current identity.env migration.env runtime.env .roles-committed; do
  [[ -f $slot/$f && ! -L $slot/$f && $(stat -c '%u:%g:%a' "$slot/$f") == 0:0:600 ]]
done
[[ ! -e $slot/.release-pending && ! -L $slot/.release-pending ]]
[[ $(ss -Hlt 'sport = :18090' | awk '{print $4}') == 127.0.0.1:18090 && -z $(ss -Hlt 'sport = :18091') ]]
[[ $(curl -fsS -m 10 http://127.0.0.1:18090/health | jq -r '.status=="ok" and .database=="up" and .environment=="production"') == true ]]
[[ $(curl -sS -m 10 -o "$scratch/status-body" -w '%{http_code}' http://127.0.0.1:18090/api/docs-json) == 404 ]]
base=/etc/caddy/Caddyfile
fragment=/etc/caddy/alegria-production-neon.caddy
admin=/usr/local/sbin/alegria-production-release
[[ -f $base && ! -L $base && $(stat -c '%u:%g:%a' "$base") == 0:0:644 && ! -e $fragment && ! -L $fragment ]]
[[ ! -e $slot/release-cycle && ! -L $slot/release-cycle && ! -e $admin && ! -L $admin ]]
[[ -f $scratch/broker.pub && ! -L $scratch/broker.pub && $(stat -c '%u:%g:%a' "$scratch/broker.pub") == 0:0:644 ]]
stage=edge_lock
edge_lock=/run/alegria-edge-update.lock
[[ -f $edge_lock && ! -L $edge_lock && $(stat -c '%u:%g:%a:%h:%s' "$edge_lock") =~ ^0:0:(600|644):1:0$ ]]
exec 8<>"$edge_lock"
flock -n 8
fd=/proc/$$/fd/8
[[ ! -L $edge_lock && $(stat -c '%d:%i' "$edge_lock") == "$(stat -Lc '%d:%i' "$fd")" && $(stat -Lc '%u:%g:%a:%h:%s' "$fd") =~ ^0:0:(600|644):1:0$ ]]
if [[ $(stat -Lc '%a' "$fd") == 644 ]]; then
  chmod 0600 -- "$fd"
fi
[[ $(stat -c '%u:%g:%a:%h:%s' "$edge_lock") == 0:0:600:1:0 && $(stat -c '%d:%i' "$edge_lock") == "$(stat -Lc '%d:%i' "$fd")" ]]
stage=original_edge
if grep -Eq '(^|[[:space:]])(intranet|site|m)\.alegria2027\.fr([[:space:],]|$)|alegria-production-neon\.caddy' "$base"; then
  printf '%s\n' 'Existing production routes or import, refusing first-time initialization.' >&2; exit 3
fi
cp --preserve=mode,ownership "$base" "$scratch/caddy-original"
caddy adapt --config "$base" --adapter caddyfile --validate > "$scratch/caddy-before.json" 2> "$scratch/caddy-before.err"
[[ $(jq -r '[.apps.http.servers[].routes[]?.match[]?.host[]?]|sort|join(",")' "$scratch/caddy-before.json") == cloud.alegria2027.fr,mailpit.alegria2027.fr,test-intranet.alegria2027.fr,test-m.alegria2027.fr,test-site.alegria2027.fr,visio.alegria2027.fr ]]
# The broker installer validates the dedicated public key and sources and changes neither Caddy nor Neon.
stage=broker_install
bash "$scratch/deploy/production/release-cycle/install-broker.sh" "$scratch/broker.pub"
stage=fragment_write
"$admin" --render-dark > "$scratch/dark-fragment"
[[ $(wc -c < "$scratch/dark-fragment") -le 120 ]]
install -m 0644 -o root -g root -- "$scratch/dark-fragment" "$fragment"
changed=true
entry=$(mktemp /etc/caddy/.alegria-caddy.XXXXXXXX)
restore() {
  if [[ $changed == true ]]; then
    if [[ -n ${candidate_hash-} && $(sha256sum "$base" | cut -d ' ' -f1) == "$candidate_hash" ]]; then
      install -m 0644 -o root -g root "$scratch/caddy-original" "$entry" && mv -fT "$entry" "$base"
      systemctl reload caddy.service
    fi
    if ! grep -Fqx 'import /etc/caddy/alegria-production-neon.caddy' "$base" && [[ -f $fragment ]] && cmp -s "$fragment" "$scratch/dark-fragment"; then rm -f -- "$fragment"; fi
  fi
  if [[ -e $entry ]]; then rm -f -- "$entry"; fi
}
trap restore EXIT
cat "$scratch/caddy-original" > "$entry"
printf '\nimport /etc/caddy/alegria-production-neon.caddy\n' >> "$entry"
chmod 0644 "$entry"
[[ ! -L $base ]] && cmp -s "$base" "$scratch/caddy-original"
candidate_hash=$(sha256sum "$entry" | cut -d ' ' -f1)
mv -fT "$entry" "$base"
stage=edge_compare
caddy adapt --config "$base" --adapter caddyfile --validate > "$scratch/caddy-after.json" 2> "$scratch/caddy-after.err"
[[ $(jq -cS . "$scratch/caddy-before.json") == "$(jq -cS . "$scratch/caddy-after.json")" ]]
stage=edge_reload
systemctl reload caddy.service
systemctl is-active --quiet caddy.service
stage=broker_initialize
"$admin" --initialize-dark > "$scratch/dark-status.json"
stage=broker_receipt
[[ $(jq -r '.active_sha=="none" and (.slots.a.port==18090) and (.slots.b==null)' "$scratch/dark-status.json") == true ]]
changed=false
printf 'Dedicated broker installed. Caddy route tree unchanged. First slot ready; active_sha=none.\n'
