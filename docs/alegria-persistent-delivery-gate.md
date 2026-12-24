# Garde de livraison Better Auth

Cette branche de revue ne déclenche qu'un test sans secret. Elle ne modifie pas la PR #96, son pilote ou un environnement. Ne pas l'ouvrir en PR ou la fusionner sans décision séparée : l'ancien flux `pull_request_target` peut créer un enfant Neon lors de l'ouverture.

## Ce qui est bloqué

Un contrôle sans accès cloud lit le checkout exact demandé avant toute image, migration, livraison ou reseed dans les chaînes prod Render, préprod persistante, démo Oracle et template Neon partagé. Le contrôle se lance depuis le commit de workflow de confiance ; il ne lance aucun code du commit contrôlé. L'absence de lecture ou un SHA différent ferme le chemin. La présence dans l'arbre du runtime, du challenge côté application ou de la migration Better Auth entraîne un refus, quels que soient les changements du dernier commit. Un commit suivant ne contourne donc pas le blocage. Pour la PR #96, le fichier du runtime et son fichier distinct de migration constituent deux signaux explicites. Un changement ultérieur de noms doit mettre à jour le contrat et ses tests avant intégration.

C'est un **verrou de séparation**, pas un procédé de mise en service. Les livraisons historiques n'emportant pas ces fichiers restent éligibles. Le chemin prod automatique refuse un résultat d'image ancien, manuel ou dont le SHA ne correspond pas au commit du workflow. Les jobs suivants réutilisent le SHA attesté ; le mécanisme Render historique continue cependant de tirer `latest`, il ne constitue pas une preuve de digest pour la transition. Aucun chemin vers la nouvelle identité (y compris manuel) n'est activé par cette garde. Le flux démo, le template et la préprod ne valident pas le changement en cachette.

## Vérification avant intégration

- Refaire l'inventaire des workflows de livraison, jobs en file, images auto-déployées et versions de chaque cible. Annuler/traiter séparément les anciens jobs si besoin, avec accord. Rapprocher `main` et l'arbre réellement proposé par #96, dont les deux migrations distinctes portant l'horodatage `1792100000000`. Cette branche ne corrige pas leurs données ni leur historique.
- Intégrer cette garde seule si c'est décidé : conserver exactement la liste des chemins de maintenance couverts par les exclusions de `push`. Un fichier applicatif dans le même commit change le test de déclencheurs. Vérifier les effets de l'ouverture/fermeture de PR indépendamment, puis constater qu'aucun job avec effet n'est parti. La revue de branche seule n'est pas une preuve de comportement d'un merge réel.
- Relire le candidat #96 rebasé, la couverture du blocage sur le futur arbre combiné, son propre CI et le résultat d'un test isolé. Après toute modification de ses fichiers marqueurs, refaire le test de l'arbre. Ne pas fusionner par simple comparaison avec le SHA testé sur l'ancien `main`.
- Pour une livraison de la nouvelle identité : décision distincte sur cible/instant/digest immuable et migration, recette du premier admin, transport réel, sauvegarde et retour arrière. Le code de migration fictive ne doit pas être utilisé sur une base persistante préexistante ; la nouvelle base et le nouvel issuer doivent être attestés avant le premier effet.

Vérification locale : `node --test scripts/alegria-persistent-delivery-gate.test.mjs`. Les cas s'exécutent sur des arbres Git fictifs et inspectent le raccordement des jobs sans clé, image publiée, URL de base ou déploiement.
