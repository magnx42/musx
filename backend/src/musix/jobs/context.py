"""Contexte partagé par les tâches (worker arq ou exécution en ligne dans l'API)."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Protocol

import httpx

from musix.config import Settings
from musix.db.base import Database
from musix.jobs.activity import BACKGROUND_DOWNLOADS, Foreground, PriorityGate
from musix.jobs.events import EventBus
from musix.youtube.throttle import Throttle
from musix.youtube.ytdlp import DownloadResult, ProgressCallback

if TYPE_CHECKING:
    from musix.jobs.queue import JobQueue
    from musix.search.artists import AlbumInfo, ArtistInfo, ArtistMatch
from musix.search.ranking import Candidate, RankedResult


class Downloader(Protocol):
    async def download_audio(
        self,
        youtube_id: str,
        workdir: Path,
        *,
        remove_offtopic: bool,
        on_progress: ProgressCallback | None = None,
    ) -> DownloadResult: ...


class Searcher(Protocol):
    async def search(self, query: str) -> list[RankedResult]: ...

    async def best_match(self, query: str) -> RankedResult | None: ...

    async def radio(self, video_id: str) -> list[Candidate]: ...

    async def artist(self, name: str) -> ArtistInfo | None: ...

    async def artist_match(self, query: str) -> ArtistMatch | None: ...

    async def album(self, browse_id: str) -> AlbumInfo | None: ...


@dataclass
class JobContext:
    settings: Settings
    db: Database
    events: EventBus
    throttle: Throttle
    http: httpx.AsyncClient
    downloader: Downloader
    search: Searcher
    queue: JobQueue
    # Priorités (D-034) : propres à ce contexte, donc à sa boucle d'événements (des objets
    # asyncio globaux s'attacheraient à la première boucle venue).
    foreground: Foreground = field(default_factory=Foreground)
    background_downloads: asyncio.Semaphore = field(
        default_factory=lambda: asyncio.Semaphore(BACKGROUND_DOWNLOADS)
    )
    analysis_gate: PriorityGate = field(default_factory=PriorityGate)
    #: Analyses déjà remontées en tête (morceau en cours d'écoute) : une seule fois chacune.
    urgent_analyses: set[int] = field(default_factory=set)
    #: Karaokés demandés et pas encore prêts (une seule tâche par morceau).
    karaoke_requested: set[int] = field(default_factory=set)
