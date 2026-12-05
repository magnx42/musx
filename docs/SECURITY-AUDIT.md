# Audit de sécurité · 05/12/2026

Objectif : qu'aucune personne extérieure ne puisse se connecter à musX, et qu'un compte ne puisse pas sortir de ce qui lui est permis. Décisions associées : D-056.

## Périmètre et méthode

La cible est la pile de production construite localement (`docker compose`) : Caddy, l'API, le worker et Redis. Elle tourne avec `MUSIX_ENV=prod`, des cookies `__Host-` Secure, des données jetables et deux comptes de test. Cloudflare Tunnel et Access, qui sont devant en production, ne sont pas inclus : l'audit vérifie donc la deuxième barrière, l'application, comme si la première était franchie.

| Outil | Ce qu'il couvre | Résultat |
|---|---|---|
| OWASP ZAP baseline | Scan passif de l'app (en-têtes, cookies, fuites) | 0 échec, 7 avertissements mineurs |
| OWASP ZAP API scan (actif, authentifié) | 57 routes de l'API importées depuis l'OpenAPI, injections SQL/commande/XSS/traversée, etc. | 0 échec, aucune erreur 500 |
| nuclei | Expositions, mauvaises configs, CVE, identifiants par défaut, LFI, SSRF | 0 constat |
| nikto | Serveur web | rien de notable |
| semgrep | Règles OWASP Top 10, injection de commande, secrets, FastAPI, React, Docker | 1 constat sans objet (SHA-1 dans le faux téléchargeur de test) |
| gitleaks | Secrets dans tout l'historique git | 1 faux positif (`LOG_KEY` d'un spike) |
| osv-scanner | Vulnérabilités connues des dépendances Python et npm | 3 moyennes, outils de build seulement |
| trivy | Images Docker et Dockerfiles | voir plus bas |
| Revue de code + tests manuels | Toutes les routes : authentification, contrôle d'accès entre comptes, jumelage télé, injections, SSRF, Caddy | voir plus bas |

Les routes qui interrogent YouTube ou des services tiers (recherche, imports, radio, paroles) ont été exclues du scan actif, pour ne pas envoyer des centaines de requêtes de fuzzing à YouTube. Leur code a été relu à la place.

## Constats corrigés

### 1. IP client falsifiable : les limites par adresse ne servaient à rien (moyen)

uvicorn (`--forwarded-allow-ips '*'`) retient le **premier** élément de `X-Forwarded-For`, et Caddy transmettait cet en-tête tel qu'il le recevait. Cloudflare, de son côté, ajoute l'IP réelle à la suite d'un `X-Forwarded-For` fourni par le client, sans le remplacer.

- **Constat** : 23 jumelages à la suite avec un `X-Forwarded-For` différent à chaque fois → 23 × 200, alors que la limite est de 20.
- **Correctif** : Caddy ne lit plus l'IP que dans `CF-Connecting-IP`, que Cloudflare pose lui-même en écrasant toute valeur envoyée par le client. Caddy réécrit ensuite `X-Forwarded-For` avec cette IP avant de passer la requête à l'API.
- **Vérifié après correctif** : avec un `X-Forwarded-For` aléatoire, la limite tient (429 au 21e jumelage).
- **Limite** : `CF-Connecting-IP` n'est cru que venant d'une adresse privée, ce qui couvre cloudflared et le réseau Docker. Caddy n'est publié que sur 127.0.0.1, donc seule une personne déjà sur le serveur pourrait le falsifier.

### 2. Un inconnu pouvait bloquer le vrai titulaire d'un compte (moyen)

La limite « 5 essais par pseudo » comptait tous les essais, d'où qu'ils viennent.

- **Constat** : 5 mauvais mots de passe sur un compte, puis le bon mot de passe depuis une autre adresse → 429 pendant 15 min.
- **Correctif** : trois limites distinctes sur une fenêtre de 15 min : 5 essais par couple (compte, adresse), 20 échecs par adresse et 50 essais par compte. Par adresse, seuls les échecs comptent : une même box sert plusieurs appareils.
  - L'inconnu se bloque lui-même.
  - Il lui faudrait 50 essais répartis sur plusieurs adresses pour gêner le titulaire.
  - Une connexion réussie ne remet pas à zéro le compteur par adresse, sinon on pourrait le vider en se connectant à son propre compte entre deux salves.

### 3. Énumération des comptes par le temps de réponse (faible)

- **Constat** : un compte existant répondait en 65 ms, un compte inexistant en 6 ms (62 à 68 ms dans les deux cas après correctif).
- **Cause** : le hash factice prévu pour égaliser les temps n'était jamais calculé, à cause du court-circuit de `user is None or not verify_password(...)`.
- **Correctif** : la vérification est toujours faite.

### 4. Jumelage télé (faible)

N'importe qui atteignant l'app pouvait créer autant de codes que voulu en changeant d'IP (cf. 1). Deux risques en découlaient :

- remplir la mémoire ;
- multiplier les chances qu'un utilisateur qui se trompe d'un chiffre en saisissant le code de sa télé jumelle par erreur l'écran d'un inconnu, qui recevrait alors une session complète.

Correctifs :

