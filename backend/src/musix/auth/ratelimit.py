"""Limitation des tentatives (fenêtre fixe), sur Redis ou en mémoire."""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Protocol

from redis.asyncio import Redis


@dataclass(frozen=True)
class RateLimitResult:
    allowed: bool
    retry_after: int


class RateLimiter(Protocol):
    async def hit(self, key: str, limit: int, window: int) -> RateLimitResult: ...

    async def peek(self, key: str, limit: int) -> RateLimitResult:
        """La limite est-elle déjà atteinte ? (sans compter cet essai)"""
        ...

    async def reset(self, key: str) -> None: ...


class RedisRateLimiter:
    def __init__(self, redis: Redis) -> None:
        self._redis = redis

    async def hit(self, key: str, limit: int, window: int) -> RateLimitResult:
        full_key = f"rl:{key}"
        async with self._redis.pipeline(transaction=True) as pipe:
            pipe.incr(full_key)
            pipe.expire(full_key, window, nx=True)
            pipe.ttl(full_key)
            count, _, ttl = await pipe.execute()
        if int(count) > limit:
            return RateLimitResult(allowed=False, retry_after=max(int(ttl), 1))
        return RateLimitResult(allowed=True, retry_after=0)

    async def peek(self, key: str, limit: int) -> RateLimitResult:
        full_key = f"rl:{key}"
        async with self._redis.pipeline(transaction=True) as pipe:
            pipe.get(full_key)
            pipe.ttl(full_key)
            count, ttl = await pipe.execute()
        if count is not None and int(count) >= limit:
            return RateLimitResult(allowed=False, retry_after=max(int(ttl), 1))
        return RateLimitResult(allowed=True, retry_after=0)

    async def reset(self, key: str) -> None:
        await self._redis.delete(f"rl:{key}")


class MemoryRateLimiter:
    """Pour le dev local et les tests : un seul processus, aucune persistance."""

    def __init__(self) -> None:
        self._buckets: dict[str, tuple[int, float]] = {}

    async def hit(self, key: str, limit: int, window: int) -> RateLimitResult:
        now = time.monotonic()
        count, reset_at = self._buckets.get(key, (0, now + window))
        if now >= reset_at:
            count, reset_at = 0, now + window
        count += 1
        self._buckets[key] = (count, reset_at)
        if count > limit:
            return RateLimitResult(allowed=False, retry_after=max(int(reset_at - now), 1))
        return RateLimitResult(allowed=True, retry_after=0)

    async def peek(self, key: str, limit: int) -> RateLimitResult:
        now = time.monotonic()
        count, reset_at = self._buckets.get(key, (0, now))
        if now < reset_at and count >= limit:
            return RateLimitResult(allowed=False, retry_after=max(int(reset_at - now), 1))
        return RateLimitResult(allowed=True, retry_after=0)

    async def reset(self, key: str) -> None:
        self._buckets.pop(key, None)
