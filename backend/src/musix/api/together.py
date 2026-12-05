"""Écouter ensemble (D-037) : créer une session, inviter, rejoindre, quitter, partager l'état
de lecture. Tout changement est diffusé aux participants par le flux temps réel (SSE)."""

from __future__ import annotations

import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session as DbSession

from musix.api.auth import UserOut
from musix.api.schemas import TrackOut
from musix.db.models import Track, User
from musix.deps import CurrentUserDep, DbDep, JobsDep, SettingsDep
from musix.i18n import t
from musix.push import notify
from musix.social import are_friends
from musix.together import Session, TogetherStore, now_ms

router = APIRouter(prefix="/api/together", tags=["together"])
log = logging.getLogger("musix.together")


def get_store(request: Request) -> TogetherStore:
    store: TogetherStore | None = getattr(request.app.state, "together", None)
    if store is None:
        store = request.app.state.together = TogetherStore()
    return store


StoreDep = Annotated[TogetherStore, Depends(get_store)]


class StateIn(BaseModel):
    track_ids: list[int] = Field(max_length=2000)
    index: int = Field(ge=0)
    playing: bool
    position: float = Field(ge=0)
    #: Battement régulier de l'hôte (recalage) : pas une action de l'utilisateur.
    heartbeat: bool = False


class InviteIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)


class SessionOut(BaseModel):
    id: str
    host: UserOut
    members: list[UserOut]
    invited: list[str]
    track_ids: list[int]
    #: Morceaux de la file : seulement quand elle a changé (sinon le client a déjà les siens).
    tracks: list[TrackOut] | None
    index: int
    playing: bool
    position: float
    anchor_ms: int
    version: int
    updated_by: int | None
    heartbeat: bool = False


class ClockOut(BaseModel):
    now_ms: int


def _out(
    db: DbSession, session: Session, *, with_tracks: bool, heartbeat: bool = False
) -> SessionOut:
    users = {
        u.id: u
        for u in db.scalars(select(User).where(User.id.in_([*session.members, *session.invited])))
    }
    tracks: list[TrackOut] | None = None
    if with_tracks:
        found = {t.id: t for t in db.scalars(select(Track).where(Track.id.in_(session.track_ids)))}
        tracks = [TrackOut.build(found[i], None) for i in session.track_ids if i in found]
    host = users.get(session.host_id) or db.get(User, session.host_id)
    assert host is not None
    return SessionOut(
        id=session.id,
        host=UserOut.build(host),
        members=[UserOut.build(users[m]) for m in session.members if m in users],
        invited=[users[i].username for i in session.invited if i in users],
        track_ids=session.track_ids,
        tracks=tracks,
        index=session.index,
        playing=session.playing,
        position=round(session.position, 3),
        anchor_ms=session.anchor_ms,
        version=session.version,
        updated_by=session.updated_by,
        heartbeat=heartbeat,
    )


async def _broadcast(jobs: JobsDep, session: Session, out: SessionOut) -> None:
    payload = out.model_dump(mode="json")
    for member in session.members:
        await jobs.events.publish(member, {"type": "together", "session": payload})


def _mine(store: TogetherStore, user: User) -> Session:
    session = store.of(user.id)
    if session is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, t("Aucune écoute en cours", "No session in progress")
        )
    return session


@router.get("/clock")
def clock() -> ClockOut:
    """Horloge commune : le client estime son décalage (aller-retour le plus court)."""
    return ClockOut(now_ms=now_ms())


class InviteOut(BaseModel):
    session_id: str
    #: Hôte de la session (qui invite).
    host: UserOut


@router.get("/invites")
def pending_invites(db: DbDep, user: CurrentUserDep, store: StoreDep) -> list[InviteOut]:
    """Invitations en attente : reçues pendant que l'app était fermée (le flux temps réel
    ne les rejoue pas)."""
    out: list[InviteOut] = []
    for session in store.sessions.values():
        if user.id in session.invited:
            host = db.get(User, session.host_id)
            if host is not None:
                out.append(InviteOut(session_id=session.id, host=UserOut.build(host)))
    return out


