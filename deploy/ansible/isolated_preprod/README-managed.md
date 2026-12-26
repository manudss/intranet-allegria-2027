# Alegria : préproduction Better Auth sur OVH

État vérifié le 26 décembre 2026 : la nouvelle application est la cible des trois hôtes `test-`. La production n'a pas été mise en ligne et `prod` n'a pas été promue. Les hôtes annexes et l'ancienne préproduction sont conservés. Aucun DNS, projet Neon historique, service Render ou port SMTP public n'a été modifié par cette bascule.

- [Intranet](https://test-intranet.alegria2027.fr/), [site](https://test-site.alegria2027.fr/), [Jour J](https://test-m.alegria2027.fr/).
- [Créer un compte de test](https://test-intranet.alegria2027.fr/api/auth/test-account) : une adresse valide en `@test.alegria2027.fr`, sans préfixe obligatoire. [Mailpit](https://mailpit.alegria2027.fr/) capture le code de vérification. Le compte créé ainsi ne reçoit aucun droit métier ; il ne réutilise pas un identifiant de démo déjà occupé.
- Le compte de démo `admin@test.alegria2027.fr` est distinct du compte de lecture `alegria-mail` de Mailpit. Les mots de passe restent au coffre, pas dans Git.

## Chaîne exécutée

| Étape | Preuve |
| --- | --- |
| Attester les 54 migrations, sans les rejouer | [GitHub Actions](https://github.com/manudss/intranet-allegria-2027/actions/runs/51955699574/job/160637431656) |
| Attester les 140 identités fictives vérifiées, 140 utilisateurs métier et les associations exactes | [GitHub Actions](https://github.com/manudss/intranet-allegria-2027/actions/runs/51960482797/job/160652369311) |
| Configurer la réception du domaine de test dans le webhook qui remet à Mailpit | [GitHub Actions](https://github.com/manudss/intranet-allegria-2027/actions/runs/51960540114/job/160652551223) |
| Qualifier et publier les images API et migrations du commit `f1c6eea47853a43f847894715e83a71f70d83dca` par digest | [CI](https://github.com/manudss/intranet-allegria-2027/actions/runs/51960050789), [reçu des images](https://github.com/manudss/intranet-allegria-2027/actions/runs/51960090396/artifacts/17917347381) |
| Lancer le candidat sur le loopback `18087`, puis vérifier le nouveau compte, l'OTP et le compte de démo sur les trois origines | [Stage](https://github.com/manudss/intranet-allegria-2027/actions/runs/51960620369/job/160652804141), [test authentifié](https://github.com/manudss/intranet-allegria-2027/actions/runs/51962308936/job/160658120926) |
| Remplacer seulement les trois upstreams et vérifier HTTPS depuis l'extérieur | [GitHub Actions](https://github.com/manudss/intranet-allegria-2027/actions/runs/51962569167/job/160658955949) |

Les workflows de cette installation sont sur `review/alegria-preprod-ovh-authoff-dec26` (VPS) et `review/alegria-neon-managed-preprod-dec26` (fournisseur et publication). Le commit applicatif se trouve sur `review/alegria-managed-otp-app-dec26`. Cette installation n'a ni modifié `main`, ni renoué l'intégration Neon du dépôt. La publication porte sur une version immuable et la mise en route passe par Ansible avec une clé d'hôte épinglée.

## Retour arrière et nouvelle version

- L'ancienne préproduction reste sur le loopback `18081`. `neon_managed_test_edge.yml` sait y remettre les trois hôtes, sous le même verrou Caddy. La copie de référence `edge.before.caddy` et les reçus de transition sont protégés sur le VPS. Le retour refuse d'écraser un Caddyfile modifié depuis la bascule. Il ne modifie ni ne rétrograde aucune base. Le workflow a aussi prévu un retour automatique si ses contrôles HTTPS échouent.
- Pour un retour explicitement décidé, le workflow `alegria-ovh-neon-managed-test-edge.yml` attend sur la branche d'exploitation le marqueur `deploy/ansible/isolated_preprod/neon-managed-test-edge-return.txt` avec `return-exact-saved-18081`. Vérifier le job et les trois hôtes après l'exécution. Ne pas créer ce marqueur pour un simple contrôle.
- Les étapes d'initialisation et de seed sont gardées par des reçus, prévues pour la base vide dédiée, **pas un redéploiement courant**. En cas d'interruption, relire le journal et le résultat réel avant toute répétition. L'adaptation pour une future version doit publier ses propres digests, qualifier séparément la base conservée et vérifier le nouveau candidat. Aucun `fresh`, seed, changement de cible Neon ou de routes de production n'est impliqué par une simple correction d'interface.
