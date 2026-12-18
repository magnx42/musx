"""Tâches de fond : téléchargement d'un morceau, imports par lot.

Mêmes fonctions pour le worker arq (prod) et l'exécution en ligne (dev/test).
"""

from __future__ import annotations

import asyncio
import logging
import shutil
import time
from dataclasses import replace
from pathlib import Path
from typing import Any

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from musix.api.schemas import JobOut, TrackOut
from musix.db.base import utcnow
from musix.db.models import DownloadJob, Playlist, Track
from musix.i18n import t
from musix.jobs.context import JobContext
from musix.jobs.queue import TaskFn
from musix.library import external, storage
from musix.library.covers_store import write_cover_set
from musix.library.dedupe import find_duplicate, match_artist, match_title
from musix.library.metadata import TrackMeta, resolve_metadata
from musix.library.playlists import append_tracks
from musix.library.purge import purge
from musix.media import audio, covers, musicbrainz
from musix.media.tagging import Tags, write_tags
from musix.youtube.thumbnails import resized, video_thumbnail
from musix.youtube.ytdlp import YOUTUBE_ID, YtDlp, YtDlpError, is_playlist_url

log = logging.getLogger("musix.jobs")

RETRY_DELAYS_S = (15.0, 60.0, 240.0)

# Tout accès SQLite (ou fichier lourd) depuis une coroutine passe par un thread : une écriture
# qui attend un verrou (busy_timeout, 5 s) ne doit jamais figer la boucle d'événements.
blocking = asyncio.to_thread
PROGRESS_MIN_INTERVAL_S = 0.4


async def _publish_job(jc: JobContext, job: DownloadJob) -> None:
    await jc.events.publish(
        job.user_id, {"type": "job", "job": JobOut.build(job).model_dump(mode="json")}
    )


def _add_to_playlist(db: Session, job: DownloadJob, track_id: int) -> None:
    if job.playlist_id is None:
        return
    playlist = db.get(Playlist, job.playlist_id)
    if playlist is not None and all(i.track_id != track_id for i in playlist.items):
        append_tracks(db, playlist, [track_id])


async def _finish_duplicate(jc: JobContext, db: Session, job: DownloadJob, track: Track) -> None:
    def save() -> None:
        job.status = "duplicate"
        job.progress = 1.0
        job.track_id = track.id
        job.error = None
        _add_to_playlist(db, job, track.id)
        db.commit()

    await blocking(save)
    await _publish_job(jc, job)


