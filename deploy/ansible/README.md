# Alegria : opérations Ansible, recette sans fournisseur

**Ne pas fusionner, déployer ni armer avant revue.** Cette PR prépare la mécanique des opérations. Le workflow de recette n'a aucun secret, ni `environment`, ni accès SSH à OVH, ni appels Render/Neon. Il cible un runner Ubuntu GitHub jetable. Il ne remplace aucun workflow existant. Le workflow d'inspection OVH est bloqué par défaut, ne s'exécute que sur `main` avec un environnement dédié et n'envoie aucun POST à l'API VPS. Il n'appelle que le serveur OAuth (demande de jeton) et des GET VPS.

| Commande | Recette | Pour le VPS |
| --- | --- | --- |
| Installer à neuf (`fresh`) | Catalogue vierge, trois conteneurs de recette, écoute loopback, tests HTTP. Refus d'un second `fresh`. | Le rôle sait installer le moteur Docker sur système Ubuntu neuf, mais cette branche n'a ni autorisation de rebuild, ni amorçage, ni enchaînement réel. |
| Ajouter un service (`service`) | Ajoute exactement un service HTTP fictif, conserve les images, ports, conteneurs et réponses existants. | Format dédié aux conteneurs stateless HTTP non privilégiés. Les familles persistantes demandent leurs propres rôles (ports, volumes et propriétaire). |
| Déployer/redéployer les interfaces (`interfaces`) | Remplace les trois images de recette, recrée de façon explicite avec digest inchangé, refuse une version qui ne passe pas sa santé et vérifie le retour à la version saine. | Il reste à livrer et valider les vraies images/routes, les réglages applicatifs et le contrat de déploiement Alegria. Le rôle séparé `route_preview` rend uniquement le candidat Caddy pour les trois hôtes du runtime combiné déjà prévu par le dépôt. La recette vérifie les chemins `/site` et `/m`, le blocage des docs API et le proxy loopback. Ni activation Caddy, ni DNS, Auth ou migrations. |

Pour chacune, Ansible applique un petit catalogue déclaratif validé plus un exécuteur root limité au répertoire et projet Compose dédiés. Sur le runner, le catalogue ne contient que les images construites pour lui dont l'ID est vérifié par le moteur. Sur un hôte déclaré, tags et builds sont refusés. Les ports sont loopback ; les bridges distincts évitent un réseau partagé de services, **ce n'est pas une politique d'egress**. Un échec connu restaure le catalogue antérieur si le moteur répond. L'intention est écrite avant mutation ; une interruption non résolue impose une revue avant rejeu. Ce point n'est pas une garantie de zéro interruption. Aucun volume de données n'est déclaré ou réinitialisé.

## Frontière de l'installation à neuf

1. Avant toute autorisation destructive, créer un compte machine de lecture OVH limité à **la seule cible qualifiée**, avec les actions `vps:apiovh:get` et `vps:apiovh:images/available/get`. Configurer `alegria-ovh-readonly` (branche `main` et approbateur, `OVH_READONLY_SERVICE`, `OVH_READONLY_CLIENT_ID`, `OVH_READONLY_CLIENT_SECRET`) et activer uniquement le job d'inspection avec `ALEGRIA_OVH_INSPECT_ENABLED`. La lecture complète (`ovh_plan.py` sans `--public-summary`) doit être faite dans un contexte privé approuvé : sans ID, elle liste le catalogue ; avec l'ID retenu, elle confirme son nom. Le workflow de ce dépôt public ne publie qu'un statut, jamais le nom du VPS, sa zone ou les ID d'images remontés par l'API. Pour la confirmation automatisée publique, lire l'ID préalablement vérifié depuis le secret optionnel `OVH_READONLY_REVIEWED_IMAGE_ID`, jamais depuis une entrée de dispatch visible. Conserver les preuves détaillées hors du dépôt et de ses journaux. Une réussite n'établit pas le droit de rebuild.
2. Sur cible OVH jetable autorisée, qualifier séparément un environnement de réinstallation **distinct**, avec l'action IAM `vps:apiovh:rebuild` pour la cible exacte et des droits minimaux de lecture pour terme de la tâche. Le `POST /v1/vps/{serviceName}/rebuild` (bêta) prend `imageId`, `publicSshKey` ou `sshKey`, et un éventuel `postInstallScript`. La syntaxe simulée ne confirme pas les effets sur le compte. Un succès HTTP n'est qu'une tâche ; confirmer son type et son ID, puis attendre `done`. Ne jamais rejouer un POST si la réponse est perdue. Ne présumer ni l'absence de mot de passe envoyé par OVH ni l'absence de données à préserver sur une cible différente.
3. Avant le premier SSH, un canal authentifié indépendant doit rapporter la clé publique **hôte** liée à cette cible et au nouveau démarrage. L'injection d'une clé publique **client** ne fait pas cela. `host_identity.py` vérifie la concordance avec le reçu et une empreinte obtenue indépendamment, puis génère un `known_hosts` privé. La recette vérifie avec OpenSSH sur loopback que la bonne clé passe et qu'une autre est refusée. Elle ne fournit pas le canal d'enrôlement OVH. Ne pas employer TOFU, `StrictHostKeyChecking=no`, un `ssh-keyscan` accepté seul, ni une clé privée dans le script OVH ou le dépôt. Un canal à jeton ponctuel, court, expirant et lié à la demande ne peut être retenu qu'après preuve réelle et sans secret durable dans le premier démarrage.
4. Une fois l'identité vérifiée, un workflow protégé distinct peut lancer Ansible avec un compte de configuration à durée courte, puis supprimer l'accès d'amorçage dans son exécution et vérifier que l'ancienne clé ne fonctionne plus. Le compte de stage existant ne donne pas ce droit. Le stage permanent préprod, la migration additive, la promotion de routes et le déploiement prod restent des opérations distinctes. Pas de terminal manuel ni de runner auto-hébergé du dépôt public sur la cible.
5. Avant de proposer le rebuild du VPS de rodage : prouver le parcours complet sur cible qualifiée et obtenir son approbation explicite. Revoir les profils Caddy et services, l'exposition et les certificats, les volumes à recréer, les répertoires, les rôles et secrets approuvés et la séparation des trois bases. Ne jamais réinitialiser, reseeder ou réorienter la base Neon de production ni le Render historique par cette commande.

