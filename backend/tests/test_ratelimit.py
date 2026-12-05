from __future__ import annotations

import fakeredis

from musix.auth.ratelimit import MemoryRateLimiter, RedisRateLimiter


async def test_redis_limiter_blocks_then_resets() -> None:
    limiter = RedisRateLimiter(fakeredis.FakeAsyncRedis(decode_responses=True))
    for _ in range(3):
        assert (await limiter.hit("k", limit=3, window=60)).allowed
    blocked = await limiter.hit("k", limit=3, window=60)
    assert not blocked.allowed
    assert 0 < blocked.retry_after <= 60
    await limiter.reset("k")
    assert (await limiter.hit("k", limit=3, window=60)).allowed


async def test_memory_limiter_isolates_keys() -> None:
    limiter = MemoryRateLimiter()
    for _ in range(2):
        await limiter.hit("a", limit=2, window=60)
    assert not (await limiter.hit("a", limit=2, window=60)).allowed
    assert (await limiter.hit("b", limit=2, window=60)).allowed
