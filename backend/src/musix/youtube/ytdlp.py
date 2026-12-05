"""Appels à yt-dlp en sous-processus (sans shell, voir `musix.youtube.process`).

Règles de sécurité : toujours une liste d'arguments, `--` avant toute URL fournie,
identifiants vidéo validés par regex, URLs de playlist validées. Le binaire vient d'un venv mis à
jour chaque jour, indépendant de l'image : un crash de yt-dlp ne fait jamais tomber le worker.
"""

from __future__ import annotations

import asyncio
import json
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from musix.config import Settings
from musix.i18n import t
from musix.youtube.process import spawn

YOUTUBE_ID = re.compile(r"^[A-Za-z0-9_-]{11}$")
_PLAYLIST_URL = re.compile(
    r"^https://(www\.|music\.|m\.)?youtube\.com/(playlist|watch)\?\S*\blist=[A-Za-z0-9_-]+\S*$"
)
PROGRESS_PREFIX = "MUSIXP "
FILE_PREFIX = "MUSIXF "

ProgressCallback = Callable[[float], Awaitable[None]]


class YtDlpError(Exception):
    """Erreur lisible par un humain ; `retryable` indique si un nouvel essai a un sens."""

    def __init__(self, message: str, *, retryable: bool, detail: str = "") -> None:
        super().__init__(message)
        self.retryable = retryable
        self.detail = detail


def validate_youtube_id(value: str) -> str:
    if not YOUTUBE_ID.match(value):
        raise ValueError(t("identifiant YouTube invalide", "invalid YouTube ID"))
    return value


def is_playlist_url(url: str) -> bool:
    return bool(_PLAYLIST_URL.match(url.strip()))


def classify_error(stderr: str) -> YtDlpError:
    text = stderr.lower()
    detail = stderr.strip()[-800:]
    if "429" in text or "too many requests" in text or "rate-limit" in text:
        return YtDlpError(
            t(
                "YouTube limite les requêtes (429). Nouvel essai automatique plus tard.",
                "YouTube is rate-limiting requests (429). Will retry automatically later.",
            ),
            retryable=True,
            detail=detail,
        )
    if "sign in to confirm" in text and "bot" in text:
        return YtDlpError(
            t(
                "YouTube demande une connexion. Ajoute un fichier de cookies (voir README).",
                "YouTube requires sign-in. Add a cookies file (see README).",
            ),
            retryable=False,
            detail=detail,
        )
    if "confirm your age" in text or "age-restricted" in text:
        return YtDlpError(
            t(
                "Vidéo soumise à une limite d'âge : cookies d'un compte requis.",
                "Age-restricted video: an account's cookies are required.",
            ),
            retryable=False,
            detail=detail,
        )
    if any(
        s in text
        for s in ("video unavailable", "private video", "has been removed", "is not available")
    ):
        return YtDlpError(
            t("Vidéo indisponible ou privée.", "Video unavailable or private."),
            retryable=False,
            detail=detail,
        )
    if "requested format is not available" in text:
        return YtDlpError(
            t("Aucun format audio disponible.", "No audio format available."),
            retryable=False,
            detail=detail,
        )
    if any(s in text for s in ("timed out", "connection", "temporary failure", "http error 5")):
        return YtDlpError(
            t("Erreur réseau, nouvel essai automatique.", "Network error, retrying automatically."),
            retryable=True,
            detail=detail,
        )
    return YtDlpError(t("Échec de yt-dlp.", "yt-dlp failed."), retryable=True, detail=detail)


def parse_progress(line: str) -> float | None:
    parts = line.removeprefix(PROGRESS_PREFIX).split()
    if len(parts) != 3:
        return None

    def num(value: str) -> float | None:
        try:
            return float(value)
        except ValueError:
            return None

    done = num(parts[0])
    whole = num(parts[1]) or num(parts[2])
    if done is None or not whole:
        return None
    return max(0.0, min(1.0, done / whole))


def download_args(youtube_id: str, workdir: Path, remove_offtopic: bool) -> list[str]:
    """Arguments de téléchargement (hors binaire et options globales), testés unitairement."""
    args = [
        "--no-playlist",
        # Audio natif sans réencodage : AAC/m4a d'abord (lecture universelle, Safari compris).
        "--format",
        "bestaudio[ext=m4a]/bestaudio",
        "--output",
        str(workdir / "%(id)s.%(ext)s"),
        "--write-info-json",
        "--newline",
        # `--print` implique `--quiet`, qui coupe aussi la progression : `--progress` la rétablit
        # (constaté sur yt-dlp 2026.11.23 : 0 ligne sans, 12 avec).
        "--progress",
        "--progress-template",
        f"download:{PROGRESS_PREFIX}%(progress.downloaded_bytes)s "
        "%(progress.total_bytes)s %(progress.total_bytes_estimate)s",
        "--print",
        f"after_move:{FILE_PREFIX}%(filepath)s",
        "--retries",
        "3",
        "--socket-timeout",
        "30",
    ]
    if remove_offtopic:
        # Coupe les passages non musicaux des clips, en copie de flux (pas de réencodage).
        args += ["--sponsorblock-remove", "music_offtopic"]
    return [*args, "--", f"https://www.youtube.com/watch?v={validate_youtube_id(youtube_id)}"]


@dataclass
class DownloadResult:
    path: Path
    info: dict[str, Any] = field(default_factory=dict)


