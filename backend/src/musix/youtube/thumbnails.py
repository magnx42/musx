"""Choix et agrandissement des miniatures YouTube / YouTube Music."""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from typing import Any

# Les miniatures Google (lh3/yt3.googleusercontent.com) portent leur taille dans l'URL
# (`=w60-h60-…`).
_GOOGLE_SIZE = re.compile(r"=w\d+-h\d+")


def best_thumbnail(thumbnails: Iterable[Mapping[str, Any]] | None) -> str | None:
    best: tuple[int, str] | None = None
    for thumb in thumbnails or []:
        url = thumb.get("url")
        if not isinstance(url, str):
            continue
        width = int(thumb.get("width") or 0)
        height = int(thumb.get("height") or 0)
        area = width * height
        if best is None or area > best[0]:
            best = (area, url)
    return best[1] if best else None


def resized(url: str | None, size: int) -> str | None:
    """URL d'une miniature carrée à la taille demandée quand le CDN le permet."""
    if url is None:
        return None
    if "googleusercontent.com" in url and _GOOGLE_SIZE.search(url):
        return _GOOGLE_SIZE.sub(f"=w{size}-h{size}", url)
    return url


def video_thumbnail(youtube_id: str) -> str:
    """Miniature haute définition d'une vidéo (16:9, à recadrer en carré)."""
    return f"https://i.ytimg.com/vi/{youtube_id}/maxresdefault.jpg"
