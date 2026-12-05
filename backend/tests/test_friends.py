"""Amis et confidentialité (D-039)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from musix.auth.hashing import hash_password
from musix.db.base import utcnow
from musix.db.models import Track, User, UserTrack

from .conftest import PASSWORD, csrf_headers, login


@pytest.fixture
def bob(db: Session) -> User:
    bob = User(username="bob", password_hash=hash_password(PASSWORD))
    db.add(bob)
    db.commit()
    return bob


def _as(client: TestClient, username: str) -> TestClient:
    client.cookies.clear()
    assert login(client, username) == 200
    client.headers.update(csrf_headers(client))
    return client


def test_request_accept_remove(client: TestClient, user: User, bob: User) -> None:
    c = _as(client, "alice")
    assert c.post("/api/friends/requests", json={"username": "nobody"}).status_code == 404
    assert c.post("/api/friends/requests", json={"username": "alice"}).status_code == 409
    sent = c.post("/api/friends/requests", json={"username": "Bob"}).json()
    assert [r["user"]["username"] for r in sent["outgoing"]] == ["bob"]
    assert c.post("/api/friends/requests", json={"username": "bob"}).status_code == 409

    c = _as(client, "bob")
    incoming = c.get("/api/friends").json()["incoming"]
    assert [r["user"]["username"] for r in incoming] == ["alice"]
    accepted = c.post(f"/api/friends/requests/{incoming[0]['id']}/accept").json()
    assert [u["username"] for u in accepted["friends"]] == ["alice"]
    assert accepted["incoming"] == []

    c = _as(client, "alice")
    assert [u["username"] for u in c.get("/api/friends").json()["friends"]] == ["bob"]
    assert c.delete(f"/api/friends/{bob.id}").json()["friends"] == []


def test_crossed_requests_become_friends(client: TestClient, user: User, bob: User) -> None:
    _as(client, "alice").post("/api/friends/requests", json={"username": "bob"})
    friends = _as(client, "bob").post("/api/friends/requests", json={"username": "alice"}).json()
    assert [u["username"] for u in friends["friends"]] == ["alice"]


def test_profile_and_playlists_follow_privacy(
    client: TestClient, db: Session, user: User, bob: User
) -> None:
    track = Track(
        title="t",
        artist="Niska",
        duration_s=100,
        audio_path="audio/t.m4a",
        match_artist="niska",
        match_title="t",
    )
    db.add(track)
    db.commit()
    db.add(UserTrack(user_id=user.id, track_id=track.id, play_count=5, last_played_at=utcnow()))
    db.commit()
    c = _as(client, "alice")
    ids = {}
    for name, visibility in (("pub", "public"), ("amis", "friends"), ("moi", "private")):
        pid = c.post("/api/playlists", json={"name": name}).json()["id"]
        c.patch(f"/api/playlists/{pid}", json={"visibility": visibility})
        ids[name] = pid
    assert c.patch("/api/auth/me", json={"profile_visibility": "friends"}).status_code == 200

    # Bob n'est pas ami : profil masqué, seule la playlist publique, lisible mais pas modifiable.
    c = _as(client, "bob")
    seen = c.get("/api/users/alice/profile").json()
    assert (seen["relation"], seen["profile_visible"], seen["top_artists"]) == ("none", False, [])
    assert [p["name"] for p in seen["playlists"]] == ["pub"]
    public = c.get(f"/api/playlists/{ids['pub']}").json()
    assert (public["can_edit"], public["is_owner"]) == (False, False)
    assert c.get(f"/api/playlists/{ids['amis']}").status_code == 404
    assert (
        c.post(f"/api/playlists/{ids['pub']}/items", json={"track_ids": [track.id]}).status_code
        == 404
    )

    # Amis : profil visible (artistes préférés), playlists publiques et « amis ».
    c.post("/api/friends/requests", json={"username": "alice"})
    rid = _as(client, "alice").get("/api/friends").json()["incoming"][0]["id"]
    _as(client, "alice").post(f"/api/friends/requests/{rid}/accept")
    seen = _as(client, "bob").get("/api/users/alice/profile").json()
    assert seen["relation"] == "friend"
    assert [a["name"] for a in seen["top_artists"]] == ["Niska"]
    assert sorted(p["name"] for p in seen["playlists"]) == ["amis", "pub"]
    # Le compte lui-même voit tout.
    mine = _as(client, "alice").get("/api/users/alice/profile").json()
    assert sorted(p["name"] for p in mine["playlists"]) == ["amis", "moi", "pub"]


def test_invites_are_for_friends_only(client: TestClient, user: User, bob: User) -> None:
    c = _as(client, "alice")
    pid = c.post("/api/playlists", json={"name": "x"}).json()["id"]
    assert c.post(f"/api/playlists/{pid}/members", json={"username": "bob"}).status_code == 403
    c.post("/api/together", json={"track_ids": [], "index": 0, "playing": False, "position": 0})
    assert c.post("/api/together/invite", json={"username": "bob"}).status_code == 403
