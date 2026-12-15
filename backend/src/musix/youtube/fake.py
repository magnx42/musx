"""Doublures de test : aucune requête vers YouTube (tests automatisés, e2e, CI).

Activées par `MUSIX_DOWNLOADER=fake` ; la fixture audio vient de `MUSIX_FAKE_AUDIO_FIXTURE`.
"""

from __future__ import annotations

import asyncio
import hashlib
import shutil
from pathlib import Path

from musix.i18n import t
from musix.search.artists import AlbumInfo, ArtistInfo, ArtistMatch, Release
from musix.search.ranking import Candidate, RankedResult, rank
from musix.youtube.ytdlp import DownloadResult, ProgressCallback, YtDlpError, validate_youtube_id

# Identifiant (11 caractères, donc valide) qui simule une vidéo indisponible.
UNAVAILABLE_ID = "unavailable"


def video_seed(video_id: str) -> Candidate:
    """La radio YouTube Music renvoie d'abord le morceau de départ lui-même."""
    return Candidate(
        youtube_id=video_id,
        title="Départ",
        artists=["Artiste Radio"],
        album=None,
        duration_s=12.0,
        thumbnail=None,
        result_type="song",
        video_type="MUSIC_VIDEO_TYPE_ATV",
        source_rank=0,
    )


def fake_id(seed: str) -> str:
    """Identifiant YouTube factice mais valide (11 caractères) et déterministe."""
    return hashlib.sha1(seed.encode(), usedforsecurity=False).hexdigest()[:11]


class FakeDownloader:
    def __init__(self, fixture: Path) -> None:
        self._fixture = fixture

    async def download_audio(
        self,
        youtube_id: str,
        workdir: Path,
        *,
        remove_offtopic: bool,  # noqa: ARG002  (signature imposée par le protocole Downloader)
        on_progress: ProgressCallback | None = None,
    ) -> DownloadResult:
        if youtube_id == UNAVAILABLE_ID:
            raise YtDlpError(
                t("Vidéo indisponible ou privée.", "Video unavailable or private."), retryable=False
            )
        validate_youtube_id(youtube_id)
        workdir.mkdir(parents=True, exist_ok=True)
        for fraction in (0.25, 0.6, 1.0):
            if on_progress is not None:
                await on_progress(fraction)
            await asyncio.sleep(0.05)
        target = workdir / f"{youtube_id}{self._fixture.suffix}"
        shutil.copyfile(self._fixture, target)
        return DownloadResult(path=target, info={"title": f"Fake {youtube_id}"})


class FakeSearch:
    """Renvoie trois résultats déterministes par requête : audio officiel, clip, version live."""

    async def search(self, query: str) -> list[RankedResult]:
        query = " ".join(query.split())
        if not query:
            return []
        title = query.title()
        candidates = [
            Candidate(
                youtube_id=fake_id(f"{query}:audio"),
                title=title,
                artists=["Artiste Test"],
                album=f"{title} (Single)",
                duration_s=180.0,
                thumbnail=None,
                result_type="song",
                video_type="MUSIC_VIDEO_TYPE_ATV",
                source_rank=1,
            ),
            Candidate(
                youtube_id=fake_id(f"{query}:clip"),
                title=f"Artiste Test - {title} (Clip officiel)",
                artists=["Artiste Test"],
                album=None,
                duration_s=200.0,
                thumbnail=None,
                result_type="video",
                video_type="MUSIC_VIDEO_TYPE_OMV",
                source_rank=0,
            ),
            Candidate(
                youtube_id=fake_id(f"{query}:live"),
                title=f"{title} (Live)",
                artists=["Artiste Test"],
                album=None,
                duration_s=240.0,
                thumbnail=None,
                result_type="video",
                video_type="MUSIC_VIDEO_TYPE_UGC",
                source_rank=2,
            ),
        ]
        return rank(candidates, query)

    async def radio(self, video_id: str) -> list[Candidate]:
        """Radio factice : 12 suggestions déterministes (une version live, à écarter)."""
        out = [
            Candidate(
                youtube_id=fake_id(f"radio:{video_id}:{i}"),
                title=f"Suggestion {i}" + (" (Live)" if i == 2 else ""),
                artists=["Artiste Radio"],
                album=None,
                duration_s=12.0,
                thumbnail=None,
                result_type="song",
                video_type="MUSIC_VIDEO_TYPE_ATV",
                source_rank=i,
            )
            for i in range(12)
        ]
        return [video_seed(video_id), *out]

    async def artist_match(self, query: str) -> ArtistMatch | None:
        """Seul « Artiste Test » (l'artiste des résultats factices) est un artiste connu."""
        if " ".join(query.split()).casefold() == "artiste test":
            return ArtistMatch(name="Artiste Test", photo_url=None)
        return None

    async def artist(self, name: str) -> ArtistInfo | None:
        """Fiche factice : 6 titres et 2 sorties ; « inconnu » dans le nom → aucun artiste."""
        if "inconnu" in name.casefold():
            return None
        songs = [
            Candidate(
                youtube_id=fake_id(f"artist:{name}:{i}"),
                title=f"{name} titre {i + 1}",
                artists=[name],
                album=f"{name} album",
                duration_s=12.0,
                thumbnail=None,
                result_type="song",
                video_type="MUSIC_VIDEO_TYPE_ATV",
                source_rank=i,
            )
            for i in range(6)
        ]
        releases = [
            Release(
                title=f"{name} album",
                browse_id="MPREb_fake1",
                year="2024",
                thumbnail=None,
                kind="album",
            ),
            Release(
                title=f"{name} single",
                browse_id="MPREb_fake2",
                year="2025",
                thumbnail=None,
                kind="single",
            ),
        ]
        return ArtistInfo(
            browse_id=f"UC{fake_id(name)}",
            name=name,
            photo_url=None,
            description=None,
            songs=songs,
            releases=releases,
        )

    async def album(self, browse_id: str) -> AlbumInfo | None:
        """Album factice de 5 pistes ; « MPREb_absent » → introuvable."""
        if browse_id == "MPREb_absent":
            return None
        tracks = [
            Candidate(
                youtube_id=fake_id(f"album:{browse_id}:{i}"),
                title=f"Piste {i + 1}",
                artists=["Artiste Test"],
                album="Album Test",
                duration_s=12.0,
                thumbnail=None,
                result_type="song",
                video_type="MUSIC_VIDEO_TYPE_ATV",
                source_rank=i,
            )
            for i in range(5)
        ]
        return AlbumInfo(
            browse_id, "Album Test", "Album", "2024", ["Artiste Test"], None, 60.0, tracks
        )

    async def best_match(self, query: str) -> RankedResult | None:
        if "introuvable" in query.casefold():
            return None
        results = await self.search(query)
        return results[0] if results else None
