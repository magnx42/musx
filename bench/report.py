"""Rapport du banc d'essai : test-renders/REPORT.md + fichiers d'écoute pour /debug/transitions.

    uv run --project backend python bench/report.py [test-renders] [--data .dev-data]
                                                    [--before ancien/metrics.json]

- Lit `metrics.json` (bench/metrics.py) et la base (BPM vs références).
- Convertit chaque rendu en AAC (écoute dans l'app) dans `<data>/media/bench/` et écrit
  `<data>/bench/index.json` (liste + métriques), servi à la page /debug/transitions.
"""

from __future__ import annotations

import json
import shutil
import sqlite3
import subprocess
import sys
import unicodedata
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parent.parent


def norm(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", text.casefold()) if c.isalnum())


def fmt(value: Any, spec: str = ".1f", unit: str = "") -> str:
    if value is None or (isinstance(value, float) and value != value):
        return "—"
    return f"{value:{spec}}{unit}"


def bpm_table(db_path: Path) -> tuple[list[str], int, int]:
    spec = yaml.safe_load((ROOT / "bench/tracks.yaml").read_text())["tracks"]
    db = sqlite3.connect(db_path)
    rows = db.execute(
        "select t.title, t.artist, t.bpm, t.camelot, t.lufs, t.gain_db, a.data "
        "from tracks t join track_analyses a on a.track_id = t.id order by t.title"
    ).fetchall()
    lines = [
        "| Morceau | Catégorie | BPM détecté | Référence | Écart | Camelot | LUFS | Gain | True peak | Mixable |",
        "|---|---|---:|---:|---|---|---:|---:|---:|---|",
    ]
    checked = ok = 0
    for title, artist, bpm, camelot, lufs, gain, data in rows:
        d = json.loads(data)
        main = norm(artist.split(",")[0])
        item = next(
            (s for s in spec if norm(title.split("(")[0]) in norm(s["query"]) and main in norm(s["query"])),
            {},
        )
        ref = item.get("reference_bpm")
        verdict = ""
        if ref:
            checked += 1
            deviation = (bpm - ref) / ref
            if abs(deviation) < 0.02:
                ok += 1
                verdict = f"OK ({deviation:+.1%})"
            else:
                verdict = f"**{deviation:+.0%}**"
        reasons = ", ".join(d.get("not_mixable_reasons", []))
        lines.append(
            f"| {title} · {artist.split(',')[0]} | {item.get('category', '—')} | {bpm:.2f} | "
            f"{ref or '—'} | {verdict or '—'} | {camelot or '?'} | {lufs:.1f} | {gain:+.1f} dB | "
            f"{d['loudness']['true_peak_db']:+.1f} dBTP | {'oui' if d['mixable'] else 'non : ' + reasons} |"
        )
    return lines, checked, ok


def to_listening_files(results: list[dict[str, Any]], renders: Path, data: Path) -> None:
    out = data / "media" / "bench"
    out.mkdir(parents=True, exist_ok=True)
    index = []
    for r in results:
        src = renders / r["id"] / "master.wav"
        dst = out / f"{r['id']}.m4a"
        if src.is_file():
            subprocess.run(  # noqa: S603 - arguments en liste, chemins maîtrisés
                [shutil.which("ffmpeg") or "ffmpeg", "-nostdin", "-loglevel", "error", "-y",
                 "-i", str(src), "-c:a", "aac", "-b:a", "256k", str(dst)],
                check=True,
            )  # fmt: skip
        m = r["meta"]
        index.append(
            {
                "id": r["id"],
                "audio_url": f"/media/bench/{r['id']}.m4a",
                "a": m["a"],
                "b": m["b"],
                "plan": {k: m["plan"][k] for k in ("type", "beatmatch", "tempo_ratio", "bars", "duration", "harmonic", "reasons")},
                "t0": m["t0_in_recording"],
                "trigger_late_ms": m["trigger_late_ms"],
                "beats": r.get("beats"),
                "engine_phase": r.get("engine_phase"),
                "loudness": r.get("loudness"),
                "true_peak_db": r.get("true_peak_db"),
                "silence_ms": r.get("silence_ms"),
                "verdict": r["verdict"],
                "problems": r["problems"],
            }
        )
    (data / "bench").mkdir(parents=True, exist_ok=True)
    (data / "bench" / "index.json").write_text(json.dumps(index, indent=1, default=float))


def summary(results: list[dict[str, Any]]) -> dict[str, Any]:
    """Chiffres globaux d'un passage du banc (pour la comparaison avant / après)."""
    beat = [r["beats"] for r in results if r.get("beats") and "error" not in r["beats"]]
    med = sorted(x["median_ms"] for x in beat)
    mx = sorted(x["max_ms"] for x in beat)
    loud = [r.get("loudness") or {} for r in results]
    dips = [max(x.get("dip_db", 0.0), x.get("bump_db", 0.0)) for x in loud]
    return {
        "ok": sum(1 for r in results if r["verdict"] == "OK"),
        "total": len(results),
        "beatmatched": len(beat),
        "align_ok": sum(1 for x in beat if x["median_ms"] < 15 and x["max_ms"] < 30),
        "median_of_medians": med[len(med) // 2] if med else None,
        "median_of_max": mx[len(mx) // 2] if mx else None,
        "level_ok": sum(1 for d in dips if d <= 1.5),
        "worst_level": max(dips) if dips else None,
        "peak_ok": sum(1 for r in results if (r.get("true_peak_db") or -99) < -1),
        "silence_ok": sum(1 for r in results if (r.get("silence_ms") or 0) <= 50),
    }


def before_after(before: list[dict[str, Any]], after: list[dict[str, Any]]) -> list[str]:
    b, a = summary(before), summary(after)
    old = {r["id"][:3]: r for r in before}
    lines = [
        "## Avant / après (mêmes paires)",
        "",
        "| Mesure | Avant | Après |",
        "|---|---:|---:|",
        f"| Transitions dans toutes les cibles | {b['ok']} / {b['total']} | {a['ok']} / {a['total']} |",
        f"| Beatmatchées dans la cible d'alignement | {b['align_ok']} / {b['beatmatched']} | {a['align_ok']} / {a['beatmatched']} |",
        f"| Alignement : médiane des médianes | {fmt(b['median_of_medians'])} ms | {fmt(a['median_of_medians'])} ms |",
        f"| Alignement : médiane des max | {fmt(b['median_of_max'])} ms | {fmt(a['median_of_max'])} ms |",
        f"| Niveau dans ±1,5 dB | {b['level_ok']} / {b['total']} | {a['level_ok']} / {a['total']} |",
        f"| Pire creux / bosse | {fmt(b['worst_level'])} dB | {fmt(a['worst_level'])} dB |",
        f"| True peak < -1 dBTP | {b['peak_ok']} / {b['total']} | {a['peak_ok']} / {a['total']} |",
        f"| Aucun silence > 50 ms | {b['silence_ok']} / {b['total']} | {a['silence_ok']} / {a['total']} |",
        "",
        "| # | Type avant → après | Beats méd / max avant → après | Creux / bosse avant → après | Verdict avant → après |",
        "|---|---|---|---|---|",
    ]
    for r in after:
        o = old.get(r["id"][:3])
        if o is None:
            continue

        def cells(x: dict[str, Any]) -> tuple[str, str, str, str]:
            p = x["meta"]["plan"]
            bt = x.get("beats") or {}
            lo = x.get("loudness") or {}
            beats = (
                f"{fmt(bt.get('median_ms'), '.0f')}/{fmt(bt.get('max_ms'), '.0f')}"
                if bt and "error" not in bt
                else "—"
            )
            level = f"{fmt(lo.get('dip_db'))}/{fmt(lo.get('bump_db'))}"
            return p["type"], beats, level, "✅" if x["verdict"] == "OK" else "⚠️"

        ob, nb = cells(o), cells(r)
        lines.append(
            f"| {r['id'][:2]} | {ob[0]} → {nb[0]} | {ob[1]} → {nb[1]} | {ob[2]} → {nb[2]} | {ob[3]} → {nb[3]} |"
        )
    return [*lines, ""]


def main() -> None:
    values = {sys.argv[i + 1] for i, a in enumerate(sys.argv[:-1]) if a.startswith("--")}
    args = [a for a in sys.argv[1:] if not a.startswith("--") and a not in values]
    renders = Path(args[0]) if args else ROOT / "test-renders"
    data = Path(sys.argv[sys.argv.index("--data") + 1]) if "--data" in sys.argv else ROOT / ".dev-data"
    results: list[dict[str, Any]] = json.loads((renders / "metrics.json").read_text())
    to_listening_files(results, renders, data)

    total = len(results)
    ok = sum(1 for r in results if r["verdict"] == "OK")
    beat = [r["beats"] for r in results if r.get("beats") and "error" not in r["beats"]]
    lines = [
        "# Banc d'essai automix · rapport",
        "",
        f"Généré le {datetime.now(UTC):%Y-%m-%d %H:%M} UTC. **{ok} / {total} transitions dans toutes les cibles.**",
        "",
        "Chaque transition a été **jouée par le vrai moteur** (Chromium piloté par Playwright, Web Audio, "
        "éléments `<audio>`), 20 s avant à 20 s après, sur une playlist mélangée (graine fixe) de la "
        "bibliothèque téléchargée **via l'app**. La sortie finale (après limiteur) et les deux decks "
        "isolés sont enregistrés en temps réel, puis mesurés (`bench/metrics.py`).",
        "",
        "## Cibles",
        "",
        "| Mesure | Cible | Comment |",
        "|---|---|---|",
        "| Alignement des beats (beatmatch) | médiane < 15 ms, max < 30 ms | beats **re-détectés** (beat_this) sur A et B isolés, écart de chaque beat de B au beat de A le plus proche pendant le chevauchement |",
        "| Loudness | aucun creux ni bosse > 1,5 dB | LUFS court terme (3 s) ; hors de la plage [A seul juste avant, B seul juste après] |",
        "| True peak | < -1 dBTP | sortie finale, suréchantillonnage ×4 |",
        "| Silence | aucun > 50 ms | sortie finale, trames de 10 ms sous -60 dBFS |",
        "",
        "## Transitions",
        "",
        "| # | A → B | BPM | Camelot | Type | Beats re-détectés méd / max | Phase moteur méd / max | Creux / bosse | True peak | Silence max | Verdict |",
        "|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for r in results:
        m = r["meta"]
        p = m["plan"]
        b = r.get("beats") or {}
        e = r.get("engine_phase") or {}
        loud = r.get("loudness") or {}
        kind = p["type"] + (f" ×{p['tempo_ratio']:.3f}" if p["beatmatch"] else "")
        beats_cell = (
            b.get("error") or f"{fmt(b.get('median_ms'))} / {fmt(b.get('max_ms'))} ms"
            if p["beatmatch"]
            else "— (pas de beatmatch)"
        )
        lines.append(
            f"| {r['id'][:2]} | {m['a']['title']} → {m['b']['title']} | {fmt(m['a']['bpm'], '.0f')} → {fmt(m['b']['bpm'], '.0f')} "
            f"| {m['a']['camelot']} → {m['b']['camelot']} | {kind} | {beats_cell} "
            f"| {fmt(e.get('median_ms'))} / {fmt(e.get('max_ms'))} ms "
            f"| {fmt(loud.get('dip_db'))} / {fmt(loud.get('bump_db'))} dB | {fmt(r.get('true_peak_db'), '+.1f')} dBTP "
            f"| {fmt(r.get('silence_ms'), '.0f')} ms | {'✅ OK' if r['verdict'] == 'OK' else '⚠️ À REVOIR : ' + '; '.join(r['problems'])} |"
        )

    if "--before" in sys.argv:
        before = json.loads(Path(sys.argv[sys.argv.index("--before") + 1]).read_text())
        lines[6:6] = before_after(before, results)  # juste avant « Cibles »

    if beat:
        med = sorted(x["median_ms"] for x in beat)
        noise = [x["detector_noise_ms"] for x in beat if x.get("detector_noise_ms") is not None]
        lines += [
            "",
            f"Alignement re-détecté sur {len(beat)} transitions beatmatchées : médiane des médianes "
            f"{med[len(med) // 2]:.1f} ms. Bruit propre du détecteur (beats de A re-détectés vs "
            f"analyse, hors transition) : {fmt(sorted(noise)[len(noise) // 2] if noise else None)} ms — "
            "une partie de l'écart mesuré vient du détecteur lui-même, pas du moteur.",
        ]

    bpm_lines, checked, bpm_ok = bpm_table(data / "db" / "musix.db")
    lines += [
        "",
        f"## Analyse du jeu de test ({bpm_ok} / {checked} BPM de référence retrouvés à ±2 %)",
        "",
        "Les BPM de référence sont des valeurs publiques courantes, **non vérifiées** : elles servent "
        "à repérer les erreurs grossières (moitié, double), pas à juger au BPM près.",
        "",
        *bpm_lines,
        "",
        "## Ce que les métriques prouvent, et ce qu'elles ne prouvent pas",
        "",
        "**Prouvé par la mesure** : que le moteur déclenche à l'heure ; que les beats de B tombent sur "
        "ceux de A pendant le chevauchement (à la précision du détecteur près) ; l'absence de creux, "
        "de bosse de niveau, d'écrêtage (true peak) et de trou ; la justesse du tempo détecté.",
        "",
        "**Non prouvé, à juger à l'oreille** (page `/debug/transitions`) :",
        "- la musicalité : le moment choisi (phrase, énergie), le choix bass swap / filtre / écho ;",
        "- la qualité du time-stretch du navigateur (`preservesPitch`) : artefacts sur les voix ;",
        "- la superposition de deux voix, l'harmonie réelle (la tonalité détectée peut se tromper) ;",
        "- le rendu sur **Safari / iPhone** : le banc mesure Chromium (ou WebKit de Playwright sur macOS, "
        "`--browser webkit`) ; la latence du time-stretch compensée pour WebKit (D-047) est mesurée sur "
        "macOS, pas sur iPhone.",
        "",
        "## Limites connues",
        "",
        "- Africa (master de 1982) reste ~5 dB sous les autres : true peak déjà au plafond de -1 dBTP "
        "(voir DECISIONS D-024).",
        "- Ballade piano-voix jugée « mixable » (pulsation régulière) ; aucun indicateur fiable de "
        "présence de batterie trouvé (D-024).",
        "- Quand B commence presque à 0 s, il n'y a pas de place pour une pré-lecture muette : "
        "l'écart de phase des toutes premières centaines de ms n'est corrigé qu'une fois B audible.",
    ]
    (renders / "REPORT.md").write_text("\n".join(lines) + "\n")
    print(f"REPORT.md écrit : {ok}/{total} OK ; {len(results)} fichiers d'écoute dans {data / 'media/bench'}")


if __name__ == "__main__":
    main()
