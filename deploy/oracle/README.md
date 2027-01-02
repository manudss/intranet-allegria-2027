# Serveur de demo Alegria sur Oracle Cloud

VM Oracle (essai gratuit) qui fait tourner la demo : PostgreSQL, API, intranet (`/`), site (`/site/`), mobile (`/m/`),
derriere Caddy (HTTPS automatique). Le workflow `Oracle demo deploy` est manuel uniquement. Un push sur `main` ne lance plus de deploiement Oracle.

- Dossier sur la VM : `/opt/alegria` (`compose.yml`, `Caddyfile`, `.env`, `backups/`).
- Sauvegarde PostgreSQL avant chaque deploiement (14 gardees) : `/opt/alegria/backups`.
- Les donnees sont gardees entre les deploiements ; les migrations sont jouees automatiquement.
- Reseed volontaire : Actions > "Oracle demo deploy" > Run workflow > `reseed` coche.
- Secrets GitHub : `ORACLE_DEMO_SSH_KEY`, `ORACLE_DEMO_SSH_HOST`, `ORACLE_DEMO_ENV`.
- `ORACLE_DEMO_ENV` contient : `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `FAMILY_MAIL_PROVIDER`, `FAMILY_RESEND_API_KEY`, `FAMILY_MAIL_FROM`.
- Adresses (definies dans le workflow) : `INTRANET_HOST`, `SITE_HOST`, `MOBILE_HOST` (intranet.alegria.dss.name, site.alegria.dss.name, m.alegria.dss.name). Un enregistrement DNS A par nom vers la VM. alegria.dss.name reste la prod (Render).
- L'essai Oracle se termine le 18 decembre 2026 : les ressources payees par les credits sont supprimees a ce moment.

- Le formulaire santé de l’espace famille utilise le mode `DIGITAL_DEMO` uniquement avec l’opt-in
  de cette composition Oracle et une clé jetable valide. Le formulaire et l’enregistrement des
  fiches fictives restent ouverts après chaque déploiement, sans option de fermeture. L’envoi final
  de l’inscription reste fermé. Le déploiement vérifie ces états sur le site public.
- Un déploiement manuel d’une branche utilise uniquement le tag du commit et ne relance pas le seed.
