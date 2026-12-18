"""Routes d'authentification. Aucune route d'inscription : les comptes se créent en CLI."""

from __future__ import annotations

import logging

from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from musix.auth.hashing import MIN_PASSWORD_LENGTH, hash_password, needs_rehash, verify_password
from musix.auth.sessions import create_session, revoke_session, revoke_user_sessions
from musix.config import Settings
from musix.db.models import User
from musix.deps import CurrentUserDep, DbDep, RateLimiterDep, SettingsDep
from musix.i18n import t
from musix.library.images import image_urls
from musix.security import new_csrf_token

log = logging.getLogger("musix.auth")

router = APIRouter(prefix="/api/auth", tags=["auth"])


class LoginIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=1024)


class PasswordChangeIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=1024)
    new_password: str = Field(min_length=1, max_length=1024)


class UserOut(BaseModel):
    id: int
    username: str
    avatar_url: str | None = None
    avatar_small_url: str | None = None
    profile_visibility: str | None = None
    share_listening: bool | None = None
    #: Réservé au compte lui-même (réglages).
    email: str | None = None

    @classmethod
    def build(cls, user: User, *, private: bool = False) -> UserOut:
        """`private` : champs réservés au compte lui-même (réglages)."""
        small, large = image_urls(user.avatar_path)
        return cls(
            id=user.id,
            username=user.username,
            avatar_url=large,
            avatar_small_url=small,
            profile_visibility=user.profile_visibility if private else None,
            share_listening=user.share_listening if private else None,
            email=user.email if private else None,
        )


class CsrfOut(BaseModel):
    csrf_token: str


def _set_csrf_cookie(response: Response, settings: Settings, token: str) -> None:
    # Lisible par le JS (double-submit) : pas httpOnly, mais SameSite=Strict + Secure.
    response.set_cookie(
        settings.csrf_cookie_name,
        token,
        max_age=settings.session_days * 86400,
        path="/",
        secure=settings.cookie_secure,
        httponly=False,
        samesite="strict",
    )


def set_session_cookies(response: Response, settings: Settings, token: str) -> None:
    """Cookie de session (httpOnly) + rotation du jeton CSRF : connexion, jumelage d'une télé."""
    response.set_cookie(
        settings.session_cookie_name,
        token,
        max_age=settings.session_days * 86400,
        path="/",
        secure=settings.cookie_secure,
        httponly=True,
        samesite="strict",
    )
    _set_csrf_cookie(response, settings, new_csrf_token())


def _client_ip(request: Request) -> str:
    # Uvicorn est lancé avec --proxy-headers derrière Caddy : request.client est l'IP réelle.
    return request.client.host if request.client else "unknown"


def _authenticate(
    db: Session, settings: Settings, username: str, password: str, user_agent: str
) -> tuple[User, str] | None:
    user = db.scalar(select(User).where(User.username == username))
    password_hash = user.password_hash if user is not None and user.is_active else None
    # Toujours vérifier (hash factice si le compte n'existe pas) : même temps de réponse, aucun
    # moyen de savoir quels pseudos existent.
    valid = verify_password(password_hash, password)
    if user is None or not valid:
        return None
    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(password)
        db.commit()
    return user, create_session(db, user, settings, user_agent)


@router.get("/csrf")
def get_csrf(request: Request, response: Response, settings: SettingsDep) -> CsrfOut:
    token = request.cookies.get(settings.csrf_cookie_name) or new_csrf_token()
    _set_csrf_cookie(response, settings, token)
    return CsrfOut(csrf_token=token)


