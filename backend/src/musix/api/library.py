"""Bibliothèque : morceaux, artistes, albums, favoris, écoutes, édition, suppression."""

from __future__ import annotations

import random
import re
import shutil
from collections import defaultdict
from typing import Annotated, Any, Literal

from fastapi import APIRouter, File, HTTPException, Query, Response, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import Select, and_, desc, func, select, text
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from musix.api.schemas import TrackOut
from musix.automix.radio import RadioTrack, pick
from musix.config import Settings
from musix.db.base import utcnow
from musix.db.fts import to_match_query
from musix.db.models import Artist, PlayEvent, Track, TrackAnalysis, User, UserTrack
from musix.deps import CurrentUserDep, DbDep, JobsDep, SettingsDep
from musix.i18n import t
from musix.library import storage
from musix.library.artist_catalog import fresh
from musix.library.covers_store import read_cover_jpeg, write_cover_set
from musix.library.dedupe import match_artist, match_title
from musix.media.covers import CoverError, square_jpeg
from musix.media.tagging import Tags, write_tags

router = APIRouter(prefix="/api", tags=["library"])

View = Literal["all", "favorites", "recent", "most_played"]
Sort = Literal["added", "title", "artist", "album", "played", "plays"]
MAX_COVER_UPLOAD = 15 * 1024 * 1024
_MAIN_ARTIST = re.compile(r",|&| x | et |\bfeat\.?\b|\bft\.?\b", re.IGNORECASE)


class TrackPage(BaseModel):
    items: list[TrackOut]
    total: int


class TrackPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=512)
    artist: str | None = Field(default=None, min_length=1, max_length=512)
    album: str | None = Field(default=None, max_length=512)
    album_artist: str | None = Field(default=None, max_length=512)
    year: int | None = Field(default=None, ge=1000, le=2100)
    track_number: int | None = Field(default=None, ge=1, le=999)


class PlayedIn(BaseModel):
    #: Décalage horaire de l'appareil en minutes (Paris l'hiver : 60) : l'heure locale de
    #: l'écoute, pour le bilan (« ton heure ») et les playlists du soir.
    utc_offset_min: int | None = Field(default=None, ge=-840, le=840)


class FavoriteIn(BaseModel):
    favorite: bool


class ArtistOut(BaseModel):
    name: str
    track_count: int
    cover_url: str | None


class AlbumOut(BaseModel):
    album: str
    artist: str
    year: int | None
    track_count: int
    cover_url: str | None


def _state_join(user: User) -> Select[Track, UserTrack]:
    return select(Track, UserTrack).outerjoin(
        UserTrack, and_(UserTrack.track_id == Track.id, UserTrack.user_id == user.id)
    )


def _get_track(db: Session, track_id: int) -> Track:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, t("Morceau introuvable", "Track not found"))
    return track


def _state(db: Session, user: User, track_id: int, *, create: bool = False) -> UserTrack | None:
    state = db.scalar(
        select(UserTrack).where(UserTrack.user_id == user.id, UserTrack.track_id == track_id)
    )
    if state is None and create:
        state = UserTrack(user_id=user.id, track_id=track_id)
        db.add(state)
    return state


