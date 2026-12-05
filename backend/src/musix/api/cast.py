"""musX sur la télé (D-041), façon « Connect » : la télé ouvre /tv, affiche un code ; le
téléphone le saisit et la télé est connectée au compte. Elle joue alors le son (automix
compris, c'est le même moteur) avec le design du lecteur plein écran ; le téléphone devient
la télécommande. Les commandes et l'état passent par le flux temps réel du compte (SSE),
chaque message visant un appareil (`device_id`).

En mémoire du processus API (un seul processus uvicorn), comme l'écoute ensemble.
"""

from __future__ import annotations

import logging
import secrets
import time
from dataclasses import dataclass, field
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from musix.api.auth import _client_ip, set_session_cookies
from musix.auth.sessions import create_session
from musix.db.models import User
from musix.deps import CurrentUserDep, DbDep, JobsDep, RateLimiterDep, SettingsDep
from musix.i18n import t

router = APIRouter(prefix="/api/cast", tags=["cast"])
log = logging.getLogger("musix.cast")

PAIR_TTL_S = 600
#: Jumelages en attente, tous appareils confondus : un foyer n'en a que quelques-uns. Borne la
#: mémoire et rend négligeable la chance qu'une faute de frappe tombe sur le code d'un inconnu.
MAX_PENDING_PAIRINGS = 100
#: Un appareil est « en ligne » s'il s'est signalé il y a moins de 45 s.
ONLINE_S = 45


@dataclass
class Pairing:
    code: str
    created: float = field(default_factory=time.monotonic)
    user_id: int | None = None


@dataclass
class Device:
    id: str
    user_id: int
    name: str
    last_seen: float = field(default_factory=time.monotonic)


@dataclass
class CastStore:
    pairings: dict[str, Pairing] = field(default_factory=dict)  # pair_id → jumelage
    devices: dict[str, Device] = field(default_factory=dict)

    def sweep(self) -> None:
        now = time.monotonic()
        for pid in [p for p, v in self.pairings.items() if now - v.created > PAIR_TTL_S]:
            del self.pairings[pid]
        for did in [d for d, v in self.devices.items() if now - v.last_seen > 3600]:
            del self.devices[did]


def get_store(request: Request) -> CastStore:
    store: CastStore | None = getattr(request.app.state, "cast", None)
    if store is None:
        store = request.app.state.cast = CastStore()
    return store


StoreDep = Annotated[CastStore, Depends(get_store)]


class PairOut(BaseModel):
    pair_id: str
    code: str
    expires_in: int


class PairStatus(BaseModel):
    status: Literal["waiting", "paired", "expired"]


class ClaimIn(BaseModel):
    code: str = Field(min_length=6, max_length=6, pattern=r"^\d{6}$")


class DeviceIn(BaseModel):
    device_id: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    name: str = Field(default_factory=lambda: t("Télé", "TV"), min_length=1, max_length=40)


class DeviceOut(BaseModel):
    device_id: str
    name: str
    online: bool


class CommandIn(BaseModel):
    device_id: str = Field(max_length=64)
    command: Literal[
        "load",
        "play",
        "pause",
        "toggle",
        "next",
        "previous",
        "seek",
        "play-at",
        "set-queue",
        "volume",
        "lyrics",
        "view",
        "stop",
    ]
    args: dict[str, Any] = Field(default_factory=dict)


class StateIn(BaseModel):
    device_id: str = Field(max_length=64)
    state: dict[str, Any]


@router.post("/pair")
async def start_pairing(request: Request, store: StoreDep, limiter: RateLimiterDep) -> PairOut:
    """Sans compte (c'est la télé qui demande) : limité par adresse."""
    result = await limiter.hit(f"cast:pair:{_client_ip(request)}", 20, 600)
    if not result.allowed:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            t("Trop de codes demandés", "Too many codes requested"),
        )
    store.sweep()
    if len(store.pairings) >= MAX_PENDING_PAIRINGS:
        log.warning("trop de jumelages en attente", extra={"client": _client_ip(request)})
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            t("Réessaie dans quelques minutes", "Try again in a few minutes"),
        )
    used = {p.code for p in store.pairings.values()}
    code = next(c for c in (f"{secrets.randbelow(10**6):06d}" for _ in range(50)) if c not in used)
    pair_id = secrets.token_urlsafe(24)
    store.pairings[pair_id] = Pairing(code=code)
    return PairOut(pair_id=pair_id, code=code, expires_in=PAIR_TTL_S)


