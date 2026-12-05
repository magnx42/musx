"""Flux d'événements temps réel (Server-Sent Events) pour l'utilisateur connecté."""

from __future__ import annotations

import asyncio
import contextlib
import json
from collections.abc import AsyncIterator

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse

from musix.deps import CurrentUserDep, JobsDep

router = APIRouter(prefix="/api", tags=["events"])

HEARTBEAT_S = 15.0


@router.get("/events")
async def stream_events(request: Request, user: CurrentUserDep, jobs: JobsDep) -> StreamingResponse:
    subscription = jobs.events.subscribe(user.id)

    async def body() -> AsyncIterator[str]:
        # Indique au navigateur le délai de reconnexion automatique.
        yield "retry: 3000\n\n"
        pending: asyncio.Task[object] | None = None
        try:
            while not await request.is_disconnected():
                if pending is None:
                    pending = asyncio.ensure_future(anext(subscription))
                done, _ = await asyncio.wait({pending}, timeout=HEARTBEAT_S)
                if not done:
                    yield ": ping\n\n"
                    continue
                event = pending.result()
                pending = None
                yield f"data: {json.dumps(event, default=str)}\n\n"
        finally:
            if pending is not None:
                pending.cancel()
                with contextlib.suppress(asyncio.CancelledError, StopAsyncIteration):
                    await pending
            with contextlib.suppress(Exception):
                await subscription.aclose()  # type: ignore[attr-defined]

    return StreamingResponse(
        body(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )
