"""Radio : morceaux similaires à un morceau de départ, dans un ordre aléatoire pondéré.

Quand on lance un morceau sans contexte (accueil), la suite se remplit de morceaux de la
bibliothèque qui lui ressemblent. « Ressembler » s'appuie sur ce que l'analyse connaît : même
artiste, tempo mixable en beatmatch (donc de vraies transitions automix), tonalité compatible,
même album. Le tirage est pondéré par la similarité : les plus proches sortent plus souvent,
mais l'ordre change à chaque lancement (c'est voulu : « aléatoire et similaire »).
"""

from __future__ import annotations

import random
from dataclasses import dataclass

from musix.analysis.harmony import HARMONIC_SCORE, compatibility
from musix.automix.planner import tempo_match

WEIGHT_ARTIST = 0.35
WEIGHT_TEMPO = 0.3
WEIGHT_HARMONY = 0.25
WEIGHT_ALBUM = 0.1
#: Plancher : même un morceau sans rien en commun peut sortir (rarement) — pas de file vide.
MIN_WEIGHT = 0.02


@dataclass(frozen=True)
class RadioTrack:
    id: int
    artist_key: str
    album: str | None
    bpm: float | None
    camelot: str | None
    mixable: bool


def similarity(seed: RadioTrack, other: RadioTrack) -> float:
    """0..1 : à quel point `other` prolonge bien `seed`."""
    score = 0.0
    if seed.artist_key and seed.artist_key == other.artist_key:
        score += WEIGHT_ARTIST
    if seed.bpm and other.bpm and seed.mixable and other.mixable:
        match = tempo_match(seed.bpm, other.bpm)
        if match is not None:
            score += WEIGHT_TEMPO * (1.0 - abs(match[0] - 1.0) / 0.08 * 0.5)
    score += WEIGHT_HARMONY * HARMONIC_SCORE[compatibility(seed.camelot, other.camelot)]
    if seed.album and seed.album == other.album:
        score += WEIGHT_ALBUM
    return score


def pick(
    seed: RadioTrack,
    candidates: list[RadioTrack],
    limit: int,
    rng: random.Random | None = None,
) -> list[int]:
    """Tirage pondéré sans remise (poids = similarité², les proches dominent nettement)."""
    rng = rng or random.Random()  # noqa: S311 - mélange musical, pas de la sécurité
    pool = [(c, max(MIN_WEIGHT, similarity(seed, c)) ** 2) for c in candidates if c.id != seed.id]
    out: list[int] = []
    while pool and len(out) < limit:
        total = sum(w for _, w in pool)
        target = rng.random() * total
        acc = 0.0
        for i, (candidate, weight) in enumerate(pool):
            acc += weight
            if acc >= target:
                out.append(candidate.id)
                pool.pop(i)
                break
        else:  # arrondis flottants : le dernier
            out.append(pool.pop()[0].id)
    return out
