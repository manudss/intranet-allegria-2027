# Validation de l'adresse e-mail et bandeau de première connexion

Suite de `docs/auth-prod-liens-connexion.md`. Cette PR s'empile sur celle des liens par courriel.

## Ce que la PR change

- La connexion n'exige plus une adresse validée par le fournisseur : un compte légitime ne perd pas
  l'accès parce qu'il n'a pas encore cliqué. La session porte `emailVerified`, exposé par `/api/users/me`.
- `POST /api/auth/verify-email/resend` : renvoie le lien de validation **à l'adresse du compte connecté**,
  jamais à une adresse fournie par l'appelant. Limité à 3 demandes par dix minutes.
- `GET /api/auth/verify-email/callback/:surface` : retour du lien ; le fournisseur a validé, l'application
  ne délivre aucune session à cette occasion.
- Bandeau sur l'intranet et sur Jour J : rappel, bouton de renvoi, « Plus tard ». Il disparaît dès que le
  fournisseur atteste l'adresse.

## Réglages Neon (par le pilote)

- Vérification d'e-mail activée en mode **lien** (elle exige le fournisseur d'e-mail personnalisé).
- Ne pas activer « exiger la vérification à la connexion » : cela bloquerait l'entrée et contredirait le
  bandeau demandé par Emmanuel.
- Rien d'autre à changer : le mode d'envoi reste celui de la première PR
  (`ALEGRIA_PROD_AUTH_MAIL_MODE`, puis `ALEGRIA_PROD_AUTH_MAIL_SEND_ALLOWED=true`).

## Réputation d'envoi

- Un lien ne part que vers un compte Alegria actif et rattaché, et seulement à la demande du compte connecté.
- 3 demandes par dix minutes, réponse uniforme, aucun envoi vers une adresse inconnue.

## Comptes créés entre-temps

Le correctif de création de compte marque l'adresse « vérifiée » à la création, parce que la connexion
actuelle refuse une adresse non vérifiée. Une fois cette PR active, ces comptes doivent repasser en
« non vérifié » pour que le bandeau joue son rôle.

1. Lister les comptes concernés (lecture seule) :
   `SELECT id, email, neon_auth_issuer, neon_auth_id FROM public.users WHERE neon_auth_id IS NOT NULL ORDER BY id;`
   puis retenir ceux créés après l'activation du correctif de création de compte.
2. Pour chacun, demander au fournisseur de remettre l'adresse en non vérifiée, avec le compte de service
   administrateur déjà prévu pour la création de comptes. Voie à confirmer sur un compte de test :
   `POST {issuer}/admin/update-user` avec `{ "userId": "<subject>", "data": { "emailVerified": false } }`.
   Si le fournisseur refuse ce champ, ne pas contourner par SQL sur son schéma : garder la liste et traiter
   les comptes au cas par cas.
3. Vérifier ensuite, sur un compte de test, que la connexion passe toujours, que le bandeau apparaît, que le
   renvoi du lien aboutit et que le bandeau disparaît après validation.

## Recette

1. Compte de test avec adresse non validée : connexion acceptée, bandeau visible, accès aux pages habituelles.
2. Renvoi du lien : un seul courriel, bouton désactivé pendant l'envoi, message d'attente affiché.
3. Clic sur le lien : retour sur l'application, bandeau disparu après rechargement.
4. Appel direct de `/api/auth/verify-email/resend` avec une autre adresse dans le corps : l'adresse du corps
   est ignorée.
5. Quatrième demande en dix minutes : refus de limitation, aucun courriel supplémentaire.
