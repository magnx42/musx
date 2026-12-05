"""Tâche karaoké (D-050) : instrumental d'un morceau, à la demande, en file d'analyse."""

from __future__ import annotations

import asyncio
import logging
import tempfile
from concurrent.futures.process import BrokenProcessPool
from pathlib import Path

from musix.analysis import tasks as analysis_tasks
from musix.analysis.separate import RATE, separate_instrumental
from musix.api.schemas import TrackOut
from musix.db.models import Track
from musix.jobs.context import JobContext
from musix.library import storage
from musix.youtube.process import run

log = logging.getLogger("musix.karaoke")


def karaoke_path_for(audio_path: str) -> str:
    """`audio/ab/abc-123.m4a` → `karaoke/ab/abc-123-karaoke.m4a`."""
    name = Path(audio_path).with_suffix("").name
    return f"karaoke/{name[:2].lower()}/{name}-karaoke.m4a"


async def separate_track(
    jc: JobContext, track_id: int, user_id: int | None = None, urgent: bool = True
) -> None:
    def locate() -> tuple[str | None, str | None]:
        with jc.db.session_factory() as db:
            track = db.get(Track, track_id)
            return (track.audio_path, track.karaoke_path) if track else (None, None)

    audio_path, existing = await asyncio.to_thread(locate)
    if audio_path is None or existing:
        return
    source = storage.resolve(jc.settings.media_dir, audio_path)
    rel = karaoke_path_for(audio_path)
    target = storage.resolve(jc.settings.media_dir, rel)
    target.parent.mkdir(parents=True, exist_ok=True)
    await jc.foreground.idle()
    await jc.analysis_gate.acquire(urgent)
    try:
        with tempfile.TemporaryDirectory(
            prefix="musix-karaoke-", dir=jc.settings.data_dir / "tmp"
        ) as tmp:
            raw = Path(tmp) / "instrumental.f32"
            loop = asyncio.get_running_loop()
            vocal_share = await loop.run_in_executor(
                analysis_tasks._pool(), separate_instrumental, source, raw
            )
            # Encodage unique (nouveau signal) en AAC 256k, moov en tête : lecture immédiate.
            code, _, err = await run(
                [
                    "ffmpeg",
                    "-nostdin",
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-y",
                    "-f",
                    "f32le",
                    "-ar",
                    str(RATE),
                    "-ac",
                    "2",
                    "-i",
                    str(raw),
                    "-c:a",
                    "aac",
                    "-b:a",
                    "256k",
                    "-movflags",
                    "+faststart",
                    str(target),
                ],
                timeout_s=600,
            )
            if code != 0:
                raise RuntimeError(err.decode(errors="replace")[-300:])
    except BrokenProcessPool:
        analysis_tasks._executor = None
        log.exception("processus d'analyse arrêté pendant le karaoké du morceau %s", track_id)
        return
    except Exception:
        log.exception("karaoké du morceau %s en échec", track_id)
        target.unlink(missing_ok=True)
        return
    finally:
        await jc.analysis_gate.release()

    def save() -> Track | None:
        with jc.db.session_factory() as db:
            track = db.get(Track, track_id)
            if track is None:
                return None
            track.karaoke_path = rel
            db.commit()
            return track

    track = await asyncio.to_thread(save)
    jc.karaoke_requested.discard(track_id)
    log.info("karaoké prêt", extra={"track": track_id, "vocal_share": round(vocal_share, 3)})
    if track is not None and user_id is not None:
        await jc.events.publish(
            user_id, {"type": "karaoke", "track": TrackOut.build(track).model_dump(mode="json")}
        )
