#!/bin/sh
# Install this wrapper root-owned and not writable by the dedicated SSH user.
set -eu
[ "${SSH_ORIGINAL_COMMAND-}" = 'alegria-mailman-v1' ] || exit 126
exec /usr/bin/sudo -n -- /usr/local/libexec/alegria-mailman-apply
