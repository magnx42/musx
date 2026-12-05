"""Une ligne de journal par requête HTTP (D-035) : méthode, chemin, statut, durée, compte,
identifiant de requête. ASGI pur (comme SecurityMiddleware) : compatible avec le flux SSE."""

from __future__ import annotations

import logging
import re
import secrets
import time

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from musix.logs import request_id

log = logging.getLogger("musix.http")

#: Très fréquents et sans intérêt en temps normal : visibles en niveau DEBUG seulement.
QUIET_PATHS = {"/api/health", "/api/player/state", "/api/auth/check"}
#: Identifiant fourni par un proxy (Cloudflare, Caddy) : accepté s'il reste raisonnable.
_VALID_ID = re.compile(r"^[A-Za-z0-9_.-]{6,64}$")


class RequestLogMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = dict(scope.get("headers") or [])
        incoming = headers.get(b"x-request-id", b"").decode("latin-1")
        rid = incoming if _VALID_ID.match(incoming) else secrets.token_hex(6)
        token = request_id.set(rid)
        started = time.perf_counter()
        status = 500
        path = scope.get("path", "")
        streaming = path == "/api/events"
        if streaming:
            log.info("flux temps réel ouvert", extra={"path": path})

        async def send_wrapper(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = int(message["status"])
                message.setdefault("headers", [])
                message["headers"] = [*message["headers"], (b"x-request-id", rid.encode())]
            await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        except Exception:
            log.exception("%s %s → exception", scope.get("method"), path, extra={"status": 500})
            raise
        finally:
            duration = round((time.perf_counter() - started) * 1000, 1)
            state = scope.get("state") or {}
            user = state.get("username") if isinstance(state, dict) else None
            level = (
                logging.ERROR
                if status >= 500
                else logging.WARNING
                if status >= 400 and status not in (401, 404)
                else logging.DEBUG
                if path in QUIET_PATHS
                else logging.INFO
            )
            log.log(
                level,
                "%s %s → %s en %s ms",
                scope.get("method"),
                _loggable(path)
                + (
                    f"?{scope['query_string'].decode('latin-1')}"
                    if scope.get("query_string")
                    else ""
                ),
                status,
                duration,
                extra={"status": status, "ms": duration, "user": user, "client": _client(scope)},
            )
            request_id.reset(token)


def _client(scope: Scope) -> str | None:
    client = scope.get("client")
    return client[0] if client else None


def _loggable(path: str) -> str:
    """Chemin sans secret porteur (l'identifiant de jumelage vaut une session 10 min)."""
    if path.startswith("/api/cast/pair/"):
        return "/api/cast/pair/…"
    return path
