# Préproduction Alegria

Le workflow **Déployer la préproduction** se lance automatiquement après la réussite de la CI d’un push sur `main`. Il ne déploie que le commit validé, s’il est toujours en tête de `main`. Un lancement manuel reste disponible depuis `main` pour relancer le déploiement ou tester le commit de fusion virtuel d’une PR interne non brouillon avant sa fusion. Dans ce dernier cas, saisir son numéro dans `candidate_pr`. Le SHA testé est affiché ; si la PR ou sa base évolue, relancer avant la fusion. Le workflow crée deux images propres à la préproduction à partir de `Dockerfile.preview`, puis demande au compte SSH dédié du serveur de vérifier sa connexion Neon, de lancer les migrations et de démarrer le service. Il ne déclenche aucun déploiement Render, n'utilise aucun secret de production, ne lance pas de seed et ne copie aucune donnée d'un autre environnement.

## Mise en place (une fois)

1. La base persistante est `preview/main` / `neondb`. Avant tout accès public, vérifier que les données sont fictives et que les comptes de démonstration ne donnent accès qu’à la préproduction. Conserver les comptes de démonstration et les données existantes. Ne copier aucune donnée réelle. Ne jamais y relancer le seed. Vérifier que les anciennes exécutions du workflow Neon sont terminées et que le workflow fusionné ne vise plus cette branche. Préparer `preview/template` pour les branches jetables (données fictives seulement) et renseigner sa variable `NEON_PREVIEW_TEMPLATE_BRANCH_ID`. Si ce gabarit manque, les nouveaux déploiements jetables doivent échouer plutôt que de se rabattre sur une autre base.
2. Installer `compose.yml`, `check-database.cjs`, `runtime.env`, `migration.env`, `identity.env` et `hosts.env` dans `/opt/alegria-preproduction`, accessible uniquement par root (mode `0700` pour le dossier et `0600` pour les fichiers `.env`). `check-database.cjs` doit être en `0644` dans ce dossier : il ne contient pas de secrets et est monté en lecture seule pour le conteneur qui s’exécute sans privilèges. Dans `runtime.env` et `migration.env`, fournir uniquement `DATABASE_URL` vers l’adresse **directe** de la branche avec `?sslmode=verify-full` (pas d’URL alternative). Exception unique : `runtime.env` peut porter, en plus, le bloc Mailman des listes de la recette, et il doit alors le porter **en entier** — `ALEGRIA_MAILMAN_MODE=preproduction`, `ALEGRIA_MAILMAN_LIST_DOMAIN=test.liste.alegria2027.fr`, `ALEGRIA_MAILMAN_STAGE_INSTANCE=<créneau>`, `ALEGRIA_MAILMAN_CORE_URL=http://core:8001/3.1/`, `ALEGRIA_MAILMAN_CORE_USER=mailman-rest`, `ALEGRIA_MAILMAN_CORE_PASSWORD=<mot de passe du compte REST, jamais dans le dépôt>`, `ALEGRIA_MAILMAN_WRITE_ENABLED` et `ALEGRIA_MAILMAN_SYNC_ENABLED` (`true`/`false`), `ALEGRIA_MAILMAN_SYNC_INTERVAL_SECONDS` (15 à 3600). Le déploiement refuse un bloc incomplet, une autre mode, un autre domaine, un autre noyau, un mot de passe d’exemple, une écriture sans boucle, et tout bloc dans `migration.env`. L’écriture des listes n’est donc possible que sur la recette, jamais en production. Utiliser deux rôles uniques à cette branche : le rôle applicatif lit et modifie les données nécessaires, sans privilèges d’administration ni de migration ; le rôle de migration a les droits nécessaires aux migrations, et le serveur ne transmet jamais ses identifiants à l’application. Vérifier les droits sur les objets existants et ceux créés par les migrations. Dans `identity.env`, déclarer séparément `PREPROD_EXPECTED_HOST`, `PREPROD_RUNTIME_ROLE`, `PREPROD_MIGRATION_ROLE`, `PREPROD_EXPECTED_DB` et `PREPROD_EXPECTED_BRANCH_ID` d’après la console Neon. Remplir `PREPROD_FORBIDDEN_HOSTS` avec les hôtes Neon à ne jamais toucher (au minimum la production et le gabarit jetable), séparés par des virgules. Ne pas journaliser ces fichiers. Une fois la cible confirmée et les migrations autorisées, créer le marqueur root `.database-target-approved` dans ce répertoire. Sans lui, le déploiement s’arrête avant toute connexion à la base. Si la CI du premier push réussit avant la fin de la configuration initiale, le déclenchement automatique échoue sur ce garde-fou ; relancer le workflow une fois la cible vérifiée et le marqueur en place.
3. Installer `deploy.sh` sous `/usr/local/sbin/alegria-preproduction-deploy` avec propriétaire root. Installer la clé publique d'un compte SSH dédié `alegria-preprod`, sans mot de passe ni accès Docker, avec `restrict,command="/usr/bin/sudo -n /usr/local/sbin/alegria-preproduction-deploy"`. Dans sudoers, limiter ce compte à cette commande sans argument (`""`). Garder le script et ses fichiers hors de portée en écriture du compte SSH.
4. Dans l'environnement GitHub `preproduction`, limiter les déploiements à la branche `main` et enregistrer les secrets dédiés `PREPROD_SSH_HOST`, `PREPROD_SSH_KEY`, `PREPROD_SSH_KNOWN_HOSTS` (empreinte SSH vérifiée hors pipeline, pas de découverte au premier déploiement). Aucun accès Neon dans GitHub Actions.
5. Dans `hosts.env`, renseigner `PREPROD_INTRANET_HOST`, `PREPROD_SITE_HOST`, `PREPROD_MOBILE_HOST`. Intégrer le `Caddyfile` au serveur HTTPS et renseigner ces mêmes noms dans l'environnement du proxy seulement après avoir validé la provenance des données, l’isolation des comptes de démonstration, les règles applicatives et les dépendances. Publier des enregistrements DNS exacts pour les trois hôtes, sans toucher aux autres noms. Aucun port applicatif ne doit être accessible directement depuis Internet.

