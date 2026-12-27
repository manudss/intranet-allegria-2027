# Connexion Google en production

Suite de `docs/auth-prod-liens-connexion.md`. Cette PR s'empile sur celle des liens par courriel.

## Ce que la PR change

- `POST /api/auth/social/start` : démarre la connexion Google et renvoie l'URL de consentement.
- `GET /api/auth/social/callback/:surface` : retour du fournisseur, même contrôle de preuve navigateur que le lien par courriel.
- `GET /api/auth/methods` annonce `google` : le bouton n'apparaît que lorsque le serveur le confirme.
- Bouton « Continuer avec Google » sur l'intranet et sur Jour J.

## Réglages Neon (par le pilote)

| Réglage | Valeur attendue | Pourquoi |
| --- | --- | --- |
| Fournisseur Google | clés partagées de Neon pour la recette, puis client propre au projet (Google Cloud) | décision d'Emmanuel du 27/12 : tester d'abord avec les clés partagées. Elles affichent le nom de Neon sur l'écran de consentement et ne doivent pas servir aux vrais utilisateurs : à remplacer avant l'ouverture réelle. |
| URI de redirection autorisée | `{NEON_AUTH_BASE_URL}/callback/google` | c'est l'URI du fournisseur, pas l'adresse de l'application |
| Domaines de confiance | `https://intranet.alegria2027.fr`, `https://m.alegria2027.fr` | l'URL de retour doit être autorisée |

Côté service applicatif : `ALEGRIA_PROD_AUTH_GOOGLE_ENABLED=true`.
Le rattachement des comptes existants a été accepté par Emmanuel le 27/12 :
`ALEGRIA_PROD_AUTH_GOOGLE_LINK_EMAIL=true` l'active. Il reste fermé par défaut pour que
l'ouverture soit un geste explicite, après la recette.

## Règle de rattachement

Une identité Google n'obtient des droits que si elle est déjà rattachée à un compte Alegria.
Avec le drapeau de rattachement, une identité dont Google déclare l'adresse vérifiée est rattachée
au compte Alegria actif qui porte la même adresse, seulement si ce compte n'a encore aucune identité
rattachée. Aucune création de compte, aucun changement de rôle, aucune adoption d'un compte déjà lié.
Sans le drapeau, une adresse inconnue reçoit un refus clair et peut utiliser le mot de passe ou le lien
par courriel.

## Recette

1. Drapeau fermé : la route répond `404`, le bouton n'apparaît pas.
2. Drapeau ouvert : consentement Google, retour sur `/accueil` (ou `/m/`), session partagée avec l'autre écran.
3. Ouvrir l'URL de retour dans un autre navigateur : aucune session.
4. Compte sans rattachement, drapeau de rattachement fermé : refus, message explicite.
5. Compte avec adresse vérifiée, drapeau ouvert : connexion, et vérifier en base qu'aucun autre compte n'a été touché.
