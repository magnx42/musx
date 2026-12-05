from __future__ import annotations

import pytest
from sqlalchemy import select
from typer.testing import CliRunner

from musix.auth.hashing import verify_password
from musix.cli import app
from musix.config import Settings, get_settings
from musix.db.base import Database
from musix.db.models import User

runner = CliRunner()


@pytest.fixture(autouse=True)
def _cli_settings(monkeypatch: pytest.MonkeyPatch, settings: Settings, database: Database) -> None:
    monkeypatch.setattr("musix.cli.get_settings", lambda: settings)
    get_settings.cache_clear()


def test_create_user(database: Database) -> None:
    result = runner.invoke(app, ["create-user", "Bob", "--password", "motdepasse-solide"])
    assert result.exit_code == 0, result.output
    with database.session_factory() as db:
        user = db.scalar(select(User).where(User.username == "bob"))
        assert user is not None
        assert verify_password(user.password_hash, "motdepasse-solide")


def test_create_user_rejects_short_password() -> None:
    result = runner.invoke(app, ["create-user", "bob", "--password", "court"])
    assert result.exit_code != 0


def test_create_user_rejects_invalid_username() -> None:
    result = runner.invoke(app, ["create-user", "bob; rm -rf", "--password", "motdepasse-solide"])
    assert result.exit_code != 0


def test_create_user_duplicate() -> None:
    args = ["create-user", "bob", "--password", "motdepasse-solide"]
    assert runner.invoke(app, args).exit_code == 0
    result = runner.invoke(app, args)
    assert result.exit_code == 1


def test_set_password(database: Database) -> None:
    runner.invoke(app, ["create-user", "bob", "--password", "motdepasse-solide"])
    result = runner.invoke(app, ["set-password", "bob", "--password", "nouveau-mot-de-passe"])
    assert result.exit_code == 0, result.output
    with database.session_factory() as db:
        user = db.scalar(select(User).where(User.username == "bob"))
        assert user is not None
        assert verify_password(user.password_hash, "nouveau-mot-de-passe")


def test_weak_password_only_allowed_in_dev(
    monkeypatch: pytest.MonkeyPatch, settings: Settings
) -> None:
    args = ["create-user", "alice", "--password", "court", "--allow-weak"]
    # settings.env == "test" : refusé même avec --allow-weak.
    assert runner.invoke(app, args).exit_code != 0
    monkeypatch.setattr(
        "musix.cli.get_settings", lambda: settings.model_copy(update={"env": "dev"})
    )
    assert runner.invoke(app, args).exit_code == 0
