"""Création, lecture et révocation des sessions."""

from __future__ import annotations

import hashlib
import secrets
from datetime import timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from musix.config import Settings
from musix.db.base import utcnow
from musix.db.models import AuthSession, User


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(db: Session, user: User, settings: Settings, user_agent: str) -> str:
    """Crée une session et renvoie le jeton en clair (à poser en cookie, jamais stocké)."""
    token = secrets.token_urlsafe(32)
    now = utcnow()
    db.add(
        AuthSession(
            token_hash=_hash_token(token),
            user_id=user.id,
            created_at=now,
            last_seen_at=now,
            expires_at=now + timedelta(days=settings.session_days),
            user_agent=user_agent[:255],
        )
    )
    db.commit()
    return token


def resolve_session(db: Session, token: str, settings: Settings) -> AuthSession | None:
    """Renvoie la session valide associée au jeton, et prolonge son expiration (glissante)."""
    session = db.scalar(select(AuthSession).where(AuthSession.token_hash == _hash_token(token)))
    if session is None:
        return None
    now = utcnow()
    if session.expires_at <= now or not session.user.is_active:
        db.delete(session)
        db.commit()
        return None
    if (now - session.last_seen_at).total_seconds() >= settings.session_touch_seconds:
        session.last_seen_at = now
        session.expires_at = now + timedelta(days=settings.session_days)
        db.commit()
    return session


def revoke_session(db: Session, token: str) -> None:
    db.execute(delete(AuthSession).where(AuthSession.token_hash == _hash_token(token)))
    db.commit()


def revoke_user_sessions(db: Session, user_id: int) -> None:
    db.execute(delete(AuthSession).where(AuthSession.user_id == user_id))
    db.commit()


def purge_expired(db: Session) -> int:
    result = db.execute(delete(AuthSession).where(AuthSession.expires_at <= utcnow()))
    db.commit()
    return int(getattr(result, "rowcount", 0) or 0)
