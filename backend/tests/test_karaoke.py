"""Karaoké (D-050) : chemin de l'instrumental, garde-fou sans analyse."""

from __future__ import annotations

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from musix.analysis.karaoke import karaoke_path_for
from musix.db.models import Track, User

from .conftest import csrf_headers, login


def test_karaoke_path_sits_next_to_the_original() -> None:
    assert karaoke_path_for("audio/ab/abc-123.m4a") == "karaoke/ab/abc-123-karaoke.m4a"


def test_karaoke_refused_without_analysis(client: TestClient, db: Session, user: User) -> None:
    track = Track(
        title="t",
        artist="a",
        duration_s=10,
        audio_path="audio/x.m4a",
        match_artist="a",
        match_title="t",
    )
    db.add(track)
    db.commit()
    assert login(client) == 200
    client.headers.update(csrf_headers(client))
    assert client.post(f"/api/tracks/{track.id}/karaoke").status_code == 409
    track.karaoke_path = "karaoke/x/x-karaoke.m4a"
    db.commit()
    ready = client.post(f"/api/tracks/{track.id}/karaoke")
    assert ready.status_code == 200
    assert ready.json()["karaoke_url"].endswith("x-karaoke.m4a")
