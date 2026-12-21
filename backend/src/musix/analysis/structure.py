"""Normalisation, énergie, sections et points d'entrée/sortie (fonctions pures)."""

from __future__ import annotations

import itertools
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

FloatArray = NDArray[np.float64]

#: -11 et non -14 (D-067) : à -14, trois morceaux sur quatre d'une bibliothèque actuelle étaient
#: baissés de plus de 3 dB et l'app sonnait nettement moins fort qu'Apple Music. Au-delà de -11,
#: le plafond de true peak bloque presque tout : viser plus fort ne changerait rien.
TARGET_LUFS = -11.0
MAX_MIXABLE_TEMPO_VARIATION = 0.08
MAX_TRUE_PEAK_DB = -1.0
MAX_BOOST_DB = 12.0


def normalization_gain(integrated_lufs: float, true_peak_db: float) -> float:
    """Gain vers -11 LUFS, plafonné pour que le true peak reste sous -1 dBTP.

    Les masters récents très forts (true peak décodé à +1/+2 dBTP, constaté) sont simplement
    baissés ; un vieux master calme est remonté sans jamais écrêter.
    """
    wanted = TARGET_LUFS - integrated_lufs
    ceiling = MAX_TRUE_PEAK_DB - true_peak_db
    return round(float(min(wanted, ceiling, MAX_BOOST_DB)), 2)


def normalize_0_1(values: FloatArray, floor_db: float = -30.0) -> FloatArray:
    """dB par mesure → 0..1, relatif au maximum du morceau."""
    if len(values) == 0:
        return values
    rel = np.clip(values - np.max(values), floor_db, 0.0)
    return (rel - floor_db) / -floor_db


@dataclass(frozen=True)
class Section:
    start_bar: int
    end_bar: int
    label: str


def sections(energy: FloatArray, phrase_offset: int, bars_per_phrase: int = 8) -> list[Section]:
    """Découpe en phrases et étiquette selon l'énergie : intro, couplet, refrain/drop, break,
    outro. Heuristique simple mais déterministe, suffisante pour placer les transitions."""
    n = len(energy)
    if n == 0:
        return []
    bounds = sorted({0, *range(phrase_offset % bars_per_phrase, n, bars_per_phrase), n})
    phrases = [(a, b) for a, b in itertools.pairwise(bounds) if b > a]
    levels = np.array([float(np.mean(energy[a:b])) for a, b in phrases])
    high = float(np.percentile(levels, 70)) if len(levels) else 1.0
    low = float(np.percentile(levels, 30)) if len(levels) else 0.0
    peak = float(np.max(levels)) if len(levels) else 1.0
    first_strong = next((i for i, v in enumerate(levels) if v >= high), len(levels))
    last_strong = max((i for i, v in enumerate(levels) if v >= high), default=-1)
    # Une intro est au début, une outro à la fin : jamais au-delà de 35 % / avant 70 % du morceau.
    intro_limit = 0.35 * n
    outro_from = 0.7 * n

    out: list[Section] = []
    for i, ((a, b), level) in enumerate(zip(phrases, levels, strict=True)):
        if i < first_strong and level < high and a < intro_limit:
            label = "intro"
        elif i > last_strong and level < high and a >= outro_from:
            label = "outro"
        elif level >= max(high, 0.85 * peak):
            label = "drop"
        elif level <= low:
            label = "break"
        else:
            label = "verse"
        out.append(Section(a, b, label))
    return out


@dataclass(frozen=True)
class Cue:
    bar: int
    kind: str


def entry_cues(sects: list[Section]) -> list[Cue]:
    """Où faire entrer le morceau : début de grille, puis fin de l'intro (premier temps fort)."""
    cues = [Cue(0, "start")]
    intro_end = next((s.start_bar for s in sects if s.label != "intro"), None)
    if intro_end:
        cues.append(Cue(intro_end, "intro_end"))
    return cues


def exit_cues(sects: list[Section], n_bars: int, bars_per_phrase: int = 8) -> list[Cue]:
    """Où commencer à sortir : début de l'outro, sinon début de la dernière phrase."""
    cues: list[Cue] = []
    outro = [s for s in sects if s.label == "outro"]
    if outro:
        cues.append(Cue(outro[0].start_bar, "outro_start"))
    phrase_starts = [s.start_bar for s in sects]
    last_full = [b for b in phrase_starts if n_bars - b >= bars_per_phrase]
    if last_full:
        cues.append(Cue(last_full[-1], "last_phrase"))
    if not cues and n_bars > bars_per_phrase:
        cues.append(Cue(n_bars - bars_per_phrase, "last_phrase"))
    return cues


def is_mixable(
    *,
    beat_count: int,
    bpm: float,
    beat_cv: float,
    tempo_variation: float,
    downbeat_confidence: float,
) -> tuple[bool, list[str]]:
    """Un beatmatch n'a de sens que sur un beat clair et régulier. Sinon : fondu simple."""
    reasons: list[str] = []
    if beat_count < 64:
        reasons.append("trop peu de beats détectés")
    if not 60 <= bpm <= 200:
        reasons.append(f"tempo hors plage ({bpm:.1f} BPM)")
    if beat_cv > 0.08:
        reasons.append(f"beats irréguliers (CV {beat_cv:.2f})")
    # Jusqu'à 8 % de variation (batteur live), la correction de phase suit la grille réelle ;
    # au-delà (changement de tempo franc), pas de beatmatch.
    if tempo_variation > MAX_MIXABLE_TEMPO_VARIATION:
        reasons.append(f"tempo trop variable ({tempo_variation:.0%})")
    if downbeat_confidence < 0.5:
        reasons.append(f"premier temps incertain ({downbeat_confidence:.0%})")
    return not reasons, reasons
