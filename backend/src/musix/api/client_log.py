"""Erreurs et événements remontés par l'app (téléphone, navigateur) dans le journal serveur
(D-035) : sans ça, une erreur sur l'iPhone reste invisible."""

from __future__ import annotations

import logging
import time
from collections import defaultdict, deque
from typing import Any, Literal

from fastapi import APIRouter, status
from pydantic import BaseModel, Field

from musix.deps import CurrentUserDep

router = APIRouter(prefix="/api", tags=["client-log"])
log = logging.getLogger("musix.client")

#: Au plus 60 messages par minute et par compte : une boucle d'erreurs ne noie pas le journal.
MAX_PER_MINUTE = 60
_recent: dict[int, deque[float]] = defaultdict(deque)


class ClientLogIn(BaseModel):
    level: Literal["error", "warning", "info"] = "error"
    message: str = Field(max_length=2000)
    #: Ce que l'app sait (morceau, plan de transition, position…) : petit dictionnaire.
    context: dict[str, Any] = Field(default_factory=dict)
    stack: str | None = Field(default=None, max_length=8000)
    page: str | None = Field(default=None, max_length=500)
    agent: str | None = Field(default=None, max_length=300)


@router.post("/client-log", status_code=status.HTTP_204_NO_CONTENT)
def client_log(body: ClientLogIn, user: CurrentUserDep) -> None:
    now = time.monotonic()
    recent = _recent[user.id]
    while recent and now - recent[0] > 60:
        recent.popleft()
    if len(recent) >= MAX_PER_MINUTE:
        return
    recent.append(now)
    context = dict(list(body.context.items())[:20])
    log.log(
        {"error": logging.ERROR, "warning": logging.WARNING, "info": logging.INFO}[body.level],
        "app : %s",
        body.message,
        extra={
            "user": user.username,
            "page": body.page,
            "agent": body.agent,
            "context": context,
            **({"stack": body.stack} if body.stack else {}),
        },
    )
