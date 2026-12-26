#!/bin/sh
set -eu
if [ "$#" -ne 1 ]; then echo 'Provide the unpacked, pristine user_oidc v8.13.0 source directory.' >&2; exit 2; fi
source="$1/lib/Controller/LoginController.php"
app="$1/lib/AppInfo/Application.php"
printf '%s  %s\n' '540253f3c06fcd3dd97d1ec4add1527cc8c5148a6a0f5ac812227b6f4bed737c' "$source" | sha256sum -c
printf '%s  %s\n' 'a8b802f0c18334901aa4087e080d52db7d3f7698adb2752c2d2fd3dc7919db30' "$app" | sha256sum -c
umask 077
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT HUP INT TERM
mkdir -p "$work/lib/Controller" "$work/lib/AppInfo" "$work/lib/Alegria"
cp "$source" "$work/lib/Controller/"
cp "$app" "$work/lib/AppInfo/"
cp "$here/Admission.php" "$here/ProviderBinding.php" "$here/DavPolicyListener.php" "$here/RequestPolicyListener.php" "$work/lib/Alegria/"
cd "$work"
patch -p1 --fuzz=0 < "$here/user_oidc-v8.13.0-alegria.patch"
"${PHP_BIN:-php}" -l lib/Controller/LoginController.php
"${PHP_BIN:-php}" -l lib/AppInfo/Application.php
"${PHP_BIN:-php}" -l lib/Alegria/DavPolicyListener.php
"${PHP_BIN:-php}" -l lib/Alegria/RequestPolicyListener.php
"${PHP_BIN:-php}" -l lib/Alegria/Admission.php
"${PHP_BIN:-php}" -l lib/Alegria/ProviderBinding.php
"${PHP_BIN:-php}" "$here/test.php"
"${PHP_BIN:-php}" "$here/test-provider-binding.php"
