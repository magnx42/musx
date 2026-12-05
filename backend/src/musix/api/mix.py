"""Plans de transition automix (le client les exécute ; aucune décision musicale côté client)."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, status
from starlette.concurrency import run_in_threadpool

from musix.analysis.analyze import ANALYSIS_VERSION
from musix.automix.planner import MixSettings, plan_transition
from musix.db.models import Track, TrackAnalysis
from musix.deps import CurrentUserDep, DbDep, JobsDep, SettingsDep
from musix.i18n import t

router = APIRouter(prefix="/api/mix", tags=["mix"])


@router.get("/plan")
async def get_plan(
    db: DbDep,
    user: CurrentUserDep,
    jobs: JobsDep,
    settings: SettingsDep,
    from_id: Annotated[int, Query(alias="from")],
    to_id: Annotated[int, Query(alias="to")],
    max_seconds: Annotated[float, Query(alias="max", ge=2, le=40)] = 12.0,
    crossfade: Annotated[float, Query(ge=1, le=12)] = 6.0,
    intensity: Annotated[float, Query(ge=0, le=1)] = 0.6,
    stretch: bool = True,
) -> dict[str, Any]:
    def compute() -> tuple[dict[str, Any], list[int]]:
        a = db.get(Track, from_id)
        b = db.get(Track, to_id)
        if a is None or b is None:
            raise HTTPException(
                status.HTTP_404_NOT_FOUND, t("Morceau introuvable", "Track not found")
            )
        analysis_a = db.get(TrackAnalysis, from_id)
        analysis_b = db.get(TrackAnalysis, to_id)
        plan = plan_transition(
            analysis_a.data if analysis_a else None,
            analysis_b.data if analysis_b else None,
            a_trim_end=a.trim_end_s,
            a_duration=a.duration_s,
            b_trim_start=b.trim_start_s,
            settings=MixSettings(
                max_transition_seconds=max_seconds,
                crossfade_seconds=crossfade,
                intensity=intensity,
                time_stretch=stretch,
            ),
        )
        missing = [t.id for t in (a, b) if t.analysis_version != ANALYSIS_VERSION]
        return {"from": from_id, "to": to_id, **plan.to_json()}, missing

    plan, missing = await run_in_threadpool(compute)
    # Plan demandé = morceau en cours d'écoute (et le suivant) : s'il attend encore son analyse
    # (arrivé par la radio, file chargée), il passe en tête pour avoir l'automix à temps.
    if settings.analysis_enabled:
        for track_id in missing:
            if track_id not in jobs.urgent_analyses:
                jobs.urgent_analyses.add(track_id)
                await jobs.queue.enqueue("analyze_track", track_id, user.id, True)
    return plan
