"""Logique d'analyse sur données synthétiques (tempo et premier temps connus)."""

from __future__ import annotations

import numpy as np
import pytest

from musix.analysis.grid import (
    downbeat_phase,
    fit_grid,
    phrase_offset,
    repair_beats,
    smooth_beats,
)
from musix.analysis.harmony import camelot, compatibility
from musix.analysis.onsets import onset_strength, refine
from musix.analysis.structure import (
    entry_cues,
    exit_cues,
    is_mixable,
    normalization_gain,
    sections,
)


def beat_train(bpm: float, count: int, start: float = 0.5, jitter_ms: float = 0.0) -> np.ndarray:
    rng = np.random.default_rng(42)
    period = 60.0 / bpm
    beats = start + period * np.arange(count)
    return beats + rng.normal(0, jitter_ms / 1000, count)


def test_fit_grid_recovers_tempo_and_downbeat_phase() -> None:
    beats = beat_train(124.0, 256, jitter_ms=5)
    detected = beats[2::4][:40]  # le premier temps est le 3e beat
    grid = fit_grid(beats, detected)
    assert grid.bpm == pytest.approx(124.0, abs=0.05)
    assert grid.downbeat_phase == 2
    assert grid.downbeat_confidence == pytest.approx(1.0)
    assert grid.tempo_stable
    # Grille lissée : à quelques ms des beats bruités (gigue de 5 ms).
    assert np.allclose(grid.downbeats[:3], beats[2:11:4], atol=0.008)


def test_downbeat_phase_majority_vote_tolerates_errors() -> None:
    beats = beat_train(100.0, 200)
    detected = np.concatenate([beats[1::4][:30], beats[0:12:4]])  # 30 justes, 3 faux
    phase, confidence = downbeat_phase(beats, detected)
    assert phase == 1
    assert confidence == pytest.approx(30 / 33)


def test_missing_beats_are_filled_and_phase_kept() -> None:
    beats = beat_train(120.0, 200)
    holed = np.delete(beats, [50, 51, 97])  # passage sans batterie : beats manqués
    repaired = repair_beats(holed)
    assert len(repaired) == len(beats)
    assert np.allclose(repaired, beats, atol=1e-6)
    grid = fit_grid(holed, beats[3::4])
    assert grid.downbeat_phase == 3
    assert grid.downbeat_confidence > 0.95


def test_double_detections_removed() -> None:
    beats = beat_train(90.0, 100)
    doubled = np.sort(np.concatenate([beats, beats[10:12] + 0.02]))
    assert len(repair_beats(doubled)) == len(beats)


def test_tempo_change_detected() -> None:
    first = beat_train(100.0, 128)
    second = first[-1] + 60 / 140 * np.arange(1, 129)
    grid = fit_grid(np.concatenate([first, second]), np.array([]))
    assert not grid.tempo_stable
    assert grid.tempo_variation > 0.2


def test_phrase_offset_follows_energy_changes() -> None:
    energy = np.array([0.3] * 3 + [0.9] * 8 + [0.4] * 8 + [0.9] * 8 + [0.3] * 5)
    assert phrase_offset(energy, 8) == 3


@pytest.mark.parametrize(
    ("key", "scale", "code"),
    [
        ("A", "minor", "8A"),
        ("C", "major", "8B"),
        ("F#", "minor", "11A"),
        ("Gb", "minor", "11A"),
        ("Bb", "major", "6B"),
        ("B", "minor", "10A"),
        ("Ab", "minor", "1A"),
    ],
)
def test_camelot(key: str, scale: str, code: str) -> None:
    assert camelot(key, scale) == code


def test_harmonic_compatibility() -> None:
    assert compatibility("8A", "8A") == "same"
    assert compatibility("8A", "9A") == "adjacent"
    assert compatibility("12A", "1A") == "adjacent"
    assert compatibility("8A", "8B") == "relative"
    assert compatibility("8A", "10A") == "boost"
    assert compatibility("8A", "9B") == "diagonal"
    assert compatibility("8A", "3B") == "clash"
    assert compatibility(None, "8A") == "unknown"


def test_normalization_gain_respects_true_peak() -> None:
    # Master moderne très fort : -9 LUFS, true peak +1.8 dBTP → baissé de 2,8 dB (crête -1 dBTP).
    assert normalization_gain(-9.0, 1.8) == -2.8
    # Master actuel à -8 LUFS, crêtes -2 dBTP : ramené à la cible de -11 LUFS.
    assert normalization_gain(-8.0, -2.0) == -3.0
    # Vieux master calme : -20 LUFS, crête -3 dBTP → remonté, mais plafonné à -1 dBTP.
    assert normalization_gain(-20.0, -3.0) == 2.0
    # Très calme et crêtes basses : +9 dB jusqu'à -11 LUFS.
    assert normalization_gain(-20.0, -10.0) == 9.0
    # Jamais plus de +12 dB.
    assert normalization_gain(-30.0, -20.0) == 12.0