async def download_track(jc: JobContext, job_id: int) -> None:
    with jc.db.session_factory() as db:
        # Réservation atomique : seul l'appel qui fait passer le job de « queued » à
        # « downloading » le traite (une double mise en file ne télécharge jamais deux fois).
        def claim() -> DownloadJob | None:
            claimed = db.execute(
                update(DownloadJob)
                .where(DownloadJob.id == job_id, DownloadJob.status == "queued")
                .values(status="downloading", progress=0.0, error=None)
            )
            db.commit()
            if getattr(claimed, "rowcount", 0) != 1:
                return None
            return db.get(DownloadJob, job_id)

        job = await blocking(claim)
        if job is None:
            return
        hint: dict[str, Any] = dict(job.hint or {})

        existing = await blocking(
            find_duplicate,
            db,
            youtube_id=job.youtube_id,
            artist=", ".join(hint.get("artists") or []),
            title=str(hint.get("title") or ""),
            duration_s=hint.get("duration_s"),
        )
        if existing is not None:
            await _finish_duplicate(jc, db, job, existing)
            return

        job.attempts += 1
        await blocking(db.commit)
        await _publish_job(jc, job)

        workdir = jc.settings.data_dir / "tmp" / f"job-{job.id}-{job.attempts}"
        try:
            # Lancé par l'utilisateur : voie prioritaire (et les analyses attendent). Fond (radio,
            # recommandations) : 2 à la fois au plus, pour ne pas lui voler réseau et CPU.
            if hint.get("radio"):
                await jc.foreground.idle()  # ce que l'utilisateur vient de lancer passe d'abord
                async with jc.background_downloads:
                    track = await _download_and_store(jc, db, job, hint, workdir)
            else:
                async with jc.foreground.running():
                    track = await _download_and_store(jc, db, job, hint, workdir)
        except YtDlpError as exc:
            await _handle_failure(jc, db, job, str(exc), retryable=exc.retryable, detail=exc.detail)
            return
        except (audio.AudioError, covers.CoverError, OSError, ValueError) as exc:
            log.exception("job %s : échec du traitement", job.id)
            await _handle_failure(
                jc,
                db,
                job,
                t(f"Traitement impossible : {exc}", f"Processing failed: {exc}"),
                retryable=False,
            )
            return
        finally:
            shutil.rmtree(workdir, ignore_errors=True)

        if track is None:
            return  # doublon détecté après téléchargement, déjà publié

        def save_done() -> None:
            # Insertion du morceau et fin du job dans une seule transaction courte.
            db.add(track)
            db.flush()
            job.status = "done"
            job.progress = 1.0
            job.track_id = track.id
            _add_to_playlist(db, job, track.id)
            db.commit()

        await blocking(save_done)
        await _publish_job(jc, job)
        await jc.queue.enqueue("enrich_track", track.id)
        if jc.settings.analysis_enabled:
            # Lancé par l'utilisateur (pas un téléchargement d'avance de la radio) : prioritaire.
            await jc.queue.enqueue("analyze_track", track.id, job.user_id, not track.radio)
        if not track.radio:  # la radio télécharge en silence (pas de « Ajouté : … »)
            await jc.events.publish(
                job.user_id,
                {"type": "track", "track": TrackOut.build(track).model_dump(mode="json")},
            )


async def _handle_failure(
    jc: JobContext,
    db: Session,
    job: DownloadJob,
    message: str,
    *,
    retryable: bool,
    detail: str = "",
) -> None:
    if detail:
        log.warning("job %s : %s | %s", job.id, message, detail[-300:])
    if retryable and job.attempts < jc.settings.download_max_attempts:
        delay = RETRY_DELAYS_S[min(job.attempts - 1, len(RETRY_DELAYS_S) - 1)]
        job.status = "queued"
        attempts = f"{job.attempts}/{jc.settings.download_max_attempts}"
        job.error = message + t(f" (essai {attempts})", f" (attempt {attempts})")
        await blocking(db.commit)
        await _publish_job(jc, job)
        await jc.queue.enqueue("download_track", job.id, defer_s=delay)
        return
    job.status = "error"
    job.error = message
    await blocking(db.commit)
    await _publish_job(jc, job)


