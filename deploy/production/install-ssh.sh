#!/usr/bin/env bash
# Install only a dedicated forced SSH command for the non-armed production launcher.
# Takes an Ed25519 PUBLIC key. Never accepts/stores a private key on the VPS.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
[[ $(id -u) == 0 && $# == 1 && -f $1 && ! -L $1 ]]
root=/opt/alegria-production
home=/var/lib/alegria-prod
account=alegria-prod
rule=/etc/sudoers.d/alegria-prod-release
[[ $(stat -c '%U:%G:%a' "$root") == root:root:750 && $(stat -c '%U:%G:%a' "$root/deploy.sh") == root:root:750 ]]
[[ ! -e "$root/.cutover-approved" && ! -L "$root/.cutover-approved" ]]
exec 9>"$root/.install.lock"
flock -n 9
[[ $(wc -l < "$1") == 1 ]]
read -r kind key ignored < "$1"
[[ "$kind" == ssh-ed25519 && "$key" =~ ^[A-Za-z0-9+/=]{60,100}$ ]]
ssh-keygen -l -f "$1" | grep -q '(ED25519)$'
current=$(mktemp -d)
trap 'rm -rf -- "$current"' EXIT
printf 'restrict,command="/usr/bin/sudo -n /opt/alegria-production/deploy.sh" %s %s\n' "$kind" "$key" > "$current/authorized_keys"
printf '%s ALL=(root) NOPASSWD: %s/deploy.sh ""\n' "$account" "$root" > "$current/sudoers"
visudo -cf "$current/sudoers"
visudo -cf /etc/sudoers
if row=$(getent passwd "$account"); then
  [[ "$row" == "$account:"*":$home:/bin/bash" ]]
  [[ -f "$home/.ssh/authorized_keys" && ! -L "$home/.ssh/authorized_keys" && ! -L "$home" && ! -L "$home/.ssh" ]]
  cmp -s "$current/authorized_keys" "$home/.ssh/authorized_keys"
  [[ -f "$rule" && ! -L "$rule" ]]
  cmp -s "$current/sudoers" "$rule"
else
  [[ ! -e "$home" && ! -L "$home" && ! -e "$rule" && ! -L "$rule" ]]
  useradd --system --user-group --home-dir "$home" --no-create-home --shell /bin/bash "$account"
  install -d -o root -g "$account" -m 0750 -- "$home" "$home/.ssh"
  install -o root -g "$account" -m 0640 -- "$current/authorized_keys" "$home/.ssh/authorized_keys"
  install -o root -g root -m 0440 -- "$current/sudoers" "$rule"
fi
visudo -cf /etc/sudoers
[[ $(stat -c '%U:%G:%a' "$home/.ssh/authorized_keys") == root:alegria-prod:640 ]]
[[ $(stat -c '%U:%G:%a' "$rule") == root:root:440 ]]
printf 'Dedicated key installed; production deployment is not armed.\n'
