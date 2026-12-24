#!/usr/bin/env bash
set -euo pipefail
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
hook=$(dirname "$0")/mailman-rehearsal-hook.sh
sha=0123456789abcdef0123456789abcdef01234567
wrong=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
marker="$root/commit"
export REHEARSAL_TEST_CALLS="$root/calls"
cat > "$root/manager" <<'BR3Q'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$REHEARSAL_TEST_CALLS"
BR3Q
chmod 700 "$root/manager"
run() { bash "$hook" "$marker" "$1" "$root/manager" "$(id -u)"; }
run "$sha"
[[ ! -f "$REHEARSAL_TEST_CALLS" ]]
printf '%s\n' "$wrong" > "$marker"
chmod 600 "$marker"
if run "$sha"; then exit 1; fi
[[ ! -f "$REHEARSAL_TEST_CALLS" ]]
printf '%s\n' "$sha" > "$marker"
chmod 644 "$marker"
if run "$sha"; then exit 1; fi
[[ ! -f "$REHEARSAL_TEST_CALLS" ]]
chmod 600 "$marker"
run "$sha"
[[ $(<"$REHEARSAL_TEST_CALLS") == 'restart alegria-mailman-rehearsal.service' ]]
rm "$marker"
ln -s "$root/absent" "$marker"
if run "$sha"; then exit 1; fi
[[ $(wc -l < "$REHEARSAL_TEST_CALLS") -eq 1 ]]
rm "$marker"
printf '%s\n' "$sha" > "$marker"
chmod 600 "$marker"
if bash "$hook" "$marker" "$sha" /bin/false "$(id -u)"; then exit 1; fi
printf '%s\n' 'Mailman hook: disabled by default, fails closed on wrong SHA or marker, exact release delegates one restart.'
