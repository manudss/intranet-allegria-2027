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

## La première vérification, avant toute passerelle : la sortie du port 25

Le serveur est chez OVH, et la sortie du port 25 y est souvent bloquée par défaut : il faut la
demander explicitement. C'est le point qui peut faire tomber toute l'étape d'envoi, donc il se
vérifie en premier, avant même de construire la passerelle.

Deux issues, et elles ne mènent pas au même montage :

- **Sortie 25 ouverte.** La passerelle peut remettre directement aux serveurs destinataires. SPF du
  sous-domaine avec l'adresse IP du serveur, DKIM signé par la passerelle.
- **Sortie 25 bloquée.** L'envoi passera par un relais sortant, et c'est le relais qui signe et qui
  porte la réputation. SPF et DKIM du sous-domaine doivent alors désigner ce relais, pas le
  serveur, et le choix du relais devient une décision, pas un détail.

Tant que ce test n'est pas fait, ni le choix de l'image de passerelle ni la configuration de
signature ne peuvent être arrêtés. Le pilote fait ce test depuis le serveur.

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
4. **Politique d'expéditeurs.** Une liste doit décider qui peut écrire : les membres avec la
   modération de Mailman, ou l'intranet seul, la passerelle refusant tout le reste. Un en-tête
   `From` se falsifie : sans cette règle, n'importe qui peut écrire au nom de l'association à des
   centaines d'abonnés. La preuve doit montrer un envoi légitime accepté, un membre non autorisé
   refusé, et un expéditeur falsifié refusé.
5. **Signature et politique du sous-domaine.** SPF, DKIM et DMARC posés sur le seul sous-domaine
   des listes. Ils peuvent et doivent être publiés dès l'étape 1, avant tout envoi : SPF en `-all`
   et DMARC en rejet, de sorte qu'aucun message non aligné ne puisse sortir même par erreur. Un
   test de message signé reçu et un test de rejet d'un message non aligné complètent la preuve.
6. **Rebonds et quota.** Adresse de rebond distincte, traitement d'un rejet définitif et d'un rejet
   temporaire, comportement quand un domaine destinataire limite le débit. La documentation du lot
   noyau rappelle déjà qu'un message de plus de 30 Kio ne doit pas déclencher de récapitulatif :
   c'est un cas de test, pas une note.
7. **Volume et file.** Taille maximale acceptée, pièces jointes, nombre de destinataires par
   message, comportement quand la file grossit. Une liste de commission peut représenter plusieurs
   centaines d'adresses : c'est cette échelle qu'il faut éprouver, pas trois adresses fictives.
8. **Journalisation sans données personnelles.** Les journaux de la passerelle ne doivent contenir
   ni adresse d'abonné en clair au-delà du strict nécessaire, ni contenu de message. Préciser la
   durée de conservation avant d'ouvrir quoi que ce soit.

## Routage des rebonds : une contrainte de structure

Les rebonds ne sont pas un détail d'exploitation, c'est ce qui fait fonctionner les désabonnements
automatiques. Deux règles à tenir dans le profil et dans la configuration du noyau :

- l'expéditeur d'enveloppe de tout message émis par une liste doit être une adresse du sous-domaine
  des listes, jamais l'adresse de l'auteur ;
- la passerelle doit reconnaître cette adresse de retour et la remettre au noyau, pour que Mailman
  traite le rebond et désactive l'abonné devenu invalide.

Si l'une des deux manque, les rebonds partent dans le vide, les adresses mortes restent inscrites,
et la réputation du domaine se dégrade sans que personne ne le voie.

## Forme du profil passerelle

Un profil distinct dans `deploy/ansible/render_profiles.py`, rendu hors ligne comme les autres,
avec deux services au plus :

| Service | Rôle | Exposition |
| --- | --- | --- |
| `gateway` | Réception sur le sous-domaine des listes, décision par destinataire, remise LMTP au noyau, reprise des rebonds | boucle locale uniquement, aucun port public dans un premier temps |
| `queue` (optionnel) | File persistante et reprises, si la passerelle retenue ne la fournit pas | aucune |

Contraintes à reprendre telles quelles dans le profil : empreintes épinglées, pas de build,
`pull_policy: never`, un fichier d'environnement par conteneur sous `/etc/alegria-managed/`, volumes
nommés, réseau interne partagé avec le noyau (`mailman`, déclaré externe des deux côtés), adresse
d'enveloppe des listes et adresse de rebond déclarées. Aucun port 25, 465 ou 587 publié tant que les
preuves ne sont pas faites, et le réseau reste sans route sortante jusqu'à l'ouverture du relais.

