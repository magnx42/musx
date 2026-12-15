"""Recherche : YouTube Music en priorité (titres officiels, vraies pochettes), repli yt-dlp."""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any, Literal

import requests
from ytmusicapi import YTMusic

from musix.search.artists import (
    AlbumInfo,
    ArtistInfo,
    ArtistMatch,
    artist_match,
    parse_album,
    parse_artist,
)
from musix.search.ranking import Candidate, RankedResult, normalize, rank
from musix.youtube.throttle import MemoryThrottle, Throttle
from musix.youtube.thumbnails import best_thumbnail, resized, video_thumbnail
from musix.youtube.ytdlp import YOUTUBE_ID, YtDlp, YtDlpError

log = logging.getLogger("musix.search")

CACHE_TTL_S = 600
RADIO_CACHE_TTL_S = 3600
# Vignettes de liste (≤ 64 px affichés, écrans 3x) : 226 px suffisent ; la pochette téléchargée
# est redemandée en 1200 px (voir jobs.tasks._cover).
LIST_THUMB = 226
# En dessous, un résultat d'import par lot est jugé trop incertain pour être téléchargé.
IMPORT_MIN_SCORE = 120.0
IMPORT_MIN_TITLE_MATCH = 0.75
# Recherche YouTube Music : appels légers (API interne du site, pas de téléchargement). Espacement
# propre, distinct de celui de yt-dlp : une recherche n'attend jamais derrière un téléchargement.
SEARCH_MIN_INTERVAL_S = 0.25


def _artists(raw: Any) -> list[str]:
    if not isinstance(raw, list):
        return []
    return [str(a["name"]) for a in raw if isinstance(a, dict) and a.get("name")]


def candidate_from_ytmusic(item: dict[str, Any], rank_index: int) -> Candidate | None:
    youtube_id = item.get("videoId")
    if not isinstance(youtube_id, str) or not YOUTUBE_ID.match(youtube_id):
        return None
    album = item.get("album")
    return Candidate(
        youtube_id=youtube_id,
        title=str(item.get("title") or ""),
        artists=_artists(item.get("artists")),
        album=str(album["name"]) if isinstance(album, dict) and album.get("name") else None,
        duration_s=float(item["duration_seconds"]) if item.get("duration_seconds") else None,
        thumbnail=resized(best_thumbnail(item.get("thumbnails")), LIST_THUMB),
        result_type=str(item.get("resultType") or "video"),
        video_type=item.get("videoType"),
        source_rank=rank_index,
    )


def _seconds(length: Any) -> float | None:
    if not isinstance(length, str) or not length:
        return None
    total = 0.0
    for part in length.split(":"):
        if not part.isdigit():
            return None
        total = total * 60 + int(part)
    return total


def candidate_from_watch(item: dict[str, Any], rank_index: int) -> Candidate | None:
    """Élément de la radio YouTube Music (get_watch_playlist) → candidat."""
    youtube_id = item.get("videoId")
    if not isinstance(youtube_id, str) or not YOUTUBE_ID.match(youtube_id):
        return None
    album = item.get("album")
    return Candidate(
        youtube_id=youtube_id,
        title=str(item.get("title") or ""),
        artists=_artists(item.get("artists")),
        album=str(album["name"]) if isinstance(album, dict) and album.get("name") else None,
        duration_s=_seconds(item.get("length")),
        thumbnail=resized(best_thumbnail(item.get("thumbnail")), LIST_THUMB),
        result_type="song" if item.get("videoType") == "MUSIC_VIDEO_TYPE_ATV" else "video",
        video_type=item.get("videoType"),
        source_rank=rank_index,
    )


def candidate_from_ytdlp(entry: dict[str, Any], rank_index: int) -> Candidate | None:
    youtube_id = entry.get("id")
    if not isinstance(youtube_id, str) or not YOUTUBE_ID.match(youtube_id):
        return None
    channel = entry.get("channel") or entry.get("uploader")
    artist = str(channel or "").removesuffix(" - Topic")
    return Candidate(
        youtube_id=youtube_id,
        title=str(entry.get("title") or ""),
        artists=[artist] if artist else [],
        album=None,
        duration_s=float(entry["duration"]) if entry.get("duration") else None,
        thumbnail=best_thumbnail(entry.get("thumbnails")) or video_thumbnail(youtube_id),
        result_type="video",
        video_type=None,
        channel=str(channel) if channel else None,
        source_rank=rank_index,
    )


