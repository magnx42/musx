# Décisions

Format court : contexte → décision → conséquences. Les plus récentes en bas.

## D-001 · Hébergement et accès (2026-12-04, validé par l'utilisateur)
- **Hôte** : Proxmox x86_64, conteneur **LXC Debian 13** non privilégié (`nesting=1,keyctl=1` requis pour Docker).
- **Accès distant** : Cloudflare Tunnel + Cloudflare Access, en plus de l'auth propre à l'app.
- **Téléphone cible** : iPhone → Safari iOS est le critère bloquant pour l'audio et la PWA.
- Conséquence : l'app gère l'expiration de session Access (`redirect: 'manual'`, bandeau de reconnexion, rien de redirigé dans le cache du SW). Risque de boucle de login Access dans une PWA iOS standalone, à tester au spike S1 ; plan B : WARP ou Tailscale côté téléphone.

## D-002 · Python 3.13 et image linux/amd64
- essentia ne publie de wheels Linux qu'en x86_64 (dernières cp312/cp313 : `2.1b6.dev1389`, vérifié sur PyPI le 2026-12-04).
- Décision : Python 3.13, image api/worker épinglée `linux/amd64`. Sur Mac Apple Silicon, elle tourne sous émulation (plus lent, suffisant pour le dev).

## D-003 · File de jobs : arq + Redis
- Alternative écartée : file SQLite maison. Redis apporte en plus le pub/sub (progression worker → SSE), le rate limiting partagé (login, cadence YouTube) et le cron. Coût : un conteneur.
- En dev local sans Docker, `MUSIX_REDIS_URL=memory://` active un limiteur en mémoire. Le worker, lui, exige Redis.

## D-004 · SQLAlchemy synchrone
- SQLite est local et rapide : des routes `def` (threadpool) sont plus simples et plus sûres que l'async. Les opérations bloquantes dans une route `async` (argon2, base) passent par `run_in_threadpool`.

