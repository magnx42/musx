"""Espacement des appels vers YouTube, partagé entre l'API et le worker (Redis) ou local (mémoire).

Chaque appel réserve le prochain créneau libre, puis attend son tour : aucune rafale possible,
même avec plusieurs jobs en parallèle.
"""

from __future__ import annotations

import asyncio
import time
from typing import Protocol

from redis.asyncio import Redis

# Script Lua constant (aucune donnée utilisateur) : réservation atomique du prochain créneau.
_RESERVE_LUA = """
local now = tonumber(ARGV[1])
local interval = tonumber(ARGV[2])
local nxt = tonumber(redis.call('GET', KEYS[1]) or '0')
local slot = math.max(nxt, now)
local ttl = math.ceil((slot + interval - now) * 1000) + 1000
redis.call('SET', KEYS[1], tostring(slot + interval), 'PX', ttl)
return tostring(slot - now)
"""


class Throttle(Protocol):
    async def wait(self, priority: bool = False) -> float:
        """Attend le prochain créneau ; renvoie l'attente effective en secondes."""
        ...


class MemoryThrottle:
    def __init__(self, interval_s: float) -> None:
        self._interval = interval_s
        self._next = 0.0
        self._lock = asyncio.Lock()

    async def wait(self, priority: bool = False) -> float:
        async with self._lock:
            now = time.monotonic()
            # Prioritaire (lancé par l'utilisateur) : tout de suite ; le fond se décale d'autant.
            slot = now if priority else max(self._next, now)
            self._next = max(self._next, slot) + self._interval
        delay = slot - now
        if delay > 0:
            await asyncio.sleep(delay)
        return delay


class RedisThrottle:
    def __init__(self, redis: Redis, interval_s: float, key: str = "throttle:youtube") -> None:
        self._interval = interval_s
        self._key = key
        self._reserve = redis.register_script(_RESERVE_LUA)

    async def wait(self, priority: bool = False) -> float:
        raw = await self._reserve(keys=[self._key], args=[str(time.time()), str(self._interval)])
        # Prioritaire : le créneau est réservé (le fond se décale) mais on n'attend pas.
        delay = 0.0 if priority else float(raw)
        if delay > 0:
            await asyncio.sleep(delay)
        return delay