Documentation OVH : [images](https://developers.eu.ovhcloud.com/reference/bare-metal-cloud/vps/images/#listVpsAvailableImages), [rebuild](https://developers.eu.ovhcloud.com/reference/bare-metal-cloud/vps/servers/#rebuildVps), [tâche](https://developers.eu.ovhcloud.com/reference/bare-metal-cloud/vps/servers/#getVpsTaskV1), [compte machine OAuth](https://docs.ovhcloud.com/en/guides/account-and-service-management/account-information/authenticate-api-with-service-account.md). GitHub Actions exécute et Ansible configure. GitHub Deployments peut afficher les statuts des environnements protégés, sans configurer le serveur lui-même.

## Draft profiles without inventory values

`render_profiles.py` validates a privately provided inventory of immutable Linux/amd64 images and creates three separate candidate Compose plans without starting Docker, reading secrets or inheriting historical volumes:

- Nextcloud + PostgreSQL + Redis (one loopback web ingress, no published DB/cache, fresh named data volumes and separate secret file inputs).
- Visio (web, Prosody, Jicofo, JVB; independent configuration/volumes; loopback web only, media listener deliberately not opened).
- Mail capture (separate persistent store and authenticated UI and TLS SMTP inputs; no MX port, SMTP publishing or relay configured). This is not an egress proof or a substitute for confirming actual Neon delivery against an approved test address.

The plans are not currently runnable against production. Validate each on a controlled target using the reviewed digest, approved new private inputs, routes and ports. Explicitly decide what comes back on the fresh host. The old MX, local SQL pilots, historical Alegria runtimes and Render production do not come back through these profiles. The staged Alegria runtime uses the existing `deploy/ovh` source-bound GitHub receipt workflow separately; it must not be brought up or migrated by this renderer. The actual OVH inventory and receipt values are deliberately outside this public branch.

## Ajouter Mailman : valider par une recette privée et isolée

Après intégration de la #97, le job de recette construit le Dockerfile de son banc existant sur
GitHub, puis `mailman-fixture.yml` joue une fois le scénario via Ansible sur le runner jetable.
Le test démarre le vrai Mailman Core, réconcilie des membres fictifs, observe un témoin dans
une capture SMTP locale, prouve le retrait et reconstruit la liste sur un Core vide. L'annuaire
`/preview2` ne commande pas ce banc. Les seules données montrées sont trois constats de test.

Ce rôle est opt-in, séparé des trois commandes et du hook de préproduction. Il refuse les hôtes
hors recette et une image connue seulement par un tag. Le scénario tourne sans réseau externe,
sans ports publiés et sans montage hôte. Il efface le conteneur exact après le test. Il ne prépare
pas une base de bénévoles, un domaine, des listes réelles ou une activation de messagerie.

Un essai par un testeur via le web demanderait une fenêtre séparée, privée, à fermeture vérifiable,
avec une URL et une authentification dédiées au seul écran de test. Ne pas ouvrir un port du banc
ci-dessus ou réutiliser les réglages de l'annuaire. Avant toute installation persistante, définir
l'image OCI Linux/amd64 à examiner, les volumes dédiés, les secrets privés, le raccordement
explicitement activé au seul environnement voulu et la politique de reprise. Le domaine, les
destinataires réels, la modération et tout acheminement SMTP/DNS sont des décisions séparées.

### Composant persistant de recette VPS (non activé)

Le composant `alegria-mailman-fixture` est distinct du banc jetable. Son état Mailman/SQLite,
ses identifiants Core générés localement et sa configuration résident dans le seul volume
`alegria-mailman-fixture_state`. Les ports 18191 (REST), 18024 (LMTP) et 18252 (capture) écoutent
exclusivement sur la boucle locale **dans** le conteneur. Aucun port hôte, aucune route Caddy,
aucun réseau externe, SMTP relai, certificat public, MX, ressource Neon ou autre application.
La capture locale accepte deux adresses réservées `.example`, n'achemine rien et ne garde
qu'un témoin de recette en mémoire temporaire. Aucun destinataire n'est transmis par l'utilisateur.
Les commandes normales Ansible et le déploiement de préproduction ne le démarrent pas.

1. GitHub construit et teste l'image Linux/amd64 (512 Mio max, 0,5 CPU) sur un runner jetable.
   Les deux recettes Docker requièrent la branche combinant #97 et ce patch ; l'absence des
   sources s'affiche comme recette non exécutée, jamais comme preuve. L'hôte ne construit rien. `apply.py` exige une image déjà chargée, avec son digest ou ID,
   ses labels de version Core/révision et les permissions non privilégiées attendues. La voie
   d'import privé reste une étape distincte à qualifier : reçu du build exact + archive/image
   vérifiée avant utilisation. Aucun package publié par la recette de cette branche.
2. Après accord séparé, chez OVH, initialiser une seule fois la racine root privée
   `/opt/alegria-mailman-managed` et les deux exécutables root (`apply.py` en
   `/usr/local/libexec/alegria-mailman-apply`, et le garde `bootstrap/force-command.sh`).
   Valider `bootstrap/sudoers` par `visudo`, droits `0440` et aucune autre commande déléguée.
   Le compte `alegria-mailman` n'appartient ni à Docker, ni à sudo, ni aux comptes du stage.
   Sa clé autorisée n'a que la commande forcée et les restrictions OpenSSH (`restrict`), et
   aucun login par mot de passe. Conserver un shell utilisable par `sshd` pour la commande
   forcée : un shell `nologin` peut la bloquer aussi. Tester cette configuration sur un hôte jetable avant une
   session de console OVH. Obtenir l'empreinte de l'hôte indépendamment et garder le compte,
   l'adresse et les secrets GitHub sous l'environnement séparé et protégé, `main` uniquement.
3. `mailman-vps.yml` est inactif par défaut et ne s'exécute que via un futur dispatch GitHub
   protégé. Le récepteur n'accepte que du JSON court avec `protocol: mailman-fixture-v1`.
   `preflight` (après enrôlement, sans image encore), `status` et `test` n'acceptent rien
   d'autre ; `plan` et `apply` demandent l'image déjà importée et la révision. Le prévol exige 768 Mio disponibles et 2 Gio libres après import. Si la santé de la
   nouvelle image échoue, retour à l'ancienne dans le **même contrat de version Core** (pas de
   rollback SQL, pas de modification du volume). Un échec du retour garde l'intention et
   interdit le rejeu sans revue. Une première installation échouée conserve le volume arrêté
   pour examen. Ne jamais reprendre un répertoire/volume dont l'identité ne correspond pas.
