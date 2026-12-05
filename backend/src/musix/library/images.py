"""Images envoyées par l'utilisateur (photo de profil, photo de playlist, D-036) : recadrées
en carré puis encodées en jeu AVIF comme les pochettes (D-031)."""

from __future__ import annotations

import secrets
from pathlib import Path

from fastapi import HTTPException, UploadFile, status
from starlette.concurrency import run_in_threadpool

from musix.i18n import t
from musix.library import storage
from musix.library.covers_store import write_cover_set
from musix.media.covers import MAX_COVER_BYTES, CoverError, square_jpeg


async def store_upload(media_dir: Path, upload: UploadFile, kind: str) -> str:
    """Renvoie l'identifiant du jeu AVIF (à stocker en base). 413 / 415 si refusé."""
    data = await upload.read(MAX_COVER_BYTES + 1)
    if len(data) > MAX_COVER_BYTES:
        raise HTTPException(
            status.HTTP_413_CONTENT_TOO_LARGE,
            t("Image trop lourde (15 Mo max)", "Image too large (15 MB max)"),
        )
    if not data:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, t("Fichier vide", "Empty file"))
    try:
        jpeg = await square_jpeg(data)
    except CoverError as exc:
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            t("Image illisible (JPEG, PNG, WebP…)", "Unreadable image (JPEG, PNG, WebP…)"),
        ) from exc
    return await run_in_threadpool(
        write_cover_set, media_dir, f"{kind}-{secrets.token_hex(8)}", jpeg
    )


def image_urls(relative: str | None) -> tuple[str | None, str | None]:
    """(petite 160 px, grande 480 px)."""
    return (
        storage.media_url(storage.cover_variant(relative, 160)),
        storage.media_url(storage.cover_variant(relative, 480)),
    )
