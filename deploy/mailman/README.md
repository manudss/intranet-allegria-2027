# Alegria · listes bénévoles avec Mailman

Ce lot apporte un adaptateur Mailman Core et un test local qui n'utilise aucune donnée réelle. Il n'ajoute ni tâche planifiée, ni route intranet, ni migration, ni service de production. L'adaptateur ne permet les écritures qu'en HTTP sur une adresse de boucle locale, avec un domaine de test en `.example`. Les maquettes et le choix de la page sont séparés.

## Essai reproductible, sans livraison externe

Linux, Python 3.10+ et Node.js 22+. Installer les dépendances du projet avec `npm ci` (TypeScript 6), puis depuis la racine :

```sh
python3 -m venv /tmp/alegria-mailman-venv
/tmp/alegria-mailman-venv/bin/pip install -r deploy/mailman/lab/requirements.txt
/tmp/alegria-mailman-venv/bin/python deploy/mailman/lab/verify.py
```

Le test crée une base SQLite éphémère, démarre Mailman sur 127.0.0.1, répartit trois membres fictifs entre livraison immédiate et récap, crée les rôles de gestion, puis vérifie :

- Configuration d'une liste et première synchronisation sans mail de bienvenue, puis aucun écart au second passage.
- La contribution du responsable arrive dans le récepteur SMTP local ; celle d'un autre membre attend validation. Un expéditeur extérieur ne peut pas écrire.
- Un message de plus de 30 Kio ne déclenche pas de digest avec `digest_size_threshold=0`. `mailman digests --periodic --list …` regroupe ensuite les messages diffusés, jamais celui encore en attente, et adresse le digest au seul membre qui l'a choisi.
- Une demande de retrait sans approbation ne change pas les membres ; le retrait explicite depuis la source intranet converge ensuite.

La tâche hebdomadaire devra vivre sur le futur hôte Mailman, dans le fuseau Europe/Paris, et ne cibler que les listes activées; aucune autre tâche quotidienne de digests ne devra traiter ces listes. On ne configure pas ce rythme par `digest_volume_frequency`, qui est le numéro de volume.

## Raccordement à préparer côté intranet

- Seul le domaine des équipes bénévoles est concerné. Utiliser `VolunteerTeam.id`, `parentTeamId`, `organizationKind` et les appartenances actives, séparément de la matrice des droits. Résoudre et dédupliquer les identités et adresses vérifiées avant toute comparaison. Ni les prénoms sur l'organigramme, ni le champ libre `role` ne confèrent le droit de modérer ou d'envoyer.
- L'intranet doit garder les alias stables, les préférences, les règles d'envoi et l'état d'activation. Une liste s'appuie sur un ensemble explicitement autorisé : ne pas inscrire rétroactivement les équipes historiques non classées. Rendre indépendants la création de la structure, la simulation, la synchro et l'ouverture de l'envoi. Les exemples d'adresse ne sont ni un domaine décidé ni des adresses réservées.
- Rejouer une synchro après chaque modification pertinente et via une tâche de rattrapage, avec verrou par liste, instantané stable et mise en pause en cas d'écart hors périmètre. Bloquer le routage d'une nouvelle liste tant que membres et politique n'ont pas été validés. Ne pas supprimer automatiquement les listes introuvables dans une lecture partielle. Prévoir une comparaison puis un test sans envoi avant d'ouvrir un relais.
- Prévisualiser les écarts dans l'intranet uniquement pour les admins autorisés, sans enregistrer des adresses privées dans les logs. Prévoir une file de modération et des droits par liste; le droit modérateur ne doit pas donner accès aux réglages globaux. Désactiver l'auto-inscription et l'auto-désinscription dans la voie d'administration publique. Une demande de désinscription ou de changement d'engagement peut passer par l'intranet, sans que l'appartenance bascule en dehors de la source de vérité.
- Avant toute mise en service réelle : choisir le domaine SMTP dédié et valider avec l'hébergeur l'entrée/sortie SMTP et le quota ; tester les signatures et la délivrabilité transmise, les rebonds et les limites par domaine. Ne pas supposer que le service d'e-mails transactionnels couvre les listes. Ne pas pointer les MX du domaine principal sur le service de listes. REST n'est jamais exposé à Internet ; routage réduit aux points d'entrée strictement nécessaires. Le contrôle des droits d'envoi doit vérifier l'identité de l'expéditeur en amont de Mailman : les en-têtes d'adresse seuls ne prouvent pas son identité. Fermer les voies mail `-join`, `-leave`, `-request`, `-subscribe`, `-unsubscribe` et l'interface d'auto-inscription. Valider côté SMTP les voies réellement nécessaires pour rebonds, modération et réponses.
- Sans sauvegarde Mailman, les listes et leurs membres peuvent être recréés à partir de l'intranet. En revanche, les messages en attente, les digests non envoyés et l'état des rebonds ne peuvent pas être reconstruits à partir de ces données. Aucune décision de conservation n'est prise dans ce lot.


