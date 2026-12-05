"""Opérations sur les playlists (positions fractionnaires)."""

from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from musix.db.base import utcnow
from musix.db.models import Playlist, PlaylistItem, Track

MIN_GAP = 1e-6


def append_tracks(
    db: Session, playlist: Playlist, track_ids: list[int], added_by: int | None = None
) -> list[PlaylistItem]:
    last = db.scalar(
        select(func.max(PlaylistItem.position)).where(PlaylistItem.playlist_id == playlist.id)
    )
    position = float(last or 0.0)
    items: list[PlaylistItem] = []
    for track_id in track_ids:
        position += 1.0
        track = db.get(Track, track_id)
        if track is not None:
            track.radio = False  # ajouté à une playlist : gardé, il entre dans la bibliothèque
        item = PlaylistItem(
            playlist_id=playlist.id, track_id=track_id, position=position, added_by=added_by
        )
        db.add(item)
        items.append(item)
    playlist.updated_at = utcnow()
    return items


def renumber(items: list[PlaylistItem]) -> None:
    for index, item in enumerate(items, start=1):
        item.position = float(index)


def move_item(db: Session, playlist: Playlist, item: PlaylistItem, to_index: int) -> None:
    """Place `item` à l'index `to_index` (0 = premier) parmi les éléments de la playlist."""
    others = [i for i in playlist.items if i.id != item.id]
    to_index = max(0, min(to_index, len(others)))
    before = others[to_index - 1].position if to_index > 0 else None
    after = others[to_index].position if to_index < len(others) else None
    if before is None and after is None:
        item.position = 1.0
    elif before is None:
        assert after is not None
        item.position = after - 1.0
    elif after is None:
        item.position = before + 1.0
    else:
        item.position = (before + after) / 2
        if after - before < MIN_GAP:
            ordered = [*others[:to_index], item, *others[to_index:]]
            renumber(ordered)
    playlist.updated_at = utcnow()
    db.flush()
