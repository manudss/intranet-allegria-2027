#!/usr/bin/env bash
# Only the dedicated preproduction launcher invokes this installed, root-owned copy.
# Positional paths permit testing the same checks off-host without systemd or root.
set -euo pipefail
[[ $# -eq 4 ]]
approval=$1
sha=$2
manager=$3
expected_owner=$4
[[ -e "$approval" || -L "$approval" ]] || exit 0
[[ "$sha" =~ ^[a-f0-9]{40}$ && "$expected_owner" =~ ^[0-9]+$ ]]
if [[ ! -f "$approval" || -L "$approval" || $(stat -c '%u:%a' -- "$approval") != "$expected_owner:600" ]]; then
  echo 'Invalid Mailman rehearsal approval marker.' >&2
  exit 1
fi
if [[ $(<"$approval") != "$sha" ]]; then
  echo 'Mailman rehearsal not approved for this candidate; nothing started.' >&2
  exit 1
fi
# Companion unit must be installed on the separated fictitious host, run as a separate
# user and only return success after its startup repair. No trigger is installed here.
if ! "$manager" restart alegria-mailman-rehearsal.service; then
  echo 'Mailman rehearsal startup failed. The already healthy Alegria API was not rolled back.' >&2
  exit 1
fi