### Profil d'hebergement Mailman (catalogue Ansible)

`deploy/ansible/render_profiles.py` connait desormais un profil `mailman`, rendu et verifie
hors ligne comme les trois profils existants (Nextcloud, visio, boite de capture). Il ne
tire aucune image et ne touche a aucun hote : il produit un Compose de revue.

Deux services, tous en `pull_policy: never` avec des empreintes fournies par l'operateur :

| Service | Role | Exposition |
| --- | --- | --- |
| `core` | Noyau Mailman, API REST et LMTP | `127.0.0.1:191xx:8001` uniquement |
| `database` | Base dediee du noyau | aucune |

Le MTA ne fait pas partie de ce lot. Le noyau expose deja LMTP sur le reseau interne, et la
passerelle SMTP sera un profil separe : c'est elle qui remettra les messages entrants.

Contraintes posees dans le rendu : un fichier d'environnement par conteneur dans
`/etc/alegria-managed/mailman/`, deux volumes nommes (`core-var`, `mailman-db`), et un reseau
`mailman` **interne**, sans route sortante. Aucun port SMTP (25, 465, 587) n'est
publie, aucun MX n'est cree, et l'API REST n'est jamais joignable depuis Internet. La
passerelle SMTP separee, les MX du sous-domaine de listes et le relais sortant restent des
etapes distinctes, a prouver avant toute mise en service.

Images : `maxking/mailman-core` et le Postgres officiel sont valides. Les deux images sont
epinglees par empreinte dans l'inventaire, jamais par tag, comme le profil Nextcloud.

Il n'y a pas d'entree de catalogue a ecrire : `apply.py` ne gere que trois interfaces HTTP sans
etat, et Mailman a un etat, des volumes et des fichiers d'environnement. Le profil de rendu est
donc le bon endroit, et la passerelle SMTP reste un profil distinct, a construire plus tard.

### Installation sur l'hote declare

Le workflow `Alegria Mailman install (declared host)` installe la pile, et seulement elle :
il ne touche ni l'application, ni les routes, ni le broker de production. Il vit dans
l'environnement protege `alegria-mailman`, avec ses propres identifiants SSH.

Entrees du dispatch :

| Entree | Role |
| --- | --- |
| `mode` | `check` (defaut) valide l'entree sans toucher l'hote ; `install` applique ; `verify` controle la pile en lecture seule ; `bootstrap` pose seulement la cle dediee |
| `core_image` | image du noyau, epinglee par empreinte |
| `database_image` | image de la base, epinglee par empreinte |
| `port` | port REST en boucle locale, entre 19100 et 19199 |
| `pull_images` | `no` (defaut) exige que les images soient deja sur l'hote ; `yes` les tire par empreinte, jamais par tag |
| `api_container` | conteneur applicatif a rattacher au reseau interne (vide = aucun) |

