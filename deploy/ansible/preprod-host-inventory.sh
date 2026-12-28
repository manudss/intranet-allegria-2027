#!/usr/bin/env bash
# Releve, en lecture seule, la disposition reelle de la preprod servie sur l'hote.
# Aucune ecriture, aucun demarrage, aucun arret. Aucune valeur de secret : les fichiers
# d'environnement ne sont ni lus ni affiches, et aucun conteneur n'est inspecte en detail.
set -uo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
export LC_ALL=C

section() { printf '\n===== %s =====\n' "$1"; }

section systeme
uname -srm
grep -E '^(PRETTY_NAME|VERSION_ID)=' /etc/os-release 2>/dev/null

section racines-opt
ls -la /opt 2>/dev/null
for root in /opt/alegria-managed /opt/alegria-preproduction /opt/alegria-ovh /opt/alegria-ci-contract; do
  section "arbre $root"
  if [ -d "$root" ]; then
    find "$root" -maxdepth 3 \( -type d -o -type f \) -printf '%M %u:%g %10s %p\n' 2>/dev/null | sort -k4
  else
    echo 'absent'
  fi
done

section racines-alegria-ailleurs
find / -xdev -maxdepth 4 -type d -name 'alegria*' -not -path '/proc/*' -not -path '/sys/*' 2>/dev/null | sort

section fichiers-compose-et-env-presence
find / -xdev -maxdepth 6 \( -name 'compose*.yml' -o -name 'compose*.yaml' -o -name '*.env' \) \
  -path '*alegria*' -not -path '/proc/*' -not -path '/sys/*' 2>/dev/null | sort
# Presence et droits seulement : le contenu des fichiers d'environnement n'est jamais lu.
for candidate in $(find / -xdev -maxdepth 6 -name '*.env' -path '*alegria*' 2>/dev/null | sort); do
  stat -c '%A %U:%G %s %n' "$candidate" 2>/dev/null
done

section catalogue-managed
if [ -f /opt/alegria-managed/catalog.json ]; then
  cat /opt/alegria-managed/catalog.json
else
  echo 'pas de catalog.json dans /opt/alegria-managed'
fi

section conteneurs
docker ps -a --format '{{.Names}} | {{.Image}} | {{.Status}} | {{.Ports}}' 2>/dev/null || echo 'docker indisponible'

section projets-compose
docker compose ls -a 2>/dev/null || echo 'docker compose indisponible'

section reseaux
docker network ls 2>/dev/null
for network in $(docker network ls --format '{{.Name}}' 2>/dev/null | grep -E 'alegria|mailman'); do
  printf -- '-- membres de %s\n' "$network"
  docker network inspect "$network" --format '{{range .Containers}}{{.Name}} {{end}}' 2>/dev/null
done

section volumes
docker volume ls 2>/dev/null

section ports-loopback
ss -ltnp 2>/dev/null | awk 'NR==1 || /127\.0\.0\.1|\[::1\]/' | head -40

section services
systemctl list-units --type=service --state=running --no-legend --no-pager 2>/dev/null \
  | grep -Ei 'caddy|alegria|mailman|mailpit|jitsi|nextcloud|docker' || true

section caddy-fichiers
for path in /etc/caddy /etc/caddy/Caddyfile /var/lib/caddy; do
  if [ -e "$path" ]; then stat -c '%A %U:%G %s %n' "$path" 2>/dev/null; fi
done
find /etc -maxdepth 3 -name 'Caddyfile*' 2>/dev/null | sort

section caddy-amonts
for conf in $(find /etc -maxdepth 3 -name 'Caddyfile*' 2>/dev/null | sort); do
  printf -- '-- %s\n' "$conf"
  grep -nE 'reverse_proxy|^\s*[a-z0-9.-]+\.alegria2027\.fr' "$conf" 2>/dev/null | head -40
done

section comptes
getent passwd alegria-preprod alegria-mail ubuntu 2>/dev/null
ls -la /usr/local/sbin 2>/dev/null | grep -Ei 'alegria' || echo 'aucune commande alegria dans /usr/local/sbin'

section fin
echo 'Releve termine. Aucune modification appliquee.'