class YtDlp:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def _base_args(self) -> list[str]:
        args = [
            self._settings.ytdlp_bin,
            "--no-update",
            "--ignore-config",
            "--no-colors",
            # Cache gardé entre redémarrages (code du lecteur YouTube, signatures déchiffrées).
            "--cache-dir",
            str(self._settings.data_dir / "cache" / "yt-dlp"),
        ]
        if self._settings.ytdlp_impersonate:
            args += ["--impersonate", self._settings.ytdlp_impersonate]
        if self._settings.cookies_file.is_file():
            args += ["--cookies", str(self._settings.cookies_file)]
        return args

    async def _run(
        self,
        args: list[str],
        *,
        on_stdout_line: Callable[[str], Awaitable[None]] | None = None,
        timeout_s: float = 600,
        stall_s: float | None = None,
    ) -> list[str]:
        """Lance yt-dlp et lit sa sortie par blocs.

        - Lecture par blocs, pas `readline` : `-J` renvoie tout le JSON sur UNE ligne (plusieurs
          Mo pour une playlist), au-delà de la limite de 64 Ko d'asyncio.
        - `stall_s` : si plus rien n'arrive pendant ce délai, le processus est tué (bloqué).
        """
        process = await spawn(args)
        assert process.stdout is not None
        assert process.stderr is not None
        stdout = process.stdout
        lines: list[str] = []
        loop = asyncio.get_running_loop()
        deadline = loop.time() + timeout_s

        async def handle(raw: bytes) -> None:
            line = raw.decode(errors="replace").rstrip("\r")
            lines.append(line)
            if on_stdout_line is not None:
                await on_stdout_line(line)

        stderr_task = asyncio.create_task(process.stderr.read())
        reason = t("délai dépassé", "timed out")
        try:
            buffer = b""
            while True:
                remaining = deadline - loop.time()
                if remaining <= 0:
                    raise TimeoutError
                wait = min(remaining, stall_s) if stall_s else remaining
                try:
                    chunk = await asyncio.wait_for(stdout.read(65536), timeout=wait)
                except TimeoutError:
                    if stall_s and wait == stall_s:
                        reason = t(
                            f"aucune progression depuis {int(stall_s)} s",
                            f"no progress for {int(stall_s)} s",
                        )
                    raise
                if not chunk:
                    break
                buffer += chunk
                *complete, buffer = buffer.split(b"\n")
                for raw in complete:
                    await handle(raw)
            if buffer:
                await handle(buffer)
            await asyncio.wait_for(process.wait(), timeout=30)
        except TimeoutError as exc:
            process.kill()
            await process.wait()
            stderr_task.cancel()
            raise YtDlpError(
                t(
                    f"yt-dlp bloqué ({reason}).",
                    f"yt-dlp stuck ({reason}).",
                ),
                retryable=True,
            ) from exc
        stderr = (await stderr_task).decode(errors="replace")
        if process.returncode != 0:
            raise classify_error(stderr)
        return lines

    async def version(self) -> str:
        lines = await self._run([self._settings.ytdlp_bin, "--version"], timeout_s=30)
        return lines[0].strip() if lines else ""

    async def search(self, query: str, limit: int = 10) -> list[dict[str, Any]]:
        args = [*self._base_args(), "--flat-playlist", "-J", "--", f"ytsearch{limit}:{query}"]
        data = json.loads("\n".join(await self._run(args, timeout_s=60)))
        return [e for e in data.get("entries") or [] if isinstance(e, dict)]

    async def playlist_entries(self, url: str) -> tuple[str, list[dict[str, Any]]]:
        if not is_playlist_url(url):
            raise ValueError("lien de playlist YouTube invalide")
        args = [*self._base_args(), "--flat-playlist", "-J", "--", url.strip()]
        data = json.loads("\n".join(await self._run(args, timeout_s=180)))
        entries = [e for e in data.get("entries") or [] if isinstance(e, dict) and e.get("id")]
        return str(data.get("title") or t("Playlist importée", "Imported playlist")), entries

    async def download_audio(
        self,
        youtube_id: str,
        workdir: Path,
        *,
        remove_offtopic: bool,
        on_progress: ProgressCallback | None = None,
    ) -> DownloadResult:
        validate_youtube_id(youtube_id)
        workdir.mkdir(parents=True, exist_ok=True)
        args = [*self._base_args(), *download_args(youtube_id, workdir, remove_offtopic)]

        final_path: Path | None = None

        async def on_line(line: str) -> None:
            nonlocal final_path
            if line.startswith(PROGRESS_PREFIX) and on_progress is not None:
                fraction = parse_progress(line)
                if fraction is not None:
                    await on_progress(fraction)
            elif line.startswith(FILE_PREFIX):
                final_path = Path(line.removeprefix(FILE_PREFIX).strip())

        # Un téléchargement qui n'émet plus de progression pendant 90 s est considéré bloqué.
        await self._run(args, on_stdout_line=on_line, stall_s=90)
        if final_path is None or not final_path.is_file():
            raise YtDlpError("yt-dlp n'a produit aucun fichier.", retryable=True)
        info_file = workdir / f"{youtube_id}.info.json"
        info: dict[str, Any] = json.loads(info_file.read_text()) if info_file.is_file() else {}
        return DownloadResult(path=final_path, info=info)
