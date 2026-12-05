"""Page d'artiste (D-043) : photo, tes titres, ses titres (jouables même pas téléchargés),
albums et singles. Fiche prise du catalogue ; récupérée à la volée la première fois."""

from __future__ import annotations

import asyncio
from typing import Any

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import and_, desc, select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from musix.api.radio import Suggestion
from musix.api.schemas import TrackOut
from musix.config import Settings
from musix.db.models import Artist, Track, User, UserTrack
from musix.deps import CurrentUserDep, DbDep, JobsDep, SettingsDep
from musix.library.artist_catalog import ensure_artist, fresh, main_artist, photo_urls, songs_of
from musix.library.dedupe import match_artist
from musix.search.ranking import Candidate, classify

router = APIRouter(prefix="/api/artists", tags=["artists"])

#: Première visite d'un artiste inconnu : on attend sa fiche au plus ce délai.
FIRST_FETCH_TIMEOUT_S = 8.0


class ReleaseOut(BaseModel):
    title: str
    browse_id: str | None
    year: str | None
    thumbnail: str | None
    kind: str


class ArtistPageOut(BaseModel):
    name: str
    found: bool
    photo_url: str | None
    photo_small_url: str | None
    description: str | None
    library: list[TrackOut]
    songs: list[Suggestion]
    releases: list[ReleaseOut]


def build_suggestions(
    db: Session,
    user: User,
    settings: Settings,
    items: list[dict[str, Any]],
    extra_ids: list[int] | None = None,
) -> tuple[list[Suggestion], dict[int, UserTrack]]:
    """Titres YouTube (catalogue d'artiste, album, mix) → suggestions jouables : `track`
    renseigné quand le morceau est déjà là et prêt (lecture immédiate)."""
    known = {
        t.youtube_id: t
        for t in db.scalars(
            select(Track).where(Track.youtube_id.in_([i["youtube_id"] for i in items]))
        )
    }
    ids = [t.id for t in known.values()] + (extra_ids or [])
    states = {
        s.track_id: s
        for s in db.scalars(
            select(UserTrack).where(and_(UserTrack.user_id == user.id, UserTrack.track_id.in_(ids)))
        )
    }
    out: list[Suggestion] = []
    for item in items:
        candidate = Candidate(**item)
        track = known.get(candidate.youtube_id)
        ready = track is not None and (
            track.analysis_version is not None or not settings.analysis_enabled
        )
        out.append(
            Suggestion(
                youtube_id=candidate.youtube_id,
                title=candidate.title,
                artists=candidate.artists,
                album=candidate.album,
                duration_s=candidate.duration_s,
                thumbnail=candidate.thumbnail,
                kind=classify(candidate)[0],
                track=TrackOut.build(track, states.get(track.id))
                if ready and track is not None
                else None,
            )
        )
    return out, states


def _build(
    db: Session, user: User, name: str, row: Artist | None, settings: Settings
) -> ArtistPageOut:
    key = match_artist(name)
    tracks = list(
        db.scalars(
            select(Track)
            .where(Track.match_artist == key, Track.radio.is_(False))
            .order_by(desc(Track.created_at))
        )
    )
    catalog = songs_of(row) if row and row.found else []
    songs, states = build_suggestions(db, user, settings, catalog, [t.id for t in tracks])
    small, large = photo_urls(row)
    data: dict[str, Any] = row.data if row and row.found else {}
    return ArtistPageOut(
        name=row.name if row and row.found else name,
        found=bool(row and row.found),
        photo_url=large,
        photo_small_url=small,
        description=data.get("description"),
        library=[TrackOut.build(t, states.get(t.id)) for t in tracks],
        songs=songs,
        releases=[ReleaseOut(**r) for r in data.get("releases") or []],
    )


@router.get("/{name}/page")
async def artist_page(
    name: str, db: DbDep, user: CurrentUserDep, jobs: JobsDep, settings: SettingsDep
) -> ArtistPageOut:
    name = main_artist(name)
    key = match_artist(name)
    row = await run_in_threadpool(lambda: db.scalar(select(Artist).where(Artist.match_name == key)))
    if row is None:
        try:  # première visite : on attend la fiche (1 à 3 s), dans une limite raisonnable
            row = await asyncio.wait_for(ensure_artist(jobs, name), FIRST_FETCH_TIMEOUT_S)
        except TimeoutError:
            await jobs.queue.enqueue("prefetch_artist", name)
    elif not fresh(row):
        await jobs.queue.enqueue("prefetch_artist", name)  # page servie tout de suite, à jour après
    if row is not None:
        db.expire_all()
        row = await run_in_threadpool(
            lambda: db.scalar(select(Artist).where(Artist.match_name == key))
        )
    return await run_in_threadpool(_build, db, user, name, row, settings)
