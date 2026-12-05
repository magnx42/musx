"""Bus d'événements par utilisateur (progression des téléchargements, ajouts à la bibliothèque).

Redis pub/sub en prod (le worker publie, l'API relaie en SSE) ; file mémoire en dev/test.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
from collections import defaultdict
from collections.abc import AsyncIterator
from typing import Any, Protocol

from redis.asyncio import Redis

Event = dict[str, Any]


def channel(user_id: int) -> str:
    return f"musix:events:{user_id}"


class EventBus(Protocol):
    async def publish(self, user_id: int, event: Event) -> None: ...

    def subscribe(self, user_id: int) -> AsyncIterator[Event]: ...


class MemoryEventBus:
    def __init__(self) -> None:
        self._subscribers: dict[int, set[asyncio.Queue[Event]]] = defaultdict(set)

    async def publish(self, user_id: int, event: Event) -> None:
        for queue in list(self._subscribers[user_id]):
            with contextlib.suppress(asyncio.QueueFull):
                queue.put_nowait(event)

    async def subscribe(self, user_id: int) -> AsyncIterator[Event]:
        queue: asyncio.Queue[Event] = asyncio.Queue(maxsize=500)
        self._subscribers[user_id].add(queue)
        try:
            while True:
                yield await queue.get()
        finally:
            self._subscribers[user_id].discard(queue)


class RedisEventBus:
    def __init__(self, redis: Redis) -> None:
        self._redis = redis

    async def publish(self, user_id: int, event: Event) -> None:
        await self._redis.publish(channel(user_id), json.dumps(event, default=str))

    async def subscribe(self, user_id: int) -> AsyncIterator[Event]:
        pubsub = self._redis.pubsub()
        await pubsub.subscribe(channel(user_id))
        try:
            async for message in pubsub.listen():
                if message.get("type") != "message":
                    continue
                data = message.get("data")
                if isinstance(data, bytes):
                    data = data.decode()
                if isinstance(data, str):
                    yield json.loads(data)
        finally:
            await pubsub.unsubscribe(channel(user_id))
            await pubsub.aclose()  # type: ignore[no-untyped-call]
