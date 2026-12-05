"""Assemblage des services (API et worker partagent exactement la même construction)."""

from __future__ import annotations

from contextlib import AsyncExitStack

import httpx
from arq import create_pool
from arq.connections import RedisSettings
from redis.asyncio import Redis

from musix.config import Settings
from musix.db.base import Database
from musix.jobs.context import Downloader, JobContext, Searcher
from musix.jobs.events import EventBus, MemoryEventBus, RedisEventBus
from musix.jobs.queue import ArqJobQueue, InlineJobQueue, JobQueue
from musix.jobs.tasks import TASKS
from musix.search.service import SearchService
from musix.youtube.fake import FakeDownloader, FakeSearch
from musix.youtube.throttle import MemoryThrottle, RedisThrottle, Throttle
from musix.youtube.ytdlp import YtDlp

HTTP_USER_AGENT = "musix/0.1 (self-hosted private music player)"


async def build_context(
    settings: Settings,
    db: Database,
    stack: AsyncExitStack,
    *,
    queue: JobQueue | None = None,
) -> JobContext:
    """Construit le contexte des jobs. `queue` est fourni par le worker (il ne s'enfile pas
    lui-même via arq) ; sinon on le crée selon le mode (arq ou en ligne)."""
    redis: Redis | None = None
    events: EventBus
    throttle: Throttle
    if settings.inline_jobs:
        events = MemoryEventBus()
        throttle = MemoryThrottle(settings.youtube_min_interval_s)
    else:
        redis = Redis.from_url(settings.redis_url)
        stack.push_async_callback(redis.aclose)
        events = RedisEventBus(redis)
        throttle = RedisThrottle(redis, settings.youtube_min_interval_s)

    http = httpx.AsyncClient(headers={"User-Agent": HTTP_USER_AGENT})
    stack.push_async_callback(http.aclose)

    downloader: Downloader
    search: Searcher
    if settings.downloader == "fake":
        if settings.fake_audio_fixture is None:
            raise RuntimeError("MUSIX_FAKE_AUDIO_FIXTURE est requis avec MUSIX_DOWNLOADER=fake")
        downloader = FakeDownloader(settings.fake_audio_fixture)
        search = FakeSearch()
    else:
        ytdlp = YtDlp(settings)
        downloader = ytdlp
        search = SearchService(throttle, ytdlp)

    if queue is None:
        if settings.inline_jobs:
            inline = InlineJobQueue(TASKS)
            stack.push_async_callback(inline.close)
            queue = inline
        else:
            pool = await create_pool(RedisSettings.from_dsn(settings.redis_url))
            stack.push_async_callback(pool.aclose)
            queue = ArqJobQueue(pool)

    context = JobContext(
        settings=settings,
        db=db,
        events=events,
        throttle=throttle,
        http=http,
        downloader=downloader,
        search=search,
        queue=queue,
    )
    if isinstance(queue, InlineJobQueue):
        queue.context = context
    return context
