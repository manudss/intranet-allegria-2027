# Listes de diffusion (lot 1 : référentiel)

Ce lot pose la configuration des listes dans l'intranet. Il n'installe aucun Mailman, n'ouvre
aucun envoi et ne touche à aucun DNS. Rien ne part tant que le lot de synchronisation n'existe
pas et qu'une liste n'est pas ouverte explicitement.

## Modèle

- `mailing_lists` : une ligne par alias géré. Porte le nœud d'organigramme (`team_id`), la partie
  locale stable (`local_part`, jamais renommée), la politique (`team-discussion`,
  `moderated-broadcast`, `copil-broadcast`), l'audience, le nœud gestionnaire, l'inclusion des
  gestionnaires dans l'audience, le récapitulatif hebdomadaire et l'ouverture de l'envoi
  (`enabled`, faux par défaut).
- `mailing_list_delivery_preferences` : choix de livraison d'un bénévole pour une liste
  (immédiate ou récapitulatif). Table posée, aucun écran ne l'alimente encore.
- `mailing_list_sync_state` : compteurs de générations par liste (demandées / traitées), dernier
  résultat et date de dernière synchronisation. Aucun worker ne les consomme encore.
- `mailing_list_sync_runs` : demandes globales, y compris le futur mode « tout recréer ».

## Audience

`team-and-descendants` est le réglage par défaut d'une commission et d'une sous-commission : la
liste écrit aux membres du nœud **et** à ceux de ses sous-commissions et équipes rattachées. Le
COPIL garde `all-volunteers` (tous les bénévoles). Une équipe Jour J peut avoir une liste de
discussion `only-team`. La configuration permet de restreindre chaque liste.

## Données de référence

`REFERENCE_MAILING_LISTS` (`apps/api/src/database/mailing-lists-reference.data.ts`) décrit une
liste par commission et par sous-commission, plus le COPIL, sur les codes d'organigramme
`ORG_*`. La migration `1792600000000-MailingLists` les installe quand le nœud existe, sans jamais
écraser une configuration ni créer de doublon. Sur une base sans organigramme, elle ne crée rien :
l'action `POST /api/mailing-lists/reference` les installe plus tard, avec la même source.

## Adresses

Résolues à la lecture, jamais stockées : `ALEGRIA_MAILMAN_MODE` (production, development,
preproduction, lab ; `lab` hors production), `ALEGRIA_MAILMAN_LIST_DOMAIN` et, en recette,
`ALEGRIA_MAILMAN_STAGE_INSTANCE` qui préfixe chaque alias pour ne jamais croiser deux
installations. Un environnement mal configuré s'affiche comme tel : la vue renvoie
`namespace.ready = false` et chaque liste est bloquée `espace-adresses-indisponible`, sans erreur
500.

## Preuve d'adresse

Seul le compte lié du bénévole compte : `volunteers.user_id` vers `users.email`, compte actif. Le
champ libre `volunteers.email` n'est jamais lu, et il n'existe pas de mode « partiellement
vérifié » (décision d'Emmanuel, 27/12).

Un bénévole de l'audience sans compte confirmé est donc écarté de l'envoi et compté dans
`excluded` (`unverified-address`) : la liste reste utilisable, l'écran affiche combien de personnes
ne recevront rien. En revanche un gestionnaire sans adresse confirmée bloque la liste
(`unverified-manager`) : une liste sans modérateur joignable ne s'ouvre pas.

## API

| Route | Droit | Effet |
| --- | --- | --- |
| `GET /api/mailing-lists` | `OPERATIONAL_TEAMS` (Voir) | Configuration, adresses, effectifs, blocages, état de synchronisation |
| `POST /api/mailing-lists` | `ADMIN` (Gérer) | Créer une liste sur un nœud classé |
| `POST /api/mailing-lists/reference` | `ADMIN` | Installer les listes de référence manquantes (idempotent) |
| `PATCH /api/mailing-lists/:id` | `ADMIN` | Politique, audience, gestionnaires dans l'audience, récapitulatif |
| `POST /api/mailing-lists/:id/activation` | `ADMIN` | Ouvrir ou fermer l'envoi ; une liste bloquée ne s'ouvre pas |
| `DELETE /api/mailing-lists/:id` | `ADMIN` | Retirer une liste fermée et jamais synchronisée |

Aucune adresse personnelle n'est renvoyée par la vue : seulement des compteurs et des raisons de
blocage.

## Synchronisation

La boucle tourne dans l'API, desactivee par defaut (`ALEGRIA_MAILMAN_SYNC_ENABLED`), avec un
passage au demarrage puis toutes les 60 secondes. Un verrou consultatif PostgreSQL empeche deux
instances de traiter la meme demande. Chaque passage ecrit un battement ; l'etat renvoye par
`GET /api/mailing-lists/runs` signale `stale` quand aucun passage n'a eu lieu depuis trois
intervalles, pour qu'une boucle morte se voie dans l'ecran.

Le noyau sera joint par le reseau interne partage (`http://core:8001`), pas par la boucle locale
de l'hote : l'API et la pile Mailman sont deux projets Compose distincts, donc le reseau
`mailman` devra etre declare externe des deux cotes. L'ecriture Core reste refusee tant qu'elle
n'est pas ouverte explicitement.

## Suite

- Lot 2 : écran « Listes de diffusion » (organigramme réel, alias, réglage, activation) et
  annuaire des commissions et sous-équipes avec leurs adresses.
- Lot 3 : synchronisation Mailman Core et mode « tout recréer » rejouable, avec le worker et son
  verrou. L'inventaire du 27/12 montre qu'aucune instance ni DNS n'existe : la reconstruction
  partira d'une instance vide.
