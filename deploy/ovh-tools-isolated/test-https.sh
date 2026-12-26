#!/bin/sh
set -eu
umask 077
dir=$(mktemp -d)
trap 'rm -rf -- "$dir"' EXIT HUP INT TERM
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost \
  -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1' -keyout "$dir/key.pem" -out "$dir/cert.pem" > "$dir/build.log" 2>&1 || { cat "$dir/build.log"; exit 1; }
NODE_EXTRA_CA_CERTS="$dir/cert.pem" TOOLS_TEST_CERT="$dir/cert.pem" TOOLS_TEST_KEY="$dir/key.pem" node --test test/*.test.mjs