@router.get("/tracks")
def list_tracks(
    db: DbDep,
    user: CurrentUserDep,
    view: View = "all",
    sort: Sort = "added",
    q: Annotated[str | None, Query(max_length=200)] = None,
    artist: Annotated[str | None, Query(max_length=512)] = None,
    album: Annotated[str | None, Query(max_length=512)] = None,
    limit: Annotated[int, Query(ge=1, le=2000)] = 500,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> TrackPage:
    # Morceaux de radio pas encore gardés : hors bibliothèque (voir D-029).
    stmt = _state_join(user).where(Track.radio.is_(False))
    match = to_match_query(q) if q else None
    if q and match is None:
        return TrackPage(items=[], total=0)
    if match is not None:
        fts_ids = (
            select(text("rowid"))
            .select_from(text("tracks_fts"))
            .where(text("tracks_fts MATCH :match"))
        )
        stmt = stmt.where(Track.id.in_(fts_ids)).params(match=match)
    if artist:
        stmt = stmt.where(Track.match_artist == match_artist(artist))
    if album:
        stmt = stmt.where(Track.album == album)

    if view == "favorites":
        stmt = stmt.where(UserTrack.favorite.is_(True)).order_by(desc(UserTrack.favorited_at))
    elif view == "most_played":
        stmt = stmt.where(UserTrack.play_count > 0).order_by(
            desc(UserTrack.play_count), desc(UserTrack.last_played_at)
        )
    elif view == "recent":
        stmt = stmt.order_by(desc(Track.created_at))
    elif album:
        stmt = stmt.order_by(Track.track_number, Track.title)
    else:
        order = {
            "added": desc(Track.created_at),
            "title": func.lower(Track.title),
            "artist": func.lower(Track.artist),
            "album": func.lower(Track.album),
            # Écoutés récemment (jamais écoutés à la fin), puis les plus écoutés.
            "played": UserTrack.last_played_at.desc().nulls_last(),
            "plays": desc(func.coalesce(UserTrack.play_count, 0)),
        }[sort]
        stmt = stmt.order_by(order, Track.id)

    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery())) or 0
    rows = db.execute(stmt.limit(limit).offset(offset))
    return TrackPage(items=[TrackOut.build(t, s) for t, s in rows], total=total)


@router.get("/tracks/{track_id}")
def get_track(track_id: int, db: DbDep, user: CurrentUserDep) -> TrackOut:
    track = _get_track(db, track_id)
    return TrackOut.build(track, _state(db, user, track_id))


@router.get("/tracks/{track_id}/radio")
def radio(
    track_id: int,
    db: DbDep,
    user: CurrentUserDep,
    limit: Annotated[int, Query(ge=1, le=200)] = 30,
    seed: Annotated[int | None, Query()] = None,
) -> list[TrackOut]:
    """Suite « radio » d'un morceau : morceaux similaires de la bibliothèque, ordre aléatoire
    pondéré par la similarité (`seed` rend le tirage reproductible, pour les tests)."""
    origin = _get_track(db, track_id)
    rows = db.execute(_state_join(user)).all()
    as_radio = {
        t.id: RadioTrack(
            id=t.id,
            artist_key=t.match_artist,
            album=t.album,
            bpm=t.bpm,
            camelot=t.camelot,
            mixable=bool(t.mixable),
        )
        for t, _ in rows
    }
    order = pick(
        as_radio[origin.id],
        [r for tid, r in as_radio.items() if tid != origin.id],
        limit,
        random.Random(seed) if seed is not None else None,  # noqa: S311 - mélange musical, pas de la sécurité
    )
    by_id = {t.id: (t, state) for t, state in rows}
    return [TrackOut.build(*by_id[i]) for i in order]


def _rewrite_audio(settings: Settings, track: Track, cover: bytes | None) -> None:
    """Réécrit les tags dans une NOUVELLE copie du fichier (jamais en place : cache immutable),
    puis supprime l'ancienne. Le flux audio est copié tel quel."""
    old_rel = track.audio_path
    old_abs = storage.resolve(settings.media_dir, old_rel)
    new_rel = storage.new_audio_path(track.youtube_id or f"track{track.id}", old_abs.suffix)
    new_abs = storage.resolve(settings.media_dir, new_rel)
    new_abs.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(old_abs, new_abs)
    if cover is None:
        cover = read_cover_jpeg(settings.media_dir, track.cover_path)
    write_tags(
        new_abs,
        Tags(
            title=track.title,
            artist=track.artist,
            album=track.album,
            album_artist=track.album_artist,
            year=track.year,
            track_number=track.track_number,
        ),
        cover,
    )
    track.audio_path = new_rel
    track.file_size = new_abs.stat().st_size
    storage.delete_media(settings.media_dir, old_rel)


