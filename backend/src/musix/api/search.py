"""Recherche YouTube Music / YouTube."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from musix.db.models import DownloadJob, Track
from musix.deps import CurrentUserDep, DbDep, JobsDep
from musix.youtube.ytdlp import YtDlpError

router = APIRouter(prefix="/api", tags=["search"])

ACTIVE_STATUSES = ("queued", "downloading", "processing")


class SearchResultOut(BaseModel):
    youtube_id: str
    title: str
    artists: list[str]
    album: str | None
    duration_s: float | None
    thumbnail: str | None
    kind: str
    flags: list[str]
    score: float
    track_id: int | None
    job_status: str | None


class ArtistMatchOut(BaseModel):
    name: str
    photo_url: str | None


@router.get("/search/artist")
async def search_artist(
    jobs: JobsDep,
    _user: CurrentUserDep,
    q: str = Query(min_length=1, max_length=200),
) -> ArtistMatchOut | None:
    """L'artiste dont le nom est la requête (« Nekfeu »), pour le mettre en tête des résultats ;
    rien pour une requête de titre. YouTube Music indisponible : rien non plus (pas d'erreur,
    les morceaux s'affichent quand même)."""
    try:
        match = await jobs.search.artist_match(q)
    except Exception:
        return None
    return ArtistMatchOut(name=match.name, photo_url=match.photo_url) if match else None


@router.get("/search")
async def search(
    jobs: JobsDep,
    db: DbDep,
    user: CurrentUserDep,
    q: str = Query(min_length=1, max_length=200),
) -> list[SearchResultOut]:
    try:
        results = await jobs.search.search(q)
    except YtDlpError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(exc)) from exc
    ids = [r.candidate.youtube_id for r in results]

    def lookup() -> tuple[dict[str | None, int], dict[str, str]]:
        # Compréhensions volontaires : dict() refuse les Row de SQLAlchemy 2.1 (TypeError).
        library_rows = db.execute(
            select(Track.youtube_id, Track.id).where(Track.youtube_id.in_(ids))
        )
        in_library = {yid: track_id for yid, track_id in library_rows}  # noqa: C416
        job_rows = db.execute(
            select(DownloadJob.youtube_id, DownloadJob.status).where(
                DownloadJob.user_id == user.id,
                DownloadJob.youtube_id.in_(ids),
                DownloadJob.status.in_(ACTIVE_STATUSES),
            )
        )
        active = {yid: job_status for yid, job_status in job_rows}  # noqa: C416
        return in_library, active

    # SQLite hors de la boucle d'événements (voir D-021).
    in_library, active = await run_in_threadpool(lookup)
    return [
        SearchResultOut(
            youtube_id=r.candidate.youtube_id,
            title=r.candidate.title,
            artists=r.candidate.artists,
            album=r.candidate.album,
            duration_s=r.candidate.duration_s,
            thumbnail=r.candidate.thumbnail,
            kind=r.kind,
            flags=r.flags,
            score=r.score,
            track_id=in_library.get(r.candidate.youtube_id),
            job_status=active.get(r.candidate.youtube_id),
        )
        for r in results
    ]
