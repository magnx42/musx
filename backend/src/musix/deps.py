"""Dépendances FastAPI partagées."""

from __future__ import annotations

from collections.abc import Iterator
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from musix.auth.ratelimit import RateLimiter
from musix.auth.sessions import resolve_session
from musix.config import Settings
from musix.db.base import Database
from musix.db.models import AuthSession, User
from musix.i18n import t
from musix.jobs.context import JobContext


def get_settings_dep(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


def get_db(request: Request) -> Iterator[Session]:
    database: Database = request.app.state.db
    yield from database.session()


def get_rate_limiter(request: Request) -> RateLimiter:
    limiter: RateLimiter = request.app.state.rate_limiter
    return limiter


def get_jobs(request: Request) -> JobContext:
    jobs: JobContext = request.app.state.jobs
    return jobs


SettingsDep = Annotated[Settings, Depends(get_settings_dep)]
JobsDep = Annotated[JobContext, Depends(get_jobs)]
DbDep = Annotated[Session, Depends(get_db)]
RateLimiterDep = Annotated[RateLimiter, Depends(get_rate_limiter)]


def get_current_session(request: Request, db: DbDep, settings: SettingsDep) -> AuthSession:
    token = request.cookies.get(settings.session_cookie_name)
    session = resolve_session(db, token, settings) if token else None
    if session is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=t("Non authentifié", "Not authenticated"),
        )
    return session


CurrentSessionDep = Annotated[AuthSession, Depends(get_current_session)]


def get_current_user(session: CurrentSessionDep, request: Request) -> User:
    # Pour le journal des requêtes (D-035) : qui a fait quoi.
    request.state.username = session.user.username
    return session.user


CurrentUserDep = Annotated[User, Depends(get_current_user)]
