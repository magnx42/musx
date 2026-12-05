from __future__ import annotations

# ruff: noqa: S311  (générateurs reproductibles pour tester un mélange, pas de la cryptographie)
import random
from collections import Counter

from musix.automix.radio import RadioTrack, pick, similarity


def t(
    i: int,
    artist: str = "x",
    bpm: float | None = 124,
    camelot: str | None = "8A",
    album: str | None = None,
) -> RadioTrack:
    return RadioTrack(id=i, artist_key=artist, album=album, bpm=bpm, camelot=camelot, mixable=True)


SEED = t(0, artist="leto", bpm=120, camelot="8A", album="100 visages")


def test_similarity_prefers_artist_tempo_and_key() -> None:
    close = t(1, artist="leto", bpm=121, camelot="8A", album="100 visages")
    far = t(2, artist="queen", bpm=75, camelot="3B")
    assert similarity(SEED, close) > 0.85
    assert similarity(SEED, far) < 0.15
    # Demi/double tempo compte comme mixable.
    assert similarity(SEED, t(3, artist="z", bpm=60, camelot="3B")) > similarity(SEED, far)


def test_pick_never_returns_seed_or_duplicates() -> None:
    pool = [SEED, *[t(i, artist=f"a{i % 3}", bpm=100 + i) for i in range(1, 30)]]
    out = pick(SEED, pool, 20, random.Random(1))
    assert SEED.id not in out
    assert len(out) == len(set(out)) == 20


def test_pick_is_random_but_favours_similar_tracks() -> None:
    close = [t(i, artist="leto", bpm=120, camelot="8A") for i in range(1, 4)]
    far = [t(i, artist="queen", bpm=75, camelot="3B") for i in range(4, 20)]
    first = Counter(pick(SEED, close + far, 1, random.Random(n))[0] for n in range(400))
    close_share = sum(first[c.id] for c in close) / 400
    assert close_share > 0.8  # 3 proches sur 19 candidats, mais ils sortent en tête
    assert len({pick(SEED, close + far, 5, random.Random(n))[0] for n in range(50)}) > 1  # pas figé
