#!/usr/bin/env sh
set -eu
umask 077
dir=$(mktemp -d)
trap 'rm -rf -- "$dir"' EXIT HUP INT TERM
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost \
  -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1,DNS:cloud.suite-rehearsal.invalid,DNS:visio.suite-rehearsal.invalid,DNS:mailpit.suite-rehearsal.invalid' \
  -keyout "$dir/key.pem" -out "$dir/cert.pem" > "$dir/generate.log" 2>&1 || { cat "$dir/generate.log"; exit 1; }
NODE_EXTRA_CA_CERTS="$dir/cert.pem" SUITE_FIXTURE_CERT="$dir/cert.pem" SUITE_FIXTURE_KEY="$dir/key.pem" node --test
