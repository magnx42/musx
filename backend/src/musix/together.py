"""Écouter ensemble (D-037) : sessions d'écoute partagées, en mémoire du processus API
(un seul processus uvicorn : voir Dockerfile). L'état d'une session = la file, le morceau
courant, lecture / pause, et une position ancrée sur l'horloge du serveur : chaque appareil
en déduit où il doit en être, au même instant que les autres."""

from __future__ import annotations

import secrets
import time
from dataclasses import dataclass, field


def now_ms() -> int:
    return int(time.time() * 1000)


@dataclass
class Session:
    id: str
    host_id: int
    members: list[int]
    invited: set[int] = field(default_factory=set)
    track_ids: list[int] = field(default_factory=list)
    index: int = 0
    playing: bool = False
    #: Position (s) dans le morceau courant à l'instant `anchor_ms` (horloge serveur).
    position: float = 0.0
    anchor_ms: int = field(default_factory=now_ms)
    version: int = 0
    updated_by: int | None = None

    def position_now(self, at_ms: int | None = None) -> float:
        if not self.playing:
            return self.position
        return self.position + max(0, (at_ms or now_ms()) - self.anchor_ms) / 1000


class TogetherStore:
    def __init__(self) -> None:
        self.sessions: dict[str, Session] = {}
        self.by_user: dict[int, str] = {}

    def of(self, user_id: int) -> Session | None:
        sid = self.by_user.get(user_id)
        return self.sessions.get(sid) if sid else None

    def create(self, host_id: int) -> Session:
        self.leave(host_id)
        session = Session(id=secrets.token_urlsafe(8), host_id=host_id, members=[host_id])
        self.sessions[session.id] = session
        self.by_user[host_id] = session.id
        return session

    def join(self, session: Session, user_id: int) -> None:
        if self.by_user.get(user_id) != session.id:
            self.leave(user_id)
        if user_id not in session.members:
            session.members.append(user_id)
        session.invited.discard(user_id)
        self.by_user[user_id] = session.id

    def leave(self, user_id: int) -> Session | None:
        """Retire le compte de sa session ; renvoie la session si elle continue (sans lui).
        L'hôte qui part passe la main au suivant ; une session vide disparaît."""
        sid = self.by_user.pop(user_id, None)
        session = self.sessions.get(sid) if sid else None
        if session is None:
            return None
        if user_id in session.members:
            session.members.remove(user_id)
        if not session.members:
            del self.sessions[session.id]
            return None
        if session.host_id == user_id:
            session.host_id = session.members[0]
        return session

    def update(
        self,
        session: Session,
        user_id: int,
        track_ids: list[int],
        index: int,
        playing: bool,
        position: float,
    ) -> bool:
        """Nouvel état venu d'un participant. Renvoie vrai si la file a changé."""
        queue_changed = track_ids != session.track_ids
        session.track_ids = track_ids
        session.index = max(0, min(index, len(track_ids) - 1)) if track_ids else 0
        session.playing = playing and bool(track_ids)
        session.position = max(0.0, position)
        session.anchor_ms = now_ms()
        session.version += 1
        session.updated_by = user_id
        return queue_changed
