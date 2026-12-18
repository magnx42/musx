"""Bilan de l'année (D-063) : « ton année en musique », façon story."""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from musix.api.schemas import TrackOut
from musix.db.base import utcnow
from musix.db.models import Artist, PlayEvent, Playlist, Track, User, UserTrack
from musix.deps import CurrentUserDep, DbDep
from musix.i18n import t
from musix.library import wrapped
from musix.library.artist_catalog import main_artist, photo_urls
from musix.library.playlists import append_tracks

router = APIRouter(prefix="/api", tags=["wrapped"])

#: Morceaux de la playlist « Mix <année> ».
MIX_SIZE = 100


class ArtistOut(BaseModel):
    name: str
    plays: int
    minutes: int
    photo_url: str | None


class TopTrackOut(BaseModel):
    track: TrackOut
    plays: int


class TempoTrackOut(BaseModel):
    track_id: int
    title: str
    artist: str
    bpm: float


class DayOut(BaseModel):
    date: date
    minutes: int


class KeyOut(BaseModel):
    camelot: str
    plays: int


class FirstTrackOut(BaseModel):
    track: TrackOut
    played_at: datetime | None


class WrappedOut(BaseModel):
    year: int
    years: list[int]
    plays: int
    minutes: int
    tracks: int
    artists: int
    new_artists: int
    since: date | None
    until: date | None
    top_artists: list[ArtistOut]
    top_tracks: list[TopTrackOut]
    hours: list[int]
    weekdays: list[int]
    months: list[int]
    days: list[DayOut]
    top_day: DayOut | None
    streak: int
    bpm: float | None
    fastest: TempoTrackOut | None
    slowest: TempoTrackOut | None
    keys: list[KeyOut]
    minor_share: float | None
    night_share: float | None
    morning_share: float | None
    first: FirstTrackOut | None
    #: Playlist « Mix <année> » déjà créée depuis la rétro, sinon null.
    playlist_id: int | None


class WrappedPlaylistIn(BaseModel):
    year: int = Field(ge=2000, le=2100)


class WrappedPlaylistOut(BaseModel):
    id: int
    name: str
    track_count: int
    #: Faux : elle existait déjà, rien n'a été modifié.
    created: bool


def load_listens(db: Session, user_id: int) -> list[wrapped.Listen]:
    rows = db.execute(
        select(PlayEvent, Track)
        .join(Track, Track.id == PlayEvent.track_id)
        .where(PlayEvent.user_id == user_id)
    ).all()
    return [
        wrapped.Listen(
            track_id=track.id,
            artist_key=track.match_artist or track.artist.lower(),
            artist=main_artist(track.artist),
            title=track.title,
            duration_s=max(0.0, (track.trim_end_s or track.duration_s) - track.trim_start_s),
            bpm=track.bpm,
            camelot=track.camelot,
            plays=event.plays,
            played_at=event.played_at,
            local=wrapped.local_time(event.played_at, event.utc_offset_min, event.estimated),
        )
        for event, track in rows
    ]


def _tracks(db: Session, user: User, ids: list[int]) -> dict[int, TrackOut]:
    if not ids:
        return {}
    rows = db.execute(
        select(Track, UserTrack)
        .outerjoin(UserTrack, (UserTrack.track_id == Track.id) & (UserTrack.user_id == user.id))
        .where(Track.id.in_(ids))
    ).all()
    return {track.id: TrackOut.build(track, state) for track, state in rows}


def _mix(db: Session, user: User, year: int) -> Playlist | None:
    return db.scalar(
        select(Playlist).where(Playlist.user_id == user.id, Playlist.wrapped_year == year)
    )


def build(db: Session, user: User, year: int) -> WrappedOut:
    listens = load_listens(db, user.id)
    artists = {
        row.match_name: row
        for row in db.scalars(
            select(Artist).where(Artist.match_name.in_({x.artist_key for x in listens}))
        )
    }
    names = {key: row.name for key, row in artists.items() if row.found}
    w = wrapped.compute(year, listens, names)
    ids = [s.track_id for s in w.top_tracks]
    if w.first_track_id is not None:
        ids.append(w.first_track_id)
    tracks = _tracks(db, user, ids)
    first = (
        FirstTrackOut(track=tracks[w.first_track_id], played_at=w.first_played)
        if w.first_track_id in tracks
        else None
    )
    return WrappedOut(
        year=w.year,
        years=sorted({x.year for x in listens} | {year}, reverse=True),
        plays=w.plays,
        minutes=w.minutes,
        tracks=w.tracks,
        artists=w.artists,
        new_artists=w.new_artists,
        since=w.since,
        until=w.until,
        top_artists=[
            ArtistOut(
                name=a.name,
                plays=a.plays,
                minutes=a.minutes,
                photo_url=photo_urls(artists.get(a.key))[1],
            )
            for a in w.top_artists
        ],
        top_tracks=[
            TopTrackOut(track=tracks[s.track_id], plays=s.plays)
            for s in w.top_tracks
            if s.track_id in tracks
        ],
        hours=w.hours,
        weekdays=w.weekdays,
        months=w.months,
        days=[DayOut(date=d.date, minutes=d.minutes) for d in w.days],
        top_day=DayOut(date=w.top_day.date, minutes=w.top_day.minutes) if w.top_day else None,
        streak=w.streak,
        bpm=w.bpm,
        fastest=TempoTrackOut(**vars(w.fastest)) if w.fastest else None,
        slowest=TempoTrackOut(**vars(w.slowest)) if w.slowest else None,
        keys=[KeyOut(camelot=k, plays=n) for k, n in w.keys],
        minor_share=w.minor_share,
        night_share=w.night_share,
        morning_share=w.morning_share,
        first=first,
        playlist_id=existing.id if (existing := _mix(db, user, year)) else None,
    )


@router.get("/wrapped")
def get_wrapped(
    db: DbDep,
    user: CurrentUserDep,
    year: Annotated[int | None, Query(ge=2000, le=2100)] = None,
) -> WrappedOut:
    return build(db, user, year or utcnow().year)


@router.post("/wrapped/playlist", status_code=status.HTTP_201_CREATED)
def create_wrapped_playlist(
    body: WrappedPlaylistIn, db: DbDep, user: CurrentUserDep
) -> WrappedPlaylistOut:
    """« Mix <année> » (D-066) : créée uniquement par le bouton de la rétro. Déjà créée : renvoyée
    telle quelle, jamais réécrite (elle a pu être retouchée)."""

    def out(playlist: Playlist, created: bool) -> WrappedPlaylistOut:
        return WrappedPlaylistOut(
            id=playlist.id,
            name=playlist.name,
            track_count=len(playlist.items),
            created=created,
        )

    existing = _mix(db, user, body.year)
    if existing is not None:
        return out(existing, created=False)
    listens = [x for x in load_listens(db, user.id) if x.year == body.year]
    ids = [s.track_id for s in wrapped.rank_tracks(listens)[:MIX_SIZE]]
    if not ids:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            t("Aucune écoute cette année-là", "Nothing played that year"),
        )
    playlist = Playlist(user_id=user.id, name=f"Mix {body.year}", wrapped_year=body.year)
    db.add(playlist)
    try:
        db.flush()
    except IntegrityError:
        # Double appui : l'autre requête vient de la créer.
        db.rollback()
        existing = _mix(db, user, body.year)
        if existing is None:
            raise
        return out(existing, created=False)
    append_tracks(db, playlist, ids, added_by=user.id)
    db.commit()
    db.refresh(playlist)
    return out(playlist, created=True)
