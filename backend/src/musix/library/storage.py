"""Emplacement des fichiers dans `media_dir`. Un fichier n'est jamais réécrit en place : toute
modification produit un nouveau nom (cache HTTP `immutable` côté client sans risque)."""

from __future__ import annotations

import contextlib
import re
import secrets
from pathlib import Path

_SAFE = re.compile(r"[^A-Za-z0-9_-]")


def _stem(key: str) -> str:
    cleaned = _SAFE.sub("", key)[:32] or "track"
    return f"{cleaned}-{secrets.token_hex(4)}"


def new_audio_path(key: str, suffix: str = ".m4a") -> str:
    stem = _stem(key)
    return f"audio/{stem[:2].lower()}/{stem}{suffix}"


def new_cover_path(key: str) -> str:
    """Pochette = un JEU de fichiers AVIF (`<stem>-160.avif`, `-480`, `-1200`) ; on stocke
    `<stem>.avif` en base comme identifiant du jeu (voir cover_variant). Anciennes : `.jpg`."""
    stem = _stem(key)
    return f"covers/{stem[:2].lower()}/{stem}.avif"


#: Tailles des pochettes : listes (vignettes ≤ 64 px affichées, écrans 2-3x), grilles, plein écran.
COVER_SIZES = (160, 480, 1200)


def cover_variant(relative: str | None, size: int) -> str | None:
    """Fichier d'une taille donnée ; une ancienne pochette JPEG n'a qu'une taille."""
    if not relative:
        return None
    if relative.endswith(".avif"):
        return f"{relative[: -len('.avif')]}-{size}.avif"
    return relative


def delete_cover(media_dir: Path, relative: str | None) -> None:
    if not relative:
        return
    for size in COVER_SIZES:
        delete_media(media_dir, cover_variant(relative, size))
    delete_media(media_dir, relative)


def resolve(media_dir: Path, relative: str) -> Path:
    """Chemin absolu d'un média, en refusant toute sortie de `media_dir`."""
    root = media_dir.resolve()
    path = (root / relative).resolve()
    if not path.is_relative_to(root):
        raise ValueError("chemin de média invalide")
    return path


def delete_media(media_dir: Path, relative: str | None) -> None:
    if not relative:
        return
    with contextlib.suppress(FileNotFoundError, ValueError):
        resolve(media_dir, relative).unlink()


def media_url(relative: str | None) -> str | None:
    return f"/media/{relative}" if relative else None
