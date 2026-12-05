"""Index plein texte SQLite FTS5 sur les morceaux (titre, artiste, album).

Table FTS « external content » synchronisée par triggers. Les accents sont ignorés
(`remove_diacritics 2`) et la recherche se fait par préfixe (« beyon » → « Beyoncé »).
"""

from __future__ import annotations

import re

from sqlalchemy import Connection, text

FTS_DDL: tuple[str, ...] = (
    """CREATE VIRTUAL TABLE IF NOT EXISTS tracks_fts USING fts5(
        title, artist, album, content='tracks', content_rowid='id',
        tokenize='unicode61 remove_diacritics 2'
    )""",
    """CREATE TRIGGER IF NOT EXISTS tracks_fts_ai AFTER INSERT ON tracks BEGIN
        INSERT INTO tracks_fts(rowid, title, artist, album)
        VALUES (new.id, new.title, new.artist, coalesce(new.album, ''));
    END""",
    """CREATE TRIGGER IF NOT EXISTS tracks_fts_ad AFTER DELETE ON tracks BEGIN
        INSERT INTO tracks_fts(tracks_fts, rowid, title, artist, album)
        VALUES ('delete', old.id, old.title, old.artist, coalesce(old.album, ''));
    END""",
    """CREATE TRIGGER IF NOT EXISTS tracks_fts_au AFTER UPDATE OF title, artist, album ON tracks
    BEGIN
        INSERT INTO tracks_fts(tracks_fts, rowid, title, artist, album)
        VALUES ('delete', old.id, old.title, old.artist, coalesce(old.album, ''));
        INSERT INTO tracks_fts(rowid, title, artist, album)
        VALUES (new.id, new.title, new.artist, coalesce(new.album, ''));
    END""",
)


def create_fts(connection: Connection) -> None:
    for statement in FTS_DDL:
        connection.execute(text(statement))


_TOKEN = re.compile(r"\w+", re.UNICODE)


def to_match_query(user_query: str) -> str | None:
    """Transforme une saisie libre en requête FTS5 sûre : chaque mot devient un préfixe entre
    guillemets (aucune syntaxe FTS de l'utilisateur n'est interprétée)."""
    tokens = _TOKEN.findall(user_query)[:12]
    if not tokens:
        return None
    return " ".join(f'"{token}"*' for token in tokens)