async def _download_and_store(
    jc: JobContext, db: Session, job: DownloadJob, hint: dict[str, Any], workdir: Path
) -> Track | None:
    last_sent = 0.0

    async def on_progress(fraction: float) -> None:
        nonlocal last_sent
        now = time.monotonic()
        if now - last_sent < PROGRESS_MIN_INTERVAL_S and fraction < 1.0:
            return
        last_sent = now
        job.progress = round(fraction * 0.9, 3)  # 10 % restants : traitement
        await _publish_job(jc, job)

    started = time.monotonic()
    await jc.throttle.wait(priority=not hint.get("radio"))
    waited = time.monotonic() - started
    result = await jc.downloader.download_audio(
        job.youtube_id,
        workdir,
        remove_offtopic=hint.get("kind") in {"clip", "other"},
        on_progress=on_progress,
    )

    fetched = time.monotonic() - started
    job.status = "processing"
    job.progress = 0.92
    await blocking(db.commit)
    await _publish_job(jc, job)
    # Pochette récupérée PENDANT le traitement audio (réseau // ffmpeg), pas après.
    cover_task = asyncio.create_task(_cover(jc, job.youtube_id, hint, result.info))

    source = result.path
    info = await audio.probe(source)
    prepared = workdir / "prepared.m4a"
    transcoded = audio.needs_transcode(source, info)
    if transcoded:
        await audio.transcode_to_aac(source, prepared)
    else:
        await audio.remux_faststart(source, prepared)
    final_info = await audio.probe(prepared)

    meta = resolve_metadata(hint, result.info)
    duplicate = await blocking(
        find_duplicate,
        db,
        youtube_id=None,
        artist=meta.artist,
        title=meta.title,
        duration_s=final_info.duration_s,
    )
    if duplicate is not None:
        cover_task.cancel()
        await _finish_duplicate(jc, db, job, duplicate)
        return None

    # MusicBrainz et la détection des silences ne retardent plus la lecture : ils passent après
    # (tâche « enrich_track », qui ne touche qu'à la base, jamais au fichier en cours d'écoute).
    cover_bytes = await cover_task
    await blocking(
        write_tags,
        prepared,
        Tags(
            title=meta.title,
            artist=meta.artist,
            album=meta.album,
            album_artist=meta.album_artist,
            year=meta.year,
            track_number=meta.track_number,
        ),
        cover_bytes,
    )

    media_dir = jc.settings.media_dir
    audio_rel = storage.new_audio_path(job.youtube_id)
    audio_abs = storage.resolve(media_dir, audio_rel)
    audio_abs.parent.mkdir(parents=True, exist_ok=True)
    await blocking(shutil.move, prepared, audio_abs)
    cover_rel: str | None = None
    if cover_bytes:
        # Jeu AVIF 160 / 480 / 1200 px (le JPEG reste dans les tags du fichier audio).
        cover_rel = await blocking(write_cover_set, media_dir, job.youtube_id, cover_bytes)

    log.info(
        "téléchargement %s : limiteur %.1f s, yt-dlp %.1f s, traitement %.1f s",
        job.youtube_id,
        waited,
        fetched - waited,
        time.monotonic() - started - fetched,
    )
    # Non inséré ici : l'appelant l'insère dans la même transaction que la fin du job.
    return Track(
        youtube_id=job.youtube_id,
        source_kind=str(hint.get("kind") or "other"),
        radio=bool(hint.get("radio")),
        title=meta.title,
        artist=meta.artist,
        album=meta.album,
        album_artist=meta.album_artist,
        year=meta.year,
        track_number=meta.track_number,
        musicbrainz_recording_id=meta.musicbrainz_id,
        match_artist=match_artist(meta.artist),
        match_title=match_title(meta.title),
        duration_s=round(final_info.duration_s, 3),
        trim_start_s=0.0,  # rognage des silences : calculé juste après par enrich_track
        trim_end_s=None,
        audio_path=audio_rel,
        cover_path=cover_rel,
        file_size=audio_abs.stat().st_size,
        codec=final_info.codec,
        bitrate_kbps=final_info.bitrate_kbps,
        sample_rate=final_info.sample_rate,
        transcoded=transcoded,
    )


async def _enrich(jc: JobContext, meta: TrackMeta, duration_s: float) -> TrackMeta:
    """Complète année / album / numéro de piste via MusicBrainz si la correspondance est sûre."""
    if not jc.settings.musicbrainz_enabled:
        return meta
    match = await musicbrainz.lookup(
        jc.http,
        title=meta.title,
        artist=meta.artist,
        duration_s=duration_s,
        contact=jc.settings.musicbrainz_contact,
    )
    if match is None:
        return meta
    return replace(
        meta,
        album=meta.album or match.album,
        album_artist=meta.album_artist or (meta.artist if match.album else None),
        year=meta.year or match.year,
        # Le numéro de piste MusicBrainz n'a de sens que si l'album vient aussi de MusicBrainz.
        track_number=meta.track_number or (match.track_number if not meta.album else None),
        musicbrainz_id=match.recording_id,
    )