@router.get("")
def current(db: DbDep, user: CurrentUserDep, store: StoreDep) -> SessionOut | None:
    session = store.of(user.id)
    return _out(db, session, with_tracks=True) if session else None


@router.post("")
async def start(
    body: StateIn, db: DbDep, user: CurrentUserDep, store: StoreDep, jobs: JobsDep
) -> SessionOut:
    previous = store.leave(user.id)
    if previous is not None:
        await _broadcast(jobs, previous, _out(db, previous, with_tracks=False))
    session = store.create(user.id)
    store.update(session, user.id, body.track_ids, body.index, body.playing, body.position)
    log.info("écoute ensemble créée", extra={"session": session.id, "host": user.username})
    return _out(db, session, with_tracks=True)


@router.post("/invite")
async def invite(
    body: InviteIn,
    db: DbDep,
    user: CurrentUserDep,
    store: StoreDep,
    jobs: JobsDep,
    settings: SettingsDep,
) -> SessionOut:
    session = _mine(store, user)
    guest = db.scalar(
        select(User).where(User.username == body.username.strip().lower(), User.is_active)
    )
    if guest is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            t("Aucun compte avec ce pseudo", "No account with this username"),
        )
    if guest.id in session.members:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            t(
                f"{guest.username} écoute déjà avec toi",
                f"{guest.username} is already listening with you",
            ),
        )
    if not are_friends(db, user.id, guest.id):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            t("Tu ne peux inviter que tes amis", "You can only invite your friends"),
        )
    session.invited.add(guest.id)
    await jobs.events.publish(
        guest.id,
        {
            "type": "together-invite",
            "session_id": session.id,
            "from": UserOut.build(user).model_dump(),
        },
    )
    await notify(
        settings,
        jobs.db,
        guest.id,
        t("Écouter ensemble", "Listen together"),
        t(
            f"{user.username} t'invite à écouter ensemble",
            f"{user.username} invites you to listen together",
        ),
        "/",
    )
    out = _out(db, session, with_tracks=False)
    await _broadcast(jobs, session, out)
    log.info("invitation à écouter", extra={"session": session.id, "guest": guest.username})
    return out


@router.post("/{session_id}/join")
async def join(
    session_id: str, db: DbDep, user: CurrentUserDep, store: StoreDep, jobs: JobsDep
) -> SessionOut:
    session = store.sessions.get(session_id)
    if session is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, t("Cette écoute est terminée", "This session has ended")
        )
    if user.id not in session.invited and user.id not in session.members:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            t("Il faut une invitation pour rejoindre", "You need an invitation to join"),
        )
    previous = store.leave(user.id) if store.by_user.get(user.id) != session.id else None
    if previous is not None:
        await _broadcast(jobs, previous, _out(db, previous, with_tracks=False))
    store.join(session, user.id)
    out = _out(db, session, with_tracks=True)
    await _broadcast(jobs, session, out)
    log.info("écoute ensemble rejointe", extra={"session": session.id, "user": user.username})
    return out


@router.post("/leave", status_code=status.HTTP_204_NO_CONTENT)
async def leave(db: DbDep, user: CurrentUserDep, store: StoreDep, jobs: JobsDep) -> None:
    session = store.leave(user.id)
    if session is not None:
        await _broadcast(jobs, session, _out(db, session, with_tracks=False))


@router.put("/state")
async def share_state(
    body: StateIn, db: DbDep, user: CurrentUserDep, store: StoreDep, jobs: JobsDep
) -> SessionOut:
    session = _mine(store, user)
    if body.heartbeat and user.id != session.host_id:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            t("Seul l'hôte donne le tempo", "Only the host sets the tempo"),
        )
    changed = store.update(
        session, user.id, body.track_ids, body.index, body.playing, body.position
    )
    out = _out(db, session, with_tracks=changed, heartbeat=body.heartbeat)
    await _broadcast(jobs, session, out)
    return out