def test_sections_and_cues() -> None:
    energy = np.array([0.2] * 8 + [0.5] * 8 + [0.95] * 8 + [0.5] * 8 + [0.3] * 8 + [0.95] * 8
                      + [0.6] * 8 + [0.2] * 8)  # fmt: skip
    sects = sections(energy, 0)
    labels = [s.label for s in sects]
    assert labels[0] == "intro"
    assert labels[-1] == "outro"
    assert "drop" in labels
    assert "break" in labels
    assert entry_cues(sects)[0].bar == 0
    exits = exit_cues(sects, len(energy))
    assert exits[0].kind == "outro_start"
    assert exits[0].bar == 56


def test_outro_never_in_middle_of_track() -> None:
    # Le dernier pic est au milieu : la suite ne doit pas être étiquetée « outro » avant 70 %.
    energy = np.array([0.9] * 24 + [0.5] * 40)
    sects = sections(energy, 0)
    outro_starts = [s.start_bar for s in sects if s.label == "outro"]
    assert all(b >= 0.7 * len(energy) for b in outro_starts)


def test_mixability() -> None:
    ok, reasons = is_mixable(
        beat_count=400, bpm=124, beat_cv=0.02, tempo_variation=0.01, downbeat_confidence=0.9
    )
    assert ok
    assert reasons == []
    ballad, why = is_mixable(
        beat_count=40, bpm=70, beat_cv=0.2, tempo_variation=0.3, downbeat_confidence=0.2
    )
    assert not ballad
    assert len(why) == 4


def test_waveform_peaks_normalized() -> None:
    from musix.analysis.analyze import waveform

    signal = np.concatenate([np.zeros(1000), np.full(1000, 0.5), np.full(1000, -1.0)]).astype(
        np.float32
    )
    peaks = waveform(signal, bins=3)
    assert peaks == [0.0, 0.5, 1.0]


def test_live_drummer_slight_tempo_drift_stays_mixable() -> None:
    ok, _ = is_mixable(
        beat_count=400, bpm=94, beat_cv=0.03, tempo_variation=0.063, downbeat_confidence=0.98
    )
    assert ok  # Back In Black : 6 % de dérive, suivie par la correction de phase
    clear_change, why = is_mixable(
        beat_count=400, bpm=144, beat_cv=0.05, tempo_variation=0.124, downbeat_confidence=0.6
    )
    assert not clear_change
    assert "tempo trop variable" in why[0]


def test_smoothing_removes_quantization_and_offbeat_runs() -> None:
    rng = np.random.default_rng(3)
    truth = 0.3 + np.arange(200) * 0.49
    detected = np.round(truth / 0.02) * 0.02  # trame de 20 ms de beat_this
    detected[60:67] += 0.245  # 7 beats calés sur les contretemps
    detected += rng.normal(0, 0.003, len(detected))
    smoothed = smooth_beats(repair_beats(detected))
    assert len(smoothed) == len(truth)
    error_ms = np.abs(smoothed - truth) * 1000
    assert float(np.max(error_ms)) < 8.0
    assert float(np.median(error_ms)) < 2.5


def test_smoothing_follows_a_live_tempo_drift() -> None:
    # Batteur qui accélère de 6 % sur le morceau : la grille suit sans retard.
    periods = np.linspace(0.5, 0.5 / 1.06, 400)
    truth = 0.2 + np.concatenate([[0.0], np.cumsum(periods[:-1])])
    # Beats déjà recalés sur les attaques (onsets.refine) : bruit de ~3 ms, pas de trame.
    detected = truth + np.random.default_rng(5).normal(0, 0.003, len(truth))
    smoothed = smooth_beats(repair_beats(detected))
    assert float(np.max(np.abs(smoothed - truth))) * 1000 < 4.0


def test_refine_snaps_beats_to_attacks() -> None:
    rate = 48000
    clicks = np.array([0.5 + i * 0.5 for i in range(8)])
    mono = np.zeros(int(5 * rate))
    rng = np.random.default_rng(0)
    for t in clicks:  # frappe : bruit bref et décroissant
        i = int(t * rate)
        mono[i : i + 2400] += rng.normal(0, 0.5, 2400) * np.exp(-np.arange(2400) / 300)
    coarse = np.round((clicks + 0.013) / 0.02) * 0.02  # beat_this : décalé et arrondi à 20 ms
    refined = refine(coarse, onset_strength(mono, rate), rate)
    assert float(np.max(np.abs(refined - clicks))) * 1000 < 4.0
