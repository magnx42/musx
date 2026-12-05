"""Lancement de sous-processus SANS shell.

`asyncio.create_subprocess_exec` reçoit une liste d'arguments passée telle quelle à execve :
aucune interprétation shell, aucune interpolation (équivalent de `execFile` en Node).
On ne doit jamais utiliser `create_subprocess_shell` dans ce projet.
"""

from __future__ import annotations

import asyncio
from asyncio.subprocess import Process

_spawn_without_shell = asyncio.create_subprocess_exec


async def spawn(args: list[str]) -> Process:
    if not args or not all(isinstance(a, str) for a in args):
        raise ValueError("arguments de processus invalides")
    return await _spawn_without_shell(
        *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        stdin=asyncio.subprocess.DEVNULL,
    )


async def run(args: list[str], timeout_s: float = 300) -> tuple[int, bytes, bytes]:
    """Exécute une commande jusqu'au bout ; renvoie (code, stdout, stderr)."""
    process = await spawn(args)
    try:
        stdout, stderr = await asyncio.wait_for(process.communicate(), timeout=timeout_s)
    except TimeoutError:
        process.kill()
        await process.wait()
        raise
    return process.returncode or 0, stdout, stderr
