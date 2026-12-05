"""Inspection et (rare) conversion des fichiers audio avec ffprobe / ffmpeg.

Principe : on ne réencode jamais un fichier lisible partout. Le rognage des silences est
calculé ici mais stocké en métadonnées (`trim_start_s`/`trim_end_s`), le fichier reste intact.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path

from musix.youtube.process import run

# Codecs lus nativement par tous les navigateurs cibles (Safari iOS compris) dans un conteneur
# servi en audio/mp4 : AAC (et ALAC). L'Opus/WebM est transcodé une fois en AAC 256k.
UNIVERSAL_CODECS = frozenset({"aac", "alac"})
UNIVERSAL_CONTAINERS = frozenset({".m4a", ".mp4"})

# Seuil bas (-60 dBFS) : un fade-in volontaire dépasse vite ce niveau, il n'est donc pas rogné.
SILENCE_THRESHOLD_DB = -60
SILENCE_MIN_S = 0.25


class AudioError(Exception):
    pass


@dataclass(frozen=True)
class AudioInfo:
    codec: str
    duration_s: float
    bitrate_kbps: int | None
    sample_rate: int | None
    channels: int | None


async def probe(path: Path) -> AudioInfo:
    code, out, err = await run(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "a:0",
            "-show_entries",
            "stream=codec_name,sample_rate,channels,bit_rate:format=duration,bit_rate",
            "-of",
            "json",
            str(path),
        ],
        timeout_s=60,
    )
    if code != 0:
        raise AudioError(f"ffprobe a échoué : {err.decode(errors='replace')[-300:]}")
    data = json.loads(out)
    streams = data.get("streams") or []
    if not streams:
        raise AudioError("aucune piste audio dans le fichier")
    stream = streams[0]
    fmt = data.get("format") or {}
    bit_rate = stream.get("bit_rate") or fmt.get("bit_rate")
    return AudioInfo(
        codec=str(stream.get("codec_name") or ""),
        duration_s=float(fmt.get("duration") or 0.0),
        bitrate_kbps=round(int(bit_rate) / 1000) if bit_rate else None,
        sample_rate=int(stream["sample_rate"]) if stream.get("sample_rate") else None,
        channels=int(stream["channels"]) if stream.get("channels") else None,
    )


def needs_transcode(path: Path, info: AudioInfo) -> bool:
    return info.codec not in UNIVERSAL_CODECS or path.suffix.lower() not in UNIVERSAL_CONTAINERS


async def transcode_to_aac(source: Path, target: Path) -> None:
    """Unique conversion autorisée : un format non universel (Opus/WebM) vers AAC 256 kb/s."""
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
            "-map",
            "0:a:0",
            "-c:a",
            "aac",
            "-b:a",
            "256k",
            "-movflags",
            "+faststart",
            str(target),
        ],
        timeout_s=600,
    )
    if code != 0:
        raise AudioError(f"transcodage AAC échoué : {err.decode(errors='replace')[-300:]}")


async def remux_faststart(source: Path, target: Path) -> None:
    """Copie de flux (aucun réencodage) avec l'atome moov en tête : lecture et seek immédiats."""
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
            "-map",
            "0:a:0",
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            str(target),
        ],
        timeout_s=300,
    )
    if code != 0:
        raise AudioError(f"remux échoué : {err.decode(errors='replace')[-300:]}")


_SILENCE_START = re.compile(r"silence_start: (-?[\d.]+)")
_SILENCE_END = re.compile(r"silence_end: (-?[\d.]+)")


def parse_silences(stderr: str) -> list[tuple[float, float | None]]:
    """Extrait les intervalles de silence de la sortie de `silencedetect`."""
    silences: list[tuple[float, float | None]] = []
    start: float | None = None
    for line in stderr.splitlines():
        if (m := _SILENCE_START.search(line)) is not None:
            start = max(0.0, float(m.group(1)))
        elif (m := _SILENCE_END.search(line)) is not None and start is not None:
            silences.append((start, float(m.group(1))))
            start = None
    if start is not None:
        silences.append((start, None))
    return silences


def trim_bounds(
    silences: list[tuple[float, float | None]], duration_s: float
) -> tuple[float, float | None]:
    """Début et fin utiles : seuls un silence qui commence le morceau et un silence qui le termine
    sont rognés. Les silences internes (breaks) sont conservés."""
    start = 0.0
    end: float | None = None
    tolerance = 0.05
    for s_start, s_end in silences:
        if s_start <= tolerance and s_end is not None:
            start = s_end
        if s_end is None or s_end >= duration_s - tolerance:
            end = s_start
    if end is not None and end - start < 1.0:
        # Morceau (presque) entièrement silencieux : ne rien rogner plutôt que tout couper.
        return 0.0, None
    return round(start, 3), (round(end, 3) if end is not None else None)


async def detect_trim(path: Path, duration_s: float) -> tuple[float, float | None]:
    code, _, err = await run(
        [
            "ffmpeg",
            "-nostdin",
            "-hide_banner",
            "-i",
            str(path),
            "-map",
            "0:a:0",
            "-af",
            f"silencedetect=noise={SILENCE_THRESHOLD_DB}dB:d={SILENCE_MIN_S}",
            "-f",
            "null",
            "-",
        ],
        timeout_s=300,
    )
    if code != 0:
        return 0.0, None
    return trim_bounds(parse_silences(err.decode(errors="replace")), duration_s)
