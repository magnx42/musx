"""Activité au premier plan : ce que l'utilisateur vient de lancer passe avant le travail de
fond (téléchargements d'avance de la radio et des recommandations, analyses en lot) — D-034."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager


class Foreground:
    def __init__(self) -> None:
        self._active = 0
        self._idle = asyncio.Event()
        self._idle.set()

    @asynccontextmanager
    async def running(self) -> AsyncIterator[None]:
        self._active += 1
        self._idle.clear()
        try:
            yield
        finally:
            self._active -= 1
            if self._active == 0:
                self._idle.set()

    async def idle(self) -> None:
        """Attend qu'aucun téléchargement lancé par l'utilisateur ne soit en cours."""
        await self._idle.wait()


class PriorityGate:
    """Une analyse à la fois (CPU), mais les urgentes d'abord : le morceau qu'on vient de lancer
    passe devant les téléchargements d'avance de la radio et les ré-analyses en lot. Sans ça,
    son analyse attendait derrière 5 autres (constaté : 113 s au lieu de ~25 s) et l'automix de
    la première écoute arrivait trop tard."""

    def __init__(self) -> None:
        self._busy = False
        self._urgent_waiting = 0
        self._cond = asyncio.Condition()

    async def acquire(self, urgent: bool) -> None:
        async with self._cond:
            if urgent:
                self._urgent_waiting += 1
            try:
                await self._cond.wait_for(
                    lambda: not self._busy and (urgent or self._urgent_waiting == 0)
                )
            finally:
                if urgent:
                    self._urgent_waiting -= 1
            self._busy = True

    async def release(self) -> None:
        async with self._cond:
            self._busy = False
            self._cond.notify_all()


#: Téléchargements de fond simultanés au plus (le reste attend, sans gêner le premier plan).
BACKGROUND_DOWNLOADS = 2
