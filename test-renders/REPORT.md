# Banc d'essai automix · rapport

Généré le 2026-12-05 13:15 UTC. **9 / 27 transitions dans toutes les cibles.**

Chaque transition a été **jouée par le vrai moteur** (Chromium piloté par Playwright, Web Audio, éléments `<audio>`), 20 s avant à 20 s après, sur une playlist mélangée (graine fixe) de la bibliothèque téléchargée **via l'app**. La sortie finale (après limiteur) et les deux decks isolés sont enregistrés en temps réel, puis mesurés (`bench/metrics.py`).

## Avant / après (mêmes paires)

| Mesure | Avant | Après |
|---|---:|---:|
| Transitions dans toutes les cibles | 5 / 27 | 9 / 27 |
| Beatmatchées dans la cible d'alignement | 1 / 14 | 4 / 14 |
| Alignement : médiane des médianes | 28.8 ms | 13.2 ms |
| Alignement : médiane des max | 69.2 ms | 55.0 ms |
| Niveau dans ±1,5 dB | 10 / 27 | 13 / 27 |
| Pire creux / bosse | 6.0 dB | 4.1 dB |
| True peak < -1 dBTP | 26 / 27 | 24 / 27 |
| Aucun silence > 50 ms | 27 / 27 | 27 / 27 |

| # | Type avant → après | Beats méd / max avant → après | Creux / bosse avant → après | Verdict avant → après |
|---|---|---|---|---|
| 01 | equal_power → equal_power | — → — | 0.0/0.8 → 0.0/0.8 | ✅ → ✅ |
| 02 | echo_out → echo_out | — → — | 2.8/0.5 → 2.9/0.5 | ⚠️ → ⚠️ |
| 03 | echo_out → echo_out | — → — | 2.1/0.0 → 2.5/0.0 | ⚠️ → ⚠️ |
| 04 | bass_swap → bass_swap | 35/90 → 12/56 | 1.4/1.3 → 1.4/0.5 | ⚠️ → ⚠️ |
| 05 | bass_swap → bass_swap | 23/57 → 25/54 | 2.0/1.4 → 1.7/1.3 | ⚠️ → ⚠️ |
| 06 | echo_out → echo_out | — → — | 6.0/0.0 → 2.9/0.2 | ⚠️ → ⚠️ |
| 07 | echo_out → echo_out | — → — | 2.2/0.0 → 1.0/0.0 | ⚠️ → ✅ |
| 08 | echo_out → echo_out | — → — | 0.8/0.2 → 1.2/0.4 | ✅ → ✅ |
| 09 | echo_out → echo_out | — → — | 2.4/0.8 → 2.4/0.1 | ⚠️ → ⚠️ |
| 10 | echo_out → echo_out | — → — | 2.5/0.0 → 0.0/0.6 | ⚠️ → ✅ |
| 11 | echo_out → echo_out | — → — | 1.2/0.0 → 1.3/0.2 | ✅ → ✅ |
| 12 | echo_out → echo_out | — → — | 1.2/0.0 → 0.7/0.0 | ✅ → ✅ |
| 13 | echo_out → echo_out | — → — | 1.5/0.7 → 0.6/0.5 | ⚠️ → ✅ |
| 14 | equal_power → equal_power | — → — | 2.0/0.0 → 2.0/0.0 | ⚠️ → ⚠️ |
| 15 | equal_power → equal_power | — → — | 0.0/3.9 → 0.0/3.9 | ⚠️ → ⚠️ |
| 16 | filter_fade → filter_fade | 22/46 → 13/277 | 2.7/0.1 → 2.1/0.1 | ⚠️ → ⚠️ |
| 17 | filter_fade → filter_fade | 27/45 → 13/30 | 0.2/0.5 → 0.2/1.3 | ⚠️ → ⚠️ |
| 18 | filter_fade → filter_fade | 116/222 → 72/226 | 4.8/0.3 → 4.1/0.3 | ⚠️ → ⚠️ |
| 19 | filter_fade → filter_fade | 102/231 → 39/240 | 3.3/0.0 → 2.6/0.0 | ⚠️ → ⚠️ |
| 20 | bass_swap → bass_swap | 33/92 → 11/55 | 1.3/1.3 → 1.3/0.5 | ⚠️ → ⚠️ |
| 21 | filter_fade → filter_fade | 20/44 → 11/27 | 0.2/0.0 → 0.2/0.2 | ⚠️ → ✅ |
| 22 | bass_swap → bass_swap | 29/69 → 19/57 | 1.7/1.2 → 1.8/1.2 | ⚠️ → ⚠️ |
| 23 | filter_fade → filter_fade | 10/36 → 35/44 | 1.6/1.1 → 1.6/1.6 | ⚠️ → ⚠️ |
| 24 | filter_fade → filter_fade | 8/43 → 10/24 | 2.6/0.2 → 1.6/0.7 | ⚠️ → ⚠️ |
| 25 | filter_fade → filter_fade | 87/118 → 7/20 | 1.7/0.3 → 1.9/0.6 | ⚠️ → ⚠️ |
| 26 | bass_swap → bass_swap | 41/222 → 54/225 | 1.1/0.3 → 1.2/0.3 | ⚠️ → ⚠️ |
| 27 | filter_fade → filter_fade | 7/21 → 7/26 | 0.1/0.0 → 0.5/0.0 | ✅ → ✅ |

## Cibles

| Mesure | Cible | Comment |
|---|---|---|
| Alignement des beats (beatmatch) | médiane < 15 ms, max < 30 ms | beats **re-détectés** (beat_this) sur A et B isolés, écart de chaque beat de B au beat de A le plus proche pendant le chevauchement |
| Loudness | aucun creux ni bosse > 1,5 dB | LUFS court terme (3 s) ; hors de la plage [A seul juste avant, B seul juste après] |
| True peak | < -1 dBTP | sortie finale, suréchantillonnage ×4 |
| Silence | aucun > 50 ms | sortie finale, trames de 10 ms sous -60 dBFS |

## Transitions

