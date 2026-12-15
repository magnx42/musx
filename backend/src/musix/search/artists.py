"""Fiche d'artiste YouTube Music (D-043) : photo, titres (identifiants YouTube compris),
albums et singles. Fonctions pures : le service fait les appels, ceci met en forme."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from musix.search.ranking import Candidate, normalize
from musix.youtube.thumbnails import best_thumbnail, resized

#: Photo de l'artiste (carrée, recadrée par Google).
PHOTO_SIZE = 800
#: Vignettes des titres et albums (~180 px affichés, écrans 2-3x).
CARD_THUMB = 480


@dataclass
class Release:
    title: str
    browse_id: str | None
    year: str | None
    thumbnail: str | None
    kind: str  # album | single


@dataclass
class ArtistMatch:
    """Artiste dont le nom correspond exactement à une recherche (carte en tête des résultats)."""

    name: str
    photo_url: str | None


def artist_match(hits: list[dict[str, Any]], query: str) -> ArtistMatch | None:
    """Le premier artiste YouTube Music dont le nom est la requête (casse et accents ignorés).
    Une requête de titre (« nekfeu on verra ») ne correspond à aucun : les morceaux restent
    en tête."""
    wanted = normalize(query)
    if not wanted:
        return None
    for hit in hits:
        name = str(hit.get("artist") or "").strip()
        if name and normalize(name) == wanted:
            photo = _square(best_thumbnail(hit.get("thumbnails")), 240)
            return ArtistMatch(name=name, photo_url=photo)
    return None


@dataclass
class ArtistInfo:
    browse_id: str
    name: str
    photo_url: str | None
    description: str | None
    songs: list[Candidate] = field(default_factory=list)
    releases: list[Release] = field(default_factory=list)


def _square(url: str | None, size: int) -> str | None:
    """Les photos d'artiste Google se recadrent par l'URL (`=wN-hN-p`)."""
    if not url:
        return None
    base = url.split("=w", 1)[0] if "=w" in url else url.split("=s", 1)[0]
    return f"{base}=w{size}-h{size}-p-l90-rj"


def _song(item: dict[str, Any], rank: int) -> Candidate | None:
    from musix.search.service import candidate_from_ytmusic

    return candidate_from_ytmusic({**item, "resultType": "song"}, rank)


def parse_artist(
    hit: dict[str, Any], data: dict[str, Any], songs: list[dict[str, Any]] | None
) -> ArtistInfo:
    """`hit` : résultat de recherche (photo carrée) ; `data` : get_artist ; `songs` : la liste
    complète des titres (playlist « Titres »), sinon les 5 populaires de la fiche."""
    items = songs if songs else list((data.get("songs") or {}).get("results") or [])
    unique: dict[str, Candidate] = {}
    for i, item in enumerate(items):
        if isinstance(item, dict) and (c := _song(item, i)) and c.youtube_id not in unique:
            unique[c.youtube_id] = c
    releases: list[Release] = []
    for kind, key in (("album", "albums"), ("single", "singles")):
        for item in (data.get(key) or {}).get("results") or []:
            if not isinstance(item, dict):
                continue
            releases.append(
                Release(
                    title=str(item.get("title") or ""),
                    browse_id=item.get("browseId"),
                    year=str(item["year"]) if item.get("year") else None,
                    thumbnail=resized(best_thumbnail(item.get("thumbnails")), CARD_THUMB),
                    kind=kind,
                )
            )
    photo = best_thumbnail(hit.get("thumbnails")) or best_thumbnail(data.get("thumbnails"))
    return ArtistInfo(
        browse_id=str(hit.get("browseId") or data.get("channelId") or ""),
        name=str(data.get("name") or hit.get("artist") or ""),
        photo_url=_square(photo, PHOTO_SIZE),
        description=(str(data["description"])[:2000] if data.get("description") else None),
        songs=list(unique.values())[:60],
        releases=releases,
    )


@dataclass
class AlbumInfo:
    """Album / single / EP YouTube Music (D-048) : pochette, pistes avec leurs identifiants."""

    browse_id: str
    title: str
    kind: str  # Album | Single | EP
    year: str | None
    artists: list[str]
    cover_url: str | None
    duration_s: float | None
    tracks: list[Candidate] = field(default_factory=list)


#: Pochette d'album en grand (page album).
ALBUM_COVER = 1200


def parse_album(browse_id: str, data: dict[str, Any]) -> AlbumInfo:
    cover = best_thumbnail(data.get("thumbnails"))
    artists = [
        str(a["name"]) for a in data.get("artists") or [] if isinstance(a, dict) and a.get("name")
    ]
    title = str(data.get("title") or "")
    tracks: list[Candidate] = []
    for i, item in enumerate(data.get("tracks") or []):
        if not isinstance(item, dict) or item.get("isAvailable") is False:
            continue
        # Les pistes d'un album n'ont pas de vignette : celle de l'album.
        song = _song(
            {
                **item,
                "thumbnails": item.get("thumbnails") or data.get("thumbnails"),
                "album": {"name": title},
            },
            i,
        )
        if song is not None:
            tracks.append(song)
    return AlbumInfo(
        browse_id=browse_id,
        title=title,
        kind=str(data.get("type") or "Album"),
        year=str(data["year"]) if data.get("year") else None,
        artists=artists,
        cover_url=resized(cover, ALBUM_COVER),
        duration_s=float(data["duration_seconds"]) if data.get("duration_seconds") else None,
        tracks=tracks,
    )
