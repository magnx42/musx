"""playlists.last_played_at (purge d'un an : les playlists écoutées protègent leurs morceaux)

Revision ID: b7d1e2f3a4c5
Revises: 96fff72b28eb
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import musix.db.base

revision = "b7d1e2f3a4c5"
down_revision = "96fff72b28eb"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("playlists", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("last_played_at", musix.db.base.UTCDateTime(), nullable=True)
        )


def downgrade() -> None:
    with op.batch_alter_table("playlists", schema=None) as batch_op:
        batch_op.drop_column("last_played_at")
