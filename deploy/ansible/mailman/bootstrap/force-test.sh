#!/bin/sh
set -eu
[ "${SSH_ORIGINAL_COMMAND-}" = 'alegria-mailman-v1' ] || exit 126
exec /usr/bin/sudo -n -- /usr/local/libexec/alegria-mailman-apply --test-only