class SearchService:
    def __init__(self, throttle: Throttle, ytdlp: YtDlp) -> None:
        self._throttle = throttle  # yt-dlp (repli) : partagé avec les téléchargements
        self._search_throttle = MemoryThrottle(SEARCH_MIN_INTERVAL_S)
        self._ytdlp = ytdlp
        self._ytmusic: YTMusic | None = None
        self._cache: dict[str, tuple[float, list[RankedResult]]] = {}
        self._radio_cache: dict[str, tuple[float, list[Candidate]]] = {}
        self._artist_match_cache: dict[str, tuple[float, ArtistMatch | None]] = {}

    def _client(self) -> YTMusic:
        if self._ytmusic is None:
            client = YTMusic(language="fr", location="FR")
            _ = client.base_headers  # identifiant visiteur : une fois, avant les appels parallèles
            self._ytmusic = client
        return self._ytmusic

    async def warm(self) -> None:
        """Prépare le client au démarrage : la première recherche n'attend pas l'identifiant
        visiteur (~0,5 s)."""
        try:
            await asyncio.to_thread(self._client)
        except Exception:
            log.warning("préparation de YouTube Music impossible (réessai à la recherche)")

    def _search_once(self, query: str, kind: Literal["songs", "videos"], limit: int) -> list[Any]:
        client = self._client()
        try:
            return list(client.search(query, filter=kind, limit=limit))
        except requests.exceptions.ConnectionError:
            # Connexion gardée ouverte puis fermée par YouTube pendant l'inactivité : le premier
            # appel échoue, le second ouvre une connexion neuve. Sans ce réessai, on retombait
            # sur le repli yt-dlp (5 à 10 s).
            return list(client.search(query, filter=kind, limit=limit))

    async def _ytmusic_candidates(self, query: str) -> list[Candidate]:
        await asyncio.to_thread(self._client)
        await self._search_throttle.wait()
        # Morceaux et clips en parallèle (deux appels de ~0,4-1 s chacun).
        songs, videos = await asyncio.gather(
            asyncio.to_thread(self._search_once, query, "songs", 10),
            asyncio.to_thread(self._search_once, query, "videos", 8),
        )
        candidates: list[Candidate] = []
        for index, item in enumerate([*songs, *videos]):
            if isinstance(item, dict) and (c := candidate_from_ytmusic(item, index % 10)):
                candidates.append(c)
        return candidates

    async def search(self, query: str) -> list[RankedResult]:
        query = " ".join(query.split())[:200]
        if not query:
            return []
        key = query.casefold()
        cached = self._cache.get(key)
        if cached is not None and time.monotonic() - cached[0] < CACHE_TTL_S:
            return cached[1]

        candidates: list[Candidate] = []
        try:
            candidates = await self._ytmusic_candidates(query)
        except Exception:
            log.warning("recherche YouTube Music en échec, repli yt-dlp", exc_info=True)
        if not candidates:
            try:
                await self._throttle.wait()
                entries = await self._ytdlp.search(query, limit=10)
                candidates = [c for i, e in enumerate(entries) if (c := candidate_from_ytdlp(e, i))]
            except YtDlpError:
                log.warning("repli yt-dlp en échec", exc_info=True)
                raise
        results = rank(candidates, query)
        self._cache[key] = (time.monotonic(), results)
        if len(self._cache) > 300:
            oldest = min(self._cache, key=lambda k: self._cache[k][0])
            self._cache.pop(oldest, None)
        return results

    async def radio(self, video_id: str) -> list[Candidate]:
        """Radio YouTube Music d'un morceau (suggestions similaires, ~50, en ~1,3 s).
        Mise en cache une heure : la radio en redemande à chaque recharge du tampon."""
        cached = self._radio_cache.get(video_id)
        if cached is not None and time.monotonic() - cached[0] < RADIO_CACHE_TTL_S:
            return cached[1]
        await asyncio.to_thread(self._client)
        await self._search_throttle.wait()

        def call() -> dict[str, Any]:
            client = self._client()
            try:
                return dict(client.get_watch_playlist(videoId=video_id, radio=True, limit=50))
            except requests.exceptions.ConnectionError:
                return dict(client.get_watch_playlist(videoId=video_id, radio=True, limit=50))

        data = await asyncio.to_thread(call)
        items = data.get("tracks") or []
        candidates = [
            c
            for i, item in enumerate(items)
            if isinstance(item, dict) and (c := candidate_from_watch(item, i))
        ]
        self._radio_cache[video_id] = (time.monotonic(), candidates)
        if len(self._radio_cache) > 200:
            oldest = min(self._radio_cache, key=lambda k: self._radio_cache[k][0])
            self._radio_cache.pop(oldest, None)
        return candidates

    async def artist_match(self, query: str) -> ArtistMatch | None:
        """Artiste dont le nom est exactement la requête (carte en tête de la recherche), en un
        appel d'environ 0,4 s fait en parallèle de la recherche des morceaux. Mis en cache."""
        query = " ".join(query.split())[:120]
        if not query:
            return None
        key = query.casefold()
        cached = self._artist_match_cache.get(key)
        if cached is not None and time.monotonic() - cached[0] < CACHE_TTL_S:
            return cached[1]
        await asyncio.to_thread(self._client)

        def call() -> list[Any]:
            client = self._client()
            try:
                return list(client.search(query, filter="artists", limit=3))
            except requests.exceptions.ConnectionError:
                return list(client.search(query, filter="artists", limit=3))

        hits = [h for h in await asyncio.to_thread(call) if isinstance(h, dict)]
        match = artist_match(hits, query)
        self._artist_match_cache[key] = (time.monotonic(), match)
        if len(self._artist_match_cache) > 300:
            oldest = min(self._artist_match_cache, key=lambda k: self._artist_match_cache[k][0])
            self._artist_match_cache.pop(oldest, None)
        return match

    async def artist(self, name: str) -> ArtistInfo | None:
        """Fiche d'artiste (D-043) : photo, titres (jusqu'à 60), albums et singles, en ~1 à 3 s.
        `None` si YouTube Music ne connaît pas d'artiste de ce nom."""
        name = " ".join(name.split())[:120]
        if not name:
            return None
        await asyncio.to_thread(self._client)
        await self._search_throttle.wait()

        def call() -> ArtistInfo | None:
            client = self._client()

            def retry(fn: Any, *args: Any, **kwargs: Any) -> Any:
                try:
                    return fn(*args, **kwargs)
                except requests.exceptions.ConnectionError:
                    return fn(*args, **kwargs)

            hits = [
                h
                for h in retry(client.search, name, filter="artists", limit=5)
                if isinstance(h, dict)
            ]
            wanted = normalize(name)
            hit = next((h for h in hits if normalize(str(h.get("artist") or "")) == wanted), None)
            if hit is None or not hit.get("browseId"):
                return None
            data = dict(retry(client.get_artist, hit["browseId"]))
            songs: list[dict[str, Any]] | None = None
            playlist = (data.get("songs") or {}).get("browseId")
            if playlist:
                try:
                    songs = list(retry(client.get_playlist, playlist, limit=60).get("tracks") or [])
                except Exception:
                    songs = None  # les 5 titres populaires de la fiche suffiront
            return parse_artist(hit, data, songs)

        return await asyncio.to_thread(call)

    async def album(self, browse_id: str) -> AlbumInfo | None:
        """Album YouTube Music (pistes, pochette, année) en ~0,7 s ; None si introuvable."""
        await asyncio.to_thread(self._client)
        await self._search_throttle.wait()

        def call() -> AlbumInfo | None:
            client = self._client()
            try:
                data = client.get_album(browse_id)
            except requests.exceptions.ConnectionError:
                data = client.get_album(browse_id)
            except Exception:
                log.warning("album %s introuvable", browse_id, exc_info=True)
                return None
            return parse_album(browse_id, dict(data))

        return await asyncio.to_thread(call)

    async def best_match(self, query: str) -> RankedResult | None:
        return pick_import_match(await self.search(query))


def pick_import_match(results: list[RankedResult]) -> RankedResult | None:
    """Import par lot : on ne télécharge que si le titre correspond vraiment (jamais un autre
    morceau du même artiste « faute de mieux »)."""
    for result in results[:5]:
        if result.score >= IMPORT_MIN_SCORE and result.title_match >= IMPORT_MIN_TITLE_MATCH:
            return result
    return None