@router.get("/pair/{pair_id}")
async def pairing_status(
    pair_id: str,
    request: Request,
    response: Response,
    db: DbDep,
    store: StoreDep,
    settings: SettingsDep,
) -> PairStatus:
    """La télé interroge ; une fois le code saisi sur le téléphone, la réponse pose le cookie
    de session du compte (une seule fois : le jumelage est consommé)."""
    pairing = store.pairings.get(pair_id)
    if pairing is None or time.monotonic() - pairing.created > PAIR_TTL_S:
        store.pairings.pop(pair_id, None)
        return PairStatus(status="expired")
    if pairing.user_id is None:
        return PairStatus(status="waiting")
    user = db.get(User, pairing.user_id)
    del store.pairings[pair_id]
    if user is None or not user.is_active:
        return PairStatus(status="expired")
    agent = f"musX TV · {request.headers.get('user-agent', '')}"
    token = await run_in_threadpool(create_session, db, user, settings, agent)
    set_session_cookies(response, settings, token)
    log.info("télé jumelée", extra={"user": user.username, "client": _client_ip(request)})
    return PairStatus(status="paired")


@router.post("/claim", status_code=status.HTTP_204_NO_CONTENT)
async def claim(
    body: ClaimIn, user: CurrentUserDep, store: StoreDep, limiter: RateLimiterDep
) -> None:
    """Le téléphone saisit le code affiché par la télé."""
    result = await limiter.hit(f"cast:claim:{user.id}", 8, 300)
    if not result.allowed:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            t("Trop d'essais, attends un peu", "Too many attempts, wait a moment"),
        )
    store.sweep()
    pairing = next(
        (p for p in store.pairings.values() if p.code == body.code and p.user_id is None), None
    )
    if pairing is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, t("Code inconnu ou expiré", "Unknown or expired code")
        )
    pairing.user_id = user.id


@router.post("/devices", status_code=status.HTTP_204_NO_CONTENT)
def register_device(body: DeviceIn, user: CurrentUserDep, store: StoreDep) -> None:
    """La télé se signale (au démarrage puis toutes les 20 s)."""
    device = store.devices.get(body.device_id)
    if device is None or device.user_id != user.id:
        # Une télé rejumelée sur un autre compte garde son identifiant (stocké sur la télé) : elle
        # change de propriétaire. L'identifiant n'est connu que de la télé et de son compte.
        store.devices[body.device_id] = Device(id=body.device_id, user_id=user.id, name=body.name)
    else:
        device.name, device.last_seen = body.name, time.monotonic()


@router.get("/devices")
def list_devices(user: CurrentUserDep, store: StoreDep) -> list[DeviceOut]:
    now = time.monotonic()
    return [
        DeviceOut(device_id=d.id, name=d.name, online=now - d.last_seen < ONLINE_S)
        for d in store.devices.values()
        if d.user_id == user.id
    ]


def _device(store: CastStore, user: User, device_id: str) -> Device:
    device = store.devices.get(device_id)
    if device is None or device.user_id != user.id:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, t("Appareil introuvable", "Device not found")
        )
    return device


@router.post("/command", status_code=status.HTTP_204_NO_CONTENT)
async def command(body: CommandIn, user: CurrentUserDep, store: StoreDep, jobs: JobsDep) -> None:
    """Téléphone → télé."""
    _device(store, user, body.device_id)
    await jobs.events.publish(
        user.id,
        {
            "type": "cast-command",
            "device_id": body.device_id,
            "command": body.command,
            "args": body.args,
        },
    )


@router.put("/state", status_code=status.HTTP_204_NO_CONTENT)
async def report_state(body: StateIn, user: CurrentUserDep, store: StoreDep, jobs: JobsDep) -> None:
    """Télé → téléphone(s) : ce qu'elle joue, où elle en est."""
    device = _device(store, user, body.device_id)
    device.last_seen = time.monotonic()
    await jobs.events.publish(
        user.id,
        {**body.state, "type": "cast-state", "device_id": body.device_id, "name": device.name},
    )
