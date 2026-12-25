#!/usr/bin/env bash
# Run only in a disposable workspace; no live identity, DB or Mailman is contacted.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../../../.."
: "${FIXTURE_PYTHON:=python3}"
root=$(mktemp -d /tmp/alegria-mailman-gate.XXXXXX)
trap 'rm -rf "$root"' EXIT
bash deploy/mailman/lab/intranet/prepare.sh "$root"
export ALEGRIA_REHEARSAL_SOURCE_LAB="$PWD/deploy/mailman/lab" ALEGRIA_REHEARSAL_FIXTURE_DIR="$root"
export ALEGRIA_COMPACT_REHEARSAL=1 PYTHONDONTWRITEBYTECODE=1 ALEGRIA_REHEARSAL_CI_DIAGNOSTICS=1
# Build (which installs pinned deps) is over. The real tests have a new network namespace
# with only loopback and no default route; the API and Core do not share host networking.
unshare --user --map-current-user --net --keep-caps bash -euo pipefail -c '
  ip link set lo up
  [[ $(ip -o link show | wc -l) -eq 1 && -z $(ip route show default) && -z $(ip -6 route show default) ]]
  exec setpriv --inh-caps=-all --ambient-caps=-all --bounding-set=-all bash -euo pipefail -c "$1" fixture "$2" "$3"
' network '
  [[ $(id -u) != 0 ]]
  "$1" deploy/mailman/lab/intranet-gate/start-local.py "$2/local.sock" > "$2/broker.log" 2>&1 & broker=$!
  trap '\''kill "$broker" 2>&1 || true; wait "$broker" || true'\'' EXIT
  for n in {1..30}; do test ! -S "$2/local.sock" || break; sleep 0.2; done
  test -S "$2/local.sock" || { cat "$2/broker.log"; exit 1; }
  ./node_modules/.bin/tsx --tsconfig apps/api/tsconfig.app.json deploy/mailman/lab/intranet-gate/probe.ts "$2/local.sock" || { cat "$2/broker.log"; exit 1; }
  cat "$2/broker.log"
' "$FIXTURE_PYTHON" "$root"