| # | A → B | BPM | Camelot | Type | Beats re-détectés méd / max | Phase moteur méd / max | Creux / bosse | True peak | Silence max | Verdict |
|---|---|---|---|---|---|---|---|---|---|---|
| 01 | Bohemian Rhapsody → Levitating | 144 → 103 | 6B → 10A | equal_power | — (pas de beatmatch) | — / — ms | 0.0 / 0.8 dB | -6.8 dBTP | 0 ms | ✅ OK |
| 02 | Levitating → Someone Like You | 103 → 135 | 10A → 11B | echo_out | — (pas de beatmatch) | — / — ms | 2.9 / 0.5 dB | -6.3 dBTP | 0 ms | ⚠️ À REVOIR : creux de 2.9 dB |
| 03 | Someone Like You → Blinding Lights | 135 → 171 | 11B → 4A | echo_out | — (pas de beatmatch) | — / — ms | 2.5 / 0.0 dB | -8.4 dBTP | 0 ms | ⚠️ À REVOIR : creux de 2.5 dB |
| 04 | Blinding Lights → California Love (avec Roger Troutman et Dr. Dre) | 171 → 92 | 4A → 6A | bass_swap ×0.933 | 11.5 / 56.3 ms | 1.0 / 20.2 ms | 1.4 / 0.5 dB | -2.8 dBTP | 0 ms | ⚠️ À REVOIR : alignement max 56.3 ms ≥ 30 |
| 05 | California Love (avec Roger Troutman et Dr. Dre) → Still D.R.E. (avec Snoop Dogg) | 92 → 93 | 6A → 7B | bass_swap ×0.976 | 25.3 / 53.7 ms | 1.3 / 12.7 ms | 1.7 / 1.3 dB | -2.9 dBTP | 0 ms | ⚠️ À REVOIR : alignement médian 25.3 ms ≥ 15; alignement max 53.7 ms ≥ 30; creux de 1.7 dB |
| 06 | Still D.R.E. (avec Snoop Dogg) → Montoya | 93 → 130 | 7B → 6A | echo_out | — (pas de beatmatch) | — / — ms | 2.9 / 0.2 dB | -3.2 dBTP | 0 ms | ⚠️ À REVOIR : creux de 2.9 dB |
| 07 | Montoya → Bangarang (avec Sirah) | 130 → 110 | 6A → 6A | echo_out | — (pas de beatmatch) | — / — ms | 1.0 / 0.0 dB | -6.8 dBTP | 0 ms | ✅ OK |
| 08 | Bangarang (avec Sirah) → Africa | 110 → 93 | 6A → 12A | echo_out | — (pas de beatmatch) | — / — ms | 1.2 / 0.4 dB | -7.4 dBTP | 0 ms | ✅ OK |
| 09 | Africa → Do I Wanna Know? | 93 → 85 | 12A → 6A | echo_out | — (pas de beatmatch) | — / — ms | 2.4 / 0.1 dB | -6.1 dBTP | 0 ms | ⚠️ À REVOIR : creux de 2.4 dB |
| 10 | Do I Wanna Know? → Jet Ski | 85 → 122 | 6A → 7A | echo_out | — (pas de beatmatch) | — / — ms | 0.0 / 0.6 dB | -1.5 dBTP | 0 ms | ✅ OK |
| 11 | Jet Ski → Back In Black | 122 → 94 | 7A → 11B | echo_out | — (pas de beatmatch) | — / — ms | 1.3 / 0.2 dB | -1.9 dBTP | 0 ms | ✅ OK |
| 12 | Back In Black → Music Sounds Better With You | 94 → 124 | 11B → 4A | echo_out | — (pas de beatmatch) | — / — ms | 0.7 / 0.0 dB | -8.6 dBTP | 0 ms | ✅ OK |
| 13 | Music Sounds Better With You → Another One Bites The Dust | 124 → 110 | 4A → 4A | echo_out | — (pas de beatmatch) | — / — ms | 0.6 / 0.5 dB | -2.6 dBTP | 0 ms | ✅ OK |
| 14 | Another One Bites The Dust → Macaroni (avec Ninho) | 110 → 120 | 4A → 8A | equal_power | — (pas de beatmatch) | — / — ms | 2.0 / 0.0 dB | -3.0 dBTP | 0 ms | ⚠️ À REVOIR : creux de 2.0 dB |
| 15 | Macaroni (avec Ninho) → Time | 120 → 127 | 8A → 11B | equal_power | — (pas de beatmatch) | — / — ms | 0.0 / 3.9 dB | -1.1 dBTP | 0 ms | ⚠️ À REVOIR : bosse de 3.9 dB |
| 16 | Levitating → Bangarang (avec Sirah) | 103 → 110 | 10A → 6A | filter_fade ×0.937 | 13.2 / 277.4 ms | 1.0 / 10.5 ms | 2.1 / 0.1 dB | -3.5 dBTP | 0 ms | ⚠️ À REVOIR : alignement max 277.4 ms ≥ 30; creux de 2.1 dB |
| 17 | Levitating → Another One Bites The Dust | 103 → 110 | 10A → 4A | filter_fade ×0.935 | 12.6 / 30.4 ms | 0.9 / 13.7 ms | 0.2 / 1.3 dB | -0.7 dBTP | 10 ms | ⚠️ À REVOIR : alignement max 30.4 ms ≥ 30; true peak -0.7 dBTP |
| 18 | Someone Like You → Montoya | 135 → 130 | 11B → 6A | filter_fade ×1.026 | 71.7 / 226.0 ms | 1.7 / 21.1 ms | 4.1 / 0.3 dB | -4.6 dBTP | 0 ms | ⚠️ À REVOIR : alignement médian 71.7 ms ≥ 15; alignement max 226.0 ms ≥ 30; creux de 4.1 dB |
| 19 | Someone Like You → Celibataire Polygame | 135 → 130 | 11B → 4B | filter_fade ×1.011 | 39.1 / 239.7 ms | 6.7 / 29.7 ms | 2.6 / 0.0 dB | -4.6 dBTP | 30 ms | ⚠️ À REVOIR : alignement médian 39.1 ms ≥ 15; alignement max 239.7 ms ≥ 30; creux de 2.6 dB |
| 20 | Blinding Lights → California Love (avec Roger Troutman et Dr. Dre) | 171 → 92 | 4A → 6A | bass_swap ×0.933 | 10.9 / 55.0 ms | 1.3 / 16.5 ms | 1.3 / 0.5 dB | -2.0 dBTP | 0 ms | ⚠️ À REVOIR : alignement max 55.0 ms ≥ 30 |
| 21 | Blinding Lights → Africa | 171 → 93 | 4A → 12A | filter_fade ×0.922 | 10.8 / 26.6 ms | 1.2 / 8.8 ms | 0.2 / 0.2 dB | -2.8 dBTP | 10 ms | ✅ OK |
| 22 | California Love (avec Roger Troutman et Dr. Dre) → Still D.R.E. (avec Snoop Dogg) | 92 → 93 | 6A → 7B | bass_swap ×0.976 | 19.1 / 56.6 ms | 0.8 / 16.5 ms | 1.8 / 1.2 dB | -2.5 dBTP | 0 ms | ⚠️ À REVOIR : alignement médian 19.1 ms ≥ 15; alignement max 56.6 ms ≥ 30; creux de 1.8 dB |
| 23 | California Love (avec Roger Troutman et Dr. Dre) → Africa | 92 → 93 | 6A → 12A | filter_fade ×0.986 | 34.7 / 44.1 ms | 21.4 / 31.9 ms | 1.6 / 1.6 dB | -2.9 dBTP | 0 ms | ⚠️ À REVOIR : alignement médian 34.7 ms ≥ 15; alignement max 44.1 ms ≥ 30; creux de 1.6 dB; bosse de 1.6 dB |
| 24 | Still D.R.E. (avec Snoop Dogg) → Africa | 93 → 93 | 7B → 12A | filter_fade ×1.008 | 9.8 / 23.8 ms | 1.1 / 33.4 ms | 1.6 / 0.7 dB | -0.5 dBTP | 0 ms | ⚠️ À REVOIR : creux de 1.6 dB; true peak -0.5 dBTP |
| 25 | Still D.R.E. (avec Snoop Dogg) → Back In Black | 93 → 94 | 7B → 11B | filter_fade ×1.031 | 7.4 / 19.8 ms | 1.1 / 37.7 ms | 1.9 / 0.6 dB | -0.6 dBTP | 0 ms | ⚠️ À REVOIR : creux de 1.9 dB; true peak -0.6 dBTP |
| 26 | Montoya → Jet Ski | 130 → 122 | 6A → 7A | bass_swap ×1.059 | 54.3 / 224.6 ms | 1.1 / 35.7 ms | 1.2 / 0.3 dB | -2.2 dBTP | 0 ms | ⚠️ À REVOIR : alignement médian 54.3 ms ≥ 15; alignement max 224.6 ms ≥ 30 |
| 27 | Montoya → Music Sounds Better With You | 130 → 124 | 6A → 4A | filter_fade ×1.048 | 6.7 / 26.1 ms | 1.3 / 39.7 ms | 0.5 / 0.0 dB | -3.8 dBTP | 0 ms | ✅ OK |

Alignement re-détecté sur 14 transitions beatmatchées : médiane des médianes 13.2 ms. Bruit propre du détecteur (beats de A re-détectés vs analyse, hors transition) : 2.0 ms — une partie de l'écart mesuré vient du détecteur lui-même, pas du moteur.

## Analyse du jeu de test (13 / 13 BPM de référence retrouvés à ±2 %)

Les BPM de référence sont des valeurs publiques courantes, **non vérifiées** : elles servent à repérer les erreurs grossières (moitié, double), pas à juger au BPM près.

