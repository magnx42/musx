"""etat du lecteur et paroles

Revision ID: 426d2c7a95b8
Revises: f36e2a24dd0f
Create Date: 2026-12-04 17:45:06.992038

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

import musix.db.base


# revision identifiers, used by Alembic.
revision: str = '426d2c7a95b8'
down_revision: Union[str, Sequence[str], None] = 'f36e2a24dd0f'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "lyrics",
        sa.Column("track_id", sa.Integer(), nullable=False),
        sa.Column("found", sa.Boolean(), nullable=False),
        sa.Column("synced", sa.Text(), nullable=True),
        sa.Column("plain", sa.Text(), nullable=True),
        sa.Column("instrumental", sa.Boolean(), nullable=False),
        sa.Column("fetched_at", musix.db.base.UTCDateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["track_id"], ["tracks.id"], name=op.f("fk_lyrics_track_id_tracks"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("track_id", name=op.f("pk_lyrics")),
    )
    op.create_table(
        "player_states",
        sa.Column("user_id", sa.Integer(), nullable=False),
        sa.Column("state", sa.JSON(), nullable=False),
        sa.Column("updated_at", musix.db.base.UTCDateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_player_states_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_player_states")),
    )


def downgrade() -> None:
    op.drop_table("player_states")
    op.drop_table("lyrics")