async def _cover(
    jc: JobContext, youtube_id: str, hint: dict[str, Any], info: dict[str, Any]
) -> bytes | None:
    if jc.settings.downloader == "fake":
        return None  # tests : aucune requête réseau
    urls: list[str] = []
    hinted = hint.get("thumbnail")
    if isinstance(hinted, str) and "googleusercontent.com" in hinted:
        urls.append(resized(hinted, 1200) or hinted)
    info_thumb = info.get("thumbnail")
    if isinstance(info_thumb, str):
        urls.append(info_thumb)
    urls.append(video_thumbnail(youtube_id))
    for url in urls:
        try:
            return await covers.square_jpeg(await covers.fetch_image(jc.http, url))
        except covers.CoverError:
            continue
        except Exception:
            log.warning("pochette %s illisible", url, exc_info=True)
    return None


# --- Reprise après redémarrage -------------------------------------------------------------

INTERRUPTED = ("queued", "downloading", "processing")


async def recover_jobs(jc: JobContext) -> int:
    """Remet en file les jobs interrompus (redémarrage, crash, coupure de courant).

    Appelé au démarrage du seul processus qui exécute les jobs : le worker en prod, l'API en dev.
    Les fichiers temporaires d'une tentative interrompue sont dans `tmp/` et repartent de zéro.
    """

    def requeue() -> list[int]:
        with jc.db.session_factory() as db:
            jobs = list(db.scalars(select(DownloadJob).where(DownloadJob.status.in_(INTERRUPTED))))
            for job in jobs:
                job.status = "queued"
                job.progress = 0.0
            db.commit()
            return [job.id for job in jobs]

    ids = await blocking(requeue)
    for job_id in ids:
        await jc.queue.enqueue("download_track", job_id)
    if ids:
        log.info("%d téléchargement(s) interrompu(s) remis en file", len(ids))
    return len(ids)


# --- Imports par lot -----------------------------------------------------------------------


def parse_text_list(text: str, limit: int = 500) -> list[str]:
    """Une requête par ligne non vide (« Artiste - Titre »), sans doublons, ordre conservé."""
    seen: set[str] = set()
    lines: list[str] = []
    for raw in text.splitlines():
        line = " ".join(raw.strip().lstrip("-•*0123456789. ").split())[:200]
        key = line.casefold()
        if line and key not in seen:
            seen.add(key)
            lines.append(line)
    return lines[:limit]


async def _create_job(
    jc: JobContext,
    db: Session,
    user_id: int,
    youtube_id: str,
    hint: dict[str, Any],
    playlist_id: int | None,
    *,
    status: str = "queued",
    error: str | None = None,
) -> DownloadJob:
    job = DownloadJob(
        user_id=user_id,
        youtube_id=youtube_id,
        hint=hint,
        playlist_id=playlist_id,
        status=status,
        error=error,
        created_at=utcnow(),
    )

    def save() -> None:
        db.add(job)
        db.commit()

    await blocking(save)
    await _publish_job(jc, job)
    if status == "queued":
        await jc.queue.enqueue("download_track", job.id)
    return job


async def import_text(
    jc: JobContext, user_id: int, lines: list[str], playlist_id: int | None
) -> None:
    resolved = 0
    for index, line in enumerate(lines):
        await jc.events.publish(
            user_id, {"type": "import", "done": index, "total": len(lines), "current": line}
        )
        with jc.db.session_factory() as db:
            try:
                best = await jc.search.best_match(line)
            except Exception:
                log.warning("import : recherche « %s » en échec", line, exc_info=True)
                best = None
            if best is None:
                await _create_job(
                    jc,
                    db,
                    user_id,
                    "",
                    {"query": line, "title": line},
                    playlist_id,
                    status="error",
                    error=t(
                        "Aucun résultat assez sûr : cherche-le à la main.",
                        "No confident match: search for it manually.",
                    ),
                )
                continue
            c = best.candidate
            await _create_job(
                jc,
                db,
                user_id,
                c.youtube_id,
                {
                    "title": c.title,
                    "artists": c.artists,
                    "album": c.album,
                    "duration_s": c.duration_s,
                    "thumbnail": c.thumbnail,
                    "kind": best.kind,
                    "query": line,
                },
                playlist_id,
            )
            resolved += 1
    await jc.events.publish(
        user_id,
        {"type": "import", "done": len(lines), "total": len(lines), "resolved": resolved},
    )


