"""Relations entre comptes (D-039) : amis, et qui voit quoi (profil, playlists)."""

from __future__ import annotations

from typing import Literal

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from musix.db.models import Friendship

Visibility = Literal["public", "friends", "private"]
VISIBILITIES: tuple[Visibility, ...] = ("public", "friends", "private")


def between(db: Session, a: int, b: int) -> Friendship | None:
    """La relation entre deux comptes, quel que soit le sens de la demande."""
    return db.scalar(
        select(Friendship).where(
            or_(
                and_(Friendship.requester_id == a, Friendship.addressee_id == b),
                and_(Friendship.requester_id == b, Friendship.addressee_id == a),
            )
        )
    )


def are_friends(db: Session, a: int, b: int) -> bool:
    relation = between(db, a, b)
    return relation is not None and relation.status == "accepted"


def friend_ids(db: Session, user_id: int) -> set[int]:
    rows = db.execute(
        select(Friendship.requester_id, Friendship.addressee_id).where(
            Friendship.status == "accepted",
            or_(Friendship.requester_id == user_id, Friendship.addressee_id == user_id),
        )
    ).all()
    return {b if a == user_id else a for a, b in rows}


def can_see(visibility: str, viewer_id: int, owner_id: int, friends: bool) -> bool:
    """Public : tous les comptes du serveur (instance privée). Amis : amis acceptés."""
    if viewer_id == owner_id:
        return True
    if visibility == "public":
        return True
    return visibility == "friends" and friends
