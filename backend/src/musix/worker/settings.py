"""Worker arq : téléchargements, imports, maintenance (MAJ yt-dlp, purge des sessions).

Lancement : `arq musix.worker.settings.WorkerSettings`
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import AsyncExitStack
from typing import Any, ClassVar

from arq import func
from arq.connections import RedisSettings
from arq.cron import cron

from musix.analysis.tasks import analyze_outdated, analyze_track
from musix.auth.sessions import purge_expired
from musix.config import get_settings
from musix.db.base import Database
from musix.i18n import set_language
from musix.jobs.context import JobContext
from musix.jobs.queue import ArqJobQueue
from musix.jobs.tasks import (
    convert_legacy_covers,
    download_track,
    enrich_track,
    import_playlist,
    import_text,
    purge_unlistened,
    recover_jobs,
)
from musix.runtime import build_context
from musix.worker.ytdlp_update import ensure_ytdlp, update_ytdlp

log = logging.getLogger("musix.worker")


async def startup(ctx: dict[str, Any]) -> None:
    settings = get_settings()
    settings.configure_logging()
    set_language(settings.language)
    stack = AsyncExitStack()
    database = Database(settings.db_url)
    stack.callback(database.engine.dispose)
    # Le worker réenfile (réessais) via la connexion arq fournie dans ctx["redis"].
    ctx["musix"] = await build_context(settings, database, stack, queue=ArqJobQueue(ctx["redis"]))
    ctx["stack"] = stack
    await ensure_ytdlp(settings)
    await recover_jobs(ctx["musix"])
    await analyze_outdated(ctx["musix"])
    # Pochettes JPEG d'avant l'AVIF : converties en fond, sans retarder le worker.
    ctx["covers_task"] = asyncio.create_task(convert_legacy_covers(ctx["musix"]))
    log.info("worker démarré")


async def shutdown(ctx: dict[str, Any]) -> None:
    stack: AsyncExitStack = ctx["stack"]
    await stack.aclose()


def _jc(ctx: dict[str, Any]) -> JobContext:
    jc: JobContext = ctx["musix"]
    return jc


async def task_download_track(ctx: dict[str, Any], job_id: int) -> None:
    await download_track(_jc(ctx), job_id)


async def task_import_text(
    ctx: dict[str, Any], user_id: int, lines: list[str], playlist_id: int | None
) -> None:
    await import_text(_jc(ctx), user_id, lines, playlist_id)


async def task_import_playlist(
    ctx: dict[str, Any], user_id: int, url: str, create_playlist: bool
) -> None:
    await import_playlist(_jc(ctx), user_id, url, create_playlist)


async def task_analyze_track(
    ctx: dict[str, Any],
    track_id: int,
    user_id: int | None = None,
    urgent: bool = False,
    force: bool = False,
) -> None:
    await analyze_track(_jc(ctx), track_id, user_id, urgent, force)


async def task_enrich_track(ctx: dict[str, Any], track_id: int) -> None:
    await enrich_track(_jc(ctx), track_id)


async def task_separate_track(
    ctx: dict[str, Any], track_id: int, user_id: int | None = None, urgent: bool = True
) -> None:
    from musix.analysis.karaoke import separate_track

    await separate_track(_jc(ctx), track_id, user_id, urgent)


async def task_prefetch_artist(ctx: dict[str, Any], name: str) -> None:
    from musix.library.artist_catalog import prefetch_artist

    await prefetch_artist(_jc(ctx), name)


async def purge_old_tracks(ctx: dict[str, Any]) -> int:
    return await purge_unlistened(_jc(ctx))


async def prepare_artists(ctx: dict[str, Any]) -> int:
    from musix.library.artist_catalog import refresh_listened_artists

    return await refresh_listened_artists(_jc(ctx))


async def purge_sessions(ctx: dict[str, Any]) -> int:
    with _jc(ctx).db.session_factory() as db:
        return purge_expired(db)


async def daily_ytdlp_update(ctx: dict[str, Any]) -> str:
    return await update_ytdlp(_jc(ctx).settings)


class WorkerSettings:
    functions: ClassVar[list[Any]] = [
        func(task_download_track, name="download_track", timeout=900, max_tries=1),
        func(task_import_text, name="import_text", timeout=3600, max_tries=1),
        func(task_import_playlist, name="import_playlist", timeout=1800, max_tries=1),
        func(task_analyze_track, name="analyze_track", timeout=600, max_tries=2),
        func(task_enrich_track, name="enrich_track", timeout=300, max_tries=2),
        func(task_prefetch_artist, name="prefetch_artist", timeout=120, max_tries=2),
        func(task_separate_track, name="separate_track", timeout=1800, max_tries=1),
        purge_sessions,
        daily_ytdlp_update,
    ]
    cron_jobs: ClassVar[list[Any]] = [
        cron(purge_sessions, hour={4}, minute={17}),
        cron(purge_old_tracks, hour={4}, minute={40}, timeout=900),
        cron(prepare_artists, hour={5}, minute={30}, timeout=1800),
        cron(daily_ytdlp_update, hour={5}, minute={3}, timeout=900),
    ]
    on_startup = startup
    on_shutdown = shutdown
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
    # Téléchargements limités à 2 en parallèle (et espacés par le throttle YouTube).
    max_jobs = 8