## Vérification et exploitation

- Après un déploiement, contrôler que le commit annoncé est celui de l'exécution GitHub et que `/health` répond sur chaque hôte depuis un réseau public. Vérifier aussi les écrans d’entrée et le refus des opérations privées sans compte de test ; la documentation d’API ne doit pas être accessible. Contrôler aussi que l'intranet, le site et Jour J utilisent chacun leur API de même origine. Vérifier les deux environnements existants séparément, sans mutation.
- Le mail sortant, les appels externes de géocodage et de calcul des trajets, et les images/connexions tierces des pages sont volontairement désactivés. Le tracé et le placement manuels restent possibles ; les fonds de carte externes ne sont pas chargés. Pour un essai de connexion/signature avec code, un canal de capture ou d'envoi de test distinct doit être configuré avant de modifier ce comportement. N'utiliser aucune clé de production.
- Un échec d'une migration empêche le démarrage de la nouvelle image. Si la nouvelle image ne passe pas son contrôle de santé, le script tente de relancer l'ancienne image. Cela **ne défait pas** les migrations déjà appliquées. En cas de schéma incompatible, rétablir le service uniquement après avoir vérifié les migrations et l'état de la branche préproduction.

## Bloc Mailman de recette, écrit depuis GitHub Actions



Le bloc `ALEGRIA_MAILMAN_*` du `runtime.env` n'est jamais posé à la main : la commande forcée `alegria-preproduction-mailman-env` l'écrit ou le retire, à partir d'un seul enregistrement JSON sur stdin (jamais d'argument : les arguments sont visibles dans `ps` et dans les journaux de sudo, pas stdin). Le mot de passe REST vient du secret `ALEGRIA_MAILMAN_REST_PASSWORD` au moment du déploiement et n'est jamais écrit ailleurs.



Mise en place, une fois :



1. Installer `deploy/ovh/mailman-env.py` en `/usr/local/sbin/alegria-preproduction-mailman-env` (root, `0755`), à côté de `execute-preproduction.py`, `plan-release.py` et `executor-state.py` dont il charge le contrat.

2. Ajouter au compte SSH de préprod une **seconde** ligne de commande forcée : `restrict,command="/usr/bin/sudo -n /usr/local/sbin/alegria-preproduction-mailman-env"`.

3. Dans l'environnement GitHub `preproduction`, rendre disponible le secret `ALEGRIA_MAILMAN_REST_PASSWORD` (le même que celui de l'installation Mailman).



Ensuite, le workflow de déploiement porte l'entrée `mailman_env` : `keep` (défaut) ne touche à rien, `on` écrit le bloc complet, `off` le retire. Le fichier visé est `<conf>/slot-files/runtime.env`, celui que l'exécuteur relit et valide — pas `/opt/alegria-preproduction/runtime.env`.



Garde-fous : le contrat `check_mailman` valide le bloc avant toute écriture ; l'écriture est atomique (fichier temporaire, `fsync`, `0600`, root, renommage) ; une sauvegarde horodatée `runtime.env.<UTC>.bak` est conservée ; et si la relecture `check_env` refuse le fichier écrit, l'ancien est restauré et la commande sort en erreur.
