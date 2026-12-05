"""Métriques objectives des transitions rendues par `bench/render.mjs`, et rapport REPORT.md.

    uv run --project backend python bench/metrics.py [test-renders]

Mesures (sur les fichiers rendus par le vrai moteur, pas sur le plan) :
- alignement des beats : beats RE-DÉTECTÉS (beat_this) sur les decks A et B isolés, recalés sur
  le pic d'attaque (flux spectral, pas de 2 ms), écart de chaque beat de B au beat de A le plus
  proche pendant le chevauchement ; bruit de mesure = régularité des beats de A seul avant ;
- loudness : LUFS court terme (EBU R128, fenêtre 3 s) ; « creux / bosse » = dépassement hors de
  la plage [A seul juste avant, B seul juste après] pendant la transition ;
- true peak (×4) de la sortie finale ; plus long silence (< -60 dBFS) autour de la transition.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

import essentia.standard as es
import numpy as np

from musix.analysis.onsets import onset_strength, refine

TARGET_BEAT_MEDIAN_MS = 15.0
TARGET_BEAT_MAX_MS = 30.0
TARGET_LOUDNESS_DB = 1.5
TARGET_TRUE_PEAK_DB = -1.0
TARGET_SILENCE_MS = 50.0

_model: Any = None


def beat_model() -> Any:
    global _model
    if _model is None:
        from beat_this.inference import Audio2Beats

        _model = Audio2Beats(checkpoint_path="final0", device="cpu", dbn=False)
    return _model


def load(path: Path) -> tuple[np.ndarray, int]:
    audio, rate, *_ = es.AudioLoader(filename=str(path))()
    return np.asarray(audio, dtype=np.float32), int(rate)


def detect_beats(mono: np.ndarray, rate: int) -> np.ndarray:
    if float(np.max(np.abs(mono))) < 1e-4:
        return np.array([])
    beats, _ = beat_model()(mono, rate)
    return np.asarray(beats)


def jitter_ms(beats: np.ndarray) -> float | None:
    """Bruit de mesure : écart des beats à une droite (tempo localement constant)."""
    if len(beats) < 6:
        return None
    x = np.arange(len(beats))
    fit = np.polyval(np.polyfit(x, beats, 1), x)
    return float(np.median(np.abs(beats - fit)) * 1000)


def nearest(targets: np.ndarray, t: float) -> float:
    i = int(np.clip(np.searchsorted(targets, t), 1, len(targets) - 1))
    return float(targets[i] if abs(targets[i] - t) < abs(targets[i - 1] - t) else targets[i - 1])


def beat_alignment(meta: dict[str, Any], folder: Path) -> dict[str, Any] | None:
    plan, t0 = meta["plan"], meta["t0_in_recording"]
    if not plan["beatmatch"] or t0 is None:
        return None
    a_mono, rate = load(folder / f"deck{meta['decks']['a']}.wav")
    b_mono, _ = load(folder / f"deck{meta['decks']['b']}.wav")
    a_sig = a_mono[:, 0] if a_mono.ndim > 1 else a_mono
    b_sig = b_mono[:, 0] if b_mono.ndim > 1 else b_mono
    a_beats = refine(detect_beats(a_sig, rate), onset_strength(a_sig, rate), rate)
    b_beats = refine(detect_beats(b_sig, rate), onset_strength(b_sig, rate), rate)
    if len(a_beats) < 4 or len(b_beats) < 4:
        return {"error": "pas assez de beats re-détectés"}
    # B plus rapide que A (multiple 0.5) : ses beats tombent aussi entre ceux de A.
    targets = a_beats
    if plan.get("beat_multiple", 1.0) < 1:
        targets = np.sort(np.concatenate([a_beats, (a_beats[:-1] + a_beats[1:]) / 2]))
    start, end = t0, t0 + plan["duration"]
    window = b_beats[(b_beats >= start) & (b_beats <= end) & (b_beats <= a_beats[-1])]
    errors = np.array([(t - nearest(targets, t)) * 1000 for t in window])
    # Bruit de mesure : régularité des beats de A seul, à vitesse 1, avant la transition.
    noise = jitter_ms(a_beats[(a_beats < t0) & (a_beats > t0 - 12)])
    if len(errors) == 0:
        return {"error": "aucun beat de B dans le chevauchement"}
    return {
        "count": len(errors),
        "median_ms": float(np.median(np.abs(errors))),
        "max_ms": float(np.max(np.abs(errors))),
        "mean_signed_ms": float(np.mean(errors)),
        "detector_noise_ms": noise,
    }


def loudness(meta: dict[str, Any], master: np.ndarray, rate: int) -> dict[str, Any]:
    t0, d = meta["t0_in_recording"], meta["plan"]["duration"]
    _, short_term, _, _ = es.LoudnessEBUR128(sampleRate=rate, hopSize=0.1, startAtZero=True)(master)
    st = np.asarray(short_term)
    times = np.arange(len(st)) * 0.1
    def level(a: float, b: float) -> float:
        sel = st[(times >= a) & (times <= b) & (st > -70)]
        return float(np.median(sel)) if len(sel) else float("nan")
    # Niveaux adjacents : la fenêtre court terme (3 s) qui se termine à T0 ne contient que A ;
    # celle qui commence à la fin de la transition ne contient que B. Le creux / la bosse mesurent
    # donc ce que la transition elle-même ajoute ou retire, pas la structure des morceaux.
    pre = level(t0 - 0.5, t0)
    post = level(t0 + d + 3, t0 + d + 3.5)
    during = st[(times > t0) & (times < t0 + d + 3) & (st > -70)]
    lo, hi = min(pre, post), max(pre, post)
    dip = float(lo - np.min(during)) if len(during) else 0.0
    bump = float(np.max(during) - hi) if len(during) else 0.0
    return {"pre_lufs": pre, "post_lufs": post, "dip_db": max(0.0, dip), "bump_db": max(0.0, bump)}


def true_peak(meta: dict[str, Any], master: np.ndarray, rate: int) -> float:
    t0, d = meta["t0_in_recording"], meta["plan"]["duration"]
    a, b = int(max(0, t0 - 2) * rate), int((t0 + d + 2) * rate)
    detector = es.TruePeakDetector(sampleRate=rate, version=4)
    peak = max(float(np.max(detector(np.ascontiguousarray(master[a:b, ch]))[1])) for ch in range(2))
    return float(20 * np.log10(max(peak, 1e-9)))


def longest_silence_ms(meta: dict[str, Any], master: np.ndarray, rate: int) -> float:
    t0, d = meta["t0_in_recording"], meta["plan"]["duration"]
    a, b = int(max(0, t0 - 1) * rate), int((t0 + d + 1) * rate)
    mono = master[a:b].mean(axis=1)
    frame = rate // 100
    n = len(mono) // frame
    rms = np.sqrt(np.mean(mono[: n * frame].reshape(n, frame) ** 2, axis=1))
    silent = 20 * np.log10(rms + 1e-12) < -60
    longest = run = 0
    for s in silent:
        run = run + 1 if s else 0
        longest = max(longest, run)
    return longest * 10.0


def evaluate(folder: Path) -> dict[str, Any]:
    meta = json.loads((folder / "meta.json").read_text())
    result: dict[str, Any] = {"id": meta["id"], "meta": meta}
    if meta["t0_in_recording"] is None:
        result["verdict"] = "À REVOIR"
        result["problems"] = ["transition non déclenchée pendant l'enregistrement"]
        return result
    master, rate = load(folder / "master.wav")
    result["beats"] = beat_alignment(meta, folder)
    result["loudness"] = loudness(meta, master, rate)
    result["true_peak_db"] = true_peak(meta, master, rate)
    result["silence_ms"] = longest_silence_ms(meta, master, rate)
    phase = [abs(s["phaseErrorMs"]) for s in meta["phase_samples"]]
    result["engine_phase"] = (
        {"median_ms": float(np.median(phase)), "max_ms": float(np.max(phase))} if phase else None
    )
    problems: list[str] = []
    beats = result["beats"]
    if beats and "error" not in beats:
        if beats["median_ms"] >= TARGET_BEAT_MEDIAN_MS:
            problems.append(f"alignement médian {beats['median_ms']:.1f} ms ≥ {TARGET_BEAT_MEDIAN_MS:g}")
        if beats["max_ms"] >= TARGET_BEAT_MAX_MS:
            problems.append(f"alignement max {beats['max_ms']:.1f} ms ≥ {TARGET_BEAT_MAX_MS:g}")
    elif beats:
        problems.append(beats["error"])
    loud = result["loudness"]
    if loud["dip_db"] > TARGET_LOUDNESS_DB:
        problems.append(f"creux de {loud['dip_db']:.1f} dB")
    if loud["bump_db"] > TARGET_LOUDNESS_DB:
        problems.append(f"bosse de {loud['bump_db']:.1f} dB")
    if result["true_peak_db"] >= TARGET_TRUE_PEAK_DB:
        problems.append(f"true peak {result['true_peak_db']:+.1f} dBTP")
    if result["silence_ms"] > TARGET_SILENCE_MS:
        problems.append(f"silence de {result['silence_ms']:.0f} ms")
    result["problems"] = problems
    result["verdict"] = "OK" if not problems else "À REVOIR"
    return result


def main() -> None:
    root = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).parent.parent / "test-renders")
    results = [evaluate(f) for f in sorted(p for p in root.iterdir() if (p / "meta.json").is_file())]
    (root / "metrics.json").write_text(json.dumps(results, indent=1, default=float))
    for r in results:
        m = r["meta"]
        beats = r.get("beats") or {}
        print(
            f"{r['id'][:44]:44} {m['plan']['type']:12} "
            f"beats {beats.get('median_ms', float('nan')):5.1f}/{beats.get('max_ms', float('nan')):5.1f} ms "
            f"(bruit {beats.get('detector_noise_ms') or float('nan'):4.1f}) "
            f"creux {r.get('loudness', {}).get('dip_db', float('nan')):4.1f} bosse {r.get('loudness', {}).get('bump_db', float('nan')):4.1f} dB "
            f"TP {r.get('true_peak_db', float('nan')):+5.1f} silence {r.get('silence_ms', float('nan')):4.0f} ms → {r['verdict']} {'; '.join(r['problems'])}"
        )


if __name__ == "__main__":
    main()