@router.post("/login")
async def login(
    body: LoginIn,
    request: Request,
    response: Response,
    db: DbDep,
    settings: SettingsDep,
    limiter: RateLimiterDep,
) -> UserOut:
    username = body.username.strip().lower()
    ip = _client_ip(request)
    # Par adresse : seuls les échecs comptent (un foyer derrière une même box se connecte
    # souvent), et une connexion réussie ne remet pas ce compteur à zéro (sinon se connecter à
    # son propre compte entre deux salves permettrait de pulvériser sans limite).
    ip_key = f"login:ip:{ip}"
    checks = [await limiter.peek(ip_key, settings.login_max_attempts_per_ip)]
    # Par (compte, adresse) et par compte : chaque essai compte, remis à zéro par une réussite.
    limits = (
        (f"login:user-ip:{username}:{ip}", settings.login_max_attempts),
        (f"login:user:{username}", settings.login_max_attempts_per_user),
    )
    if checks[0].allowed:
        for key, limit in limits:
            checks.append(await limiter.hit(key, limit, settings.login_window_seconds))
            if not checks[-1].allowed:
                break
    blocked = next((check for check in checks if not check.allowed), None)
    if blocked is not None:
        log.warning(
            "connexion bloquée (trop de tentatives)",
            extra={"username": username, "client": _client_ip(request)},
        )
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=t(
                "Trop de tentatives, réessaie plus tard", "Too many attempts, try again later"
            ),
            headers={"Retry-After": str(blocked.retry_after)},
        )

    # argon2 et SQLite sont bloquants : on sort de la boucle d'événements.
    authenticated = await run_in_threadpool(
        _authenticate, db, settings, username, body.password, request.headers.get("user-agent", "")
    )
    if authenticated is None:
        await limiter.hit(ip_key, settings.login_max_attempts_per_ip, settings.login_window_seconds)
        log.warning(
            "connexion refusée", extra={"username": username, "client": _client_ip(request)}
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=t("Identifiants invalides", "Invalid username or password"),
        )
    user, token = authenticated
    for key, _ in limits:
        await limiter.reset(key)
    log.info("connexion", extra={"username": user.username, "client": _client_ip(request)})

    set_session_cookies(response, settings, token)
    return UserOut.build(user, private=True)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
def logout(request: Request, response: Response, db: DbDep, settings: SettingsDep) -> None:
    token = request.cookies.get(settings.session_cookie_name)
    if token:
        revoke_session(db, token)
    log.info("déconnexion", extra={"client": _client_ip(request)})
    response.delete_cookie(
        settings.session_cookie_name, path="/", secure=settings.cookie_secure, samesite="strict"
    )


@router.get("/me")
def me(user: CurrentUserDep) -> UserOut:
    return UserOut.build(user, private=True)


@router.get("/check", status_code=status.HTTP_204_NO_CONTENT)
def check(_user: CurrentUserDep) -> None:
    """Utilisé par Caddy (forward_auth) avant de servir un fichier de /media."""


def _change_password(
    db: Session, settings: Settings, user: User, body: PasswordChangeIn, user_agent: str
) -> str | None:
    if not verify_password(user.password_hash, body.current_password):
        return None
    user.password_hash = hash_password(body.new_password)
    db.commit()
    # Toutes les sessions tombent (un appareil oublié, une télé jumelée, un voleur de mot de
    # passe) ; cet appareil-ci reste connecté avec une session neuve.
    revoke_user_sessions(db, user.id)
    return create_session(db, user, settings, user_agent)


@router.post("/me/password", status_code=status.HTTP_204_NO_CONTENT)
async def change_password(
    body: PasswordChangeIn,
    request: Request,
    response: Response,
    db: DbDep,
    settings: SettingsDep,
    user: CurrentUserDep,
    limiter: RateLimiterDep,
) -> None:
    """Change le mot de passe (l'actuel est exigé) et déconnecte tous les autres appareils."""
    result = await limiter.hit(
        f"password:user:{user.id}", settings.login_max_attempts, settings.login_window_seconds
    )
    if not result.allowed:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            t("Trop de tentatives, réessaie plus tard", "Too many attempts, try again later"),
            headers={"Retry-After": str(result.retry_after)},
        )
    if len(body.new_password) < MIN_PASSWORD_LENGTH:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            t(
                f"Nouveau mot de passe : {MIN_PASSWORD_LENGTH} caractères minimum",
                f"New password: at least {MIN_PASSWORD_LENGTH} characters",
            ),
        )
    agent = request.headers.get("user-agent", "")
    token = await run_in_threadpool(_change_password, db, settings, user, body, agent)
    if token is None:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            t("Mot de passe actuel incorrect", "Current password is incorrect"),
        )
    set_session_cookies(response, settings, token)
    log.info(
        "mot de passe changé", extra={"username": user.username, "client": _client_ip(request)}
    )
