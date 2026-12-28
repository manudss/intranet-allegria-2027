#!/usr/bin/env bash
# Copie le code de production (listes, migration, schema) dans un dossier de travail
# jetable et le compile. Aucun fichier du depot n'est modifie.
set -euo pipefail
here=$(cd -- "$(dirname -- "$0")" && pwd)
repo=$(cd -- "$here/../../../.." && pwd)
source_api="$repo/apps/api/src"
[[ $# -eq 1 && -d "$1" ]]
dest=$(cd -- "$1" && pwd)

cp "$here"/{package.json,tsconfig.json} "$dest/"
cp -R "$here/src" "$dest/"

mkdir -p "$dest/src/mailing-lists" "$dest/src/database/migrations"
cp "$source_api/app/core/mailing-lists/"{mailing-list-catalog,mailing-list-domain,mailing-list-namespace,mailing-list-plan,mailing-list-sync,mailman-core,volunteer-list-projection,volunteer-list-source,mailing-lists.service,mailing-lists.types}.ts \
   "$dest/src/mailing-lists/"
cp "$source_api/database/"{mailing-lists-reference.data,mailing-lists.schema}.ts "$dest/src/database/"
cp "$source_api/database/migrations/1792600000000-MailingLists.ts" \
   "$source_api/database/migrations/1792900000000-MailingListSyncHeartbeat.ts" "$dest/src/database/migrations/"

# Le service lit le referentiel trois niveaux au-dessus de lui dans le depot ; dans le
# dossier de travail, la base est un simple voisin.
sed -i "s#from '../../../database/#from '../database/#g" "$dest/src/mailing-lists/mailing-lists.service.ts"

cd "$dest"
npm install --no-audit --no-fund --silent
./node_modules/.bin/tsc
