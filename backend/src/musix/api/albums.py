"""Page d'album (D-048) : album YouTube Music (pistes jouables même pas téléchargées), gardé
en cache 30 jours."""

from __future__ import annotations

import dataclasses
from datetime import timedelta

from fastapi import APIRouter, HTTPException, Path, status
from pydantic import BaseModel
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from musix.api.artists import build_suggestions
from musix.api.radio import Suggestion
from musix.db.base import utcnow
from musix.db.models import Album
from musix.deps import CurrentUserDep, DbDep, JobsDep, SettingsDep
from musix.i18n import t

router = APIRouter(prefix="/api/albums", tags=["albums"])

MAX_AGE = timedelta(days=30)


class AlbumOut(BaseModel):
    browse_id: str
    title: str
    kind: str
    year: str | None
    artists: list[str]
    cover_url: str | None
    duration_s: float | None
    tracks: list[Suggestion]


@router.get("/{browse_id}")
async def album_page(
    db: DbDep,
    user: CurrentUserDep,
    jobs: JobsDep,
    settings: SettingsDep,
    browse_id: str = Path(pattern=r"^[A-Za-z0-9_-]{6,64}$"),
) -> AlbumOut:
    row = await run_in_threadpool(
        lambda: db.scalar(select(Album).where(Album.browse_id == browse_id))
    )
    if row is None or utcnow() - row.fetched_at > MAX_AGE:
        info = await jobs.search.album(browse_id)
        if info is None:
            if row is None:
                raise HTTPException(
                    status.HTTP_404_NOT_FOUND, t("Album introuvable", "Album not found")
                )
        else:
            data = dataclasses.asdict(info)

            def save() -> Album:
                current = db.scalar(select(Album).where(Album.browse_id == browse_id))
                if current is None:
                    current = Album(browse_id=browse_id, title=info.title)
                    db.add(current)
                current.title, current.data, current.fetched_at = info.title, data, utcnow()
                db.commit()
                return current

            row = await run_in_threadpool(save)
    assert row is not None
    data = row.data

    def build() -> AlbumOut:
        tracks, _ = build_suggestions(db, user, settings, list(data.get("tracks") or []))
        return AlbumOut(
            browse_id=browse_id,
            title=str(data.get("title") or row.title),
            kind=str(data.get("kind") or "Album"),
            year=data.get("year"),
            artists=list(data.get("artists") or []),
            cover_url=data.get("cover_url"),
            duration_s=data.get("duration_s"),
            tracks=tracks,
        )

    return await run_in_threadpool(build)