- 100 jumelages en attente au plus, tous appareils confondus ;
- l'identifiant de jumelage (un secret valable 10 min) n'apparaît plus dans les journaux.

### 5. Notifications push vers le réseau local (faible)

N'importe quel compte pouvait enregistrer comme adresse d'abonnement une IP du réseau local (`https://192.168.1.1/...`). Le serveur lui envoyait alors un POST à chaque notification. La connexion sortante a été constatée sur un écouteur local.

- **Correctif** : seuls les services push des navigateurs sont acceptés, à savoir `fcm.googleapis.com`, `*.push.apple.com`, `updates.push.services.mozilla.com` et `*.notify.windows.com`.

### 6. Taille des requêtes illimitée (faible)

Un `POST /api/client-log` de 20 Mo était accepté.

- **Correctif** : Caddy plafonne à 20 Mo (envoi d'images) et à 64 Ko pour `/api/client-log`.

### 7. Durcissement (faible / info)

- **Conteneurs** : `cap_drop: ALL` et `no-new-privileges` sur tous les conteneurs ; Caddy garde seulement `NET_BIND_SERVICE`.
- **Images** : `apt-get upgrade` / `apk upgrade` au build, pour embarquer les correctifs Debian et Alpine (openssl, zstd, busybox).
- **Événements relayés** : l'état envoyé par la télé ne peut plus réécrire le type d'événement transmis aux téléphones.

## Vérifié sain

- **Comptes** : aucune route d'inscription ; mot de passe de 12 caractères minimum (les mots de passe faibles ne sont acceptés qu'en dev).
- **Sessions** : jeton aléatoire de 256 bits, stocké haché ; renouvelé à chaque connexion ; révoqué côté serveur à la déconnexion (vérifié : 401 juste après).
- **Cookies** : `__Host-`, HttpOnly (sauf le jeton CSRF, lisible par conception), Secure, SameSite=Strict.
- **CSRF** : double-submit plus contrôle de l'en-tête Origin. Une origine étrangère est refusée (403), aucun en-tête CORS n'est émis.
- **Contrôle d'accès entre comptes** : un autre compte reçoit 404 en lecture, en modification comme en suppression d'une playlist privée. Téléchargements, appareils, écoute à deux, amis et état du lecteur sont tous bornés au compte.
- **Traversée de chemin** : `/api/pcm` (`..`, encodé, absolu) répond 404. Sur `/media/…`, un chemin encodé est normalisé par Caddy et retombe sur la page de l'app. `/media` exige une session (401 sans).
- **Documentation d'API** : `/api/docs` et `/api/openapi.json` ne sont pas exposés en prod.
- **Injections** : SQL toujours paramétré ; recherche plein texte échappée ; yt-dlp et ffmpeg lancés sans shell avec `--` avant les URL ; URL de playlist limitées à YouTube. Une « image » piégée (playlist HLS) est refusée avant d'atteindre ffmpeg.
- **En-têtes** : CSP stricte (`script-src 'self'`, `frame-ancestors 'none'`), HSTS, nosniff, `noindex`, en-tête `Server` retiré.
- **Exposition réseau** : seul Caddy est publié, sur 127.0.0.1. Redis et l'API restent sur le réseau Docker interne. Aucun secret dans l'historique git.

## À trancher (non corrigé)

1. **Sessions de télé** : une télé jumelée reçoit une session aux pleins droits du compte. Cette session dure 30 jours, glissants, et il n'existe aucune liste « appareils connectés » pour la révoquer ; seul `musix set-password` coupe toutes les sessions. Propositions :
   - une page « Appareils connectés » avec révocation ;
   - une durée de vie absolue pour les télés ;
   - une session télé limitée à la lecture.
2. **Bibliothèque partagée** (D-013) : tout compte peut modifier ou supprimer un morceau, donc le retirer des playlists des autres. À restreindre à un rôle admin ou à celui qui l'a ajouté, éventuellement avec une corbeille.
3. **ffmpeg** : 4 CVE critiques et une trentaine d'élevées sur le ffmpeg de Debian 13, sans correctif publié. ffmpeg lit les images envoyées par les comptes connectés : décoder les images avec Pillow plutôt qu'avec ffmpeg réduirait cette exposition.
4. **Avant la mise en ligne** :
   - changer les mots de passe faibles des comptes de dev ;
   - activer « Protect with Access » sur le hostname du tunnel (Cloudflare vérifie alors le jeton Access avant Caddy) ;
   - épingler l'image `cloudflared` sur une version précise.
5. **Divers (info)** :
   - le routeur du banc d'essai (`/api/bench`) est actif en prod (authentifié) ;
   - `/api/pcm` peut renvoyer la fin du message d'erreur de ffmpeg, qui contient des chemins internes ;
   - dépendances de build `glob` et `minimatch` vulnérables (ReDoS), sans effet à l'exécution.

## Rejouer l'audit

La pile d'audit tourne à part, avec des données jetables, sur le port 8089 : `docker compose -p musix-audit` avec un `.env` dédié. Les rapports ZAP (HTML et JSON) se trouvent dans `.dev-data/audit/zap/`, qui n'est pas versionné.