@router.patch("/tracks/{track_id}")
def update_track(
    track_id: int, body: TrackPatch, db: DbDep, user: CurrentUserDep, settings: SettingsDep
) -> TrackOut:
    track = _get_track(db, track_id)
    changes = body.model_dump(exclude_unset=True)
    for field in ("title", "artist"):
        if field in changes and changes[field] is None:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                t(f"« {field} » est requis", f'"{field}" is required'),
            )
    for field, value in changes.items():
        setattr(track, field, value.strip() if isinstance(value, str) else value)
    for field in ("album", "album_artist"):
        if getattr(track, field) == "":
            setattr(track, field, None)
    track.match_artist = match_artist(track.artist)
    track.match_title = match_title(track.title)
    _rewrite_audio(settings, track, None)
    db.commit()
    return TrackOut.build(track, _state(db, user, track_id))


@router.put("/tracks/{track_id}/cover")
async def replace_cover(
    track_id: int,
    db: DbDep,
    user: CurrentUserDep,
    settings: SettingsDep,
    file: Annotated[UploadFile, File()],
) -> TrackOut:
    track = await run_in_threadpool(_get_track, db, track_id)
    data = await file.read(MAX_COVER_UPLOAD + 1)
    if len(data) > MAX_COVER_UPLOAD:
        raise HTTPException(
            status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            t("Image trop lourde (15 Mo max)", "Image too large (15 MB max)"),
        )
    try:
        jpeg = await square_jpeg(data)
    except CoverError as exc:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, t("Image illisible", "Unreadable image")
        ) from exc

    def save() -> TrackOut:
        # Fichiers + SQLite : dans un thread, jamais dans la boucle d'événements (voir D-021).
        new_rel = write_cover_set(settings.media_dir, track.youtube_id or f"track{track.id}", jpeg)
        old_cover = track.cover_path
        track.cover_path = new_rel
        _rewrite_audio(settings, track, jpeg)
        storage.delete_cover(settings.media_dir, old_cover)
        db.commit()
        return TrackOut.build(track, _state(db, user, track_id))

    return await run_in_threadpool(save)


@router.delete("/tracks/{track_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_track(track_id: int, db: DbDep, _user: CurrentUserDep, settings: SettingsDep) -> None:
    """Suppression propre : fichier audio, pochette, entrées de playlists et états (cascade)."""
    track = _get_track(db, track_id)
    audio_rel, cover_rel, karaoke_rel = track.audio_path, track.cover_path, track.karaoke_path
    db.delete(track)
    db.commit()
    storage.delete_media(settings.media_dir, audio_rel)
    storage.delete_media(settings.media_dir, karaoke_rel)
    storage.delete_cover(settings.media_dir, cover_rel)


@router.post("/tracks/{track_id}/karaoke")
async def prepare_karaoke(
    track_id: int,
    response: Response,
    db: DbDep,
    user: CurrentUserDep,
    jobs: JobsDep,
    settings: SettingsDep,
) -> TrackOut:
    """Karaoké (D-050) : l'instrumental s'il est prêt (200), sinon sa préparation est lancée
    (202, ~1 à 3 min) et l'événement « karaoke » préviendra l'app."""
    track = await run_in_threadpool(_get_track, db, track_id)
    if track.karaoke_path is None and not settings.analysis_enabled:
        # Séparation = même processus et mêmes dépendances que l'analyse audio.
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            t(
                "Karaoké indisponible (analyse désactivée)",
                "Karaoke unavailable (analysis disabled)",
            ),
        )
    if track.karaoke_path is None and track_id not in jobs.karaoke_requested:
        jobs.karaoke_requested.add(track_id)
        await jobs.queue.enqueue("separate_track", track_id, user.id, True)
    if track.karaoke_path is None:
        response.status_code = status.HTTP_202_ACCEPTED
    return TrackOut.build(track, await run_in_threadpool(_state, db, user, track_id))


@router.put("/tracks/{track_id}/favorite")
def set_favorite(track_id: int, body: FavoriteIn, db: DbDep, user: CurrentUserDep) -> TrackOut:
    track = _get_track(db, track_id)
    state = _state(db, user, track_id, create=True)
    assert state is not None
    state.favorite = body.favorite
    if body.favorite:
        track.radio = False  # mis en favori : gardé, il entre dans la bibliothèque
    state.favorited_at = utcnow() if body.favorite else None
    db.commit()
    return TrackOut.build(track, state)


