"""Grille rythmique : tempo, régularité, downbeats régularisés, phrases (fonctions pures).

beat_this donne de bons beats mais des downbeats parfois irréguliers (mesures de 1 à 3 temps
constatées sur 3 morceaux sur 5). On suppose une mesure à 4 temps et on choisit, par vote
majoritaire des downbeats détectés, lequel des 4 temps est le premier.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from numpy.typing import NDArray

FloatArray = NDArray[np.float64]

BEATS_PER_BAR = 4
#: Tolérance (s) pour rapprocher un downbeat détecté d'un beat.
DOWNBEAT_TOLERANCE_S = 0.07
#: Variation de tempo (p95 - p5) / médiane au-delà de laquelle le tempo est dit variable.
STABLE_TEMPO_MAX_VARIATION = 0.04
#: Fenêtre (en beats) du tempo local.
LOCAL_WINDOW_BEATS = 8


@dataclass
class Grid:
    bpm: float
    beats: FloatArray
    downbeats: FloatArray
    #: Index (0..3) du beat qui ouvre la mesure.
    downbeat_phase: int
    #: Part des downbeats détectés qui tombent sur la phase retenue (0..1).
    downbeat_confidence: float
    #: Régularité des intervalles entre beats (coefficient de variation).
    beat_cv: float
    tempo_stable: bool
    tempo_variation: float
    #: Tempo local : [(temps, bpm), …] par fenêtre de 8 beats.
    local_bpm: list[tuple[float, float]] = field(default_factory=list)


def local_tempo(beats: FloatArray, window: int = LOCAL_WINDOW_BEATS) -> list[tuple[float, float]]:
    out: list[tuple[float, float]] = []
    for start in range(0, len(beats) - window, window // 2):
        span = beats[start + window] - beats[start]
        if span > 0:
            out.append((float(beats[start]), 60.0 * window / float(span)))
    return out


def tempo_variation(local: list[tuple[float, float]]) -> float:
    if len(local) < 3:
        return 0.0
    values = np.array([bpm for _, bpm in local])
    median = float(np.median(values))
    return float((np.percentile(values, 95) - np.percentile(values, 5)) / median) if median else 0.0


def downbeat_phase(beats: FloatArray, detected: FloatArray) -> tuple[int, float]:
    """Phase (0..3) et confiance : vote des downbeats détectés pour chaque phase possible."""
    if len(detected) == 0 or len(beats) < BEATS_PER_BAR:
        return 0, 0.0
    scores: list[int] = []
    for phase in range(BEATS_PER_BAR):
        candidates = beats[phase::BEATS_PER_BAR]
        idx = np.clip(np.searchsorted(candidates, detected), 1, len(candidates) - 1)
        nearest = np.minimum(
            np.abs(candidates[idx] - detected), np.abs(candidates[idx - 1] - detected)
        )
        scores.append(int(np.sum(nearest <= DOWNBEAT_TOLERANCE_S)))
    best = int(np.argmax(scores))
    return best, scores[best] / len(detected)


def repair_beats(beats: FloatArray) -> FloatArray:
    """Comble les beats manqués (passages sans batterie) et retire les doubles détections.

    Indispensable : un seul beat manquant décalerait la phase des 4 temps pour tout le reste du
    morceau (constaté sur « Jet Ski » : confiance des downbeats 37 %, tempo jugé variable).
    """
    if len(beats) < 8:
        return beats
    period = float(np.median(np.diff(beats)))
    repaired: list[float] = [float(beats[0])]
    for t in beats[1:]:
        gap = float(t) - repaired[-1]
        ratio = gap / period
        if ratio < 0.5:
            continue  # double détection : on garde le premier
        steps = round(ratio)
        if steps >= 2 and abs(ratio - steps) < 0.25 * steps:
            # Trou d'un nombre entier de beats : on intercale des beats réguliers.
            step = gap / steps
            for _ in range(steps - 1):
                repaired.append(repaired[-1] + step)
        repaired.append(float(t))
    return np.array(repaired)


#: Demi-fenêtre (en beats) de la régression locale qui lisse la grille.
SMOOTH_HALF_WINDOW = 16
#: Au-delà de cette fraction de période, un beat est aberrant (contretemps, fausse détection).
OUTLIER_FRACTION = 0.12


def _robust_fit(x: FloatArray, y: FloatArray, period: float, at: float) -> float:
    """Valeur en `at` d'une courbe ajustée sur (x, y) : Theil-Sen (robuste jusqu'à ~29 %
    d'aberrants) pour écarter les beats aberrants, puis parabole aux moindres carrés sur les
    autres (un tempo qui accélère courbe la grille : sensible en bord de morceau)."""
    i, j = np.triu_indices(len(x), k=1)
    slope = float(np.median((y[j] - y[i]) / (x[j] - x[i])))
    intercept = float(np.median(y - slope * x))
    inliers = np.abs(y - (intercept + slope * x)) <= OUTLIER_FRACTION * period
    if int(np.sum(inliers)) >= 8:
        return float(np.polyval(np.polyfit(x[inliers] - at, y[inliers], 2), 0.0))
    return intercept + slope * at


def smooth_beats(beats: FloatArray, half_window: int = SMOOTH_HALF_WINDOW) -> FloatArray:
    """Recale chaque beat sur une droite ajustée sur ses voisins (±16 beats).

    beat_this donne des beats arrondis à sa trame de 20 ms et se cale parfois quelques temps sur
    les contretemps (constaté au banc : 7 beats décalés de +240 ms dans l'intro de « One More
    Time »). Le moteur suit la grille pour garder B en phase : ces défauts devenaient des sauts
    de phase de 200 ms. La grille lissée suit un tempo qui varie (batteur live) mais rejette les
    aberrants ; précision de quelques ms.
    """
    n = len(beats)
    if n < 8:
        return beats
    period = float(np.median(np.diff(beats)))
    index = np.arange(n, dtype=np.float64)
    out = np.empty(n)
    for k in range(n):
        lo = max(0, min(k - half_window, n - 2 * half_window - 1))
        hi = min(n, lo + 2 * half_window + 1)
        out[k] = _robust_fit(index[lo:hi], beats[lo:hi], period, float(k))
    return out


def fit_grid(beats: FloatArray, detected_downbeats: FloatArray) -> Grid:
    raw = repair_beats(np.asarray(beats, dtype=np.float64))
    beats = smooth_beats(raw)
    detected = np.asarray(detected_downbeats, dtype=np.float64)
    if len(beats) < 2 * BEATS_PER_BAR:
        return Grid(
            bpm=0.0,
            beats=beats,
            downbeats=detected,
            downbeat_phase=0,
            downbeat_confidence=0.0,
            beat_cv=1.0,
            tempo_stable=False,
            tempo_variation=1.0,
        )
    # Régularité mesurée sur les beats détectés (avant lissage) : c'est la fiabilité du détecteur.
    ibi = np.diff(raw)
    beat_cv = float(np.std(ibi) / np.mean(ibi))
    local = local_tempo(beats)
    variation = tempo_variation(local)
    # Tempo global : pente de la régression temps ~ index (robuste au bruit de chaque beat).
    index = np.arange(len(beats))
    period = float(np.polyfit(index, beats, 1)[0])
    phase, confidence = downbeat_phase(beats, detected)
    return Grid(
        bpm=60.0 / period if period > 0 else 0.0,
        beats=beats,
        downbeats=beats[phase::BEATS_PER_BAR],
        downbeat_phase=phase,
        downbeat_confidence=confidence,
        beat_cv=beat_cv,
        tempo_stable=variation <= STABLE_TEMPO_MAX_VARIATION,
        tempo_variation=variation,
        local_bpm=local,
    )


def phrase_offset(bar_energy: FloatArray, bars_per_phrase: int = 8) -> int:
    """Décalage (en mesures) des phrases : celui qui place les plus forts changements d'énergie
    sur des débuts de phrase (les morceaux ne commencent pas toujours sur un début de phrase)."""
    if len(bar_energy) < bars_per_phrase * 2:
        return 0
    change = np.abs(np.diff(bar_energy, prepend=bar_energy[0]))
    scores = [float(np.sum(change[offset::bars_per_phrase])) for offset in range(bars_per_phrase)]
    return int(np.argmax(scores))


def phrase_starts(downbeats: FloatArray, offset: int, bars: int) -> list[float]:
    return [float(t) for t in downbeats[offset % bars :: bars]]
