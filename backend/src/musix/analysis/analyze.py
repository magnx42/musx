"""Analyse complète d'un morceau → JSON versionné (`ANALYSIS_VERSION`).

Choix (D-023) : beats et downbeats par beat_this (tempo plus juste que RhythmExtractor2013 sur le
jeu de test), régularisés en grille 4/4 ; tonalité, loudness EBU R128, true peak et énergie par
essentia / numpy. Analyse CPU, ~5-12 s par morceau.
"""

from __future__ import annotations

import itertools
import logging
import threading
from functools import cache
from pathlib import Path
from typing import TYPE_CHECKING, Any

import numpy as np
from numpy.typing import NDArray

from musix.analysis.grid import Grid, fit_grid, phrase_offset, phrase_starts
from musix.analysis.harmony import camelot
from musix.analysis.onsets import onset_strength_near, refine
from musix.analysis.structure import (
    entry_cues,
    exit_cues,
    is_mixable,
    normalization_gain,
    normalize_0_1,
    sections,
)

if TYPE_CHECKING:
    from beat_this.inference import Audio2Beats

log = logging.getLogger("musix.analysis")

#: À incrémenter dès que l'algorithme change : permet la ré-analyse ciblée de la bibliothèque.
ANALYSIS_VERSION = 4  # v2 : forme d onde ; v3 : tempo variable ≤ 8 % mixable ; v4 : grille lissée

FloatArray = NDArray[np.float64]
_model_lock = threading.Lock()


