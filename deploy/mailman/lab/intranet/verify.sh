#!/usr/bin/env bash
set -euo pipefail
here=$(cd -- "$(dirname -- "$0")" && pwd)
dest=$(mktemp -d)
trap 'rm -rf -- "$dest"' EXIT
bash "$here/prepare.sh" "$dest"
cd "$dest"
ALEGRIA_REHEARSAL_SOURCE_LAB="$here/.." "${PYTHON:-python3}" run-loopback.py
