from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from musix.api import player
from musix.api.player import LyricsOut
from musix.db.models import Track, User
from musix.youtube.fake import fake_id

from .conftest import csrf_headers, login
from .test_library_flow import download, drain


@pytest.fixture
def authed(client: TestClient, user: User) -> TestClient:
    assert login(client) == 200
    client.headers.update(csrf_headers(client))
    return client


def test_player_state_roundtrip(authed: TestClient) -> None:
    assert authed.get("/api/player/state").json()["state"] == {}
    state = {"queue": [1, 2, 3], "index": 1, "position": 42.5, "mode": "crossfade"}
    assert authed.put("/api/player/state", json={"state": state}).status_code == 200
    assert authed.get("/api/player/state").json()["state"] == state


def test_player_state_size_limited(authed: TestClient) -> None:
    huge = {"blob": "x" * 300_000}
    assert authed.put("/api/player/state", json={"state": huge}).status_code == 422


def test_lyrics_fetched_once_then_cached(
    authed: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    download(authed, fake_id("lyr"), title="Paroles", artists=["X"], kind="official")
    drain(authed)
    track_id = authed.get("/api/tracks").json()["items"][0]["id"]
    calls: list[int] = []

    async def fake_fetch(_client: Any, track: Track) -> LyricsOut:
        calls.append(track.id)
        return LyricsOut(found=True, synced="[00:01.00] Bonjour\n[00:03.50] Au revoir", plain=None)

    monkeypatch.setattr(player, "fetch_lrclib", fake_fetch)
    first = authed.get(f"/api/tracks/{track_id}/lyrics").json()
    second = authed.get(f"/api/tracks/{track_id}/lyrics").json()
    assert first == second
    assert first["found"] is True
    assert calls == [track_id]


def test_missing_lyrics_are_remembered(authed: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    download(authed, fake_id("nolyr"), title="Instru", artists=["X"], kind="official")
    drain(authed)
    track_id = authed.get("/api/tracks").json()["items"][0]["id"]
    calls: list[int] = []

    async def fake_fetch(_client: Any, track: Track) -> LyricsOut:
        calls.append(track.id)
        return LyricsOut(found=False)

    monkeypatch.setattr(player, "fetch_lrclib", fake_fetch)
    authed.get(f"/api/tracks/{track_id}/lyrics")
    assert authed.get(f"/api/tracks/{track_id}/lyrics").json()["found"] is False
    assert calls == [track_id]
