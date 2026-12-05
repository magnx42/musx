"""File de jobs : arq (Redis + worker séparé) en prod, tâches asyncio dans l'API en dev/test."""

from __future__ import annotations

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable
from datetime import timedelta
from typing import TYPE_CHECKING, Any, Protocol

if TYPE_CHECKING:
    from arq.connections import ArqRedis

    from musix.jobs.context import JobContext

log = logging.getLogger("musix.jobs")

TaskFn = Callable[..., Awaitable[Any]]


class JobQueue(Protocol):
    async def enqueue(self, task: str, *args: Any, defer_s: float = 0) -> None: ...


class ArqJobQueue:
    def __init__(self, pool: ArqRedis) -> None:
        self._pool = pool

    async def enqueue(self, task: str, *args: Any, defer_s: float = 0) -> None:
        await self._pool.enqueue_job(
            task, *args, _defer_by=timedelta(seconds=defer_s) if defer_s else None
        )


class InlineJobQueue:
    """Exécute les tâches dans le processus courant (2 en parallèle), sans Redis ni worker."""

    def __init__(self, registry: dict[str, TaskFn], concurrency: int = 8) -> None:
        self._registry = registry
        self._semaphore = asyncio.Semaphore(concurrency)
        self._tasks: set[asyncio.Task[None]] = set()
        self.context: JobContext | None = None

    async def enqueue(self, task: str, *args: Any, defer_s: float = 0) -> None:
        if task not in self._registry:
            raise KeyError(f"tâche inconnue : {task}")
        running = asyncio.create_task(self._run(task, args, defer_s))
        self._tasks.add(running)
        running.add_done_callback(self._tasks.discard)

    async def _run(self, task: str, args: tuple[Any, ...], defer_s: float) -> None:
        if defer_s:
            await asyncio.sleep(defer_s)
        assert self.context is not None, "contexte de jobs non initialisé"
        async with self._semaphore:
            started = time.perf_counter()
            log.debug("tâche %s%r démarrée", task, args)
            try:
                await self._registry[task](self.context, *args)
            except Exception:
                log.exception(
                    "échec de la tâche %s%r",
                    task,
                    args,
                    extra={"task": task, "ms": round((time.perf_counter() - started) * 1000)},
                )
            else:
                log.info(
                    "tâche %s%r terminée",
                    task,
                    args,
                    extra={"task": task, "ms": round((time.perf_counter() - started) * 1000)},
                )

    async def drain(self) -> None:
        """Attend la fin des tâches en cours (tests)."""
        while self._tasks:
            await asyncio.gather(*list(self._tasks), return_exceptions=True)

    async def close(self) -> None:
        for task in list(self._tasks):
            task.cancel()
        await asyncio.gather(*list(self._tasks), return_exceptions=True)
