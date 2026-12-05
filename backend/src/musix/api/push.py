"""Abonnement aux notifications d'un appareil (Web Push, D-040)."""

from __future__ import annotations

from urllib.parse import urlsplit

from fastapi import APIRouter, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, select

from musix.db.models import PushSubscription
from musix.deps import CurrentUserDep, DbDep, SettingsDep
from musix.push import public_key

router = APIRouter(prefix="/api/push", tags=["push"])


class Keys(BaseModel):
    p256dh: str = Field(max_length=256)
    auth: str = Field(max_length=64)


#: Services de notification des navigateurs (Chrome/Android, Safari/iOS, Firefox, Edge). Le serveur
#: envoie une requête à l'adresse fournie : sans cette liste, un compte pourrait lui faire viser
#: n'importe quelle machine du réseau local.
PUSH_HOSTS = ("fcm.googleapis.com", "updates.push.services.mozilla.com")
PUSH_HOST_SUFFIXES = (".push.apple.com", ".notify.windows.com")


def is_push_service(endpoint: str) -> bool:
    parts = urlsplit(endpoint)
    host = (parts.hostname or "").lower()
    return (
        parts.scheme == "https"
        and parts.port is None
        and not parts.username
        and (host in PUSH_HOSTS or host.endswith(PUSH_HOST_SUFFIXES))
    )


class SubscriptionIn(BaseModel):
    endpoint: str = Field(max_length=1024)
    keys: Keys

    @field_validator("endpoint")
    @classmethod
    def known_push_service(cls, value: str) -> str:
        if not is_push_service(value):
            raise ValueError("service de notification inconnu")
        return value


class UnsubscribeIn(BaseModel):
    endpoint: str = Field(max_length=1024)


@router.get("/key")
def key(settings: SettingsDep, _user: CurrentUserDep) -> dict[str, str]:
    return {"key": public_key(settings)}


@router.post("/subscriptions", status_code=status.HTTP_204_NO_CONTENT)
def subscribe(body: SubscriptionIn, db: DbDep, user: CurrentUserDep) -> None:
    existing = db.scalar(select(PushSubscription).where(PushSubscription.endpoint == body.endpoint))
    if existing is None:
        db.add(
            PushSubscription(
                user_id=user.id,
                endpoint=body.endpoint,
                p256dh=body.keys.p256dh,
                auth=body.keys.auth,
            )
        )
    else:  # appareil passé à un autre compte, ou clés renouvelées
        existing.user_id, existing.p256dh, existing.auth = user.id, body.keys.p256dh, body.keys.auth
    db.commit()


@router.post("/unsubscribe", status_code=status.HTTP_204_NO_CONTENT)
def unsubscribe(body: UnsubscribeIn, db: DbDep, user: CurrentUserDep) -> None:
    db.execute(
        delete(PushSubscription).where(
            PushSubscription.endpoint == body.endpoint, PushSubscription.user_id == user.id
        )
    )
    db.commit()
