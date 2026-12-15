"""Parcours complet côté API avec le downloader factice et la file en ligne (aucun réseau)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from musix.config import Settings
from musix.db.models import User
from musix.jobs.queue import InlineJobQueue
from musix.media.tagging import read_tags
from musix.youtube.fake import UNAVAILABLE_ID, fake_id

from .conftest import csrf_headers, login


def drain(client: TestClient) -> None:
    queue = client.app.state.jobs.queue  # type: ignore[attr-defined]
    assert isinstance(queue, InlineJobQueue)
    portal = client.portal
    assert portal is not None
    portal.call(queue.drain)


@pytest.fixture
def authed(client: TestClient, user: User) -> TestClient:
    assert login(client) == 200
    client.headers.update(csrf_headers(client))
    return client


def download(client: TestClient, youtube_id: str, **hint: Any) -> dict[str, Any]:
    response = client.post("/api/downloads", json={"youtube_id": youtube_id, "hint": hint})
    assert response.status_code == 201, response.text
    data: dict[str, Any] = response.json()
    return data


def first_track(client: TestClient) -> dict[str, Any]:
    items: list[dict[str, Any]] = client.get("/api/tracks").json()["items"]
    assert items
    return items[0]


def test_search_returns_ranked_results(authed: TestClient) -> None:
    results = authed.get("/api/search", params={"q": "montoya"}).json()
    assert next(r["kind"] for r in results) == "official"
    assert {r["kind"] for r in results} == {"official", "clip", "live"}
    assert all(r["track_id"] is None for r in results)


def test_search_artist_only_for_an_exact_artist_name(authed: TestClient) -> None:
    # « Artiste Test » est l'artiste des résultats factices : sa carte passe en tête.
    found = authed.get("/api/search/artist", params={"q": "  artiste   TEST "}).json()
    assert found == {"name": "Artiste Test", "photo_url": None}
    # Un titre (ou un artiste inconnu) : pas de carte, les morceaux restent en tête.
    assert authed.get("/api/search/artist", params={"q": "montoya"}).json() is None


def test_artist_match_ignores_case_accents_and_title_queries() -> None:
    from musix.search.artists import artist_match

    hits: list[dict[str, Any]] = [
        {"artist": "Nekfeu", "thumbnails": [{"url": "https://x/a=w60-h60", "width": 60}]},
        {"artist": "Nekfeu & Friends"},
    ]
    match = artist_match(hits, "NEKFEU")
    assert match is not None
    assert match.name == "Nekfeu"
    assert match.photo_url == "https://x/a=w240-h240-p-l90-rj"
    assert artist_match([{"artist": "Aya Nakamura"}], "aya nakamura") is not None
    assert artist_match([{"artist": "Beyoncé"}], "beyonce") is not None
    assert artist_match(hits, "nekfeu on verra") is None
    assert artist_match(hits, "   ") is None


def test_search_requires_auth(client: TestClient) -> None:
    assert client.get("/api/search", params={"q": "x"}).status_code == 401


def test_download_pipeline_end_to_end(authed: TestClient, settings: Settings) -> None:
    yid = fake_id("montoya:audio")
    job = download(
        authed, yid, title="Montoya", artists=["DJ Ramses"], album="Montoya", kind="official"
    )
    assert job["status"] == "queued"
    drain(authed)

    jobs = authed.get("/api/downloads").json()
    assert jobs[0]["status"] == "done"
    assert jobs[0]["progress"] == 1.0
    track = first_track(authed)
    assert (track["title"], track["artist"], track["album"]) == ("Montoya", "DJ Ramses", "Montoya")
    assert track["codec"] == "aac"
    assert not track["transcoded"]
    # Rognage stocké en métadonnées, fichier intact.
    assert 0.9 < track["trim_start_s"] < 1.2
    assert track["trim_end_s"] is not None
    assert 11.5 < track["duration_s"] < 12.5

    path = settings.media_dir / track["audio_url"].removeprefix("/media/")
    assert path.is_file()
    assert read_tags(path)["title"] == "Montoya"

    # La recherche voit maintenant le morceau comme présent dans la bibliothèque.
    results = authed.get("/api/search", params={"q": "montoya"}).json()
    assert next(r for r in results if r["youtube_id"] == yid)["track_id"] == track["id"]


def test_media_served_with_range_and_auth(authed: TestClient, client: TestClient) -> None:
    download(authed, fake_id("a"), title="A", artists=["X"], kind="official")
    drain(authed)
    url = first_track(authed)["audio_url"]
    response = authed.get(url, headers={"Range": "bytes=0-99"})
    assert response.status_code == 206
    assert response.headers["content-range"].startswith("bytes 0-99/")
    assert "immutable" in response.headers["cache-control"]
    authed.post("/api/auth/logout")
    assert authed.get(url).status_code == 401


def test_media_path_traversal_refused(authed: TestClient) -> None:
    assert authed.get("/media/../db/musix.db").status_code == 404
    assert authed.get("/media/%2e%2e/db/musix.db").status_code == 404


def test_duplicate_by_youtube_id_and_by_metadata(authed: TestClient) -> None:
    download(
        authed, fake_id("one"), title="Bouge", artists=["Shannon"], duration_s=12, kind="official"
    )
    drain(authed)
    again = download(authed, fake_id("one"), title="Bouge", artists=["Shannon"])
    assert again["status"] == "duplicate"
    # Autre vidéo, même artiste + titre + durée ±3 s → doublon.
    other = download(
        authed,
        fake_id("two"),
        title="Bouge (Clip officiel)",
        artists=["Shannon & Leto"],
        duration_s=13,
    )
    assert other["status"] == "duplicate"
    assert authed.get("/api/tracks").json()["total"] == 1


def test_unavailable_video_gives_clear_error(authed: TestClient) -> None:
    download(authed, UNAVAILABLE_ID, title="Disparu", artists=["X"])
    drain(authed)
    job = authed.get("/api/downloads").json()[0]
    assert job["status"] == "error"
    assert job["error"] == "Vidéo indisponible ou privée."
    retried = authed.post(f"/api/downloads/{job['id']}/retry")
    assert retried.status_code == 200
    assert retried.json()["status"] == "queued"


def test_invalid_youtube_id_rejected(authed: TestClient) -> None:
    response = authed.post("/api/downloads", json={"youtube_id": "bad id; rm -rf /"})
    assert response.status_code == 422


def test_text_import_creates_playlist_and_reports_unresolved(authed: TestClient) -> None:
    text = "Meryl - EDF\n\nT-Jy - La vie que je mérite\nmorceau introuvable\nMeryl - EDF\n"
    response = authed.post("/api/imports/text", json={"text": text, "playlist_name": "Test"})
    assert response.status_code == 202
    assert response.json()["accepted"] == 3
    drain(authed)
    jobs = authed.get("/api/downloads").json()
    statuses = sorted(j["status"] for j in jobs)
    assert statuses == ["done", "done", "error"]
    assert any("Aucun résultat" in (j["error"] or "") for j in jobs)
    playlist = authed.get("/api/playlists").json()[0]
    assert (playlist["name"], playlist["track_count"]) == ("Test", 2)


def test_playlist_url_validated(authed: TestClient) -> None:
    response = authed.post("/api/imports/playlist", json={"url": "https://example.com/?list=x"})
    assert response.status_code == 422


def test_library_views_search_and_favorites(authed: TestClient) -> None:
    for name, artist in (("Montoya", "DJ Ramses"), ("Bouge", "Shannon"), ("Déjà vu", "Beyoncé")):
        download(authed, fake_id(name), title=name, artists=[artist], kind="official")
    drain(authed)
    assert authed.get("/api/tracks").json()["total"] == 3
    # FTS : préfixe et accents ignorés.
    hits = authed.get("/api/tracks", params={"q": "beyon"}).json()["items"]
    assert [t["title"] for t in hits] == ["Déjà vu"]
    assert authed.get("/api/tracks", params={"q": "deja"}).json()["total"] == 1
    assert authed.get("/api/tracks", params={"q": '"; DROP'}).json()["total"] == 0

    track_id = hits[0]["id"]
    assert authed.put(f"/api/tracks/{track_id}/favorite", json={"favorite": True}).json()[
        "favorite"
    ]
    favorites = authed.get("/api/tracks", params={"view": "favorites"}).json()["items"]
    assert [t["id"] for t in favorites] == [track_id]

    assert authed.post(f"/api/tracks/{track_id}/played").status_code == 204
    most = authed.get("/api/tracks", params={"view": "most_played"}).json()["items"]
    assert most[0]["play_count"] == 1

    artists = {a["name"] for a in authed.get("/api/artists").json()}
    assert artists == {"DJ Ramses", "Shannon", "Beyoncé"}


def test_sort_by_last_played_and_play_count(authed: TestClient) -> None:
    for name in ("Un", "Deux", "Trois"):
        download(authed, fake_id(name), title=name, artists=["Artiste"], kind="official")
    drain(authed)
    by_title = {t["title"]: t["id"] for t in authed.get("/api/tracks").json()["items"]}
    for title in ("Deux", "Deux", "Un"):
        assert authed.post(f"/api/tracks/{by_title[title]}/played").status_code == 204

    def titles(sort: str) -> list[str]:
        items = authed.get("/api/tracks", params={"sort": sort}).json()["items"]
        return [t["title"] for t in items]

    # Dernier écouté d'abord, jamais écouté à la fin.
    assert titles("played") == ["Un", "Deux", "Trois"]
    assert titles("plays") == ["Deux", "Un", "Trois"]


def test_playlist_summary_exposes_last_played(authed: TestClient) -> None:
    playlist = authed.post("/api/playlists", json={"name": "Route"}).json()
    assert authed.get("/api/playlists").json()[0]["last_played_at"] is None
    assert authed.post(f"/api/playlists/{playlist['id']}/played").status_code == 204
    assert authed.get("/api/playlists").json()[0]["last_played_at"] is not None


def test_edit_metadata_rewrites_a_new_file(authed: TestClient, settings: Settings) -> None:
    download(authed, fake_id("edit"), title="Vieux titre", artists=["X"], kind="official")
    drain(authed)
    track = first_track(authed)
    old_path = settings.media_dir / track["audio_url"].removeprefix("/media/")
    response = authed.patch(
        f"/api/tracks/{track['id']}", json={"title": "Nouveau titre", "year": 2024, "album": ""}
    )
    assert response.status_code == 200, response.text
    updated = response.json()
    assert updated["title"] == "Nouveau titre"
    assert updated["album"] is None
    assert updated["audio_url"] != track["audio_url"]
    assert not old_path.exists()
    new_path = settings.media_dir / updated["audio_url"].removeprefix("/media/")
    assert read_tags(new_path)["title"] == "Nouveau titre"
    assert authed.get("/api/tracks", params={"q": "nouveau"}).json()["total"] == 1


def test_replace_cover(authed: TestClient, settings: Settings, png_fixture: Path) -> None:
    download(authed, fake_id("cover"), title="T", artists=["X"], kind="official")
    drain(authed)
    track = first_track(authed)
    with png_fixture.open("rb") as fh:
        response = authed.put(
            f"/api/tracks/{track['id']}/cover", files={"file": ("c.png", fh, "image/png")}
        )
    assert response.status_code == 200, response.text
    body = response.json()
    files = {
        key: settings.media_dir / body[key].removeprefix("/media/")
        for key in ("cover_small_url", "cover_url", "cover_large_url")
    }
    # Jeu AVIF en trois tailles ; la vignette de liste est bien plus légère que le plein écran.
    assert all(f.read_bytes()[4:12] == b"ftypavif" for f in files.values())
    assert files["cover_small_url"].stat().st_size < files["cover_large_url"].stat().st_size
    # Les tags du fichier audio gardent une pochette (JPEG : les lecteurs ignorent l'AVIF en tag).
    audio_file = settings.media_dir / body["audio_url"].removeprefix("/media/")
    assert read_tags(audio_file).get("cover") == "yes"
    bad = authed.put(
        f"/api/tracks/{track['id']}/cover", files={"file": ("x.png", b"not an image", "image/png")}
    )
    assert bad.status_code == 422


def test_delete_track_removes_files(authed: TestClient, settings: Settings) -> None:
    download(authed, fake_id("del"), title="T", artists=["X"], kind="official")
    drain(authed)
    track = first_track(authed)
    path = settings.media_dir / track["audio_url"].removeprefix("/media/")
    playlist = authed.post("/api/playlists", json={"name": "P"}).json()
    authed.post(f"/api/playlists/{playlist['id']}/items", json={"track_ids": [track["id"]]})
    assert authed.delete(f"/api/tracks/{track['id']}").status_code == 204
    assert not path.exists()
    assert authed.get("/api/tracks").json()["total"] == 0
    assert authed.get(f"/api/playlists/{playlist['id']}").json()["track_count"] == 0


def test_playlist_crud_and_reorder(authed: TestClient) -> None:
    ids = []
    for name in ("A", "B", "C"):
        download(authed, fake_id(name), title=name, artists=[f"Artiste {name}"], kind="official")
    drain(authed)
    ids = [t["id"] for t in authed.get("/api/tracks", params={"sort": "title"}).json()["items"]]
    playlist = authed.post("/api/playlists", json={"name": "Soirée"}).json()
    detail = authed.post(f"/api/playlists/{playlist['id']}/items", json={"track_ids": ids}).json()
    assert [i["track"]["title"] for i in detail["items"]] == ["A", "B", "C"]

    last_item = detail["items"][2]["item_id"]
    moved = authed.patch(
        f"/api/playlists/{playlist['id']}/items/{last_item}", json={"to_index": 0}
    ).json()
    assert [i["track"]["title"] for i in moved["items"]] == ["C", "A", "B"]

    removed = authed.delete(f"/api/playlists/{playlist['id']}/items/{moved['items'][1]['item_id']}")
    assert [i["track"]["title"] for i in removed.json()["items"]] == ["C", "B"]

    renamed = authed.patch(f"/api/playlists/{playlist['id']}", json={"name": "Afters"}).json()
    assert renamed["name"] == "Afters"
    assert authed.delete(f"/api/playlists/{playlist['id']}").status_code == 204
    assert authed.get("/api/playlists").json() == []


def test_playlists_are_private_per_user(authed: TestClient, db: Any) -> None:
    from musix.auth.hashing import hash_password
    from musix.db.models import Playlist

    other = User(username="bob", password_hash=hash_password("x" * 12))
    db.add(other)
    db.commit()
    playlist = Playlist(user_id=other.id, name="Privée")
    db.add(playlist)
    db.commit()
    assert authed.get(f"/api/playlists/{playlist.id}").status_code == 404
    assert authed.delete(f"/api/playlists/{playlist.id}").status_code == 404


def test_double_enqueue_downloads_only_once(authed: TestClient) -> None:
    job = download(authed, fake_id("double"), title="Double", artists=["X"], kind="official")
    jobs_ctx = authed.app.state.jobs  # type: ignore[attr-defined]
    portal = authed.portal
    assert portal is not None
    portal.call(jobs_ctx.queue.enqueue, "download_track", job["id"])
    drain(authed)
    final = next(j for j in authed.get("/api/downloads").json() if j["id"] == job["id"])
    assert final["status"] == "done"
    assert final["attempts"] == 1
    assert authed.get("/api/tracks").json()["total"] == 1


def test_interrupted_jobs_are_recovered(authed: TestClient, db: Any, user: User) -> None:
    from musix.db.models import DownloadJob
    from musix.jobs.tasks import recover_jobs

    stuck = DownloadJob(
        user_id=user.id,
        youtube_id=fake_id("stuck"),
        hint={"title": "Coincé", "artists": ["X"], "kind": "official"},
        status="downloading",
        progress=0.4,
    )
    db.add(stuck)
    db.commit()
    portal = authed.portal
    assert portal is not None
    assert portal.call(recover_jobs, authed.app.state.jobs) == 1  # type: ignore[attr-defined]
    drain(authed)
    final = next(j for j in authed.get("/api/downloads").json() if j["id"] == stuck.id)
    assert final["status"] == "done"


def test_fts_stays_consistent_with_concurrent_downloads(authed: TestClient) -> None:
    """Plusieurs téléchargements simultanés : chaque titre se retrouve par la recherche
    plein texte, et pointe vers le bon morceau."""
    words = ("alpha", "bravo", "charlie", "delta", "echo", "fox")
    titles = [f"Concurrent {word}" for word in words]
    for title in titles:
        download(authed, fake_id(title), title=title, artists=["Groupe Test"], kind="official")
    drain(authed)
    assert authed.get("/api/tracks").json()["total"] == len(titles)
    for title in titles:
        word = title.split()[1]
        hits = authed.get("/api/tracks", params={"q": word}).json()["items"]
        assert [t["title"] for t in hits] == [title], f"recherche « {word} » → {hits}"


def test_radio_returns_other_library_tracks_in_seeded_random_order(authed: TestClient) -> None:
    for i in range(5):
        download(authed, fake_id(f"radio{i}"), title=f"Radio {i}", artists=["Leto"])
    drain(authed)
    tracks = authed.get("/api/tracks").json()["items"]
    origin = tracks[0]["id"]
    first = authed.get(f"/api/tracks/{origin}/radio?seed=3").json()
    again = authed.get(f"/api/tracks/{origin}/radio?seed=3").json()
    ids = [t["id"] for t in first]
    assert origin not in ids
    assert len(ids) == len(set(ids)) == len(tracks) - 1
    assert ids == [t["id"] for t in again]  # même graine : même ordre (reproductible)
    assert len(authed.get(f"/api/tracks/{origin}/radio?limit=2").json()) == 2
    assert authed.get("/api/tracks/999999/radio").status_code == 404


def test_youtube_radio_lists_everything_and_downloads_on_demand(authed: TestClient) -> None:
    download(authed, fake_id("radio-seed"), title="Depart", artists=["Leto"])
    drain(authed)
    seed = authed.get("/api/tracks").json()["items"][0]

    # Toute la radio est listée (moins le départ et la version live), rien n'est téléchargé.
    listed = authed.post("/api/radio/suggestions", json={"seed_track_id": seed["id"]}).json()
    titles = [s["title"] for s in listed]
    assert len(listed) == 11
    assert "Suggestion 2 (Live)" not in titles
    assert all(s["track"] is None for s in listed)
    assert all(not j["radio"] for j in authed.get("/api/downloads").json())

    # Seules les 3 premières (ou celle qu'on choisit) se téléchargent.
    wanted = [listed[0], listed[1], listed[5]]
    started = authed.post("/api/radio/prefetch", json={"items": wanted}).json()
    assert [i["youtube_id"] for i in started] == [w["youtube_id"] for w in wanted]
    assert all(not i["downloaded"] for i in started)
    drain(authed)
    query = "&".join(f"jobs={i['job_id']}" for i in started)
    status = authed.get(f"/api/radio/status?{query}").json()
    assert all(i["downloaded"] and i["ready"] and i["track"] for i in status)

    # Hors bibliothèque tant qu'on ne les garde pas ; « Ajouts » non plus.
    library = {t["title"] for t in authed.get("/api/tracks").json()["items"]}
    assert not library & {i["track"]["title"] for i in status}
    assert all(not j["radio"] for j in authed.get("/api/downloads").json())

    # Relister en excluant ce qui a été proposé ; celles déjà téléchargées reviennent prêtes.
    again = authed.post("/api/radio/suggestions", json={"seed_track_id": seed["id"]}).json()
    assert {s["youtube_id"] for s in again if s["track"]} == {w["youtube_id"] for w in wanted}
    rest = authed.post(
        "/api/radio/suggestions",
        json={"seed_track_id": seed["id"], "exclude": [s["youtube_id"] for s in listed]},
    ).json()
    assert rest == []

    # Mis en favori : gardé, il entre dans la bibliothèque.
    kept = status[0]["track"]
    authed.put(f"/api/tracks/{kept['id']}/favorite", json={"favorite": True})
    assert kept["title"] in {t["title"] for t in authed.get("/api/tracks").json()["items"]}


def test_recommendations_follow_recent_listening(authed: TestClient) -> None:
    download(authed, fake_id("reco-seed"), title="Ecoute", artists=["Leto"])
    drain(authed)
    seed = authed.get("/api/tracks").json()["items"][0]
    assert authed.post(f"/api/tracks/{seed['id']}/played").status_code == 204

    response = authed.get("/api/recommendations?refresh=true")
    assert response.status_code == 200, response.text
    recos = response.json()
    assert recos  # la radio (factice) du morceau écouté
    assert {r["because"] for r in recos} == {seed["title"]}
    assert seed["youtube_id"] not in {r["youtube_id"] for r in recos}  # déjà écouté
    assert "Suggestion 2 (Live)" not in {r["title"] for r in recos}
    assert all(r["track"] is None for r in recos)  # pas encore téléchargées


def test_recommendations_are_downloaded_ahead(authed: TestClient) -> None:
    download(authed, fake_id("reco-ahead"), title="Source", artists=["Leto"])
    drain(authed)
    seed = authed.get("/api/tracks").json()["items"][0]
    authed.post(f"/api/tracks/{seed['id']}/played")
    first = authed.get("/api/recommendations?refresh=true").json()
    assert first
    assert all(r["track"] is None for r in first)
    drain(authed)  # téléchargements d'avance lancés par l'affichage
    again = authed.get("/api/recommendations?refresh=true").json()
    assert all(r["track"] is not None for r in again)  # toutes prêtes : lancement instantané
    # Toujours hors bibliothèque (radio) tant qu'on ne les garde pas.
    library = {t["id"] for t in authed.get("/api/tracks").json()["items"]}
    assert not library & {r["track"]["id"] for r in again}


def test_playlist_continuation_mixes_several_seeds(authed: TestClient) -> None:
    """Fin de playlist (D-052) : radios croisées de plusieurs morceaux, sans les reproposer."""
    for name in ("suite-a", "suite-b", "suite-c"):
        download(authed, fake_id(name), title=name.title(), artists=["Leto"])
    drain(authed)
    seeds = [t["id"] for t in authed.get("/api/tracks").json()["items"][:3]]
    mixed = authed.post("/api/radio/suggestions", json={"seed_track_ids": seeds}).json()
    ids = [s["youtube_id"] for s in mixed]
    assert len(ids) == len(set(ids)) > 11  # plus large qu'une seule radio
    seed_yt = {t["youtube_id"] for t in authed.get("/api/tracks").json()["items"][:3]}
    assert not seed_yt & set(ids)
    assert all("(Live)" not in s["title"] for s in mixed)
