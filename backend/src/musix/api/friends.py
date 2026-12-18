"""Amis (D-039) : demandes, acceptation, retrait ; profils selon la confidentialité."""

from __future__ import annotations

import logging
from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import desc, func, or_, select
from sqlalchemy.orm import Session

from musix.api.auth import UserOut
from musix.api.listening import ActivityOut, ListeningStoreDep, activity
from musix.db.base import utcnow
from musix.db.models import Friendship, Playlist, PlaylistMember, Track, User, UserTrack
from musix.deps import CurrentUserDep, DbDep, JobsDep, SettingsDep
from musix.i18n import t
from musix.library import storage
from musix.push import notify
from musix.social import are_friends, between, can_see

router = APIRouter(prefix="/api", tags=["friends"])
log = logging.getLogger("musix.friends")

#: Artistes préférés : écoutes des 6 derniers mois.
TOP_WINDOW = timedelta(days=180)


class FriendRequestIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)


class RequestOut(BaseModel):
    id: int
    user: UserOut


class FriendsOut(BaseModel):
    friends: list[UserOut]
    incoming: list[RequestOut]
    outgoing: list[RequestOut]


Relation = Literal["self", "friend", "incoming", "outgoing", "none"]


class ArtistStat(BaseModel):
    name: str
    plays: int
    cover_url: str | None


class ProfilePlaylist(BaseModel):
    id: int
    name: str
    visibility: str
    track_count: int
    cover_urls: list[str]
    image_url: str | None


class ProfileOut(BaseModel):
    user: UserOut
    relation: Relation
    #: Demande en attente (pour accepter / annuler depuis le profil).
    request_id: int | None
    profile_visible: bool
    top_artists: list[ArtistStat]
    playlists: list[ProfilePlaylist]
    friend_count: int
    #: Ce qu'il écoute en ce moment ou en dernier (amis seulement, s'il le partage, D-064).
    listening: ActivityOut | None = None


def _user(db: Session, user_id: int) -> User:
    user = db.get(User, user_id)
    assert user is not None
    return user


@router.get("/friends")
def list_friends(db: DbDep, user: CurrentUserDep) -> FriendsOut:
    rows = db.scalars(
        select(Friendship).where(
            or_(Friendship.requester_id == user.id, Friendship.addressee_id == user.id)
        )
    )
    out = FriendsOut(friends=[], incoming=[], outgoing=[])
    for f in rows:
        other = _user(db, f.addressee_id if f.requester_id == user.id else f.requester_id)
        if f.status == "accepted":
            out.friends.append(UserOut.build(other))
        elif f.addressee_id == user.id:
            out.incoming.append(RequestOut(id=f.id, user=UserOut.build(other)))
        else:
            out.outgoing.append(RequestOut(id=f.id, user=UserOut.build(other)))
    out.friends.sort(key=lambda u: u.username)
    return out


@router.post("/friends/requests")
async def send_request(
    body: FriendRequestIn,
    db: DbDep,
    user: CurrentUserDep,
    jobs: JobsDep,
    settings: SettingsDep,
) -> FriendsOut:
    other = db.scalar(
        select(User).where(User.username == body.username.strip().lower(), User.is_active)
    )
    if other is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            t("Aucun compte avec ce pseudo", "No account with this username"),
        )
    if other.id == user.id:
        raise HTTPException(status.HTTP_409_CONFLICT, t("C'est toi", "That's you"))
    relation = between(db, user.id, other.id)
    if relation is not None and relation.status == "accepted":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            t(f"{other.username} est déjà ton ami", f"{other.username} is already your friend"),
        )
    if relation is not None and relation.requester_id == user.id:
        raise HTTPException(
            status.HTTP_409_CONFLICT, t("Demande déjà envoyée", "Request already sent")
        )
    if relation is not None:
        # Il t'avait déjà demandé : on accepte directement.
        await _accept(db, relation, user, jobs, settings)
        return list_friends(db, user)
    db.add(Friendship(requester_id=user.id, addressee_id=other.id))
    db.commit()
    log.info("demande d'ami", extra={"from": user.username, "to": other.username})
    await jobs.events.publish(
        other.id, {"type": "friend-request", "from": UserOut.build(user).model_dump()}
    )
    await notify(
        settings,
        jobs.db,
        other.id,
        t("Demande d'ami", "Friend request"),
        t(
            f"{user.username} veut t'ajouter en ami",
            f"{user.username} wants to add you as a friend",
        ),
        "/friends",
    )
    return list_friends(db, user)


