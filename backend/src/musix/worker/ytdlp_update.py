"""yt-dlp dans un venv dédié sur le volume de données, mis à jour chaque jour avec rollback.

Pourquoi un venv à part : YouTube change souvent, yt-dlp suit au jour le jour. On le met à jour
sans reconstruire l'image, et une version cassée est annulée automatiquement.

Disposition : `<data>/tools/ytdlp/current` (venv actif) et `.../previous` (version d'avant).
`MUSIX_YTDLP_BIN` doit pointer sur `<data>/tools/ytdlp/current/bin/yt-dlp` (c'est le cas dans
l'image Docker). Hors de cette disposition (dev local), rien n'est fait.
"""

from __future__ import annotations

import logging
import shutil
import sys
from pathlib import Path

from musix.config import Settings
from musix.youtube.process import run

log = logging.getLogger("musix.ytdlp")

PACKAGE = "yt-dlp[default,curl-cffi]"


def _layout(settings: Settings) -> Path | None:
    root = settings.data_dir / "tools" / "ytdlp"
    expected = root / "current" / "bin" / "yt-dlp"
    return root if Path(settings.ytdlp_bin) == expected else None


async def _install(venv: Path) -> None:
    uv = shutil.which("uv")
    if uv is None:
        raise RuntimeError("uv introuvable : impossible d'installer yt-dlp")
    code, _, err = await run(
        [uv, "venv", "--quiet", "--relocatable", "--python", sys.executable, str(venv)]
    )
    if code != 0:
        raise RuntimeError(f"création du venv yt-dlp échouée : {err.decode()[-300:]}")
    code, _, err = await run(
        [
            uv,
            "pip",
            "install",
            "--quiet",
            "--upgrade",
            "--python",
            str(venv / "bin" / "python"),
            PACKAGE,
        ],
        timeout_s=600,
    )
    if code != 0:
        raise RuntimeError(f"installation de yt-dlp échouée : {err.decode()[-300:]}")


async def _smoke_test(binary: Path) -> str:
    code, out, err = await run([str(binary), "--version"], timeout_s=60)
    if code != 0:
        raise RuntimeError(f"yt-dlp ne démarre pas : {err.decode()[-300:]}")
    return out.decode().strip()


async def ensure_ytdlp(settings: Settings) -> None:
    """Installe yt-dlp au premier démarrage si le venv n'existe pas encore."""
    root = _layout(settings)
    if root is None or (root / "current" / "bin" / "yt-dlp").is_file():
        return
    log.info("installation initiale de yt-dlp dans %s", root)
    await _install(root / "current")
    log.info("yt-dlp %s installé", await _smoke_test(root / "current" / "bin" / "yt-dlp"))


async def update_ytdlp(settings: Settings) -> str:
    """Construit une nouvelle version à côté, la teste, puis bascule ; garde l'ancienne."""
    root = _layout(settings)
    if root is None:
        return "ignoré (yt-dlp hors du venv géré)"
    staging = root / "staging"
    shutil.rmtree(staging, ignore_errors=True)
    try:
        await _install(staging)
        version = await _smoke_test(staging / "bin" / "yt-dlp")
    except (RuntimeError, TimeoutError) as exc:
        shutil.rmtree(staging, ignore_errors=True)
        log.error("MAJ yt-dlp annulée, version actuelle conservée : %s", exc)
        return f"échec : {exc}"
    current, previous = root / "current", root / "previous"
    shutil.rmtree(previous, ignore_errors=True)
    if current.exists():
        current.rename(previous)
    staging.rename(current)
    try:
        await _smoke_test(current / "bin" / "yt-dlp")
    except (RuntimeError, TimeoutError) as exc:
        # Un venv déplacé peut casser (chemins absolus) : retour à la version précédente.
        shutil.rmtree(current, ignore_errors=True)
        if previous.exists():
            previous.rename(current)
        log.error("yt-dlp cassé après bascule, rollback : %s", exc)
        return f"rollback : {exc}"
    log.info("yt-dlp mis à jour : %s", version)
    return version
