# Alegria 2027 · Kit de répétition des outils

**Pour un environnement jetable uniquement.** Ce kit ne déploie pas le SSO dans les outils en service. Il ne modifie ni DNS, ni Caddy, ni SMTP, ni le compte administrateur existant. Ne le lancez pas pour remplacer une installation, restaurer des données réelles ou ouvrir un accès public.

## Ce qui a été répété

| Outil | Preuve en environnement isolé | Avant la mise en service |
|---|---|---|
| Nextcloud 35.0.4 + Collectives 4.9.0 | Installation vierge, logo et rose Alegria. `user_saml` 8.6.0, en mode identité fournie par le serveur, reconnaît un seul compte d'essai préprovisionné ; identité inconnue ou absente refusée. | Relier l'origine à une passerelle fermée, supprimer systématiquement les en-têtes d'identité fournis par le navigateur, lier la session Nextcloud au même sujet équipe, valider révocation et DAV/clients natifs. Conserver un accès admin de secours séparé. |
| Jitsi stable-11653 | Logo à l'accueil et dans le salon. Dans Chromium, le jeton d'essai de 90 secondes ouvre le salon prévu en modérateur ; aucun jeton ou jeton pour un autre salon est refusé. Un test séparé refuse l'émission si le compte n'est pas habilité. | La passerelle doit émettre le jeton Jitsi après avoir vérifié le droit d'organiser. Valider le parcours complet depuis Neon, la configuration média et le comportement des invités avant toute bascule. La politique d'invités actuelle n'a pas changé. |
| Mailpit 1.35.1 | Reconstruit avec données fictives : navigateur/API anonymes refusés, destinataire hors domaine refusé, un message testé et relu. Aperçu d'un portail Alegria distinct ; l'interface native n'est pas rethémée. | Isoler le parcours navigateur du chemin API machine actuel ; garder sa protection, le SMTP, et permettre en production seulement les opérations et comptes déjà autorisés. Valider l'accès humain au vrai écran Mailpit avant de basculer. |

Le lanceur n'installe pas de proxy de production. Les tests OIDC automatisés utilisent un fournisseur TLS fictif. Aucun vrai client Neon ni identifiant Neon n'est fourni dans ce kit.

## Rejouer les installations isolées

Il faut Linux, Python 3.10 ou plus, Docker Compose acceptant `!override` et `!reset`, OpenSSL, des images au digest des fichiers Compose et les ports libres ci-dessous. Lancez une cible à la fois si les ressources sont comptées. Jitsi et Mailpit attendent leurs images déjà locales ; préchargez uniquement les références exactes fournies dans les fichiers `jitsi/pilot.compose.yml` et `mailpit/rehearsal.compose.yml`. Nextcloud peut charger les images manquantes épinglées dans `cloud/compose.yml`. Le test `cloud-bridge` utilise le magasin d'apps officiel, vérifie l'intégrité et s'arrête si la version obtenue n'est plus 8.6.0.

Depuis un checkout revu, préparez un dossier jetable. Le script ne copie que le contenu **commité** de `deploy/tools-rehearsal/`, sans dépendances locales ni fichiers d'état.

```sh
ID=$(openssl rand -hex 6)
npm run tools:stage -- "$ID"
BUNDLE="/run/alegria-suite-rehearsal-$ID/bundle"
```

Pour Nextcloud, récupérez l'archive officielle Collectives 4.9.0 et vérifiez son empreinte avant de l'installer dans le bundle. Elle n'est pas stockée dans Git. Le lanceur vérifie aussi le SHA-256 et la structure du fichier au démarrage.

```sh
tmp=$(mktemp -d)
curl -fL -o "$tmp/collectives-4.9.0.tar.gz" \
  https://github.com/nextcloud/collectives/releases/download/v4.9.0/collectives-4.9.0.tar.gz
printf '%s  %s\n' fb3c3e12fe6279a6f3c28adc6676119c7c6bf6ed5560a51b881654212f82df4a \
  "$tmp/collectives-4.9.0.tar.gz" | sha256sum -c - && \
  sudo install -D -m 0644 "$tmp/collectives-4.9.0.tar.gz" "$BUNDLE/cloud/vendor/collectives-4.9.0.tar.gz"
rm -f -- "$tmp/collectives-4.9.0.tar.gz"
rmdir -- "$tmp"
```

