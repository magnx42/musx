"""Écriture d'une pochette en jeu de fichiers AVIF (160 / 480 / 1200 px) dans `media_dir`."""

from __future__ import annotations

from pathlib import Path

from musix.library import storage
from musix.media.covers import encode_variants, to_jpeg


def write_cover_set(media_dir: Path, key: str, jpeg: bytes) -> str:
    """Écrit les variantes et renvoie l'identifiant du jeu à stocker en base. Synchrone."""
    rel = storage.new_cover_path(key)
    for size, data in encode_variants(jpeg, storage.COVER_SIZES).items():
        variant = storage.resolve(media_dir, storage.cover_variant(rel, size) or rel)
        variant.parent.mkdir(parents=True, exist_ok=True)
        variant.write_bytes(data)
    return rel


def read_cover_jpeg(media_dir: Path, relative: str | None) -> bytes | None:
    """La pochette d'un morceau en JPEG (pour réécrire les tags), quel que soit son format."""
    if not relative:
        return None
    largest = storage.cover_variant(relative, storage.COVER_SIZES[-1]) or relative
    path = storage.resolve(media_dir, largest)
    if not path.is_file():
        return None
    data = path.read_bytes()
    return data if relative.endswith(".jpg") else to_jpeg(data)
