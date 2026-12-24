# Mettre en place l'organigramme des bénévoles

L'organigramme utilise les équipes opérationnelles (`volunteer_teams`), pas les équipes de rassemblement (`teams`). Le déploiement du schéma laisse l'installation vide : il ne crée ni équipe, ni rôle, ni abonnement. L'import se fait séparément, après revue du fichier de structure et de sa simulation. Il ne contacte aucun service de messagerie.

## Modèle

- `id` est l'identifiant de l'équipe pour les rattachements. Pour un nœud classé, `code` est stable et sert à réappliquer le manifeste sans doublons.
- `organizationKind` vaut `COPIL`, `COMMISSION`, `SUB_COMMISSION`, `TEAM`, ou `null` pour une équipe ordinaire. `parentTeamId` est nullable. L'import valide l'unicité du COPIL, les niveaux et les parents : COPIL → commission → sous-commission ; une équipe peut dépendre d'une commission ou d'une sous-commission. Certaines commissions peuvent ne pas avoir d'enfant.
- `typeId` et les règles de visibilité existantes restent inchangés. Le lien d'organisation n'accorde ni droit applicatif ni appartenance implicite. Ne pas déduire de responsable d'un prénom ou du champ libre `role` d'un rattachement.
- L'API existante lit les deux attributs de structure mais n'accepte pas de changement de structure. Elle empêche le changement de code et la suppression d'une équipe classée. Une équipe préexistante portant le même code ou un nom équivalent doit être rapprochée explicitement avant l'import ; elle ne sera pas réutilisée sur une simple ressemblance.

## Import privé après déploiement du schéma

Ne commitez ni le manifeste réel ni les paramètres de connexion. Travaillez depuis un environnement privé, sans journal de commande partagé. Le manifeste et le fichier contenant l'URL doivent avoir le mode `0600`, appartenir à l'opérateur et ne pas être des liens symboliques. Utilisez un rôle approprié à l'opération, et un point de terminaison **direct** Neon avec `sslmode=verify-full`.

Exemple fictif de manifeste JSON :

```json
[
  { "code": "BUREAU", "name": "Bureau fictif", "kind": "COPIL", "parentCode": null },
  { "code": "JARDIN", "name": "Jardinage fictif", "kind": "COMMISSION", "parentCode": "BUREAU" }
]
```

1. Confirmez le déploiement du schéma et vérifiez l'identité de la cible dans la configuration de déploiement ou la console Neon. Définissez `ALEGRIA_ORG_EXPECTED_HOST`, `ALEGRIA_ORG_EXPECTED_DATABASE` et `ALEGRIA_ORG_EXPECTED_BRANCH` avec ces valeurs indépendantes, ainsi que `ALEGRIA_ORG_DATABASE_URL_FILE` avec le chemin du secret. Ne déduisez pas les valeurs attendues du seul fichier d'URL. L'importeur vérifie le certificat, l'identité du proxy, la branche et la base.
2. Simulez avec `node scripts/import-volunteer-organization.mjs --plan /chemin/prive/organigramme.json`. Vérifiez le compte, les libellés, les relations, les lignes `create` et `keep`, puis l'empreinte du plan imprimée. En présence d'une collision, arrêtez l'opération et faites vérifier l'équipe concernée plutôt que de la remplacer.
3. Après revue, exécutez `node scripts/import-volunteer-organization.mjs --apply /chemin/prive/organigramme.json EMPREINTE_VALIDEE`. Le plan doit rester identique y compris la cible. L'import insère les parents puis les enfants dans une seule transaction, sans modification des lignes, membres ou permissions déjà en place. En cas d'erreur aucune insertion n'est conservée.
4. Relancez `--plan` : `create: 0` et toutes les lignes à `keep` confirment que le manifeste est installé sans doublon. Vérifiez la lecture dans l'intranet de la cible. Supprimez la copie de travail du secret.

En cas d'échec de connexion juste à la validation de la transaction, relancez d'abord `--plan` pour observer ce qui a été enregistré ; ne réexécutez pas une écriture à l'aveugle. Le retour arrière du schéma est bloqué tant qu'un organigramme est présent : il ne doit pas faire disparaître silencieusement les relations de structure.
