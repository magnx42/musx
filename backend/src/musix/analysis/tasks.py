"""Tâches d'analyse : après chaque téléchargement, à la demande, et en lot (montée de version)."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import multiprocessing
import os
from concurrent.futures import ProcessPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from typing import Any

from sqlalchemy import or_, select

from musix.analysis.analyze import ANALYSIS_VERSION, analyze_file
from musix.api.schemas import TrackOut
from musix.db.base import utcnow
from musix.db.models import Track, TrackAnalysis
from musix.jobs.context import JobContext
from musix.library import storage

log = logging.getLogger("musix.analysis")


def _lower_priority() -> None:
    """Processus d'analyse en priorité basse : le téléchargement et la lecture passent devant."""
    with contextlib.suppress(OSError):
        os.nice(10)


# Processus dédié, et non un thread : essentia garde le verrou global de Python pendant ses
# calculs ; dans un thread, il gelait toute la boucle d'événements jusqu'à 15 s (recherches,
# pochettes, lecture qui attendent). Mesuré : D-038. « spawn » : torch n'aime pas fork.
_executor: ProcessPoolExecutor | None = None


def _pool() -> ProcessPoolExecutor:
    global _executor
    if _executor is None:
        _executor = ProcessPoolExecutor(
            max_workers=1,
            mp_context=multiprocessing.get_context("spawn"),
            initializer=_lower_priority,
        )
    return _executor


def save_analysis(jc: JobContext, track_id: int, data: dict[str, Any]) -> Track | None:
    with jc.db.session_factory() as db:
        track = db.get(Track, track_id)
        if track is None:
            return None
        row = db.get(TrackAnalysis, track_id)
        if row is None:
            row = TrackAnalysis(track_id=track_id, version=data["version"], data=data)
            db.add(row)
        else:
            row.version = data["version"]
            row.data = data
            row.analyzed_at = utcnow()
        track.analysis_version = data["version"]
        track.bpm = data["bpm"] or None
        track.musical_key = data["key"]
        track.camelot = data["camelot"]
        track.lufs = data["loudness"]["integrated_lufs"]
        track.gain_db = data["loudness"]["gain_db"]
        track.mixable = data["mixable"]
        db.commit()
        db.refresh(track)
        db.expunge(track)
        return track


async def analyze_track(
    jc: JobContext,
    track_id: int,
    user_id: int | None = None,
    urgent: bool = False,
    force: bool = False,
) -> None:
    def locate() -> tuple[str | None, bool]:
        with jc.db.session_factory() as db:
            track = db.get(Track, track_id)
            if track is None:
                return None, False
            return track.audio_path, track.analysis_version == ANALYSIS_VERSION

    audio_path, done = await asyncio.to_thread(locate)
    if audio_path is None:
        return
    if done and not force:
        return  # déjà analysé (par une demande prioritaire passée devant)
    path = storage.resolve(jc.settings.media_dir, audio_path)
    await jc.foreground.idle()  # un téléchargement lancé par l'utilisateur passe avant
    await jc.analysis_gate.acquire(urgent)
    try:
        data = await asyncio.get_running_loop().run_in_executor(_pool(), analyze_file, path)
    except BrokenProcessPool:
        # Processus d'analyse mort (mémoire, plantage natif) : on en relance un au prochain.
        global _executor
        _executor = None
        log.exception("processus d'analyse arrêté pendant le morceau %s", track_id)
        return
    except Exception:
        log.exception("analyse du morceau %s en échec", track_id)
        return
    finally:
        await jc.analysis_gate.release()
    track = await asyncio.to_thread(save_analysis, jc, track_id, data)
    if track is not None and user_id is not None:
        # « analysis » (et pas « track ») : pas de toast « Ajouté » ; l'app redemande le plan
        # d'automix si ce morceau est en cours d'écoute (automix dès la première écoute).
        await jc.events.publish(
            user_id,
            {"type": "analysis", "track": TrackOut.build(track).model_dump(mode="json")},
        )
    log.info(
        "morceau %s analysé : %s BPM, %s, mixable=%s",
        track_id,
        data["bpm"],
        data["camelot"],
        data["mixable"],
    )


def outdated_track_ids(jc: JobContext) -> list[int]:
    with jc.db.session_factory() as db:
        return list(
            db.scalars(
                select(Track.id).where(
                    or_(Track.analysis_version.is_(None), Track.analysis_version < ANALYSIS_VERSION)
                )
            )
        )


_tasks: set[asyncio.Task[None]] = set()


def _warm() -> None:
    """Dans le processus d'analyse : charge torch et le modèle de tempo une fois pour toutes."""
    from musix.analysis.analyze import _beat_model

    _beat_model()


async def warm_up() -> None:
    """Démarre le processus d'analyse dès le lancement (D-042) : la première analyse après un
    téléchargement ne paie plus le chargement de torch et du modèle (quelques secondes)."""
    try:
        await asyncio.get_running_loop().run_in_executor(_pool(), _warm)
    except Exception:
        log.warning("préchauffage de l'analyse impossible", exc_info=True)


async def analyze_outdated(jc: JobContext) -> int:
    """Met en file l'analyse des morceaux jamais analysés ou analysés par un ancien algorithme."""
    if not jc.settings.analysis_enabled:
        return 0
    warming = asyncio.get_running_loop().create_task(warm_up())
    _tasks.add(warming)  # référence gardée : sinon la tâche peut être ramassée en cours
    warming.add_done_callback(_tasks.discard)
    ids = await asyncio.to_thread(outdated_track_ids, jc)
    for track_id in ids:
        await jc.queue.enqueue("analyze_track", track_id)
    return len(ids)