| Morceau | Catégorie | BPM détecté | Référence | Écart | Camelot | LUFS | Gain | True peak | Mixable |
|---|---|---:|---:|---|---|---:|---:|---:|---|
| 1 2 3 4 (avec RK) · Zokush | — | 65.50 | — | — | 9A | -8.8 | -5.2 dB | +1.5 dBTP | non : premier temps incertain (49%) |
| 10 12 14 bureau · Kalash Criminel | — | 64.30 | — | — | 12A | -9.4 | -4.6 dB | +2.5 dBTP | non : beats irréguliers (CV 0.21), tempo trop variable (68%), premier temps incertain (43%) |
| 2 zéro 6 · SkylineMusic | — | 98.98 | — | — | 5A | -15.1 | +1.1 dB | -3.1 dBTP | oui |
| 200K · Tiakola | — | 139.98 | — | — | 11A | -7.7 | -6.3 dB | +1.9 dBTP | oui |
| 4 · Mauvais djo | — | 108.01 | — | — | 11A | -10.2 | -4.3 dB | +3.3 dBTP | oui |
| 4h44 · ZZ | — | 126.51 | — | — | 8A | -8.8 | -5.2 dB | +2.0 dBTP | oui |
| 92 · VEN1 | — | 99.99 | — | — | 12A | -8.2 | -5.8 dB | +1.0 dBTP | oui |
| A la mode · PLL | — | 102.00 | — | — | 5A | -9.0 | -5.0 dB | +3.0 dBTP | oui |
| A ma table · DJ Vielo | — | 128.01 | — | — | 4B | -7.3 | -6.7 dB | +3.0 dBTP | oui |
| ALICE (avec DJ Tony 438) · Lyaa Clr | — | 101.00 | — | — | 8A | -8.5 | -5.5 dB | +1.6 dBTP | oui |
| AMBER · Zola | — | 141.00 | — | — | 2A | -8.6 | -5.4 dB | +1.1 dBTP | oui |
| AVTLR · TKS 2G | — | 103.99 | — | — | 5A | -10.9 | -3.1 dB | +1.2 dBTP | oui |
| Adriano · Niska | — | 155.00 | — | — | 5A | -8.5 | -5.5 dB | +1.7 dBTP | oui |
| Aerodynamic · Daft Punk | — | 123.20 | — | — | 10B | -26.0 | +9.3 dB | -10.3 dBTP | oui |
| Africa · Toto | loudness : master années 80 | 92.61 | 93 | OK (-0.4%) | 12A | -19.4 | -0.2 dB | -0.8 dBTP | oui |
| Air Max (avec Ninho) · Rim'K | — | 71.00 | — | — | 12A | -10.1 | -3.9 dB | +1.4 dBTP | oui |
| Allo Doudou · Niska | — | 159.99 | — | — | 7A | -8.0 | -6.0 dB | +0.9 dBTP | oui |
| Alpha · Damso | — | 103.93 | — | — | 9A | -9.6 | -4.4 dB | +1.8 dBTP | non : beats irréguliers (CV 0.09), tempo trop variable (9%) |
| Amnésie · Damso | — | 67.98 | — | — | 6A | -9.4 | -4.6 dB | +2.1 dBTP | non : beats irréguliers (CV 0.17), tempo trop variable (29%) |
| Another One Bites The Dust · Queen | rock batteur | 109.93 | 110 | OK (-0.1%) | 4A | -10.7 | -3.3 dB | +1.5 dBTP | oui |
| Applaudissement · Natoxie | — | 159.99 | — | — | 9B | -8.4 | -5.6 dB | +1.2 dBTP | oui |
| Around The World · Daft Punk | — | 121.29 | — | — | 9B | -12.0 | -3.9 dB | +2.9 dBTP | oui |
| Au DD · PNL | — | 119.71 | — | — | 11A | -9.5 | -4.5 dB | +1.1 dBTP | oui |
| Auto · MadeInParis | — | 124.99 | — | — | 4B | -9.2 | -4.8 dB | +1.9 dBTP | oui |
| Avec Toi · OBOY | — | 92.64 | — | — | 2A | -7.5 | -6.5 dB | +3.2 dBTP | non : beats irréguliers (CV 0.08), tempo trop variable (16%) |
| B.M.S (by my side) · Rambo goyard | — | 154.00 | — | — | 5A | -9.3 | -4.7 dB | +1.2 dBTP | oui |
| BAD GIRL · HEDEGAARD | — | 95.00 | — | — | 2A | -7.9 | -6.1 dB | +2.8 dBTP | oui |
| BAD SHATTA · DJ REDPILL | — | 99.81 | — | — | 7A | -9.7 | -4.3 dB | +1.6 dBTP | oui |
| BADDIES IN BELGICA · Issah | — | 119.99 | — | — | 8A | -7.7 | -6.3 dB | +5.1 dBTP | oui |
| BAILA LA FRANCE (Le Hit de l'Été) · MARTY BLIND DJ | — | 97.54 | — | — | 4A | -9.8 | -4.2 dB | +0.6 dBTP | oui |
| BECTE · Gazo | — | 77.00 | — | — | 1B | -11.4 | -2.6 dB | +1.5 dBTP | oui |
| BOOM · DOCTOR LY | — | 99.14 | — | — | 7A | -9.9 | -4.1 dB | +1.8 dBTP | non : premier temps incertain (49%) |
| BOUGE · Shannon | choix utilisateur | 103.01 | — | — | 5A | -9.6 | -4.4 dB | +1.1 dBTP | oui |
| Back In Black · AC/DC | rock batteur | 94.12 | 94 | OK (+0.1%) | 11B | -8.7 | -5.3 dB | +1.8 dBTP | oui |
| Baddie · Clapback | — | 100.00 | — | — | 8A | -10.3 | -3.7 dB | +1.5 dBTP | oui |
| Baianá · Bakermat | — | 120.80 | — | — | 7A | -9.4 | -4.6 dB | +2.4 dBTP | non : tempo trop variable (14%) |
| Ballon D'or · Le Crime | — | 129.37 | — | — | 6A | -9.4 | -4.6 dB | +1.2 dBTP | non : beats irréguliers (CV 0.11), tempo trop variable (50%) |
| Bangarang (avec Sirah) · Skrillex | loudness : master moderne fort | 110.01 | 110 | OK (+0.0%) | 6A | -4.9 | -9.1 dB | +4.0 dBTP | oui |
| Bené · PNL | — | 82.00 | — | — | 5A | -9.5 | -4.5 dB | +1.2 dBTP | oui |
| Biff pas d'love · Bouss | — | 101.00 | — | — | 4B | -10.6 | -3.4 dB | +1.0 dBTP | oui |
| Big Daddy Jok · Jok'air | — | 114.00 | — | — | 10A | -9.0 | -5.0 dB | +1.7 dBTP | oui |
| Blinding Lights · The Weeknd | pop récente / demi-double | 171.12 | 171 | OK (+0.1%) | 4A | -6.8 | -7.2 dB | +2.2 dBTP | oui |
| Bodycount · Le Crime | — | 93.99 | — | — | 11A | -7.8 | -6.2 dB | +3.2 dBTP | oui |
| Bohemian Rhapsody · Queen | changement de tempo | 143.51 | — | — | 6B | -11.9 | -2.1 dB | +0.7 dBTP | non : tempo trop variable (10%) |
| Bolide allemand · SDM | — | 66.00 | — | — | 9A | -9.1 | -4.9 dB | +1.7 dBTP | oui |
| Bonbon à la menthe · Jok'air | — | 105.00 | — | — | 12A | -8.1 | -5.9 dB | +1.5 dBTP | oui |
| Booty · TKS 2G | — | 106.00 | — | — | 7A | -11.2 | -2.8 dB | +1.6 dBTP | oui |
| Boss · Meryl | — | 103.00 | — | — | 5A | -8.5 | -5.5 dB | +2.6 dBTP | oui |
| Boucan Canot · TKS 2G | — | 101.01 | — | — | 1A | -10.9 | -3.0 dB | +1.4 dBTP | oui |
| Bouwéy (avec Theomaa) · 1T1 | — | 160.46 | — | — | 10A | -9.3 | -4.7 dB | +1.5 dBTP | non : beats irréguliers (CV 0.08) |
| Bouyon Chocolat · DJ Ramses | — | 160.00 | — | — | 8A | -7.7 | -6.3 dB | +1.5 dBTP | oui |
| Briller Plus Fort · DJ VLRP | — | 99.00 | — | — | 6A | -11.0 | -3.0 dB | +0.9 dBTP | oui |
| Bubble Up ! (avec Vegedream et T-Matt) · DJ Mike One | — | 100.00 | — | — | 4A | -10.1 | -3.9 dB | +1.9 dBTP | oui |
| Bye Bye · Roustaa | — | 97.78 | — | — | 2A | -13.0 | -1.0 dB | -1.7 dBTP | oui |
| C'EST RELOU · R2 | — | 76.64 | — | — | 5A | -10.7 | -3.3 dB | +1.2 dBTP | non : beats irréguliers (CV 0.20), tempo trop variable (32%), premier temps incertain (23%) |
| C'est L'heure Du Shatta (avec Olima) · Dj vielo | — | 99.86 | — | — | 4A | -8.2 | -5.8 dB | +3.5 dBTP | oui |
| C'est Quoi Ton Délire · L2B | — | 148.58 | — | — | 3A | -7.8 | -6.2 dB | +1.6 dBTP | non : beats irréguliers (CV 0.22), tempo trop variable (45%), premier temps incertain (34%) |
| CARTIER · Gazo | — | 76.51 | — | — | 2B | -8.6 | -5.5 dB | +2.3 dBTP | non : beats irréguliers (CV 0.14), tempo trop variable (25%), premier temps incertain (33%) |
| CARTIER SANTOS · SDM | — | 94.00 | — | — | 7B | -10.1 | -3.9 dB | +1.9 dBTP | oui |
| CELINE 3X · Gazo | — | 140.32 | — | — | 12A | -9.2 | -4.8 dB | +1.7 dBTP | non : beats irréguliers (CV 0.08) |
| CHASSE À L'HOMME · Seventh | — | 100.01 | — | — | 7B | -10.1 | -3.9 dB | +1.1 dBTP | oui |
| COLOMBIANA · GTO | — | 101.00 | — | — | 12A | -11.3 | -2.7 dB | +1.1 dBTP | oui |
| COMME MOI · Shannon | — | 100.01 | — | — | 4A | -11.9 | -2.4 dB | +1.4 dBTP | oui |
| Cabeza · OBOY | — | 107.00 | — | — | 4A | -10.5 | -3.5 dB | +1.5 dBTP | oui |
| California Dreamin' · The Beach Boys | — | 118.26 | — | — | 12A | -11.6 | -2.4 dB | +0.8 dBTP | oui |
| California Love (avec Roger Troutman et Dr. Dre) · 2Pac | hip-hop 85-95 | 91.53 | 92 | OK (-0.5%) | 6A | -8.4 | -5.6 dB | +2.1 dBTP | oui |
| Call On Me | Ministry of Sound · Eric Prydz | — | 126.30 | — | — | 6B | -12.8 | -1.2 dB | -1.5 dBTP | oui |
| Calm Down · KENZY DONA | — | 100.00 | — | — | 9A | -8.0 | -6.0 dB | +2.2 dBTP | oui |
| Can't Feel My Face · The Weeknd | — | 108.00 | — | — | 8A | -9.0 | -5.0 dB | +0.4 dBTP | oui |
| Canada · T-Jy | — | 116.99 | — | — | 11B | -8.0 | -6.0 dB | +1.7 dBTP | oui |
| Capitaine (avec Shannon) · Dj Leska | — | 162.53 | — | — | 12A | -7.8 | -6.2 dB | +2.3 dBTP | non : beats irréguliers (CV 0.08), premier temps incertain (49%) |
| Casanova · Soolking | — | 132.00 | — | — | 6A | -6.7 | -7.3 dB | +3.3 dBTP | oui |
| Cataleya · RK | — | 176.00 | — | — | 9A | -9.6 | -4.4 dB | +2.0 dBTP | oui |
| Celibataire Polygame · TKS 2G | — | 130.01 | — | — | 4B | -13.3 | -3.2 dB | +2.2 dBTP | oui |
| Chambala (avec Anyme) · xwflp | — | 103.95 | — | — | 7A | -11.2 | -2.8 dB | +0.2 dBTP | oui |
| Chambre 04 · DJ Kawest | — | 99.99 | — | — | 3B | -11.2 | -2.8 dB | +1.2 dBTP | oui |
| Champagne · Anyme023 | — | 103.00 | — | — | 2A | -9.0 | -5.0 dB | +1.3 dBTP | oui |
| Charger (avec MC YOSHI, Mauvais djo et Kokosvoice) · Triangle des bermudes | — | 128.07 | — | — | 9A | -8.9 | -5.1 dB | +1.2 dBTP | oui |
| Chasse à l'homme · Niska | — | 156.00 | — | — | 5A | -7.5 | -6.5 dB | +3.0 dBTP | oui |
| Chemin d'or · Werenoi | — | 183.43 | — | — | 10A | -8.0 | -6.0 dB | +2.3 dBTP | non : premier temps incertain (30%) |
| Coco Chanel · Meryl | — | 99.99 | — | — | 10A | -10.4 | -3.6 dB | +0.9 dBTP | oui |
| Collabo · Ninho | — | 71.73 | — | — | 4A | -10.6 | -3.5 dB | +1.4 dBTP | non : beats irréguliers (CV 0.16), tempo trop variable (20%), premier temps incertain (45%) |
| Collé Serré · TomtOm  | — | 129.99 | — | — | 4A | -13.9 | -0.1 dB | -2.2 dBTP | oui |
| Comme dab (avec DJ Mike One) · Section Pull Up | — | 126.99 | — | — | 4A | -13.6 | -0.4 dB | -3.4 dBTP | oui |
| Corazón · T-Jy | — | 101.02 | — | — | 5A | -8.7 | -5.3 dB | +2.3 dBTP | oui |
| Cote à la hausse · Bouss | — | 125.00 | — | — | 7B | -9.6 | -4.4 dB | +1.2 dBTP | oui |
| Cousine · KENZY DONA | — | 104.00 | — | — | 10A | -8.1 | -5.9 dB | +2.7 dBTP | oui |
| Cuenta (avec Meryl et Shay) · Ronisia | — | 125.00 | — | — | 12B | -9.6 | -4.4 dB | +3.0 dBTP | oui |
| Cœur De Pirate · Tiakola | — | 81.11 | — | — | 11B | -8.8 | -5.2 dB | +1.0 dBTP | non : beats irréguliers (CV 0.28), tempo trop variable (68%), premier temps incertain (36%) |
| DIE · Gazo | — | 130.69 | — | — | 1A | -10.1 | -3.9 dB | +2.3 dBTP | oui |
| Da Funk · Daft Punk | — | 111.29 | — | — | 6A | -10.9 | -6.1 dB | +5.1 dBTP | oui |
| Dedans · L2B | — | 128.48 | — | — | 5A | -8.0 | -6.0 dB | +1.8 dBTP | non : beats irréguliers (CV 0.10), premier temps incertain (25%) |
| Dembow Martinica (avec Lamasa, Jozii, Noelia et Shannon) · Meryl | — | 121.99 | — | — | 9A | -9.8 | -4.2 dB | +2.0 dBTP | oui |
| Dis-moi que tu m'aimes · Ninho | — | 107.00 | — | — | 7A | -9.8 | -4.2 dB | +1.6 dBTP | oui |
| Do I Wanna Know? · Arctic Monkeys | demi-double (85 ↔ 171) | 85.00 | 85 | OK (+0.0%) | 6A | -9.7 | -4.3 dB | +0.8 dBTP | oui |
| Doigt levé · ShivMusic | — | 103.01 | — | — | 7A | -14.3 | +0.3 dB | -2.5 dBTP | oui |
| Dolce Camara · Booba | — | 118.62 | — | — | 12A | -9.2 | -4.8 dB | +1.6 dBTP | non : beats irréguliers (CV 0.16), tempo trop variable (26%), premier temps incertain (31%) |
| Don't Stop Me Now · Queen | — | 157.93 | — | — | 7B | -9.5 | -4.5 dB | +1.5 dBTP | non : beats irréguliers (CV 0.13), tempo trop variable (15%) |
| Doudou (avec Naps) · Koba LaD | — | 130.26 | — | — | 11A | -9.6 | -4.4 dB | +1.6 dBTP | oui |
| Dream On · Aerosmith | — | 79.19 | — | — | 4A | -8.5 | -5.5 dB | +1.5 dBTP | oui |
| Dybala (avec Jul) · Maes | — | 135.17 | — | — | 4B | -8.6 | -5.4 dB | +3.4 dBTP | non : beats irréguliers (CV 0.13), tempo trop variable (11%), premier temps incertain (32%) |
| Déjà trouvé · Dadju | — | 106.65 | — | — | 9A | -7.7 | -6.3 dB | +1.9 dBTP | non : beats irréguliers (CV 0.09), tempo trop variable (8%) |
| EDF Riddim Remix · Meryl | choix utilisateur | 100.00 | — | — | 10A | -9.1 | -4.9 dB | +1.7 dBTP | oui |
| ELLE A MIS LE PAREO · Le Bretagnard | — | 100.00 | — | — | 7A | -13.4 | -0.6 dB | -0.4 dBTP | oui |
| ELLE VOULAIT · RnBoi | — | 124.99 | — | — | 1A | -8.8 | -5.2 dB | +2.0 dBTP | oui |
| ESMERALDA (avec Bamby) · Says'z | — | 98.84 | — | — | 12A | -11.5 | -2.5 dB | +1.4 dBTP | non : beats irréguliers (CV 0.16), tempo trop variable (16%), premier temps incertain (48%) |
| EUPHON · Gazo | — | 140.00 | — | — | 3B | -9.7 | -4.3 dB | +1.7 dBTP | oui |
| Egérie · Nekfeu | — | 117.00 | — | — | 9A | -9.3 | -4.7 dB | +1.8 dBTP | oui |
| Ek c tou · Elji | — | 100.00 | — | — | 4A | -10.1 | -4.8 dB | +3.8 dBTP | oui |
| Elle est bonne sa mère · DJ Ramses | — | 113.00 | — | — | 10A | -8.8 | -5.2 dB | +4.0 dBTP | oui |
| Elle m'a eu · Ninho | — | 130.00 | — | — | 11B | -9.4 | -4.6 dB | +1.2 dBTP | oui |
| Emilio · Mous-K | — | 65.68 | — | — | 6A | -8.8 | -5.2 dB | +2.8 dBTP | non : beats irréguliers (CV 0.11), tempo trop variable (15%) |
| En vrai · TZS | — | 96.59 | — | — | 9A | -15.3 | +1.3 dB | -4.2 dBTP | oui |
| FADE UP (avec Hamza et SCH) · ZEG P | — | 130.62 | — | — | 9A | -9.2 | -4.8 dB | +1.7 dBTP | non : beats irréguliers (CV 0.08), tempo trop variable (9%) |
| FLASHBACK (avec Gazo) · Favé | — | 141.97 | — | — | 11A | -8.0 | -6.0 dB | +2.1 dBTP | oui |
| FLEURS (avec Tiakola) · Gazo | — | 127.00 | — | — | 6B | -9.7 | -4.3 dB | +1.3 dBTP | oui |
| Feel Good Inc. · Gorillaz | — | 138.49 | — | — | 3A | -18.4 | -0.3 dB | -0.7 dBTP | oui |
| Feu de bois · Damso | — | 69.44 | — | — | 8A | -8.1 | -5.9 dB | +2.0 dBTP | oui |
| Fille à Papa · Vacra | — | 64.97 | — | — | 5A | -8.3 | -5.7 dB | +2.5 dBTP | non : beats irréguliers (CV 0.16), tempo trop variable (31%) |
| Follasse · KENZY DONA | — | 100.01 | — | — | 12A | -10.3 | -3.7 dB | +1.1 dBTP | oui |
| G Lésou (avec DJ SAURIER) · Junior | — | 72.49 | — | — | 5B | -10.2 | -4.2 dB | +3.2 dBTP | non : premier temps incertain (46%) |
| GOD BLESS (Ah la vie qu'on mène) · Krys | — | 129.63 | — | — | 2A | -9.7 | -4.3 dB | +1.3 dBTP | non : beats irréguliers (CV 0.21), tempo trop variable (28%), premier temps incertain (20%) |
| GRA GRA BOOM (avec Skread) · Gazo | — | 73.60 | — | — | 7A | -9.5 | -5.3 dB | +4.3 dBTP | non : beats irréguliers (CV 0.14), tempo trop variable (13%), premier temps incertain (27%) |
| Gasolina (avec Rsko) · Tiakola | — | 75.63 | — | — | 11A | -10.6 | -3.4 dB | +2.1 dBTP | non : beats irréguliers (CV 0.29), tempo trop variable (79%), premier temps incertain (25%) |
| Get Lucky ft. Pharrell Williams, Nile Rodgers · Daft Punk | — | 116.04 | — | — | 10A | -10.6 | -3.4 dB | +1.0 dBTP | oui |
| Good Feeling · Flo Rida | — | 128.00 | — | — | 12B | -9.7 | -4.3 dB | +1.3 dBTP | oui |
| Goutte d'eau · Ninho | — | 138.00 | — | — | 4A | -9.2 | -4.8 dB | +1.6 dBTP | oui |
| Génération impolie · Franglish | — | 100.88 | — | — | 7A | -9.2 | -4.8 dB | +2.3 dBTP | non : beats irréguliers (CV 0.15), tempo trop variable (33%), premier temps incertain (30%) |
| HAINE&SEX · Gazo | — | 78.59 | — | — | 9A | -10.3 | -3.7 dB | +0.9 dBTP | non : beats irréguliers (CV 0.17), tempo trop variable (28%), premier temps incertain (25%) |
| Habiba · Theodora | — | 119.99 | — | — | 12A | -8.8 | -5.2 dB | +1.1 dBTP | oui |
| Habitué · Dosseh | — | 130.36 | — | — | 8A | -11.9 | -2.6 dB | +1.6 dBTP | non : beats irréguliers (CV 0.08) |
| Hakayet · VEN1 | — | 139.00 | — | — | 2A | -9.0 | -5.0 dB | +1.0 dBTP | oui |
| Harder, Better, Faster, Stronger · Daft Punk | — | 123.48 | — | — | 11A | -27.6 | +10.8 dB | -11.8 dBTP | oui |
| Hayiti Bang (Shatta) · TMX Official | — | 100.00 | — | — | 6B | -9.2 | -4.8 dB | +1.6 dBTP | oui |
| Highway to Hell · AC/DC | — | 115.72 | — | — | 11B | -7.9 | -6.1 dB | +1.7 dBTP | non : beats irréguliers (CV 0.09) |
| Hold the Line (Single Version) · Toto | — | 95.78 | — | — | 11A | -12.2 | -1.8 dB | +0.5 dBTP | oui |
| Hotel California · Eagles | — | 76.88 | — | — | 10A | -12.5 | -3.1 dB | +2.1 dBTP | non : beats irréguliers (CV 0.15), tempo trop variable (30%), premier temps incertain (45%) |
| House of the Rising Sun · The Animals | — | 235.78 | — | — | 8A | -12.8 | -1.2 dB | -1.2 dBTP | non : tempo hors plage (235.8 BPM), premier temps incertain (50%) |
| I Feel It Coming ft. Daft Punk · The Weeknd | — | 93.00 | — | — | 5A | -7.6 | -6.4 dB | +2.9 dBTP | oui |
| I Want To Break Free · Queen | — | 108.95 | — | — | 12B | -10.8 | -3.2 dB | +1.5 dBTP | oui |
| I'm Sorry · La Mano 1.9 | — | 140.00 | — | — | 2A | -9.2 | -4.8 dB | +2.3 dBTP | oui |
| Il est marié · DJ Sad | — | 133.72 | — | — | 7A | -8.6 | -5.4 dB | +0.7 dBTP | non : beats irréguliers (CV 0.15), tempo trop variable (27%) |
| Ils se demandent · Denden | — | 106.57 | — | — | 5A | -8.7 | -5.3 dB | +2.3 dBTP | oui |
| Impardonnable · Damso | — | 187.50 | — | — | 4A | -9.2 | -4.8 dB | +1.9 dBTP | oui |
| In Di Corner (avec Miimii KDS) · 1T1 | — | 120.00 | — | — | 5A | -11.2 | -2.8 dB | +0.4 dBTP | oui |
| Instructions · Meryl | — | 145.03 | — | — | 2A | -10.5 | -3.5 dB | +0.9 dBTP | non : beats irréguliers (CV 0.09) |
| Intro · Josman | — | 72.51 | — | — | 1A | -9.8 | -4.2 dB | +1.6 dBTP | oui |
| J'fais mes affaires · Djadja & Dinaz | — | 63.74 | — | — | 6A | -10.7 | -3.3 dB | +0.7 dBTP | non : beats irréguliers (CV 0.11), tempo trop variable (9%) |
| JAMAICAN MOVE · SCMUSIC | — | 105.29 | — | — | 10A | -13.9 | -0.1 dB | -3.3 dBTP | oui |
| Jalouse · Werenoi | — | 111.33 | — | — | 12A | -8.5 | -5.5 dB | +3.9 dBTP | oui |
| Je M'en Fous · Le Bretagnard | — | 107.00 | — | — | 3A | -11.9 | -2.1 dB | -0.8 dBTP | oui |
| Je l'ai vu (Bouyon Kings Mixtape) · HollyG | — | 158.00 | — | — | 4A | -9.4 | -4.6 dB | +0.9 dBTP | oui |
| Je la connais · SCH | — | 66.96 | — | — | 7A | -9.9 | -4.0 dB | +2.3 dBTP | non : beats irréguliers (CV 0.14), tempo trop variable (33%) |
| Jefe · Ninho | — | 120.43 | — | — | 6A | -11.1 | -2.9 dB | +1.1 dBTP | oui |
| Jet Lag · Tiakola | — | 104.97 | — | — | 9A | -8.1 | -5.9 dB | +0.8 dBTP | oui |
| Jet Ski · DJ Tutuss | — | 122.01 | — | — | 7A | -10.0 | -4.0 dB | +1.8 dBTP | oui |
| Jolie (avec Ninho) · GAULOIS | — | 134.09 | — | — | 12A | -9.2 | -4.8 dB | +1.6 dBTP | oui |
| J’comprends pas · PNL | — | 104.56 | — | — | 3A | -8.8 | -5.2 dB | +0.9 dBTP | non : beats irréguliers (CV 0.09), tempo trop variable (11%) |
| J’crois qu’ils ont pas compris · Leto | — | 63.20 | — | — | 5A | -8.4 | -5.5 dB | +1.7 dBTP | non : beats irréguliers (CV 0.19), tempo trop variable (12%), premier temps incertain (33%) |
| KALMAN · VJ LOU | — | 103.00 | — | — | 9A | -6.9 | -7.1 dB | +2.0 dBTP | oui |
| KONGOLESE SOUS BBL · Theodora | — | 157.27 | — | — | 12A | -7.6 | -6.4 dB | +1.7 dBTP | non : beats irréguliers (CV 0.09), premier temps incertain (48%) |
| KYKY2BONDY · Hamza | — | 70.05 | — | — | 5A | -10.8 | -3.2 dB | +1.2 dBTP | oui |
| Kiai · KENZY DONA | — | 103.00 | — | — | 2B | -8.9 | -5.1 dB | +2.6 dBTP | oui |
| LA BELLE ET LA BÊTE · Gazo | — | 77.00 | — | — | 6A | -12.6 | -1.4 dB | -0.2 dBTP | oui |
| LA MELO EST DANS LA BOUNCE · Genezio | — | 155.37 | — | — | 4A | -9.5 | -4.5 dB | +3.0 dBTP | non : beats irréguliers (CV 0.21), tempo trop variable (24%), premier temps incertain (29%) |
| LA VAR · Supremnova | — | 136.00 | — | — | 9A | -7.0 | -7.0 dB | +4.1 dBTP | oui |
| LAISSE MOI · KeBlack | — | 120.00 | — | — | 3A | -8.0 | -6.0 dB | +1.4 dBTP | oui |
| LES DIAMANTS DE BOKASSA · Ninho | — | 115.21 | — | — | 8A | -9.2 | -4.8 dB | +1.6 dBTP | non : tempo trop variable (8%) |
| LETTRE À UN OPPS · Gazo | — | 73.17 | — | — | 3A | -10.2 | -3.9 dB | +1.2 dBTP | non : beats irréguliers (CV 0.13), tempo trop variable (24%) |
| LOPSA STORY · 1PLIKÉ140 | — | 100.00 | — | — | 10A | -9.1 | -5.0 dB | +1.7 dBTP | oui |
| LOVE YOU · Nono La Grinta | — | 67.39 | — | — | 8A | -10.1 | -3.9 dB | +1.6 dBTP | non : beats irréguliers (CV 0.17), tempo trop variable (36%) |
| La Belette · Kamelon Officiel | — | 104.01 | — | — | 2A | -12.7 | -1.3 dB | +0.1 dBTP | non : beats irréguliers (CV 0.08) |
| La Mama M'a Piégé (avec Dropé) · Dj Anilson | — | 102.01 | — | — | 1A | -8.0 | -6.0 dB | +3.0 dBTP | oui |
| La Manigance (avec N'ken, Aknose, Le Jèm'ss et DJ Glad) · Junior | — | 105.00 | — | — | 9A | -9.2 | -4.8 dB | +2.3 dBTP | oui |
| La Police · TKS 2G | — | 104.00 | — | — | 11A | -13.9 | -2.0 dB | +1.0 dBTP | oui |
| La clé · Tiakola | — | 102.00 | — | — | 10A | -9.0 | -5.0 dB | +1.4 dBTP | oui |
| La piraterie (avec BIGDA et Loeil) · K-Rosif | — | 103.00 | — | — | 10A | -10.4 | -3.6 dB | +0.4 dBTP | oui |
| La vie que je mérite · T-Jy | choix utilisateur | 118.00 | — | — | 10A | -9.3 | -4.7 dB | +1.9 dBTP | oui |
| Laboratoire · Werenoi | — | 65.09 | — | — | 4A | -9.8 | -4.2 dB | +0.9 dBTP | non : beats irréguliers (CV 0.17), tempo trop variable (20%), premier temps incertain (48%) |
| Lady (Hear Me Tonight) · Modjo | — | 126.02 | — | — | 3A | -8.9 | -5.1 dB | +1.3 dBTP | oui |
| Laptop · Kalash | — | 102.54 | — | — | 5A | -10.5 | -3.5 dB | +2.0 dBTP | oui |
| Le cœur des filles · A2H | — | 70.00 | — | — | 4A | -8.5 | -5.5 dB | +1.3 dBTP | oui |
| Let It Be · The Beatles | — | 76.89 | — | — | 8B | -11.7 | -2.3 dB | +0.6 dBTP | non : beats irréguliers (CV 0.16), tempo trop variable (46%), premier temps incertain (31%) |
| Lettre à une femme · Ninho | — | 149.45 | — | — | 12A | -11.6 | -2.4 dB | +0.1 dBTP | oui |
| Levels · Avicii | house 120-128 | 126.22 | 126 | OK (+0.2%) | 12B | -9.3 | -4.7 dB | +2.4 dBTP | oui |
| Levitating · Dua Lipa | pop récente | 103.00 | 103 | OK (+0.0%) | 10A | -6.0 | -8.0 dB | +3.1 dBTP | oui |
| Lola · RK | — | 73.00 | — | — | 12B | -8.5 | -5.5 dB | +1.9 dBTP | oui |
| Los Angeles · Siaka | — | 68.50 | — | — | 2A | -11.1 | -2.9 dB | +0.4 dBTP | oui |
| Love of My Life · Queen | — | 77.68 | — | — | 7B | -12.6 | -1.4 dB | -0.5 dBTP | non : beats irréguliers (CV 0.09), tempo trop variable (13%), premier temps incertain (35%) |
| M.I.L.S 2.0 · Ninho | — | 78.00 | — | — | 5A | -9.7 | -4.3 dB | +2.5 dBTP | oui |
| M3lo · Tiakola | — | 73.53 | — | — | 4A | -11.1 | -3.0 dB | +0.8 dBTP | non : beats irréguliers (CV 0.23), tempo trop variable (26%), premier temps incertain (17%) |
| MAKA SHIT · Lawskie | — | 108.00 | — | — | 10A | -11.2 | -2.8 dB | +1.2 dBTP | oui |
| MAMI WATA · Gazo | — | 88.00 | — | — | 4A | -8.6 | -5.4 dB | +2.6 dBTP | oui |
| MATHÉMATIQUE · Leto | — | 130.01 | — | — | 7B | -8.8 | -5.2 dB | +1.7 dBTP | oui |
| MON BÉBÉ · RnBoi | — | 57.97 | — | — | 11A | -9.3 | -4.7 dB | +1.1 dBTP | non : tempo hors plage (58.0 BPM), beats irréguliers (CV 0.11), premier temps incertain (49%) |
| Macaroni (avec Ninho) · Leto | — | 119.99 | — | — | 8A | -12.3 | -1.7 dB | +0.4 dBTP | non : beats irréguliers (CV 0.17), tempo trop variable (27%), premier temps incertain (29%) |
| Magalie · MTPL | — | 100.01 | — | — | 10A | -12.2 | -2.1 dB | +1.1 dBTP | oui |
| Maladie · Mauvais djo | — | 131.48 | — | — | 3B | -13.0 | -1.7 dB | +0.7 dBTP | non : beats irréguliers (CV 0.10) |
| Maman ne le sait pas (avec Niska) · Ninho | — | 72.50 | — | — | 6A | -7.9 | -6.1 dB | +2.1 dBTP | oui |
| Mapessa (avec Tiakola) · Leto | — | 75.00 | — | — | 4A | -10.2 | -3.8 dB | +1.4 dBTP | oui |
| Melrose Place (avec Guy2Bezbar) · KeBlack | — | 119.35 | — | — | 11A | -8.2 | -5.8 dB | +1.5 dBTP | non : beats irréguliers (CV 0.16), tempo trop variable (13%), premier temps incertain (40%) |
| Meuda · Tiakola | — | 74.38 | — | — | 11B | -9.8 | -4.2 dB | +0.8 dBTP | non : beats irréguliers (CV 0.15), tempo trop variable (12%), premier temps incertain (27%) |
| Milano · Timal | — | 126.06 | — | — | 2B | -12.2 | -1.8 dB | +0.7 dBTP | oui |
| Minimum ça · Dr. Yaro | — | 115.00 | — | — | 4B | -5.8 | -8.2 dB | +2.4 dBTP | oui |
| Miss Kitoko · Theodora | — | 154.00 | — | — | 4A | -9.1 | -4.9 dB | +1.8 dBTP | oui |
| Mode Avion (Kaliron Records) · Dj Kaliron | — | 99.99 | — | — | 2A | -14.0 | -0.0 dB | -3.0 dBTP | oui |
| Mode avion · DJ Kawest | — | 102.99 | — | — | 4B | -13.7 | -1.4 dB | +0.3 dBTP | oui |
| Mode de vie · Tiakola | — | 127.39 | — | — | 3B | -9.1 | -4.9 dB | +3.1 dBTP | non : beats irréguliers (CV 0.22), tempo trop variable (24%), premier temps incertain (20%) |
| Mona Lisa (avec JSX) · Booba | — | 134.00 | — | — | 9A | -10.1 | -3.9 dB | +0.9 dBTP | oui |
| Monaco · Guy2Bezbar | — | 123.00 | — | — | 10A | -8.3 | -5.7 dB | +2.2 dBTP | oui |
| Montoya · DJ Ramses | choix utilisateur | 129.97 | — | — | 6A | -8.8 | -5.2 dB | +2.1 dBTP | oui |
| Montoya (Remix) · DJ Ramses | choix utilisateur | 129.95 | — | — | 10B | -9.7 | -4.3 dB | +1.3 dBTP | oui |
| Mood · Ninho | — | 68.50 | — | — | 5A | -8.7 | -5.3 dB | +2.6 dBTP | oui |
| Mood · KeBlack | — | 126.98 | — | — | 10A | -9.6 | -4.4 dB | +0.8 dBTP | oui |
| Mr. Ocho · SDM | — | 122.00 | — | — | 5A | -10.3 | -3.6 dB | +1.6 dBTP | oui |
| Music Sounds Better With You · Stardust | house 120-128 | 124.21 | 124 | OK (+0.2%) | 4A | -9.1 | -4.9 dB | +1.6 dBTP | oui |
| Music Sounds Better With You · Stardust | house 120-128 | 123.93 | 124 | OK (-0.1%) | 4A | -10.5 | -3.5 dB | +1.0 dBTP | oui |
| Mwaka Moon (avec Damso) · Kalash | — | 77.50 | — | — | 12A | -10.1 | -3.9 dB | +1.9 dBTP | oui |
| Mwen An Sa · SKUNK | — | 101.99 | — | — | 2B | -9.7 | -4.3 dB | +1.7 dBTP | oui |
| Médicament (avec Booba) · Niska | — | 157.37 | — | — | 10A | -8.7 | -5.3 dB | +1.1 dBTP | non : beats irréguliers (CV 0.16), tempo trop variable (11%), premier temps incertain (29%) |
| Mélo Décalé · Tiakola | — | 139.98 | — | — | 10B | -8.4 | -5.6 dB | +2.0 dBTP | oui |
| N. J Respect R · Damso | — | 80.83 | — | — | 11A | -10.9 | -3.1 dB | +1.7 dBTP | non : beats irréguliers (CV 0.33), tempo trop variable (69%), premier temps incertain (16%) |
| NANANA (Soirée entre Filles) · Le Bretagnard | — | 100.00 | — | — | 3A | -13.4 | -0.6 dB | -1.0 dBTP | oui |
| NANANI NANANA · Gazo | — | 87.00 | — | — | 10A | -11.3 | -2.7 dB | +0.1 dBTP | oui |
| NANANINA · Nexos | — | 100.99 | — | — | 8A | -13.3 | -1.3 dB | +0.3 dBTP | oui |
| NO EX NO STRESS (avec Tiitof) · Still Fresh | — | 101.99 | — | — | 7A | -8.3 | -5.7 dB | +3.8 dBTP | oui |
| NO LÈCHE (avec Kerchak, Leto et Favé) · Gazo | — | 156.01 | — | — | 7A | -10.6 | -3.4 dB | +1.1 dBTP | oui |
| NOTRE DAME · Gazo | — | 80.57 | — | — | 3A | -9.5 | -4.5 dB | +1.2 dBTP | non : beats irréguliers (CV 0.21), tempo trop variable (37%), premier temps incertain (32%) |
| OG · Genezio | — | 116.99 | — | — | 5A | -9.2 | -4.8 dB | +1.7 dBTP | oui |
| ON MY WAY. · Dcamp | — | 120.00 | — | — | 10A | -9.7 | -4.3 dB | +0.5 dBTP | oui |
| Ocean Drive · Duke Dumont | — | 115.01 | — | — | 1A | -8.4 | -5.6 dB | +2.4 dBTP | oui |
| One More Time · Daft Punk | house 120-128 | 122.85 | 123 | OK (-0.1%) | 10B | -14.1 | -1.5 dB | +0.5 dBTP | oui |
| PETETE · Gambi | — | 156.00 | — | — | 6B | -11.5 | -2.7 dB | +1.7 dBTP | oui |
| PONA NINI · Tiakola | — | 58.80 | — | — | 11A | -9.8 | -4.2 dB | +2.4 dBTP | non : tempo hors plage (58.8 BPM), beats irréguliers (CV 0.14), tempo trop variable (22%), premier temps incertain (49%) |
| POUR ELLE · SDM | — | 100.49 | — | — | 10A | -11.4 | -2.6 dB | +1.4 dBTP | non : beats irréguliers (CV 0.10), premier temps incertain (47%) |
| PROBATION · Gazo | — | 71.50 | — | — | 8A | -9.4 | -4.5 dB | +1.2 dBTP | oui |
| Paddle · TKS 2G | — | 113.00 | — | — | 6A | -12.3 | -2.3 dB | +1.3 dBTP | oui |
| Paiement Refusé · Xavier Picardo | — | 102.99 | — | — | 10A | -10.9 | -3.1 dB | -0.0 dBTP | oui |
| Pangor (Swalalala) · Djaksparo | — | 146.01 | — | — | 9A | -11.1 | -2.9 dB | +0.7 dBTP | oui |
| Papers (avec Ninho) · Zola | — | 67.00 | — | — | 5A | -10.2 | -3.8 dB | +1.5 dBTP | oui |
| Paris · Nono La Grinta | — | 62.76 | — | — | 4A | -8.9 | -5.1 dB | +0.9 dBTP | non : beats irréguliers (CV 0.09) |
| Pas Jalouse · Bamby | — | 100.00 | — | — | 5A | -9.2 | -4.8 dB | +1.2 dBTP | oui |
| Pas bête · Beendo Z | — | 138.00 | — | — | 6A | -13.6 | -2.4 dB | +1.4 dBTP | oui |
| Peur (avec Ziak) · Kerchak | — | 160.02 | — | — | 12B | -7.4 | -6.6 dB | +2.0 dBTP | oui |
| Pineapple · Leto | — | 185.05 | — | — | 3A | -9.8 | -4.2 dB | +1.2 dBTP | non : beats irréguliers (CV 0.14), tempo trop variable (8%), premier temps incertain (26%) |
| Plus La · DJ SEBB | — | 115.00 | — | — | 8A | -8.9 | -5.1 dB | +1.7 dBTP | oui |
| Pocahontas · PLK | — | 123.99 | — | — | 8A | -8.2 | -5.8 dB | +2.2 dBTP | oui |
| Position · Franglish | — | 107.01 | — | — | 4A | -6.9 | -7.1 dB | +1.4 dBTP | oui |
| Positive Vibes Seulement · Serioussound | — | 110.05 | — | — | 7B | -11.4 | -2.6 dB | -0.1 dBTP | oui |
| Possédé · Djadja & Dinaz | — | 67.50 | — | — | 9A | -9.3 | -4.7 dB | +1.8 dBTP | oui |
| Poulet Koko · TKS 2G | — | 152.04 | — | — | 8B | -8.1 | -5.9 dB | +2.3 dBTP | non : beats irréguliers (CV 0.12) |
| Pour deux âmes solitaires (Part.1) · Luidji | — | 121.17 | — | — | 4A | -10.9 | -3.1 dB | +0.8 dBTP | non : beats irréguliers (CV 0.11), tempo trop variable (12%) |
| Pow Pow · Niska | — | 159.37 | — | — | 9A | -8.9 | -5.1 dB | +1.3 dBTP | non : beats irréguliers (CV 0.10) |
| Pretty pretty · Shannon | — | 104.00 | — | — | 5A | -9.7 | -4.3 dB | +2.1 dBTP | oui |
| Pélican · L2B | — | 123.72 | — | — | 5A | -9.3 | -4.7 dB | +1.4 dBTP | non : beats irréguliers (CV 0.11), tempo trop variable (9%) |
| RAPPEL · Gazo | — | 189.00 | — | — | 9A | -9.0 | -5.0 dB | +1.8 dBTP | oui |
| RENÉ CAOVILLA · Gambi | — | 186.08 | — | — | 12A | -7.8 | -6.2 dB | +1.8 dBTP | non : beats irréguliers (CV 0.20), tempo trop variable (28%), premier temps incertain (18%) |
| RUINART · R2 | — | 101.84 | — | — | 4A | -9.1 | -4.9 dB | +1.2 dBTP | non : beats irréguliers (CV 0.23), tempo trop variable (24%), premier temps incertain (13%) |
| Rachel · Dayarga | — | 145.00 | — | — | 10A | -10.1 | -3.9 dB | +1.6 dBTP | oui |
| Real Bad Gyal (avec Tachida) · D'anik | — | 102.00 | — | — | 2A | -9.6 | -4.4 dB | +1.6 dBTP | oui |
| Reload sound · Lolo massalia | — | 98.00 | — | — | 11A | -8.6 | -5.4 dB | +2.2 dBTP | oui |
| Roulman (avec Junior, Black-T et PLL) · Dj Sebb | — | 128.00 | — | — | 8A | -8.1 | -5.9 dB | +2.5 dBTP | oui |
| Réanymé · Tayc | — | 128.00 | — | — | 3A | -8.6 | -5.4 dB | +1.7 dBTP | oui |
| SALE ÉTAT · RK | — | 127.59 | — | — | 12A | -7.8 | -6.2 dB | +3.3 dBTP | non : beats irréguliers (CV 0.11), premier temps incertain (48%) |
| SARAH SHATTA · DJ TFIISH | — | 130.00 | — | — | 6A | -9.2 | -4.8 dB | +1.4 dBTP | non : beats irréguliers (CV 0.08) |
| SHAKE IT TO THE MAX (FLY) [REMIX] · MOLIY | — | 98.68 | — | — | 5A | -9.3 | -4.7 dB | +0.8 dBTP | non : beats irréguliers (CV 0.09) |
| SHATTA BOUGE CA LA · Le Bretagnard | — | 103.02 | — | — | 6B | -13.3 | -0.7 dB | -1.6 dBTP | oui |
| SHATTA ELLE DIT NON · Le Bretagnard | — | 105.00 | — | — | 3B | -13.2 | -0.8 dB | -1.2 dBTP | oui |
| SHATTA HOTLINE · Le Bretagnard | — | 103.00 | — | — | 9A | -13.8 | -0.2 dB | -2.9 dBTP | oui |
| SHATTA HOTTE BETON · Le Bretagnard | — | 113.01 | — | — | 9A | -13.2 | -0.8 dB | -1.4 dBTP | non : premier temps incertain (48%) |
| SHATTA TARD LA NIGHT · Le Bretagnard | — | 101.00 | — | — | 2A | -14.3 | +0.3 dB | -1.4 dBTP | oui |
| SHE COME FI KILL · KALORA FM | — | 98.06 | — | — | 4A | -15.3 | +1.3 dB | -4.1 dBTP | oui |
| SO COMAN · Kalash | — | 100.00 | — | — | 9A | -8.3 | -5.7 dB | +3.0 dBTP | oui |
| Saison 2 · Kerchak | — | 62.62 | — | — | 11A | -8.0 | -6.0 dB | +2.0 dBTP | non : beats irréguliers (CV 0.19), tempo trop variable (23%), premier temps incertain (22%) |
| Salé · Niska | — | 71.00 | — | — | 4B | -9.2 | -4.8 dB | +1.4 dBTP | oui |
| San Ou (Sans Toi) (avec Jahyanai et N'Ken) · DJ TFIISH | — | 96.01 | — | — | 11B | -11.0 | -3.0 dB | +1.6 dBTP | oui |
| Sans peine · Ninho | — | 137.00 | — | — | 4A | -8.6 | -5.4 dB | +1.8 dBTP | oui |
| Seine-Saint-Denis · JKSN | — | 124.99 | — | — | 6A | -8.6 | -5.4 dB | +2.0 dBTP | oui |
| Sexy Nana · Aya Nakamura | — | 74.00 | — | — | 8A | -8.4 | -5.6 dB | +2.8 dBTP | oui |
| Shamballa · Shaydee's | — | 106.60 | — | — | 7A | -11.8 | -2.2 dB | +0.2 dBTP | non : beats irréguliers (CV 0.13), tempo trop variable (22%) |
| Shatta Confession · Le Bretagnard | — | 99.00 | — | — | 11A | -13.5 | -0.6 dB | -0.4 dBTP | oui |
| Shatta Confessions · Meryl | — | 97.00 | — | — | 7A | -8.8 | -5.2 dB | +0.7 dBTP | oui |
| Shatta Galactique · SkylineMusic | — | 95.99 | — | — | 9A | -14.5 | +0.5 dB | -2.4 dBTP | oui |
| Shatta Toute la Night · Blaxco | — | 125.49 | — | — | 5A | -10.6 | -3.4 dB | +0.6 dBTP | non : beats irréguliers (CV 0.14), tempo trop variable (15%), premier temps incertain (35%) |
| Shatta rétro · Naamix | — | 99.99 | — | — | 3A | -9.5 | -4.5 dB | +1.4 dBTP | oui |
| Shattiment · P.L.L | — | 100.00 | — | — | 9A | -8.4 | -5.6 dB | +2.5 dBTP | oui |
| Si j'savais · Tiakola | — | 64.90 | — | — | 4B | -10.0 | -4.0 dB | +1.6 dBTP | non : premier temps incertain (43%) |
| Sicario · Timal | — | 130.00 | — | — | 10A | -9.1 | -4.9 dB | +1.1 dBTP | oui |
| Solitaire · Werenoi | — | 118.00 | — | — | 11A | -9.6 | -4.4 dB | +2.4 dBTP | oui |
| Someone Like You · Adele | ballade piano-voix (sans beat marqué) | 134.93 | — | — | 11B | -10.1 | -3.9 dB | +0.3 dBTP | oui |
| Sosa · Leto | — | 72.00 | — | — | 6A | -9.1 | -4.9 dB | +1.3 dBTP | oui |
| Soum Soum · TKS 2G | — | 102.99 | — | — | 4A | -11.4 | -2.7 dB | +1.7 dBTP | oui |
| Still D.R.E. (avec Snoop Dogg) · Dr. Dre | hip-hop 85-95 | 93.44 | 93 | OK (+0.5%) | 7B | -9.2 | -4.8 dB | +2.3 dBTP | oui |
| Sucré Salé · Logobi GT | — | 120.00 | — | — | 1A | -8.7 | -5.3 dB | +2.3 dBTP | oui |
| Sugar (feat. Francesco Yates) · Robin Schulz | — | 123.00 | — | — | 3A | -23.4 | +9.4 dB | -12.2 dBTP | oui |
| Summer · Calvin Harris | — | 128.00 | — | — | 9B | -7.2 | -6.8 dB | +1.4 dBTP | oui |
| T'aimerais (avec Ziak) · Kerchak | — | 82.53 | — | — | 8A | -9.2 | -4.8 dB | +3.2 dBTP | oui |
| T'es où? · T-Jy | — | 103.00 | — | — | 8A | -9.3 | -4.7 dB | +1.7 dBTP | oui |
| TAGADA · Dj Ken | — | 101.00 | — | — | 8A | -12.1 | -1.9 dB | +0.7 dBTP | oui |
| TDB · OBOY | — | 140.00 | — | — | 6A | -9.6 | -4.4 dB | +2.0 dBTP | oui |
| Ta meuf · T-Jy | — | 114.90 | — | — | 8A | -9.8 | -4.2 dB | +1.9 dBTP | oui |
| Tchébé 2x · Bilouki | — | 124.39 | — | — | 7A | -7.9 | -6.1 dB | +2.1 dBTP | non : beats irréguliers (CV 0.26), tempo trop variable (50%), premier temps incertain (16%) |
| Tell Me Why | Ministry of Sound · Supermode | — | 129.00 | — | — | 10A | -9.7 | -4.3 dB | +0.7 dBTP | oui |
| Temps en temps · Zola | — | 127.99 | — | — | 2A | -8.3 | -5.7 dB | +1.7 dBTP | oui |
| Tes amis · Blicassty | — | 103.00 | — | — | 3A | -9.4 | -4.6 dB | +2.0 dBTP | oui |
| Tic · Maureen | — | 104.69 | — | — | 4A | -9.8 | -4.2 dB | +1.2 dBTP | oui |
| Time · Pink Floyd | longue intro | 127.20 | — | — | 11B | -13.0 | -1.0 dB | -0.1 dBTP | non : beats irréguliers (CV 0.11), tempo trop variable (17%), premier temps incertain (31%) |
| Time After Time · Cyndi Lauper | — | 130.39 | — | — | 8B | -11.9 | -2.1 dB | +0.5 dBTP | oui |
| Ton gars · Stony | — | 99.39 | — | — | 7A | -10.6 | -3.4 dB | +1.5 dBTP | oui |
| Tout commence à wizzer · LREV | — | 105.00 | — | — | 9A | -12.2 | -1.8 dB | -0.5 dBTP | oui |
| Tout donner · Naza | — | 124.00 | — | — | 4A | -8.9 | -5.1 dB | +1.8 dBTP | oui |
| Tout en Gucci · Ninho | — | 122.04 | — | — | 2A | -9.4 | -4.6 dB | +2.1 dBTP | non : beats irréguliers (CV 0.12), tempo trop variable (13%), premier temps incertain (49%) |
| Train de vie (avec PLK) · Leto | — | 72.00 | — | — | 4A | -9.7 | -4.3 dB | +1.0 dBTP | oui |
| Trop beau · Lomepal | — | 64.15 | — | — | 9A | -9.4 | -4.6 dB | +1.9 dBTP | non : beats irréguliers (CV 0.14), tempo trop variable (28%) |
| Tu Sais · Djadja & Dinaz | — | 110.02 | — | — | 5A | -10.1 | -3.9 dB | +1.8 dBTP | oui |
| Tu connais · Werenoi | — | 76.00 | — | — | 12A | -7.3 | -6.7 dB | +2.1 dBTP | oui |
| Tu peux pas fermer ta gueule · Dark vinc music | — | 97.53 | — | — | 3A | -13.4 | -0.6 dB | -2.5 dBTP | oui |
| Tête à Tête · Lybro | — | 102.91 | — | — | 5A | -10.2 | -3.8 dB | +1.3 dBTP | oui |
| Umbrella · DJ Erise | — | 136.00 | — | — | 9B | -9.2 | -4.8 dB | +1.7 dBTP | oui |
| Un Poco · Ninho | — | 100.05 | — | — | 11A | -9.3 | -4.7 dB | +1.8 dBTP | oui |
| Un peu de haine · PLK | — | 67.00 | — | — | 12A | -9.4 | -4.6 dB | +2.0 dBTP | oui |
| VIANO · RK | — | 102.73 | — | — | 10A | -8.5 | -5.5 dB | +2.3 dBTP | non : beats irréguliers (CV 0.09) |
| Vay (avec Vegedream et KGS) · DJ Leska | — | 98.00 | — | — | 8A | -9.3 | -4.7 dB | +1.2 dBTP | oui |
| Vespa · DJ Chinwax | — | 105.01 | — | — | 4B | -10.1 | -3.9 dB | +0.6 dBTP | oui |
| Vip (🎹 Shaz, Mikado) · Kalash | — | 102.00 | — | — | 9A | -10.9 | -3.1 dB | +1.0 dBTP | oui |
| Vitamine G · KENZY DONA | — | 139.98 | — | — | 8A | -7.8 | -6.2 dB | +2.5 dBTP | non : beats irréguliers (CV 0.08) |
| Vérité · N'KEN | — | 101.00 | — | — | 5A | -10.0 | -4.0 dB | +1.2 dBTP | oui |
| Vérité · Ninho | — | 78.50 | — | — | 11A | -12.2 | -1.8 dB | +0.7 dBTP | oui |
| W.L.G · Niska | — | 77.50 | — | — | 6A | -9.1 | -4.9 dB | +1.9 dBTP | oui |
| We Are the Champions · Queen | — | 71.11 | — | — | 7B | -8.6 | -5.4 dB | +0.8 dBTP | non : beats irréguliers (CV 0.19), tempo trop variable (46%), premier temps incertain (40%) |
| Welcome To The Jungle · Guns N' Roses | — | 122.90 | — | — | 2A | -12.0 | -2.0 dB | +0.3 dBTP | non : beats irréguliers (CV 0.09), tempo trop variable (16%) |
| Whine · TKS 2G | — | 102.00 | — | — | 3A | -12.5 | -2.6 dB | +1.6 dBTP | oui |
| Wind of Change · Scorpions | — | 76.00 | — | — | 9B | -8.8 | -5.2 dB | +1.8 dBTP | oui |
| Wine It Slow · TÆRS | — | 100.00 | — | — | 2A | -13.1 | -0.9 dB | -1.6 dBTP | oui |
| Wine Up · Edward Skera | — | 98.00 | — | — | 4A | -13.0 | -1.4 dB | +0.4 dBTP | oui |
| Y Que Fue? · Don Miguelo | — | 135.74 | — | — | 1A | -9.5 | -4.8 dB | +3.8 dBTP | non : beats irréguliers (CV 0.10), tempo trop variable (13%) |
| YAKUZA · RK | — | 125.01 | — | — | 5A | -8.8 | -5.2 dB | +1.2 dBTP | oui |
| ZOMBIE M'APPELLE · Leto | — | 71.00 | — | — | 5A | -8.2 | -5.8 dB | +2.0 dBTP | oui |
| ZOU BISOU · Theodora | — | 150.59 | — | — | 1A | -9.6 | -4.4 dB | +2.2 dBTP | oui |
| Zipette · Ninho | — | 193.22 | — | — | 6B | -10.0 | -4.0 dB | +2.6 dBTP | non : beats irréguliers (CV 0.12), premier temps incertain (26%) |
| méli-mélo · kulturr | — | 131.38 | — | — | 2A | -10.2 | -4.3 dB | +3.3 dBTP | non : beats irréguliers (CV 0.17), tempo trop variable (19%), premier temps incertain (45%) |
| À la fête · UZI | — | 92.80 | — | — | 10A | -9.0 | -5.0 dB | +1.7 dBTP | non : beats irréguliers (CV 0.27), tempo trop variable (27%), premier temps incertain (14%) |
| Ça parle mal · Bouss | — | 94.00 | — | — | 3A | -11.7 | -2.3 dB | +1.1 dBTP | oui |
| Γ. Mosaïque solitaire · Damso | — | 77.75 | — | — | 7B | -11.4 | -3.4 dB | +2.4 dBTP | non : beats irréguliers (CV 0.25), tempo trop variable (71%), premier temps incertain (35%) |
| Δ. Dieu ne ment jamais · Damso | — | 66.62 | — | — | 1A | -10.5 | -3.5 dB | +2.0 dBTP | non : beats irréguliers (CV 0.28), tempo trop variable (87%) |
| Ε. Signaler · Damso | — | 88.76 | — | — | 6A | -10.7 | -3.3 dB | +1.5 dBTP | non : premier temps incertain (31%) |
| Θ. Macarena · Damso | — | 66.20 | — | — | 9A | -10.1 | -4.0 dB | +0.9 dBTP | non : beats irréguliers (CV 0.14), tempo trop variable (26%) |

## Ce que les métriques prouvent, et ce qu'elles ne prouvent pas

**Prouvé par la mesure** : que le moteur déclenche à l'heure ; que les beats de B tombent sur ceux de A pendant le chevauchement (à la précision du détecteur près) ; l'absence de creux, de bosse de niveau, d'écrêtage (true peak) et de trou ; la justesse du tempo détecté.

**Non prouvé, à juger à l'oreille** (page `/debug/transitions`) :
- la musicalité : le moment choisi (phrase, énergie), le choix bass swap / filtre / écho ;
- la qualité du time-stretch du navigateur (`preservesPitch`) : artefacts sur les voix ;
- la superposition de deux voix, l'harmonie réelle (la tonalité détectée peut se tromper) ;
- le rendu sur **Safari / iPhone** : le banc mesure Chromium (ou WebKit de Playwright sur macOS, `--browser webkit`) ; la latence du time-stretch compensée pour WebKit (D-047) est mesurée sur macOS, pas sur iPhone.

## Limites connues

- Africa (master de 1982) reste ~5 dB sous les autres : true peak déjà au plafond de -1 dBTP (voir DECISIONS D-024).
- Ballade piano-voix jugée « mixable » (pulsation régulière) ; aucun indicateur fiable de présence de batterie trouvé (D-024).
- Quand B commence presque à 0 s, il n'y a pas de place pour une pré-lecture muette : l'écart de phase des toutes premières centaines de ms n'est corrigé qu'une fois B audible.
