"""Partage de l'écoute en cours avec les amis

Revision ID: a5d8e2f7c4b1
Revises: c3a7e9f1b5d2
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "a5d8e2f7c4b1"
down_revision = "c3a7e9f1b5d2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.add_column(
            sa.Column("share_listening", sa.Boolean(), server_default="1", nullable=False)
        )


def downgrade() -> None:
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.drop_column("share_listening")
