"""Outils purs des mix générés (D-049) : compatibilité harmonique (roue Camelot), ordre d'un
« set » façon DJ, tirages reproductibles (le même mix toute la journée / toute la semaine)."""

from __future__ import annotations

import hashlib
import random
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass

_CAMELOT = re.compile(r"^(1[0-2]|[1-9])([AB])$")


@dataclass(frozen=True)
class Tone:
    """Ce qui compte pour enchaîner : tempo et tonalité (Camelot, ex. « 8A »)."""

    bpm: float | None
    camelot: str | None


def camelot_distance(a: str | None, b: str | None) -> int:
    """0 : même tonalité ; 1 : voisine sur la roue (±1) ou relative (8A ↔ 8B) ; 2 : voisine de
    la relative ; au-delà, de plus en plus dissonant. Inconnue : 3 (neutre)."""
    ma, mb = _CAMELOT.match(a or ""), _CAMELOT.match(b or "")
    if not ma or not mb:
        return 3
    na, nb = int(ma.group(1)), int(mb.group(1))
    step = min((na - nb) % 12, (nb - na) % 12)
    same_mode = ma.group(2) == mb.group(2)
    return step if same_mode else step + 1


def tempo_gap(a: float | None, b: float | None) -> float:
    """Écart de tempo en %, en acceptant le demi / double tempo (85 ↔ 170)."""
    if not a or not b:
        return 8.0
    return min(abs(a * k - b) / b * 100 for k in (0.5, 1.0, 2.0))


def transition_cost(a: Tone, b: Tone) -> float:
    return camelot_distance(a.camelot, b.camelot) * 2.0 + tempo_gap(a.bpm, b.bpm) / 3.0


def harmonic_order[T](items: Sequence[T], tone: Callable[[T], Tone], rng: random.Random) -> list[T]:
    """Ordre d'un set : à partir de chaque point de départ, toujours vers le voisin le plus
    compatible (tonalité puis tempo) ; on garde le set au coût total le plus bas. Partir du
    milieu d'une famille de tonalités forçait un saut de plus (O(n³), instantané pour n ≤ 80)."""
    pool = list(items)
    if len(pool) < 3:
        return pool
    rng.shuffle(pool)  # départage reproductible des ex æquo
    tones = [tone(x) for x in pool]
    cost = [[transition_cost(a, b) for b in tones] for a in tones]
    best_order: list[int] = []
    best_total = float("inf")
    for first in range(len(pool)):
        order, left = [first], set(range(len(pool))) - {first}
        total = 0.0
        while left:
            nxt = min(left, key=lambda j: cost[order[-1]][j])
            total += cost[order[-1]][nxt]
            order.append(nxt)
            left.remove(nxt)
        if total < best_total:
            best_total, best_order = total, order
    return [pool[i] for i in best_order]


def seeded_rng(*parts: object) -> random.Random:
    """Générateur reproductible : mêmes parts (compte, semaine…) → même mix."""
    digest = hashlib.sha256("|".join(map(str, parts)).encode()).digest()
    return random.Random(int.from_bytes(digest[:8], "big"))  # noqa: S311 (pas de la crypto)


def weighted_sample[T](
    items: Sequence[T], weights: Sequence[float], k: int, rng: random.Random
) -> list[T]:
    """k éléments distincts, tirés selon leurs poids (Efraimidis-Spirakis)."""
    keyed = [(rng.random() ** (1.0 / w) if w > 0 else 0.0, i) for i, w in enumerate(weights)]
    keyed.sort(reverse=True)
    return [items[i] for _, i in keyed[:k]]
