"""Environnement Alembic : l'URL vient de la config musix, jamais de alembic.ini."""

from __future__ import annotations

from alembic import context

from musix.config import get_settings
from musix.db import models  # noqa: F401  (enregistre les tables dans la metadata)
from musix.db.base import Base, make_engine

target_metadata = Base.metadata


def include_name(name: str | None, type_: str, _parent_names: object) -> bool:
    """L'index FTS5 (table virtuelle + tables internes) est géré à la main dans les migrations :
    l'autogénération ne doit jamais proposer de le supprimer."""
    return not (type_ == "table" and name is not None and name.startswith("tracks_fts"))


def run_migrations_offline() -> None:
    context.configure(
        url=get_settings().db_url,
        target_metadata=target_metadata,
        literal_binds=True,
        render_as_batch=True,
        include_name=include_name,
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    engine = make_engine(get_settings().db_url)
    with engine.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            render_as_batch=True,
            include_name=include_name,
        )
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
