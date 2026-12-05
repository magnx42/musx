"""Radio : suggestions YouTube Music, toutes affichées, téléchargées à la demande (D-029, D-030).

- `POST /api/radio/suggestions` : la liste complète des suggestions du morceau de départ (moins
  ce qui a déjà été proposé et les versions live / sped up / 8D…). Celles déjà dans la
  bibliothèque arrivent avec leur morceau : rien à télécharger.
- `POST /api/radio/prefetch` : télécharge les suggestions demandées (les 3 prochaines, ou celle
  qu'on vient de toucher), marquées radio : hors bibliothèque tant qu'on ne les garde pas.
- `GET /api/radio/status` : progression ; `downloaded` (jouable tout de suite) et `ready`
  (téléchargé ET analysé : l'automix a un vrai plan de transition).
"""

from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from musix.api.downloads import DownloadIn, _create_download
from musix.api.schemas import DownloadHint, JobOut, SourceKind, TrackOut
from musix.automix.recommend import Seed, rank_recommendations
from musix.config import Settings
from musix.db.models import DownloadJob, Track, UserTrack
from musix.deps import CurrentUserDep, DbDep, JobsDep, SettingsDep
from musix.search.ranking import Candidate, classify
from musix.youtube.ytdlp import YOUTUBE_ID

router = APIRouter(prefix="/api/radio", tags=["radio"])


class SuggestionsIn(BaseModel):
    seed_track_id: int | None = None
    #: Plusieurs morceaux de départ (suite d'une playlist) : radios croisées, un son présent dans
    #: plusieurs d'entre elles colle mieux au style de l'ensemble (D-052).
    seed_track_ids: list[int] = Field(default_factory=list, max_length=12)
    #: Identifiants YouTube déjà proposés dans cette radio (et la file en cours).
    exclude: list[str] = Field(default_factory=list, max_length=2000)


class Suggestion(BaseModel):
    youtube_id: str
    title: str
    artists: list[str]
    album: str | None
    duration_s: float | None
    thumbnail: str | None
    kind: str
    #: Déjà dans la bibliothèque (et analysé) : jouable tout de suite, sans téléchargement.
    track: TrackOut | None = None


class PrefetchItem(BaseModel):
    youtube_id: str = Field(pattern=YOUTUBE_ID.pattern)
    title: str = Field(max_length=512)
    artists: list[str] = Field(default_factory=list, max_length=20)
    album: str | None = Field(default=None, max_length=512)
    duration_s: float | None = Field(default=None, ge=0, le=6 * 3600)
    thumbnail: str | None = Field(default=None, max_length=2000)
    kind: SourceKind | None = None


class PrefetchIn(BaseModel):
    items: list[PrefetchItem] = Field(min_length=1, max_length=10)


class RadioItem(BaseModel):
    youtube_id: str
    job_id: int | None
    status: str
    progress: float = 0.0
    #: Fichier disponible : jouable (même avant la fin de l'analyse).
    downloaded: bool = False
    #: Téléchargé ET analysé : plan automix disponible.
    ready: bool = False
    track: TrackOut | None = None


def eligible(candidate: Candidate) -> bool:
    """Pas de version dérivée dans une radio (live, sped up, slowed, 8D, paroles, karaoké…)."""
    kind, flags = classify(candidate)
    return kind != "live" and not flags


def _analyzed(track: Track, settings: Settings) -> bool:
    return track.analysis_version is not None or not settings.analysis_enabled


def _state(db: Session, user_id: int, track_id: int) -> UserTrack | None:
    return db.scalar(
        select(UserTrack).where(UserTrack.user_id == user_id, UserTrack.track_id == track_id)
    )


