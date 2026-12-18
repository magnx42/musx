"""Bilan de l'année et playlists automatiques (D-063)."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from musix.api import mixes
from musix.db.base import utcnow
from musix.db.models import PlayEvent, Track, User, UserTrack
from musix.library.wrapped import Listen, compute, local_time, longest_streak

from .conftest import csrf_headers, login


def _listen(
    track_id: int,
    artist: str,
    when: datetime,
    *,
    plays: int = 1,
    bpm: float | None = 120.0,
    camelot: str | None = "8A",
    timed: bool = True,
) -> Listen:
    return Listen(
        track_id=track_id,
        artist_key=artist.lower(),
        artist=artist,
        title=f"Titre {track_id}",
        duration_s=180,
        bpm=bpm,
        camelot=camelot,
        plays=plays,
        played_at=when.replace(tzinfo=UTC),
        local=when if timed else None,
    )


def test_compute_counts_tops_and_moments() -> None:
    old = _listen(9, "Ancien", datetime(2025, 6, 1, 12))
    listens = [
        old,
        _listen(1, "Nekfeu", datetime(2026, 12, 1, 23), bpm=90, camelot="8A"),
        _listen(1, "Nekfeu", datetime(2026, 12, 2, 23, 30), bpm=90, camelot="8A"),
        _listen(2, "Nekfeu", datetime(2026, 12, 3, 8), bpm=130, camelot="8B"),
        _listen(3, "Ancien", datetime(2026, 12, 5, 14), bpm=None, camelot=None),
        # Reprise des compteurs : 4 écoutes, sans heure ni jour.
        _listen(4, "Damso", datetime(2026, 12, 10, 9), plays=4, timed=False, camelot="5A"),
    ]
    w = compute(2026, listens, {"nekfeu": "Nekfeu"})
    assert (w.plays, w.tracks, w.artists) == (8, 4, 3)
    assert w.minutes == 8 * 3
    assert w.new_artists == 2  # Ancien était déjà écouté en 2025
    assert w.since == date(2026, 12, 1)
    assert w.until == date(2026, 12, 10)
    assert [a.name for a in w.top_artists] == ["Damso", "Nekfeu", "Ancien"]
    assert w.top_tracks[0].track_id == 4
    # Les écoutes estimées ne comptent ni dans les heures ni dans les jours.
    assert sum(w.hours) == 4
    assert w.hours[23] == 2
    assert [d.date.day for d in w.days] == [1, 2, 3, 5]
    assert w.streak == 3
    assert w.night_share == 0.5
    assert w.morning_share == 0.25
    assert w.first_track_id == 1
    assert w.bpm == round((90 * 2 + 130 + 120 * 4) / 7, 1)
    assert w.fastest is not None
    assert w.fastest.track_id == 2
    assert w.keys[0] == ("5A", 4)
    assert w.minor_share == 6 / 7


def test_compute_empty_year_and_helpers() -> None:
    w = compute(2030, [_listen(1, "A", datetime(2026, 1, 1, 10))])
    assert w.plays == 0
    assert w.top_artists == []
    assert w.bpm is None
    assert longest_streak([date(2026, 1, 1), date(2026, 1, 3), date(2026, 1, 4)]) == 2
    assert longest_streak([]) == 0
    played = datetime(2026, 12, 31, 23, 30, tzinfo=UTC)
    # Paris l'hiver (+60 min) : déjà le 1er janvier en heure locale.
    assert local_time(played, 60, False) == datetime(2027, 1, 1, 0, 30)
    assert local_time(played, None, False) is None
    assert local_time(played, 60, True) is None


def _track(db: Session, i: int, artist: str = "Artiste Test", **extra: object) -> Track:
    track = Track(
        title=f"Titre {i}",
        artist=artist,
        youtube_id=f"yt{i:09d}",
        duration_s=200,
        audio_path=f"audio/t{i}.m4a",
        match_artist=artist.lower(),
        match_title=f"titre {i}",
        **extra,
    )
    db.add(track)
    db.flush()
    return track


def test_played_records_a_dated_listen_and_wrapped_reads_it(
    client: TestClient, db: Session, user: User
) -> None:
    tracks = [_track(db, i, bpm=100 + i, camelot="8A") for i in range(3)]
    db.commit()
    assert login(client) == 200
    headers = csrf_headers(client)
    for track, times in zip(tracks, (3, 2, 1), strict=True):
        for _ in range(times):
            response = client.post(
                f"/api/tracks/{track.id}/played", json={"utc_offset_min": 60}, headers=headers
            )
            assert response.status_code == 204
    # Ancien client, sans corps : l'écoute compte, sans heure locale.
    assert client.post(f"/api/tracks/{tracks[0].id}/played", headers=headers).status_code == 204
    bad = client.post(
        f"/api/tracks/{tracks[0].id}/played", json={"utc_offset_min": 5000}, headers=headers
    )
    assert bad.status_code == 422

    events = list(db.scalars(select(PlayEvent).where(PlayEvent.user_id == user.id)))
    assert len(events) == 7
    assert sum(1 for e in events if e.utc_offset_min == 60) == 6

    year = utcnow().year
    data = client.get(f"/api/wrapped?year={year}").json()
    assert data["plays"] == 7
    assert data["top_tracks"][0]["track"]["id"] == tracks[0].id
    assert data["top_tracks"][0]["plays"] == 4
    assert data["top_artists"][0]["name"] == "Artiste Test"
    assert sum(data["hours"]) == 6
    assert data["keys"] == [{"camelot": "8A", "plays": 7}]
    assert data["first"]["track"]["id"] == tracks[0].id
    assert year in data["years"]
    empty = client.get("/api/wrapped?year=2001").json()
    assert empty["plays"] == 0
    assert empty["top_tracks"] == []


def test_wrapped_is_private_to_each_account(client: TestClient, db: Session, user: User) -> None:
    other = User(username="bob", password_hash=user.password_hash)
    db.add(other)
    db.flush()
    track = _track(db, 1)
    db.add(PlayEvent(user_id=other.id, track_id=track.id, played_at=utcnow()))
    db.commit()
    assert login(client) == 200
    assert client.get("/api/wrapped").json()["plays"] == 0


def test_mix_playlist_only_created_on_request(client: TestClient, db: Session, user: User) -> None:
    tracks = [_track(db, i, radio=True) for i in range(105)]
    now = utcnow()
    for i, track in enumerate(tracks):
        db.add(PlayEvent(user_id=user.id, track_id=track.id, played_at=now, plays=200 - i))
    db.add(
        PlayEvent(
            user_id=user.id,
            track_id=tracks[104].id,
            played_at=datetime(2020, 5, 1, tzinfo=UTC),
            plays=900,
        )
    )
    db.commit()
    assert login(client) == 200
    headers = csrf_headers(client)

    # Regarder la rétro ne crée rien.
    assert client.get(f"/api/wrapped?year={now.year}").json()["playlist_id"] is None
    assert client.get("/api/playlists").json() == []

    response = client.post("/api/wrapped/playlist", json={"year": now.year}, headers=headers)
    assert response.status_code == 201, response.text
    mix = response.json()
    assert (mix["name"], mix["track_count"], mix["created"]) == (f"Mix {now.year}", 100, True)
    detail = client.get(f"/api/playlists/{mix['id']}").json()
    assert [i["track"]["id"] for i in detail["items"]] == [tr.id for tr in tracks[:100]]
    assert client.get(f"/api/wrapped?year={now.year}").json()["playlist_id"] == mix["id"]

    # Deuxième appui : la même, avec les retouches gardées.
    item = detail["items"][0]["item_id"]
    client.delete(f"/api/playlists/{mix['id']}/items/{item}", headers=headers)
    again = client.post("/api/wrapped/playlist", json={"year": now.year}, headers=headers).json()
    assert (again["id"], again["track_count"], again["created"]) == (mix["id"], 99, False)
    assert len(client.get("/api/playlists").json()) == 1

    # Supprimée : le bouton la recrée ; une année sans écoute n'en crée pas.
    client.delete(f"/api/playlists/{mix['id']}", headers=headers)
    assert client.get(f"/api/wrapped?year={now.year}").json()["playlist_id"] is None
    recreated = client.post("/api/wrapped/playlist", json={"year": now.year}, headers=headers)
    assert recreated.json()["created"] is True
    empty = client.post("/api/wrapped/playlist", json={"year": 2001}, headers=headers)
    assert empty.status_code == 409


def test_automatic_playlists(client: TestClient, db: Session, user: User) -> None:
    mixes._cache.clear()
    now = utcnow()
    tracks = [
        _track(
            db,
            i,
            year=2012 if i < 9 else None,
            bpm=80.0 if i % 2 else 115.0,
            camelot="4A" if i % 2 else "9B",
            analysis_version=4,
        )
        for i in range(20)
    ]
    # Écoutes : 10 morceaux joués deux fois ce mois-ci, à 23 h heure de Paris.
    late = now.replace(hour=22, minute=0, second=0, microsecond=0) - timedelta(days=1)
    for track in tracks[:10]:
        db.add(UserTrack(user_id=user.id, track_id=track.id, play_count=2, last_played_at=late))
        for _ in range(2):
            db.add(PlayEvent(user_id=user.id, track_id=track.id, played_at=late, utc_offset_min=60))
    # Il y a un an.
    for track in tracks[10:16]:
        db.add(
            PlayEvent(
                user_id=user.id,
                track_id=track.id,
                played_at=now - timedelta(days=365),
                estimated=True,
            )
        )
    db.commit()
    assert login(client) == 200
    by_id = {m["id"]: m for m in client.get("/api/mixes").json()}
    assert {"on-repeat", "year-top", "night", "fresh", "unplayed", "decade-2010"} <= set(by_id)
    assert "morning" not in by_id
    assert by_id["year-top"]["title"] == f"Ton top {now.year}"
    assert len(by_id["on-repeat"]["tracks"]) == 10
    # Jamais écoutés : aucun des 10 morceaux joués.
    played = {f"yt{i:09d}" for i in range(10)}
    assert not played & {t["youtube_id"] for t in by_id["unplayed"]["tracks"]}
    assert len(by_id["decade-2010"]["tracks"]) == 9
    assert by_id["decade-2010"]["title"] == "Années 2010"
    assert len(by_id["throwback"]["tracks"]) == 6
    # Mélancolie (mineur, lent) et plein soleil (majeur, entraînant) : 10 morceaux chacun.
    assert len(by_id["melancholy"]["tracks"]) == 10
    assert len(by_id["sunny"]["tracks"]) == 10
    assert client.get("/api/mixes/night").json()["subtitle"] == "Ce que tu écoutes après 22 h"
