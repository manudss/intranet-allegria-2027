# Alegria · listes bénévoles avec Mailman

Ce lot apporte un adaptateur Mailman Core et un test local qui n'utilise aucune donnée réelle. Il n'ajoute ni tâche planifiée, ni route intranet, ni migration, ni service de production. L'adaptateur ne permet les écritures qu'en HTTP sur une adresse de boucle locale, avec un domaine de test en `.example`. Les maquettes et le choix de la page sont séparés.

## Essai reproductible, sans livraison externe

Linux, Python 3.10+ et Node.js 22+. Installer les dépendances du projet avec `npm ci` (TypeScript 6), puis depuis la racine :

```sh
python3 -m venv /tmp/alegria-mailman-venv
/tmp/alegria-mailman-venv/bin/pip install -r deploy/mailman/lab/requirements.txt
/tmp/alegria-mailman-venv/bin/python deploy/mailman/lab/verify.py
```

Le test crée une base SQLite éphémère, démarre Mailman sur 127.0.0.1, répartit trois membres fictifs entre livraison immédiate et récap, crée les rôles de gestion, puis vérifie :

- Configuration d'une liste et première synchronisation sans mail de bienvenue, puis aucun écart au second passage.
- La contribution du responsable arrive dans le récepteur SMTP local ; celle d'un autre membre attend validation. Un expéditeur extérieur ne peut pas écrire.
- Un message de plus de 30 Kio ne déclenche pas de digest avec `digest_size_threshold=0`. `mailman digests --periodic --list …` regroupe ensuite les messages diffusés, jamais celui encore en attente, et adresse le digest au seul membre qui l'a choisi.
- Une demande de retrait sans approbation ne change pas les membres ; le retrait explicite depuis la source intranet converge ensuite.

La tâche hebdomadaire devra vivre sur le futur hôte Mailman, dans le fuseau Europe/Paris, et ne cibler que les listes activées; aucune autre tâche quotidienne de digests ne devra traiter ces listes. On ne configure pas ce rythme par `digest_volume_frequency`, qui est le numéro de volume.

## Raccordement à préparer côté intranet

- Seul le domaine des équipes bénévoles est concerné. Utiliser `VolunteerTeam.id`, `parentTeamId`, `organizationKind` et les appartenances actives, séparément de la matrice des droits. Résoudre et dédupliquer les identités et adresses vérifiées avant toute comparaison. Ni les prénoms sur l'organigramme, ni le champ libre `role` ne confèrent le droit de modérer ou d'envoyer.
- L'intranet doit garder les alias stables, les préférences, les règles d'envoi et l'état d'activation. Une liste s'appuie sur un ensemble explicitement autorisé : ne pas inscrire rétroactivement les équipes historiques non classées. Rendre indépendants la création de la structure, la simulation, la synchro et l'ouverture de l'envoi. Les exemples d'adresse ne sont ni un domaine décidé ni des adresses réservées.
- Rejouer une synchro après chaque modification pertinente et via une tâche de rattrapage, avec verrou par liste, instantané stable et mise en pause en cas d'écart hors périmètre. Bloquer le routage d'une nouvelle liste tant que membres et politique n'ont pas été validés. Ne pas supprimer automatiquement les listes introuvables dans une lecture partielle. Prévoir une comparaison puis un test sans envoi avant d'ouvrir un relais.
- Prévisualiser les écarts dans l'intranet uniquement pour les admins autorisés, sans enregistrer des adresses privées dans les logs. Prévoir une file de modération et des droits par liste; le droit modérateur ne doit pas donner accès aux réglages globaux. Désactiver l'auto-inscription et l'auto-désinscription dans la voie d'administration publique. Une demande de désinscription ou de changement d'engagement peut passer par l'intranet, sans que l'appartenance bascule en dehors de la source de vérité.
- Avant toute mise en service réelle : choisir le domaine SMTP dédié et valider avec l'hébergeur l'entrée/sortie SMTP et le quota ; tester les signatures et la délivrabilité transmise, les rebonds et les limites par domaine. Ne pas supposer que le service d'e-mails transactionnels couvre les listes. Ne pas pointer les MX du domaine principal sur le service de listes. REST n'est jamais exposé à Internet ; routage réduit aux points d'entrée strictement nécessaires. Le contrôle des droits d'envoi doit vérifier l'identité de l'expéditeur en amont de Mailman : les en-têtes d'adresse seuls ne prouvent pas son identité. Fermer les voies mail `-join`, `-leave`, `-request`, `-subscribe`, `-unsubscribe` et l'interface d'auto-inscription. Valider côté SMTP les voies réellement nécessaires pour rebonds, modération et réponses.
- Sans sauvegarde Mailman, les listes et leurs membres peuvent être recréés à partir de l'intranet. En revanche, les messages en attente, les digests non envoyés et l'état des rebonds ne peuvent pas être reconstruits à partir de ces données. Aucune décision de conservation n'est prise dans ce lot.

## Documentation de référence

- [REST Core](https://docs.mailman3.org/projects/mailman/en/latest/src/mailman/rest/docs/rest.html), [listes](https://docs.mailman3.org/projects/mailman/en/latest/src/mailman/rest/docs/lists.html), [configuration](https://docs.mailman3.org/projects/mailman/en/latest/src/mailman/rest/docs/listconf.html).
- [Membres](https://docs.mailman3.org/projects/mailman/en/latest/src/mailman/rest/docs/membership.html), [modération des adhésions](https://docs.mailman3.org/projects/mailman/en/latest/src/mailman/rest/docs/sub-moderation.html).
- [Envoi des digests](https://docs.mailman3.org/projects/mailman/en/latest/src/mailman/commands/docs/digests.html), [installation et MTA](https://docs.mailman3.org/en/latest/config-core.html).
