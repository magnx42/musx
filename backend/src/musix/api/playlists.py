"""Playlists : création, ajout, réordonnancement, suppression, photo, collaboration (D-036).

Droits : le créateur fait tout ; un invité ajoute, retire et réordonne des sons, et peut
quitter la playlist. Renommer, changer la photo, supprimer, inviter : créateur seulement."""

from __future__ import annotations

import logging
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, HTTPException, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from musix.api.auth import UserOut
from musix.api.schemas import TrackOut
from musix.db.base import utcnow
from musix.db.models import Playlist, PlaylistItem, PlaylistMember, Track, User, UserTrack
from musix.deps import CurrentUserDep, DbDep, SettingsDep
from musix.i18n import t
from musix.library import storage
from musix.library.images import image_urls, store_upload
from musix.library.playlists import append_tracks, move_item
from musix.social import are_friends, can_see

router = APIRouter(prefix="/api/playlists", tags=["playlists"])
log = logging.getLogger("musix.playlists")


class PlaylistIn(BaseModel):
    name: str = Field(min_length=1, max_length=200)


class PlaylistPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    offline: bool | None = None
    visibility: Literal["public", "friends", "private"] | None = None


class TracksIn(BaseModel):
    track_ids: list[int] = Field(min_length=1, max_length=1000)


class MoveIn(BaseModel):
    to_index: int = Field(ge=0)


class InviteIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)


class PlaylistSummary(BaseModel):
    id: int
    name: str
    offline: bool
    track_count: int
    duration_s: float
    # Jusqu'à 4 pochettes distinctes : le front compose la mosaïque.
    cover_urls: list[str]
    # Photo choisie (prioritaire sur la mosaïque) : 160 px et 480 px.
    image_small_url: str | None
    image_url: str | None
    updated_at: datetime
    # Dernière lecture (bibliothèque : playlists écoutées récemment en premier).
    last_played_at: datetime | None
    owner: UserOut
    is_owner: bool
    # Créateur ou invité : peut ajouter, retirer, réordonner (sinon simple visiteur).
    can_edit: bool
    # Qui la voit sur le profil du créateur (D-039).
    visibility: str
    # Au moins un invité : playlist collaborative.
    shared: bool


class PlaylistItemOut(BaseModel):
    item_id: int
    track: TrackOut
    added_by: str | None


class PlaylistDetail(PlaylistSummary):
    items: list[PlaylistItemOut]
    members: list[UserOut]


def _is_member(db: Session, playlist: Playlist, user: User) -> bool:
    return (
        db.scalar(
            select(PlaylistMember.id).where(
                PlaylistMember.playlist_id == playlist.id, PlaylistMember.user_id == user.id
            )
        )
        is not None
    )


def _access(db: Session, user: User, playlist_id: int, *, owner_only: bool = False) -> Playlist:
    """Créateur, ou invité si `owner_only` est faux. 404 sinon (ne révèle pas l'existence) ;
    403 pour un invité qui tente une action réservée au créateur."""
    playlist = db.get(Playlist, playlist_id)
    if playlist is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, t("Playlist introuvable", "Playlist not found")
        )
    if playlist.user_id == user.id:
        return playlist
    if not _is_member(db, playlist, user):
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, t("Playlist introuvable", "Playlist not found")
        )
    if owner_only:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            t("Réservé au créateur de la playlist", "Only the playlist creator can do this"),
        )
    return playlist


def _members(db: Session, playlist: Playlist) -> list[User]:
    return list(
        db.scalars(
            select(User)
            .join(PlaylistMember, PlaylistMember.user_id == User.id)
            .where(PlaylistMember.playlist_id == playlist.id)
            .order_by(PlaylistMember.added_at)
        )
    )


