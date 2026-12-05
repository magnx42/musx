"""Tonalité, notation Camelot et compatibilité harmonique (fonctions pures)."""

from __future__ import annotations

from typing import Literal

PITCH_CLASS = {
    "C": 0, "B#": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4, "Fb": 4, "E#": 5,
    "F": 5, "F#": 6, "Gb": 6, "G": 7, "G#": 8, "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11,
    "Cb": 11,
}  # fmt: skip

# Roue de Camelot : numéro par classe de hauteur, mineur = A, majeur = B.
_MINOR = {8: 1, 3: 2, 10: 3, 5: 4, 0: 5, 7: 6, 2: 7, 9: 8, 4: 9, 11: 10, 6: 11, 1: 12}
_MAJOR = {11: 1, 6: 2, 1: 3, 8: 4, 3: 5, 10: 6, 5: 7, 0: 8, 7: 9, 2: 10, 9: 11, 4: 12}

Compatibility = Literal["same", "adjacent", "relative", "boost", "diagonal", "clash", "unknown"]


def camelot(key: str, scale: str) -> str | None:
    pc = PITCH_CLASS.get(key.strip())
    if pc is None:
        return None
    if scale.lower().startswith("min"):
        return f"{_MINOR[pc]}A"
    return f"{_MAJOR[pc]}B"


def _parse(code: str) -> tuple[int, str] | None:
    code = code.strip().upper()
    if len(code) < 2 or code[-1] not in "AB" or not code[:-1].isdigit():
        return None
    number = int(code[:-1])
    return (number, code[-1]) if 1 <= number <= 12 else None


def compatibility(a: str | None, b: str | None) -> Compatibility:
    """Relation harmonique entre deux tonalités Camelot (règles de mix harmonique)."""
    pa = _parse(a) if a else None
    pb = _parse(b) if b else None
    if pa is None or pb is None:
        return "unknown"
    (na, la), (nb, lb) = pa, pb
    step = (nb - na) % 12
    if la == lb:
        if step == 0:
            return "same"
        if step in (1, 11):
            return "adjacent"
        if step in (2, 7):
            return "boost"  # +2 (énergie) ou ±7 (« mixing a step up »)
        return "clash"
    if step == 0:
        return "relative"
    if (la == "A" and step == 1) or (la == "B" and step == 11):
        return "diagonal"
    return "clash"


#: Score 0..1 : à quel point un long chevauchement des deux morceaux sonne juste.
HARMONIC_SCORE: dict[Compatibility, float] = {
    "same": 1.0,
    "adjacent": 0.9,
    "relative": 0.85,
    "boost": 0.7,
    "diagonal": 0.6,
    "unknown": 0.5,
    "clash": 0.2,
}
