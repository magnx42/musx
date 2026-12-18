"""Import de playlists Deezer / Spotify / Apple Music (D-065), sans réseau : réponses simulées."""

from __future__ import annotations

import json
from collections.abc import Callable

import httpx
import pytest
from fastapi.testclient import TestClient

from musix.db.models import User
from musix.library import external
from musix.library.external import ExternalError, ExternalPlaylist, ExternalTrack, detect

from .conftest import csrf_headers, login
from .test_library_flow import drain

Handler = Callable[[httpx.Request], httpx.Response]


def client_for(handler: Handler, seen: list[str] | None = None) -> httpx.AsyncClient:
    def record(request: httpx.Request) -> httpx.Response:
        if seen is not None:
            seen.append(str(request.url))
        return handler(request)

    return httpx.AsyncClient(transport=httpx.MockTransport(record))


@pytest.mark.parametrize(
    ("url", "expected"),
    [
        ("https://www.deezer.com/fr/playlist/1109890291", "deezer"),
        ("https://www.deezer.com/album/302127", "deezer"),
        ("https://link.deezer.com/s/30JXl2Yc0Ufu7KBFzc0bp", "short"),
        ("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc", "spotify"),
        ("https://open.spotify.com/intl-fr/album/4aawyAB9vmqN3uQ7FjRGTy", "spotify"),
        ("https://spotify.link/AbCdEf", "short"),
        ("https://music.apple.com/fr/playlist/top/pl.6e8cfd81d51042648fa36c9df5236b8d", "apple"),
        ("https://music.apple.com/fr/album/dedans/6829004154", "apple"),
        # Refusés : http, port, identifiants, autre hôte, autre type de page.
        ("http://www.deezer.com/playlist/1", None),
        ("https://www.deezer.com:8443/playlist/1", None),
        ("https://user@open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M", None),
        ("https://deezer.com.evil.example/playlist/1", None),
        ("https://open.spotify.com/track/37i9dQZF1DXcBWIGoYBM5M", None),
        ("https://www.deezer.com/fr/artist/27", None),
    ],
)
def test_detect(url: str, expected: str | None) -> None:
    assert detect(url) == expected


async def test_deezer_follows_pages_and_skips_duplicates() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/playlist/42":
            return httpx.Response(200, json={"title": "Ma playlist"})
        if path == "/playlist/42/tracks" and request.url.params.get("index") is None:
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"title": "Dedans", "artist": {"name": "L2B"}},
                        {"title": "Tchiki", "artist": {"name": "Aya Nakamura"}},
                    ],
                    "next": "https://api.deezer.com/playlist/42/tracks?limit=100&index=100",
                },
            )
        return httpx.Response(
            200, json={"data": [{"title": "Dedans", "artist": {"name": "L2B"}}, {"title": ""}]}
        )

    async with client_for(handler) as client:
        playlist = await external.fetch_playlist(client, "https://www.deezer.com/fr/playlist/42")
    assert playlist.title == "Ma playlist"
    assert [t.query for t in playlist.tracks] == ["L2B - Dedans", "Aya Nakamura - Tchiki"]


async def test_deezer_private_playlist_is_a_readable_error() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"error": {"type": "DataException", "code": 800}})

    async with client_for(handler) as client:
        with pytest.raises(ExternalError, match="publique"):
            await external.fetch_playlist(client, "https://www.deezer.com/playlist/1")


async def test_deezer_next_page_never_leaves_the_api_host() -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/playlist/7":
            return httpx.Response(200, json={"title": "P"})
        return httpx.Response(
            200,
            json={
                "data": [{"title": "A", "artist": {"name": "B"}}],
                "next": "http://169.254.169.254/latest/meta-data",
            },
        )

    async with client_for(handler, seen) as client:
        playlist = await external.fetch_playlist(client, "https://www.deezer.com/playlist/7")
    assert len(playlist.tracks) == 1
    assert all(url.startswith("https://api.deezer.com/") for url in seen)


async def test_spotify_embed() -> None:
    data = {
        "props": {
            "pageProps": {
                "state": {
                    "data": {
                        "entity": {
                            "name": "Top Hits",
                            "trackList": [
                                {"title": "Stop The Wedding!", "subtitle": "Ashe"},
                                {
                                    "title": "Global Warming (feat. Sensato)",
                                    "subtitle": "Pitbull, Sensato",
                                    "entityType": "track",
                                },
                                {"title": "Un podcast", "subtitle": "X", "entityType": "episode"},
                            ],
                        }
                    }
                }
            }
        }
    }
    html = f'<html><script id="__NEXT_DATA__" type="application/json">{json.dumps(data)}</script>'

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/embed/playlist/37i9dQZF1DXcBWIGoYBM5M"
        assert "Safari" in request.headers["user-agent"]
        return httpx.Response(200, text=html)

    async with client_for(handler) as client:
        playlist = await external.fetch_playlist(
            client, "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=x"
        )
    assert playlist.title == "Top Hits"
    assert [t.query for t in playlist.tracks] == [
        "Ashe - Stop The Wedding!",
        "Pitbull - Global Warming (feat. Sensato)",
    ]


