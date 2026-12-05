"""État du lecteur (reprise de lecture) et paroles synchronisées (LRCLIB, avec cache)."""

from __future__ import annotations

import json
from datetime import timedelta
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from starlette.concurrency import run_in_threadpool

from musix.db.base import utcnow
from musix.db.models import Lyrics, PlayerState, Track
from musix.deps import CurrentUserDep, DbDep, JobsDep
from musix.i18n import t

router = APIRouter(prefix="/api", tags=["player"])

LRCLIB = "https://lrclib.net/api"
MAX_STATE_BYTES = 256 * 1024
# Une absence de paroles est remémorée 7 jours avant de redemander (LRCLIB s'enrichit).
NEGATIVE_TTL = timedelta(days=7)
DURATION_TOLERANCE_S = 4.0


class StateIn(BaseModel):
    state: dict[str, Any]

    @field_validator("state")
    @classmethod
    def not_too_big(cls, value: dict[str, Any]) -> dict[str, Any]:
        if len(json.dumps(value)) > MAX_STATE_BYTES:
            raise ValueError(t("état du lecteur trop volumineux", "player state too large"))
        return value


class StateOut(BaseModel):
    state: dict[str, Any] = Field(default_factory=dict)
    updated_at: str | None = None


class LyricsOut(BaseModel):
    found: bool
    synced: str | None = None
    plain: str | None = None
    instrumental: bool = False


@router.get("/player/state")
def get_state(db: DbDep, user: CurrentUserDep) -> StateOut:
    row = db.get(PlayerState, user.id)
    if row is None:
        return StateOut()
    return StateOut(state=row.state, updated_at=row.updated_at.isoformat())


@router.put("/player/state")
def put_state(body: StateIn, db: DbDep, user: CurrentUserDep) -> StateOut:
    # Upsert : deux envois simultanés (deux onglets, reconnexion) créaient deux fois la ligne.
    now = utcnow()
    db.execute(
        sqlite_insert(PlayerState)
        .values(user_id=user.id, state=body.state, updated_at=now)
        .on_conflict_do_update(
            index_elements=[PlayerState.user_id], set_={"state": body.state, "updated_at": now}
        )
    )
    db.commit()
    return StateOut(state=body.state, updated_at=now.isoformat())


def _from_payload(data: dict[str, Any]) -> LyricsOut:
    synced = data.get("syncedLyrics") or None
    plain = data.get("plainLyrics") or None
    instrumental = bool(data.get("instrumental"))
    return LyricsOut(
        found=bool(synced or plain or instrumental),
        synced=synced,
        plain=plain,
        instrumental=instrumental,
    )


def _main_artist(artist: str) -> str:
    return artist.split(",")[0].split("&")[0].strip()


async def fetch_lrclib(client: httpx.AsyncClient, track: Track) -> LyricsOut:
    """`/get` (signature exacte) puis `/search` (durée la plus proche) en repli."""
    params = {
        "artist_name": _main_artist(track.artist),
        "track_name": track.title,
        "duration": str(round(track.duration_s)),
    }
    if track.album:
        params["album_name"] = track.album
    response = await client.get(f"{LRCLIB}/get", params=params, timeout=10)
    if response.status_code == 200:
        return _from_payload(response.json())
    response = await client.get(
        f"{LRCLIB}/search",
        params={"track_name": track.title, "artist_name": _main_artist(track.artist)},
        timeout=10,
    )
    if response.status_code != 200:
        return LyricsOut(found=False)
    candidates = [c for c in response.json() if isinstance(c, dict)]
    close = [
        c
        for c in candidates
        if c.get("duration")
        and abs(float(c["duration"]) - track.duration_s) <= DURATION_TOLERANCE_S
    ]
    close.sort(
        key=lambda c: (not c.get("syncedLyrics"), abs(float(c["duration"]) - track.duration_s))
    )
    return _from_payload(close[0]) if close else LyricsOut(found=False)


@router.get("/tracks/{track_id}/lyrics")
async def get_lyrics(track_id: int, db: DbDep, _user: CurrentUserDep, jobs: JobsDep) -> LyricsOut:
    def read_cache() -> tuple[Track | None, Lyrics | None]:
        return db.get(Track, track_id), db.get(Lyrics, track_id)

    # SQLite hors de la boucle d'événements (voir D-021).
    track, cached = await run_in_threadpool(read_cache)
    if track is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("Morceau introuvable", "Track not found"))
    if cached is not None and (cached.found or utcnow() - cached.fetched_at < NEGATIVE_TTL):
        return LyricsOut(
            found=cached.found,
            synced=cached.synced,
            plain=cached.plain,
            instrumental=cached.instrumental,
        )
    try:
        result = await fetch_lrclib(jobs.http, track)
    except httpx.HTTPError as exc:
        # Pas de mise en cache d'une panne réseau : on réessaiera au prochain affichage.
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY, t("LRCLIB injoignable", "LRCLIB unreachable")
        ) from exc

    def save(cached: Lyrics | None) -> None:
        if cached is None:
            cached = Lyrics(track_id=track_id)
            db.add(cached)
        cached.found = result.found
        cached.synced = result.synced
        cached.plain = result.plain
        cached.instrumental = result.instrumental
        cached.fetched_at = utcnow()
        db.commit()

    await run_in_threadpool(save, cached)
    return result
