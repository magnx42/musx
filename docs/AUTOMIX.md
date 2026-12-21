# Automix · analyse, planification, exécution, mesure

Le principe : **un seul cerveau**. Le serveur analyse les morceaux et planifie chaque transition
(Python, déterministe, testé) ; le client exécute le plan à la lettre (Web Audio). Aucune décision
musicale n'est prise côté client.

## 1. Analyse (`backend/src/musix/analysis/`, une fois par morceau)

Lancée après chaque téléchargement (tâche `analyze_track`), ré-analyse unitaire
(`POST /api/tracks/{id}/analyze`) ou en lot quand l'algorithme change (`ANALYSIS_VERSION`,
`POST /api/analysis/outdated`, `musix analyze [--all]`, et automatiquement au démarrage).

| Champ | Source | Notes |
|---|---|---|
| `bpm`, `beats`, `beat_cv` | beat_this | recalés sur les attaques (`onsets.refine`), beats manqués comblés, grille lissée par régression robuste (`grid.smooth_beats`) |
| `downbeats`, `downbeat_phase`, `downbeat_confidence` | beat_this + vote | grille 4/4 régularisée : phase = vote majoritaire des downbeats détectés |
| `tempo_stable`, `tempo_variation`, `local_bpm` | grille | variation = (p95 − p5) / médiane du tempo local (fenêtres de 8 beats) |
| `phrases` (8/16/32), `phrase_offset` | énergie par mesure | décalage qui place les plus forts changements d'énergie en début de phrase |
| `key`, `camelot`, `key_strength` | essentia `KeyExtractor` (edma) | |
| `loudness` : `integrated_lufs`, `true_peak_db`, `gain_db` | essentia EBU R128, true peak ×4 | gain vers -11 LUFS plafonné à -1 dBTP (D-067) |
| `bars` : `energy`, `low`, `mid`, `high` (0..1) | FFT par mesure | graves < 200 Hz (bass swap), médiums 300 Hz-3 kHz (voix) |
| `sections` | énergie par phrase | intro (≤ 35 %), couplet, drop, break, outro (≥ 70 %) |
| `cues.entries` / `cues.exits` | sections | entrée : début de grille, fin d'intro ; sortie : début d'outro, dernière phrase |
| `mixable`, `not_mixable_reasons` | grille | ≥ 64 beats, 60-200 BPM, CV ≤ 0,08, variation ≤ 8 %, confiance du 1er temps ≥ 50 % |
| `waveform` | crêtes | 1200 points, pour le mode debug |

## 2. Planification (`backend/src/musix/automix/planner.py`, `GET /api/mix/plan`)

Pour la paire (A en cours, B suivant) :

1. **Pas d'analyse ou beat non fiable** → `equal_power` (durée du crossfade réglée, ≤ 1/3 du plus court).
2. **Tempo** : rapport `bpmA / (bpmB × m)`, m ∈ {1, 2, ½} (demi/double tempo). Hors ±8 % → `echo_out`.
3. **Durée** selon l'harmonie Camelot : même / voisine / relative → 16 mesures ; +2 ou diagonale → 8 ;
   clash → 4 ; plafonnée par la durée max des réglages.
4. **Sortie de A et entrée de B, choisies ensemble** (D-026) : débuts de phrase de A dans le dernier 40 %,
   **jamais dans un drop**, avant son fondu de fin ; débuts de phrase de l'intro de B. On retient la paire
   où A redescend et où B décolle au moment où A disparaît, sans superposer deux passages chargés ; sinon
   on raccourcit (16 → 8 → 4) avant de céder.
   **Grilles locales** (D-053) : seules les fenêtres où les deux grilles sont fiables sont candidates
   (intervalles réguliers à ±8 %, tempo local à ±6 % du tempo du morceau) ; le rapport de tempo du plan
   est celui des **deux fenêtres** (intro de « Back in Black » à 90,6 BPM, pas 94,1), et doit rester
   dans ±8 %. Aucune fenêtre fiable → `echo_out`.
5. **Échange des basses** : au milieu, ou une mesure avant le décollage de B s'il est net.
6. **Deux voix** (médiums > 0,75 des deux côtés) → chevauchement divisé par deux.
7. **Type** : énergie qui baisse ou harmonie faible → `filter_fade` ; sinon `bass_swap`.

