"""Mix générés : outils purs (D-049)."""

from __future__ import annotations

import itertools

from musix.automix.mixes import (
    Tone,
    camelot_distance,
    harmonic_order,
    seeded_rng,
    tempo_gap,
    transition_cost,
    weighted_sample,
)


def test_camelot_wheel() -> None:
    assert camelot_distance("8A", "8A") == 0
    assert camelot_distance("8A", "9A") == 1
    assert camelot_distance("12B", "1B") == 1  # la roue boucle
    assert camelot_distance("8A", "8B") == 1  # relative
    assert camelot_distance("8A", "2A") == 6
    assert camelot_distance(None, "8A") == 3


def test_tempo_accepts_half_and_double() -> None:
    assert tempo_gap(85, 170) == 0
    assert round(tempo_gap(124, 128), 2) == 3.12


def test_harmonic_order_chains_compatible_keys() -> None:
    keys = ["1A", "7B", "2A", "8B", "3A", "9B"]
    tones = [Tone(120.0, k) for k in keys]
    ordered = harmonic_order(tones, lambda t: t, seeded_rng("test"))
    assert sorted(t.camelot or "" for t in ordered) == sorted(keys)
    costs = [transition_cost(a, b) for a, b in itertools.pairwise(ordered)]
    # Deux familles (1A-2A-3A, 7B-8B-9B) : un seul saut dissonant au plus.
    assert sum(c > 2 for c in costs) <= 1


def test_seeded_sampling_is_stable() -> None:
    items = list(range(50))
    weights = [1.0 + i for i in items]
    a = weighted_sample(items, weights, 10, seeded_rng("alice", "2026-W49"))
    b = weighted_sample(items, weights, 10, seeded_rng("alice", "2026-W49"))
    c = weighted_sample(items, weights, 10, seeded_rng("alice", "2026-W50"))
    assert a == b
    assert a != c
    assert len(set(a)) == 10
