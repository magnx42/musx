"""Choix des métadonnées d'un morceau à partir de l'indice de recherche et du info.json yt-dlp."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

_NOISE = re.compile(
    r"\s*[\(\[][^\)\]]*\b(official|officiel|audio|video|vidéo|clip|lyrics?|paroles?|"
    r"visuali[sz]er|hd|hq|4k)\b[^\)\]]*[\)\]]",
    re.IGNORECASE,
)
_SEPARATOR = re.compile(r"\s+[-\u2013\u2014|]\s+")  # tiret, demi-cadratin, cadratin, barre
_CHANNEL_SUFFIX = re.compile(r"\s*(- topic|vevo|official)$", re.IGNORECASE)


@dataclass(frozen=True)
class TrackMeta:
    title: str
    artist: str
    album: str | None
    album_artist: str | None
    year: int | None
    track_number: int | None
    musicbrainz_id: str | None = None


def clean_title(title: str) -> str:
    return " ".join(_NOISE.sub("", title).split()) or title.strip()


def _str(value: Any) -> str | None:
    return value.strip() if isinstance(value, str) and value.strip() else None


def _int(value: Any) -> int | None:
    if isinstance(value, int) and value > 0:
        return value
    if isinstance(value, str) and value.isdigit():
        return int(value)
    return None


def resolve_metadata(hint: dict[str, Any], info: dict[str, Any]) -> TrackMeta:
    hint_title = _str(hint.get("title"))
    hint_artists = [a for a in hint.get("artists") or [] if isinstance(a, str) and a.strip()]
    hint_kind = hint.get("kind")

    info_track = _str(info.get("track"))
    info_artist = _str(info.get("artist")) or _str(info.get("creator"))
    channel = _str(info.get("channel")) or _str(info.get("uploader")) or ""
    channel = _CHANNEL_SUFFIX.sub("", channel).strip()
    raw_title = _str(info.get("title")) or hint_title or "Sans titre"

    title: str
    artist: str
    if hint_kind == "official" and hint_title and hint_artists:
        # Résultat YouTube Music « song » : titre et artistes déjà propres.
        title, artist = hint_title, ", ".join(hint_artists)
    elif info_track and info_artist:
        # Métadonnées musicales fournies par YouTube (Content ID).
        title, artist = info_track, info_artist
    else:
        cleaned = clean_title(raw_title)
        parts = _SEPARATOR.split(cleaned, maxsplit=1)
        if len(parts) == 2 and parts[0] and parts[1]:
            artist, title = parts[0].strip(), parts[1].strip()
        else:
            title = cleaned
            artist = ", ".join(hint_artists) or channel or "Artiste inconnu"

    album = _str(hint.get("album")) or _str(info.get("album"))
    album_artist = (hint_artists[0] if hint_artists else None) if album else None
    return TrackMeta(
        title=clean_title(title),
        artist=artist,
        album=album,
        album_artist=album_artist,
        year=_int(info.get("release_year")),
        track_number=_int(info.get("track_number")),
    )