Le plan contient les positions (`a_start`, `b_start`), le rapport de tempo, les grilles de beats autour
du chevauchement (`a_beats`, `b_beats`, `beat_multiple`) et les **automations** par deck (temps réels
depuis T0) : `gain` (0..1), `low`/`mid`/`high` (dB), `highpass`/`lowpass` (Hz), `echo` (envoi 0..1),
courbes `linear`, `exponential`, `equal_power_in/out`.

`echo_out` (D-054) : B tombe sur son premier temps audible, ou, s'il est nettement plus calme que la
fin de A, sur le premier début de phrase de son intro (≤ 20 s) au niveau de A. `b_start` peut être
**négatif** : le premier temps de B arrive moins d'une mesure après son début ; le client retarde alors
le départ de B (avant : borné à 0, B devenait audible au milieu d'une mesure).

| Type | A | B |
|---|---|---|
| `bass_swap` | graves coupés d'un coup sur le 1er temps de la mesure du milieu, puis fondu | entre sans graves (-26 dB), creux de médiums, graves rendus au même instant |
| `filter_fade` | passe-haut 20 Hz → 600-2000 Hz ; plein volume le premier quart, puis fondu (D-054) | passe-bas 350 Hz → 20 kHz (ouvert aux 60 %) + fondu |
| `echo_out` | écho calé sur un temps, coupure à la mesure, passe-haut sur le dernier temps seulement ; A encore plein (pas dans son fondu de fin) | monte sur le dernier demi-temps, plein volume sur son 1er temps audible (intro quasi muette < 20 s sautée) |
| `equal_power` | cos | sin |

## 3. Exécution (`frontend/src/audio/`)

- Deux decks : `<audio>` → normalisation → EQ 3 bandes → passe-haut → passe-bas → gain → master → limiteur ;
  envoi d'écho avant le gain (la traîne survit à la coupure).
- Déclenchement sur l'horloge audio (`ConstantSourceNode.onended`), `setTimeout` en secours.
- Beatmatch : pré-lecture muette de B (jusqu'à 1,5 s), vitesse = **pente des grilles** au point de sortie
  (`gridRate`, `preservesPitch`), fixée avant `play()`. Position visée = position attendue sur les grilles
  **décalée de la latence du time-stretch** du navigateur (`stretch.ts`, D-047) : Chromium au ralenti, le son
  sort ~19 ms avant ce qu'annonce `currentTime` ; WebKit, ~63 ms après (davantage au-delà de ±4 %).
- **Chromium (et Firefox)** : correction de phase toutes les 40 ms autour de la pente des grilles (±3 %),
  écart filtré par une médiane ; la vitesse reste d'un seul côté de 1 (la latence y saute). Après la
  transition : retour progressif de B à son tempo d'origine (8 mesures).
- **WebKit (Safari, tout navigateur iOS)** : chaque changement de `playbackRate` pendant la lecture coupe le son
  0,1 à 0,4 s ; la vitesse de B n'est donc **jamais** modifiée tant qu'il est audible (pas de correction
  continue, pas de retour au tempo : B finit le morceau à la vitesse du mix). Le mix suivant en tient compte
  (vitesse de A ≠ 1 : temps réels et automations divisés par ρ ; étirement cumulé > 12 % → fondu simple).
  Sans correction possible, l'écart de départ (latence de `play()`, 0,1 à 0,4 s mesurés) reste : s'il dépasse
  40 ms une fois B lancé, le mix se **replie en echo out** sur la prochaine mesure de A (B seul, effets neutres).
- Skip, seek, pause ou édition de la file pendant un mix : la transition est terminée proprement
  (le sortant s'arrête, effets remis au neutre).
- Mode debug (Maj+D, appui long sur « En lecture ») : formes d'onde, grilles, zone de transition, écart de phase.

## 4. Mesure (`bench/`, `make bench`)

`download.py` (jeu de test via l'API), `render.mjs` (vrai moteur dans Chromium ou WebKit `--browser webkit`,
capture sortie + decks isolés ; `--pairs bench/pairs.json` rejoue exactement les mêmes paires pour comparer
deux versions), `metrics.py` (beats re-détectés, loudness court terme, true peak, silences), `report.py`
(`test-renders/REPORT.md`, `--before ancien/metrics.json` pour le tableau avant / après, fichiers d'écoute
pour `/debug/transitions`). Pour mesurer une version figée pendant qu'on modifie le code : front construit
(`vite build --mode bench`, servi par `vite preview`) et API sans `--reload` (une modification rechargeait
la page ou l'API en plein rendu).
