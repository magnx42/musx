"""Attaques à haute résolution : recalage des beats de beat_this (trame de 20 ms) sur le pic
d'attaque réel. Utilisé par l'analyse et par le banc d'essai (mêmes définitions des deux côtés)."""

from __future__ import annotations

import numpy as np
from numpy.typing import NDArray

FloatArray = NDArray[np.float64]

# Fenêtre courte (~11 ms à 48 kHz) : on veut l'instant des attaques, pas la finesse spectrale.
N_FFT = 512
#: Pas d'analyse cible (~2 ms).
HOP_SECONDS = 0.002
#: Recherche du pic d'attaque autour du beat détecté.
REFINE_RADIUS_S = 0.04


def hop_for(sample_rate: int) -> int:
    return max(1, round(sample_rate * HOP_SECONDS))


def onset_strength(mono: NDArray[np.floating], sample_rate: int, chunk: int = 4096) -> FloatArray:
    """Flux spectral (log, demi-redressé, jusqu'à ~12 kHz) toutes les ~2 ms."""
    hop = hop_for(sample_rate)
    frames = 1 + (len(mono) - N_FFT) // hop
    if frames <= 2:
        return np.zeros(1)
    window = np.hanning(N_FFT)
    top = max(2, round(12000 * N_FFT / sample_rate))
    offsets = np.arange(N_FFT)[None, :]
    flux = np.zeros(frames)
    previous: FloatArray | None = None
    # Par blocs : un spectrogramme entier à 2 ms pèserait des centaines de Mo.
    for start in range(0, frames, chunk):
        idx = offsets + hop * np.arange(start, min(frames, start + chunk))[:, None]
        log = np.log1p(1000 * np.abs(np.fft.rfft(mono[idx] * window, axis=1))[:, 1:top])
        stacked = log if previous is None else np.vstack([previous, log])
        diff = np.maximum(0.0, np.diff(stacked, axis=0)).sum(axis=1)
        flux[start + (1 if previous is None else 0) : start + len(idx)] = diff
        previous = log[-1:]
    return flux


def onset_strength_near(
    mono: NDArray[np.floating],
    sample_rate: int,
    times: FloatArray,
    radius_s: float = REFINE_RADIUS_S,
) -> FloatArray:
    """Même flux qu'`onset_strength`, mais calculé seulement là où `refine` le lit (±40 ms
    autour de chaque beat) : ~6 fois moins de FFT, valeurs identiques aux mêmes trames ; ailleurs
    le tableau vaut 0 (jamais lu). Mêmes longueur et indices que le flux complet."""
    hop = hop_for(sample_rate)
    frames = 1 + (len(mono) - N_FFT) // hop
    if frames <= 2:
        return np.zeros(1)
    step = hop / sample_rate
    lag = N_FFT / sample_rate
    radius = max(1, int(radius_s / step))
    needed: set[int] = set()
    for t in times:
        c = round((float(t) - lag) / step)
        lo, hi = max(1, c - radius), min(frames - 1, c + radius)
        if hi > lo:
            # refine lit flux[k-1..k+1] pour k dans [lo, hi[ : indices lo-1 à hi.
            needed.update(range(max(1, lo - 1), hi + 1))
    flux = np.zeros(frames)
    if not needed:
        return flux
    idx = np.array(sorted(needed))
    # flux[j] compare les trames j-1 et j : on calcule le spectre de chacune une seule fois.
    rows = np.union1d(idx - 1, idx)
    window = np.hanning(N_FFT)
    top = max(2, round(12000 * N_FFT / sample_rate))
    offsets = np.arange(N_FFT)[None, :]
    log = np.empty((len(rows), top - 1))
    for start in range(0, len(rows), 4096):
        block = rows[start : start + 4096]
        frames_idx = offsets + hop * block[:, None]
        log[start : start + len(block)] = np.log1p(
            1000 * np.abs(np.fft.rfft(mono[frames_idx] * window, axis=1))[:, 1:top]
        )
    position = {int(r): i for i, r in enumerate(rows)}
    current = log[[position[int(j)] for j in idx]]
    previous = log[[position[int(j) - 1] for j in idx]]
    flux[idx] = np.maximum(0.0, current - previous).sum(axis=1)
    return flux


def refine(
    beats: FloatArray, flux: FloatArray, sample_rate: int, radius_s: float = REFINE_RADIUS_S
) -> FloatArray:
    """Recale chaque beat sur le pic d'attaque voisin, interpolation parabolique (~1 ms sur une
    frappe nette). Sans attaque nette (intro sans batterie), le beat bouge peu ou au hasard :
    le lissage de la grille (grid.smooth_beats) rejette ensuite ces aberrants."""
    step = hop_for(sample_rate) / sample_rate
    # Une attaque fait bondir le flux dès qu'elle entre dans la fenêtre : la trame k est datée
    # par la fin de sa fenêtre (k·pas + N_FFT), sinon tout est en avance d'une fenêtre.
    lag = N_FFT / sample_rate
    radius = max(1, int(radius_s / step))
    out = np.empty(len(beats))
    for n, t in enumerate(beats):
        c = round((float(t) - lag) / step)
        lo, hi = max(1, c - radius), min(len(flux) - 1, c + radius)
        if hi <= lo:
            out[n] = t
            continue
        k = lo + int(np.argmax(flux[lo:hi]))
        y0, y1, y2 = flux[k - 1], flux[k], flux[k + 1]
        denom = y0 - 2 * y1 + y2
        offset = 0.5 * (y0 - y2) / denom if denom != 0 else 0.0
        out[n] = (k + float(np.clip(offset, -0.5, 0.5))) * step + lag
    return out
