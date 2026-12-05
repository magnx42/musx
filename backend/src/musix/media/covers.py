"""Pochettes : téléchargement, recadrage carré, JPEG haute résolution via ffmpeg."""

from __future__ import annotations

import tempfile
from pathlib import Path

import httpx

from musix.youtube.process import run

ALLOWED_COVER_HOSTS = (
    "i.ytimg.com",
    "lh3.googleusercontent.com",
    "yt3.googleusercontent.com",
    "yt3.ggpht.com",
    "coverartarchive.org",
)
MAX_COVER_BYTES = 15 * 1024 * 1024
COVER_SIZE = 1200
#: AVIF : ~25 % plus léger que WebP à qualité égale, lu par Safari (iOS 16+), Chrome, Firefox.
#: 62 = sans différence visible sur des pochettes (vérifié à l'œil sur le jeu de test).
AVIF_QUALITY = 62


class CoverError(Exception):
    pass


def _host_allowed(url: str) -> bool:
    host = httpx.URL(url).host
    return url.startswith("https://") and any(
        host == allowed or host.endswith(f".{allowed}") for allowed in ALLOWED_COVER_HOSTS
    )


async def fetch_image(client: httpx.AsyncClient, url: str) -> bytes:
    """Télécharge une image depuis une liste d'hôtes connus (pas de SSRF vers le réseau interne)."""
    if not _host_allowed(url):
        raise CoverError(f"hôte de pochette non autorisé : {url}")
    response = await client.get(url, follow_redirects=False, timeout=20)
    if response.status_code != 200:
        raise CoverError(f"pochette introuvable ({response.status_code})")
    if len(response.content) > MAX_COVER_BYTES:
        raise CoverError("pochette trop lourde")
    return response.content


async def square_jpeg(image: bytes, size: int = COVER_SIZE) -> bytes:
    """Recadre au centre en carré et redimensionne (sans agrandir au-delà de l'original)."""
    with tempfile.TemporaryDirectory(prefix="musix-cover-") as tmp:
        source = Path(tmp) / "source"
        target = Path(tmp) / "cover.jpg"
        source.write_bytes(image)
        code, _, err = await run(
            [
                "ffmpeg",
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-i",
                str(source),
                "-frames:v",
                "1",
                "-vf",
                f"crop='min(iw,ih)':'min(iw,ih)',scale='min({size},iw)':-2:flags=lanczos",
                "-q:v",
                "2",
                str(target),
            ],
            timeout_s=60,
        )
        if code != 0 or not target.is_file():
            raise CoverError(f"image illisible : {err.decode(errors='replace')[-200:]}")
        return target.read_bytes()


def encode_variants(jpeg: bytes, sizes: tuple[int, ...]) -> dict[int, bytes]:
    """Pochette (déjà carrée) → AVIF à chaque taille, sans jamais agrandir. Synchrone (Pillow) :
    à appeler dans un thread. Une vignette de liste passe de ~400 Ko (JPEG 1200 px) à ~3 Ko."""
    import io

    from PIL import Image

    with Image.open(io.BytesIO(jpeg)) as source:
        image = source.convert("RGB")
    out: dict[int, bytes] = {}
    for size in sizes:
        target = min(size, image.width)
        buffer = io.BytesIO()
        image.resize((target, target), Image.Resampling.LANCZOS).save(
            buffer, "AVIF", quality=AVIF_QUALITY, speed=6
        )
        out[size] = buffer.getvalue()
    return out


def to_jpeg(image: bytes) -> bytes:
    """Image quelconque (dont AVIF) → JPEG, pour les tags du fichier audio (les lecteurs ne
    lisent pas l'AVIF dans les tags)."""
    import io

    from PIL import Image

    with Image.open(io.BytesIO(image)) as source:
        buffer = io.BytesIO()
        source.convert("RGB").save(buffer, "JPEG", quality=90)
    return buffer.getvalue()
