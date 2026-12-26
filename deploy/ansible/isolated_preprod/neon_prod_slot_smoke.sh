#!/usr/bin/env bash
# Read-only checks of the exact images. Public HTTPS and cache checks are a separate gate.
set -euo pipefail
base=${1:?base URL required}
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
get() { curl --fail --silent --show-error --connect-timeout 2 --max-time 12 "$base/$1"; }
get health | jq -e '.status == "ok" and .environment == "production" and .database == "up"' > /dev/null
for route in '' 'site/' 'm/'; do
  get "$route" > "$tmp/index"
  grep -q '<app-root' "$tmp/index"
  asset=$(grep -oE 'src="main-[A-Za-z0-9]+\.js"' "$tmp/index" | head -1 | cut -d '"' -f2)
  [[ -n "$asset" ]]
  curl --fail --silent --show-error --connect-timeout 2 --max-time 15 \
    -o "$tmp/bundle" -w '%{content_type}' "$base/$route$asset" | grep -Eq 'javascript|ecmascript'
  [[ -s "$tmp/bundle" ]]
done
code=$(curl --silent --show-error --connect-timeout 2 --max-time 12 -o "$tmp/private" -w '%{http_code}' "$base/api/users/me")
[[ "$code" == 401 || "$code" == 403 ]]
printf 'Health, three frontend shells and bundles, private API authorization: OK\n'
