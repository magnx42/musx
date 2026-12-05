"""Mix générés (D-049)."""

from __future__ import annotations

from datetime import timedelta

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from musix.api import mixes
from musix.db.base import utcnow
from musix.db.models import Track, User, UserTrack

from .conftest import login

KEYS = ["1A", "2A", "3A", "8B", "9B", "10B", "4A", "5A", "11B", "12B", "6A", "7A"]


def test_mixes_from_listening(client: TestClient, db: Session, user: User) -> None:
    mixes._cache.clear()
    now = utcnow()
    for i, key in enumerate(KEYS):
        track = Track(
            title=f"Titre {i}",
            artist="Artiste Test" if i < 6 else "Autre Artiste",
            youtube_id=f"yt{i:09d}",
            duration_s=180,
            audio_path=f"audio/t{i}.m4a",
            match_artist="artiste test" if i < 6 else "autre artiste",
            match_title=f"titre {i}",
            bpm=124.0 + i if i % 2 else 90.0,
            camelot=key,
            analysis_version=4,
        )
        db.add(track)
        db.flush()
        db.add(
            UserTrack(
                user_id=user.id,
                track_id=track.id,
                play_count=10 - (i % 5),
                last_played_at=now - timedelta(days=i),
                favorite=i == 0,
            )
        )
    db.commit()
    assert login(client) == 200
    by_id = {m["id"]: m for m in client.get("/api/mixes").json()}
    assert {"weekly", "daily-1", "classics", "harmonic"} <= set(by_id)
    assert len(by_id["weekly"]["tracks"]) == mixes.MIX_SIZE
    classics = [t["title"] for t in by_id["classics"]["tracks"]]
    assert classics[0] in {"Titre 0", "Titre 5", "Titre 10"}  # les plus écoutés d'abord
    assert len(by_id["harmonic"]["tracks"]) == len(KEYS)
    assert all(t["track"] for t in by_id["harmonic"]["tracks"])  # déjà prêts
    # Même mix tout le jour : deuxième appel identique (cache puis graine du jour).
    mixes._cache.clear()
    again = {m["id"]: m for m in client.get("/api/mixes").json()}
    assert [t["youtube_id"] for t in again["harmonic"]["tracks"]] == [
        t["youtube_id"] for t in by_id["harmonic"]["tracks"]
    ]
    assert client.get("/api/mixes/harmonic").json()["title"] == "Set harmonique"
    assert client.get("/api/mixes/inconnu").status_code == 404
