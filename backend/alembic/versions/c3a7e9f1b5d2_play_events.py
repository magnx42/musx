"""Écoutes datées (bilan de l'année, playlists automatiques)

Revision ID: c3a7e9f1b5d2
Revises: b9e3c7d1f2a4
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

from musix.db.base import UTCDateTime

revision = "c3a7e9f1b5d2"
down_revision = "b9e3c7d1f2a4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "play_events",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("track_id", sa.Integer(), nullable=False),
        sa.Column("played_at", UTCDateTime(), nullable=False),
        sa.Column("utc_offset_min", sa.Integer(), nullable=True),
        sa.Column("plays", sa.Integer(), server_default="1", nullable=False),
        sa.Column("estimated", sa.Boolean(), server_default="0", nullable=False),
        sa.ForeignKeyConstraint(["track_id"], ["tracks.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    with op.batch_alter_table("play_events", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_play_events_track_id"), ["track_id"], unique=False)
        batch_op.create_index("ix_play_events_user_played", ["user_id", "played_at"], unique=False)
    # Les compteurs d'avant deviennent une écoute « estimée » par morceau : le bilan de l'année
    # les compte, sans inventer d'heure ni de jour.
    op.execute(
        "INSERT INTO play_events (user_id, track_id, played_at, plays, estimated) "
        "SELECT user_id, track_id, last_played_at, play_count, 1 FROM user_tracks "
        "WHERE play_count > 0 AND last_played_at IS NOT NULL"
    )


def downgrade() -> None:
    with op.batch_alter_table("play_events", schema=None) as batch_op:
        batch_op.drop_index("ix_play_events_user_played")
        batch_op.drop_index(batch_op.f("ix_play_events_track_id"))
    op.drop_table("play_events")
