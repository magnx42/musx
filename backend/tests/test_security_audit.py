"""Non-régression de l'audit de sécurité du 05/12/2026 (D-056)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from musix.api import auth as auth_api
from musix.api import cast as cast_api
from musix.api.push import is_push_service
from musix.db.models import User

from .conftest import ORIGIN, PASSWORD, csrf_headers, login


def _from(client: TestClient, ip: str) -> TestClient:
    other = TestClient(client.app, base_url=ORIGIN, client=(ip, 50000))
    other.headers.update(csrf_headers(other))
    return other


def _login(client: TestClient, username: str, password: str) -> int:
    response = client.post("/api/auth/login", json={"username": username, "password": password})
    return response.status_code


def test_unknown_username_still_hashes(
    client: TestClient, user: User, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Même travail pour un pseudo inconnu : le temps de réponse ne trahit pas les comptes."""
    calls: list[str | None] = []
    real = auth_api.verify_password  # type: ignore[attr-defined]

    def spy(password_hash: str | None, password: str) -> bool:
        calls.append(password_hash)
        return real(password_hash, password)

    monkeypatch.setattr(auth_api, "verify_password", spy)
    assert login(client, username="personne", password="x") == 401
    assert calls == [None]


def test_stranger_cannot_lock_the_owner_out(client: TestClient, user: User) -> None:
    attacker = _from(client, "198.51.100.7")
    for _ in range(3):
        assert _login(attacker, "alice", "mauvais") == 401
    assert _login(attacker, "alice", "mauvais") == 429
    # La vraie titulaire, depuis chez elle, entre toujours.
    assert _login(_from(client, "192.0.2.10"), "alice", PASSWORD) == 200


def test_password_spraying_is_limited_per_address(client: TestClient, user: User) -> None:
    attacker = _from(client, "198.51.100.8")
    codes = [_login(attacker, f"compte{i}", "mauvais") for i in range(21)]
    assert codes[:20] == [401] * 20
    assert codes[20] == 429


def test_push_endpoint_must_be_a_browser_push_service() -> None:
    assert is_push_service("https://fcm.googleapis.com/fcm/send/abc")
    assert is_push_service("https://web.push.apple.com/QGx")
    assert is_push_service("https://updates.push.services.mozilla.com/wpush/v2/x")
    assert is_push_service("https://wns2-par02p.notify.windows.com/w/?token=x")
    for bad in (
        "https://192.168.1.1:8443/x",
        "https://fcm.googleapis.com.evil.example/x",
        "https://fcm.googleapis.com:8443/x",
        "https://user@fcm.googleapis.com/x",
        "http://fcm.googleapis.com/x",
        "https://localhost/x",
    ):
        assert not is_push_service(bad), bad


def test_push_subscription_to_the_lan_is_refused(client: TestClient, user: User) -> None:
    assert login(client) == 200
    client.headers.update(csrf_headers(client))
    keys = {"p256dh": "B" * 87, "auth": "a" * 22}
    lan = {"endpoint": "https://192.168.1.1/x", "keys": keys}
    assert client.post("/api/push/subscriptions", json=lan).status_code == 422
    fcm = {"endpoint": "https://fcm.googleapis.com/fcm/send/abc", "keys": keys}
    assert client.post("/api/push/subscriptions", json=fcm).status_code == 204


def test_pending_pairings_are_capped(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cast_api, "MAX_PENDING_PAIRINGS", 2)
    tv = _from(client, "203.0.113.5")
    assert tv.post("/api/cast/pair").status_code == 200
    assert tv.post("/api/cast/pair").status_code == 200
    assert tv.post("/api/cast/pair").status_code == 503


def test_tv_state_cannot_forge_event_type(client: TestClient, user: User) -> None:
    assert login(client) == 200
    client.headers.update(csrf_headers(client))
    device = {"device_id": "tv-salon-1234", "name": "Salon"}
    assert client.post("/api/cast/devices", json=device).status_code == 204
    published: list[dict[str, object]] = []
    jobs = client.app.state.jobs  # type: ignore[attr-defined]

    async def capture(user_id: int, event: dict[str, object]) -> None:
        published.append(event)

    jobs.events.publish = capture
    forged = {"device_id": "tv-salon-1234", "state": {"type": "friend-request", "device_id": "x"}}
    assert client.put("/api/cast/state", json=forged).status_code == 204
    assert published[-1]["type"] == "cast-state"
    assert published[-1]["device_id"] == "tv-salon-1234"


def test_successful_logins_do_not_count_against_the_address(client: TestClient, user: User) -> None:
    """Une même box, des connexions fréquentes : seuls les échecs comptent par adresse."""
    home = _from(client, "192.0.2.20")
    codes = []
    for _ in range(25):
        home.headers.update(csrf_headers(home))  # jeton renouvelé à chaque connexion
        codes.append(_login(home, "alice", PASSWORD))
    assert codes == [200] * 25


def test_refused_origin_is_logged_with_the_expected_one(
    client: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    """Diagnostic : le journal dit quelle origine est arrivée et laquelle était attendue."""
    headers = csrf_headers(client) | {"Origin": "https://app.autre-domaine.fr"}
    response = client.post(
        "/api/auth/login", json={"username": "x", "password": "y"}, headers=headers
    )
    assert response.status_code == 403
    assert "https://app.autre-domaine.fr" in caplog.text
    assert ORIGIN in caplog.text