def _item(db: Session, user_id: int, job: JobOut, settings: Settings) -> RadioItem:
    track = db.get(Track, job.track_id) if job.track_id is not None else None
    downloaded = job.status in ("done", "duplicate") and track is not None
    return RadioItem(
        youtube_id=job.youtube_id,
        job_id=job.id,
        status=job.status,
        progress=job.progress,
        downloaded=downloaded,
        ready=downloaded and track is not None and _analyzed(track, settings),
        track=TrackOut.build(track, _state(db, user_id, track.id))
        if downloaded and track is not None
        else None,
    )


@router.post("/suggestions")
async def suggestions(
    body: SuggestionsIn, db: DbDep, user: CurrentUserDep, jobs: JobsDep, settings: SettingsDep
) -> list[Suggestion]:
    ids = body.seed_track_ids or ([body.seed_track_id] if body.seed_track_id else [])
    seeds = [
        t
        for t in await run_in_threadpool(
            lambda: list(db.scalars(select(Track).where(Track.id.in_(ids))))
        )
        if t.youtube_id
    ]
    if not seeds:
        return []
    excluded = {*body.exclude, *(t.youtube_id for t in seeds if t.youtube_id)}
    if len(seeds) == 1 and seeds[0].youtube_id:
        candidates = await jobs.search.radio(seeds[0].youtube_id)
        picked = [c for c in candidates if c.youtube_id not in excluded and eligible(c)]
    else:

        async def radio_of(track: Track) -> tuple[Seed, list[Candidate]]:
            assert track.youtube_id
            try:
                found = await jobs.search.radio(track.youtube_id)
            except Exception:
                found = []  # une graine indisponible : les autres suffisent
            return Seed(track.youtube_id, track.title, 0), [c for c in found if eligible(c)]

        radios = await asyncio.gather(*(radio_of(t) for t in seeds[:6]))
        picked = [s.candidate for s in rank_recommendations(list(radios), excluded, 50)]

    def build() -> list[Suggestion]:
        known = {
            t.youtube_id: t
            for t in db.scalars(
                select(Track).where(Track.youtube_id.in_([c.youtube_id for c in picked]))
            )
        }
        out: list[Suggestion] = []
        for c in picked:
            track = known.get(c.youtube_id)
            ready = track is not None and _analyzed(track, settings)
            out.append(
                Suggestion(
                    youtube_id=c.youtube_id,
                    title=c.title,
                    artists=c.artists,
                    album=c.album,
                    duration_s=c.duration_s,
                    thumbnail=c.thumbnail,
                    kind=classify(c)[0],
                    track=TrackOut.build(track, _state(db, user.id, track.id))
                    if ready and track is not None
                    else None,
                )
            )
        return out

    return await run_in_threadpool(build)


@router.post("/prefetch")
async def prefetch(
    body: PrefetchIn, db: DbDep, user: CurrentUserDep, jobs: JobsDep, settings: SettingsDep
) -> list[RadioItem]:
    def create() -> list[tuple[RadioItem, int | None]]:
        out: list[tuple[RadioItem, int | None]] = []
        for item in body.items:
            hint = DownloadHint(
                title=item.title,
                artists=item.artists,
                album=item.album,
                duration_s=item.duration_s,
                thumbnail=item.thumbnail,
                kind=item.kind,
                radio=True,
            )
            job, to_enqueue = _create_download(
                db, user.id, DownloadIn(youtube_id=item.youtube_id, hint=hint)
            )
            out.append((_item(db, user.id, job, settings), to_enqueue))
        return out

    created = await run_in_threadpool(create)
    for _, job_id in created:
        if job_id is not None:
            await jobs.queue.enqueue("download_track", job_id)
    return [item for item, _ in created]


@router.get("/status")
def status(
    db: DbDep,
    user: CurrentUserDep,
    settings: SettingsDep,
    jobs: Annotated[list[int], Query(max_length=50)],
) -> list[RadioItem]:
    rows = db.scalars(
        select(DownloadJob).where(DownloadJob.user_id == user.id, DownloadJob.id.in_(jobs))
    )
    return [_item(db, user.id, JobOut.build(job), settings) for job in rows]
