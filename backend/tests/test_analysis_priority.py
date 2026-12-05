from __future__ import annotations

import asyncio

from musix.jobs.activity import PriorityGate


def test_urgent_analysis_jumps_ahead_of_background_ones() -> None:
    async def scenario() -> list[str]:
        gate = PriorityGate()
        order: list[str] = []

        async def job(name: str, urgent: bool, delay: float) -> None:
            await asyncio.sleep(delay)
            await gate.acquire(urgent)
            order.append(name)
            await asyncio.sleep(0.02)
            await gate.release()

        await asyncio.gather(
            job("radio-1", False, 0.0),  # prend la place tout de suite
            job("radio-2", False, 0.001),
            job("radio-3", False, 0.002),
            job("lancé par moi", True, 0.005),  # arrive en dernier, passe devant les radios
        )
        return order

    assert asyncio.run(scenario()) == ["radio-1", "lancé par moi", "radio-2", "radio-3"]
