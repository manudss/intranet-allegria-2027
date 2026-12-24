#!/usr/bin/env bash
set -euo pipefail
here=$(cd -- "$(dirname -- "$0")" && pwd)
repo=$(cd -- "$here/../../../.." && pwd)
source_api="$repo/apps/api/src"
dest=$(mktemp -d)
trap 'rm -rf -- "$dest"' EXIT
cp "$here"/{package.json,package-lock.json,tsconfig.json,run-loopback.py} "$dest/"
cp -R "$here/src" "$dest/"
mkdir -p "$dest/src/mailing-lists" "$dest/src/volunteer-teams"
cp "$source_api/app/core/mailing-lists/"{mailing-list-domain,mailing-list-plan,mailman-core,volunteer-mailing-rehearsal,volunteer-mailing-mutation.interceptor,volunteer-list-projection,volunteer-list-source}.ts "$dest/src/mailing-lists/"
cp "$source_api/app/core/volunteer-teams/"volunteer-teams.{controller,service,types}.ts "$dest/src/volunteer-teams/"
cp "$source_api/database/migrations/1792100000000-AddVolunteerOrganization.ts" "$dest/src/organization-pr95.ts"
cd "$dest"
npm ci --no-audit --no-fund
./node_modules/.bin/tsc
ALEGRIA_REHEARSAL_SOURCE_LAB="$here/.." "${PYTHON:-python3}" run-loopback.py
