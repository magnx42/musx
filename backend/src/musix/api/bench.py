"""Banc d'essai : liste des transitions rendues (bench/report.py) et notes d'écoute."""

from __future__ import annotations

import json
import threading
from typing import Any

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field

from musix.db.base import utcnow
from musix.deps import CurrentUserDep, SettingsDep
from musix.i18n import t

router = APIRouter(prefix="/api/bench", tags=["bench"])
_lock = threading.Lock()


class RatingIn(BaseModel):
    rating: int = Field(ge=1, le=5)
    note: str = Field(default="", max_length=2000)


def _read(path: Any) -> Any:
    return json.loads(path.read_text()) if path.is_file() else None


@router.get("/transitions")
def list_transitions(settings: SettingsDep, user: CurrentUserDep) -> list[dict[str, Any]]:
    folder = settings.data_dir / "bench"
    index = _read(folder / "index.json") or []
    ratings: dict[str, dict[str, Any]] = _read(folder / "ratings.json") or {}
    for item in index:
        item["rating"] = ratings.get(item["id"], {}).get(user.username)
    return list(index)


@router.put("/transitions/{transition_id}/rating")
def rate(
    transition_id: str, body: RatingIn, settings: SettingsDep, user: CurrentUserDep
) -> dict[str, Any]:
    folder = settings.data_dir / "bench"
    index = _read(folder / "index.json") or []
    if not any(item["id"] == transition_id for item in index):
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, t("Transition inconnue", "Unknown transition")
        )
    entry = {"rating": body.rating, "note": body.note.strip(), "at": utcnow().isoformat()}
    with _lock:
        path = folder / "ratings.json"
        ratings = _read(path) or {}
        ratings.setdefault(transition_id, {})[user.username] = entry
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(ratings, indent=1, ensure_ascii=False))
        tmp.replace(path)
    return entry
