from __future__ import annotations

import asyncio
import time
from typing import Any

import requests

from musix.search.service import SearchService


class SlowThrottle:
    """Limiteur des téléchargements saturé : la recherche ne doit jamais l'attendre."""

    async def wait(self) -> float:
        await asyncio.sleep(5)
        return 5.0


class FlakyClient:
    def __init__(self) -> None:
        self.calls: list[str] = []
        self.failed = False

    def search(self, query: str, filter: str, limit: int) -> list[dict[str, Any]]:  # noqa: A002, ARG002
        self.calls.append(filter)
        if not self.failed:
            self.failed = True  # connexion gardée ouverte, fermée par YouTube
            raise requests.exceptions.ConnectionError("Remote end closed connection")
        time.sleep(0.2)
        return [
            {
                "videoId": "abcdefghijk" if filter == "songs" else "bcdefghijkl",
                "title": "Macaroni",
                "artists": [{"name": "Leto"}],
                "resultType": "song" if filter == "songs" else "video",
            }
        ]


def test_search_retries_dead_connection_runs_in_parallel_and_skips_download_throttle() -> None:
    service = SearchService(SlowThrottle(), ytdlp=None)  # type: ignore[arg-type]
    client = FlakyClient()
    service._ytmusic = client  # type: ignore[assignment]
    started = time.perf_counter()
    results = asyncio.run(service.search("macaroni leto"))
    elapsed = time.perf_counter() - started
    assert {r.candidate.youtube_id for r in results} == {"abcdefghijk", "bcdefghijkl"}
    assert len(client.calls) == 3  # un échec, puis morceaux + clips
    assert elapsed < 1.0  # ni 5 s de file yt-dlp, ni deux appels l'un après l'autre
