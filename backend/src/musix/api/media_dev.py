"""Service des médias en dev/test uniquement (en prod : Caddy + forward_auth, voir Caddyfile).

Même contrat qu'en prod : session obligatoire, Range supporté, cache `private, immutable`.
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, status
from fastapi.responses import FileResponse

from musix.deps import CurrentUserDep, SettingsDep
from musix.library.storage import resolve

router = APIRouter(tags=["media"])


@router.get("/media/{path:path}")
def media(path: str, _user: CurrentUserDep, settings: SettingsDep) -> FileResponse:
    try:
        file = resolve(settings.media_dir, path)
    except ValueError as exc:
        raise HTTPException(status.HTTP_404_NOT_FOUND) from exc
    if not file.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND)
    return FileResponse(file, headers={"Cache-Control": "private, max-age=31536000, immutable"})
