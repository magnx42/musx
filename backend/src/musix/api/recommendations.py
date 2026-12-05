"""Recommandations de l'accueil : sons similaires aux écoutes des 30 derniers jours, téléchargés
ou non (D-032). Mise en cache 30 min par compte : l'accueil s'ouvre souvent."""

from __future__ import annotations

import asyncio
import time
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Query
from sqlalchemy import desc, select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from musix.api.downloads import DownloadIn, _create_download
from musix.api.radio import Suggestion, eligible
from musix.api.schemas import DownloadHint, TrackOut
from musix.automix.recommend import Scored, Seed, rank_recommendations
from musix.config import Settings
from musix.db.base import utcnow
from musix.db.models import Track, UserTrack
from musix.deps import CurrentUserDep, DbDep, JobsDep, SettingsDep
from musix.jobs.context import JobContext
from musix.search.ranking import Candidate, classify
from musix.youtube.thumbnails import resized

router = APIRouter(prefix="/api", tags=["recommendations"])

WINDOW = timedelta(days=30)
MAX_SEEDS = 6
CACHE_TTL_S = 1800
#: Cartes de l'accueil (~180 px affichés, écrans 2-3x).
CARD_THUMB = 480

_cache: dict[int, tuple[float, list[Recommendation]]] = {}


class Recommendation(Suggestion):
    because: str


def _seeds(db: Session, user_id: int) -> tuple[list[Seed], set[str]]:
    """Graines = écoutes des 30 derniers jours (les plus écoutées d'abord) ; à défaut, les
    derniers ajouts. Exclus = déjà écouté ce mois-ci (pas une découverte)."""
    since = utcnow() - WINDOW
    rows = db.execute(
        select(Track.youtube_id, Track.title, UserTrack.play_count)
        .join(UserTrack, UserTrack.track_id == Track.id)
        .where(
            UserTrack.user_id == user_id,
            UserTrack.last_played_at >= since,
            Track.youtube_id.is_not(None),
        )
        .order_by(desc(UserTrack.play_count), desc(UserTrack.last_played_at))
    ).all()
    played = {yt for yt, _, _ in rows if yt}
    seeds = [Seed(yt, title, plays) for yt, title, plays in rows[:MAX_SEEDS] if yt]
    if not seeds:
        recent = db.execute(
            select(Track.youtube_id, Track.title)
            .where(Track.youtube_id.is_not(None), Track.radio.is_(False))
            .order_by(desc(Track.created_at))
            .limit(MAX_SEEDS)
        ).all()
        seeds = [Seed(yt, title, 0) for yt, title in recent if yt]
    return seeds, played | {s.youtube_id for s in seeds}


@router.get("/recommendations")
async def recommendations(
    db: DbDep,
    user: CurrentUserDep,
    jobs: JobsDep,
    settings: SettingsDep,
    limit: Annotated[int, Query(ge=1, le=60)] = 24,
    refresh: bool = False,
) -> list[Recommendation]:
    cached = _cache.get(user.id)
    if cached and not refresh and time.monotonic() - cached[0] < CACHE_TTL_S:
        return cached[1][:limit]
    seeds, exclude = await run_in_threadpool(_seeds, db, user.id)

    async def radio(seed: Seed) -> tuple[Seed, list[Candidate]]:
        try:
            return seed, [c for c in await jobs.search.radio(seed.youtube_id) if eligible(c)]
        except Exception:
            return seed, []  # YouTube indisponible pour cette graine : les autres suffisent

    radios = await asyncio.gather(*(radio(s) for s in seeds))
    ranked = rank_recommendations(list(radios), exclude, 60)
    out = await run_in_threadpool(_build, db, user.id, ranked, settings)
    if out:  # un résultat vide (bibliothèque vide, YouTube injoignable) n'est jamais gardé
        _cache[user.id] = (time.monotonic(), out)
    shown = out[:limit]
    # Toutes les recommandations affichées sont téléchargées d'avance (fond, marquées radio :
    # hors bibliothèque tant qu'on ne les garde pas) : elles se lancent ensuite instantanément.
    missing = [r for r in shown if r.track is None]
    if missing:
        await _prefetch(db, user.id, jobs, missing)
    return shown


async def _prefetch(
    db: Session, user_id: int, jobs: JobContext, recos: list[Recommendation]
) -> None:
    def create() -> list[int]:
        to_enqueue: list[int] = []
        for r in recos:
            hint = DownloadHint(
                title=r.title,
                artists=r.artists,
                album=r.album,
                duration_s=r.duration_s,
                thumbnail=r.thumbnail,
                kind=r.kind if r.kind in ("official", "clip", "remix", "other") else None,
                radio=True,
            )
            _, job_id = _create_download(
                db, user_id, DownloadIn(youtube_id=r.youtube_id, hint=hint)
            )
            if job_id is not None:
                to_enqueue.append(job_id)
        return to_enqueue

    for job_id in await run_in_threadpool(create):
        await jobs.queue.enqueue("download_track", job_id)


def _build(
    db: Session, user_id: int, ranked: list[Scored], settings: Settings
) -> list[Recommendation]:
    known = {
        t.youtube_id: t
        for t in db.scalars(
            select(Track).where(Track.youtube_id.in_([s.candidate.youtube_id for s in ranked]))
        )
    }
    out: list[Recommendation] = []
    for scored in ranked:
        c: Candidate = scored.candidate
        track = known.get(c.youtube_id)
        ready = track is not None and (
            track.analysis_version is not None or not settings.analysis_enabled
        )
        state = (
            db.scalar(
                select(UserTrack).where(
                    UserTrack.user_id == user_id, UserTrack.track_id == track.id
                )
            )
            if track is not None
            else None
        )
        out.append(
            Recommendation(
                youtube_id=c.youtube_id,
                title=c.title,
                artists=c.artists,
                album=c.album,
                duration_s=c.duration_s,
                thumbnail=resized(c.thumbnail, CARD_THUMB),
                kind=classify(c)[0],
                track=TrackOut.build(track, state) if ready and track is not None else None,
                because=scored.because,
            )
        )
    return out
