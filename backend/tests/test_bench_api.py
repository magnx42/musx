from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from musix.config import Settings
from musix.db.models import User

from .conftest import csrf_headers, login


@pytest.fixture
def authed(client: TestClient, user: User) -> TestClient:
    assert login(client) == 200
    client.headers.update(csrf_headers(client))
    return client


def test_empty_when_no_bench(authed: TestClient) -> None:
    assert authed.get("/api/bench/transitions").json() == []


def test_list_and_rate(authed: TestClient, settings: Settings) -> None:
    folder = settings.data_dir / "bench"
    folder.mkdir(parents=True)
    (folder / "index.json").write_text(json.dumps([{"id": "01-a--b", "verdict": "OK"}]))
    assert authed.get("/api/bench/transitions").json()[0]["rating"] is None
    saved = authed.put(
        "/api/bench/transitions/01-a--b/rating", json={"rating": 4, "note": "propre"}
    )
    assert saved.status_code == 200
    item = authed.get("/api/bench/transitions").json()[0]
    assert item["rating"]["rating"] == 4
    assert item["rating"]["note"] == "propre"
    assert (
        authed.put("/api/bench/transitions/inconnue/rating", json={"rating": 3}).status_code == 404
    )
    assert (
        authed.put("/api/bench/transitions/01-a--b/rating", json={"rating": 9}).status_code == 422
    )