N'ajoutez aucun `.env`, secret ou répertoire d'état d'une installation existante. Le dossier parent du bundle appartient à `root` et reste privé (`0700`). Sur l'hôte d'essai, le lanceur se lance avec `sudo python3 "$BUNDLE/launch-rehearsal.py" --id "$ID" CIBLE ACTION`. Les cibles et actions se rejouent dans cet ordre :

```sh
sudo python3 "$BUNDLE/launch-rehearsal.py" --id "$ID" cloud plan
sudo python3 "$BUNDLE/launch-rehearsal.py" --id "$ID" cloud apply
sudo python3 "$BUNDLE/launch-rehearsal.py" --id "$ID" cloud-bridge apply
sudo python3 "$BUNDLE/launch-rehearsal.py" --id "$ID" cloud stop
sudo python3 "$BUNDLE/launch-rehearsal.py" --id "$ID" jitsi-brand apply
sudo python3 "$BUNDLE/launch-rehearsal.py" --id "$ID" jitsi-brand stop
sudo python3 "$BUNDLE/launch-rehearsal.py" --id "$ID" jitsi-auth apply
sudo python3 "$BUNDLE/launch-rehearsal.py" --id "$ID" jitsi-auth stop
sudo python3 "$BUNDLE/launch-rehearsal.py" --id "$ID" mailpit apply
sudo python3 "$BUNDLE/launch-rehearsal.py" --id "$ID" mailpit stop
```

Exécutez les contrôles avant `stop`. Les ports web restent sur `127.0.0.1` : Cloud `18188`, Jitsi `18189`, Mailpit `18190`. Les deux variantes Jitsi partagent le même port : ne les démarrez pas ensemble. Mailpit fait ses contrôles au `apply`. Nextcloud crée un premier compte administrateur **fictif** ; le vérificateur `python3 cloud/bridge-smoke.py` attend aussi le compte jetable `suite-fixture-reader`. Créez-le dans le projet d'essai uniquement avec `occ user:add --password-from-env suite-fixture-reader`, avec un mot de passe jetable généré et exporté dans le conteneur via `OC_PASS`, sans l'afficher. Ne déployez jamais le mode en-tête sur une origine que les navigateurs peuvent joindre directement.

Pour Jitsi, attendez que Jicofo soit connecté et ait détecté le pont. Transférez en SSH seulement `127.0.0.1:19189` vers `127.0.0.1:18189` de l'hôte d'essai. Depuis `deploy/tools-rehearsal` sur la machine de test, avec Node 22+, Chromium local (`/usr/bin/google-chrome`), puis `npm ci --prefix access` et `npm ci --prefix jitsi`, lancez le test local :

```sh
node jitsi/browser-smoke.local.mjs "$CERT_TEST" "$CLE_TLS_TEST" "$FICHIER_CLE_JWT_TEST"
```

Utilisez un certificat éphémère valide pour `visio.suite-rehearsal.invalid` et un fichier privé contenant **seulement** `JWT_APP_SECRET` du nouveau projet, pas le fichier `.env` entier ni une clé de service existante. Le script pointe le navigateur d'essai vers sa boucle locale, contrôle le salon attendu et les deux refus, puis ferme la session. Optionnel : `SUITE_SCREENSHOT` indique où enregistrer une capture. Ne conserve pas les clés ni les journaux de cette session. Le test n'ouvre pas de port média. Une fois les `stop` exécutés, vérifiez l'absence de conteneurs et de volumes au préfixe exact du projet et supprimez uniquement le dossier jetable.

## Vérifier l'identité d'équipe sans ouvrir le DNS

`npm ci --prefix access && npm test --prefix access` rejoue sept tests : parcours OIDC fictif, identité incohérente, callback répété, accès Jitsi, contrôle individuel des droits Mailpit dont révocation, contrat du fichier privé et démarrage commun des trois callbacks.

`node access/private-lab.mjs CERT CLE [REGLAGES_PRIVES]` ne fait qu'écouter sur `127.0.0.1:19443`; il ne route aucune requête vers les services réels. Fournissez un certificat privé avec les trois SAN ci-dessous (plus un navigateur d'essai qui résout les trois noms vers cette écoute et accepte uniquement ce certificat). Sans réglages, les callbacks doivent répondre `401` : c'est un contrôle réseau et TLS, pas une validation Neon.