Le choix de l'image de passerelle n'est arrêté qu'après le test de sortie du port 25 : une passerelle
qui remet directement et une passerelle qui passe par un relais ne se configurent pas pareil.

Le profil du noyau reste inchangé : deux services, core et base dédiée, LMTP sur le réseau interne.

## Ordre des étapes

0. **Aujourd'hui.** Noyau installé, aucun MTA, aucun MX, écriture fermée. Rien ne peut partir.
1. **Sortie du port 25 et signature.** Test de sortie depuis le serveur. Publication de SPF en
   `-all` et de DMARC en rejet sur le seul sous-domaine, dès maintenant, avant tout envoi. Le
   résultat du test décide de la suite : remise directe ou relais sortant.
2. **Passerelle en bac à sable.** Profil rendu et vérifié hors ligne, puis installé sur le serveur
   sans MX : elle n'accepte que du trafic local, vers le domaine de capture. Preuves 1 à 3.
3. **Branchement au noyau.** Remise LMTP réelle vers Mailman, toujours sans MX et sans sortie
   Internet, avec la politique d'expéditeurs arrêtée. Preuve 4, et première liste réellement
   installée depuis l'intranet (ouverture d'écriture Core, décision d'Emmanuel à ce moment-là).
4. **Ouverture du MX du sous-domaine.** Uniquement après 1 à 3. Preuves 5 à 8 en conditions
   réelles, avec une liste de test à faible volume avant les listes de commission.
5. **Ouverture de l'envoi vers l'extérieur.** Relais sortant limité au sous-domaine si nécessaire,
   quotas par domaine, surveillance des rebonds.
6. **Bascule des listes de commission.** Une à une, avec vérification du nombre de destinataires et
   du premier message reçu.

Les étapes 4 à 6 ne s'enchaînent pas automatiquement : chacune demande une preuve et une décision.

## Surveillance : une alerte, pas seulement un drapeau

La boucle de synchronisation écrit déjà un battement et l'écran signale une boucle trop silencieuse.
Ça ne suffit pas : personne ne regarde l'écran tous les jours, et une liste muette ne se plaint pas.
L'alerte de boucle morte doit donc arriver à Emmanuel par un canal qu'il lit. Le pilote en définit la
forme de son côté. Elle doit être branchée avant l'ouverture de l'envoi, pas après.

## Ce qui reste une décision d'Emmanuel

- Le nom et l'ouverture du sous-domaine des listes, et la date d'ouverture du MX.
- L'adresse de rebond et l'adresse d'envoi affichée aux abonnés.
- La politique d'expéditeurs : qui peut écrire sur une liste.
- Les quotas et la politique en cas d'abus (combien de messages par jour, que faire d'un envoi
  massif non annoncé).
- L'ouverture de l'écriture vers Mailman, au moment de l'étape 3.

## Risques connus

- **Relais ouvert.** Le risque principal, et la raison des preuves 1 à 3 : une passerelle mal
  cloisonnée transforme le serveur en relais à spam. La séparation par destinataire est la
  protection de base, elle se teste avant tout le reste.
- **Usurpation d'expéditeur.** Un `From` se falsifie. Sans politique d'expéditeurs et sans DMARC en
  rejet, un message peut partir au nom de l'association vers tous les bénévoles.
- **Réputation du domaine.** Un premier envoi massif non signé abîme durablement la délivrabilité,
  y compris pour les mails transactionnels de l'intranet s'ils partagent le domaine. D'où la
  signature avant l'ouverture, et un volume de test avant les listes réelles.
- **Sortie 25 bloquée.** Si OVH la bloque et qu'aucun relais n'est prévu, l'envoi ne marchera pas
  du tout. C'est la première chose à savoir, pas la dernière.
- **Fuite entre environnements.** Recette et production partagent le même serveur : les domaines
  d'alias sont déjà séparés (`test.liste.alegria2027.fr` contre `liste.alegria2027.fr`) et les
  préfixes d'instance aussi. La passerelle doit refuser tout ce qui sort de son périmètre, sans
  exception de confort.
- **Listes muettes.** Une liste ouverte mais dont la synchronisation est arrêtée n'envoie rien sans
  que personne ne le remarque, d'où l'alerte ci-dessus.