4. Après installation confirmée, le dispatch `test` crée/réconcilie **uniquement** un alias de
   recette et deux membres fictifs, puis vérifie un vrai message capturé localement. Une interface
   utilisable par Emmanuel (par exemple un dispatch GitHub autorisé d'abord) est une livraison
   séparée ; aucun écran d'accès n'est exposé par le service. Aucun contact, liste réelle, transfert
   SMTP ou routage mail ne découle de ce test. Ne pas ouvrir l'API, ne pas réutiliser le récepteur
   de préproduction, ne pas réinitialiser le VPS.

### Relais proposé pour l'installation privée (en attente d'enrôlement)

La recette jetable validée ne configure pas OVH. Le workflow `Alegria Mailman VPS (private fixture)`
est manuel (`workflow_dispatch`), circonscrit à `main`, et s'arrête avant de lire un secret ou de
contacter l'hôte tant que la variable d'activation propre à l'environnement n'est pas configurée.
Il n'utilise pas les environnements, comptes SSH, jetons et clés du stage ou de la lecture OVH.

- **Construire, tester, transmettre.** Un runner GitHub amd64 vérifie la CI verte du SHA `main`,
  construit l'image, l'exporte et éprouve cet ID exact sur Docker localement avant de charger les
  secrets d'installation. Le TAR n'est pas publié dans un registre ou comme artefact GitHub. Le
  job signe un reçu canonique avec une clé de livraison distincte de la clé de transport, puis
  transmet reçu + signature + archive bornée directement à la commande SSH d'import. Le reçu
  engage dépôt, workflow, branche, SHA Git, run, plateforme, taille, SHA de l'archive et ID Docker.
  L'empreinte SSH hôte est établie indépendamment, pas avec la première connexion.
- **Admettre, puis installer.** Le récepteur root doit connaître le **signataire public** séparé
  (`release.allowed_signers` mode `0600` dans la racine dédiée). Il vérifie d'abord la signature
  avec OpenSSH, puis borne/vérifie le fichier, la seule étiquette de staging et l'ID d'image.
  Il ne lance aucun conteneur. Après `docker image load`, il compare l'ID et enregistre le reçu
  root privé. L'opération Ansible `apply` exige ce reçu exact et conserve l'ancienne instance en
  cas d'échec, sans effacer son volume. Le disque après import doit garder 2 Gio disponibles ;
  le serveur doit avoir Docker API 1.48+ et Compose. L'archive est limitée à 384 Mio non compressés.
  Le prévol mémoire reste 768 Mio disponibles pour un runtime plafonné à 512 Mio/0,5 CPU ; la marge
  du VPS n'est pas confirmée par les mesures du runner. Aucun build, package public ni transfert
  SFTP/agent/shell général sur le VPS.
- **Deux identités.** Amorce console approuvée séparément : installateur `alegria-mailman` →
  garde `force-command.sh` et commandes exactes `--deployment`/import ; opérateur
  `alegria-mailman-test` → `force-test.sh` et `--test-only` (`status`/`test` uniquement). Leurs
  `authorized_keys` limitent au garde root propre à chaque compte avec `restrict`, aucun groupe
  Docker et aucun autre sudo. Les exécutables root doivent être installés sous les noms exacts du
  `sudoers` après contrôle `visudo`. N'installer que les **clés publiques** de transport et de signature
  sur OVH. Les clés privées restent dans leurs environnements GitHub appropriés.
- **Réglages GitHub à faire séparément.** `alegria-mailman-install` : uniquement `main`, approbateur
  explicite et secrets `ALEGRIA_MAILMAN_HOST`, `ALEGRIA_MAILMAN_KNOWN_HOSTS`,
  `ALEGRIA_MAILMAN_DEPLOY_SSH_KEY`, `ALEGRIA_MAILMAN_RELEASE_SIGNING_KEY`. Protéger aussi les
  modifications du workflow par revue sur `main`. Ne pas demander d'interdire l'auto-approbation
  tant qu'un second approbateur autorisé n'est pas confirmé. `alegria-mailman-test` : uniquement
  `main`, audience limitée à confirmer, et seulement les deux paramètres d'hôte et
  `ALEGRIA_MAILMAN_TEST_SSH_KEY`. Ne définir `ALEGRIA_MAILMAN_MODE` qu'après enrôlement autorisé :
  `preflight` dans le premier environnement n'autorise que le prévol ; `status` dans le second
  n'autorise que le contrôle de santé. Passer un environnement à `ready` seulement après sa
  vérification et la décision d'activer son opération. Non renseigné, aucun accès réseau.
- **Test personnel d'Emmanuel.** Une fois la PR pertinente fusionnée, les environnements configurés
  et l'installation réussie : Actions → `Alegria Mailman VPS (private fixture)` → Run workflow sur
  `main` → `test`. Le résultat affiche la livraison effectivement capturée sur le VPS. `status`
  ne crée aucune liste ni n'envoie de message. Cela ne crée pas d'interface navigateur, de liste
  réelle, d'adresse publique, de règle MX ou de relais SMTP. Pour essayer lui-même un écran,
  préparer un accès HTTPS privé et authentifié distinct ; ne jamais publier Core/LMTP/capture.

Avant tout accès réel : valider le flux signé avec un vrai TAR et de fausses clés via
`deploy/ansible/tests/rehearse-mailman-import.sh` sur runner jetable, vérifier les deux commandes
forcées et leurs refus, puis revoir la PR combinée après #97. Ce flux n'a pas encore été exécuté
sur OVH. Références : [restrictions GitHub](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments),
[vérification OpenSSH](https://man.openbsd.org/ssh-keygen), [Docker save](https://docs.docker.com/reference/cli/docker/image/save),
[Docker load](https://docs.docker.com/reference/cli/docker/image/load/).