async def import_playlist(jc: JobContext, user_id: int, url: str, create_playlist: bool) -> None:
    if not is_playlist_url(url):
        await _import_external(jc, user_id, url, create_playlist)
        return
    ytdlp = YtDlp(jc.settings)
    await jc.throttle.wait()
    try:
        title, entries = await ytdlp.playlist_entries(url)
    except (YtDlpError, ValueError) as exc:
        await jc.events.publish(user_id, {"type": "import", "error": str(exc)})
        return
    with jc.db.session_factory() as db:
        playlist_id: int | None = None
        if create_playlist:
            playlist = Playlist(user_id=user_id, name=title[:200])

            def save_playlist() -> None:
                db.add(playlist)
                db.commit()

            await blocking(save_playlist)
            playlist_id = playlist.id
        count = 0
        for entry in entries[:500]:
            youtube_id = str(entry.get("id") or "")
            if not YOUTUBE_ID.match(youtube_id):
                continue
            channel = str(entry.get("channel") or entry.get("uploader") or "")
            await _create_job(
                jc,
                db,
                user_id,
                youtube_id,
                {
                    "title": entry.get("title"),
                    "artists": [channel.removesuffix(" - Topic")] if channel else [],
                    "duration_s": entry.get("duration"),
                    "kind": "official" if channel.endswith(" - Topic") else "other",
                },
                playlist_id,
            )
            count += 1
    await jc.events.publish(
        user_id,
        {"type": "import", "done": count, "total": count, "playlist_id": playlist_id},
    )


async def _import_external(jc: JobContext, user_id: int, url: str, create_playlist: bool) -> None:
    """Playlist Deezer, Spotify ou Apple Music (D-065) : chaque morceau est cherché sur YouTube
    Music comme une ligne d'import texte."""
    try:
        playlist = await external.fetch_playlist(jc.http, url)
    except external.ExternalError as exc:
        await jc.events.publish(user_id, {"type": "import", "error": str(exc)})
        return
    except Exception:
        log.warning("import : lecture de %s en échec", url, exc_info=True)
        await jc.events.publish(
            user_id,
            {
                "type": "import",
                "error": t("Playlist illisible pour le moment.", "Playlist unreadable for now."),
            },
        )
        return
    playlist_id: int | None = None
    if create_playlist:

        def save_playlist() -> int:
            with jc.db.session_factory() as db:
                row = Playlist(user_id=user_id, name=playlist.title[:200])
                db.add(row)
                db.commit()
                return row.id

        playlist_id = await blocking(save_playlist)
    log.info("import %s : %d morceaux (%s)", playlist.service, len(playlist.tracks), playlist.title)
    await import_text(jc, user_id, [track.query for track in playlist.tracks], playlist_id)


async def purge_unlistened(jc: JobContext) -> int:
    """Purge quotidienne d'un an (règles dans musix.library.purge)."""

    def run() -> int:
        with jc.db.session_factory() as db:
            return purge(db, jc.settings.media_dir)

    return await blocking(run)


