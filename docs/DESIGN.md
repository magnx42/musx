# musix · direction de design

**Nom de code : « Néon de nuit ».** Un lecteur qui vit avec la musique : la pochette en cours
teinte toute l'app, le verre laisse deviner ce qu'il recouvre, le mouvement suit le geste. Base
Tokyo Night (choix utilisateur), pas de gris neutres, pas de fond plat.

Références utilisateur : structure de YouTube Music (contenu de la barre latérale inclus), coverflow
vitré en perspective, panneaux de verre façon visionOS, pochette floutée en fond, palette Tokyo Night
`#130F40 #5B2A86 #C724B1 #FF7EE3`.

## 1. Principes

1. **La pochette est la lumière.** Fond ambiant tiré de la pochette en cours sur tous les écrans (pas
   seulement le plein écran) ; accent dynamique bridé en OKLCH pour rester lisible (contraste AA).
2. **Verre, pas cartes.** Surfaces translucides floutées (`backdrop-filter`) sur les éléments
   persistants (barre latérale, lecteur, navigation, menus) ; le contenu défile dessous, flouté, jamais
   lisible au travers.
3. **Les pochettes portent le contenu.** Grilles et carrousels de pochettes plutôt que listes de texte ;
   les listes de morceaux restent pour l'action (lire, réordonner).
4. **Le mouvement explique.** Chaque animation dit d'où vient et où va un élément (la pochette de la
   barre devient la pochette plein écran). Rien ne bouge « pour décorer ». `prefers-reduced-motion` :
   fondus courts, aucun déplacement.
5. **Le pouce d'abord** (iPhone) : cibles ≥ 44 px, actions principales en bas, gestes (swipe, glisser
   vers le bas pour fermer).

## 2. Couleurs (OKLCH, `src/styles.css`)

| Rôle | Valeur | Usage |
|---|---|---|
| `night-950` | `#0b0820` | fond de base sous l'ambiance |
| `night-900` | `#130F40` | panneaux opaques, repli sans flou |
| `violet-600` | `#5B2A86` | dégradés, sélection inactive |
| `magenta-500` | `#C724B1` | accent par défaut (pas de pochette) |
| `pink-300` | `#FF7EE3` | lueurs, cœur actif, focus |
| `fg` / `fg-muted` | blanc 96 % / 68 % | texte (AA sur verre sombre vérifié) |
| `accent` (dynamique) | pochette → L 0,62-0,72, C ≤ 0,2 | bouton lecture, progression, éléments actifs |

Verre : `oklch(0.18 0.05 290 / 0.55)` + `blur(28px) saturate(160%)`, liseré `white/8`, reflet haut
`white/6`. Repli opaque si `backdrop-filter` indisponible.

## 3. Typographie (auto-hébergée, `@fontsource-variable`)

- **Titres : Bricolage Grotesque Variable** (axes `opsz`/`wdth`) — grotesque expressive, larges titres
  serrés (`tracking -0.03em`), caractère « affiche de concert » sans tomber dans le gadget.
- **Texte : Geist Variable** (déjà en place) — lisible petit, chiffres tabulaires.
- **Données : Geist Mono** — durées, BPM, tonalité, mode debug.

Échelle (mobile → desktop) : titre de page 34 → 56 px, section 22 → 28 px, ligne 16 px, méta 13 px.

## 4. Mise en page

### Mobile (cible prioritaire)
- En-tête compact : logo + avatar (menu de compte : Ajouts, Importer, Réglages, Déconnexion).
- Navigation basse en verre : Accueil · Rechercher · Bibliothèque · Ajouts (pastille de progression).
- Mini-lecteur flottant au-dessus de la navigation ; le contenu réserve sa hauteur (plus de liste
  cachée dessous).
- Plein écran : fond ambiant de la pochette, pochette avec voisines au swipe, paroles et file en
  panneaux qui glissent.

### PC (≥ 1024 px)
- **Barre latérale** (contenu façon YouTube Music) : Accueil, Rechercher, Bibliothèque ; séparateur ;
  « + Nouvelle playlist » ; liste des playlists, **Favoris (playlist automatique) en tête** ; lecture au
  survol ; menu de compte en bas (Ajouts, Importer, Réglages, Déconnexion).
- **Contenu** centré, largeur max 1200 px, marges généreuses.
- **Panneau « En lecture »** à droite, repliable : grande pochette, titre, file d'attente ; remplace le
  rail vide actuel. Masqué quand rien ne joue.
- **Lecteur ancré** pleine largeur en bas : morceau à gauche, transport + progression au centre,
  volume / file / plein écran à droite.

## 5. Écrans

- **Accueil** : salutation selon l'heure ; **coverflow 3D** des albums et playlists récents (signature
  n° 1) ; « Reprendre l'écoute » (cartes horizontales) ; carte **Favoris** ; « Ajoutés récemment » en
  grille de pochettes.
- **Bibliothèque** : onglets en pilule animée (l'indicateur glisse d'un onglet à l'autre) ; morceaux en
  liste, artistes en ronds, albums et playlists en grille.
- **Playlist / album / Favoris** : en-tête avec mosaïque, couleur tirée de la pochette, « Tout lire » et
  « Aléatoire » ; liste numérotée, égaliseur animé sur le morceau en cours.
- **Recherche** : champ en haut, résultats qui apparaissent en cascade, meilleur résultat mis en avant.

## 6. Mouvement (signature n° 2)

| Moment | Animation | Durée / courbe |
|---|---|---|
| Changement de page | fondu + léger glissement (View Transitions API, repli CSS) | 280 ms, `ease-out-soft` |
| Mini-lecteur → plein écran | la pochette se transforme de sa place à sa place finale ; le panneau monte | 380 ms, ressort amorti |
| Apparition d'une liste | cascade (opacité + 8 px), 30 ms d'écart, 12 éléments max | 320 ms |
| Changement de morceau | fondu croisé du fond ambiant et de l'accent | 900 ms |
| Toucher | pression `scale(0.97)` | 120 ms |
| Favori | le cœur « pop » + éclat | 350 ms |
| En lecture | égaliseur animé sur la ligne du morceau | continu, désactivé hors lecture |

Réduction des mouvements : uniquement des fondus (≤ 150 ms), pas de transformation, égaliseur figé.

## 7. Anti-patterns du projet

- Pas de fond plat ni de gris neutres ; pas de dégradé violet « générique » sans lien avec la pochette.
- Pas de texte lisible à travers une surface de verre (flou suffisant ou fond plus opaque).
- Pas de contenu caché sous la barre de lecture ou la navigation.
- Pas de `transition-all` ; pas d'animation sur `width`/`height`/`top` (transform et opacity seulement).
- Pas de mot « Déconnexion » dans la navigation principale.
- Pas d'élément décoratif qui bouge en permanence (hors égaliseur du morceau en cours).
