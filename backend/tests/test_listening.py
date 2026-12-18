"""Écoute en cours partagée avec les amis (D-064)."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from musix.auth.hashing import hash_password
from musix.db.base import utcnow
from musix.db.models import Friendship, PlayEvent, Track, User
from musix.listening import (
    END_GRACE_MS,
    PAUSED_TTL_MS,
    PLAYING_GRACE_MS,
    Listening,
    ListeningStore,
)

from .conftest import PASSWORD, csrf_headers, login


@pytest.fixture
def bob(db: Session) -> User:
    bob = User(username="bob", password_hash=hash_password(PASSWORD))
    db.add(bob)
    db.commit()
    return bob


@pytest.fixture
def track(db: Session) -> Track:
    track = Track(
        title="Réseaux",
        artist="Niska",
        duration_s=200,
        audio_path="audio/r.m4a",
        match_artist="niska",
        match_title="reseaux",
    )
    db.add(track)
    db.commit()
    return track


def _as(client: TestClient, username: str) -> TestClient:
    client.cookies.clear()
    assert login(client, username) == 200
    client.headers.update(csrf_headers(client))
    return client


def _befriend(db: Session, a: User, b: User) -> None:
    db.add(Friendship(requester_id=a.id, addressee_id=b.id, status="accepted"))
    db.commit()


def _published(client: TestClient) -> list[tuple[int, dict[str, Any]]]:
    sent: list[tuple[int, dict[str, Any]]] = []

    async def publish(user_id: int, event: dict[str, Any]) -> None:
        sent.append((user_id, event))

    client.app.state.jobs.events.publish = publish  # type: ignore[attr-defined]
    return sent


def test_entry_expiry() -> None:
    playing = Listening(track_id=1, playing=True, position=0, anchor_ms=0, duration_s=600)
    # Pas de battement : vivante jusqu'à la fin prévue du morceau (+ marge).
    assert playing.alive(600_000 + END_GRACE_MS - 1)
    assert not playing.alive(600_000 + END_GRACE_MS)
    assert playing.position_now(30_000) == 30
    assert playing.position_now(10_000_000) == 600
    short = Listening(track_id=1, playing=True, position=0, anchor_ms=0, duration_s=10)
    assert short.alive(PLAYING_GRACE_MS - 1)
    assert not short.alive(PLAYING_GRACE_MS)
    paused = Listening(track_id=1, playing=False, position=42, anchor_ms=0, duration_s=600)
    assert paused.position_now(60_000) == 42
    assert paused.alive(PAUSED_TTL_MS - 1)
    assert not paused.alive(PAUSED_TTL_MS)

    store = ListeningStore()
    assert store.set(7, paused)
    assert not store.set(7, paused)  # simple battement
    assert store.set(7, playing)  # reprise de la lecture
    assert store.get(7, 10**9) is None  # expirée
    assert not store.clear(7)


def test_friends_see_what_i_listen_to(
    client: TestClient, db: Session, user: User, bob: User, track: Track
) -> None:
    _befriend(db, user, bob)
    c = _as(client, "alice")
    sent = _published(c)
    body = {"track_id": track.id, "playing": True, "position": 12.5}
    assert c.put("/api/listening", json=body).status_code == 204
    assert sent == [(bob.id, {"type": "listening", "user_id": user.id})]
    c.put("/api/listening", json={**body, "position": 70})
    assert len(sent) == 1  # battement : pas de nouvel événement
    assert c.put("/api/listening", json={**body, "track_id": 999_999}).status_code == 404

    c = _as(client, "bob")
    rows = c.get("/api/friends/listening").json()
    assert [r["user"]["username"] for r in rows] == ["alice"]
    now = rows[0]["now"]
    assert now["track"]["title"] == "Réseaux"
    assert now["playing"] is True
    assert 70 <= now["position"] < 75
    profile = c.get("/api/users/alice/profile").json()
    assert profile["listening"]["now"]["track"]["id"] == track.id

    # Pause : toujours visible, en pause ; puis plus rien quand la file est vidée.
    c = _as(client, "alice")
    sent = _published(c)
    c.put("/api/listening", json={**body, "playing": False})
    c.put("/api/listening", json={"track_id": None, "playing": False, "position": 0})
    assert [e for _, e in sent] == [{"type": "listening", "user_id": user.id}] * 2
    c = _as(client, "bob")
    assert c.get("/api/friends/listening").json() == []


def test_strangers_see_nothing(
    client: TestClient, db: Session, user: User, bob: User, track: Track
) -> None:
    c = _as(client, "alice")
    sent = _published(c)
    c.put("/api/listening", json={"track_id": track.id, "playing": True, "position": 0})
    assert sent == []  # personne à prévenir
    c = _as(client, "bob")
    assert c.get("/api/friends/listening").json() == []
    assert c.get("/api/users/alice/profile").json()["listening"] is None


def test_sharing_can_be_turned_off(
    client: TestClient, db: Session, user: User, bob: User, track: Track
) -> None:
    _befriend(db, user, bob)
    db.add(PlayEvent(user_id=user.id, track_id=track.id, played_at=utcnow() - timedelta(hours=2)))
    db.commit()
    c = _as(client, "alice")
    assert c.get("/api/auth/me").json()["share_listening"] is True
    c.put("/api/listening", json={"track_id": track.id, "playing": True, "position": 0})

    sent = _published(c)
    me = c.patch("/api/auth/me", json={"share_listening": False}).json()
    assert me["share_listening"] is False
    assert sent == [(bob.id, {"type": "listening", "user_id": user.id})]
    # Coupé : l'appareil peut continuer d'envoyer, rien n'est retenu.
    c.put("/api/listening", json={"track_id": track.id, "playing": True, "position": 5})

    c = _as(client, "bob")
    assert c.get("/api/friends/listening").json() == []
    assert c.get("/api/users/alice/profile").json()["listening"]["now"] is None
    # Le pseudo d'un ami n'expose jamais son réglage.
    assert c.get("/api/friends").json()["friends"][0]["share_listening"] is None

    # Réactivé : la dernière écoute datée réapparaît (« écouté il y a 2 h »).
    c = _as(client, "alice")
    c.patch("/api/auth/me", json={"share_listening": True})
    c = _as(client, "bob")
    rows = c.get("/api/friends/listening").json()
    assert rows[0]["now"] is None
    assert rows[0]["last"]["track"]["id"] == track.id
