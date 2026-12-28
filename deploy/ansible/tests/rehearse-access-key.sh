#!/usr/bin/env bash
# Verifie sur un domicile jetable que la cle d'acces dediee est posee une seule fois,
# que la repetition ne la duplique pas, qu'elle est retiree sans toucher aux autres cles,
# et qu'une valeur qui n'est pas une cle ed25519 publique est refusee.
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${ALEGRIA_EPHEMERAL_CI:-} == yes ]]
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
home="$work/home"
install -d -m 0700 "$home/.ssh"
existing='ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKz0t3rehearsalexistingkeyplaceholder0000000000 commentaire-existant'
printf '%s\n' "$existing" >"$home/.ssh/authorized_keys"
chmod 600 "$home/.ssh/authorized_keys"
ssh-keygen -q -t ed25519 -N '' -C 'alegria-ops-rehearsal' -f "$work/ops"
printf '[alegria]\nlocalhost\n' >"$work/inventory.ini"
vars() {
  python3 - "$1" "$2" "$work/vars.json" <<'PY'
import json
import sys
key = '' if sys.argv[2] == 'absent-value' else open(sys.argv[2], encoding='utf-8').read().strip()
json.dump({'alegria_access_public_key': key, 'alegria_access_state': sys.argv[1]}, open(sys.argv[3], 'w', encoding='utf-8'))
PY
}
run() {
  ansible-playbook -i "$work/inventory.ini" -c local "$GITHUB_WORKSPACE/deploy/ansible/mailman-access-key.yml" \
    -e ansible_python_interpreter=/usr/bin/python3 -e "alegria_access_home=$home" -e "@$work/vars.json"
}
lines() { grep -c . "$home/.ssh/authorized_keys" || true; }
vars present "$work/ops.pub"; run
[[ $(lines) == 2 ]]
grep -qxF "$existing" "$home/.ssh/authorized_keys"
grep -qxF "$(cat "$work/ops.pub")" "$home/.ssh/authorized_keys"
vars present "$work/ops.pub"; run
[[ $(lines) == 2 ]]
vars absent "$work/ops.pub"; run
[[ $(lines) == 1 ]]
grep -qxF "$existing" "$home/.ssh/authorized_keys"
vars absent "$work/ops.pub"; run
[[ $(lines) == 1 ]]
vars present absent-value; if run; then echo 'Unexpected acceptance of an empty key'; exit 1; fi
# Sans domicile force, le compte de connexion est resolu par getent passwd : le domicile
# doit etre celui du compte, jamais l'interpreteur de commandes.
real_run() {
  ansible-playbook -i "$work/inventory.ini" -c local "$GITHUB_WORKSPACE/deploy/ansible/mailman-access-key.yml" \
    -e ansible_python_interpreter=/usr/bin/python3 -e "@$work/vars.json"
}
real_home=$(getent passwd "$USER" | cut -d: -f6)
[[ $real_home == /* && $real_home != */bin/* ]]
vars present "$work/ops.pub"; real_run
grep -qxF "$(cat "$work/ops.pub")" "$real_home/.ssh/authorized_keys"
vars absent "$work/ops.pub"; real_run
if grep -qxF "$(cat "$work/ops.pub")" "$real_home/.ssh/authorized_keys"; then echo 'Unexpected remaining key'; exit 1; fi
printf 'La cle dediee est posee une fois, rejouable, retiree sans toucher aux autres, et une valeur vide est refusee.\n'