## D-005 · Authentification
- argon2id (paramètres par défaut d'argon2-cffi, RFC 9106), rehash transparent si les paramètres changent.
- Session opaque de 32 octets ; seul son SHA-256 est stocké. Expiration glissante de 30 jours, rafraîchie au plus une fois par heure.
- Cookies `__Host-musix_session` (httpOnly) et `__Host-musix_csrf` (lisible en JS), `Secure`, `SameSite=Strict`. Sans HTTPS (dev local), les noms perdent le préfixe `__Host-`.
- CSRF : double-submit (en-tête `X-CSRF-Token` == cookie, comparaison à temps constant) + contrôle `Origin` + refus de `Sec-Fetch-Site: cross-site`. Rotation du jeton à la connexion.
- Rate limit du login : 5 essais / 15 min, par IP **et** par identifiant (l'identifiant protège même si l'IP est mal déterminée).
- Comptes créés uniquement via la CLI `musix create-user` (`make create-user U=…`). Aucune route d'inscription (testé).

## D-006 · Fichiers audio servis par Caddy
- `/media/*` → `forward_auth` sur `/api/auth/check` (204/401) → `file_server`. Caddy gère Range/206/ETag ; l'API ne lit jamais d'octet audio. Vérifié : 401 sans session, 206 avec `Content-Range` une fois connecté.

## D-007 · TypeScript 6.0 (et pas 7)
- TS 7 (portage natif) est le tag `latest`, mais typescript-eslint 8.74 exige `typescript <6.1`. Épinglé à 6.0.3 jusqu'à ce que l'outillage suive.

## D-008 · Vite 8 et e2e
- Vite 8 refuse un second serveur de dev sur le même projet. Les tests e2e lancent leur propre instance sur :3100 avec `--bypass-lock`, contre une API jetable (:8765, base temporaire). Le dev sur :3000 n'est pas perturbé.

## D-009 · Healthchecks Docker
- Images slim sans `wget`/`curl` : healthcheck en Python (`urllib`), avec `--start-interval=2s` pour ne pas attendre un intervalle complet au démarrage (piège connu : healthcheck wget absent de l'image → conteneur unhealthy).

## D-010 · Typo provisoire
- Geist / Geist Mono (variables, auto-hébergées via fontsource) en phase 1, pour ne pas partir sur Inter. Choix définitif en phase 5 dans DESIGN.md.

## D-011 · Résultat du spike S1 (iPhone, écran verrouillé)
- 2 decks `HTMLMediaElement` → Web Audio + crossfades equal-power : fonctionnent ~5 min écran verrouillé dans la PWA iOS (test utilisateur, qualitatif).
- Décision : moteur (a) pour les phases 3-4. Déclencheur des transitions = horloge audio (`ConstantSourceNode.onended`), `setTimeout` en secours. Retards à mesurer en réel via le mode debug mix. Détail : `docs/spikes/S1-audio-ios.md`.

## D-012 · Format audio téléchargé
- `bestaudio[ext=m4a]/bestaudio` : sans cookies Premium, YouTube sert l'AAC LC 128 kb/s (itag 140) ; avec cookies Premium, l'AAC 256 kb/s (itag 141). L'Opus (itag 251, ~130-160 kb/s VBR) est légèrement meilleur à débit égal, mais il faudrait le transcoder pour une lecture universelle (Safari iOS, contrôles écran verrouillé) : on ne prend l'Opus que s'il n'existe rien d'autre, et on le transcode **une seule fois** en AAC 256k.
- Fichier jamais réencodé ensuite : remux `-c copy` avec `moov` en tête (seek immédiat), tags mutagen (conteneur uniquement). Vérifié sur un vrai téléchargement : `ftyp, moov, free, mdat`, AAC LC 128 kb/s.
- Rognage des silences (seuil -60 dBFS, 0,25 s) stocké en `trim_start_s`/`trim_end_s`, appliqué à la lecture.

## D-013 · Bibliothèque partagée, états par compte
- Les morceaux sont partagés entre les 2-3 comptes (un seul fichier par morceau). Favoris, écoutes et playlists sont propres à chaque compte (`user_tracks`, `playlists.user_id`).

## D-014 · Fichiers versionnés
- Éditer des métadonnées ou une pochette écrit un **nouveau** fichier (nouveau nom) et supprime l'ancien : le cache HTTP `private, immutable` reste correct, aucun client ne garde une version périmée.

## D-015 · Classement des résultats : le titre avant l'artiste
- Score = type de source (audio officiel > clip > remix > autre > live), pénalités pour les versions dérivées non demandées, puis correspondance : **45 pts pour le titre** (mots de la requête hors nom d'artiste), 15 pour l'artiste. Constat sur une vraie recherche (« Montoya DJ Ramses ») : avec un score global, d'autres titres du même artiste arrivaient juste derrière, et un import « artiste - titre absent » aurait pu télécharger un autre morceau.
- Import par lot : téléchargé seulement si score ≥ 120 **et** au moins 75 % des mots du titre présents ; sinon le job passe en erreur « Aucun résultat assez sûr » (visible dans la file, à chercher à la main).

## D-016 · Dev sans Docker
- `MUSIX_REDIS_URL=memory://` : jobs exécutés dans le processus de l'API (file en ligne), événements et throttle en mémoire. Même code de tâches que le worker arq. Le yt-dlp géré est installé dans `.dev-data/tools/ytdlp` au premier démarrage, comme en prod.

## D-017 · Lanceur yt-dlp : constats vérifiés (et une erreur corrigée)
- `--print` implique `--quiet`, qui coupe aussi la progression : `--progress` est obligatoire (mesuré : 0 ligne de progression sans, 12 avec).
- Sortie lue par blocs et non par `readline` : `-J` renvoie tout le JSON sur une seule ligne (plusieurs Mo pour une playlist), au-delà de la limite de 64 Ko d'asyncio. Testé avec une ligne de 3 Mo.
- Détection de blocage : sans nouvelle sortie pendant 90 s, le processus est tué et le job repart en réessai.
- Uvicorn lancé avec `--timeout-graceful-shutdown 5` : sans cela, un flux SSE ouvert (une PWA connectée) bloque indéfiniment un redémarrage ou un déploiement (« Waiting for connections to close », observé).
- **Erreur corrigée** : j'avais attribué une lenteur de téléchargement (> 5 min) à `--sleep-requests`. Mesure refaite machine éveillée : 10,1 s avec, 9,2 s sans. La lenteur venait des mises en veille du Mac (batterie à 1-3 %, mode économie d'énergie) qui gelaient les processus. L'option reste retirée (notre throttle espace déjà les appels), mais pas pour la raison annoncée dans le commit `e1c9454`.
- Leçon pour les mesures de performance en local : vérifier `pmset -g log` et lancer sous `caffeinate -i`.

## D-018 · Test sur téléphone en Wi-Fi (dev)
- `make dev-lan` : Vite écoute sur le réseau local, l'API reste sur `127.0.0.1` (jamais exposée, Vite la relaie).
- `MUSIX_DEV_ALLOW_PRIVATE_ORIGINS=true` (dev uniquement, ignoré hors `MUSIX_ENV=dev`) : le contrôle Origin accepte `http://<IP privée>:<port>`, l'IP du Mac changeant au gré du DHCP.
- `musix create-user --allow-weak` : mot de passe < 12 caractères accepté **uniquement en dev** (compte de test demandé par l'utilisateur) ; refusé en prod.
- Limite : en HTTP sur IP locale, pas de contexte sécurisé, donc pas de service worker ni d'installation PWA. Pour tester la PWA sur l'iPhone, il faudra du HTTPS (tunnel Cloudflare ou certificat local).

## D-019 · Migrations et FTS5
- Incident (dev) : l'autogénération Alembic ne connaît pas les tables internes du FTS5 et a proposé de les **supprimer** ; appliquée, la migration a détruit l'index de recherche de la base de dev (réparée : FTS recréé + `rebuild`, copie de sauvegarde conservée).
- Correctif : `include_name` dans `alembic/env.py` exclut `tracks_fts*` ; test `test_migrations.py` : `upgrade` + `alembic check` (aucune divergence modèles/migrations) + présence de la table FTS et de ses triggers + `downgrade`. Toute migration autogénérée se relit avant d'être appliquée.

## D-020 · Paroles et reprise de lecture
- Paroles : LRCLIB via l'API (la CSP interdit l'appel direct), `/get` exact puis `/search` à ±4 s ; mise en cache en base, absence mémorisée 7 jours ; une panne réseau n'est pas mise en cache. Vérifié : 2 morceaux sur 4 du jeu de test ont des paroles (1 synchronisées).
- Reprise : l'état du lecteur (file, index, position, réglages) est enregistré localement à chaque changement et synchronisé côté serveur (`PUT /api/player/state`, 256 Ko max) : reprise après fermeture, et d'un appareil à l'autre.

## D-021 · Jamais de SQLite dans la boucle d'événements
- Constat (e2e en parallèle) : l'API se figeait plusieurs secondes (connexion bloquée sur « Connexion… »). Cause : des coroutines (jobs de téléchargement, routes `async` de recherche/téléchargement/import/pochette/paroles) faisaient des écritures SQLite synchrones ; quand une autre requête tenait le verrou d'écriture, `busy_timeout` (5 s) attendait **dans la boucle d'événements**, gelant toute l'API (SSE compris).
- Règle : dans du code `async`, tout accès à la base (et toute E/S fichier lourde) passe par `asyncio.to_thread` / `run_in_threadpool`, en unités courtes (pas de transaction ouverte entre deux `await`). Les routes sans `await` restent en `def` (threadpool de FastAPI). Résultat : 19/19 e2e en parallèle.

## D-022 · Lecteur : restauration et rechargement à chaud
- La restauration de l'état depuis le serveur n'écrase jamais une action faite pendant la requête (constaté en e2e : un clic « Lire » rapide était annulé par un état plus ancien).
- Dev : un rechargement à chaud du contrôleur audio créait un second moteur pendant que l'ancien continuait de jouer (signalé sur iPhone : pause sans effet, reprise en double et décalée). Le module coupe l'ancien moteur (`dispose`) et force un rechargement complet de la page. Vérifié : 1 → 0 → 1 → 0 → 1 élément en lecture sur le scénario lecture / modification du code / pause / reprise.

## D-023 · Analyse audio : beat_this + essentia
- Évaluation sur le jeu réel (5 morceaux) : BPM concordants, mais beat_this donne des tempos ronds et plausibles (100 / 120 / 130) là où RhythmExtractor2013 hésite (118 / 122,3). **beat_this** retenu pour beats et downbeats ; **essentia** pour tonalité (`KeyExtractor`, profil `edma`), loudness EBU R128, true peak (×4) ; énergie par mesure et par bande (graves < 200 Hz, médiums 300 Hz-3 kHz, aigus > 4 kHz) en numpy.
- Downbeats bruts de beat_this irréguliers sur 3 morceaux sur 5 (mesures de 1 à 3 temps) → grille 4/4 régularisée : phase choisie par vote majoritaire, confiance = part des votes concordants. Beats manqués (passages sans batterie) comblés quand l'écart vaut un multiple entier de la période : sans ça, un seul beat manquant décale la phase pour tout le reste du morceau (Jet Ski : confiance 37 % → 61 %, tempo « variable » → stable ; La vie que je mérite : 68 % → 96 %).
- Normalisation : gain vers -14 LUFS, **plafonné** pour un true peak ≤ -1 dBTP (les masters du jeu de test décodés culminent à +1/+2 dBTP), boost max +12 dB. Appliqué à la lecture (fichier intact).
- Intro limitée aux premiers 35 %, outro aux derniers 30 % du morceau (sinon EDF avait une « outro » à 60 %).
- torch en roues **CPU** sous Linux (index PyTorch dédié dans `pyproject.toml`), PyPI ailleurs. ~5 à 15 s par morceau sur CPU, une analyse à la fois par processus.
- Migrations : un `drop_column` SQLite recrée `tracks` et perd les triggers FTS ; le downgrade les recrée, et `test_migrations` fait désormais l'aller-retour de chaque migration.

## D-024 · Correction de phase sur la grille réelle, tempo légèrement variable
- Le plan transmet les beats de A et de B autour du chevauchement (et le rapport de mesure 1, 2 ou ½). Le client calcule la position attendue de B beat par beat depuis la position de A : un batteur live qui accélère est suivi (test : un rapport constant aurait fait 100 ms d'erreur sur une accélération de 10 %).
- Conséquence : un tempo variant jusqu'à **8 %** reste mixable (Back In Black : 6,3 %) ; au-delà (changement franc : Bohemian Rhapsody 12 %, Time 20 %), pas de beatmatch.
- Ballade piano-voix : deux indicateurs de « présence de batterie » testés (attaques dans les graves calées sur les beats ; saillance des beats selon beat_this) ne séparent pas *Someone Like You* des morceaux à basse 808 (le modèle est sûr à 100 % de la pulsation du piano). Pas de critère bricolé : la ballade reste techniquement mixable (pulsation régulière), son énergie basse impose un fondu filtré. **À juger à l'oreille.**
- Africa (master de 1982, -19,4 LUFS, true peak déjà à -0,8 dBTP) ne peut pas être remonté sans dépasser -1 dBTP : il reste ~5 dB sous les autres. Limite assumée de la règle de la spec ; la lever demanderait un limiteur true peak à anticipation (AudioWorklet), non implémenté.

## D-025 · Banc d'essai : ce qu'il a révélé, et la grille de beats v4
- Le banc joue chaque transition avec le **vrai moteur** (Chromium piloté par Playwright) et enregistre en temps réel la sortie finale et les deux decks isolés (AudioWorklet) : on mesure ce qui sort, pas le plan. Deux séries : la playlist mélangée (ce que vit l'utilisateur) et des paires compatibles en tempo (un tirage aléatoire tombe surtout sur des tempos éloignés, et l'alignement des beats n'y est jamais mesuré).
- **Mesure de l'alignement** : beat_this travaille par trames de 20 ms ; son bruit propre (26 ms) dépassait la cible (médiane < 15 ms). Chaque beat re-détecté est recalé sur le pic d'attaque (flux spectral, pas de 2 ms, interpolation parabolique : ~1,5 ms de biais constant sur des frappes synthétiques) ; le bruit de mesure est estimé par la régularité des beats de A seul.
- **Défaut trouvé dans l'analyse** : grilles arrondies à 20 ms et passages calés sur les contretemps (7 beats à +240 ms dans l'intro de *One More Time*). Le moteur suivait cette grille fausse : estimation de phase qui sautait de 200 ms, vitesse de B bloquée à +3 %, B à ±75 ms de A. Vérifié au passage : `currentTime` des éléments `<audio>` est fiable (1 à 2,5 ms de bruit contre l'horloge audio).
- **Analyse v4** : beats recalés sur les attaques (`analysis/onsets.py`, partagé avec le banc), puis grille **lissée par régression robuste locale** (Theil-Sen pour rejeter les aberrants, parabole sur ±16 beats pour suivre un tempo qui varie). Synthétique : contretemps et trame de 20 ms corrigés à < 8 ms au pire, médiane < 2,5 ms ; accélération de 6 % suivie à < 4 ms.
- **Planificateur** : sans recouvrement rythmique (echo out, fondu simple), A doit encore être plein à la sortie (≤ 10 dB sous sa mesure médiane) : une sortie dans le fondu de fin de *Back in Black* laissait 1,35 s de quasi-silence. B saute une intro quasi muette si elle dure moins de 20 s (décompte au charleston : creux de 10 dB) ; une longue intro calme (*Bohemian Rhapsody*) fait partie du morceau et reste. En mix beatmatché, seule une vraie fin en fondu (> 20 dB sous la médiane) est exclue : B recouvre une outro DJ plus calme.

## D-026 · Automix adaptatif : sortir quand A redescend, faire arriver B sur son moment fort
- Demande utilisateur : « quand il y a une baisse de mouvement sur un son et que ça démarre bien sur l'autre ». Le planificateur choisit désormais **ensemble** la sortie de A et l'entrée de B, au lieu de « dernière phrase propre de A » + « premier temps de B ».
- Candidats : débuts de phrase propres de A (dernier 40 %, hors drop, transition qui tient avant la fin utile) × débuts de phrase de l'**intro** de B (jamais plus loin : on ne saute pas un couplet). Score : baisse d'énergie de A au point de sortie (vs les 8 mesures d'avant) + montée de B à la fin de la transition + B plein juste après − superposition de deux passages chargés + bonus de sortie tardive (ne pas couper A trop tôt) − entrée loin dans l'intro. Déterministe.
- Quand B décolle nettement (≥ 4,5 dB) en bass swap, l'échange des basses se fait une mesure avant son moment fort (« sur le drop ») au lieu du milieu.
- Sur la bibliothèque de test : 69 paires compatibles sur 90 changent (ex. Montoya → One More Time : sortie quand Montoya redescend de 6 dB, *One More Time* entre à 16 s pour que son décollage tombe à la fin du mix). Poids fixés à la main, à valider à l'écoute (banc + /debug/transitions).

## D-027 · Nom « musX », logo crossfader, redesign « Néon de nuit »
- Demande utilisateur : l'app s'appelle **musX**. Renommé partout où c'est visible (titre, manifeste PWA, écran d'accueil iOS, logo, textes). Les identifiants techniques restent `musix` (paquet Python, variables `MUSIX_*`, cookies, clés de stockage `musix-player` / `musix-history`) : les changer n'apporte rien à l'usage et réinitialiserait la file et les réglages. Le dossier du projet sera renommé en fin de session (l'environnement Python contient des chemins absolus à régénérer).
- Logo : 4 symboles générés (Gemini Flash Lite, ~0,08 $), choix utilisateur : **crossfader** (deux barres croisées, la barre arrière en retrait évite la lecture « fermer »). Redessiné en SVG (`frontend/src/ui/Logo.tsx`, `design/logo/`), icônes PWA régénérées ; mot-symbole « musX » composé dans la police des titres (les générateurs d'images écrivent mal les lettres).
- Redesign selon `docs/DESIGN.md` : fond ambiant de la pochette sur toute l'app, verre à deux niveaux, Bricolage Grotesque pour les titres, barre latérale façon YouTube Music (playlists dans la barre, Favoris automatique en tête, menu de compte), panneau « En lecture » et lecteur ancré sur PC, coverflow 3D à l'accueil, page Favoris automatique, animations (entrée de page, cascade, cœur, montée du lecteur) réduites à des fondus si l'utilisateur limite les animations.

## D-028 · Radio de la bibliothèque, lecture/pause par source
- Demande utilisateur : un morceau lancé « sans contexte » (accueil) enchaîne sur des morceaux en aléatoire, similaires si possible. Le morceau démarre tout de suite ; `GET /api/tracks/{id}/radio` renvoie la suite, ajoutée à la file dès qu'elle arrive (aucun retard au lancement).
- Similarité (serveur, `automix/radio.py`) : même artiste 0,35, tempo mixable en beatmatch 0,3 (demi/double compris : la radio favorise de vraies transitions automix), tonalité Camelot 0,25, même album 0,1. Tirage pondéré sans remise, poids = similarité² avec un plancher (aucun morceau totalement exclu) : les proches sortent en tête mais l'ordre change à chaque fois.
- Limite assumée : seule la bibliothèque est utilisée. Les suggestions YouTube Music, téléchargées et analysées à l'avance, sont une étape suivante (prompt préparé par l'utilisateur).
- La file retient sa source (`context` : `playlist:3`, `favorites`, `radio:12`…), non persistée : les boutons lecture de cette source deviennent pause / reprise. Après un rechargement, ils redeviennent « lire » (la lecture reprend normalement).

## D-029 · Radio YouTube Music, téléchargée et analysée d'avance
- Retour utilisateur : la radio D-028 ne proposait que des morceaux déjà téléchargés. Source désormais : la **radio YouTube Music** du morceau en cours (`get_watch_playlist(radio=True)`, ~50 suggestions en ~1,3 s, audio officiel), mise en cache une heure, versions dérivées écartées (live, sped up, slowed, 8D, paroles, karaoké…).
- **Tampon de 3 morceaux prêts** devant la lecture (`frontend/src/audio/radio.ts`, tour toutes les 3 s) : « prêt » = téléchargé ET analysé, pour que le plan de transition serveur existe (vrai mix, pas un fondu de repli). La graine suit le morceau en cours : la radio dérive doucement, comme celle de YouTube Music.
- **Jamais de blanc** : si rien n'est prêt à moins de 30 s de la fin, un morceau similaire de la bibliothèque (D-028) prend la suite.
- **Bibliothèque préservée** : `tracks.radio` — un morceau arrivé par la radio n'apparaît ni dans les morceaux, artistes, albums, ni dans « Ajouts », sans toast ; il entre dans la bibliothèque dès qu'on le garde (favori, playlist). Les téléchargements radio passent par le circuit normal (doublons, limite de requêtes YouTube, reprise, analyse).
- Limites assumées, à traiter ensuite : pas encore de purge automatique des morceaux radio non gardés (le disque grossit) ; dans la file de jobs, un téléchargement manuel peut attendre derrière les 3 téléchargements radio (pas de priorité) ; pas de badge « Radio » dans la file.

## D-030 · Toute la radio dans la file, téléchargement des 3 prochaines seulement
- Demande utilisateur : voir toute la radio dans la file, ne télécharger que les 3 prochaines, ou une précise si on la remonte ou la touche. Section « Radio » sous la file réelle (plein écran et panneau PC) : ~50 suggestions avec leur état (en attente, ⬇ %, analyse, prêt, indisponible). Store `useRadio` persistant (la radio survit à un rechargement / à iOS qui relance la PWA).
- Une suggestion passe dans la file réelle quand elle est prête ET en tête : l'ordre affiché est respecté. La fenêtre de téléchargement = les 3 premières non demandées ; remonter une suggestion l'y fait entrer, celle qui en sort finit son téléchargement (rien de gaspillé) mais attend son tour.
- Toucher une suggestion : téléchargement immédiat, puis lecture dès que le fichier est là, sans attendre l'analyse (geste explicite). Appui long : « Lire ensuite » (en tête) ou « Retirer » (jamais reproposée). Pas de glisser entre la file réelle et la radio : un morceau absent ne peut pas s'intercaler entre deux morceaux présents ; « Lire ensuite » couvre le besoin.
- Moins de 10 suggestions : nouvelle série depuis le morceau en cours (sans doublon). Fin de morceau sans rien de prêt : une suggestion seulement téléchargée passe quand même, sinon un similaire de la bibliothèque. YouTube injoignable : bandeau, la bibliothèque prend le relais.

## D-031 · Démarrage rapide d'un son nouveau, analyse prioritaire, pochettes AVIF
- Mesure (un son de 4 min) : yt-dlp = 6,6 s d'extraction (signatures) + 0,3 s de téléchargement ; le reste du circuit (MusicBrainz, pochette, tags, silences) était fait en série, et la file ne traitait que 2 tâches. **Streaming écarté** : il faudrait aussi les 6,6 s d'extraction pour obtenir l'adresse du flux, pour un gain de ~3 s et une grosse complexité (proxy, bascule de fichier en pleine écoute).
- Le morceau est **jouable dès la fin de yt-dlp** (10,5 s mesurés) : pochette récupérée en parallèle du traitement audio ; MusicBrainz et rognage des silences passent dans une tâche `enrich_track` qui ne touche qu'à la base (jamais au fichier en cours d'écoute : aucune coupure). File de tâches : 4 en parallèle (dev et worker).
- **Analyse prioritaire** : une à la fois (CPU), mais celles des morceaux lancés par l'utilisateur passent devant les téléchargements d'avance de la radio et les ré-analyses (113 s → 39 s mesurés sous charge). torch utilise tous les cœurs (il en prenait la moitié). Fin d'analyse : événement `analysis` (plus de toast « Ajouté ») ; l'app oublie le plan de repli et redemande le vrai plan : **automix dès la première écoute** si l'analyse finit avant la fin du morceau, sinon fondu simple. Le volume normalisé ne change pas en cours d'écoute (pas de saut de niveau).
- **Pochettes** : JPEG 1200 px (250-430 Ko) → jeu **AVIF** 160 / 480 / 1200 px (qualité 62, sans différence visible ; ~3,6 / 17 / 66 Ko). L'app prend la bonne taille (listes, grilles, plein écran ; fond flouté en 160). Les tags du fichier audio gardent un JPEG (les lecteurs n'y lisent pas l'AVIF). Anciennes pochettes converties en fond au démarrage (76/76 en dev) ; leur JPEG est gardé (une file mémorisée peut encore y pointer). Vignettes YouTube des listes demandées en 226 px au lieu de 544. AVIF : Safari iOS 16+.

## D-032 · Sons distants (recherche, recommandations) et recommandations de l'accueil
- Toucher un son non téléchargé le télécharge (~10 s) puis le lit ; « … » / appui long : les mêmes actions qu'un morceau présent (lire ensuite, file, playlist, télécharger). L'action est retenue côté app (`audio/remote.ts`) et s'exécute dès que le fichier est jouable. iOS : lecteurs déverrouillés au toucher (silence court), sinon la lecture différée serait refusée.
- Recommandations : graines = écoutes des 30 derniers jours (poids 1 + ln(1 + écoutes)), 6 max ; à défaut les derniers ajouts. Chaque graine apporte sa radio YouTube Music ; score = Σ poids × e^(−rang/25) : une suggestion présente dans plusieurs radios remonte. Exclus : déjà écouté ce mois-ci, versions dérivées. « Parce que tu écoutes … » = la graine qui l'a le plus portée. Cache serveur 30 min par compte (jamais pour une liste vide), 5 min côté app.

## D-033 · Purge d'un an, recommandations téléchargées d'avance, « Découvrir »
- Demande utilisateur. **Purge quotidienne** (worker 4 h 40 ; en dev au démarrage puis toutes les 24 h) : un son que personne n'a écouté depuis plus d'un an est supprimé (fichier, pochettes, base). Gardés : sons d'une playlist écoutée il y a moins d'un an, même jamais joués eux-mêmes (lectures aléatoires) — `playlists.last_played_at`, mis à jour à chaque lancement de playlist ; playlists créées il y a moins d'un an ; **favoris** (choix explicite, ajouté par précaution : à confirmer avec l'utilisateur) ; sons arrivés il y a moins d'un an.
- **Toutes les recommandations affichées sont téléchargées d'avance** (marquées radio : hors bibliothèque tant qu'on ne les garde pas) : elles se lancent instantanément.
- **« Découvrir »** (accueil) : un son recommandé au hasard, de préférence déjà prêt ; la radio enchaîne des similaires.

## D-034 · Voie prioritaire pour ce que l'utilisateur lance
- Constat (« Shatta Confession » : 20-27 s) : le travail de fond (téléchargements radio / recommandations, analyses) se disputait le processeur, la file et le limiteur YouTube avec le téléchargement demandé. Chronométrage ajouté au journal (limiteur / yt-dlp / traitement) ; le journal de l'app était jeté faute de configuration (corrigé, API et worker).
- Lancé par l'utilisateur : ne patiente plus au limiteur (le fond se décale), ne passe plus par les 2 places de fond, et les nouvelles analyses attendent qu'il soit fini. Fond : 2 téléchargements à la fois, et ils attendent que le premier plan soit libre pour démarrer. Analyse : moitié des cœurs (tous les cœurs affamaient yt-dlp : 5 → 13 s), thread dédié en priorité basse sous Linux. Cache yt-dlp sur le disque de données.
- Mesuré sur le Mac de dev chargé : limiteur 0 s, traitement ~1 s, yt-dlp 9-13 s quand 4 yt-dlp de fond tournent déjà (≈ 5 s au calme). Les autres clients YouTube de yt-dlp (iOS, Android VR, TV) sont plus rapides mais ne livrent pas l'AAC d'origine : écartés.

## D-035 · Tout journaliser côté serveur
- Demande utilisateur : diagnostiquer vite. Une ligne par requête HTTP (méthode, chemin, statut, durée, compte, IP) avec un identifiant renvoyé dans `X-Request-ID` (celui d'un proxy est repris) et présent sur toutes les lignes produites pendant la requête. Santé / état du lecteur / contrôle d'accès des médias : niveau DEBUG seulement (très fréquents).
- Tâches de fond : fin (durée) et échec (trace complète) ; téléchargements chronométrés par étape (limiteur, yt-dlp, traitement) ; connexions réussies / refusées / bloquées. Jamais de mot de passe, cookie ni jeton.
- L'app remonte au serveur (`POST /api/client-log`, 60/min/compte) : erreurs JavaScript, promesses rejetées, erreurs du moteur audio, messages d'erreur affichés, chaque transition d'automix (type, retard, plan).
- Format : texte en dev, JSON (une ligne par événement, `jq`) en prod ; sortie standard + `<data>/logs/musix.log` (5 × 10 Mo). Réglages `MUSIX_LOG_LEVEL`, `MUSIX_LOG_FORMAT`, `MUSIX_LOG_TO_FILE`.

## D-036 · Profil, photos, playlists collaboratives
- **Pseudo modifiable** (`PATCH /api/auth/me`) : 3 à 32 caractères `[a-z0-9_.-]`, minuscules, **unique** (vérifié + contrainte en base, 409 « Ce pseudo est déjà pris »). Il sert aussi à se connecter ; la session reste valide. Toujours aucune inscription : les comptes se créent en ligne de commande.
- **Photos** (profil, playlist) : envoyées par l'utilisateur, recadrées en carré, encodées en jeu AVIF comme les pochettes (D-031) ; 15 Mo max, 415 si illisible. La photo de playlist remplace la mosaïque ; on peut revenir à la mosaïque.
- **Playlists collaboratives** : le créateur invite d'autres comptes (`playlist_members`). Un invité ajoute, retire, réordonne les sons et peut quitter ; renommer, photo, supprimer, inviter restent au créateur (403). Une playlist inaccessible répond 404 (son existence n'est pas révélée). Chaque son garde qui l'a ajouté (`playlist_items.added_by`, affiché par l'avatar quand la playlist est partagée). `GET /api/people` liste les autres comptes (instance privée).
- Corrigé au passage : la route « playlist lancée » (D-033) était montée sur `/api/playlists/playlists/{id}/played` (préfixe doublé) ; l'app recevait une erreur ignorée, donc la protection contre la purge ne s'enregistrait pas.

## D-037 · Écouter ensemble
- Demande utilisateur : plusieurs comptes entendent la même chose au même instant, pause, saut et déplacement compris. Session en mémoire du processus API (un seul processus uvicorn) : file, morceau courant, lecture / pause et position **ancrée sur l'horloge du serveur**. Chaque appareil estime son décalage d'horloge (aller-retour le plus court sur 5 mesures, refait chaque minute) et en déduit où il doit en être.
- Chaque action explicite (lecture, pause, suivant, précédent, déplacement, file modifiée) part au serveur, qui la diffuse aux participants par le flux temps réel ; tout le monde peut tout contrôler. Les enchaînements automatiques ne sont pas envoyés : chaque appareil exécute le même plan d'automix. L'hôte envoie un battement toutes les 5 s ; les autres se recalent au-delà de 250 ms d'écart, jamais pendant une transition (espacés à 15 s si le recalage ne prend pas). Un seul recalage à la fois, le plus récent seulement.
- « Rejoindre » débloque l'audio dans le toucher, avant tout échange réseau (iOS, Chrome). Invitations gardées côté serveur : reçues app fermée, elles s'affichent à l'ouverture. L'hôte qui part passe la main ; une session vide disparaît.
- Limite connue : les invitations seront restreintes aux amis (à venir).

## D-038 · Analyse audio dans un processus séparé, priorité au morceau écouté
- Constat (« niska » à 20 s) : essentia garde le verrou global de Python pendant ses calculs ; l'analyse, dans un thread, figeait toute la boucle d'événements (mesuré : 15,7 s d'affilée) — recherches, pochettes, lecture attendaient. Analyse déplacée dans un processus dédié (`spawn`, priorité basse) : pire blocage mesuré 0,8 s, Mac chargé par les tests. Processus relancé s'il meurt.
- Un morceau dont on demande un plan d'automix (en cours d'écoute ou le suivant) et qui attend encore son analyse passe en tête de file (une seule fois) ; l'analyse en attente pour un morceau déjà analysé est sautée (sauf ré-analyse demandée, forcée).

## D-039 · Amis et confidentialité
- Demandes d'ami (`friendships`, `pending` → `accepted`) ; deux demandes croisées deviennent une amitié ; retirer un ami le fait aussi sortir des playlists partagées entre vous. Page Amis : demandes reçues, amis, demandes envoyées, autres comptes du serveur.
- **Inviter (écoute ensemble, playlist collaborative) est réservé aux amis** (403 sinon).
- Visibilité : **profil** (artistes préférés des 6 derniers mois) et **chaque playlist** : `public` (tous les comptes du serveur — instance privée), `friends`, `private` (défauts : profil « amis », playlist « privée »). Une playlist visible s'ouvre en lecture seule (`can_edit` faux) ; sinon 404, son existence n'est pas révélée. Profil `/u/<pseudo>`.

## D-040 · Notifications (Web Push)
- Demande d'ami, amitié acceptée, invitation à écouter ensemble : notification sur chaque appareil abonné, en plus du message dans l'app (flux temps réel). Clés VAPID générées au premier besoin dans `<data>/secrets/vapid.pem` (600) ; abonnements expirés (404/410) supprimés.
- iPhone : seulement l'app **installée sur l'écran d'accueil** (iOS 16.4+), en **HTTPS**, autorisation demandée sur un toucher (Réglages → Notifications). En dev par le Wi-Fi (http) : notifications dans l'app uniquement.
- `sub` VAPID = l'origine publique de l'instance (jamais une adresse mail personnelle).

## D-042 · Analyse 3 fois plus rapide, sans perte
- Mesuré par étape (morceau de 3 min 19, Mac chargé) : pic réel (TruePeakDetector d'essentia) 16,2 s sur 32,7 s ; beat_this 13,7 s ; le reste 4 s.
- **Pic réel** : suréchantillonnage par 4 avec soxr en qualité maximale (VHQ). Comparé à une référence par 8 sur 8 morceaux : mêmes valeurs qu'essentia à 0,001 dB près ; sur des attaques sèches, plus juste qu'essentia (0,0001 dB d'écart à une référence par 16, contre 0,03 dB). 0,2 à 1,2 s au lieu de 9 à 19 s. Le filtre normatif ITU à 48 coefficients, plus rapide encore, a été écarté : jusqu'à 0,08 dB d'écart.
- **Flux d'attaques** (recalage des beats) : calculé seulement ±40 ms autour de chaque beat, là où il est lu ; valeurs identiques aux mêmes trames (test), ~6 fois moins de FFT.
- **beat_this** : 4 threads (cœurs performants) 6,0 s, 8 threads 7,2 s, résultats identiques : la moitié des cœurs reste le bon réglage.
- Processus d'analyse préchauffé au démarrage (torch + modèle chargés avant le premier morceau).
- Vérifié sur 6 morceaux de la bibliothèque : **aucune différence** avec l'analyse stockée (beats, temps forts, tonalité, LUFS, pic, énergie), 7 à 12 s par morceau au lieu de 25 à 33 s. `ANALYSIS_VERSION` inchangée (résultats identiques, rien à refaire).

## D-041 · musX sur la télé (façon « Connect »)
- Demande : diffuser sur une télé avec le design de l'app, piloté depuis le téléphone (paroles, saut…), automix conservé. Une app web ne peut pas utiliser Chromecast depuis un iPhone (SDK Cast réservé à Chrome) et un Chromecast ne ferait ni l'automix ni le design : la télé exécute donc musX elle-même.
- La télé ouvre `/tv` (n'importe quel navigateur de télé, Android TV, Fire TV, ou un PC en HDMI) et affiche un code à 6 chiffres (10 min). Le téléphone le saisit (Diffuser → Ajouter une télé) : la télé reçoit une session du compte (cookie posé par la réponse à sa propre interrogation, jumelage consommé une seule fois). Codes limités par adresse, saisies limitées par compte. Ne saisir que le code de **sa** télé : il donne accès au compte.
- « Activer le son » (touche OK) débloque l'audio. La télé joue avec le moteur habituel (automix), affiche pochette / paroles / à suivre, et rend compte de son état (3 s + à chaque changement). Le téléphone devient la télécommande : ses actions partent vers la télé (contrôleur en mode télécommande), son lecteur affiche l'état de la télé, volume compris ; arrêter rend la main au téléphone au même endroit.
- Relais par le flux temps réel du compte (`cast-command` / `cast-state`, chaque message vise un `device_id`). En mémoire du processus API.
- Prod derrière Cloudflare Access : la télé doit d'abord passer l'écran de connexion Access dans son navigateur (session Access d'un mois).
- Corrigé au passage : deux requêtes simultanées sans jeton CSRF en obtenaient chacune un et la première était refusée (403) ; une seule demande de jeton à la fois.

## D-043 · Pages d'artistes et catalogue préparé d'avance
- Demande : pages d'artistes avec photo ; préparer d'avance noms, images et liens des titres des artistes écoutés pour que tout s'ouvre vite.
- Fiche YouTube Music (photo carrée du résultat de recherche, recadrée par Google ; jusqu'à 60 titres avec leurs identifiants YouTube ; albums et singles ; description) gardée en base (`artists`), photo en jeu AVIF local. Rafraîchie au plus une fois par semaine (un artiste inconnu : redemandé après un jour).
- Préparée **en fond dès qu'on écoute un artiste** (titre compté comme écouté), et **chaque jour** pour les 40 artistes les plus écoutés des 90 derniers jours (tous comptes). Première visite d'un artiste jamais vu : fiche attendue au plus 8 s (mesuré : 2,4 s), ensuite instantanée (6 ms).
- Les « liens de téléchargement » préparés sont les identifiants YouTube : les adresses de flux que trouve yt-dlp expirent au bout de quelques heures et sont liées à l'adresse IP, les garder ne servirait à rien. Ce qui accélère vraiment le lancement d'un titre reste le téléchargement d'avance (radio, recommandations).
- Page : photo, Lire / Aléatoire (titres prêts d'abord, sinon le premier puis la radio), titres (un toucher télécharge et lance, menu complet), titres de la bibliothèque, albums et singles (vers la recherche), à propos. Nom de l'artiste cliquable dans le lecteur. La liste des artistes de la bibliothèque prend la photo quand elle est connue.

## D-044 · Silence de déverrouillage iOS en adresse blob:
- La CSP de production n'autorise que `'self'` et `blob:` pour les médias ; le silence qui déverrouille les éléments audio sur iOS était une URI `data:` : bloqué en prod, invisible en dev (pas de CSP). Généré maintenant en `blob:` (la CSP reste stricte) et reconnu par son adresse exacte (un futur morceau hors ligne pourra aussi être un `blob:`).

## D-045 · Déploiement, sauvegarde, restauration
- `docs/DEPLOY.md` : LXC Debian 13 non privilégié (`nesting=1,keyctl=1`), Docker, `.env`, Cloudflare Tunnel (service du compose, jeton en 600) + Access (session 1 mois, plan B WARP), notifications, télé, mises à jour, diagnostic.
- `make deploy` (scripts/deploy.sh) : vérifications (Docker, overlay2, x86_64, `.env` rempli), dossiers et droits (uid 10001), tunnel si jeton présent, sauvegarde avant mise à jour, construction, démarrage, attente de santé, contrôle par Caddy.
- `make backup` : copie à chaud cohérente de la base (API de sauvegarde SQLite, sûre en WAL) + contrôle d'intégrité, clé VAPID, liste des identifiants YouTube (tout retélécharger) ; musique en option (`--with-media`) ; archive en 600, 14 gardées. `make restore` : base actuelle mise de côté, restauration, redémarrage.
- **Vérifié sur la stack de production locale** (images x86 sous émulation) : santé, CSP, noindex, /tv, recherche réelle, téléchargement yt-dlp réel (15 s), audio par Caddy (206), analyse dans le worker, plan d'automix, page artiste et photo, clé des notifications, jumelage télé, sauvegarde puis restauration (compte supprimé retrouvé).
- Trouvé par ce test : **l'analyse échouait en prod** — le modèle beat_this se téléchargeait au premier usage dans le cache de torch, sous un dossier personnel non inscriptible. Le modèle est maintenant inclus dans l'image (`MUSIX_BEAT_CHECKPOINT`) : plus de dépendance au réseau non plus.

## D-046 · Playlists hors ligne
- « Télécharger » sur une playlist la garde **sur cet appareil** (choix local, pas sur le serveur : chaque téléphone a les siennes, un invité aussi) : fichier audio d'origine (aucun réencodage) et pochettes dans le cache `musx-media`, plans d'automix entre morceaux consécutifs et paroles dans `musx-api`. Stockage persistant demandé (sinon Safari peut vider le cache). Les playlists choisies se complètent seules au démarrage (morceaux ajoutés).
- Service worker (complément `musx-sw.js` importé par celui de Workbox) : `/media/` servi depuis le cache s'il y est, sinon le réseau **sans rien stocker au passage** ; demandes partielles (Range → 206) servies depuis le cache, indispensable à la lecture iOS. Quelques lectures de l'API (compte, playlists, plans, paroles, état du lecteur) : réseau d'abord, copie en secours — jamais une réponse redirigée (Cloudflare Access) ni une erreur. Cache de l'API effacé à la déconnexion (il contient le compte).
- Bandeau « Hors connexion » ; Réglages → Hors ligne : espace utilisé / quota, stockage garanti ou non, tout effacer.
- Test e2e sur l'**app compilée** (projet `offline-chromium`, aperçu Vite) : téléchargement, coupure du réseau, réouverture, playlist affichée, lecture qui avance. WebKit de Playwright ne gère pas bien les service workers : la validation iPhone se fait sur l'appareil (app installée).
- Corrigé pendant le test : le bouton annonçait « Hors ligne » avant le début du téléchargement (couper le réseau à ce moment ne gardait rien) ; un téléchargement entièrement raté annule maintenant le choix.

## D-048 · Pages d'albums, Favoris hors ligne
- Albums YouTube Music (`get_album`, ~0,7 s) gardés en base 30 jours (`albums`) : pochette, année, type (album / single / EP), pistes avec leurs identifiants (sans vignette propre : celle de l'album). Page `/album/<id>` : Lire / Aléatoire (pistes prêtes d'abord, sinon la première puis la radio), chaque piste jouable même pas téléchargée, menu complet. Les albums et singles de la page artiste y mènent.
- Les Favoris se téléchargent pour le hors ligne comme une playlist (source « favorites » du hors ligne, D-046).

## D-049 · Mix générés
- Sept familles, sur l'accueil (« Tes mix ») et en page `/mix/<id>` : **Découvertes de la semaine** (30 sons jamais écoutés, tirés parmi les recommandations, même sélection toute la semaine, téléchargés d'avance), **Mix quotidiens** (jusqu'à 3, un par artiste le plus écouté sur 60 jours : tes titres de lui, son catalogue, la radio de son titre préféré ; nouveaux chaque jour), **Tes classiques** (les plus écoutés), **À redécouvrir** (écoutés ≥ 3 fois ou favoris, pas depuis 45 jours), **Énergie** (≥ 118 BPM ou demi-tempo 60-75) et **Chill** (75-98 BPM), **Set harmonique** (tes écoutes récentes).
- Énergie, Chill et le set harmonique sont **ordonnés comme un set de DJ** grâce à l'analyse : chaque enchaînement minimise la distance sur la roue Camelot (même tonalité, voisine, relative) puis l'écart de tempo (demi / double compris) ; on essaie chaque point de départ et on garde le set le moins coûteux. C'est ce que l'automix exploite le mieux.
- Reproductibles (graine compte + jour / semaine), recalculés au plus une fois par heure (2,4 s mesurées sur le compte de dev, 8 mix).
- Page artiste (demande) : 5 titres populaires d'abord, « Voir tous les titres », puis bibliothèque, **Albums** et **Singles et EP** séparés.
- Télé (D-041) corrigée : elle ne reprend ni n'enregistre l'état de lecture du compte (elle restaurait la file du téléphone et aurait écrasé sa reprise).

## D-050 · Karaoké
- Demande : mode karaoké. La voix est vraiment retirée (pas un simple filtre du centre stéréo, qui laisse la voix et abîme le reste) : **Hybrid Demucs** (torchaudio, `HDEMUCS_HIGH_MUSDB_PLUS`, déjà présent via beat_this) sépare batterie / basse / autres / voix ; l'instrumental = tout sauf la voix. Segments de 10 s avec chevauchement et fondus (mémoire bornée). Mesuré sur le Mac : 125 s pour un morceau de 3 min 19.
- À la demande (`POST /api/tracks/<id>/karaoke`), dans le processus d'analyse (même file prioritaire, moitié des cœurs) ; l'instrumental est un **nouveau signal**, encodé une fois en AAC 256k à côté de l'original (jamais retouché) ; supprimé avec le morceau et par la purge. Événement « karaoke » quand il est prêt. torchaudio 2.11 n'écrit plus de WAV sans torchcodec : sortie brute float32 encodée par ffmpeg.
- Côté lecteur : en mode karaoké, le contrôleur donne au moteur le morceau avec l'adresse de l'instrumental (mêmes identifiants, même durée, même calage) : **l'automix marche tel quel**. Préparation du morceau en cours et des 2 suivants ; l'instrumental prend le relais à la même position dès qu'il est prêt.
- Panneau Karaoké du lecteur plein écran : ligne en cours en très grand qui se remplit de couleur au fil du chant (paroles LRC : minutage par ligne, pas par mot), ligne suivante annoncée, bouton voix retirée / voix d'origine. Ouvrir le panneau active le mode, le quitter le coupe.
- Image Docker : modèle Demucs inclus (`TORCH_HOME` de l'image), comme beat_this (D-045).

## D-051 · Chargement à la demande (performance mobile)
- Lighthouse (profil mobile, 4G lente simulée) sur l'app compilée : accueil 55, page artiste 57 ; un seul fichier JavaScript de 178 Ko compressés à télécharger et exécuter avant tout affichage (blocage 560 ms).
- Pages chargées à la demande (`app/lazyPages.ts`) avec une attente locale à la zone de contenu (la barre latérale et le lecteur restent), lecteur plein écran chargé à sa première ouverture, section radio (glisser-déposer dnd-kit) hors du fichier principal. Fichier principal : 140 Ko ; accueil **74**, page artiste **86**, blocage 40-50 ms ; accessibilité 100.
- Essayé puis écarté (mesuré trois fois) : charger d'emblée et en priorité haute les pochettes visibles de l'accueil — la plus grande image s'affichait plus tard (8-9 s contre 5,2 s), les images se disputant la bande passante simulée.
- Reste : l'accueil attend ses données (API) puis ses pochettes ; piste suivante, rendre la première vue sans attendre l'API (état mis en cache).

## D-052 · Fin de playlist : la musique continue dans le même style
- Demande : à la fin d'une playlist, continuer avec des sons du même style, mix de recommandations tirées de plusieurs de ses morceaux.
- Dès l'**avant-dernier** morceau d'une playlist, d'un album, des Favoris, d'une page artiste ou d'un mix (pas en mode répétition), la radio démarre **dans la même file** : graines = jusqu'à 6 morceaux répartis sur toute la playlist ; `POST /api/radio/suggestions` accepte `seed_track_ids` et croise leurs radios YouTube Music (un son présent dans plusieurs radios passe devant, même classement que les recommandations, D-032) ; aucun morceau de la playlist n'est reproposé. Les 3 prochaines se téléchargent d'avance (D-030) : l'automix enchaîne le dernier morceau sur la première suggestion sans silence.
- File d'attente : « Ensuite, dans le même style » (au lieu de « Radio »), mêmes gestes (réordonner, retirer, toucher pour jouer). Réglage « Continuer avec des sons similaires » (activé par défaut).

## D-047 · Automix : latence du time-stretch compensée, vitesse figée sur Safari
- Constat au banc (14 transitions beatmatchées, 1 seule dans la cible d'alignement) : B ~20 ms en avance sur A quand il est ralenti, alors que le moteur se croyait calé à 1 ms. Mesure dédiée (piste de grosse caisse synthétique, mêmes éléments `<audio>` → Web Audio que le moteur, coups retrouvés dans l'enregistrement) : le son étiré (`playbackRate` + `preservesPitch`) ne sort pas au moment qu'annonce `currentTime`, et l'écart dépend du moteur et de la vitesse, 0 à la vitesse 1 (pas d'étirement). **Chromium** : vitesse < 1 → son 16 à 27 ms en avance (médiane −19 ms, 8 vitesses de 0,92 à 0,995, vitesse fixe ou modulée) ; vitesse > 1 → à l'heure (±5 ms). **WebKit** (Playwright, macOS) : ~+63 ms entre 0,96 et 1,04 (+62 à +69), +86 ms à 0,92, +131 ms à 1,08 ; reproductible d'une exécution à l'autre, les éléments à vitesse 1 restent entre eux à ±2 ms.
- **WebKit coupe le son à chaque changement de `playbackRate` pendant la lecture** : 100 à 430 ms de silence et `currentTime` figé ~0,6 s, à chaque fois (changements toutes les 40 ms, 100 ms, 250 ms, 500 ms ou 1 s : l'élément n'avance presque plus). Fixer la vitesse **avant** `play()` ne coupe rien. Le moteur changeait la vitesse de B toutes les 40 ms (correction de phase) puis toutes les 200 ms pendant 8 mesures (retour au tempo) : sur Safari, B devait hoqueter pendant et après chaque mix beatmatché. **À confirmer sur iPhone** (mesuré sur le WebKit de Playwright pour macOS, même pile AVFoundation).
- Décision (`frontend/src/audio/stretch.ts`, profil par moteur ; tout navigateur iOS = WebKit) : B vise sa position décalée de `vitesse × (latence(vitesse de B) − latence(vitesse de A))`. Vitesse de base = pente des grilles au point de sortie (`gridRate`), plus le tempo moyen. Chromium/Firefox : correction continue autour de cette pente (±3 %), et sur Chromium la vitesse ne franchit jamais 1 pendant un mix (la latence y saute de 19 ms) : côté du tempo, ou, tempo à ±1 %, celui qui rattrape l'écart de départ. **Safari : vitesse de B fixée une fois avant `play()`, jamais modifiée tant qu'il est audible** (pas de correction continue, pas de retour au tempo : B finit le morceau à la vitesse du mix, ±8 % au plus, hauteur conservée). Le mix suivant part de la vitesse réelle de A (temps et automations divisés par ρ ; étirement cumulé > 12 % → fondu simple au même point). Sans correction continue, l'écart de départ reste (latence de `play()` sur WebKit : 114 à 436 ms mesurés sur 3 mixes) : au-delà de 40 ms, une fois B lancé, le mix se replie en echo out sur la prochaine mesure de A plutôt que de superposer deux rythmes décalés.
- Mesuré avec le vrai moteur dans WebKit (banc `--browser webkit`, 4 mixes beatmatchés) : **avant**, B coupé 1,3 à 20 s pendant et après le mix (16 s et 15 s de silence sur deux d'entre eux) et décalé de 690 à 960 ms ; **après**, plus aucune coupure due au moteur (les trous restants sont ceux de « Back in Black » lui-même), et les 4 mixes, décalés de 114 à 436 ms au départ, se replient en echo out au bout d'une à deux mesures.
- Banc rendu silencieux (la sortie ne rejoint plus les haut-parleurs, `--mute-audio` sous Chromium) : mêmes mesures, à la variance d'un passage près.
- Corrigé au passage : le retour au tempo faisait encore un pas sur un deck qui n'était plus écouté (pendant le chargement du morceau suivant) ; au banc, deux fois, Chromium ignorait ensuite les vitesses de la correction de phase de ce deck (B bloqué 30 à 40 ms en retard).

## D-053 · Automix : tempo et grille locaux
- Constat au banc : « Still D.R.E. → Back in Black » : l'intro de Back in Black est à 90,6 BPM (94,1 en moyenne) ; le plan prenait 0,993, il fallait 1,031 : B dérivait de 9 ms/s, au-delà des ±3 % de correction (73 ms de médiane). « Blinding Lights » : sans batterie, la grille de l'outro part à 186 BPM au lieu de 171 ; B la suivait et glissait d'un temps entier (−330 ms vus par le moteur).
- Décision : en beatmatch, seules les fenêtres (sortie de A, entrée de B) où **les deux grilles sont fiables** sont candidates : intervalles à ±8 % de leur médiane, tempo de la fenêtre à ±6 % du tempo du morceau. Le rapport de tempo du plan est celui des deux fenêtres, et doit rester dans ±8 %. Aucune fenêtre fiable → echo out. Côté client, la vitesse de base suit la pente des grilles (D-047). Plan v3 ; `ANALYSIS_VERSION` inchangée (l'analyse ne bouge pas).

## D-054 · Automix : echo out sur le temps, au niveau de A
- Constat au banc : 7 echo out sur 9 hors cible de niveau (creux de 2 à 6 dB). Trois causes : passe-haut à 400 Hz sur toute la dernière mesure de A (−4 à −6 dB avant même l'arrivée de B) ; B entrait dans une intro clairsemée ; et un bug : `b_start` borné à 0, donc quand le premier temps de B arrive moins d'une mesure après son début (le cas courant), B devenait audible au milieu d'une mesure, pas sur son premier temps.
- Décision : passe-haut de A sur le dernier temps seulement (20 → 250 Hz) ; B tombe sur son premier temps audible ou, s'il est nettement plus calme que la fin de A (> ~3 dB d'énergie relative), sur le premier début de phrase de son intro, à 20 s au plus (« drop ») ; `b_start` peut être négatif : le client retarde alors le départ de B (horloge audio). Une longue intro calme (> 20 s) reste jouée (D-024).
- Filter fade : A garde son plein volume le premier quart (B, encore étouffé, ne compensait pas sa baisse), B est ouvert aux 60 % au lieu de 75 %.

## D-055 · Télé : lecture par extraits PCM via Web Audio
- Constat sur une vraie télé (Chrome 111 « SurfMaster » / Weblayer, Linux ARM) : aucun élément `<audio>` ne charge quoi que ce soit (`readyState` 0, aucune requête envoyée), même un WAV de 1 s généré dans la page, avec ou sans Web Audio, dans la page ou non. Web Audio fonctionne : un fichier décodé par `decodeAudioData` joue (mais 28 s pour décoder 4 min d'AAC sur ce processeur).
- La page `/tv` lit donc **par extraits** : `GET /api/pcm?path=&start=&duration=10&rate=` décode 10 s en PCM 24 bits, directement à la fréquence de l'AudioContext de la télé (ffmpeg, liste d'arguments, 2 s de décodage préalable jetées). Mesuré : trois extraits raboutés = décodage continu, écart 0,0 (aucun clic aux raccords). Rien à décoder côté télé ; seuls l'extrait en cours et les 2 suivants sont en mémoire.
- `BufferMedia` imite la partie de `HTMLMediaElement` dont se sert le moteur (src, currentTime, play/pause, événements) : moteur, automix et effets inchangés. Pas de time-stretch (la vitesse d'un AudioBufferSourceNode change la hauteur) : plan demandé avec `stretch=false`, le planificateur passe en echo out entre tempos différents (au-delà de 0,15 % d'écart).
- Aucune perte ajoutée : le fichier n'est ni modifié ni réencodé dans un autre format compressé ; l'AAC est décodé comme le ferait le navigateur.
- Avec : commandes de la télé une par une (affichage et volume immédiats, 15 s au plus par commande), file modifiée sur la télécommande sans recaler la position de la télé (retour en arrière audible), affichage karaoké sur la télé, alerte au journal si la lecture se bloque.

## D-056 · Audit de sécurité (05/12/2026)
- Outils : OWASP ZAP (passif sur l'app, actif authentifié sur 57 routes de l'API via OpenAPI), nuclei, nikto, semgrep (règles OWASP, injections, secrets, Docker), gitleaks (historique git), osv-scanner (dépendances), trivy (images, Dockerfiles). Revue de code de toutes les routes, puis chaque point rejoué contre la pile de prod locale (Caddy + API + worker). Rapport : `docs/SECURITY-AUDIT.md`.
- Corrigé :
  - **IP client falsifiable** : uvicorn prend le premier `X-Forwarded-For`, que Caddy transmettait tel quel (et Cloudflare le complète sans le remplacer). Caddy ne lit plus l'IP que dans `CF-Connecting-IP` (posé par Cloudflare, qui écrase la valeur du client) et réécrit `X-Forwarded-For` avec elle.
  - **Blocage du titulaire** : 5 mauvais mots de passe d'un inconnu bloquaient le vrai compte 15 min. Les limites sont désormais : 5 essais par couple (compte, adresse) ; 20 **échecs** par adresse, contre la pulvérisation, sans compter les connexions réussies (une même box sert plusieurs appareils) et sans remise à zéro par une réussite ; 50 essais par compte, contre une attaque distribuée.
  - **Énumération des comptes** : un pseudo inconnu répondait en 6 ms contre 65 ms, car le hash factice n'était jamais calculé (court-circuit du `or`).
  - **Jumelage télé** : 100 jumelages en attente au plus, tous appareils confondus (503 au-delà), pour borner la mémoire et rendre négligeable le risque qu'une faute de frappe tombe sur un code planté par un inconnu. `pair_id` masqué dans les journaux.
  - **Push** : seules les adresses des services des navigateurs sont acceptées (Google, Apple, Mozilla, Microsoft). Avant, un compte pouvait faire envoyer au serveur une requête vers une machine du réseau local.
  - **Événements de la télé** : son état ne peut plus réécrire le type d'événement relayé.
  - **Requêtes** : taille plafonnée par Caddy (20 Mo, 64 Ko pour `/api/client-log`).
  - **Conteneurs** : `cap_drop: ALL` et `no-new-privileges` partout (Caddy garde seulement `NET_BIND_SERVICE`). `apt-get upgrade` et `apk upgrade` au build.
- Laissé en l'état, à trancher : sessions de télé aux pleins droits du compte et sans liste « appareils connectés » ; bibliothèque modifiable et supprimable par tout compte (D-013) ; CVE ffmpeg sans correctif Debian. Détail et options dans le rapport.

## D-057 · Comptes : invitation par email, email du compte, mot de passe dans les réglages
- Toujours aucune inscription libre. Deux façons de créer un compte, en ligne de commande :
  - `musix create-user <pseudo> --email <adresse>` : tu choisis le pseudo, le mot de passe est demandé de façon masquée. L'email est facultatif.
  - `musix invite <adresse>` : un lien `/invite#<jeton>` à usage unique, valable 48 h (`MUSIX_INVITATION_HOURS`), où l'invité choisit son pseudo et son mot de passe. Le compte est alors créé et connecté.
- Envoi de l'invitation : par SMTP si `MUSIX_SMTP_HOST` et `MUSIX_SMTP_FROM` sont réglés (STARTTLS, SSL, ou en clair pour un relais local). L'email suit la palette de l'app, avec le logo joint au message : une image chargée depuis le site serait bloquée par Cloudflare Access. Sans SMTP, la commande affiche le lien à transmettre soi-même.
- Jeton de 256 bits, seul son SHA-256 est stocké. Il voyage dans le fragment de l'URL : jamais dans les journaux ni dans l'en-tête Referer.
- Usage unique garanti par un `UPDATE … WHERE used_at IS NULL`. Une erreur (pseudo pris, mot de passe trop court) ne consomme pas l'invitation.
- 10 essais par adresse sur 15 min. `musix list-invitations` et `musix revoke-invitation`.
- `users.email` : facultatif, unique, en minuscules. Il reprend l'adresse de l'invitation.
- Réglages → Mot de passe : l'actuel est exigé (5 essais sur 15 min), 12 caractères minimum. Toutes les sessions sont révoquées (appareils oubliés, télés jumelées) ; cet appareil-ci reçoit une session neuve.

## D-058 · Deux langues : français et anglais
- Une seule langue par instance, réglée par `MUSIX_LANGUAGE` (`fr` par défaut, ou `en`). Elle s'applique à l'interface, aux erreurs de l'API, aux emails d'invitation, aux notifications, aux contenus générés (noms des mix…) et à la CLI. Les journaux et les commentaires restent en français.
- Chaque texte est écrit dans les deux langues là où il sert, `t('Texte', 'Text')` côté front (`src/lib/i18n.ts`) comme côté serveur (`musix/i18n.py`). Il n'y a ni fichier de clés ni bibliothèque. Pour un projet de cette taille, c'est le plus simple à relire et à tenir à jour : on ne peut pas oublier une traduction sans le voir.
- Le front lit la langue par `GET /api/meta` (route anonyme : la page de connexion en a besoin) et la garde sur l'appareil. L'app s'affiche donc tout de suite, hors ligne compris ; si le serveur annonce une autre langue, la page se recharge une fois.
- Côté serveur, les textes sont évalués à la requête, jamais à l'import, car la langue est fixée au démarrage de l'API, du worker et de la CLI.
- Le français reste identique au caractère près : les tests e2e cherchent les libellés français.
- Corrigé au passage : la limite de connexion par adresse comptait aussi les connexions réussies. Les e2e, qui se connectent des dizaines de fois depuis la même machine, échouaient, et une même box partagée par plusieurs appareils aurait pu être bloquée de la même façon. Seuls les échecs comptent désormais (D-056).

## D-059 · Lecture en arrière-plan : interruptions iOS, réseau mobile, voiture
- Constat (test en voiture, PWA iOS, 4G, Bluetooth) : impossible de passer au morceau suivant depuis la voiture, coupure tous les 2-3 morceaux, titre absent de l'écran de la voiture ; il fallait rouvrir l'app.
- Causes probables : iOS interrompt le contexte audio (guidage GPS, appel, Siri, changement de sortie Bluetooth) et ne le relance pas toujours ; tout le son passant par lui, l'app « jouait » en silence et se déclarait en lecture à l'écran verrouillé (le bouton de la voiture envoyait « pause »). Une pause imposée à l'élément `<audio>` n'était pas vue non plus. En 4G, une coupure réseau (erreur réseau du média) faisait passer au morceau suivant, trois fois, puis s'arrêter.
- Décision : le moteur distingue ce que l'utilisateur a demandé de ce que fait le système. Contexte audio interrompu → relance, sinon vraie pause après 1,5 s (l'écran verrouillé et la voiture affichent « pause », leur bouton lecture relance tout). Pause ou reprise imposée à l'élément → l'app la suit. Coupure réseau ou lecture figée 8 s → rechargement du même morceau à la même position (1,5 → 20 s, reprise immédiate au retour du réseau), puis pause avec un message ; jamais de saut. Fin de morceau avant le déclencheur (arrière-plan, réseau lent) → enchaînement au lieu de l'arrêt. Titre, pochette et position redonnés à iOS à chaque reprise de lecture.
- Journal : contexte audio, pauses et reprises système, coupures réseau et commandes reçues de l'écran verrouillé, du casque ou de la voiture partent au journal serveur (`audio : …`, `commande système : …`), en file (plus de messages perdus quand plusieurs partent ensemble). Lecture : `docker compose logs api | grep -E "audio :|commande système"`.
- Cause principale trouvée ensuite (« lire ensuite », puis arrêt en fin de morceau) : pendant un mix, `arm()` ne fait rien, et rien ne réarmait la transition suivante à la fin du mix. Le morceau entrant jouait jusqu'au bout puis tout s'arrêtait : une file de 3 morceaux s'arrêtait après le 2e, sauf si la file changeait entre-temps (radio, analyse terminée), d'où des coupures « tous les 2-3 sons ». Corrigé : la fin naturelle d'un mix arme le suivant. Le test e2e d'enchaînement couvre 3 morceaux et vérifie le morceau réellement en cours (la barre contient aussi, masqués, les titres voisins : l'ancien test passait à tort) ; une fin de morceau sans transition armée part au journal.
- Limite : validé en e2e (Chromium, WebKit) sur la logique ; le comportement réel d'iOS en voiture reste à confirmer sur l'iPhone, journal à l'appui.

## D-060 · Appel, alarme : la musique reprend seule, sans app à fermer
- Constat : après un appel, un rappel ou une alarme, la musique reste en pause, le lecteur disparaît des notifications ; relancer depuis l'app donne parfois une lecture sans son, seule la fermeture de l'app la répare.
- Causes : (1) D-059 appelait `pause()` sur l'élément déjà mis en pause par iOS ; pendant une interruption, WebKit retient alors « l'app a mis en pause » et ne relance plus le morceau à la fin de l'appel. (2) Rien ne reprenait la lecture quand iOS rendait le contexte audio. (3) Un contexte audio resté « interrupted » (ou dont la relance a été refusée) ne revient jamais : tout le son passant par lui, la lecture reprenait sans son.
- Décision : l'app ne touche plus un élément déjà en pause. Une pause imposée par le système marque une interruption ; quand le contexte audio repasse en `running` dans les 30 min, la lecture reprend d'elle-même. Un casque ou une voiture débranchés ne passent pas par là (le contexte n'est pas interrompu) : la pause reste, comme dans les apps de musique. Au geste suivant (lecteur, écran verrouillé, voiture), un contexte encore interrompu ou déjà refusé est reconstruit (contexte et decks neufs, un élément ne se branchant qu'une fois) et le morceau repart à sa position.
- Limite : si iOS suspend complètement l'app pendant l'appel, aucun code ne tourne ; la reprise passe alors par la relance native de WebKit (préservée par le point 1) ou par un appui sur lecture, qui marche désormais du premier coup. Journal : `audio : fin d’interruption : reprise`, `audio : contexte audio bloqué : reconstruction`.
- Tests e2e : port de l'API de test réglable (`E2E_API_PORT`, 8765 par défaut).

## D-061 · Écran verrouillé « en pause » un morceau sur deux ; recherche d'artiste
- Constat : sur l'iPhone, pendant la lecture automatique, le lecteur de l'écran verrouillé affiche « en pause » un morceau sur deux alors que la musique joue.
- Cause probable : les deux decks alternent à chaque morceau ; iOS ne rattache l'écran verrouillé qu'à un élément lancé au moins une fois dans un geste. Seul le deck du premier morceau l'était : l'autre jouait sans que l'écran verrouillé suive.
- Décision : à la création du contexte audio (toujours dans un geste), un silence est joué sur les deux decks ; à la fin de chaque transition, l'état « en lecture », le titre et la position sont redonnés à iOS. Non vérifiable hors iPhone réel.
- Recherche : `GET /api/search/artist?q=` renvoie l'artiste YouTube Music dont le nom est exactement la requête (casse et accents ignorés), appelé en parallèle des morceaux ; sa carte s'affiche en tête et mène à sa page. Une requête de titre ne renvoie rien : les morceaux restent en tête. Les noms d'artistes de chaque résultat sont des liens vers leur page (la ligne reste un bouton « Lire » qui la couvre : un lien ne peut pas être dans un bouton).

## D-062 · Historique de recherche
- Ce qu'on a lancé ou ouvert depuis la recherche (son lu, action de son menu, artiste ouvert depuis sa carte ou un lien) s'affiche dans « Récents » quand le champ est vide, du plus récent au plus ancien, sans doublon, 20 au plus, avec « Effacer ».
- Gardé sur l'appareil (`localStorage`, comme la file et la radio) : pas de table ni de synchronisation entre appareils pour l'instant. Les albums n'y entrent pas : la recherche n'affiche pas encore d'albums cliquables.
- Diagnostic écran verrouillé (D-061) : le déverrouillage des deux lecteurs au premier geste part au journal (`audio : lecteur déverrouillé` / `déverrouillage refusé`).

## D-063 · Écoutes datées, playlists automatiques, rétro de l'année, égaliseur, radio d'un son
- **Écoutes datées** (`play_events`) : chaque écoute comptée (même seuil qu'avant) ajoute une ligne avec l'heure UTC et le décalage horaire de l'appareil (`utc_offset_min`, envoyé par le client : l'heure locale ne se devine pas côté serveur). La migration reprend les compteurs existants en une ligne « estimée » par morceau (`plays` = compteur, date = dernière écoute) : ils comptent dans les totaux, les tops, le tempo et la tonalité, jamais dans les heures, les jours, la série ni le premier son de l'année.
- **Playlists automatiques**, ajoutées aux mix générés (D-049), donc sur l'accueil et dans Bibliothèque → Playlists : **En boucle** (≥ 2 écoutes sur 30 jours), **Ton top <année>** (50), **Mélancolie** (mineur, 60-100 BPM) et **Plein soleil** (majeur, 100-132 BPM) ordonnées en set harmonique, **Nocturne** (22 h-4 h) et **Au réveil** (5 h-10 h) sur 90 jours, **Années <décennie>** (les deux décennies les plus représentées), **Ajoutés récemment** (30 jours), **Jamais écoutés**, **Il y a un an**. Chacune n'apparaît qu'avec assez de morceaux (5 ou 8) ; tirages reproductibles à la semaine.
- **Rétro de l'année** (`/retro`, `GET /api/wrapped?year=`) : calcul pur côté serveur (`library/wrapped.py`), story de 11 écrans au plus (ceux sans données sont sautés), avance seule toutes les 8 s, appui long pour figer, gauche/droite pour naviguer, chaque écran s'ouvre en cercle depuis l'endroit touché. Écrans pensés pour un lecteur de DJ : totaliseur à rouleaux sur la forme d'onde des jours, calendrier qui s'allume en vague, iris sur l'artiste n°1, console à faders et vu-mètres pour le top 5, disque qui sort de sa pochette, setlist en bac de disques, cercle qui bat **au tempo moyen réel**, roue Camelot qui s'arrête sur ta tonalité, horloge 24 h balayée par une aiguille, carte de profil (« Oiseau de nuit », « Fidèle »…). Image partageable 1080 × 1920 dessinée en canvas (feuille de partage sur téléphone, téléchargement sur ordinateur). « Lancer le set » joue ton top de l'année pendant la story. Carte sur l'accueil en décembre et en janvier (année écoulée), lien permanent dans le menu du compte. Nommée « Rétro », pas « Wrapped » (marque d'un tiers). Animations en CSS uniquement (transform, opacity, clip-path), CSS chargé avec la page ; mouvement réduit : états finaux directement, rien qui tourne ou bat en boucle.
- **Égaliseur** (Réglages) : 5 bandes (60 Hz plateau, 250 Hz, 1 kHz, 4 kHz en cloche Q 0,9, 12 kHz plateau) sur le bus master, avant le limiteur, indépendantes de l'EQ des decks réservée aux transitions. Préréglages Plat, Basses, Club, Voix, Voiture, Brillance, Nuit ; réglage fin en glissant les points sur la courbe de réponse réelle (calculée par les mêmes filtres sur un contexte hors ligne) ou au clavier ; « Remettre par défaut » remet à plat. **Préampli = −(bande la plus montée)** : un morceau normalisé ne fait jamais pomper le limiteur (au prix d'un son un peu moins fort, que le volume compense). Réglage **propre à l'appareil** (localStorage, jamais synchronisé) : la voiture et le casque n'ont pas les mêmes besoins.
- **« Lancer la radio »** dans le menu d'un morceau (bibliothèque) et d'un son (recherche, recommandations, albums, mix) : le morceau puis des sons similaires sans fin (radio existante, D-029). S'il joue déjà, il continue sans redémarrer ; seule la suite de la file est remplacée.

## D-064 · Écoute en cours partagée avec les amis
- **Ce que voient les amis** (amis acceptés seulement, D-039) : le morceau en cours avec son avancement, « En écoute » ou « En pause », sur la page Amis (« En ce moment », plus une ligne sous chaque ami), sur le profil, et sur l'accueil (« Tes amis écoutent », masqué s'il n'y a personne). Sinon, la dernière écoute datée des 7 derniers jours (« il y a 2 h »). Toucher la carte lance le même son, suivi de sons similaires (radio).
- **Désactivable** : `users.share_listening` (activé par défaut), case « Montrer à mes amis ce que j'écoute » dans Réglages → Confidentialité, lien direct depuis la page Amis. Décoché : l'écoute en cours est effacée et les amis prévenus tout de suite ; l'appareil n'envoie plus rien et le serveur ignorerait de toute façon ce qu'il recevrait ; la dernière écoute n'est plus montrée non plus. Le réglage d'un ami n'est jamais exposé aux autres.
- **Présence en mémoire du processus API**, rien en base (comme Écouter ensemble, D-037) : l'appareil envoie `PUT /api/listening` à chaque changement de morceau et de lecture / pause, puis bat toutes les minutes pendant la lecture. Une entrée en lecture vit jusqu'à la fin prévue du morceau + 1 min (au moins 3 min), parce qu'iOS ralentit les minuteurs en arrière-plan alors que le passage au morceau suivant, lui, est toujours signalé ; en pause, 15 min. Fermer l'app efface l'entrée (`pagehide`, `keepalive`).
- Rien n'est partagé avant la première vraie lecture : la file restaurée en pause à l'ouverture de l'app ne s'affiche pas « en pause » chez les amis.
- **Temps réel** : un changement publie `{type: "listening", user_id}` aux amis par le flux SSE, qui relisent `GET /api/friends/listening`. En secours, relecture toutes les 30 s et à chaque reconnexion du flux. Un simple battement ne publie rien.

## D-065 · Import de playlists Spotify, Deezer, Apple Music ; artiste sous les sons des mix ; lecture refusée par iOS
- **Import** : le champ « Playlist ou album d'une autre app » accepte, en plus de YouTube / YouTube Music, les liens de playlist ou d'album **Deezer** (API publique, pages de 100, sans limite au-delà des 500 titres d'un import), **Spotify** (lecteur intégré `open.spotify.com/embed/…`, ~100 premiers titres : l'API complète exige une application déclarée et un compte) et **Apple Music** (données de la page publique, ~100 premiers titres), y compris leurs liens courts de partage (`link.deezer.com`, `spotify.link`). Sans clé ni compte : seule la liste « artiste - titre » est lue (`library/external.py`), puis chaque morceau est cherché sur YouTube Music exactement comme une ligne d'import texte (même seuil de confiance ; les introuvables sont signalés dans Ajouts). La playlist est recréée sous son nom d'origine.
- Sécurité : seuls ces hôtes, en HTTPS, sans port ni identifiants ; redirections suivies à la main et revérifiées à chaque saut (une redirection vers le réseau interne n'est jamais suivie) ; pages suivantes Deezer limitées à `api.deezer.com` ; réponses plafonnées à 8 Mo.
- Tidal, Amazon Music, SoundCloud : non pris en charge (pages sans données lisibles sans compte). Contournement : copier la liste des titres dans « Liste de morceaux ».
- **Sous les sons d'un mix, d'un album, des découvertes** : l'artiste (avant : l'album, souvent identique au titre pour un single). Seule la page d'un artiste garde l'album, l'artiste y étant déjà connu.
- **« The request is not allowed by the user agent… »** (iPhone) : `play()` refusé faute de geste. Deux causes dans le moteur : (1) un deck contenant déjà un morceau était supposé autorisé, alors qu'il a pu être créé ou chargé hors geste (reprise de l'app, contexte audio reconstruit, morceau suivant) : il restait bloqué pour toujours ; (2) la reprise attendait la relance du contexte audio avant `play()`, ce qui consommait le geste. Décision : chaque deck retient s'il a été autorisé ; à chaque toucher, les decks pas encore autorisés le deviennent (silence, ou `play()` puis `pause()` immédiat sur un morceau déjà chargé) ; la reprise lance `play()` avant toute attente. Si le refus arrive quand même, ce n'est plus traité comme un fichier cassé : le morceau reste chargé en pause, message « touche lecture », aucun saut au suivant (avant : jusqu'à trois sauts, tous refusés). Un enchaînement refusé laisse finir le morceau en cours, puis s'arrête sur le suivant, prêt. Le déverrouillage ne touche jamais le deck que `resume()` va relancer, et n'est tenté qu'une fois par geste : `play()`, `pause()`, `play()` enchaînés sur un même élément figeaient WebKit de temps en temps (1 fois sur 20 en test, 0 sur 40 depuis). Journal : `audio : lecture refusée sans geste` (où, decks autorisés). Non vérifiable hors iPhone réel : WebKit en émulation n'applique pas cette règle.

## D-066 · « Mix <année> » : la playlist de la rétro, sur demande
- La carte finale de la rétro a un bouton « Créer la playlist Mix <année> ». Regarder la rétro ne crée rien : seul cet appui (`POST /api/wrapped/playlist`) ajoute à la bibliothèque une playlist normale avec les **100 morceaux les plus écoutés** de l'année, du plus au moins écouté (même classement que le top 5 de la rétro), et une pochette dessinée sur l'appareil (si elle échoue, la mosaïque habituelle).
- `playlists.wrapped_year` la relie à sa rétro ; index unique par compte et par année, donc jamais deux, même en double appui. Ensuite le bouton devient « Ouvrir la playlist » : elle n'est **jamais réécrite**, pour garder les retouches. Pour la refaire à jour (écoutes de fin décembre) : la supprimer, puis rappuyer.
- À ne pas confondre avec « Ton top <année> » (D-063), mix automatique recalculé, absent des playlists.

## D-067 · Son plus fort : 100 % sur téléphone, normalisation vers -11 LUFS, désactivable
- Constat : sur téléphone, la musique sonnait nettement moins fort qu'Apple Music. Trois baisses s'additionnaient : (1) le volume de l'app (90 % par défaut, soit -1,8 dB, ou celui réglé sur ordinateur et synchronisé) alors qu'aucun curseur n'existe sur téléphone pour le remonter ; (2) la normalisation vers -14 LUFS : sur une bibliothèque réelle de 589 morceaux, 455 baissés de plus de 3 dB, 4 dB en moyenne ; (3) Apple Music, par défaut, ne normalise pas du tout.
- **Volume** : sous 768 px de large (pas de curseur affiché), le volume de l'app est toujours 100 % et jamais coupé ; on dose avec les boutons du téléphone. Le volume enregistré reste intact et revient dès qu'un curseur est affiché. Volume par défaut : 100 %.
- **Cible -11 LUFS** (au lieu de -14), toujours plafonnée à -1 dBTP et +12 dB. Simulation sur la même bibliothèque : gain moyen -4,0 → -2,3 dB, morceaux baissés de plus de 3 dB 455 → 176. Au-delà de -11, le plafond de true peak bloque presque tout (-10, -9 et -8 donnent tous -2,2 dB en moyenne) pour un écart de niveau entre morceaux qui grandit : -11 est le meilleur compromis. Les gains existants sont recalculés par la migration à partir de la sonie et du true peak gardés dans l'analyse, sans réanalyse.
- **« Même volume pour tous les sons »** (Réglages, activé par défaut) : décoché, aucun gain de normalisation, chaque son garde le niveau de son enregistrement (comme Apple Music par défaut) ; les enchaînements entre un vieux morceau calme et un récent très fort font alors un saut de volume. Synchronisé avec les autres réglages du lecteur.

## D-068 · Booster de volume
- Réglages → « Booster de volume » : 0 à +12 dB par pas de 1 dB, désactivé par défaut. Pour un son encore trop faible avec le téléphone à fond (haut-parleur du téléphone, voiture).
- Gain ajouté au préampli de l'égaliseur, donc **avant le limiteur** du bus master (seuil -1,5 dB, ratio 20) : rien ne sature, mais au-delà de +6 dB les passages les plus forts sont compressés (plus fort, un peu moins de relief). L'écran le dit.
- Propre à l'appareil, comme l'égaliseur (localStorage, jamais synchronisé) : booster le haut-parleur du téléphone ne doit pas faire hurler l'ordinateur.

## D-069 · Écran verrouillé iPhone : le bon lecteur, le bon état, précédent / suivant
- Constat : l'écran verrouillé affiche « en pause » alors que la musique continue, ou « en lecture » sans son (bloqué à -0:00) ; pause et lecture n'y répondent plus ; des sauts de quelques secondes remplacent parfois précédent / suivant.
- **Cause principale, lue dans le code de WebKit** (`MediaElementSession::computeNowPlayingInfo`, `preferMediaControlsForCandidateSessionOverOtherCandidateSession`) : iOS n'utilise pas `mediaSession.playbackState` pour l'icône lecture / pause, il lit l'état d'un élément `<audio>`. Entre plusieurs candidats, il prend celui que l'utilisateur a **touché en dernier**, même en pause. D-061 ayant autorisé les deux decks dans un geste, le deck du morceau suivant (préchargé, arrêté) pouvait être choisi : affichage « en pause », et bouton envoyant « lecture » au lieu de « pause ».
- Décision : **un deck en attente est `muted`** (WebKit l'écarte alors du choix), et redevient audible juste avant son `play()`. Il ne sonnait pas de toute façon (gain à 0). Le déverrouillage se fait son rétabli : muet, `play()` est toujours accepté et ne prouverait rien.
- **Pause pendant qu'un enchaînement démarre** : la transition continuait après la pause (B partait, l'app affichait « en pause »). Toute pause, tout seek ou saut annule désormais l'enchaînement en attente.
- **« En lecture » sans son** : un suivant qui ne démarre pas laissait l'app en lecture sur un morceau fini. L'état repasse en pause et le contrôleur tente le suivant (3 essais au plus). Le chien de garde relance aussi une lecture demandée dont l'élément est arrêté depuis deux passages (`audio : en lecture sans son : relance`).
- `seekbackward` / `seekforward` ne sont plus déclarés : iOS les affichait à la place de précédent / suivant. Se déplacer reste possible avec le curseur (`seekto`).
- Limite : la règle de choix d'iOS n'est pas reproductible en WebKit émulé ; les tests e2e vérifient qu'un seul deck est visible. À confirmer sur l'iPhone.

## D-070 · Télé fluide
- Constat : page `/tv` saccadée. Mesuré en 1080p, processeur bridé ×6 et rendu sans carte graphique : 4 à 6 images par seconde, blocages de 360 à 515 ms, alors que le JavaScript n'occupait que 3 à 18 % du temps. C'est le dessin qui coûtait.
- Causes : deux halos floutés animés en continu sous des calques en mode de fusion (tout l'écran redessiné à chaque image), et un flou d'arrière-plan sur les panneaux par-dessus.
- Décision, télé seulement : fond dessiné une fois par morceau dans une image de 320 × 180 (`TvBackdrop`), fixe, en fondu au changement de morceau ; panneaux translucides sans flou (`.tv-panel`). Le lecteur du téléphone et du PC garde `AmbientCover`.
- Paroles et karaoké ne se redessinent qu'au changement de ligne (sauf le remplissage de la ligne chantée). La file n'est plus réécrite dans le stockage local 4 fois par seconde sur la télé, mais au plus toutes les 10 s.
- Résultat, même mesure : 60 images par seconde sur les quatre affichages. À confirmer sur la vraie télé.

## D-071 · Écran verrouillé iPhone : les boutons vont au morceau, pas au contexte audio
- Constat : après un changement de morceau, suivant / précédent sans effet, et « pause » qui n'arrête pas la musique. Reproduit sur un iPhone 16 simulé (iOS 26.3) en envoyant les commandes système écran verrouillé.
- Deux causes qui se cumulent. (1) Avant D-069, iOS publiait « en pause » dès l'enchaînement alors que la musique jouait : le bouton envoyait « lecture ». (2) **Restait après D-069** : iOS envoie les boutons à la première session capable de les recevoir, celle démarrée en dernier. Avec `audioSession.type = 'playback'`, l'`AudioContext` en est une, et `context.resume()` le met en tête **même s'il tourne déjà**. `resume()` l'appelait après `play()` : après une pause puis une reprise, « pause » suspendait le contexte, que le moteur relançait aussitôt, et suivant / précédent étaient perdus.
- Décision : ne jamais relancer un contexte déjà en marche (`wakeContext`), et rappeler `play()` sur l'élément qui joue (`claimSystemControls`) après une reprise, une transition ou un redémarrage du contexte. Sans effet sur le son, cela le remet en tête.
- Écarté : `audioSession` en `auto`. Le contexte ne serait plus candidat, mais iOS le couperait en arrière-plan.
- Limite : le simulateur n'affiche pas le lecteur de l'écran verrouillé. Les commandes sont vérifiées, l'aspect des boutons (grisés) ne l'est que sur un vrai iPhone.

## D-072 · Lecteur Apple : précédent / suivant grisés, pause ignorée après plusieurs appuis
- Reproduit sur un iPhone simulé (iOS 26.3), musX installée sur l'écran d'accueil, en touchant le lecteur Apple de la Dynamic Island : « Piste précédente » et « Piste suivante » désactivées, « suivant » sans effet.
- **Boutons grisés** : les actions `mediaSession` étaient déclarées au démarrage de l'app. WebKit ne les transmet à iOS que si un lecteur audio existe déjà ; elles étaient perdues, et iOS ne gardait que lecture et pause. Décision : les redéclarer à chaque passage en lecture.
- **Pause ignorée** : après des pause / lecture écran verrouillé, iOS relançait lui-même le morceau au déverrouillage, et l'app l'acceptait comme une fin d'appel. Décision : seule une interruption constatée (`interrupted`) peut repartir seule ; sinon l'élément est remis en pause.
- **Appuis rapprochés** : une reprise encore en attente pouvait se terminer après la pause suivante et remettre l'app « en lecture ». Décision : compteur `intent`, seule la dernière demande compte ; l'état s'affiche dès l'appui.
- Limite : simulateur, pas un vrai iPhone.

## D-073 · Aide « Mets musX sur ton écran d'accueil »
- Bulle au-dessus du mini-lecteur, seulement dans le navigateur d'un téléphone ou d'une tablette : jamais dans l'app installée, ni sur ordinateur, ni par-dessus le lecteur plein écran.
- iOS ne permet pas de lancer l'installation depuis un site : la bulle décrit les gestes (iOS 26 : ••• → Partager → En voir plus → Sur l'écran d'accueil ; parcours suivi sur le simulateur). Sur Android, bouton « Installer » si le navigateur le propose.
- Croix : la bulle revient après 7 jours. « Ne plus afficher » : plus jamais sur cet appareil.