def _summary(db: Session, user: User, playlist: Playlist) -> PlaylistSummary:
    covers: list[str] = []
    for item in playlist.items:
        url = storage.media_url(storage.cover_variant(item.track.cover_path, 160))
        if url and url not in covers:
            covers.append(url)
        if len(covers) == 4:
            break
    small, large = image_urls(playlist.cover_path)
    owner = db.get(User, playlist.user_id)
    assert owner is not None
    shared = (
        db.scalar(select(PlaylistMember.id).where(PlaylistMember.playlist_id == playlist.id))
        is not None
    )
    return PlaylistSummary(
        id=playlist.id,
        name=playlist.name,
        offline=playlist.offline,
        track_count=len(playlist.items),
        duration_s=round(sum(i.track.duration_s for i in playlist.items), 1),
        cover_urls=covers,
        image_small_url=small,
        image_url=large,
        updated_at=playlist.updated_at,
        last_played_at=playlist.last_played_at,
        owner=UserOut.build(owner),
        is_owner=playlist.user_id == user.id,
        can_edit=playlist.user_id == user.id or _is_member(db, playlist, user),
        visibility=playlist.visibility,
        shared=shared,
    )


def _detail(db: Session, user: User, playlist: Playlist) -> PlaylistDetail:
    states = {
        s.track_id: s
        for s in db.scalars(
            select(UserTrack).where(
                and_(
                    UserTrack.user_id == user.id,
                    UserTrack.track_id.in_([i.track_id for i in playlist.items]),
                )
            )
        )
    }
    return PlaylistDetail(
        **_summary(db, user, playlist).model_dump(),
        items=[
            PlaylistItemOut(
                item_id=i.id,
                track=TrackOut.build(i.track, states.get(i.track_id)),
                added_by=i.adder.username if i.adder is not None else None,
            )
            for i in playlist.items
        ],
        members=[UserOut.build(m) for m in _members(db, playlist)],
    )


@router.get("")
def list_playlists(db: DbDep, user: CurrentUserDep) -> list[PlaylistSummary]:
    invited = select(PlaylistMember.playlist_id).where(PlaylistMember.user_id == user.id)
    playlists = db.scalars(
        select(Playlist)
        .where(or_(Playlist.user_id == user.id, Playlist.id.in_(invited)))
        .order_by(Playlist.updated_at.desc())
    )
    return [_summary(db, user, p) for p in playlists]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_playlist(body: PlaylistIn, db: DbDep, user: CurrentUserDep) -> PlaylistDetail:
    playlist = Playlist(user_id=user.id, name=body.name.strip())
    db.add(playlist)
    db.commit()
    return _detail(db, user, playlist)


@router.get("/{playlist_id}")
def get_playlist(playlist_id: int, db: DbDep, user: CurrentUserDep) -> PlaylistDetail:
    """Créateur et invités ; et, en lecture seule, ceux à qui sa visibilité l'ouvre."""
    playlist = db.get(Playlist, playlist_id)
    if playlist is not None and playlist.user_id != user.id and not _is_member(db, playlist, user):
        friends = are_friends(db, user.id, playlist.user_id)
        if can_see(playlist.visibility, user.id, playlist.user_id, friends):
            return _detail(db, user, playlist)
    return _detail(db, user, _access(db, user, playlist_id))


@router.patch("/{playlist_id}")
def update_playlist(
    playlist_id: int, body: PlaylistPatch, db: DbDep, user: CurrentUserDep
) -> PlaylistDetail:
    playlist = _access(db, user, playlist_id, owner_only=True)
    if body.name is not None:
        playlist.name = body.name.strip()
    if body.offline is not None:
        playlist.offline = body.offline
    if body.visibility is not None:
        playlist.visibility = body.visibility
    db.commit()
    return _detail(db, user, playlist)


@router.delete("/{playlist_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_playlist(
    playlist_id: int, db: DbDep, user: CurrentUserDep, settings: SettingsDep
) -> None:
    playlist = _access(db, user, playlist_id, owner_only=True)
    image = playlist.cover_path
    db.delete(playlist)
    db.commit()
    storage.delete_cover(settings.media_dir, image)


@router.post("/{playlist_id}/items")
def add_items(playlist_id: int, body: TracksIn, db: DbDep, user: CurrentUserDep) -> PlaylistDetail:
    playlist = _access(db, user, playlist_id)
    existing = set(db.scalars(select(Track.id).where(Track.id.in_(body.track_ids))))
    missing = [t for t in body.track_ids if t not in existing]
    if missing:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            t(f"Morceaux introuvables : {missing[:10]}", f"Tracks not found: {missing[:10]}"),
        )
    append_tracks(db, playlist, body.track_ids, added_by=user.id)
    db.commit()
    db.refresh(playlist)
    return _detail(db, user, playlist)


