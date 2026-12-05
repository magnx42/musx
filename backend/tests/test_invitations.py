"""Comptes : invitation par email (`musix invite`), création directe avec email, changement de
mot de passe dans les réglages."""

from __future__ import annotations

from datetime import timedelta
from email.message import EmailMessage
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session
from typer.testing import CliRunner

from musix.auth.hashing import verify_password
from musix.auth.invitations import create_invitation, mask_email
from musix.cli import app as cli
from musix.config import Settings, get_settings
from musix.db.base import Database, utcnow
from musix.db.models import Invitation, User

from .conftest import ORIGIN, PASSWORD, csrf_headers, login

runner = CliRunner()
NEW_PASSWORD = "nouveau-mot-de-passe-solide"


@pytest.fixture(autouse=True)
def _cli_settings(monkeypatch: pytest.MonkeyPatch, settings: Settings, database: Database) -> None:
    monkeypatch.setattr("musix.cli.get_settings", lambda: settings)
    get_settings.cache_clear()


def _token_from(output: str) -> str:
    line = next(line for line in output.splitlines() if "/invite#" in line)
    assert line.startswith(f"{ORIGIN}/invite#")
    return line.split("#", 1)[1].strip()


def _anonymous(client: TestClient) -> TestClient:
    other = TestClient(client.app, base_url=ORIGIN)
    other.headers.update(csrf_headers(other))
    return other


# --- CLI ------------------------------------------------------------------------------


def test_invite_without_smtp_prints_the_link(database: Database) -> None:
    result = runner.invoke(cli, ["invite", "Bob@Example.com"])
    assert result.exit_code == 0, result.output
    token = _token_from(result.output)
    with database.session_factory() as db:
        invitation = db.scalar(select(Invitation))
        assert invitation is not None
        assert invitation.email == "bob@example.com"
        assert invitation.token_hash != token  # seul le hash est stocké


def test_invite_sends_an_email_when_smtp_is_configured(
    monkeypatch: pytest.MonkeyPatch, settings: Settings
) -> None:
    configured = settings.model_copy(
        update={"smtp_host": "smtp.example.com", "smtp_from": "musX <musix@example.com>"}
    )
    monkeypatch.setattr("musix.cli.get_settings", lambda: configured)
    sent: list[EmailMessage] = []

    class FakeSMTP:
        def __init__(self, host: str, port: int, timeout: float) -> None:
            assert (host, port, timeout) == ("smtp.example.com", 587, 20)

        def __enter__(self) -> FakeSMTP:
            return self

        def __exit__(self, *_: object) -> None:
            return None

        def starttls(self, context: Any) -> None:
            assert context is not None

        def send_message(self, message: EmailMessage) -> None:
            sent.append(message)

    monkeypatch.setattr("musix.mail.smtplib.SMTP", FakeSMTP)
    result = runner.invoke(cli, ["invite", "bob@example.com"])
    assert result.exit_code == 0, result.output
    assert "/invite#" not in result.output  # le lien part par email, pas à l'écran
    assert len(sent) == 1
    assert sent[0]["To"] == "bob@example.com"
    plain, html = sent[0].get_body(("plain",)), sent[0].get_body(("html",))
    assert isinstance(plain, EmailMessage)
    assert isinstance(html, EmailMessage)
    assert f"{ORIGIN}/invite#" in plain.get_content()
    assert f'href="{ORIGIN}/invite#' in html.get_content()
    assert 'src="cid:logo@musx"' in html.get_content()
    logo = [part for part in sent[0].walk() if part.get_content_type() == "image/png"]
    assert len(logo) == 1
    assert logo[0]["Content-ID"] == "<logo@musx>"


def test_invite_rejects_bad_or_taken_addresses(database: Database) -> None:
    assert runner.invoke(cli, ["invite", "pas-une-adresse"]).exit_code != 0
    assert runner.invoke(cli, ["invite", "a@b.fr\nBcc: x@y.fr"]).exit_code != 0
    created = runner.invoke(
        cli, ["create-user", "bob", "--email", "bob@example.com", "--password", PASSWORD]
    )
    assert created.exit_code == 0, created.output
    assert runner.invoke(cli, ["invite", "bob@example.com"]).exit_code == 1


def test_create_user_with_email(database: Database) -> None:
    result = runner.invoke(
        cli, ["create-user", "jean.d", "--email", "Jean@Example.com", "--password", PASSWORD]
    )
    assert result.exit_code == 0, result.output
    with database.session_factory() as db:
        user = db.scalar(select(User).where(User.username == "jean.d"))
        assert user is not None
        assert user.email == "jean@example.com"
    again = runner.invoke(
        cli, ["create-user", "autre", "--email", "jean@example.com", "--password", PASSWORD]
    )
    assert again.exit_code == 1


