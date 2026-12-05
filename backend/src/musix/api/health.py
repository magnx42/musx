"""Sonde de santé (utilisée par le healthcheck Docker)."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import text

from musix.deps import DbDep, SettingsDep

router = APIRouter(prefix="/api", tags=["health"])


class HealthOut(BaseModel):
    status: str


@router.get("/health")
def health(db: DbDep) -> HealthOut:
    db.execute(text("SELECT 1"))
    return HealthOut(status="ok")


class MetaOut(BaseModel):
    language: str


@router.get("/meta")
def meta(settings: SettingsDep) -> MetaOut:
    """Réglages publics de l'instance, lus par l'app avant la connexion (langue)."""
    return MetaOut(language=settings.language)
