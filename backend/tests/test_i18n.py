"""Langue de l'instance (`MUSIX_LANGUAGE`) : messages d'erreur, email d'invitation, mix."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from musix.auth.hashing import hash_password
from musix.auth.invitations import invitation_email
from musix.config import Settings
from musix.db.base import Database, utcnow
from musix.db.models import Track, User, UserTrack
from musix.i18n import get_language, set_language
from musix.main import create_app

from .conftest import ORIGIN, PASSWORD, csrf_headers, login


@pytest.fixture(autouse=True)
def _restore_french() -> Iterator[None]:
    yield
    set_language("fr")


@pytest.fixture
def english_client(settings: Settings, database: Database) -> Iterator[TestClient]:
    app = create_app(settings.model_copy(update={"language": "en"}))
    with TestClient(app, base_url=ORIGIN) as test_client:
        yield test_client


def test_create_app_applies_the_language(english_client: TestClient) -> None:
    assert get_language() == "en"
    assert english_client.get("/api/meta").json() == {"language": "en"}


def test_errors_in_english(english_client: TestClient, db: Session, user: User) -> None:
    assert english_client.get("/api/auth/me").json()["detail"] == "Not authenticated"
    response = english_client.post(
        "/api/auth/login",
        json={"username": "alice", "password": "wrong password"},
        headers=csrf_headers(english_client),
    )
    assert response.status_code == 401
    assert response.json()["detail"] == "Invalid username or password"

    db.add(User(username="bob", password_hash=hash_password(PASSWORD)))
    db.commit()
    assert login(english_client) == 200
    headers = csrf_headers(english_client)
    missing = english_client.get("/api/tracks/999999")
    assert missing.status_code == 404
    assert missing.json()["detail"] == "Track not found"
    taken = english_client.patch("/api/auth/me", json={"username": "bob"}, headers=headers)
    assert taken.status_code == 409
    assert taken.json()["detail"] == "This username is already taken"


def test_errors_stay_french_by_default(client: TestClient, user: User) -> None:
    assert client.get("/api/auth/me").json()["detail"] == "Non authentifié"


def test_invitation_email_in_english() -> None:
    set_language("en")
    subject, text, html, _ = invitation_email(f"{ORIGIN}/invite#abc", 48)
    assert subject == "You're invited to join musX"
    assert "valid for 48 h" in text
    assert '<html lang="en">' in html
    assert "Create my account" in html
    assert "Créer" not in html


def test_invitation_email_in_french() -> None:
    subject, _, html, _ = invitation_email(f"{ORIGIN}/invite#abc", 48)
    assert subject == "Ton invitation à musX"
    assert '<html lang="fr">' in html
    assert "Créer mon compte" in html


def test_mix_names_in_english(db: Session, user: User) -> None:
    from musix.api.mixes import _library_drafts

    for n in range(5):
        track = Track(
            title=f"Song {n}",
            artist="A",
            duration_s=180.0,
            audio_path=f"audio/{n}.m4a",
            youtube_id=f"abcdefghij{n}",
            match_artist="a",
            match_title=f"song {n}",
        )
        db.add(track)
        db.flush()
        db.add(UserTrack(user_id=user.id, track_id=track.id, play_count=3, last_played_at=utcnow()))
    db.commit()

    set_language("en")
    english = {d.id: (d.title, d.subtitle) for d in _library_drafts(db, user, utcnow())}
    assert english["classics"] == ("Your classics", "What you play the most")
    set_language("fr")
    french = {d.id: d.title for d in _library_drafts(db, user, utcnow())}
    assert french["classics"] == "Tes classiques"
