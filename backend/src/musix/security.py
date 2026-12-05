"""Middleware ASGI : protection CSRF (double-submit + contrôle Origin) et en-têtes de sécurité.

Middleware ASGI pur (pas BaseHTTPMiddleware) pour ne pas casser le streaming SSE.
"""

from __future__ import annotations

import hmac
import logging
import secrets
from collections.abc import Callable

from starlette.datastructures import MutableHeaders
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from musix.config import Settings
from musix.i18n import t

log = logging.getLogger("musix.security")

SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
CSRF_HEADER = "x-csrf-token"


def new_csrf_token() -> str:
    return secrets.token_urlsafe(32)


class SecurityMiddleware:
    def __init__(self, app: ASGIApp, settings_provider: Callable[[], Settings]) -> None:
        self.app = app
        self._settings_provider = settings_provider

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        settings = self._settings_provider()
        request = Request(scope)
        is_api = request.url.path.startswith("/api/")

        if is_api and request.method not in SAFE_METHODS:
            error = self._check_csrf(request, settings)
            if error is not None:
                response = JSONResponse({"detail": error}, status_code=403)
                await response(scope, receive, self._wrap_send(send, is_api))
                return

        await self.app(scope, receive, self._wrap_send(send, is_api))

    @staticmethod
    def _check_csrf(request: Request, settings: Settings) -> str | None:
        origin = request.headers.get("origin")
        if origin is not None and not settings.origin_allowed(origin):
            # Presque toujours un réglage : MUSIX_PUBLIC_ORIGIN différent de l'adresse utilisée.
            log.warning(
                "origine refusée : %s (attendue : %s, voir MUSIX_PUBLIC_ORIGIN)",
                origin,
                ", ".join(sorted(settings.allowed_origins)),
            )
            return t("Origine refusée", "Origin refused")
        if request.headers.get("sec-fetch-site") == "cross-site":
            return t("Requête inter-sites refusée", "Cross-site request refused")
        cookie = request.cookies.get(settings.csrf_cookie_name, "")
        header = request.headers.get(CSRF_HEADER, "")
        if not cookie or not header or not hmac.compare_digest(cookie, header):
            return t("Jeton CSRF manquant ou invalide", "Missing or invalid CSRF token")
        return None

    @staticmethod
    def _wrap_send(send: Send, is_api: bool) -> Send:
        async def wrapped(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["X-Robots-Tag"] = "noindex, nofollow, noarchive"
                headers["X-Content-Type-Options"] = "nosniff"
                headers["Referrer-Policy"] = "no-referrer"
                if is_api and "cache-control" not in headers:
                    headers["Cache-Control"] = "no-store"
            await send(message)

        return wrapped