def test_list_and_revoke_invitations(database: Database) -> None:
    token = _token_from(runner.invoke(cli, ["invite", "bob@example.com"]).output)
    listing = runner.invoke(cli, ["list-invitations"])
    assert "bob@example.com" in listing.output
    assert "en attente" in listing.output
    assert runner.invoke(cli, ["revoke-invitation", "1"]).exit_code == 0
    with database.session_factory() as db:
        invitation = db.scalar(select(Invitation))
        assert invitation is not None
        assert invitation.expires_at <= utcnow()
    assert token


# --- Page d'invitation ------------------------------------------------------------------


def test_accept_creates_the_account_and_logs_in(client: TestClient, db: Session) -> None:
    _, token = create_invitation(db, "bob@example.com", 48)
    guest = _anonymous(client)
    checked = guest.post("/api/invitations/check", json={"token": token})
    assert checked.status_code == 200
    assert checked.json()["email"] == mask_email("bob@example.com")

    body = {"token": token, "username": "Bob", "password": PASSWORD}
    accepted = guest.post("/api/invitations/accept", json=body)
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["username"] == "bob"
    assert accepted.json()["email"] == "bob@example.com"
    assert guest.get("/api/auth/me").status_code == 200

    # Usage unique.
    again = _anonymous(client)
    reuse = {**body, "username": "bob2"}
    assert again.post("/api/invitations/accept", json=reuse).status_code == 404
    assert again.post("/api/invitations/check", json={"token": token}).status_code == 404


def test_accept_validates_before_consuming(client: TestClient, db: Session, user: User) -> None:
    _, token = create_invitation(db, "bob@example.com", 48)
    guest = _anonymous(client)
    weak = {"token": token, "username": "bob", "password": "court"}
    assert guest.post("/api/invitations/accept", json=weak).status_code == 422
    taken = {"token": token, "username": "alice", "password": PASSWORD}
    assert guest.post("/api/invitations/accept", json=taken).status_code == 409
    bad = {"token": token, "username": "a b", "password": PASSWORD}
    assert guest.post("/api/invitations/accept", json=bad).status_code == 422
    # Le lien sert toujours après ces erreurs.
    ok = {"token": token, "username": "bob", "password": PASSWORD}
    assert guest.post("/api/invitations/accept", json=ok).status_code == 200


def test_expired_or_unknown_invitation_is_refused(client: TestClient, db: Session) -> None:
    invitation, token = create_invitation(db, "bob@example.com", 48)
    invitation.expires_at = utcnow() - timedelta(seconds=1)
    db.commit()
    guest = _anonymous(client)
    body = {"token": token, "username": "bob", "password": PASSWORD}
    assert guest.post("/api/invitations/accept", json=body).status_code == 404
    unknown = {**body, "token": "x" * 43}
    assert guest.post("/api/invitations/accept", json=unknown).status_code == 404
    assert db.scalar(select(User).where(User.username == "bob")) is None


def test_invitation_attempts_are_rate_limited(client: TestClient) -> None:
    guest = _anonymous(client)
    codes = [
        guest.post("/api/invitations/check", json={"token": f"{i:0>20}"}).status_code
        for i in range(11)
    ]
    assert codes[:10] == [404] * 10
    assert codes[10] == 429


# --- Réglages : mot de passe --------------------------------------------------------------


def test_change_password_logs_out_other_devices(
    client: TestClient, user: User, db: Session
) -> None:
    other_device = TestClient(client.app, base_url=ORIGIN)
    assert login(other_device) == 200
    assert login(client) == 200
    client.headers.update(csrf_headers(client))

    wrong = {"current_password": "pas-le-bon", "new_password": NEW_PASSWORD}
    assert client.post("/api/auth/me/password", json=wrong).status_code == 403
    short = {"current_password": PASSWORD, "new_password": "court"}
    assert client.post("/api/auth/me/password", json=short).status_code == 422

    body = {"current_password": PASSWORD, "new_password": NEW_PASSWORD}
    assert client.post("/api/auth/me/password", json=body).status_code == 204
    # Cet appareil reste connecté (session neuve), l'autre est déconnecté.
    assert client.get("/api/auth/me").status_code == 200
    assert other_device.get("/api/auth/me").status_code == 401
    db.refresh(user)
    assert verify_password(user.password_hash, NEW_PASSWORD)


def test_change_password_is_rate_limited(client: TestClient, user: User) -> None:
    assert login(client) == 200
    client.headers.update(csrf_headers(client))
    wrong = {"current_password": "pas-le-bon", "new_password": NEW_PASSWORD}
    codes = [client.post("/api/auth/me/password", json=wrong).status_code for _ in range(4)]
    assert codes == [403, 403, 403, 429]  # login_max_attempts = 3 en test
