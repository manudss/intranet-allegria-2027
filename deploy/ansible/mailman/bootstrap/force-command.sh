#!/bin/sh
# Root-owned, not writable by the dedicated SSH user. No caller-supplied arguments.
set -eu
case "${SSH_ORIGINAL_COMMAND-}" in
  alegria-mailman-v1) exec /usr/bin/sudo -n -- /usr/local/libexec/alegria-mailman-apply --deployment;;
  alegria-mailman-import-v1) exec /usr/bin/sudo -n -- /usr/local/libexec/alegria-mailman-import;;
  *) exit 126;;
esac
