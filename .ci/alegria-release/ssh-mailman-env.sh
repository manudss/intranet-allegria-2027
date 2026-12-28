#!/usr/bin/env bash
# Ecrit ou retire le bloc Mailman de recette dans le runtime.env de preprod.
# Un seul enregistrement JSON sur stdin de la commande forcee dediee : jamais d'argument.
# Aucun secret ici : la commande lit le mot de passe REST du noyau sur l'hote.
set -euo pipefail
umask 077
[[ "$GITHUB_REF" == refs/heads/main && "$GITHUB_SHA" == "$GITHUB_WORKFLOW_SHA" ]]
[[ "$SSH_HOST" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ && -n "$SSH_KEY" && -n "$SSH_KNOWN_HOSTS" ]]
case "$MAILMAN_MODE" in
  on) ;;
  off) ;;
  *)
    echo 'mailman_env doit valoir on ou off.' >&2
    exit 1
    ;;
esac
ssh_dir=$(mktemp -d "$RUNNER_TEMP/ssh-mailman.XXXXXXXX")
trap 'rm -rf -- "$ssh_dir"' EXIT
printf '%s\n' "$SSH_KEY" > "$ssh_dir/key"
printf '%s\n' "$SSH_KNOWN_HOSTS" > "$ssh_dir/known_hosts"
unset SSH_KEY SSH_KNOWN_HOSTS
python3 - "$MAILMAN_MODE" "$ssh_dir/record.json" <<'PY'
import json
import os
import sys

mode, path = sys.argv[1], sys.argv[2]
if mode == 'off':
    record = {'action': 'off'}
else:
    # Valeurs imposees par le contrat de preprod : le domaine de recette, le noyau du
    # reseau interne et le compte REST manage. Le mot de passe n'est pas transmis : la
    # commande forcee le lit dans l'environnement du noyau, sur l'hote.
    record = {'action': 'on', 'mailman': {
        'ALEGRIA_MAILMAN_MODE': 'preproduction',
        'ALEGRIA_MAILMAN_LIST_DOMAIN': 'test.liste.alegria2027.fr',
        'ALEGRIA_MAILMAN_STAGE_INSTANCE': 'recette',
        'ALEGRIA_MAILMAN_CORE_URL': 'http://core:8001/3.1/',
        'ALEGRIA_MAILMAN_CORE_USER': 'mailman-rest',
        'ALEGRIA_MAILMAN_WRITE_ENABLED': 'true',
        'ALEGRIA_MAILMAN_SYNC_ENABLED': 'true',
        'ALEGRIA_MAILMAN_SYNC_INTERVAL_SECONDS': '60',
    }}
raw = json.dumps(record, sort_keys=True).encode('ascii') + b'\n'
if len(raw) > 8192:
    raise SystemExit('Enregistrement Mailman trop grand pour la commande forcee.')
with open(path, 'wb') as stream:
    stream.write(raw)
PY
ssh -F /dev/null -T -i "$ssh_dir/key" -o IdentitiesOnly=yes -o BatchMode=yes \
    -o UserKnownHostsFile="$ssh_dir/known_hosts" -o GlobalKnownHostsFile=/dev/null \
    -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -o ServerAliveInterval=15 \
    "alegria-preprod@$SSH_HOST" < "$ssh_dir/record.json" | head -c 8193 > "$ssh_dir/receipt.json"
if [[ $(wc -c < "$ssh_dir/receipt.json") -gt 8192 ]] || ! jq -e '
  .result == "mailman-env-applied" or .result == "mailman-env-unchanged"
' "$ssh_dir/receipt.json" >/dev/null 2>&1; then
  echo 'Le VPS ne confirme pas le bloc Mailman. Ne pas rejouer sans relire le journal.' >&2
  exit 1
fi
printf 'Bloc Mailman : %s (%s cles)\n' \
  "$(jq -r '.result' "$ssh_dir/receipt.json")" \
  "$(jq -r '.keys | length' "$ssh_dir/receipt.json")" >> "$GITHUB_STEP_SUMMARY"
# Le conteneur api ne relit runtime.env qu'au demarrage : un deploiement est necessaire
# pour que le bloc prenne effet.
if [[ "$(jq -r '.restart' "$ssh_dir/receipt.json")" == "required" ]]; then
  echo 'Redemarrage necessaire : relancer « Alegria : deployer la preprod servie » pour que l API relise runtime.env.' >> "$GITHUB_STEP_SUMMARY"
fi
