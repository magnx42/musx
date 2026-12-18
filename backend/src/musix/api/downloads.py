"""File de téléchargement et imports par lot."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from musix.api.schemas import DownloadHint, JobOut
from musix.db.models import DownloadJob, Playlist
from musix.deps import CurrentUserDep, DbDep, JobsDep
from musix.i18n import t
from musix.jobs.tasks import parse_text_list
from musix.library import external
from musix.library.dedupe import find_duplicate
from musix.library.playlists import append_tracks
from musix.youtube.ytdlp import YOUTUBE_ID, is_playlist_url

router = APIRouter(prefix="/api", tags=["downloads"])

ACTIVE = ("queued", "downloading", "processing")
FINISHED = ("done", "duplicate", "error")


class DownloadIn(BaseModel):
    youtube_id: str = Field(pattern=YOUTUBE_ID.pattern)
    hint: DownloadHint = Field(default_factory=DownloadHint)
    playlist_id: int | None = None


class TextImportIn(BaseModel):
    text: str = Field(min_length=1, max_length=50_000)
    playlist_name: str | None = Field(default=None, max_length=200)


class PlaylistImportIn(BaseModel):
    url: str = Field(min_length=10, max_length=2000)
    create_playlist: bool = True


class ImportOut(BaseModel):
    accepted: int
    playlist_id: int | None


def _own_playlist(db: Session, user_id: int, playlist_id: int | None) -> int | None:
    if playlist_id is None:
        return None
    playlist = db.get(Playlist, playlist_id)
    if playlist is None or playlist.user_id != user_id:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, t("Playlist introuvable", "Playlist not found")
        )
    return playlist.id


def _create_download(db: Session, user_id: int, body: DownloadIn) -> tuple[JobOut, int | None]:
    """Partie base de données (synchrone, exécutée dans un thread). Renvoie le job et, s'il faut
    le télécharger, son identifiant à mettre en file."""
    playlist_id = _own_playlist(db, user_id, body.playlist_id)
    active = db.scalar(
        select(DownloadJob).where(
            DownloadJob.user_id == user_id,
            DownloadJob.youtube_id == body.youtube_id,
            DownloadJob.status.in_(ACTIVE),
        )
    )
    if active is not None:
        return JobOut.build(active), None

    job = DownloadJob(
        user_id=user_id,
        youtube_id=body.youtube_id,
        hint=body.hint.model_dump(exclude_none=True),
        playlist_id=playlist_id,
    )
    db.add(job)
    duplicate = find_duplicate(
        db,
        youtube_id=body.youtube_id,
        artist=", ".join(body.hint.artists),
        title=body.hint.title or "",
        duration_s=body.hint.duration_s,
    )
    if duplicate is not None:
        # Déjà dans la bibliothèque : rien à télécharger, on l'ajoute seulement à la playlist.
        job.status = "duplicate"
        job.progress = 1.0
        job.track_id = duplicate.id
        playlist = db.get(Playlist, playlist_id) if playlist_id is not None else None
        if playlist is not None and all(i.track_id != duplicate.id for i in playlist.items):
            append_tracks(db, playlist, [duplicate.id])
        db.commit()
        return JobOut.build(job), None
    db.commit()
    return JobOut.build(job), job.id


@router.post("/downloads", status_code=status.HTTP_201_CREATED)
async def create_download(
    body: DownloadIn, db: DbDep, user: CurrentUserDep, jobs: JobsDep
) -> JobOut:
    # SQLite hors de la boucle d'événements (voir D-021) ; seule la mise en file est asynchrone.
    out, to_enqueue = await run_in_threadpool(_create_download, db, user.id, body)
    if to_enqueue is not None:
        await jobs.queue.enqueue("download_track", to_enqueue)
    return out


@router.get("/downloads")
def list_downloads(db: DbDep, user: CurrentUserDep) -> list[JobOut]:
    rows = db.scalars(
        select(DownloadJob)
        .where(DownloadJob.user_id == user.id)
        .order_by(DownloadJob.created_at.desc(), DownloadJob.id.desc())
        .limit(200)
    )
    # Les téléchargements d'avance de la radio tournent en fond : pas dans « Ajouts ».
    return [out for job in rows if not (out := JobOut.build(job)).radio]


def _reset_for_retry(db: Session, user_id: int, job_id: int) -> JobOut:
    job = db.get(DownloadJob, job_id)
    if job is None or job.user_id != user_id:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND, t("Téléchargement introuvable", "Download not found")
        )
    if job.status != "error" or not YOUTUBE_ID.match(job.youtube_id):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            t("Ce téléchargement ne peut pas être relancé", "This download can't be retried"),
        )
    job.status = "queued"
    job.error = None
    job.attempts = 0
    job.progress = 0.0
    db.commit()
    return JobOut.build(job)


@router.post("/downloads/{job_id}/retry")
async def retry_download(job_id: int, db: DbDep, user: CurrentUserDep, jobs: JobsDep) -> JobOut:
    out = await run_in_threadpool(_reset_for_retry, db, user.id, job_id)
    await jobs.queue.enqueue("download_track", out.id)
    return out


@router.delete("/downloads/finished", status_code=status.HTTP_204_NO_CONTENT)
def clear_finished(db: DbDep, user: CurrentUserDep) -> None:
    db.execute(
        delete(DownloadJob).where(DownloadJob.user_id == user.id, DownloadJob.status.in_(FINISHED))
    )
    db.commit()


@router.post("/imports/text", status_code=status.HTTP_202_ACCEPTED)
async def import_text(
    body: TextImportIn, db: DbDep, user: CurrentUserDep, jobs: JobsDep
) -> ImportOut:
    lines = parse_text_list(body.text)
    if not lines:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, t("Aucune ligne exploitable", "No usable lines")
        )
    playlist_id: int | None = None
    name = (body.playlist_name or "").strip()
    if name:

        def create_playlist() -> int:
            playlist = Playlist(user_id=user.id, name=name)
            db.add(playlist)
            db.commit()
            return playlist.id

        playlist_id = await run_in_threadpool(create_playlist)
    await jobs.queue.enqueue("import_text", user.id, lines, playlist_id)
    return ImportOut(accepted=len(lines), playlist_id=playlist_id)


@router.post("/imports/playlist", status_code=status.HTTP_202_ACCEPTED)
async def import_playlist(body: PlaylistImportIn, user: CurrentUserDep, jobs: JobsDep) -> ImportOut:
    if not is_playlist_url(body.url) and external.detect(body.url) is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            t(
                "Lien invalide : colle le lien d'une playlist ou d'un album YouTube Music, "
                "YouTube, Spotify, Deezer ou Apple Music",
                "Invalid link: paste a YouTube Music, YouTube, Spotify, Deezer or Apple Music "
                "playlist or album link",
            ),
        )
    await jobs.queue.enqueue("import_playlist", user.id, body.url.strip(), body.create_playlist)
    return ImportOut(accepted=0, playlist_id=None)