async def test_apple_music_page() -> None:
    server = {
        "data": [
            {
                "sections": [
                    {
                        "items": [
                            {"title": "Dedans", "artistName": "L2B", "duration": 173800},
                            {"title": "Tchiki", "artistName": "Aya Nakamura"},
                        ]
                    }
                ]
            }
        ]
    }
    html = (
        '<meta property="og:title" content="Le top 100 : France sur Apple Music">'
        f'<script type="application/json" id="serialized-server-data">{json.dumps(server)}</script>'
    )

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=html)

    async with client_for(handler) as client:
        playlist = await external.fetch_playlist(
            client, "https://music.apple.com/fr/playlist/top/pl.6e8cfd81d51042648fa36c9df5236b8d"
        )
    assert playlist.title == "Le top 100 : France"
    assert [t.query for t in playlist.tracks] == ["L2B - Dedans", "Aya Nakamura - Tchiki"]


async def test_short_link_resolved_hop_by_hop() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "link.deezer.com":
            return httpx.Response(
                302, headers={"location": "https://www.deezer.com/fr/playlist/9?utm=x"}
            )
        if request.url.path == "/playlist/9":
            return httpx.Response(200, json={"title": "Courte"})
        return httpx.Response(200, json={"data": [{"title": "A", "artist": {"name": "B"}}]})

    async with client_for(handler) as client:
        playlist = await external.fetch_playlist(client, "https://link.deezer.com/s/abc")
    assert playlist.title == "Courte"


async def test_short_link_to_another_host_is_never_followed() -> None:
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"location": "http://127.0.0.1:8000/api/admin"})

    async with client_for(handler, seen) as client:
        with pytest.raises(ExternalError, match="lien complet"):
            await external.fetch_playlist(client, "https://spotify.link/abc")
    assert seen == ["https://spotify.link/abc"]


def test_external_query_without_artist() -> None:
    assert ExternalTrack("Seul").query == "Seul"


# --- Parcours complet (API → tâche → recherche → téléchargements) -----------------------------


@pytest.fixture
def authed(client: TestClient, user: User) -> TestClient:
    assert login(client) == 200
    client.headers.update(csrf_headers(client))
    return client


def test_import_spotify_playlist_end_to_end(
    authed: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def fake_fetch(client: httpx.AsyncClient, url: str) -> ExternalPlaylist:
        assert url.startswith("https://open.spotify.com/")
        return ExternalPlaylist(
            "spotify",
            "Soirée",
            [
                ExternalTrack("EDF", ["Meryl"]),
                ExternalTrack("La vie que je mérite", ["T-Jy"]),
                ExternalTrack("morceau introuvable", []),
            ],
        )

    monkeypatch.setattr(external, "fetch_playlist", fake_fetch)
    response = authed.post(
        "/api/imports/playlist",
        json={"url": "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M"},
    )
    assert response.status_code == 202, response.text
    drain(authed)
    statuses = sorted(j["status"] for j in authed.get("/api/downloads").json())
    assert statuses == ["done", "done", "error"]
    playlist = authed.get("/api/playlists").json()[0]
    assert (playlist["name"], playlist["track_count"]) == ("Soirée", 2)


def test_unknown_service_link_rejected(authed: TestClient) -> None:
    response = authed.post(
        "/api/imports/playlist", json={"url": "https://tidal.com/browse/playlist/abc"}
    )
    assert response.status_code == 422
    assert "Spotify" in response.json()["detail"]


async def test_apple_renamed_playlist_follows_same_site_redirect() -> None:
    server = {"items": [{"title": "Dedans", "artistName": "L2B "}]}
    html = f'<script id="serialized-server-data">{json.dumps(server)}</script>'
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.startswith("/fr/playlist/ancien-nom/"):
            return httpx.Response(301, headers={"location": "/fr/playlist/nouveau-nom/pl.abc"})
        return httpx.Response(200, text=html)

    async with client_for(handler, seen) as client:
        playlist = await external.fetch_playlist(
            client, "https://music.apple.com/fr/playlist/ancien-nom/pl.abc"
        )
    assert [t.query for t in playlist.tracks] == ["L2B - Dedans"]
    assert seen[-1] == "https://music.apple.com/fr/playlist/nouveau-nom/pl.abc"
