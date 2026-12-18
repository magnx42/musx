from __future__ import annotations

from datetime import timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from musix.auth.hashing import hash_password, verify_password
from musix.db.base import utcnow
from musix.db.models import AuthSession, User

from .conftest import ORIGIN, PASSWORD, csrf_headers, login


def test_health(client: TestClient) -> None:
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
    assert response.headers["x-robots-tag"].startswith("noindex")
    assert response.headers["cache-control"] == "no-store"


def test_no_signup_route(client: TestClient) -> None:
    for path in ("/api/auth/register", "/api/auth/signup", "/api/users"):
        assert client.post(path, json={}, headers=csrf_headers(client)).status_code == 404


def test_no_public_docs_in_prod(settings: object) -> None:
    from musix.config import Settings
    from musix.main import create_app

    app = create_app(Settings(env="prod", redis_url="memory://"))
    assert app.docs_url is None
    assert app.openapi_url is None


def test_login_success_sets_secure_cookies(client: TestClient, user: User) -> None:
    assert login(client) == 200
    me = client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json() == {
        "id": user.id,
        "username": "alice",
        "avatar_url": None,
        "avatar_small_url": None,
        "profile_visibility": "friends",
        "share_listening": True,
        "email": None,
    }


def test_login_cookie_flags(settings: object, client: TestClient, user: User) -> None:
    response = client.post(
        "/api/auth/login",
        json={"username": "alice", "password": PASSWORD},
        headers=csrf_headers(client),
    )
    cookies = response.headers.get_list("set-cookie")
    session_cookie = next(c for c in cookies if c.startswith("musix_session="))
    assert "HttpOnly" in session_cookie
    assert "SameSite=strict" in session_cookie
    csrf_cookie = next(c for c in cookies if c.startswith("musix_csrf="))
    assert "HttpOnly" not in csrf_cookie


def test_username_is_case_insensitive(client: TestClient, user: User) -> None:
    assert login(client, username="  ALICE ") == 200


def test_login_wrong_password(client: TestClient, user: User) -> None:
    assert login(client, password="wrong") == 401
    assert client.get("/api/auth/me").status_code == 401


def test_login_unknown_user(client: TestClient) -> None:
    assert login(client, username="nobody") == 401


def test_inactive_user_cannot_login(client: TestClient, db: Session, user: User) -> None:
    user.is_active = False
    db.commit()
    assert login(client) == 401


def test_csrf_required(client: TestClient, user: User) -> None:
    response = client.post("/api/auth/login", json={"username": "alice", "password": PASSWORD})
    assert response.status_code == 403


def test_csrf_header_must_match_cookie(client: TestClient, user: User) -> None:
    client.get("/api/auth/csrf")
    response = client.post(
        "/api/auth/login",
        json={"username": "alice", "password": PASSWORD},
        headers={"X-CSRF-Token": "forged", "Origin": ORIGIN},
    )
    assert response.status_code == 403


def test_foreign_origin_rejected(client: TestClient, user: User) -> None:
    headers = csrf_headers(client) | {"Origin": "https://evil.example"}
    response = client.post(
        "/api/auth/login", json={"username": "alice", "password": PASSWORD}, headers=headers
    )
    assert response.status_code == 403


def test_cross_site_fetch_rejected(client: TestClient, user: User) -> None:
    headers = csrf_headers(client) | {"Sec-Fetch-Site": "cross-site"}
    response = client.post(
        "/api/auth/login", json={"username": "alice", "password": PASSWORD}, headers=headers
    )
    assert response.status_code == 403


def test_rate_limit_blocks_after_max_attempts(client: TestClient, user: User) -> None:
    for _ in range(3):
        assert login(client, password="wrong") == 401
    response = client.post(
        "/api/auth/login",
        json={"username": "alice", "password": PASSWORD},
        headers=csrf_headers(client),
    )
    assert response.status_code == 429
    assert int(response.headers["retry-after"]) > 0


def test_successful_login_resets_counter(client: TestClient, user: User) -> None:
    assert login(client, password="wrong") == 401
    assert login(client, password="wrong") == 401
    assert login(client) == 200
    assert login(client, password="wrong") == 401
    assert login(client, password="wrong") == 401
    assert login(client) == 200


def test_logout_revokes_session(client: TestClient, db: Session, user: User) -> None:
    assert login(client) == 200
    response = client.post("/api/auth/logout", headers=csrf_headers(client))
    assert response.status_code == 204
    assert client.get("/api/auth/me").status_code == 401
    assert db.scalar(select(AuthSession)) is None


def test_check_endpoint_for_forward_auth(client: TestClient, user: User) -> None:
    assert client.get("/api/auth/check").status_code == 401
    assert login(client) == 200
    assert client.get("/api/auth/check").status_code == 204


def test_session_token_not_stored_in_clear(client: TestClient, db: Session, user: User) -> None:
    assert login(client) == 200
    token = client.cookies.get("musix_session")
    stored = db.scalar(select(AuthSession))
    assert token is not None
    assert stored is not None
    assert stored.token_hash != token
    assert len(stored.token_hash) == 64


def test_expired_session_rejected(client: TestClient, db: Session, user: User) -> None:
    assert login(client) == 200
    stored = db.scalar(select(AuthSession))
    assert stored is not None
    stored.expires_at = utcnow() - timedelta(seconds=1)
    db.commit()
    assert client.get("/api/auth/me").status_code == 401


def test_password_hash_is_argon2id() -> None:
    hashed = hash_password("un mot de passe solide")
    assert hashed.startswith("$argon2id$")
    assert verify_password(hashed, "un mot de passe solide")
    assert not verify_password(hashed, "autre")
    assert not verify_password(None, "un mot de passe solide")
    assert not verify_password("pas-un-hash", "x")


def test_private_lan_origin_only_in_dev() -> None:
    from musix.config import Settings

    lan = "http://192.168.1.10:3000"
    dev = Settings(env="dev", redis_url="memory://", dev_allow_private_origins=True)
    assert dev.origin_allowed(lan)
    assert not dev.origin_allowed("http://8.8.8.8:3000")
    assert not dev.origin_allowed("https://evil.example")
    prod = Settings(env="prod", redis_url="memory://", dev_allow_private_origins=True)
    assert not prod.origin_allowed(lan)
    assert not Settings(env="dev", redis_url="memory://").origin_allowed(lan)
