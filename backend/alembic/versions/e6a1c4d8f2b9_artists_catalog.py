"""Catalogue d'artistes (D-043)

Revision ID: e6a1c4d8f2b9
Revises: d4f9b2c3e5a7
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import musix.db.base

revision = "e6a1c4d8f2b9"
down_revision = "d4f9b2c3e5a7"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "artists",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("match_name", sa.String(length=255), nullable=False),
        sa.Column("name", sa.String(length=255), nullable=False),
        sa.Column("browse_id", sa.String(length=64), nullable=True),
        sa.Column("photo_path", sa.String(length=512), nullable=True),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.Column("found", sa.Boolean(), nullable=False),
        sa.Column("fetched_at", musix.db.base.UTCDateTime(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_artists_match_name", "artists", ["match_name"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_artists_match_name", table_name="artists")
    op.drop_table("artists")
