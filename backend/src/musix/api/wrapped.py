"""Bilan de l'année (D-063) : « ton année en musique », façon story."""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from musix.api.schemas import TrackOut
from musix.db.base import utcnow
from musix.db.models import Artist, PlayEvent, Track, User, UserTrack
from musix.deps import CurrentUserDep, DbDep
from musix.library import wrapped
from musix.library.artist_catalog import main_artist, photo_urls

router = APIRouter(prefix="/api", tags=["wrapped"])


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
    )


@router.get("/wrapped")
def get_wrapped(
    db: DbDep,
    user: CurrentUserDep,
    year: Annotated[int | None, Query(ge=2000, le=2100)] = None,
) -> WrappedOut:
    return build(db, user, year or utcnow().year)
