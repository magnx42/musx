"""Tableau de l'analyse du jeu de test (BPM vs référence, loudness, mixabilité)."""

from __future__ import annotations

import json
import sqlite3
import sys
import unicodedata
from pathlib import Path

import yaml


def norm(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", text.casefold()) if c.isalnum())


def main() -> None:
    here = Path(__file__).parent
    spec = yaml.safe_load((here / "tracks.yaml").read_text())["tracks"]
    db = sqlite3.connect(sys.argv[1] if len(sys.argv) > 1 else here.parent / ".dev-data/db/musix.db")
    rows = db.execute(
        "select t.title, t.artist, t.bpm, t.camelot, t.lufs, t.gain_db, t.mixable, a.data "
        "from tracks t join track_analyses a on a.track_id = t.id"
    ).fetchall()
    for title, artist, bpm, cam, lufs, gain, mixable, data in sorted(rows):
        d = json.loads(data)
        # Titre ET artiste principal présents dans la requête (« Time » ≠ « One More Time »).
        main_artist = norm(artist.split(",")[0])
        item = next(
            (s for s in spec
             if norm(title.split("(")[0]) in norm(s["query"]) and main_artist in norm(s["query"])),
            {},
        )
        ref = item.get("reference_bpm")
        verdict = ""
        if ref:
            ratio = bpm / ref
            near = min((abs(ratio - m), m) for m in (1, 2, 0.5))
            verdict = "OK" if near[0] < 0.02 and near[1] == 1 else ("×2/÷2" if near[0] < 0.02 else "ÉCART")
        print(
            f"{title[:26]:26} {bpm:7.2f} {('réf ' + str(ref)) if ref else '':8} {verdict:6} "
            f"{cam or '?':4} {lufs:6.1f} LUFS gain {gain:+5.1f} TP {d['loudness']['true_peak_db']:+5.1f} "
            f"var {d['tempo_variation']:.3f} db {d['downbeat_confidence']:.2f} "
            f"{'mixable' if mixable else 'NON : ' + ', '.join(d['not_mixable_reasons'])}"
        )


if __name__ == "__main__":
    main()
