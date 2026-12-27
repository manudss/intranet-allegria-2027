# Passerelle SMTP des listes : dossier du lot d'envoi

Ce document prépare le lot qui fera réellement circuler les mails des listes de diffusion. Il ne
code rien : il fixe ce qu'il faudra prouver avant d'ouvrir un MX, la forme du profil à construire,
et l'ordre des étapes. Il reprend les contraintes déjà posées dans `deploy/mailman/README.md` et
les décisions prises depuis.

## Périmètre

Ce que la passerelle fera : recevoir les messages adressés au sous-domaine des listes, les remettre
au noyau Mailman en LMTP privé, et laisser sortir les messages des listes vers leurs abonnés.

Ce qu'elle ne fera pas : servir de relais ouvert, toucher aux MX du domaine principal, exposer
l'API REST de Mailman, ni remplacer le service d'e-mails transactionnels utilisé par l'intranet
(inscriptions familles, codes de connexion). Ces deux usages restent séparés, avec des adresses
d'envoi distinctes.

## Contraintes héritées

- Aucun MX du domaine principal n'est modifié. Seul un sous-domaine dédié aux listes est concerné,
  et seulement après les preuves ci-dessous.
- L'API REST de Mailman n'est jamais exposée à Internet. Le noyau et la passerelle se parlent en
  LMTP sur un réseau interne.
- Rien à la main en SSH : installation et configuration passent par le catalogue Ansible et les
  workflows GitHub Actions, comme le reste du serveur.
- Aucune image de relais générique : le profil actuel du noyau ne contient déjà aucun MTA, et la
  passerelle sera un profil séparé, avec ses propres empreintes épinglées.
- L'écriture vers Mailman reste fermée tant que ce lot n'est pas prouvé. La boucle de
  synchronisation existe, son drapeau est fermé, et rien ne peut installer une liste dans un noyau
  réel aujourd'hui.

## Ce qu'il faut prouver avant d'ouvrir un MX

Chaque preuve se fait depuis l'extérieur du serveur, avec des adresses de test, et se conserve sous
forme de journal ou d'artefact daté.

1. **Séparation stricte par destinataire.** Trois destins, décidés uniquement par le domaine du
   destinataire : domaine de capture vers la boîte de capture, sous-domaine des listes vers Mailman
   en LMTP privé, tout le reste refusé avant transmission. Le test doit montrer les trois cas, dont
   au moins un domaine inconnu refusé.
2. **Non-livraison croisée.** Un message vers le sous-domaine des listes ne doit jamais apparaître
   dans la capture, et un message vers la capture ne doit jamais entrer dans Mailman. À vérifier
   dans les deux sens, avec les journaux des deux côtés.
3. **Refus explicites.** Adresse hors périmètre, domaine inconnu, tentative de relais ouvert vers
   un domaine externe : refus, avec le code SMTP attendu. Vérifier aussi que les voies
   `-join`, `-leave`, `-request`, `-subscribe`, `-unsubscribe` sont fermées ou traités comme prévu,
   pour que personne ne s'inscrive ou ne se désinscrive par mail en contournant l'intranet.
4. **Signature et politique du sous-domaine.** SPF, DKIM et DMARC posés sur le seul sous-domaine
   des listes, avec un test de message signé reçu et un test de rejet d'un message non aligné. Tant
   que ces enregistrements ne sont pas en place, aucun envoi réel vers l'extérieur n'est autorisé.
5. **Rebonds et quota.** Adresse de rebond distincte, traitement d'un rejet définitif et d'un rejet
   temporaire, comportement quand un domaine destinataire limite le débit. La documentation du lot
   noyau rappelle déjà qu'un message de plus de 30 Kio ne doit pas déclencher de récapitulatif :
   c'est un cas de test, pas une note.
6. **Volume et file.** Taille maximale acceptée, pièces jointes, nombre de destinataires par
   message, comportement quand la file grossit. Une liste de commission peut représenter plusieurs
   centaines d'adresses : c'est cette échelle qu'il faut éprouver, pas trois adresses fictives.
