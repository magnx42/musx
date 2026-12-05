"""Écouter ensemble (D-037)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from musix.auth.hashing import hash_password
from musix.db.models import Friendship, Track, User
from musix.together import TogetherStore

from .conftest import PASSWORD, csrf_headers, login


def _track(db: Session, name: str) -> int:
    t = Track(
        title=name,
        artist="A",
        duration_s=180.0,
        audio_path=f"audio/{name}.m4a",
        match_artist="a",
        match_title=name,
    )
    db.add(t)
    db.commit()
    return t.id


@pytest.fixture
def bob(db: Session, user: User) -> User:
    """Bob, ami d'alice (inviter est réservé aux amis, D-039)."""
    bob = User(username="bob", password_hash=hash_password(PASSWORD))
    db.add(bob)
    db.commit()
    db.add(Friendship(requester_id=user.id, addressee_id=bob.id, status="accepted"))
    db.commit()
    return bob


def _as(client: TestClient, username: str) -> TestClient:
    client.cookies.clear()
    assert login(client, username) == 200
    client.headers.update(csrf_headers(client))
    return client


def test_store_host_handover_and_cleanup() -> None:
    store = TogetherStore()
    session = store.create(1)
    store.join(session, 2)
    assert store.leave(1) is session
    assert session.host_id == 2
    assert store.leave(2) is None
    assert store.sessions == {}


def test_position_follows_the_server_clock() -> None:
    store = TogetherStore()
    session = store.create(1)
    store.update(session, 1, [10, 11], 1, True, 30.0)
    assert session.position_now(session.anchor_ms + 2500) == pytest.approx(32.5)
    store.update(session, 1, [10, 11], 1, False, 40.0)
    assert session.position_now(session.anchor_ms + 9000) == 40.0


def test_invite_join_share_leave(client: TestClient, db: Session, user: User, bob: User) -> None:
    one, two = _track(db, "un"), _track(db, "deux")
    c = _as(client, "alice")
    assert c.get("/api/together").json() is None
    assert c.get("/api/together/clock").json()["now_ms"] > 0
    state = {"track_ids": [one, two], "index": 0, "playing": True, "position": 12.0}
    session = c.post("/api/together", json=state).json()
    assert [t["title"] for t in session["tracks"]] == ["un", "deux"]
    sid = session["id"]
    assert c.post("/api/together/invite", json={"username": "nobody"}).status_code == 404
    assert c.post("/api/together/invite", json={"username": "bob"}).json()["invited"] == ["bob"]

    c = _as(client, "bob")
    # Invitation reçue app fermée : retrouvée à l'ouverture.
    assert [i["host"]["username"] for i in c.get("/api/together/invites").json()] == ["alice"]
    joined = c.post(f"/api/together/{sid}/join").json()
    assert c.get("/api/together/invites").json() == []
    assert [m["username"] for m in joined["members"]] == ["alice", "bob"]
    assert joined["invited"] == []
    # Un invité contrôle aussi la lecture (pause, morceau suivant…) ; la file n'est renvoyée
    # que si elle change.
    paused = c.put(
        "/api/together/state", json={**state, "index": 1, "playing": False, "position": 3.0}
    ).json()
    assert (paused["index"], paused["playing"], paused["tracks"]) == (1, False, None)
    assert paused["version"] == joined["version"] + 1
    # Le battement de recalage est réservé à l'hôte.
    heartbeat = {**state, "heartbeat": True}
    assert c.put("/api/together/state", json=heartbeat).status_code == 409
    assert c.post("/api/together/leave").status_code == 204
    assert c.get("/api/together").json() is None

    c = _as(client, "alice")
    assert c.get("/api/together").json()["members"][0]["username"] == "alice"


def test_join_requires_an_invitation(client: TestClient, user: User, bob: User) -> None:
    c = _as(client, "alice")
    sid = c.post(
        "/api/together", json={"track_ids": [], "index": 0, "playing": False, "position": 0}
    ).json()["id"]
    c = _as(client, "bob")
    assert c.post(f"/api/together/{sid}/join").status_code == 403
    assert c.post("/api/together/nope/join").status_code == 404
