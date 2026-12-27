# Liens de connexion par courriel en production

Concerne l'intranet `intranet.alegria2027.fr` et l'application Jour J `m.alegria2027.fr`.
Reprend en production le mécanisme déjà éprouvé en préproduction : Neon (Better Auth géré)
émet et vérifie ses liens, l'application garde la main sur qui a le droit d'entrer.

## Ce que la PR change

- `POST /api/auth/magic-link/request` et `POST /api/auth/password-reset/request` : demandes de lien.
- `GET /api/auth/magic-link/callback/:surface` et `GET /api/auth/password-reset/callback/:surface` : retours.
- `POST /api/auth/password-reset/complete` : choix du nouveau mot de passe.
- `GET /api/auth/methods` : méthodes réellement ouvertes, pour que l'écran n'affiche jamais un bouton inutilisable.
- Page de connexion web et Jour J : mot de passe, lien par e-mail, mot de passe oublié, et écran de nouveau mot de passe.

Le jeton de réinitialisation ne reste pas dans l'URL : il part dans un cookie `__Secure-`, limité au
chemin de retour, pendant dix minutes. La connexion par lien exige en plus une preuve navigateur
indépendante (cookie `__Host-`, cinq minutes, usage unique) : ouvrir le lien depuis un autre
navigateur ne suffit pas.

## Réglages Neon (côté plateforme, pas dans ce dépôt)

Branche de production `br-quiet-bird-bh6oi4qg`, issuer
`https://ep-gentle-dawn-bhqub7pb.neonauth.c-10.eu-central-1.aws.neon.tech/neondb/auth`.

| Réglage | Valeur attendue | Pourquoi |
| --- | --- | --- |
| Fournisseur d'e-mail | SMTP personnalisé (Resend), expéditeur sur un domaine vérifié | le fournisseur partagé `auth@mail.myneon.app` n'est pas utilisable en production |
| Adresse d'expéditeur | une seule adresse pour l'authentification et le webmaster, qui reçoit aussi les réponses (choix d'Emmanuel en cours : contact@, bonjour@, webmaster@ ou equipe@) | il veut pouvoir répondre aux messages reçus ; la valeur exacte se pose dans Neon, jamais dans le dépôt |
| Lien magique | activé, expiration 5 minutes, inscription par lien désactivée | un lien ne doit servir qu'à un compte existant |
| Vérification d'e-mail | activée en mode lien | exigée par le bandeau de validation |
| Révocation des sessions au changement de mot de passe | activée | un mot de passe changé doit fermer les autres sessions |
| Domaines de confiance | `https://intranet.alegria2027.fr`, `https://m.alegria2027.fr` | les URL de retour doivent être autorisées |
| Allow localhost | désactivé | plus aucune requête locale acceptée |
| Inscription publique | fermée | les comptes sont créés par l'intranet, jamais par le fournisseur |
| Google | clés propres, jamais les clés partagées | voir la PR suivante |

## Variables du service applicatif

| Variable | Valeurs | Effet |
| --- | --- | --- |
| `ALEGRIA_PROD_AUTH_MAIL_MODE` | `off` (défaut), `capture`, `send` | sans valeur, aucune route de lien n'existe |
| `ALEGRIA_PROD_AUTH_MAIL_SEND_ALLOWED` | `true` | second verrou, exigé pour `send` |

Les deux modes restent fermés si le profil d'identité managée n'est pas attesté : un service mal
configuré ne peut pas envoyer de courriel.

## Réputation d'envoi

- L'application ne détient aucun identifiant SMTP : c'est Neon qui expédie, avec le fournisseur configuré.
- Un courriel ne part que pour un compte Alegria **actif et rattaché** à une identité du fournisseur.
  Une adresse inconnue ne reçoit rien.
- La réponse est identique dans tous les cas (`202` sans corps) : impossible de savoir si une adresse existe.
- Limitation par IP : 5 demandes de lien et 8 réinitialisations par dix minutes.
- Avant le premier envoi réel : vérifier le domaine dans Resend (SPF + DKIM) et utiliser un expéditeur
  dédié à l'authentification, distinct des envois applicatifs.

## Recette avant bascule

1. Mode `capture` d'abord, avec une boîte de capture : demander un lien, vérifier qu'il n'arrive pas
   sur une adresse réelle.
2. Mode `send` sur une adresse de test connue, depuis un expéditeur différent de la boîte de réception.
3. Vérifier : lien de connexion valide une seule fois, expiration, refus depuis un autre navigateur,
   mot de passe oublié puis connexion avec le nouveau mot de passe, déconnexion.
4. Vérifier que `/api/auth/magic-link/request` répond `404` quand `ALEGRIA_PROD_AUTH_MAIL_MODE` est absent.

## Hors périmètre

Connexion Google, bandeau de validation d'e-mail et autorisation de connexion avec une adresse non
vérifiée : deux PR distinctes, empilées sur celle-ci.
