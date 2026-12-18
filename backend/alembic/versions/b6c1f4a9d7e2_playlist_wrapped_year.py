"""Playlist « Mix <année> » créée depuis la rétro

Revision ID: b6c1f4a9d7e2
Revises: a5d8e2f7c4b1
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "b6c1f4a9d7e2"
down_revision = "a5d8e2f7c4b1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("playlists", sa.Column("wrapped_year", sa.Integer(), nullable=True))
    op.create_index(
        "ix_playlists_user_wrapped_year", "playlists", ["user_id", "wrapped_year"], unique=True
    )


def downgrade() -> None:
    op.drop_index("ix_playlists_user_wrapped_year", table_name="playlists")
    op.drop_column("playlists", "wrapped_year")
