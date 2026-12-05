from __future__ import annotations

import asyncio

from musix.youtube.throttle import MemoryThrottle


def test_priority_request_does_not_wait_behind_background_ones() -> None:
    async def scenario() -> tuple[float, float]:
        throttle = MemoryThrottle(1.0)
        await throttle.wait()  # fond : réserve le créneau
        background = await throttle.wait()  # fond : attend ~1 s
        urgent = await throttle.wait(priority=True)  # lancé par l'utilisateur : tout de suite
        return background, urgent

    background, urgent = asyncio.run(scenario())
    assert background > 0.5
    assert urgent == 0.0
