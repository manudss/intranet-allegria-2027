# Bascule de la boite de test Mailpit vers ce role

Etat au 1er janvier : la pile du role tourne a cote de l'ancienne. La passerelle
protege l'UI du role sur `mailpit.alegria2027.fr` (UI 18185, SMTP de bord 11025,
passerelle 19443). L'ancienne pile `/opt/alegria-mailpit` sert encore l'UI sur
18085 et **tout le SMTP public**.

## Ce que l'ancienne pile porte et que ce role ne porte pas encore

- **Soumission publique** : le service `capture` ecoute sur `0.0.0.0:1025` et
  publie `0.0.0.0:465`, `0.0.0.0:2465`, `0.0.0.0:2525` et `127.0.0.1:1465`,
  avec TLS (`MP_SMTP_TLS_CERT`/`MP_SMTP_TLS_KEY` sur
  `/var/lib/alegria-mailpit/tls/current`), authentification
  (`MP_SMTP_AUTH_FILE` sur `smtp.htpasswd`) et `MP_SMTP_REQUIRE_TLS`.
- **Bord d'entree `mx`** : publie sur `127.0.0.1:1026` depuis `0.0.0.0:1025`,
  TLS, et relais vers `capture` par `edge-handoff.yaml` sur le reseau interne
  `handoff` (alias `mailpit.alegria2027.fr`).
- **Donnees** : `/var/lib/alegria-mailpit/data/capture.sqlite` et
  `/var/lib/alegria-mailpit/edge/edge.sqlite`.

Le role, lui, ne publie que l'UI et un SMTP de boucle locale, sans TLS, sans
authentification et sans relais. La bascule n'est donc pas un simple changement
de ports : il faut d'abord lui ajouter cette surface.

## Etapes

1. **Etendre le role** : variables pour la surface SMTP publique (actif/inactif,
   ports, chemins des fichiers TLS, AUTH et relais), ports et variables
   d'environnement correspondants sur `capture` et `mx`, reseau `handoff` et
   montages en lecture seule des fichiers existants.
2. **Repeter sur les ports de rodage** : envoyer un message depuis un client
   SMTP authentifie vers une adresse `@test.alegria2027.fr` et verifier qu'il
   arrive dans la capture du role ; verifier aussi un message entrant par le
   bord. Rien n'est servi au public pendant cette etape.
3. **Basculer** : arreter l'ancienne pile, rejouer le role avec les ports
   servis (UI 18085, 465/2465/2525, 1465, 1026), recharger Caddy pour que l'UI
   du role soit servie, puis verifier l'acces SSO et la capture d'un message
   reel.
4. **Donnees** : la capture du role demarre vide. Si l'historique des messages
   de test doit suivre, copier `capture.sqlite` a l'arret de l'ancienne pile.
5. **Retour arriere** : relancer `/opt/alegria-mailpit` et remettre la route
   Caddy precedente. L'ancienne pile n'est pas modifiee par la bascule.

## Points de vigilance

- Les ports publics ne peuvent pas etre tenus par deux piles : arreter
  l'ancienne avant de rejouer le role avec les ports servis.
- Caddy doit avoir `MAILPIT_BROWSER_UPSTREAM_AUTHORIZATION` dans son
  environnement : l'UI du role est protegee par un mot de passe en amont.
- La passerelle ne protege que l'UI ; le SMTP ne passe jamais par elle.
- Verifier apres la bascule que le bord relaie toujours vers la capture, et que
  la capture affiche bien le message recu.