Secrets de l'environnement, jamais dans le depot : `ALEGRIA_MAILMAN_SSH_HOST`,
`ALEGRIA_MAILMAN_SSH_USER`, `ALEGRIA_MAILMAN_SSH_KNOWN_HOSTS`, **soit** une cle dediee
`ALEGRIA_MAILMAN_SSH_KEY`, **soit** le mot de passe de l'utilisateur
`ALEGRIA_MAILMAN_SSH_PASSWORD`, et deux mots de passe seulement :
`ALEGRIA_MAILMAN_POSTGRES_PASSWORD` (base dediee) et `ALEGRIA_MAILMAN_REST_PASSWORD`
(compte REST du noyau).

Amorcage par mot de passe : si `SSH_KEY` est vide et `SSH_PASSWORD` present, le workflow
installe `sshpass` sur le runner et se connecte par mot de passe, sans jamais l'ecrire dans
les logs (il est masque, et `sshpass` le lit dans l'environnement, pas dans la ligne de
commande). Un run `install` ou `bootstrap` genere alors sur le runner une paire ed25519
dediee a Mailman, pose la cle publique dans les `authorized_keys` de l'utilisateur SSH, et
publie la cle privee en artefact d'un jour. Il reste a la coller dans `ALEGRIA_MAILMAN_SSH_KEY`
puis a supprimer l'artefact : les runs suivants utilisent la cle. L'empreinte de l'hote reste
verifiee (`StrictHostKeyChecking=yes`) : `ALEGRIA_MAILMAN_SSH_KNOWN_HOSTS` est requis dans
les deux modes, et aucun TOFU n'est fait.

Le playbook d'amorcage verifie aussi que l'utilisateur SSH pilote `docker`. S'il ne le peut
pas, il ajoute cet utilisateur au groupe `docker` en `become`, avec le mot de passe du compte
SSH (`ansible_become_password`, alimente par le meme secret `ALEGRIA_MAILMAN_SSH_PASSWORD`,
jamais journalise), puis rouvre la session et recontrôle. Rien n'est devine : si `docker`
reste inaccessible, le playbook s'arrete en publiant les faits releves en lecture seule
(`id`, groupe `docker`, `sudo -n`). Le groupe `docker` equivaut a un acces root sur l'hote :
c'est une decision d'exploitation, prise ici parce que Mailman est installe par ce compte.

Le workflow compose lui-meme les deux fichiers d'environnement a partir de ces deux valeurs.
Tout le reste est fixe dans le depot (`mailman_plan.environment`) : `DATABASE_TYPE=postgres`,
`DATABASE_CLASS=mailman.database.postgresql.PostgreSQLDatabase`, `MAILMAN_REST_USER=mailman-rest`,
`MAILMAN_REST_PORT=8001`, `MM_HOSTNAME=0.0.0.0`, `POSTGRES_DB=mailmandb`, `POSTGRES_USER=mailman`,
et une `DATABASE_URL` construite vers le service `database`, port 5432.

Le planificateur garde sa validation stricte sur le resultat compose : utilisateur, base ou mot
de passe differents entre `DATABASE_URL` et la base, hote autre que `database`, compte REST
inattendu, valeur sur plusieurs lignes ou avec une espace, variable inconnue, image non
epinglee — tout cela est refuse avant le moindre contact avec l'hote. Une valeur vide est
refusee de la meme facon.

