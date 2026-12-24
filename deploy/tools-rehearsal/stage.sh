#!/usr/bin/env bash
# Stage only the committed rehearsal subtree, never the live deployment tree.
set -euo pipefail
if [[ ${1:-} == --help && $# == 1 ]]; then
  printf 'Usage: npm run tools:stage -- REHEARSAL_ID\nREHEARSAL_ID is a fresh 12-character lowercase hex value. Run from a reviewed checkout.\n'
  exit 0
fi
if [[ $# != 1 || ! $1 =~ ^[a-f0-9]{12}$ ]]; then
  printf 'Use a fresh 12-character lowercase hex rehearsal ID.\n' >&2
  exit 2
fi
source_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
root="/run/alegria-suite-rehearsal-$1"
repo_dir=$(git -C "$source_dir" rev-parse --show-toplevel)
revision=$(git -C "$repo_dir" rev-parse --verify HEAD)
git -C "$repo_dir" archive --format=tar "$revision:deploy/tools-rehearsal" |
  sudo -- bash -c '
    set -euo pipefail
    umask 077
    mkdir -m 0700 -- "$1"
    trap '\''rm -rf -- "$1"'\'' EXIT
    install -d -m 0755 -- "$1/bundle"
    tar --extract --file=- --no-same-owner --directory="$1/bundle"
    chmod 0755 -- "$1/bundle"
    trap - EXIT
  ' bash "$root"
printf 'Staged commit %s at %s/bundle. No containers or routes were started.\n' "$revision" "$root"
