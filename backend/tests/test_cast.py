"""musX sur la télé (D-041) : jumelage par code, appareils, relais."""

from __future__ import annotations

from fastapi.testclient import TestClient

from musix.db.models import User

from .conftest import csrf_headers, login


def test_tv_pairing_logs_the_tv_in(client: TestClient, user: User) -> None:
    tv = TestClient(client.app)
    tv.headers.update(csrf_headers(tv))
    pair = tv.post("/api/cast/pair").json()
    assert len(pair["code"]) == 6
    assert tv.get(f"/api/cast/pair/{pair['pair_id']}").json()["status"] == "waiting"
    assert tv.get("/api/auth/me").status_code == 401

    assert login(client) == 200
    client.headers.update(csrf_headers(client))
    assert (
        client.post(
            "/api/cast/claim", json={"code": "000000" if pair["code"] != "000000" else "111111"}
        ).status_code
        == 404
    )
    assert client.post("/api/cast/claim", json={"code": pair["code"]}).status_code == 204

    paired = tv.get(f"/api/cast/pair/{pair['pair_id']}")
    assert paired.json()["status"] == "paired"
    assert tv.get("/api/auth/me").json()["username"] == "alice"
    # Jumelage consommé : un second passage ne redonne pas de session.
    assert tv.get(f"/api/cast/pair/{pair['pair_id']}").json()["status"] == "expired"


def test_devices_and_relay(client: TestClient, user: User) -> None:
    assert login(client) == 200
    client.headers.update(csrf_headers(client))
    assert (
        client.post(
            "/api/cast/devices", json={"device_id": "tv-salon-1234", "name": "Salon"}
        ).status_code
        == 204
    )
    devices = client.get("/api/cast/devices").json()
    assert devices == [{"device_id": "tv-salon-1234", "name": "Salon", "online": True}]
    body = {"device_id": "tv-salon-1234", "command": "lyrics", "args": {"on": True}}
    assert client.post("/api/cast/command", json=body).status_code == 204
    unknown = {**body, "device_id": "inconnu-0000"}
    assert client.post("/api/cast/command", json=unknown).status_code == 404
    state = {"device_id": "tv-salon-1234", "state": {"playing": True, "position": 3.2}}
    assert client.put("/api/cast/state", json=state).status_code == 204
