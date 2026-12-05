from __future__ import annotations

import json
import logging

import pytest
from fastapi.testclient import TestClient

from musix.api import client_log
from musix.db.models import User
from musix.logs import JsonFormatter, request_id

from .conftest import csrf_headers, login


def test_every_response_carries_a_request_id(client: TestClient) -> None:
    response = client.get("/api/health")
    assert len(response.headers["x-request-id"]) >= 6
    # Un identifiant fourni par le proxy (Cloudflare, Caddy) est repris : même trace partout.
    assert (
        client.get("/api/health", headers={"x-request-id": "cf-abc123"}).headers["x-request-id"]
        == "cf-abc123"
    )


def test_json_lines_carry_request_id_and_structured_fields() -> None:
    token = request_id.set("req42")
    try:
        record = logging.LogRecord("musix.http", logging.INFO, __file__, 1, "GET %s", ("/x",), None)
        record.request_id = request_id.get()
        record.status = 200
        line = json.loads(JsonFormatter().format(record))
    finally:
        request_id.reset(token)
    assert line["request_id"] == "req42"
    assert line["msg"] == "GET /x"
    assert line["status"] == 200


@pytest.fixture
def authed(client: TestClient, user: User) -> TestClient:
    assert login(client) == 200
    client.headers.update(csrf_headers(client))
    return client


def test_client_errors_are_accepted_and_rate_limited(authed: TestClient) -> None:
    client_log._recent.clear()
    body = {"level": "error", "message": "lecture impossible", "context": {"track": 12}}
    for _ in range(client_log.MAX_PER_MINUTE + 5):
        assert authed.post("/api/client-log", json=body).status_code == 204
    assert len(next(iter(client_log._recent.values()))) == client_log.MAX_PER_MINUTE
