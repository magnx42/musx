"""Analyse accélérée sans perte (D-042) : mêmes résultats que les calculs d'origine."""

from __future__ import annotations

import numpy as np
import pytest

from musix.analysis.analyze import true_peak_db
from musix.analysis.onsets import onset_strength, onset_strength_near, refine

SR = 44100


def _clicks(seconds: float = 20.0, bpm: float = 124.0) -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(7)
    mono = (rng.standard_normal(int(SR * seconds)) * 0.01).astype(np.float32)
    beats = np.arange(0.5, seconds - 0.5, 60 / bpm)
    for t in beats:
        start = int(t * SR) + 37  # attaque un peu après le beat « détecté »
        mono[start : start + 400] += np.hanning(800)[:400].astype(np.float32)
    return mono, beats


def test_flux_near_beats_matches_full_flux_where_refine_reads() -> None:
    mono, beats = _clicks()
    full = onset_strength(mono, SR)
    near = onset_strength_near(mono, SR, beats)
    assert near.shape == full.shape
    read = np.nonzero(near)[0]
    assert len(read) > 0
    np.testing.assert_allclose(near[read], full[read], rtol=1e-12)
    np.testing.assert_array_equal(refine(beats, near, SR), refine(beats, full, SR))


def test_true_peak_sees_inter_sample_peaks() -> None:
    # Sinus à fs/4 déphasé de 45° : échantillons à ±0,707, vrai pic de l'onde à 1,0 (0 dBTP).
    n = np.arange(SR * 2)
    fade = np.ones(len(n))
    ramp = np.hanning(2 * 4410)  # 0,1 s de fondu : un début brutal ferait sonner le filtre
    fade[:4410], fade[-4410:] = ramp[:4410], ramp[4410:]
    sine = (np.sin(2 * np.pi * n / 4 + np.pi / 4) * fade).astype(np.float32)
    stereo = np.stack([sine, sine * 0.5], axis=1)
    assert 20 * np.log10(np.max(np.abs(sine))) == pytest.approx(-3.01, abs=0.01)
    assert true_peak_db(stereo, SR) == pytest.approx(0.0, abs=0.05)


def test_true_peak_at_least_as_accurate_as_essentia() -> None:
    """Référence : suréchantillonnage par 16. soxr (par 4) doit en être au moins aussi proche
    qu'essentia (mesuré : 0,0001 dB contre 0,03 dB sur des clics secs ; égaux sur la musique)."""
    es = pytest.importorskip("essentia.standard")
    import soxr

    mono, _ = _clicks(seconds=8.0)
    stereo = np.stack([mono, np.roll(mono, 11) * 0.8], axis=1).astype(np.float32)
    up = soxr.resample(stereo.astype(np.float64), SR, SR * 16, quality="VHQ")
    ideal = 20 * np.log10(float(np.max(np.abs(up))))
    detector = es.TruePeakDetector(sampleRate=SR, version=4)
    essentia_db = 20 * np.log10(
        max(float(np.max(detector(np.ascontiguousarray(stereo[:, ch]))[1])) for ch in range(2))
    )
    ours = true_peak_db(stereo, SR)
    assert abs(ours - ideal) <= abs(essentia_db - ideal)
    assert ours == pytest.approx(ideal, abs=0.005)