async def convert_legacy_covers(jc: JobContext) -> int:
    """Anciennes pochettes JPEG 1200 px (~400 Ko) → jeu AVIF 160 / 480 / 1200 px. Au démarrage,
    en fond, une à la fois. Le JPEG est gardé : une file mémorisée sur le téléphone peut encore
    pointer dessus (adresses en cache « immutable »)."""

    def legacy() -> list[tuple[int, str, str]]:
        with jc.db.session_factory() as db:
            rows = db.execute(
                select(Track.id, Track.cover_path, Track.youtube_id).where(
                    Track.cover_path.like("%.jpg")
                )
            ).all()
            return [(i, c, y or f"track{i}") for i, c, y in rows if c]

    def convert(track_id: int, old: str, key: str) -> bool:
        path = storage.resolve(jc.settings.media_dir, old)
        if not path.is_file():
            return False
        new_rel = write_cover_set(jc.settings.media_dir, key, path.read_bytes())
        with jc.db.session_factory() as db:
            track = db.get(Track, track_id)
            if track is None or track.cover_path != old:
                storage.delete_cover(jc.settings.media_dir, new_rel)
                return False
            track.cover_path = new_rel
            db.commit()
        return True

    done = 0
    for track_id, old, key in await blocking(legacy):
        try:
            done += await blocking(convert, track_id, old, key)
        except Exception:
            log.warning("pochette %s non convertie", track_id, exc_info=True)
    if done:
        log.info("%s pochettes converties en AVIF", done)
    return done


async def enrich_track(jc: JobContext, track_id: int) -> None:
    """Après le téléchargement (le morceau est déjà jouable) : rognage des silences et
    MusicBrainz (année, album, n° de piste). Base seulement : le fichier n'est pas réécrit, donc
    aucune coupure si le morceau est en cours d'écoute."""

    def load() -> tuple[Path, TrackMeta, float] | None:
        with jc.db.session_factory() as db:
            track = db.get(Track, track_id)
            if track is None:
                return None
            meta = TrackMeta(
                title=track.title,
                artist=track.artist,
                album=track.album,
                album_artist=track.album_artist,
                year=track.year,
                track_number=track.track_number,
            )
            return storage.resolve(jc.settings.media_dir, track.audio_path), meta, track.duration_s

    loaded = await blocking(load)
    if loaded is None:
        return
    path, meta, duration = loaded
    try:
        trim_start, trim_end = await audio.detect_trim(path, duration)
    except audio.AudioError:
        trim_start, trim_end = 0.0, None
    try:
        meta = await _enrich(jc, meta, duration)
    except Exception:
        log.warning("MusicBrainz indisponible pour %s", track_id, exc_info=True)

    def save() -> None:
        with jc.db.session_factory() as db:
            track = db.get(Track, track_id)
            if track is None:
                return
            track.trim_start_s = trim_start
            track.trim_end_s = trim_end
            track.album = meta.album
            track.album_artist = meta.album_artist
            track.year = meta.year
            track.track_number = meta.track_number
            track.musicbrainz_recording_id = meta.musicbrainz_id
            db.commit()

    await blocking(save)


async def _separate(
    jc: JobContext, track_id: int, user_id: int | None = None, urgent: bool = True
) -> None:
    from musix.analysis.karaoke import separate_track  # import paresseux : torch

    await separate_track(jc, track_id, user_id, urgent)


async def _prefetch_artist(jc: JobContext, name: str) -> None:
    from musix.library.artist_catalog import prefetch_artist  # évite un import circulaire

    await prefetch_artist(jc, name)


async def _analyze(
    jc: JobContext,
    track_id: int,
    user_id: int | None = None,
    urgent: bool = False,
    force: bool = False,
) -> None:
    from musix.analysis.tasks import analyze_track  # import paresseux : numpy/essentia

    await analyze_track(jc, track_id, user_id, urgent, force)


TASKS: dict[str, TaskFn] = {
    "download_track": download_track,
    "enrich_track": enrich_track,
    "prefetch_artist": _prefetch_artist,
    "separate_track": _separate,
    "analyze_track": _analyze,
    "import_text": import_text,
    "import_playlist": import_playlist,
}