async def _accept(
    db: Session, relation: Friendship, user: User, jobs: JobsDep, settings: SettingsDep
) -> None:
    relation.status = "accepted"
    relation.accepted_at = utcnow()
    db.commit()
    log.info("amitié acceptée", extra={"user": user.username})
    await jobs.events.publish(
        relation.requester_id, {"type": "friend-accepted", "by": UserOut.build(user).model_dump()}
    )
    await notify(
        settings,
        jobs.db,
        relation.requester_id,
        t("Nouvel ami", "New friend"),
        t(f"{user.username} a accepté ta demande", f"{user.username} accepted your request"),
        f"/u/{user.username}",
    )


@router.post("/friends/requests/{request_id}/accept")
async def accept_request(
    request_id: int, db: DbDep, user: CurrentUserDep, jobs: JobsDep, settings: SettingsDep
) -> FriendsOut:
    relation = db.get(Friendship, request_id)
    if relation is None or relation.addressee_id != user.id or relation.status != "pending":
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, t("Demande introuvable", "Request not found")
        )
    await _accept(db, relation, user, jobs, settings)
    return list_friends(db, user)


@router.delete("/friends/{user_id}")
def remove_friend(user_id: int, db: DbDep, user: CurrentUserDep) -> FriendsOut:
    """Retire un ami, refuse une demande reçue ou annule une demande envoyée."""
    relation = between(db, user.id, user_id)
    if relation is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            t("Aucune relation avec ce compte", "No relationship with this account"),
        )
    db.delete(relation)
    # Plus amis : il quitte les playlists que tu partageais avec lui, et toi les siennes.
    for owner, guest in ((user.id, user_id), (user_id, user.id)):
        for member in db.scalars(
            select(PlaylistMember)
            .join(Playlist, Playlist.id == PlaylistMember.playlist_id)
            .where(Playlist.user_id == owner, PlaylistMember.user_id == guest)
        ):
            db.delete(member)
    db.commit()
    return list_friends(db, user)


def top_artists(db: Session, user_id: int, limit: int = 8) -> list[ArtistStat]:
    since = utcnow() - TOP_WINDOW
    rows = db.execute(
        select(
            func.min(Track.artist),
            func.sum(UserTrack.play_count).label("plays"),
            func.max(Track.cover_path),
        )
        .join(UserTrack, UserTrack.track_id == Track.id)
        .where(UserTrack.user_id == user_id, UserTrack.last_played_at >= since)
        .group_by(func.coalesce(Track.match_artist, Track.artist))
        .order_by(desc("plays"))
        .limit(limit)
    ).all()
    return [
        ArtistStat(
            name=name.split(",")[0].strip(),
            plays=int(plays or 0),
            cover_url=storage.media_url(storage.cover_variant(cover, 160)),
        )
        for name, plays, cover in rows
        if name
    ]


@router.get("/users/{username}/profile")
def profile(username: str, db: DbDep, user: CurrentUserDep, store: ListeningStoreDep) -> ProfileOut:
    other = db.scalar(select(User).where(User.username == username.lower(), User.is_active))
    if other is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("Profil introuvable", "Profile not found"))
    relation_row = between(db, user.id, other.id)
    relation: Relation
    if other.id == user.id:
        relation = "self"
    elif relation_row is None:
        relation = "none"
    elif relation_row.status == "accepted":
        relation = "friend"
    elif relation_row.addressee_id == user.id:
        relation = "incoming"
    else:
        relation = "outgoing"
    friends = relation == "friend"
    visible = can_see(other.profile_visibility, user.id, other.id, friends)
    playlists = [
        ProfilePlaylist(
            id=p.id,
            name=p.name,
            visibility=p.visibility,
            track_count=len(p.items),
            cover_urls=list(
                dict.fromkeys(
                    url
                    for i in p.items[:12]
                    if (url := storage.media_url(storage.cover_variant(i.track.cover_path, 160)))
                )
            )[:4],
            image_url=storage.media_url(storage.cover_variant(p.cover_path, 480)),
        )
        for p in db.scalars(
            select(Playlist).where(Playlist.user_id == other.id).order_by(desc(Playlist.updated_at))
        )
        if can_see(p.visibility, user.id, other.id, friends)
    ]
    friend_count = db.scalar(
        select(func.count(Friendship.id)).where(
            Friendship.status == "accepted",
            or_(Friendship.requester_id == other.id, Friendship.addressee_id == other.id),
        )
    )
    return ProfileOut(
        user=UserOut.build(other),
        relation=relation,
        request_id=relation_row.id if relation_row and relation_row.status == "pending" else None,
        profile_visible=visible,
        top_artists=top_artists(db, other.id) if visible else [],
        playlists=playlists,
        friend_count=int(friend_count or 0),
        listening=activity(db, store, user.id, other) if relation in ("friend", "self") else None,
    )


__all__ = ["are_friends", "router"]
