"""Schémas de sortie de l'API (partagés avec les événements SSE)."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from musix.db.models import DownloadJob, Track, UserTrack
from musix.library.storage import cover_variant, media_url

SourceKind = Literal["official", "clip", "live", "remix", "other"]


class TrackOut(BaseModel):
    id: int
    youtube_id: str | None
    title: str
    artist: str
    album: str | None
    album_artist: str | None
    year: int | None
    track_number: int | None
    duration_s: float
    trim_start_s: float
    trim_end_s: float | None
    audio_url: str
    #: Pochette 480 px (grilles) ; small 160 px (listes), large 1200 px (plein écran).
    cover_url: str | None
    cover_small_url: str | None = None
    cover_large_url: str | None = None
    #: Instrumental pour le karaoké (D-050), s'il a été préparé.
    karaoke_url: str | None = None
    codec: str
    bitrate_kbps: int | None
    transcoded: bool
    source_kind: str
    bpm: float | None = None
    musical_key: str | None = None
    camelot: str | None = None
    gain_db: float | None = None
    mixable: bool | None = None
    analysis_version: int | None = None
    favorite: bool = False
    play_count: int = 0
    last_played_at: datetime | None = None
    created_at: datetime

    @classmethod
    def build(cls, track: Track, state: UserTrack | None = None) -> TrackOut:
        return cls(
            id=track.id,
            youtube_id=track.youtube_id,
            title=track.title,
            artist=track.artist,
            album=track.album,
            album_artist=track.album_artist,
            year=track.year,
            track_number=track.track_number,
            duration_s=track.duration_s,
            trim_start_s=track.trim_start_s,
            trim_end_s=track.trim_end_s,
            audio_url=media_url(track.audio_path) or "",
            cover_url=media_url(cover_variant(track.cover_path, 480)),
            cover_small_url=media_url(cover_variant(track.cover_path, 160)),
            cover_large_url=media_url(cover_variant(track.cover_path, 1200)),
            karaoke_url=media_url(track.karaoke_path),
            codec=track.codec,
            bitrate_kbps=track.bitrate_kbps,
            transcoded=track.transcoded,
            source_kind=track.source_kind,
            bpm=track.bpm,
            musical_key=track.musical_key,
            camelot=track.camelot,
            gain_db=track.gain_db,
            mixable=track.mixable,
            analysis_version=track.analysis_version,
            favorite=bool(state and state.favorite),
            play_count=state.play_count if state else 0,
            last_played_at=state.last_played_at if state else None,
            created_at=track.created_at,
        )


class JobOut(BaseModel):
    id: int
    youtube_id: str
    title: str
    artist: str | None
    thumbnail: str | None
    status: str
    progress: float
    error: str | None
    attempts: int
    track_id: int | None
    created_at: datetime
    updated_at: datetime
    radio: bool = False

    @classmethod
    def build(cls, job: DownloadJob) -> JobOut:
        hint: dict[str, Any] = job.hint or {}
        artists = hint.get("artists") or []
        return cls(
            id=job.id,
            youtube_id=job.youtube_id,
            title=str(hint.get("title") or hint.get("query") or job.youtube_id),
            artist=", ".join(str(a) for a in artists) or None,
            thumbnail=hint.get("thumbnail"),
            status=job.status,
            progress=job.progress,
            error=job.error,
            attempts=job.attempts,
            track_id=job.track_id,
            created_at=job.created_at,
            updated_at=job.updated_at,
            radio=bool(hint.get("radio")),
        )


class DownloadHint(BaseModel):
    """Ce que le front sait déjà du résultat choisi (évite une requête YouTube de plus)."""

    title: str | None = Field(default=None, max_length=512)
    artists: list[str] = Field(default_factory=list, max_length=20)
    album: str | None = Field(default=None, max_length=512)
    duration_s: float | None = Field(default=None, ge=0, le=6 * 3600)
    thumbnail: str | None = Field(default=None, max_length=2000)
    kind: SourceKind | None = None
    # Téléchargé d'avance par la radio : hors bibliothèque tant qu'on ne l'a pas gardé.
    radio: bool = False
