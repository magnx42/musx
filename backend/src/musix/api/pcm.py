"""Son brut par extraits, pour les appareils dont le lecteur <audio> est inutilisable (D-055).

Certaines télés (Chrome 111 « SurfMaster », ARM) ne chargent rien dans un élément <audio>, alors que
Web Audio y fonctionne. Leur moteur joue donc des extraits de 10 s décodés ici en PCM 24 bits,
directement à la fréquence de leur AudioContext : rien à décoder côté télé, raccords sans clic.

Aucune perte ajoutée : le fichier d'origine n'est ni modifié ni réencodé en un autre format
compressé ; on décode l'AAC comme le navigateur le ferait. Chaque extrait est décodé avec 2 s
d'avance (puis rogné) : la reprise du décodeur et du rééchantillonneur tombe hors de l'extrait.
"""

from __future__ import annotations

import asyncio
import struct
from functools import lru_cache
from pathlib import Path
from typing import Annotated

import mutagen
from fastapi import APIRouter, HTTPException, Query, Response, status

from musix.deps import CurrentUserDep, SettingsDep
from musix.library.storage import resolve
from musix.youtube.process import run

router = APIRouter(prefix="/api/pcm", tags=["media"])

#: Décodage préalable jeté (reprise du décodeur AAC et du rééchantillonneur).
PREROLL_S = 2.0
#: Décodages simultanés au plus (deux decks, plus l'avance).
_slots = asyncio.Semaphore(4)


@lru_cache(maxsize=512)
def _duration(path: str, mtime: float) -> float:
    del mtime  # clé du cache seulement : un fichier remplacé est relu
    info = mutagen.File(path)
    return float(info.info.length) if info is not None and info.info is not None else 0.0


def fix_wav_sizes(data: bytes) -> bytes:
    """ffmpeg écrit dans un tuyau : il ne peut pas revenir corriger les tailles RIFF / data."""
    if len(data) < 12 or data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise ValueError("WAV invalide")
    out = bytearray(data)
    struct.pack_into("<I", out, 4, len(out) - 8)
    pos = 12
    while pos + 8 <= len(out):
        chunk = bytes(out[pos : pos + 4])
        if chunk == b"data":
            struct.pack_into("<I", out, pos + 4, len(out) - pos - 8)
            return bytes(out)
        (size,) = struct.unpack_from("<I", out, pos + 4)
        pos += 8 + size + (size & 1)
    raise ValueError("WAV sans données")


@router.get("")
async def pcm_chunk(
    _user: CurrentUserDep,
    settings: SettingsDep,
    path: Annotated[str, Query(max_length=300, pattern=r"^[A-Za-z0-9_./-]+$")],
    start: Annotated[float, Query(ge=0, le=7200)],
    duration: Annotated[float, Query(gt=0, le=30)] = 10.0,
    rate: Annotated[int, Query(ge=8000, le=192000)] = 48000,
) -> Response:
    try:
        file: Path = resolve(settings.media_dir, path.removeprefix("/media/"))
    except ValueError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND) from exc
    if not file.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND)
    total = await asyncio.to_thread(_duration, str(file), file.stat().st_mtime)
    pre = max(0.0, start - PREROLL_S)
    args = [
        "ffmpeg", "-nostdin", "-v", "error",
        "-ss", f"{pre:.6f}", "-i", str(file),
        "-ss", f"{start - pre:.6f}", "-t", f"{duration:.6f}",
        "-map", "0:a:0", "-vn", "-map_metadata", "-1", "-fflags", "+bitexact",
        "-ac", "2", "-ar", str(rate), "-c:a", "pcm_s24le", "-f", "wav", "pipe:1",
    ]  # fmt: skip
    async with _slots:
        code, out, err = await run(args, timeout_s=30)
    if code != 0:
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR, err.decode(errors="replace")[-300:]
        )
    try:
        body = fix_wav_sizes(out)
    except ValueError as exc:
        raise HTTPException(status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE, str(exc)) from exc
    return Response(
        body,
        media_type="audio/wav",
        headers={
            "X-Media-Duration": f"{total:.3f}",
            # Fichiers adressés par contenu : un extrait ne change jamais.
            "Cache-Control": "private, max-age=86400",
        },
    )
