"""Profil (D-036) : pseudo modifiable (unique), photo de profil, liste des autres comptes
(pour inviter dans une playlist ou une écoute à deux). Aucune inscription : les comptes se
créent toujours en ligne de commande."""

from __future__ import annotations

import logging
import re
from typing import Literal

from fastapi import APIRouter, HTTPException, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from musix.api.auth import UserOut
from musix.api.listening import ListeningStoreDep, announce
from musix.db.models import User
from musix.deps import CurrentUserDep, DbDep, JobsDep, SettingsDep
from musix.i18n import t
from musix.library import storage
from musix.library.images import store_upload

router = APIRouter(prefix="/api", tags=["profile"])
log = logging.getLogger("musix.profile")

#: Pseudo : 3 à 32 caractères, minuscules, chiffres, tiret, tiret bas, point.
USERNAME = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,31}$")


class ProfilePatch(BaseModel):
    username: str | None = Field(default=None, min_length=1, max_length=64)
    profile_visibility: Literal["public", "friends", "private"] | None = None
    #: Tes amis voient ce que tu écoutes en ce moment (D-064).
    share_listening: bool | None = None


def normalize_username(raw: str) -> str:
    username = raw.strip().lower()
    if not USERNAME.match(username):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            t(
                "Pseudo : 3 à 32 caractères, lettres, chiffres, « - », « _ » ou « . »",
                "Username: 3 to 32 characters, letters, digits, '-', '_' or '.'",
            ),
        )
    return username


@router.patch("/auth/me")
async def update_profile(
    body: ProfilePatch, db: DbDep, user: CurrentUserDep, jobs: JobsDep, store: ListeningStoreDep
) -> UserOut:
    if body.profile_visibility is not None:
        user.profile_visibility = body.profile_visibility
        db.commit()
    if body.share_listening is not None and body.share_listening != user.share_listening:
        user.share_listening = body.share_listening
        db.commit()
        log.info("partage de l'écoute", extra={"user": user.username, "on": body.share_listening})
        # Coupé : l'écoute en cours disparaît tout de suite chez les amis.
        if not body.share_listening and store.clear(user.id):
            await announce(db, jobs.events, user.id)
    if body.username is None:
        return UserOut.build(user, private=True)
    username = normalize_username(body.username)
    if username != user.username:
        taken = db.scalar(select(User.id).where(User.username == username, User.id != user.id))
        if taken is not None:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                t("Ce pseudo est déjà pris", "This username is already taken"),
            )
        old = user.username
        user.username = username
        try:
            db.commit()
        except IntegrityError as exc:  # course entre deux changements simultanés
            db.rollback()
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                t("Ce pseudo est déjà pris", "This username is already taken"),
            ) from exc
        log.info("pseudo changé", extra={"old": old, "new": username})
    return UserOut.build(user, private=True)


@router.put("/auth/me/avatar")
async def set_avatar(
    file: UploadFile, db: DbDep, user: CurrentUserDep, settings: SettingsDep
) -> UserOut:
    rel = await store_upload(settings.media_dir, file, "avatar")
    old, user.avatar_path = user.avatar_path, rel
    db.commit()
    storage.delete_cover(settings.media_dir, old)
    return UserOut.build(user, private=True)


@router.delete("/auth/me/avatar")
def delete_avatar(db: DbDep, user: CurrentUserDep, settings: SettingsDep) -> UserOut:
    old, user.avatar_path = user.avatar_path, None
    db.commit()
    storage.delete_cover(settings.media_dir, old)
    return UserOut.build(user, private=True)


@router.get("/people")
def list_users(db: DbDep, user: CurrentUserDep) -> list[UserOut]:
    """Les autres comptes actifs (instance privée : quelques personnes de confiance)."""
    others = db.scalars(
        select(User).where(User.id != user.id, User.is_active.is_(True)).order_by(User.username)
    )
    return [UserOut.build(u) for u in others]