| Client confidentiel | Redirect URI à l'identique | Ressource |
|---|---|---|
| cloud | `https://cloud.suite-rehearsal.invalid/auth/callback` | `https://cloud.suite-rehearsal.invalid/` |
| visio | `https://visio.suite-rehearsal.invalid/auth/callback` | `https://visio.suite-rehearsal.invalid/` |
| mailpit | `https://mailpit.suite-rehearsal.invalid/auth/callback` | `https://mailpit.suite-rehearsal.invalid/` |

Paramètres à valider chez le fournisseur : code confidentiel `client_secret_basic`, PKCE `S256`, scope `openid` sans `offline_access`. Le fichier local de réglages de mode `0600` contient `confirm: "suite-rehearsal-only"`, `issuer`, `intranetOrigin`, et `clients` indexé par `cloud`, `visio`, `mailpit`, avec `id`, `callback`, `resource`, `secretFile`, `entitlementFile` pour chacun. Les deux fichiers secrets par client sont distincts et privés (`0600`). L'issuer exact et la page login/consent doivent appartenir à la branche Alegria de test, pas à la production ou au pilote de mail.

Le serveur vérifie le droit du sujet `(iss, sub)` actif à l'inscription de la session puis à chaque décision d'accès, via `POST /api/sso/team/entitlements/{nextcloud|jitsi|mailpit}`. Une erreur ou un refus ferme l'accès. Un consentement OAuth, un cookie de famille ou une adresse e-mail ne donne aucun droit. Il faut encore prouver le retour réel d'OIDC, un compte équipe autorisé, un compte sans droit et une révocation en cours de session. L'accès à des outils existants et la mise en production sont des étapes distinctes.

### Dans un même job privé, sans exporter les identifiants

Le job d'essai de confiance peut générer un seul fichier JSON hors checkout (mode `0600`, propriétaire égal à l'UID qui lance Node, pas de lien symbolique). La racine contient exactement les trois clés `nextcloud`, `jitsi`, `mailpit`. Chacune porte `issuer`, `intranet_origin`, `id`, `client_secret`, `callback`, `resource`, `entitlement_token`. Le job configure séparément `SUITE_EXPECTED_ISSUER` et `SUITE_EXPECTED_INTRANET_ORIGIN` depuis l'identité vérifiée de sa branche jetable, jamais depuis le fichier qu'il doit contrôler. Les identifiants doivent être distincts et l'issuer, l'origine et les callbacks exacts. Ne publiez pas ce fichier, n'en faites pas une sortie de job et ne le placez pas dans un artefact. N'activez ni traçage navigateur ni journal de debug. Nettoyez TLS, profil du navigateur et fichier privé à la fin, y compris si l'essai échoue.

```sh
node access/private-lab.mjs --job-settings "$CERT_TEST" "$CLE_TLS_TEST" "$FICHIER_PRIVE"
```

Depuis le même job exécutant le lanceur, `node access/browser-preflight.mjs "$CERT_TEST" [URL_HTTPS_ALEGRIA]` contrôle les trois entrées et, en option, qu'une page HTTP 200 de l'origine Alegria isolée est joignable dans le même Chromium. Il ne remplit aucun formulaire. Le navigateur de test ne résout que les trois noms privés vers sa boucle locale (les autres noms continuent à utiliser le DNS normal) et n'accepte l'exception TLS locale que pour l'empreinte de la clé de son certificat éphémère. En phase OAuth, ouvrir `/auth/signin` dans ce même navigateur; le retour autorisé aboutit à `/auth/probe` (réponse 200), et relire cette même URL avec la même session doit donner 403 après retrait du droit sur le compte fictif. En l'absence de session, `/auth/probe` renvoie 401. Aucun outil réel n'est raccordé par ce lanceur. Aucun lancement de workflow n'est inclus dans cette procédure.

Pour répéter seulement le fichier et le réseau avec Chromium et le fournisseur fictif : `npm ci --prefix access && npm ci --prefix jitsi && SUITE_BROWSER_PREFLIGHT=1 npm test --prefix access`. Option facultative : `SUITE_BROWSER_PUBLIC_HTTPS` indique une page HTTPS publique qui doit rester joignable normalement dans ce test.
