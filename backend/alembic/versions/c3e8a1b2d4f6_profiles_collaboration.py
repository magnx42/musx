"""Profil (photo), photo de playlist, playlists collaboratives (D-036)

Revision ID: c3e8a1b2d4f6
Revises: b7d1e2f3a4c5
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

import musix.db.base

revision = "c3e8a1b2d4f6"
down_revision = "b7d1e2f3a4c5"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.add_column(sa.Column("avatar_path", sa.String(length=512), nullable=True))
    with op.batch_alter_table("playlists", schema=None) as batch_op:
        batch_op.add_column(sa.Column("cover_path", sa.String(length=512), nullable=True))
    with op.batch_alter_table("playlist_items", schema=None) as batch_op:
        batch_op.add_column(sa.Column("added_by", sa.Integer(), nullable=True))
        batch_op.create_foreign_key(
            "fk_playlist_items_added_by_users", "users", ["added_by"], ["id"], ondelete="SET NULL"
        )
    op.create_table(
        "playlist_members",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("playlist_id", sa.Integer(), nullable=False),
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("added_at", musix.db.base.UTCDateTime(), nullable=False),
        sa.ForeignKeyConstraint(["playlist_id"], ["playlists.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("playlist_id", "user_id"),
    )
    op.create_index("ix_playlist_members_playlist_id", "playlist_members", ["playlist_id"])
    op.create_index("ix_playlist_members_user_id", "playlist_members", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_playlist_members_user_id", table_name="playlist_members")
    op.drop_index("ix_playlist_members_playlist_id", table_name="playlist_members")
    op.drop_table("playlist_members")
    with op.batch_alter_table("playlist_items", schema=None) as batch_op:
        batch_op.drop_constraint("fk_playlist_items_added_by_users", type_="foreignkey")
        batch_op.drop_column("added_by")
    with op.batch_alter_table("playlists", schema=None) as batch_op:
        batch_op.drop_column("cover_path")
    with op.batch_alter_table("users", schema=None) as batch_op:
        batch_op.drop_column("avatar_path")
