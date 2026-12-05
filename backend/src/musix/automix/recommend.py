"""Recommandations : sons similaires aux écoutes des 30 derniers jours (voir D-032).

Chaque morceau écouté récemment (une « graine », pondérée par son nombre d'écoutes) apporte sa
radio YouTube Music ; une suggestion gagne d'autant plus de points qu'elle est haut dans la
radio d'une graine écoutée souvent, et qu'elle revient dans plusieurs radios. Fonction pure.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

from musix.search.ranking import Candidate

#: Rang au-delà duquel une suggestion ne rapporte presque plus rien.
RANK_DECAY = 25.0


@dataclass(frozen=True)
class Seed:
    youtube_id: str
    title: str
    plays: int


@dataclass
class Scored:
    candidate: Candidate
    score: float = 0.0
    #: Graine qui l'a le plus portée (« Parce que tu écoutes … »).
    because: str = ""
    best: float = field(default=0.0, repr=False)


def rank_recommendations(
    radios: list[tuple[Seed, list[Candidate]]],
    exclude: set[str],
    limit: int,
) -> list[Scored]:
    by_id: dict[str, Scored] = {}
    for seed, candidates in radios:
        weight = 1.0 + math.log1p(max(0, seed.plays))  # écouté souvent : pèse plus, sans écraser
        for rank, candidate in enumerate(candidates):
            if candidate.youtube_id in exclude:
                continue
            gain = weight * math.exp(-rank / RANK_DECAY)
            entry = by_id.setdefault(candidate.youtube_id, Scored(candidate))
            entry.score += gain
            if gain > entry.best:
                entry.best = gain
                entry.because = seed.title
    return sorted(by_id.values(), key=lambda s: s.score, reverse=True)[:limit]
