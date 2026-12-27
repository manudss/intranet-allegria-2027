#!/usr/bin/env bash
# Operation-only dispatch contract, offline. All GitHub results are fixtures.
set -euo pipefail
fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT
mkdir "$fixture/bin"
export PATH="$fixture/bin:$PATH" RUNNER_TEMP="$fixture" GITHUB_ENV="$fixture/env" GITHUB_OUTPUT="$fixture/output" GITHUB_STEP_SUMMARY="$fixture/summary"
export GITHUB_REPOSITORY=manudss/intranet-allegria-2027 GITHUB_REF=refs/heads/prod GITHUB_EVENT_NAME=workflow_dispatch
export GITHUB_SHA=1111111111111111111111111111111111111111
export ACTIVE_SHA=2222222222222222222222222222222222222222 PREVIOUS_SHA=3333333333333333333333333333333333333333
export OP=prepare PUBLICATION= ACTIVE= MIGRATION_POLICY=auto MIGRATION_EVIDENCE=
export STATE=artifact EVIDENCE=yes PREV=sha WITHDRAW=true PUBRUNS=one
: > "$GITHUB_ENV"
: > "$GITHUB_OUTPUT"
: > "$GITHUB_STEP_SUMMARY"
cat > "$fixture/bin/gh" <<'R9BP'
#!/usr/bin/env bash
set -euo pipefail
all="$*"
case "$all" in
  *"git/ref/heads/prod"*) printf '%s\n' "$GITHUB_SHA"; exit 0;;
  *"workflows/preproduction-deploy.yml/runs"*)
    jq -n --argjson n "$([[ "$STATE" == none ]] && echo 0 || echo 1)" \
      '{workflow_runs: [range(0;$n) | {id: 800, event: "workflow_dispatch", head_branch: "prod",
        head_repository: {full_name: "manudss/intranet-allegria-2027"},
        path: ".github/workflows/preproduction-deploy.yml", status: "completed", conclusion: "success"}]}'
    exit 0;;
  *"workflows/vps-production.yml/runs"*)
    jq -n --arg sha "$GITHUB_SHA" --argjson n "$([[ "$PUBRUNS" == none ]] && echo 0 || echo 1)" \
      '{workflow_runs: [range(0;$n) | {id: 900, head_sha: $sha, head_branch: "prod",
        head_repository: {full_name: "manudss/intranet-allegria-2027"},
        path: ".github/workflows/vps-production.yml", status: "completed", conclusion: "success"}]}'
    exit 0;;
esac
if [[ "$all" == *"/actions/runs/"*"/artifacts"* ]]; then
  run=$(sed -n 's#.*/actions/runs/\([0-9][0-9]*\)/artifacts.*#\1#p' <<< "$all")
  case "$run" in
    800)
      [[ "$STATE" == artifact ]] || { printf '{"artifacts":[]}\n'; exit 0; }
      jq -n --arg name "alegria-release-state-800" '{artifacts:[{name:$name,expired:false}]}'
      ;;
    900)
      # The publication artifact always exists; the rehearsal receipt inside it does not.
      jq -n --arg name "alegria-prod-release-$GITHUB_SHA" '{artifacts:[{name:$name,expired:false}]}'
      ;;
    *) printf '{"artifacts":[]}\n';;
  esac
  exit 0
fi
if [[ "$1" == run && "$2" == download ]]; then
  dest=${@: -1}
  case "$3" in
    800)
      previous=null
      [[ "$PREV" != sha ]] || previous="\"$PREVIOUS_SHA\""
      printf '{"active": "a", "active_sha": "%s", "operation_run": "800", "previous": "b", "previous_sha": %s, "private": null, "private_validated": false, "slots": {}, "withdraw_allowed": %s}\n' \
        "$ACTIVE_SHA" "$previous" "$WITHDRAW" > "$dest/alegria-release-state.json"
      ;;
    900)
      printf '{"version":1}\n' > "$dest/release.json"
      [[ "$EVIDENCE" == yes ]] || exit 0
      printf '{"candidate_sha":"%s","previous_sha":"%s","previous_runtime_expanded_schema":"pass","previous_runtime_rehearsal":"measured"}\n' \
        "$GITHUB_SHA" "$PREVIOUS_SHA" > "$dest/migration-evidence.json"
      ;;
    *) exit 9;;
  esac
  exit 0
fi
if [[ "$1" == run && "$2" == view ]]; then
  previous=null
  [[ "$PREV" != sha ]] || previous="\"$PREVIOUS_SHA\""
  printf 'operate\tExecute the single dedicated VPS operation\t2026-12-27T09:32:40.0000000Z {"active": "a", "active_sha": "%s", "operation_run": "800", "previous": "b", "previous_sha": %s, "private": null, "private_validated": false, "slots": {}, "withdraw_allowed": %s}\n' \
    "$ACTIVE_SHA" "$previous" "$WITHDRAW"
  exit 0
