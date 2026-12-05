from __future__ import annotations

from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy.orm import Session

from musix.db.base import utcnow
from musix.db.models import Playlist, PlaylistItem, Track, User, UserTrack
from musix.library.purge import purge

OLD = utcnow() - timedelta(days=400)
RECENT = utcnow() - timedelta(days=30)


def track(db: Session, name: str, created: datetime = OLD) -> Track:
    t = Track(
        title=name,
        artist="A",
        duration_s=180.0,
        audio_path=f"audio/{name}.m4a",
        created_at=created,
        match_artist="a",
        match_title=name,
    )
    db.add(t)
    db.flush()
    return t


def test_purge_rules(db: Session, user: User, tmp_path: Path) -> None:
    never = track(db, "jamais-ecoute")
    stale = track(db, "ecoute-il-y-a-2-ans")
    db.add(UserTrack(user_id=user.id, track_id=stale.id, play_count=3, last_played_at=OLD))
    alive = track(db, "ecoute-ce-mois")
    db.add(UserTrack(user_id=user.id, track_id=alive.id, play_count=1, last_played_at=RECENT))
    favorite = track(db, "favori")
    db.add(UserTrack(user_id=user.id, track_id=favorite.id, favorite=True))
    in_played = track(db, "dans-playlist-ecoutee")  # jamais joué lui-même
    in_dead = track(db, "dans-playlist-abandonnee")
    track(db, "arrive-recemment", created=RECENT)

    played = Playlist(user_id=user.id, name="Soirée", created_at=OLD, last_played_at=RECENT)
    dead = Playlist(user_id=user.id, name="Vieille", created_at=OLD, last_played_at=OLD)
    db.add_all([played, dead])
    db.flush()
    db.add_all(
        [
            PlaylistItem(playlist_id=played.id, track_id=in_played.id, position=1.0),
            PlaylistItem(playlist_id=dead.id, track_id=in_dead.id, position=1.0),
        ]
    )
    db.commit()

    assert purge(db, tmp_path) == 3
    left = {t.title for t in db.query(Track).all()}
    assert left == {
        "ecoute-ce-mois",
        "favori",
        "dans-playlist-ecoutee",
        "arrive-recemment",
    }
    assert {never.title, stale.title, in_dead.title}.isdisjoint(left)
