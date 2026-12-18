"""Écoute en cours partagée avec les amis (D-064) : l'appareil signale ce qu'il joue, les amis
le voient (liste d'amis, profil, accueil). Désactivable : `share_listening` sur le compte."""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import desc, select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from musix.api.auth import UserOut
from musix.api.schemas import TrackOut
from musix.db.base import utcnow
from musix.db.models import PlayEvent, Track, User, UserTrack
from musix.deps import CurrentUserDep, DbDep, JobsDep
from musix.i18n import t
from musix.jobs.events import EventBus
from musix.listening import Listening, ListeningStore, now_ms
from musix.social import friend_ids

router = APIRouter(prefix="/api", tags=["listening"])
log = logging.getLogger("musix.listening")

#: « Écouté il y a … » : la dernière écoute datée des 7 derniers jours.
RECENT_WINDOW = timedelta(days=7)


def get_store(request: Request) -> ListeningStore:
    store: ListeningStore | None = getattr(request.app.state, "listening", None)
    if store is None:
        store = request.app.state.listening = ListeningStore()
    return store


ListeningStoreDep = Annotated[ListeningStore, Depends(get_store)]


class ListeningIn(BaseModel):
    #: null : plus rien en lecture (file vidée, déconnexion).
    track_id: int | None
    playing: bool
    position: float = Field(ge=0, le=24 * 3600)


class NowOut(BaseModel):
    track: TrackOut
    playing: bool
    #: Position (s) au moment de la réponse ; le client la fait avancer s'il joue.
    position: float


class LastOut(BaseModel):
    track: TrackOut
    played_at: datetime


class ActivityOut(BaseModel):
    user: UserOut
    now: NowOut | None
    last: LastOut | None


def _track_out(db: Session, viewer_id: int, track: Track) -> TrackOut:
    state = db.scalar(
        select(UserTrack).where(UserTrack.user_id == viewer_id, UserTrack.track_id == track.id)
    )
    return TrackOut.build(track, state)


def activity(db: Session, store: ListeningStore, viewer_id: int, other: User) -> ActivityOut:
    """Ce que `other` écoute, tel que `viewer_id` peut le voir (l'appelant vérifie l'amitié)."""
    out = ActivityOut(user=UserOut.build(other), now=None, last=None)
    if not other.share_listening:
        return out
    at = now_ms()
    entry = store.get(other.id, at)
    if entry is not None and (track := db.get(Track, entry.track_id)) is not None:
        out.now = NowOut(
            track=_track_out(db, viewer_id, track),
            playing=entry.playing,
            position=round(entry.position_now(at), 2),
        )
    event = db.scalar(
        select(PlayEvent)
        .where(
            PlayEvent.user_id == other.id,
            PlayEvent.estimated.is_(False),
            PlayEvent.played_at >= utcnow() - RECENT_WINDOW,
        )
        .order_by(desc(PlayEvent.played_at))
        .limit(1)
    )
    if event is not None and (track := db.get(Track, event.track_id)) is not None:
        out.last = LastOut(track=_track_out(db, viewer_id, track), played_at=event.played_at)
    return out


async def announce(db: Session, events: EventBus, user_id: int) -> None:
    """Prévient les amis que l'écoute de `user_id` a changé (ils relisent l'activité)."""
    friends = await run_in_threadpool(friend_ids, db, user_id)
    for friend in friends:
        await events.publish(friend, {"type": "listening", "user_id": user_id})


@router.put("/listening", status_code=status.HTTP_204_NO_CONTENT)
async def put_listening(
    body: ListeningIn, db: DbDep, user: CurrentUserDep, jobs: JobsDep, store: ListeningStoreDep
) -> None:
    if not user.share_listening or body.track_id is None:
        changed = store.clear(user.id)
    else:
        track = await run_in_threadpool(db.get, Track, body.track_id)
        if track is None:
            raise HTTPException(
                status.HTTP_404_NOT_FOUND, t("Morceau introuvable", "Track not found")
            )
        changed = store.set(
            user.id,
            Listening(
                track_id=track.id,
                playing=body.playing,
                position=min(body.position, track.duration_s),
                anchor_ms=now_ms(),
                duration_s=track.duration_s,
            ),
        )
    if changed:
        await announce(db, jobs.events, user.id)


@router.get("/friends/listening")
def friends_listening(
    db: DbDep, user: CurrentUserDep, store: ListeningStoreDep
) -> list[ActivityOut]:
    """Les amis qui partagent leur écoute : en lecture d'abord, puis en pause, puis du plus
    récemment écouté au plus ancien. Ceux qui n'ont rien écouté depuis 7 jours n'y sont pas."""
    ids = friend_ids(db, user.id)
    if not ids:
        return []
    others = db.scalars(select(User).where(User.id.in_(ids), User.is_active, User.share_listening))
    rows = [a for o in others if (a := activity(db, store, user.id, o)).now or a.last]

    def rank(a: ActivityOut) -> tuple[int, float]:
        if a.now is not None:
            return (0 if a.now.playing else 1, 0.0)
        assert a.last is not None
        return (2, -a.last.played_at.timestamp())

    rows.sort(key=rank)
    return rows
