"""Normalisation vers -11 LUFS au lieu de -14 (D-067) : gains recalculés sans réanalyse

Revision ID: c8e2a5d1f3b7
Revises: b6c1f4a9d7e2
"""

from __future__ import annotations

import json

import sqlalchemy as sa
from alembic import op

revision = "c8e2a5d1f3b7"
down_revision = "b6c1f4a9d7e2"
branch_labels = None
depends_on = None


def _recompute(target: float) -> None:
    """Même formule que `normalization_gain` (figée ici : une migration ne doit pas changer
    si le code évolue), à partir de la sonie et du true peak gardés dans l'analyse."""
    bind = op.get_bind()
    rows = bind.execute(sa.text("SELECT track_id, data FROM track_analyses")).all()
    for track_id, raw in rows:
        data = json.loads(raw) if isinstance(raw, str) else raw
        loudness = (data or {}).get("loudness") or {}
        lufs, peak = loudness.get("integrated_lufs"), loudness.get("true_peak_db")
        if lufs is None or peak is None:
            continue
        gain = round(float(min(target - lufs, -1.0 - peak, 12.0)), 2)
        loudness["gain_db"] = gain
        bind.execute(
            sa.text("UPDATE track_analyses SET data = :data WHERE track_id = :id"),
            {"data": json.dumps(data), "id": track_id},
        )
        bind.execute(
            sa.text("UPDATE tracks SET gain_db = :gain WHERE id = :id"),
            {"gain": gain, "id": track_id},
        )


def upgrade() -> None:
    _recompute(-11.0)


def downgrade() -> None:
    _recompute(-14.0)