@router.patch("/{playlist_id}/items/{item_id}")
def move(
    playlist_id: int, item_id: int, body: MoveIn, db: DbDep, user: CurrentUserDep
) -> PlaylistDetail:
    playlist = _access(db, user, playlist_id)
    item = next((i for i in playlist.items if i.id == item_id), None)
    if item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("Élément introuvable", "Item not found"))
    move_item(db, playlist, item, body.to_index)
    db.commit()
    db.expire(playlist, ["items"])
    return _detail(db, user, playlist)


@router.delete("/{playlist_id}/items/{item_id}")
def remove_item(playlist_id: int, item_id: int, db: DbDep, user: CurrentUserDep) -> PlaylistDetail:
    playlist = _access(db, user, playlist_id)
    item = db.get(PlaylistItem, item_id)
    if item is None or item.playlist_id != playlist.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("Élément introuvable", "Item not found"))
    db.delete(item)
    db.commit()
    db.expire(playlist, ["items"])
    return _detail(db, user, playlist)


@router.post("/{playlist_id}/played", status_code=status.HTTP_204_NO_CONTENT)
def playlist_played(playlist_id: int, db: DbDep, user: CurrentUserDep) -> None:
    """La playlist vient d'être lancée : ses morceaux échappent à la purge d'un an (D-033)."""
    playlist = _access(db, user, playlist_id)
    playlist.last_played_at = utcnow()
    db.commit()


@router.put("/{playlist_id}/image")
async def set_image(
    playlist_id: int, file: UploadFile, db: DbDep, user: CurrentUserDep, settings: SettingsDep
) -> PlaylistDetail:
    playlist = _access(db, user, playlist_id, owner_only=True)
    rel = await store_upload(settings.media_dir, file, "playlist")
    old, playlist.cover_path = playlist.cover_path, rel
    db.commit()
    storage.delete_cover(settings.media_dir, old)
    return _detail(db, user, playlist)


@router.delete("/{playlist_id}/image")
def delete_image(
    playlist_id: int, db: DbDep, user: CurrentUserDep, settings: SettingsDep
) -> PlaylistDetail:
    playlist = _access(db, user, playlist_id, owner_only=True)
    old, playlist.cover_path = playlist.cover_path, None
    db.commit()
    storage.delete_cover(settings.media_dir, old)
    return _detail(db, user, playlist)


@router.post("/{playlist_id}/members")
def invite(playlist_id: int, body: InviteIn, db: DbDep, user: CurrentUserDep) -> PlaylistDetail:
    playlist = _access(db, user, playlist_id, owner_only=True)
    guest = db.scalar(
        select(User).where(User.username == body.username.strip().lower(), User.is_active)
    )
    if guest is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            t("Aucun compte avec ce pseudo", "No account with this username"),
        )
    if guest.id == playlist.user_id:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            t("C'est toi le créateur de la playlist", "You're the creator of this playlist"),
        )
    if _is_member(db, playlist, guest):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            t(f"{guest.username} est déjà invité", f"{guest.username} is already invited"),
        )
    if not are_friends(db, user.id, guest.id):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            t("Tu ne peux inviter que tes amis", "You can only invite your friends"),
        )
    db.add(PlaylistMember(playlist_id=playlist.id, user_id=guest.id))
    db.commit()
    log.info("invitation", extra={"playlist": playlist.id, "guest": guest.username})
    return _detail(db, user, playlist)


@router.delete("/{playlist_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(playlist_id: int, user_id: int, db: DbDep, user: CurrentUserDep) -> None:
    """Le créateur retire un invité ; un invité peut se retirer lui-même (quitter)."""
    playlist = _access(db, user, playlist_id, owner_only=user_id != user.id)
    member = db.scalar(
        select(PlaylistMember).where(
            PlaylistMember.playlist_id == playlist.id, PlaylistMember.user_id == user_id
        )
    )
    if member is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            t("Pas invité dans cette playlist", "Not invited to this playlist"),
        )
    db.delete(member)
    db.commit()
