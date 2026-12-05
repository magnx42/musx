"""Notifications (Web Push, D-040) : demande d'ami, invitation à écouter ensemble, invitation
dans une playlist. Sur iPhone, il faut l'app installée sur l'écran d'accueil (iOS 16.4+) et
une adresse HTTPS : en dev par le Wi-Fi (http), seules les notifications dans l'app passent.

Clés VAPID générées au premier besoin dans `<data>/secrets/vapid.pem` (600), jamais versionnées.
"""

from __future__ import annotations

import base64
import json
import logging
from pathlib import Path
from typing import Any

from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from py_vapid import Vapid02
from pywebpush import WebPushException, webpush
from sqlalchemy import delete, select
from starlette.concurrency import run_in_threadpool

from musix.config import Settings
from musix.db.base import Database
from musix.db.models import PushSubscription

log = logging.getLogger("musix.push")

_vapid: Vapid02 | None = None


def _key_path(settings: Settings) -> Path:
    return settings.data_dir / "secrets" / "vapid.pem"


def vapid(settings: Settings) -> Vapid02:
    global _vapid
    if _vapid is None:
        path = _key_path(settings)
        if path.is_file():
            _vapid = Vapid02.from_file(str(path))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            key = Vapid02()
            key.generate_keys()
            key.save_key(str(path))
            path.chmod(0o600)
            _vapid = key
    return _vapid


def public_key(settings: Settings) -> str:
    """Clé publique au format attendu par `pushManager.subscribe` (base64url, point brut)."""
    raw = vapid(settings).public_key.public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def _send_all(settings: Settings, database: Database, user_id: int, payload: dict[str, Any]) -> int:
    with database.session_factory() as db:
        subscriptions = list(
            db.scalars(select(PushSubscription).where(PushSubscription.user_id == user_id))
        )
        gone: list[int] = []
        sent = 0
        for sub in subscriptions:
            try:
                webpush(
                    {"endpoint": sub.endpoint, "keys": {"p256dh": sub.p256dh, "auth": sub.auth}},
                    data=json.dumps(payload, ensure_ascii=False),
                    vapid_private_key=vapid(settings),
                    vapid_claims={"sub": settings.public_origin or "https://musx.invalid"},
                    ttl=3600,
                    timeout=10,
                )
                sent += 1
            except WebPushException as exc:
                status = exc.response.status_code if exc.response is not None else None
                if status in (404, 410):  # abonnement expiré (app désinstallée, permission retirée)
                    gone.append(sub.id)
                else:
                    log.warning("notification refusée (%s) pour le compte %s", status, user_id)
            except Exception:
                log.warning("notification impossible pour le compte %s", user_id, exc_info=True)
        if gone:
            db.execute(delete(PushSubscription).where(PushSubscription.id.in_(gone)))
            db.commit()
        return sent


async def notify(
    settings: Settings, database: Database, user_id: int, title: str, body: str, url: str = "/"
) -> None:
    """Envoie à tous les appareils abonnés du compte ; ne lève jamais (best effort)."""
    if settings.env == "test":
        return
    payload = {"title": title, "body": body, "url": url}
    try:
        sent = await run_in_threadpool(_send_all, settings, database, user_id, payload)
        log.info("notification envoyée", extra={"to": user_id, "devices": sent, "title": title})
    except Exception:
        log.warning("notifications en échec", exc_info=True)
