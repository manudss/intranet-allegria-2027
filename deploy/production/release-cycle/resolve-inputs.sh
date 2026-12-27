#!/usr/bin/env bash
# Turn the single dispatch choice, the operation, into the bounded request values.
#
# The defaults only ever select values that verify-request.sh and the broker check
# again on their own: the publication must still be the exact successful run of the
# head of prod, the active revision must still match the host state at execution
# time, and an expand-only policy still requires the publication's own rehearsal
# receipt. Nothing here can authorise a migration, replace a rollback target or
# reach the host; it only spares the operator from copying identifiers by hand.
set -euo pipefail
[[ "$GITHUB_REPOSITORY" == manudss/intranet-allegria-2027 && "$GITHUB_REF" == refs/heads/prod && "$GITHUB_EVENT_NAME" == workflow_dispatch ]]
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ && "${RUNNER_TEMP:?}" == /* && -n "${GITHUB_OUTPUT:?}" ]]
[[ "$OP" =~ ^(status|probe|prepare|deploy|validate|activate|rollback)$ ]]
[[ "$MIGRATION_POLICY" =~ ^(auto|no-pending|expand-only)$ ]]
[[ -z "$MIGRATION_EVIDENCE" || "$MIGRATION_EVIDENCE" =~ ^https://github\.com/manudss/intranet-allegria-2027/actions/runs/[1-9][0-9]+$ ]]
[[ -z "$PUBLICATION" || "$PUBLICATION" =~ ^[1-9][0-9]+$ ]]
[[ -z "$ACTIVE" || "$ACTIVE" =~ ^([0-9a-f]{40}|none)$ ]]
[[ $(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/prod" --jq .object.sha) == "$GITHUB_SHA" ]]

emit() { printf '%s=%s\n' "$1" "$2" >> "$GITHUB_ENV"; }
public_check() { printf 'public_check=%s\n' "$1" >> "$GITHUB_OUTPUT"; }
fail() { printf '::error::%s\n' "$1" >&2; exit 1; }
work=$(mktemp -d "$RUNNER_TEMP/alegria-resolve.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT

# The release state is published by every successful operation run as a receipt
# artifact, and printed verbatim in the operate log by the broker.
state_shape='
  select(type == "object" and
    (.active_sha | test("^([0-9a-f]{40}|none)$")) and
    (.previous_sha == null or (.previous_sha | test("^[0-9a-f]{40}$"))) and
    (.withdraw_allowed | type == "boolean") and
    (.operation_run | test("^[1-9][0-9]+$")))'
operation_runs() {
  gh api -X GET "repos/$GITHUB_REPOSITORY/actions/workflows/preproduction-deploy.yml/runs" \
    -f event=workflow_dispatch -f branch=prod -f status=success -f per_page=20 |
    jq -cer --arg repo "$GITHUB_REPOSITORY" '[.workflow_runs[] |
      select(.event == "workflow_dispatch" and .head_branch == "prod" and
             .head_repository.full_name == $repo and .path == ".github/workflows/preproduction-deploy.yml" and
             .status == "completed" and .conclusion == "success")]'
}
latest_state() {
  local runs run artifact out logs
  runs=$(operation_runs) || return 1
  while IFS= read -r run; do
    artifact="alegria-release-state-$run"
    if [[ $(gh api -X GET "repos/$GITHUB_REPOSITORY/actions/runs/$run/artifacts" -f name="$artifact" |
      jq -r --arg name "$artifact" '[.artifacts[] | select(.name == $name and .expired == false)] | length') != 1 ]]; then
      continue
    fi
    out=$(mktemp -d "$work/state.XXXXXXXX")
    gh run download "$run" --repo "$GITHUB_REPOSITORY" --name "$artifact" --dir "$out" >&2 || continue
    if jq -ce "$state_shape" "$out/alegria-release-state.json"; then return 0; fi
  done < <(jq -r '.[].id' <<< "$runs")
  # Operations dispatched before the state artifact existed printed the same receipt
  # in the operate log. Exactly one distinct receipt is accepted, never a guess.
  run=$(jq -r '.[0].id // empty' <<< "$runs")
  [[ -n "$run" ]] || return 1
  logs=$(gh run view "$run" --repo "$GITHUB_REPOSITORY" --log 2>/dev/null || true)
  logs=$(sed -n 's/^.*\({"active":.*\)$/\1/p' <<< "$logs" | sort -u)
  [[ $(grep -c . <<< "$logs") == 1 ]] || return 1
  jq -ce "$state_shape" <<< "$logs"
}
publication_for_head() {
  local runs run artifact
  runs=$(gh api -X GET "repos/$GITHUB_REPOSITORY/actions/workflows/vps-production.yml/runs" \
    -f event=push -f branch=prod -f status=success -f per_page=20 |
    jq -cer --arg sha "$GITHUB_SHA" --arg repo "$GITHUB_REPOSITORY" '[.workflow_runs[] |
      select(.head_sha == $sha and .head_branch == "prod" and .head_repository.full_name == $repo and
             .path == ".github/workflows/vps-production.yml" and
             .status == "completed" and .conclusion == "success")]') || return 1
  [[ $(jq length <<< "$runs") -gt 0 ]] || return 1
  artifact="alegria-prod-release-$GITHUB_SHA"
  while IFS= read -r run; do
    if [[ $(gh api -X GET "repos/$GITHUB_REPOSITORY/actions/runs/$run/artifacts" -f name="$artifact" |
      jq -r --arg name "$artifact" '[.artifacts[] | select(.name == $name and .expired == false)] | length') == 1 ]]; then
      printf '%s\n' "$run"
      return 0
    fi
  done < <(jq -r '.[].id' <<< "$runs")
  return 1
}
evidence_covers_head() {
  local out
  out=$(mktemp -d "$work/evidence.XXXXXXXX")
  gh run download "$1" --repo "$GITHUB_REPOSITORY" --name "alegria-prod-release-$GITHUB_SHA" --dir "$out" >&2 || return 1
  [[ -f "$out/migration-evidence.json" ]] || return 1
  jq -e --arg sha "$GITHUB_SHA" '.candidate_sha == $sha and
    .previous_runtime_expanded_schema == "pass" and .previous_runtime_rehearsal == "measured"' \
    "$out/migration-evidence.json" >/dev/null
}

summary() { printf '%s\n' "$*" >> "$GITHUB_STEP_SUMMARY"; }

if [[ "$OP" == status || "$OP" == probe ]]; then
  [[ -z "$PUBLICATION$ACTIVE$MIGRATION_EVIDENCE" && "$MIGRATION_POLICY" =~ ^(auto|no-pending)$ ]] ||
    fail "$OP ne prend aucun paramètre"
  emit PUBLICATION ''
  emit ACTIVE ''
  emit ROLLBACK_TO ''
  emit MIGRATION_POLICY no-pending
  emit MIGRATION_EVIDENCE ''
  public_check false
  if [[ "$OP" == probe ]]; then
    summary "probe : lecture seule, une connexion TCP par cible depuis l'hôte."
  else
    summary "status : lecture seule de l'état du broker."
  fi
  exit 0
fi

state=$(latest_state) ||
  fail "aucun reçu d'état exploitable dans l'historique des opérations : lancer d'abord l'opération status"
active=$(jq -r .active_sha <<< "$state")
previous=$(jq -r '.previous_sha // "none"' <<< "$state")
withdraw=$(jq -r .withdraw_allowed <<< "$state")
[[ -z "$ACTIVE" || "$ACTIVE" == "$active" ]] ||
  fail "expected_active ($ACTIVE) ne correspond pas au dernier reçu d'état ($active) : lancer status pour rafraîchir"

if [[ "$OP" == rollback ]]; then
  [[ -z "$PUBLICATION" ]] || fail "rollback ne republie rien : laisser publication_run vide"
  [[ "$active" != none ]] || fail "aucune version active à remplacer"
  if [[ "$previous" != none ]]; then
    target=$previous
  elif [[ "$withdraw" == true ]]; then
    target=none
  else
    fail "aucun slot précédent attesté : la préparation en cours a consommé la cible de retour"
  fi
  emit PUBLICATION ''
  emit ACTIVE "$active"
  emit ROLLBACK_TO "$target"
  emit MIGRATION_POLICY no-pending
  emit MIGRATION_EVIDENCE ''
  if [[ "$target" == none ]]; then public_check false; else public_check true; fi
  summary "rollback : actif $active → cible $target (reçue du dernier état broker)."
  exit 0
fi

if [[ -n "$PUBLICATION" ]]; then
  run=$PUBLICATION
else
  run=$(publication_for_head) ||
    fail "aucune publication réussie avec artefact pour le SHA en tête de prod ($GITHUB_SHA) : attendre la fin du run vps-production.yml de ce SHA"
fi
evidence=https://github.com/$GITHUB_REPOSITORY/actions/runs/$run

if [[ "$OP" == prepare || "$OP" == deploy ]]; then
  case "$MIGRATION_POLICY" in
    auto)
      if [[ "$active" != none ]] && evidence_covers_head "$run"; then policy=expand-only; else policy=no-pending; fi
      ;;
    expand-only)
      [[ "$active" != none ]] || fail "expand-only exige une révision active attestée"
      policy=expand-only
      ;;
    *) policy=no-pending ;;
  esac
  if [[ "$policy" == expand-only ]]; then
    [[ -z "$MIGRATION_EVIDENCE" || "$MIGRATION_EVIDENCE" == "$evidence" ]] ||
      fail "la preuve de répétition doit être celle de la publication retenue ($evidence)"
    proof=$evidence
  else
    [[ -z "$MIGRATION_EVIDENCE" ]] || fail "no-pending n'accepte pas d'URL de preuve de répétition"
    proof=''
  fi
else
  [[ "$MIGRATION_POLICY" != expand-only && -z "$MIGRATION_EVIDENCE" ]] ||
    fail "expand-only ne concerne que prepare : $OP n'applique aucune migration"
  policy=no-pending
  proof=''
fi

emit PUBLICATION "$run"
emit ACTIVE "$active"
emit ROLLBACK_TO ''
emit MIGRATION_POLICY "$policy"
emit MIGRATION_EVIDENCE "$proof"
if [[ "$OP" == activate || "$OP" == deploy ]]; then public_check true; else public_check false; fi
summary "$OP : publication $run, actif $active, migrations $policy${proof:+ (preuve $proof)}."
