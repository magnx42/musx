"""Écoute en cours (D-064) : ce que chaque compte écoute en ce moment, pour ses amis.

En mémoire du processus API (un seul processus uvicorn, comme « Écouter ensemble ») : rien
n'est écrit en base, un redémarrage efface tout et chaque appareil renvoie son état au
battement suivant. Le client signale chaque changement (morceau, lecture / pause) et bat
toutes les minutes pendant la lecture ; une entrée qui ne bat plus s'efface seule.
"""

from __future__ import annotations

import time
from dataclasses import dataclass

#: Sans nouvelles pendant la lecture : on garde l'entrée au moins ce temps-là...
PLAYING_GRACE_MS = 3 * 60_000
#: ... et jusqu'à la fin prévue du morceau (iOS ralentit les minuteurs en arrière-plan, mais
#: le passage au morceau suivant, lui, est toujours signalé).
END_GRACE_MS = 60_000
#: En pause : affichée « en pause » ce temps-là, puis plus rien.
PAUSED_TTL_MS = 15 * 60_000


def now_ms() -> int:
    return int(time.time() * 1000)


@dataclass
class Listening:
    track_id: int
    playing: bool
    #: Position (s) à l'instant `anchor_ms` (horloge serveur).
    position: float
    anchor_ms: int
    duration_s: float

    def position_now(self, at_ms: int) -> float:
        if not self.playing:
            return self.position
        return min(self.duration_s, self.position + max(0, at_ms - self.anchor_ms) / 1000)

    def alive(self, at_ms: int) -> bool:
        if not self.playing:
            return at_ms - self.anchor_ms < PAUSED_TTL_MS
        remaining_ms = max(0.0, self.duration_s - self.position) * 1000
        deadline = max(
            self.anchor_ms + PLAYING_GRACE_MS, self.anchor_ms + remaining_ms + END_GRACE_MS
        )
        return at_ms < deadline


class ListeningStore:
    def __init__(self) -> None:
        self._by_user: dict[int, Listening] = {}

    def get(self, user_id: int, at_ms: int | None = None) -> Listening | None:
        entry = self._by_user.get(user_id)
        if entry is not None and not entry.alive(now_ms() if at_ms is None else at_ms):
            del self._by_user[user_id]
            return None
        return entry

    def set(self, user_id: int, entry: Listening) -> bool:
        """Enregistre l'état ; vrai si les amis doivent être prévenus (autre morceau, lecture
        reprise ou mise en pause, ou entrée qui avait expiré). Un simple battement : faux."""
        previous = self.get(user_id, entry.anchor_ms)
        self._by_user[user_id] = entry
        return (
            previous is None
            or previous.track_id != entry.track_id
            or previous.playing != entry.playing
        )

    def clear(self, user_id: int) -> bool:
        """Efface l'entrée ; vrai s'il y en avait une (vivante) à retirer chez les amis."""
        had = self.get(user_id) is not None
        self._by_user.pop(user_id, None)
        return had