Ce que l'installation fait : cree `/opt/alegria-managed/mailman` en `0700`, ecrit les deux
fichiers d'environnement en `0600`, rend le Compose, verifie que les deux images sont deja
presentes (le profil ne tire jamais d'image), demarre le projet `alegria-target-mailman`,
attend la base puis la reponse REST en boucle locale, et rattache si demande le conteneur
applicatif au reseau `alegria-target-mailman_mailman`.

Ce qu'elle ne fait pas : aucun MTA, aucun port 25/465/587 publie, aucun MX, aucune route
sortante sur le reseau `mailman`, et l'API REST reste en `127.0.0.1`. Un message poste dans
une liste ne peut donc pas quitter l'hote tant que la passerelle SMTP n'existe pas.

Cote application, la boucle de synchronisation joint le noyau par le reseau interne :
`MAILMAN_CORE_URL=http://core:8001/3.1/`, avec `MAILMAN_CORE_USER=mailman-rest` et
`MAILMAN_CORE_PASSWORD` identique a `ALEGRIA_MAILMAN_REST_PASSWORD`, `MAILMAN_LIST_DOMAIN`,
`MAILMAN_MODE`, `MAILMAN_SYNC_ENABLED` et `MAILMAN_SYNC_INTERVAL_SECONDS=60`. Sans le
rattachement du conteneur applicatif, la boucle tourne et signale `stale` : c'est le symptome
attendu d'un reseau non partage.

Le mode `verify` ne change rien : il lit l'etat des conteneurs, interroge la REST en boucle
locale, verifie qu'aucun port 25/465/587 n'ecoute, que le reseau Mailman est interne, et
compte les listes presentes dans le noyau. Il sert de test reproductible apres installation,
sans terminal sur l'hote.

Rejeu : le role est idempotent avec les memes entrees. Pour repartir de zero, retirer le
projet Compose et son repertoire, puis rejouer ; les listes et leurs membres se reconstruisent
depuis l'intranet par la synchronisation. Les messages en attente, les digests non envoyes et
l'etat des rebonds ne se reconstruisent pas.

## Documentation de référence

- [REST Core](https://docs.mailman3.org/projects/mailman/en/latest/src/mailman/rest/docs/rest.html), [listes](https://docs.mailman3.org/projects/mailman/en/latest/src/mailman/rest/docs/lists.html), [configuration](https://docs.mailman3.org/projects/mailman/en/latest/src/mailman/rest/docs/listconf.html).
- [Membres](https://docs.mailman3.org/projects/mailman/en/latest/src/mailman/rest/docs/membership.html), [modération des adhésions](https://docs.mailman3.org/projects/mailman/en/latest/src/mailman/rest/docs/sub-moderation.html).
- [Envoi des digests](https://docs.mailman3.org/projects/mailman/en/latest/src/mailman/commands/docs/digests.html), [installation et MTA](https://docs.mailman3.org/en/latest/config-core.html).

## Vérifier le raccordement à l'organigramme (#95)

Le lecteur et la projection existent, mais aucun module Nest, job ou endpoint ne les appelle. Le lecteur SQL n'utilise qu'une seule lecture pour `volunteer_teams`, `volunteer_team_memberships` et les identifiants de `volunteers`. Il ne lit ni le champ libre `role`, ni les adresses des fiches. Une preuve d'adresse, apportée comme entrée, reste indispensable. Sans le schéma présenté en #95, la lecture échoue explicitement; elle ne renvoie pas un répertoire vide qui pourrait être interprété comme un retrait de tous les bénévoles.

Les tests fictifs du module couvrent une commission qui rassemble plusieurs équipes, une liste de discussion locale et une liste générale du COPIL. Les règles sont encore déclarées explicitement pour chaque liste : aucun nœud créé par le manifeste ne déclenche une règle. Pour les affectations, le prototype retient la période d'engagement avec une fin inclusive. Il signale les adresses manquantes ou partagées, et ne renvoie aucun roster partiel. Aucun nœud historique non classé, rôle libre ou parent d'une autre branche ne peut accorder un rôle de gestion. Le choix d'utiliser ou non l'adresse d'un bénévole sans compte vérifié ne fait pas partie de ce prototype.

Avant d'ouvrir la fonctionnalité :

1. Sur une base PostgreSQL fictive séparée, appliquer les vraies migrations jusqu'à #95, importer un arbre fictif, puis prouver qu'il n'active ni liste ni mail. Vérifier une branche de niveau commission, sous-commission et équipe, ainsi qu'un bénévole sans équipe.
2. Alimenter la source de preuve retenue dans cette même cible. Vérifier membre en cours, futur, expiré, adresse modifiée, adresse commune, utilisateur désactivé et responsable sorti d'une commission. Vérifier que les droits applicatifs n'ont pas changé.
3. Faire évoluer les abonnements par ajout/retrait, déplacer une équipe et modifier un mode de livraison. Comparer les écarts avant application puis vérifier absence de doublons, maintien de l'alias au renommage et perte du droit de gestion par le responsable sorti. Après dérive ou absence de preuve, suspendre le routage et afficher l'erreur sans publier de roster partiel. Vérifier la révocation même en cas d'incident de synchronisation.
4. Recréer Mailman à partir d'une instance vide et comparer listes, paramètres, modes de livraison et droits. Seules les listes explicitement activées sont concernées. Activer sur un domaine fictif avec réception locale, tester la réception et les refus pour les trois politiques; vérifier la confidentialité et le fait que l'annuaire ne fournit aucune adresse inactive ni individuelle. À la fin, couper le relais de test et vérifier le nettoyage.

### Plusieurs listes pour une commission

Un alias, une règle de publication et une préférence de livraison par liste. Les essais distinguent :

| Liste | Destinataires |
| --- | --- |
| Responsables | Membres de préparation directement affectés à l'instance, commission ou sous-commission. |
| Préparation | Responsables de la commission et des sous-commissions. N'inclut pas les équipes Jour J. |
| Diffusion | Préparation et bénévoles Jour J, dans les équipes rattachées ou rattachés sans équipe. |

La présence d'une personne dans plusieurs groupes ne donne qu'une inscription dans un même alias. Si l'expéditeur écrit à deux alias, ce sont deux distributions, sans garantie de déduplication entre elles. Un alias enfant n'est jamais membre de la liste parente. Chaque liste garde sa politique d'envoi et ses auteurs autorisés, indépendamment des appartenances multiples. La liaison avec l'instance parente ne confère ni droit d'accès supplémentaire ni droit d'envoyer. En particulier, être membre de Transport ne donne pas automatiquement les droits de Logistique dans l'intranet, et être membre de Logistique ne donne pas automatiquement accès à Transport. Une liste de diffusion Logistique peut recevoir les membres de Transport en vertu de sa règle d'audience explicite, sans changer leurs droits Intranet. Les droits plus fins restent à configurer avec les équipes ; ni le branchement de l'organigramme ni l'abonnement à un alias ne modifient les rôles.

La lecture compatible avec #95 ne sait pas encore lire les liens Jour J sans équipe dans la base. Ils doivent être fournis par une source explicite, cohérente avec le même instantané ; aucune liste de diffusion de branche ne produit de roster si ce jeu de données est indisponible. Ce contrat n'ajoute ni migration, ni alias automatique, ni route, ni permission.

### Signal après une mutation d'équipe

Les routes de création, modification et retrait d'une équipe ou d'un rattachement peuvent signaler une modification une fois l'écriture terminée. Une lecture, un refus de droits ou un échec de l'écriture ne signale rien. Le signal ne contient ni adresse, ni identifiant, ni autre donnée du bénévole. Il indique seulement qu'il faut relire l'organigramme et les règles de listes explicitement configurées.

L'application ne fournit **aucun** `VOLUNTEER_MAILING_MUTATION_PUBLISHER`. Le signal est donc inactif par défaut, sans appel réseau, et aucun job de synchronisation n'est enregistré. Un futur fournisseur devra enregistrer la demande sans contacter Mailman depuis la requête HTTP. L'échec du signal ne transforme pas une écriture déjà effectuée en erreur côté utilisateur. Avant d'en faire une garantie de synchronisation, prévoir une reprise durable et un rattrapage vérifiable ; ce point de raccordement n'est ni un journal transactionnel, ni un worker de production.

La répétition locale a branché ce signal sur une file de test et exécuté les vrais handlers d'équipe et de rattachement sur PostgreSQL éphémère avec #95, puis synchronisé un vrai Mailman Core et vérifié la réception dans une capture SMTP locale. La classification de l'équipe et la règle de l'alias sont injectées dans le banc : la route actuelle ne permet pas encore de choisir le parent d'organisation. Ce test ne valide ni les droits d'envoi réels, ni le circuit d'activation, ni l'authentification de l'intranet hors du banc.

### Domaine des listes et données d'essai

`ALEGRIA_MAILMAN_LIST_DOMAIN` désigne le domaine des adresses de liste à fournir au futur point de configuration. `liste.alegria2027.fr` est le seul domaine accepté en mode production. Le constructeur refuse aussi le domaine de recette avant toute requête si le mode est production. Aucun service ne s'active en lisant cette variable ; la configuration effective du fournisseur Mailman reste à faire. Les alias existants ne changent pas par renommage. L'adaptateur garde ses écritures réservées aux domaines `.example` sur la boucle locale.

Le banc peuple une base PostgreSQL éphémère avec cinq comptes fictifs et leurs bénévoles liés, puis crée cinq listes d'exemple (équipe, responsables, commissions, tous les bénévoles de la commission et COPIL). Les comptes d'essai n'ont pas de mot de passe ni d'authentification de production, et les adresses injectées ne sont considérées vérifiées que dans le banc. Aucune écriture dans l'intranet de production, aucun envoi de bienvenue, aucun accès à un relais réel. Un essai vers la boîte Mailpit d'Alegria exige une voie d'accès distinctement autorisée ; les identifiants prévus pour un autre service ne sont pas utilisés.

Pour l'entrée SMTP de production, ne pas modifier les MX existants. Préférer une entrée distincte si elle est disponible et vérifiée. Si l'adresse IP SMTP est partagée, tester d'abord en parallèle une passerelle qui sépare strictement par destinataire : domaine de test vers Mailpit, domaine des listes vers Mailman en LMTP privé, tous les autres refusés avant la transmission du message. Tester depuis l'extérieur la réception de chaque domaine, le refus des adresses hors périmètre et l'absence de livraison croisée. Ne publier le MX du seul sous-domaine de listes qu'après ces preuves et la validation du relais sortant. Mailpit est une boîte de capture, pas un relais de production.

Dev et préprod partagent uniquement le domaine d'alias `test.liste.alegria2027.fr`, distinct du domaine de production `liste.alegria2027.fr` et du domaine des boîtes de capture `test.alegria2027.fr`. Le mode doit être explicite. En dev et préprod, le constructeur refuse le domaine de production avant toute requête. Il exige aussi un identifiant stable et unique par installation ou prévisualisation : par exemple `alegria-dev-dev01-exemple` et `alegria-preprod-pre01-exemple`. Même dans le domaine de test, un alias d'une autre installation est refusé. Le préfixe ne remplace pas la séparation des domaines. Le futur déploiement doit également avoir un Mailman de test séparé et des accès distincts, sans identifiants de la production ; aucune écriture API distante n'est activée ici. Aucun MX, y compris celui du domaine d'alias de test, n'est publié par ce code.

### Installer, relancer et reconstruire le banc privé

Le script `deploy/mailman/lab/service.py` pilote un Mailman Core 3.3.10 déjà installé dans
un environnement Python isolé. Il ne modifie ni service système, ni DNS, ni réseau public. Utiliser
un utilisateur non privilégié, un dossier d'état privé, une base intranet fictive distincte et une
capture SMTP locale réservée aux données fictives. Les paramètres et identifiants Core ne sont pas
partagés entre installations. Exemple, avec une capture de test déjà démarrée sur `127.0.0.1:18252` :

```sh
python3 -m venv /tmp/alegria-mailman-venv
/tmp/alegria-mailman-venv/bin/pip install -r deploy/mailman/lab/requirements.txt
PY=/tmp/alegria-mailman-venv/bin/python
SVC=deploy/mailman/lab/service.py
STATE=/tmp/alegria-core-fixture
"$PY" "$SVC" install --state "$STATE" --rest 18191 --lmtp 18024 --smtp-capture 18252
"$PY" "$SVC" start --state "$STATE"
"$PY" "$SVC" status --state "$STATE"
"$PY" "$SVC" restart --state "$STATE"
"$PY" "$SVC" stop --state "$STATE"
```

`restart` conserve le même état Core et les mêmes accès REST. `install` ne démarre rien et refuse
d'écraser une installation existante. Pour reconstruire, arrêter l'ancienne instance en conservant
son état, installer une instance vide dans un autre dossier, initialiser le domaine `.example` par
REST privé, puis demander explicitement une réconciliation complète de la base fictive. L'ancienne
base Mailman n'est pas nécessaire pour reconstruire la configuration et les membres ; la file de
modération, les archives, les rebonds et l'historique des messages ne font pas partie de cette reconstruction.

Le module `volunteer-mailing-rehearsal` fournit un producteur PostgreSQL et un worker appelables dans
le banc dédié, mais n'est pas chargé par le module standard. Il ne fournit aucun résultat actif sans
`enabled: true`. Le banc initialise seul la table `volunteer_mailing_rehearsal` (pas de migration
applicative), fixe au préalable les listes et destinataires fictifs autorisés et construit le worker
pour le mode `lab` uniquement. Sur mutation réussie, seuls deux compteurs de génération persistants
permettent le rattrapage ; aucune adresse ni donnée de bénévole n'est loggée ou placée dans la file.
Un verrou PostgreSQL empêche deux workers pour le même banc d'appliquer le même instantané en parallèle.
Le worker marque la génération traitée après succès ; si le processus s'arrête entre les écritures
Mailman et ce point, il relit le roster et converge au prochain passage. Un signal concurrent laisse la
génération suivante à traiter. `requestRepair()` est le point d'entrée du rattrapage explicite après un
arrêt, une interruption de notification ou une reconstruction ; aucune cadence automatique n'est installée.
Le signal d'interception n'est pas transactionnel avec l'écriture intranet (la demande complète de
rattrapage couvre cette fenêtre côté banc). Le candidat de vraie recette doit encore raccorder ce
rattrapage à son propre exécuteur et vérifier ses permissions, son accès et son isolation avant activation.

Ce script n'installe ni n'active les aliases dev/préprod réels. La première preuve ne couvre que des alias
`.example`, avec des adresses fictives et la capture SMTP locale. Pour utiliser les domaines de recette
réservés, il reste à valider un service de recette distinct, son point d'entrée privé, une voie sortante
restreinte et la décision de déploiement. Aucun accès de production n'est nécessaire.

### Recette de la PR empilée sur l'organigramme (#95)

Le job **Mailman install and restart (loopback fixtures)** du candidat empilé rejoue aussi les mutations
intranet sur PostgreSQL éphémère et le vrai Core 3.3.10. Il prépare une copie temporaire des contrôleurs,
du service, de la migration, de l'adaptateur et du worker du commit testé, avec gardes et données factices.
Il ne prend aucun secret de GitHub et n'utilise ni Render, ni Neon, ni Mailpit distant. Séparément,
l'intranet de la preview Render standard peut afficher `/recette-annuaire`, une page de consultation
avec données fictives et listes inactives, sans compte ni envoi. Cette page ne commande pas la
synchronisation : le Core et le SMTP de capture de la CI ne sont pas joignables depuis Render.

### Rejouer localement sous Windows

Depuis la racine du dépôt, avec Docker Desktop démarré en mode conteneurs Linux :

```powershell
.\deploy\mailman\lab\rehearse.ps1
```

La construction récupère les dépendances. L'exécution n'a aucun réseau, port publié, volume hôte
ou identifiant. Elle affiche le résultat du vrai scénario fictif, puis retire son conteneur et son
propre tag temporaire. Cette option locale utilise le terminal, pas l'interface HTTPS privée.

### Déclencher le scénario depuis une interface jetable

L'image `deploy/mailman/lab/interactive/Dockerfile` contient un lanceur HTTP et le même banc
Intranet → PostgreSQL fictif → Mailman Core → capture locale. L'interface lance un seul scénario,
constate le résultat, ne demande aucune adresse et ne montre que les constats de validation. Les
ports Core, LMTP, PostgreSQL et SMTP restent privés. L'image écoute seulement sur la boucle locale,
et le job CI la démarre avec `--network none`, sans publier de port, sans volume et sans secret.
Les dépendances sont installées à la construction, jamais durant le scénario. Le job vérifie que la
page est disponible, qu'un appel extérieur est refusé et que la demande autorisée renvoie les trois
preuves de réception locale, retrait et reconstruction. L'image n'est ni poussée ni déployée par CI.

Cette interface séparée n'est pas le service Render standard de l'annuaire. Pour la rendre accessible
sur une URL temporaire, il faudrait une voie web authentifiée et autorisée (exemple : accès local par
un tunnel privé vers l'interface seule). Il ne faut ni ouvrir Core ou la capture, ni configurer un
relais ouvert. Aucune infrastructure de ce type n'est provisionnée ici. Le job et sa page sont rejouables
sur un hôte de test isolé, sans source de données ou configuration de production.

Le candidat de recette contient aussi un mode HTTPS opt-in, qui refuse de démarrer sur Render sans
nom d'hôte exact, échéance UTC de quatre heures au maximum et vérificateur d'un mot de passe aléatoire
jetable. La page, les ressources et la commande exigent cet accès ; le scénario vérifie également
l'origine HTTPS et n'accepte aucun paramètre ou destinataire. L'accès expiré est refusé. Ce mode ne
crée ni service, ni secret, ni route sur Render. La validation sur un hôte réel et la remise privée du
mot de passe restent des étapes distinctes. Ne pas utiliser un mot de passe existant : le vérificateur
est réservé à une valeur aléatoire d'au moins 32 octets d'entropie.

### Campagne fonctionnelle des 19 listes de reference

`deploy/mailman/lab/reference/` deroule les 19 listes du referentiel sur un vrai noyau
Mailman, sans VPS : vraie migration, vrai `MailingListsService`, vrai worker, vrai adaptateur.
Le noyau tourne en boucle locale sur un domaine `.example`, avec une capture SMTP qui n'accepte
que des adresses fictives. Aucun port n'est publie, aucun MX n'existe.

```sh
python3 -m venv /tmp/alegria-mailman-venv
/tmp/alegria-mailman-venv/bin/pip install -r deploy/mailman/lab/requirements.txt
work=$(mktemp -d)
bash deploy/mailman/lab/reference/prepare.sh "$work"
/tmp/alegria-mailman-venv/bin/python deploy/mailman/lab/reference/run-reference.py "$work"
```

Ce qui est verifie, dans l'ordre : la migration cree les 19 listes sans doublon ; les 19 sont
pretes avec l'audience hierarchique attendue (une commission ecrit a ses sous-commissions) ;
une synchronisation reelle cree les 19 listes avec les bons membres, les gestionnaires en
proprietaire et moderateur, sans mail de bienvenue ; un second passage ne change rien ; un
gestionnaire sans adresse confirmee bloque sa seule liste sans toucher au noyau ; « tout
recréer » reconstruit les 19 listes depuis un noyau vide ; une base neuve migree de zero
converge vers les memes 19 listes.
