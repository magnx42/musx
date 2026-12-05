"""Écriture des tags MP4 (m4a) avec mutagen. Modifie le conteneur, jamais le flux audio."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from mutagen.mp4 import MP4, MP4Cover


@dataclass(frozen=True)
class Tags:
    title: str
    artist: str
    album: str | None = None
    album_artist: str | None = None
    year: int | None = None
    track_number: int | None = None


def write_tags(path: Path, tags: Tags, cover_jpeg: bytes | None) -> None:
    audio = MP4(str(path))
    if audio.tags is None:
        audio.add_tags()
    assert audio.tags is not None
    audio.tags["\xa9nam"] = [tags.title]
    audio.tags["\xa9ART"] = [tags.artist]
    if tags.album:
        audio.tags["\xa9alb"] = [tags.album]
    if tags.album_artist:
        audio.tags["aART"] = [tags.album_artist]
    if tags.year:
        audio.tags["\xa9day"] = [str(tags.year)]
    if tags.track_number:
        audio.tags["trkn"] = [(tags.track_number, 0)]
    if cover_jpeg:
        audio.tags["covr"] = [MP4Cover(cover_jpeg, imageformat=MP4Cover.FORMAT_JPEG)]
    audio.save()


def read_tags(path: Path) -> dict[str, str]:
    audio = MP4(str(path))
    result: dict[str, str] = {}
    if audio.tags is None:
        return result
    for key, name in (("\xa9nam", "title"), ("\xa9ART", "artist"), ("\xa9alb", "album")):
        values = audio.tags.get(key)
        if values:
            result[name] = str(values[0])
    if audio.tags.get("covr"):
        result["cover"] = "yes"
    return result
