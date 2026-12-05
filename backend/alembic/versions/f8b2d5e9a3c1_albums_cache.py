"""Albums en cache (D-048)

Revision ID: f8b2d5e9a3c1
Revises: e6a1c4d8f2b9
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import musix.db.base

revision = "f8b2d5e9a3c1"
down_revision = "e6a1c4d8f2b9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "albums",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("browse_id", sa.String(length=64), nullable=False),
        sa.Column("title", sa.String(length=255), nullable=False),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.Column("fetched_at", musix.db.base.UTCDateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_albums_browse_id", "albums", ["browse_id"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_albums_browse_id", table_name="albums")
    op.drop_table("albums")