fi
exit 9
R9BP
chmod 0755 "$fixture/bin/gh"
script=$(dirname "$0")/resolve-inputs.sh
reset() { : > "$GITHUB_ENV"; : > "$GITHUB_OUTPUT"; : > "$GITHUB_STEP_SUMMARY"; }
value() { sed -n "s/^$1=//p" "$GITHUB_ENV"; }
output() { sed -n "s/^$1=//p" "$GITHUB_OUTPUT"; }
assert_refused() {  # assert_refused LABEL [VAR=VALUE ...]
  local label=$1
  shift
  if ( export "$@"; bash "$script" ) > "$fixture/refusal.log" 2>&1; then
    printf 'Unexpected approval: %s\n' "$label" >&2
    exit 1
  fi
  [[ -s "$fixture/refusal.log" ]]
}

# prepare with a passing rehearsal receipt is the only case that may apply DDL.
reset
bash "$script"
[[ $(value PUBLICATION) == 900 && $(value ACTIVE) == $ACTIVE_SHA && -z $(value ROLLBACK_TO) ]]
[[ $(value MIGRATION_POLICY) == expand-only ]]
[[ $(value MIGRATION_EVIDENCE) == https://github.com/manudss/intranet-allegria-2027/actions/runs/900 ]]
[[ $(output public_check) == false ]]

# No rehearsal receipt means no DDL, without any prompt.
reset
EVIDENCE=no bash "$script"
[[ $(value MIGRATION_POLICY) == no-pending && -z $(value MIGRATION_EVIDENCE) && $(value PUBLICATION) == 900 ]]

# validate and activate never carry a migration policy or proof.
for op in validate activate; do
  reset
  OP=$op bash "$script"
  [[ $(value MIGRATION_POLICY) == no-pending && -z $(value MIGRATION_EVIDENCE) && $(value PUBLICATION) == 900 ]]
  [[ $(value ACTIVE) == $ACTIVE_SHA && -z $(value ROLLBACK_TO) ]]
  # Only activate expects the three hosts to answer publicly.
  [[ $(output public_check) == $([[ $op == activate ]] && echo true || echo false) ]]
done

# status reads the host and takes nothing.
reset
OP=status bash "$script"
[[ -z $(value PUBLICATION) && -z $(value ACTIVE) && -z $(value ROLLBACK_TO) && -z $(value MIGRATION_EVIDENCE) ]]
[[ $(value MIGRATION_POLICY) == no-pending ]]
[[ $(output public_check) == false ]]

# probe reads the host and takes nothing, exactly like status.
reset
OP=probe bash "$script"
[[ -z $(value PUBLICATION) && -z $(value ACTIVE) && -z $(value ROLLBACK_TO) && -z $(value MIGRATION_EVIDENCE) ]]
[[ $(value MIGRATION_POLICY) == no-pending ]]
[[ $(output public_check) == false ]]

# rollback targets the recorded previous slot, or withdraws the first activation.
reset
OP=rollback bash "$script"
[[ -z $(value PUBLICATION) && $(value ACTIVE) == $ACTIVE_SHA && $(value ROLLBACK_TO) == $PREVIOUS_SHA ]]
[[ $(output public_check) == true ]]
reset
PREV=none WITHDRAW=true OP=rollback bash "$script"
[[ $(value ROLLBACK_TO) == none ]]
[[ $(output public_check) == false ]]
reset
assert_refused 'rollback without a recorded previous slot' PREV=none WITHDRAW=false OP=rollback

# The state may come from the operate log of runs dispatched before the receipt artifact.
reset
STATE=log bash "$script"
[[ $(value ACTIVE) == $ACTIVE_SHA && $(value PUBLICATION) == 900 ]]
reset
assert_refused 'no recorded release state' STATE=none

# A missing head publication, a stale active revision or an explicit expansion outside
# prepare are all refused rather than resolved.
reset
assert_refused 'no successful publication for the head of prod' PUBRUNS=none
reset
assert_refused 'expected_active disagrees with the recorded state' ACTIVE=4444444444444444444444444444444444444444
reset
assert_refused 'expand-only outside prepare' OP=validate MIGRATION_POLICY=expand-only
reset
assert_refused 'proof of another publication' MIGRATION_EVIDENCE=https://github.com/manudss/intranet-allegria-2027/actions/runs/901

# An explicit operation and policy still resolve to a complete, bounded request.
reset
MIGRATION_POLICY=expand-only bash "$script"
[[ $(value MIGRATION_POLICY) == expand-only ]]
[[ $(value MIGRATION_EVIDENCE) == https://github.com/manudss/intranet-allegria-2027/actions/runs/900 ]]
printf 'Verified operation-only defaults: head publication, recorded active revision, migration proof, rollback target and refusals.\n'
