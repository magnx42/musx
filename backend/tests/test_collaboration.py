"""Profil et playlists collaboratives (D-036)."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from musix.auth.hashing import hash_password
from musix.config import Settings
from musix.db.models import Friendship, Track, User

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


def test_username_change_is_unique_and_validated(client: TestClient, user: User, bob: User) -> None:
    c = _as(client, "alice")
    assert c.patch("/api/auth/me", json={"username": "Bob"}).status_code == 409
    assert c.patch("/api/auth/me", json={"username": "a"}).status_code == 422
    assert c.patch("/api/auth/me", json={"username": "a b c"}).status_code == 422
    response = c.patch("/api/auth/me", json={"username": "  Alice.B  "})
    assert response.status_code == 200
    assert response.json()["username"] == "alice.b"
    # La session reste valide, et la connexion se fait avec le nouveau pseudo.
    assert c.get("/api/auth/me").json()["username"] == "alice.b"
    assert _as(client, "alice.b").get("/api/auth/me").status_code == 200


def test_avatar_upload_is_square_avif_set(
    client: TestClient, user: User, settings: Settings, png_fixture: Path
) -> None:
    c = _as(client, "alice")
    with png_fixture.open("rb") as f:
        response = c.put("/api/auth/me/avatar", files={"file": ("me.png", f, "image/png")})
    assert response.status_code == 200, response.text
    url = response.json()["avatar_url"]
    assert url.endswith("-480.avif")
    assert (settings.media_dir / url.removeprefix("/media/")).is_file()
    bad = c.put("/api/auth/me/avatar", files={"file": ("x.png", b"pas une image", "image/png")})
    assert bad.status_code == 415
    assert c.delete("/api/auth/me/avatar").json()["avatar_url"] is None
    assert not (settings.media_dir / url.removeprefix("/media/")).exists()


def test_collaborative_playlist_rights(
    client: TestClient, db: Session, user: User, bob: User, png_fixture: Path
) -> None:
    one, two = _track(db, "un"), _track(db, "deux")
    c = _as(client, "alice")
    playlist = c.post("/api/playlists", json={"name": "Soirée"}).json()
    pid = playlist["id"]
    assert c.post(f"/api/playlists/{pid}/items", json={"track_ids": [one]}).status_code == 200
    assert c.post(f"/api/playlists/{pid}/members", json={"username": "nobody"}).status_code == 404
    assert c.post(f"/api/playlists/{pid}/members", json={"username": "alice"}).status_code == 409
    detail = c.post(f"/api/playlists/{pid}/members", json={"username": "BOB"}).json()
    assert [m["username"] for m in detail["members"]] == ["bob"]
    assert detail["shared"] is True
    assert c.post(f"/api/playlists/{pid}/members", json={"username": "bob"}).status_code == 409

    c = _as(client, "bob")
    listed = c.get("/api/playlists").json()
    assert [(p["name"], p["is_owner"], p["owner"]["username"]) for p in listed] == [
        ("Soirée", False, "alice")
    ]
    detail = c.post(f"/api/playlists/{pid}/items", json={"track_ids": [two]}).json()
    assert [i["added_by"] for i in detail["items"]] == ["alice", "bob"]
    first = detail["items"][0]["item_id"]
    assert c.patch(f"/api/playlists/{pid}/items/{first}", json={"to_index": 1}).status_code == 200
    # Réservé au créateur : renommer, photo, supprimer, inviter.
    assert c.patch(f"/api/playlists/{pid}", json={"name": "x"}).status_code == 403
    assert c.delete(f"/api/playlists/{pid}").status_code == 403
    assert c.post(f"/api/playlists/{pid}/members", json={"username": "bob"}).status_code == 403
    with png_fixture.open("rb") as f:
        image = c.put(f"/api/playlists/{pid}/image", files={"file": ("p.png", f, "image/png")})
    assert image.status_code == 403
    # Quitter.
    assert c.delete(f"/api/playlists/{pid}/members/{bob.id}").status_code == 204
    assert c.get("/api/playlists").json() == []
    assert c.get(f"/api/playlists/{pid}").status_code == 404

    c = _as(client, "alice")
    with png_fixture.open("rb") as f:
        image = c.put(f"/api/playlists/{pid}/image", files={"file": ("p.png", f, "image/png")})
    assert image.json()["image_url"].endswith("-480.avif")
    assert c.post(f"/api/playlists/{pid}/played").status_code == 204


def test_users_list_excludes_self(client: TestClient, user: User, bob: User) -> None:
    c = _as(client, "alice")
    assert [u["username"] for u in c.get("/api/people").json()] == ["bob"]
