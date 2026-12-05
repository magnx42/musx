"""Catalogue et page d'artiste (D-043)."""

from __future__ import annotations

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from musix.db.models import Artist, Track, User

from .conftest import csrf_headers, login


def test_artist_page_fetches_then_serves_from_catalog(
    client: TestClient, db: Session, user: User
) -> None:
    db.add(
        Track(
            title="Mien",
            artist="Niska feat. Ninho",
            duration_s=100,
            audio_path="audio/x.m4a",
            match_artist="niska",
            match_title="mien",
        )
    )
    db.commit()
    assert login(client) == 200
    client.headers.update(csrf_headers(client))
    page = client.get("/api/artists/Niska/page").json()
    assert page["found"] is True
    assert [t["title"] for t in page["library"]] == ["Mien"]
    assert len(page["songs"]) == 6
    assert page["songs"][0]["youtube_id"]
    assert [r["kind"] for r in page["releases"]] == ["album", "single"]
    row = db.scalar(select(Artist).where(Artist.match_name == "niska"))
    assert row is not None
    assert len(row.data["songs"]) == 6
    # Deuxième visite : servie du catalogue (même contenu).
    assert client.get("/api/artists/Niska/page").json()["songs"] == page["songs"]


def test_unknown_artist_still_shows_library(client: TestClient, user: User) -> None:
    assert login(client) == 200
    page = client.get("/api/artists/Artiste%20inconnu/page").json()
    assert (page["found"], page["songs"], page["library"]) == (False, [], [])


def test_album_page_cached(client: TestClient, user: User) -> None:
    assert login(client) == 200
    album = client.get("/api/albums/MPREb_fake1").json()
    assert (album["title"], album["year"], len(album["tracks"])) == ("Album Test", "2024", 5)
    assert album["tracks"][0]["title"] == "Piste 1"
    assert client.get("/api/albums/MPREb_absent").status_code == 404
    assert client.get("/api/albums/x").status_code == 422
