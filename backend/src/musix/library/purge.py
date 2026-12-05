"""Purge d'un an (D-033) : un son que personne n'a écouté depuis plus d'un an est supprimé
(fichier audio, pochettes, base).

Gardé malgré tout :
- s'il est dans une playlist écoutée il y a moins d'un an, même si ce son-là n'a pas été joué
  (lectures aléatoires d'une playlist : tous ses morceaux doivent rester) ; une playlist créée il
  y a moins d'un an et jamais lancée protège aussi les siens ;
- s'il est en favori (choix explicite de l'utilisateur) ;
- s'il est arrivé il y a moins d'un an (pas encore eu sa chance d'être écouté).
Synchrone : à exécuter dans un thread.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.orm import Session

from musix.db.base import utcnow
from musix.db.models import Playlist, PlaylistItem, Track, UserTrack
from musix.library import storage

log = logging.getLogger("musix.purge")

MAX_IDLE = timedelta(days=365)


def purgeable(db: Session, now: datetime | None = None) -> list[Track]:
    cutoff = (now or utcnow()) - MAX_IDLE
    listened_or_kept = exists().where(
        UserTrack.track_id == Track.id,
        or_(UserTrack.last_played_at >= cutoff, UserTrack.favorite.is_(True)),
    )
    in_live_playlist = exists().where(
        PlaylistItem.track_id == Track.id,
        PlaylistItem.playlist_id == Playlist.id,
        func.coalesce(Playlist.last_played_at, Playlist.created_at) >= cutoff,
    )
    return list(
        db.scalars(
            select(Track).where(
                and_(Track.created_at < cutoff, ~listened_or_kept, ~in_live_playlist)
            )
        )
    )


def purge(db: Session, media_dir: Path, now: datetime | None = None) -> int:
    tracks = purgeable(db, now)
    files = [(t.audio_path, t.cover_path, t.karaoke_path) for t in tracks]
    for track in tracks:
        db.delete(track)  # UserTrack, PlaylistItem, analyse : suppression en cascade
    db.commit()
    # Fichiers après la base : une erreur disque ne laisse jamais une ligne sans fichier.
    for audio, cover, karaoke in files:
        storage.delete_media(media_dir, audio)
        storage.delete_media(media_dir, karaoke)
        storage.delete_cover(media_dir, cover)
    if tracks:
        log.info("purge d'un an : %s morceaux supprimés", len(tracks))
    return len(tracks)
