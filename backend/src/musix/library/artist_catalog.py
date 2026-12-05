"""Catalogue d'artistes (D-043) : la fiche YouTube Music d'un artiste (photo, titres avec leurs
identifiants YouTube, albums, singles) gardée en base, photo en jeu AVIF local. Récupérée en fond
dès qu'on écoute un artiste : sa page s'ouvre ensuite instantanément, et chaque titre se lance
sans nouvelle recherche."""

from __future__ import annotations

import asyncio
import dataclasses
import logging
import re
from datetime import timedelta
from typing import Any

from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from musix.db.base import utcnow
from musix.db.models import Artist
from musix.jobs.context import JobContext
from musix.library import storage
from musix.library.covers_store import write_cover_set
from musix.library.dedupe import match_artist
from musix.media import covers

log = logging.getLogger("musix.artists")

MAX_AGE = timedelta(days=7)
#: Un artiste introuvable n'est pas redemandé avant ce délai.
MISSING_RETRY = timedelta(days=1)
#: Artiste principal d'un crédit « A, B & C feat. D ».
MAIN_ARTIST = re.compile(r",|&| x | et |\bfeat\.?\b|\bft\.?\b", re.IGNORECASE)

_locks: dict[str, asyncio.Lock] = {}


def main_artist(credit: str) -> str:
    return MAIN_ARTIST.split(credit, maxsplit=1)[0].strip() or credit.strip()


def fresh(row: Artist | None) -> bool:
    if row is None:
        return False
    return utcnow() - row.fetched_at < (MAX_AGE if row.found else MISSING_RETRY)


def _load(jc: JobContext, key: str) -> Artist | None:
    with jc.db.session_factory() as db:
        return db.scalar(select(Artist).where(Artist.match_name == key))


async def ensure_artist(jc: JobContext, name: str, *, force: bool = False) -> Artist | None:
    """Fiche à jour de l'artiste (récupérée si absente ou vieille d'une semaine)."""
    name = main_artist(name)
    key = match_artist(name)
    if not key:
        return None
    lock = _locks.setdefault(key, asyncio.Lock())
    async with lock:  # deux demandes simultanées (page + écoute) : une seule récupération
        row = await run_in_threadpool(_load, jc, key)
        if fresh(row) and not force:
            return row
        try:
            info = await jc.search.artist(name)
        except Exception:
            log.warning("fiche d'artiste indisponible : %s", name, exc_info=True)
            return row  # l'ancienne fiche (s'il y en a une) vaut mieux que rien
        photo: str | None = row.photo_path if row else None
        if info is not None and info.photo_url and (row is None or not row.photo_path):
            try:
                image = await covers.square_jpeg(await covers.fetch_image(jc.http, info.photo_url))
                photo = await run_in_threadpool(
                    write_cover_set, jc.settings.media_dir, f"artist-{key}", image
                )
            except Exception:
                log.warning("photo de %s non récupérée", name, exc_info=True)

        def save() -> Artist:
            with jc.db.session_factory() as db:
                current = db.scalar(select(Artist).where(Artist.match_name == key))
                if current is None:
                    current = Artist(match_name=key, name=name)
                    db.add(current)
                current.fetched_at = utcnow()
                if info is None:
                    current.found = False
                else:
                    current.found = True
                    current.name = info.name or name
                    current.browse_id = info.browse_id
                    current.photo_path = photo
                    current.data = {
                        "description": info.description,
                        "songs": [dataclasses.asdict(s) for s in info.songs],
                        "releases": [dataclasses.asdict(r) for r in info.releases],
                    }
                db.commit()
                return current

        saved = await run_in_threadpool(save)
        log.info(
            "fiche d'artiste à jour",
            extra={
                "artist": name,
                "found": info is not None,
                "songs": len(info.songs) if info else 0,
            },
        )
        return saved


def photo_urls(row: Artist | None) -> tuple[str | None, str | None]:
    """(160 px, 480 px)."""
    rel = row.photo_path if row else None
    return (
        storage.media_url(storage.cover_variant(rel, 160)),
        storage.media_url(storage.cover_variant(rel, 480)),
    )


async def prefetch_artist(jc: JobContext, name: str) -> None:
    """Tâche de fond : écouter un artiste prépare sa page (sans bloquer quoi que ce soit)."""
    await ensure_artist(jc, name)


def songs_of(row: Artist) -> list[dict[str, Any]]:
    songs = row.data.get("songs") if row.data else None
    return list(songs) if isinstance(songs, list) else []


#: Préchargement quotidien : artistes écoutés ces 90 derniers jours, les plus écoutés d'abord.
LISTENED_WINDOW = timedelta(days=90)
DAILY_LIMIT = 40


async def refresh_listened_artists(jc: JobContext) -> int:
    """Chaque jour : prépare les fiches des artistes qu'on écoute (tous comptes), pour que leurs
    pages s'ouvrent instantanément. Espacé par le limiteur de YouTube Music."""
    from sqlalchemy import desc, func

    from musix.db.models import Track, UserTrack

    def listened() -> list[str]:
        since = utcnow() - LISTENED_WINDOW
        with jc.db.session_factory() as db:
            rows = db.execute(
                select(func.min(Track.artist), func.sum(UserTrack.play_count).label("plays"))
                .join(UserTrack, UserTrack.track_id == Track.id)
                .where(UserTrack.last_played_at >= since, Track.match_artist.is_not(None))
                .group_by(Track.match_artist)
                .order_by(desc("plays"))
                .limit(DAILY_LIMIT * 2)
            ).all()
            fresh_keys = {a.match_name for a in db.scalars(select(Artist)) if fresh(a)}
        return [
            name for name, _ in rows if name and match_artist(main_artist(name)) not in fresh_keys
        ]

    names = (await run_in_threadpool(listened))[:DAILY_LIMIT]
    for name in names:
        await ensure_artist(jc, name)
    if names:
        log.info("fiches d'artistes préparées", extra={"count": len(names)})
    return len(names)