@cache
def _beat_model() -> Audio2Beats:
    import os

    import torch
    from beat_this.inference import Audio2Beats  # import lourd (torch) : seulement au besoin

    # La moitié des cœurs : l'analyse tourne en fond et ne doit jamais affamer un téléchargement
    # lancé par l'utilisateur (avec tous les cœurs, yt-dlp passait de 5 à 13 s, mesuré).
    torch.set_num_threads(max(1, (os.cpu_count() or 2) // 2))
    # Image Docker : modèle inclus (MUSIX_BEAT_CHECKPOINT). Ailleurs : « final0 », téléchargé au
    # premier usage dans le cache de torch.
    checkpoint = os.environ.get("MUSIX_BEAT_CHECKPOINT")
    if not checkpoint or not Path(checkpoint).is_file():
        checkpoint = "final0"
    return Audio2Beats(checkpoint_path=checkpoint, device="cpu", dbn=False)


def _load(path: Path) -> tuple[NDArray[np.float32], int]:
    import essentia.standard as es

    stereo, sample_rate, *_ = es.AudioLoader(filename=str(path))()
    return np.asarray(stereo, dtype=np.float32), int(sample_rate)


def _beats(mono: NDArray[np.float32], sample_rate: int) -> tuple[FloatArray, FloatArray]:
    with _model_lock:  # le modèle n'est pas réentrant
        beats, downbeats = _beat_model()(mono, sample_rate)
    return np.asarray(beats, dtype=np.float64), np.asarray(downbeats, dtype=np.float64)


def _key(mono44: NDArray[np.float32]) -> tuple[str, str, float]:
    import essentia.standard as es

    key, scale, strength = es.KeyExtractor(profileType="edma")(mono44)
    return str(key), str(scale), float(strength)


def _loudness(stereo: NDArray[np.float32], sample_rate: int) -> tuple[float, float]:
    import essentia.standard as es

    _, _, integrated, _ = es.LoudnessEBUR128(sampleRate=sample_rate)(stereo)
    return float(integrated), true_peak_db(stereo, sample_rate)


def true_peak_db(stereo: NDArray[np.float32], sample_rate: int) -> float:
    """Pic réel (BS.1770) : suréchantillonnage par 4 (soxr) en qualité maximale. Mêmes valeurs
    que TruePeakDetector d'essentia sur la musique (écart ≤ 0,001 dB sur 8 morceaux), plus juste
    sur des attaques sèches, et 15 fois plus rapide : 0,7 s contre 10-19 s (D-042)."""
    import soxr

    up = soxr.resample(stereo.astype(np.float64), sample_rate, sample_rate * 4, quality="VHQ")
    peak = max(float(np.max(np.abs(up))), float(np.max(np.abs(stereo))))
    return float(20 * np.log10(max(peak, 1e-9)))


def _bar_bands(
    mono: NDArray[np.float32], sample_rate: int, downbeats: FloatArray
) -> dict[str, FloatArray]:
    """Énergie par mesure (dB) : globale, graves (< 200 Hz), médiums (300 Hz-3 kHz, la voix),
    aigus (> 4 kHz). Les graves servent au bass swap, les médiums à éviter deux voix ensemble."""
    edges = [*downbeats.tolist(), len(mono) / sample_rate]
    out: dict[str, list[float]] = {"energy": [], "low": [], "mid": [], "high": []}
    for start, end in itertools.pairwise(edges):
        a, b = int(start * sample_rate), int(end * sample_rate)
        segment = mono[a:b].astype(np.float64)
        if len(segment) < 256:
            for values in out.values():
                values.append(-120.0)
            continue
        spectrum = np.abs(np.fft.rfft(segment * np.hanning(len(segment)))) ** 2
        freqs = np.fft.rfftfreq(len(segment), 1 / sample_rate)

        n = len(segment)

        def band_db(
            lo: float,
            hi: float,
            spectrum: NDArray[np.float64] = spectrum,
            freqs: NDArray[np.float64] = freqs,
            n: int = n,
        ) -> float:
            mask = (freqs >= lo) & (freqs < hi)
            return float(10 * np.log10(np.sum(spectrum[mask]) / n + 1e-12))

        out["energy"].append(float(20 * np.log10(np.sqrt(np.mean(segment**2)) + 1e-9)))
        out["low"].append(band_db(20, 200))
        out["mid"].append(band_db(300, 3000))
        out["high"].append(band_db(4000, 16000))
    return {name: np.array(values) for name, values in out.items()}


WAVEFORM_BINS = 1200


def waveform(mono: NDArray[np.float32], bins: int = WAVEFORM_BINS) -> list[float]:
    """Crêtes absolues par tranche (0..1), pour dessiner la forme d'onde sans décoder le fichier
    côté client (mémoire mobile)."""
    if len(mono) == 0:
        return []
    usable = len(mono) - len(mono) % bins
    peaks = np.abs(mono[:usable]).reshape(bins, -1).max(axis=1) if usable else np.abs(mono)
    top = float(np.max(peaks)) or 1.0
    return [round(float(v) / top, 3) for v in peaks]


def _round(values: Any, digits: int = 3) -> list[float]:
    return [round(float(v), digits) for v in values]


def analyze_file(path: Path) -> dict[str, Any]:
    stereo, sample_rate = _load(path)
    mono = stereo.mean(axis=1).astype(np.float32)
    duration = len(mono) / sample_rate

    beats, detected_downbeats = _beats(mono, sample_rate)
    # Beats recalés sur les attaques (trame de 20 ms de beat_this → ~1 ms), puis grille lissée.
    beats = refine(beats, onset_strength_near(mono, sample_rate, beats), sample_rate)
    grid: Grid = fit_grid(beats, detected_downbeats)

    import essentia.standard as es

    mono44 = (
        mono
        if sample_rate == 44100
        else es.Resample(inputSampleRate=sample_rate, outputSampleRate=44100)(mono)
    )
    key, scale, key_strength = _key(mono44)
    integrated, true_peak = _loudness(stereo, sample_rate)

    bands_db = _bar_bands(mono, sample_rate, grid.downbeats)
    energy = normalize_0_1(bands_db["energy"])
    offset = phrase_offset(energy)
    sects = sections(energy, offset)
    n_bars = len(grid.downbeats)
    mixable, reasons = is_mixable(
        beat_count=len(grid.beats),
        bpm=grid.bpm,
        beat_cv=grid.beat_cv,
        tempo_variation=grid.tempo_variation,
        downbeat_confidence=grid.downbeat_confidence,
    )

    def bar_time(bar: int) -> float:
        return float(grid.downbeats[min(bar, n_bars - 1)]) if n_bars else 0.0

    return {
        "version": ANALYSIS_VERSION,
        "duration": round(duration, 3),
        "bpm": round(grid.bpm, 2),
        "beat_cv": round(grid.beat_cv, 4),
        "tempo_stable": grid.tempo_stable,
        "tempo_variation": round(grid.tempo_variation, 4),
        "local_bpm": [[round(t, 2), round(b, 2)] for t, b in grid.local_bpm],
        "beats": _round(grid.beats),
        "downbeats": _round(grid.downbeats),
        "downbeat_phase": grid.downbeat_phase,
        "downbeat_confidence": round(grid.downbeat_confidence, 3),
        "phrase_offset": offset,
        "phrases": {str(n): _round(phrase_starts(grid.downbeats, offset, n)) for n in (8, 16, 32)},
        "key": f"{key} {scale}",
        "camelot": camelot(key, scale),
        "key_strength": round(key_strength, 3),
        "loudness": {
            "integrated_lufs": round(integrated, 2),
            "true_peak_db": round(true_peak, 2),
            "gain_db": normalization_gain(integrated, true_peak),
        },
        "bars": {
            "energy": _round(energy),
            "low": _round(normalize_0_1(bands_db["low"])),
            "mid": _round(normalize_0_1(bands_db["mid"])),
            "high": _round(normalize_0_1(bands_db["high"])),
        },
        "sections": [
            {
                "label": s.label,
                "start_bar": s.start_bar,
                "end_bar": s.end_bar,
                "start": round(bar_time(s.start_bar), 3),
            }
            for s in sects
        ],
        "cues": {
            "entries": [
                {"bar": c.bar, "kind": c.kind, "time": round(bar_time(c.bar), 3)}
                for c in entry_cues(sects)
            ],
            "exits": [
                {"bar": c.bar, "kind": c.kind, "time": round(bar_time(c.bar), 3)}
                for c in exit_cues(sects, n_bars)
            ],
        },
        "mixable": mixable,
        "not_mixable_reasons": reasons,
        "waveform": waveform(mono),
    }