@router.post("/tracks/{track_id}/played", status_code=status.HTTP_204_NO_CONTENT)
async def mark_played(
    track_id: int,
    db: DbDep,
    user: CurrentUserDep,
    jobs: JobsDep,
    body: PlayedIn | None = None,
) -> None:
    def record() -> str | None:
        track = _get_track(db, track_id)
        state = _state(db, user, track_id, create=True)
        assert state is not None
        now = utcnow()
        state.play_count = (state.play_count or 0) + 1
        state.last_played_at = now
        db.add(
            PlayEvent(
                user_id=user.id,
                track_id=track_id,
                played_at=now,
                utc_offset_min=body.utc_offset_min if body else None,
            )
        )
        db.commit()
        # Artiste écouté : sa fiche (photo, titres, albums) se prépare en fond (D-043).
        known = db.scalar(select(Artist).where(Artist.match_name == track.match_artist))
        return None if fresh(known) else track.artist

    artist = await run_in_threadpool(record)
    if artist:
        await jobs.queue.enqueue("prefetch_artist", artist)


@router.get("/artists")
def list_artists(db: DbDep, _user: CurrentUserDep) -> list[ArtistOut]:
    groups: dict[str, list[tuple[str, str | None]]] = defaultdict(list)
    for artist, key, cover in db.execute(
        select(Track.artist, Track.match_artist, Track.cover_path)
        .where(Track.radio.is_(False))
        .order_by(desc(Track.created_at))
    ):
        groups[key or artist].append((artist, cover))
    photos: dict[str, str | None] = {
        row.match_name: row.photo_path
        for row in db.execute(
            select(Artist.match_name, Artist.photo_path).where(Artist.photo_path.is_not(None))
        )
    }
    result: list[ArtistOut] = []
    for key, rows in groups.items():
        display = _MAIN_ARTIST.split(rows[0][0], maxsplit=1)[0].strip() or rows[0][0]
        # Photo de l'artiste (catalogue) si on l'a ; sinon la pochette d'un de ses titres.
        cover = photos.get(key) or next((c for _, c in rows if c), None)
        result.append(
            ArtistOut(
                name=display,
                track_count=len(rows),
                cover_url=storage.media_url(storage.cover_variant(cover, 480)),
            )
        )
    return sorted(result, key=lambda a: a.name.casefold())


@router.get("/albums")
def list_albums(db: DbDep, _user: CurrentUserDep) -> list[AlbumOut]:
    owner = func.coalesce(Track.album_artist, Track.artist)
    rows = db.execute(
        select(
            Track.album,
            owner,
            func.max(Track.year),
            func.count(Track.id),
            func.max(Track.cover_path),
        )
        .where(Track.album.is_not(None), Track.radio.is_(False))
        .group_by(Track.album, owner)
        .order_by(func.lower(Track.album))
    )
    return [
        AlbumOut(
            album=album or "",
            artist=artist,
            year=year,
            track_count=count,
            cover_url=storage.media_url(storage.cover_variant(cover, 480)),
        )
        for album, artist, year, count, cover in rows
    ]


@router.get("/tracks/{track_id}/analysis")
def get_analysis(track_id: int, db: DbDep, _user: CurrentUserDep) -> dict[str, Any]:
    _get_track(db, track_id)
    row = db.get(TrackAnalysis, track_id)
    if row is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, t("Morceau pas encore analysé", "Track not analyzed yet")
        )
    return row.data


@router.post("/tracks/{track_id}/analyze", status_code=status.HTTP_202_ACCEPTED)
async def reanalyze(track_id: int, db: DbDep, user: CurrentUserDep, jobs: JobsDep) -> None:
    await run_in_threadpool(_get_track, db, track_id)
    # Ré-analyse demandée : même si la version est à jour (urgente, forcée).
    await jobs.queue.enqueue("analyze_track", track_id, user.id, True, True)


class QueuedOut(BaseModel):
    queued: int


@router.post("/analysis/outdated", status_code=status.HTTP_202_ACCEPTED)
async def reanalyze_outdated(_user: CurrentUserDep, jobs: JobsDep) -> QueuedOut:
    """Ré-analyse en lot : morceaux jamais analysés ou analysés par un ancien algorithme."""
    from musix.analysis.tasks import analyze_outdated

    return QueuedOut(queued=await analyze_outdated(jobs))
