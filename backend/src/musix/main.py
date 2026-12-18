"""Point d'entrée de l'API FastAPI."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import AsyncExitStack, asynccontextmanager

from fastapi import FastAPI
from redis.asyncio import Redis

from musix.analysis.tasks import analyze_outdated
from musix.api import (
    albums,
    artists,
    auth,
    bench,
    cast,
    client_log,
    downloads,
    events,
    friends,
    health,
    invitations,
    library,
    listening,
    media_dev,
    mix,
    mixes,
    pcm,
    player,
    playlists,
    profile,
    push,
    radio,
    recommendations,
    search,
    together,
    wrapped,
)
from musix.auth.ratelimit import MemoryRateLimiter, RateLimiter, RedisRateLimiter
from musix.config import Settings, get_settings
from musix.db.base import Database
from musix.i18n import set_language
from musix.jobs.context import JobContext
from musix.jobs.tasks import convert_legacy_covers, purge_unlistened, recover_jobs
from musix.library.artist_catalog import refresh_listened_artists
from musix.request_log import RequestLogMiddleware
from musix.runtime import build_context
from musix.search.service import SearchService
from musix.security import SecurityMiddleware
from musix.worker.ytdlp_update import ensure_ytdlp


async def _daily(task: Callable[[JobContext], Awaitable[int]], jc: JobContext) -> None:
    """Dev sans worker : une tâche quotidienne (au démarrage, puis toutes les 24 h)."""
    while True:
        try:
            await task(jc)
        except Exception:
            logging.getLogger("musix").exception("tâche quotidienne en échec")
        await asyncio.sleep(24 * 3600)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    settings.configure_logging()
    set_language(settings.language)

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        async with AsyncExitStack() as stack:
            database = Database(settings.db_url)
            stack.callback(database.engine.dispose)
            settings.media_dir.mkdir(parents=True, exist_ok=True)

            limiter: RateLimiter
            if settings.inline_jobs:
                limiter = MemoryRateLimiter()
            else:
                redis = Redis.from_url(settings.redis_url, decode_responses=True)
                stack.push_async_callback(redis.aclose)
                limiter = RedisRateLimiter(redis)

            app.state.settings = settings
            app.state.db = database
            app.state.rate_limiter = limiter
            app.state.jobs = await build_context(settings, database, stack)
            if settings.inline_jobs:
                # Dev sans worker : l'API joue son rôle (yt-dlp géré, reprise des jobs interrompus).
                if settings.downloader == "ytdlp":
                    await ensure_ytdlp(settings)
                await recover_jobs(app.state.jobs)
                await analyze_outdated(app.state.jobs)
                # Pochettes JPEG d'avant l'AVIF : converties en fond (le démarrage n'attend pas).
                covers = asyncio.create_task(convert_legacy_covers(app.state.jobs))
                stack.callback(covers.cancel)
                # Purge d'un an : au démarrage puis chaque jour (le worker s'en charge en prod).
                purge = asyncio.create_task(_daily(purge_unlistened, app.state.jobs))
                stack.callback(purge.cancel)
                # Fiches des artistes écoutés : préparées d'avance chaque jour (D-043).
                artists = asyncio.create_task(_daily(refresh_listened_artists, app.state.jobs))
                stack.callback(artists.cancel)
            if isinstance(app.state.jobs.search, SearchService):
                # En tâche de fond : le démarrage n'attend pas le réseau.
                warm = asyncio.create_task(app.state.jobs.search.warm())
                stack.callback(warm.cancel)
            yield

    app = FastAPI(
        title="musix",
        lifespan=lifespan,
        # Pas de doc publique en prod : rien ne doit décrire l'API à un visiteur non authentifié.
        docs_url="/api/docs" if settings.env != "prod" else None,
        redoc_url=None,
        openapi_url="/api/openapi.json" if settings.env != "prod" else None,
    )
    app.add_middleware(SecurityMiddleware, settings_provider=lambda: settings)
    # Ajouté en dernier = le plus externe : il voit aussi les refus CSRF et les erreurs.
    app.add_middleware(RequestLogMiddleware)
    for module in (
        health,
        albums,
        artists,
        auth,
        invitations,
        search,
        downloads,
        friends,
        listening,
        mixes,
        events,
        library,
        playlists,
        profile,
        push,
        together,
        player,
        mix,
        pcm,
        bench,
        cast,
        client_log,
        radio,
        recommendations,
        wrapped,
    ):
        app.include_router(module.router)
    if settings.env != "prod":
        # En prod, Caddy sert /media (forward_auth + Range). En dev/test, l'API s'en charge.
        app.include_router(media_dev.router)
    return app


def app_factory() -> FastAPI:
    """Fabrique pour `uvicorn --factory musix.main:app_factory`."""
    return create_app()