7. **Journalisation sans données personnelles.** Les journaux de la passerelle ne doivent contenir
   ni adresse d'abonné en clair au-delà du strict nécessaire, ni contenu de message. Préciser la
   durée de conservation avant d'ouvrir quoi que ce soit.

## Forme du profil passerelle

Un profil distinct dans `deploy/ansible/render_profiles.py`, rendu hors ligne comme les autres,
avec deux services au plus :

| Service | Rôle | Exposition |
| --- | --- | --- |
| `gateway` | Réception sur le sous-domaine des listes, décision par destinataire, remise LMTP au noyau | boucle locale uniquement, aucun port public dans un premier temps |
| `queue` (optionnel) | File persistante et reprises, si la passerelle retenue ne la fournit pas | aucune |

Contraintes à reprendre telles quelles dans le profil : empreintes épinglées, pas de build,
`pull_policy: never`, un fichier d'environnement par conteneur sous `/etc/alegria-managed/`, volumes
nommés, réseau interne partagé avec le noyau (`mailman`, déclaré externe des deux côtés). Aucun
port 25, 465 ou 587 publié tant que les preuves ne sont pas faites, et le réseau reste sans route
sortante jusqu'à l'ouverture du relais.

Le profil du noyau reste inchangé : deux services, core et base dédiée, LMTP sur le réseau interne.

## Ordre des étapes

0. **Aujourd'hui.** Noyau installé, aucun MTA, aucun MX, écriture fermée. Rien ne peut partir.
1. **Passerelle en bac à sable.** Profil rendu et vérifié hors ligne, puis installé sur le serveur
   sans MX : elle n'accepte que du trafic local, vers le domaine de capture. Preuves 1 et 2.
2. **Branchement au noyau.** Remise LMTP réelle vers Mailman, toujours sans MX et sans sortie
   Internet. Preuve 3, et première liste réellement installée depuis l'intranet (ouverture
   d'écriture Core, décision d'Emmanuel à ce moment-là).
3. **Signature.** SPF, DKIM et DMARC du sous-domaine posés et testés en réception interne. Preuve 4.
4. **Ouverture du MX du sous-domaine.** Uniquement après 1 à 3. Preuves 5 et 6 en conditions
   réelles, avec une liste de test à faible volume avant les listes de commission.
5. **Ouverture de l'envoi vers l'extérieur.** Relais sortant limité au sous-domaine, quotas par
   domaine, surveillance des rebonds.
6. **Bascule des listes de commission.** Une à une, avec vérification du nombre de destinataires et
   du premier message reçu.

Les étapes 4 à 6 ne s'enchaînent pas automatiquement : chacune demande une preuve et une décision.

## Ce qui reste une décision d'Emmanuel

- Le nom et l'ouverture du sous-domaine des listes, et la date d'ouverture du MX.
- L'adresse de rebond et l'adresse d'envoi affichée aux abonnés.
- Les quotas et la politique en cas d'abus (qui peut écrire, combien de messages par jour).
- L'ouverture de l'écriture vers Mailman, au moment de l'étape 2.

## Risques connus

- **Relais ouvert.** Le risque principal, et la raison des preuves 1 à 3 : une passerelle mal
  cloisonnée transforme le serveur en relais à spam. La séparation par destinataire est la
  protection de base, elle se teste avant tout le reste.
- **Réputation du domaine.** Un premier envoi massif non signé abîme durablement la délivrabilité,
  y compris pour les mails transactionnels de l'intranet s'ils partagent le domaine. D'où la
  signature avant l'ouverture, et un volume de test avant les listes réelles.
- **Fuite entre environnements.** Recette et production partagent le même serveur : les domaines
  d'alias sont déjà séparés (`test.liste.alegria2027.fr` contre `liste.alegria2027.fr`) et les
  préfixes d'instance aussi. La passerelle doit refuser tout ce qui sort de son périmètre, sans
  exception de confort.
- **Listes muettes.** Une liste ouverte mais dont la synchronisation est arrêtée n'envoie rien sans
  que personne ne le remarque. Le battement de la boucle et son état dans l'écran existent déjà
  pour ça : la surveillance doit être branchée avant l'ouverture, pas après.
