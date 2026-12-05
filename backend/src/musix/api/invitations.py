"""Création d'un compte à partir d'une invitation (`musix invite`). Routes anonymes : seul le
détenteur d'un jeton valide (reçu par email) peut s'en servir, une seule fois."""

from __future__ import annotations

import logging

from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool

from musix.api.auth import UserOut, _client_ip, set_session_cookies
from musix.api.profile import normalize_username
from musix.auth.hashing import MIN_PASSWORD_LENGTH, hash_password
from musix.auth.invitations import claim, find_valid, mask_email
from musix.auth.sessions import create_session
from musix.db.models import User
from musix.deps import DbDep, RateLimiterDep, SettingsDep
from musix.i18n import t

router = APIRouter(prefix="/api/invitations", tags=["invitations"])
log = logging.getLogger("musix.invitations")

#: Essais par adresse (jetons de 256 bits : impossibles à deviner, la limite borne surtout le
#: coût d'argon2 à la création).
MAX_ATTEMPTS = 10
WINDOW_S = 900


def _invalid() -> str:
    # Évalué à l'appel : la langue est réglée après l'import des modules.
    return t(
        "Invitation invalide, expirée ou déjà utilisée",
        "Invalid, expired or already used invitation",
    )


class TokenIn(BaseModel):
    token: str = Field(min_length=16, max_length=128)


class InvitationOut(BaseModel):
    email: str
    expires_at: str


class AcceptIn(TokenIn):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=1024)


async def _limit(request: Request, limiter: RateLimiterDep) -> None:
    result = await limiter.hit(f"invite:ip:{_client_ip(request)}", MAX_ATTEMPTS, WINDOW_S)
    if not result.allowed:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            t("Trop de tentatives, réessaie plus tard", "Too many attempts, try again later"),
            headers={"Retry-After": str(result.retry_after)},
        )


@router.post("/check")
async def check(
    body: TokenIn, request: Request, db: DbDep, limiter: RateLimiterDep
) -> InvitationOut:
    """La page d'invitation vérifie le lien avant d'afficher le formulaire."""
    await _limit(request, limiter)
    invitation = find_valid(db, body.token)
    if invitation is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, _invalid())
    return InvitationOut(
        email=mask_email(invitation.email), expires_at=invitation.expires_at.isoformat()
    )


@router.post("/accept")
async def accept(
    body: AcceptIn,
    request: Request,
    response: Response,
    db: DbDep,
    settings: SettingsDep,
    limiter: RateLimiterDep,
) -> UserOut:
    """Crée le compte (pseudo et mot de passe choisis par l'invité) puis le connecte."""
    await _limit(request, limiter)
    invitation = find_valid(db, body.token)
    if invitation is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, _invalid())
    username = normalize_username(body.username)
    if len(body.password) < MIN_PASSWORD_LENGTH:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            t(
                f"Mot de passe : {MIN_PASSWORD_LENGTH} caractères minimum",
                f"Password: at least {MIN_PASSWORD_LENGTH} characters",
            ),
        )
    if db.scalar(select(User.id).where(User.username == username)) is not None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, t("Ce pseudo est déjà pris", "This username is already taken")
        )

    password_hash = await run_in_threadpool(hash_password, body.password)
    if not claim(db, invitation):
        db.rollback()
        raise HTTPException(status.HTTP_404_NOT_FOUND, _invalid())
    email_taken = db.scalar(select(User.id).where(User.email == invitation.email))
    user = User(
        username=username,
        email=None if email_taken is not None else invitation.email,
        password_hash=password_hash,
    )
    db.add(user)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()  # l'invitation redevient utilisable
        raise HTTPException(
            status.HTTP_409_CONFLICT, t("Ce pseudo est déjà pris", "This username is already taken")
        ) from None
    invitation.user_id = user.id
    db.commit()

    agent = request.headers.get("user-agent", "")
    token = await run_in_threadpool(create_session, db, user, settings, agent)
    set_session_cookies(response, settings, token)
    log.info(
        "compte créé par invitation",
        extra={"username": username, "invitation": invitation.id, "client": _client_ip(request)},
    )
    return UserOut.build(user, private=True)
