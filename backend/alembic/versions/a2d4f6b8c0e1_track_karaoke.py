"""Karaoké : instrumental par morceau (D-050)

Revision ID: a2d4f6b8c0e1
Revises: f8b2d5e9a3c1
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "a2d4f6b8c0e1"
down_revision = "f8b2d5e9a3c1"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("tracks", schema=None) as batch_op:
        batch_op.add_column(sa.Column("karaoke_path", sa.String(length=512), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("tracks", schema=None) as batch_op:
        batch_op.drop_column("karaoke_path")

    # Sous SQLite, supprimer des colonnes recrée `tracks` et emporte ses triggers FTS : on les
    # recrée (copie figée de musix.db.fts au moment de cette migration).
    for name in ("tracks_fts_ai", "tracks_fts_ad", "tracks_fts_au"):
        op.execute(f"DROP TRIGGER IF EXISTS {name}")
    op.execute("""CREATE TRIGGER tracks_fts_ai AFTER INSERT ON tracks BEGIN
        INSERT INTO tracks_fts(rowid, title, artist, album)
        VALUES (new.id, new.title, new.artist, coalesce(new.album, ''));
    END""")
    op.execute("""CREATE TRIGGER tracks_fts_ad AFTER DELETE ON tracks BEGIN
        INSERT INTO tracks_fts(tracks_fts, rowid, title, artist, album)
        VALUES ('delete', old.id, old.title, old.artist, coalesce(old.album, ''));
    END""")
    op.execute("""CREATE TRIGGER tracks_fts_au AFTER UPDATE OF title, artist, album ON tracks
    BEGIN
        INSERT INTO tracks_fts(tracks_fts, rowid, title, artist, album)
        VALUES ('delete', old.id, old.title, old.artist, coalesce(old.album, ''));
        INSERT INTO tracks_fts(rowid, title, artist, album)
        VALUES (new.id, new.title, new.artist, coalesce(new.album, ''));
    END""")
    op.execute("INSERT INTO tracks_fts(tracks_fts) VALUES('rebuild')")
    # ### end Alembic commands ###
