# Spike S1 · audio Web Audio écran verrouillé (PWA iOS)

**Question** : dans une PWA installée sur iPhone, un graphe `HTMLMediaElement → MediaElementAudioSourceNode → Gain → destination` à deux decks continue-t-il de jouer et d'enchaîner des crossfades **écran verrouillé** ? Quel déclencheur de transition reste fiable en arrière-plan ?

C'est le risque n°1 du projet : le moteur automix (phase 3-4) est construit sur la réponse.

## Page de test
`spikes/ios-audio/` : page statique sans build, deux pistes AAC synthétiques de 100 s (120 BPM), crossfade equal-power de 8 s qui démarre 12 s avant la fin, en boucle A → B → A…

Trois déclencheurs sont armés pour chaque transition ; le premier arrivé lance le crossfade, et tous mesurent leur retard par rapport à l'instant prévu :
- `audioclock` : `ConstantSourceNode` muet arrêté à l'instant prévu (`onended`), donc l'horloge du thread audio.
- `timeout` : `setTimeout` classique (throttlé en arrière-plan sur la plupart des navigateurs).
- `timeupdate` : événement de l'élément média (~4 Hz, piloté par le lecteur).

Le journal (état de l'`AudioContext`, visibilité, `pause`/`stalled` des éléments, actions Media Session) est conservé dans `localStorage` et copiable.

### Validation automatisée (desktop, 2026-12-04)
Chromium et WebKit headless, sans erreur JS, transitions automatiques déclenchées :

| Moteur | audioclock (médiane) | timeout (médiane) | timeupdate (médiane) | audioSession |
|---|---|---|---|---|
| Chromium | 11 ms | 1 ms | 246 ms | non supporté |
| WebKit | 1 ms | 4 ms | 130 ms | `playback` OK |

Ces chiffres ne disent **rien** du comportement écran verrouillé : seul le test sur iPhone répond.

## Protocole sur l'iPhone
1. Ouvrir l'URL du tunnel dans **Safari** → Partager → **Sur l'écran d'accueil**.
2. Lancer l'app depuis l'icône (mode standalone), toucher **Démarrer le test**.
3. Vérifier le son, puis **verrouiller l'écran** et laisser tourner **au moins 5 min** (≥ 3 transitions).
4. Pendant ce temps, sur l'écran verrouillé : la pochette et le titre apparaissent-ils ? Pause/lecture fonctionne-t-il ? Le titre change-t-il à chaque transition ?
5. Bonus : mettre le **bouton silencieux** sur silencieux (avec `audioSession: playback`, le son doit continuer).
6. Déverrouiller, rouvrir l'app → **Copier le journal** et le coller dans la conversation.
7. Refaire une fois avec la case « Router via Web Audio » **décochée** (plan B : éléments audio seuls, coupure franche).

## Ce qu'on décidera selon le résultat
| Observation | Décision |
|---|---|
| Le son continue, `audioclock` à l'heure écran verrouillé | Moteur (a) confirmé, déclenchement des transitions sur l'horloge audio. |
| Le son continue mais les déclencheurs JS arrivent en retard | Pré-programmer toute la rampe et le `play()` du deck B en avance, ou démarrer B muet en avance (à mesurer). |
| `AudioContext` passe en `interrupted`/`suspended` au verrouillage | Plan B : éléments seuls en arrière-plan (gapless simple), automix complet uniquement au premier plan. Limite documentée honnêtement. |
| Login Cloudflare Access en boucle dans la PWA | WARP ou Tailscale côté téléphone (à tester sur le vrai domaine, pas avec le tunnel temporaire). |

## Résultat sur iPhone (2026-12-04)
Test de l'utilisateur sur son iPhone, PWA installée, écran verrouillé **~5 min** : **la lecture et les crossfades Web Audio fonctionnent** (« ça fonctionne bien »).

Limites de ce résultat, honnêtement :
- Le journal n'a pas été transmis : **les retards par déclencheur écran verrouillé ne sont pas mesurés**, ni le nombre d'interruptions de l'`AudioContext`. Le constat est qualitatif (audible).
- Le plan B (éléments seuls) et le bouton silencieux n'ont pas été testés.
- Le login Cloudflare Access en standalone reste à tester sur le vrai domaine.

**Décision** : moteur (a) validé pour la suite (`HTMLMediaElement` → Web Audio, 2 decks). Les transitions sont déclenchées sur l'**horloge audio** (`ConstantSourceNode.onended`, 1 ms de retard en WebKit desktop), avec `setTimeout` en filet de sécurité. Le mode debug mix (phase 4) affichera ces retards en conditions réelles, ce qui comblera la mesure manquante.
