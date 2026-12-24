"""ASGI middleware."""

import logging
import re
import time
import uuid

from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.config.logging import request_id_var

logger = logging.getLogger("app.request")

REQUEST_ID_HEADER = "X-Request-ID"
_VALID_REQUEST_ID = re.compile(r"^[A-Za-z0-9._-]{1,64}$")

# Only our own origin may provide scripts, styles, fonts, images and API connections.
# Inline <script> and style="" attributes are blocked, which defeats most XSS payloads.
CONTENT_SECURITY_POLICY = "; ".join(
    [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self'",
        # blob: shows a preview of a photo picked for a message before it is sent.
        "img-src 'self' blob:",
        "font-src 'self'",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        # The official national exam tests are shown from naec.ge itself (never copied).
        "frame-src https://naec.ge https://www.naec.ge",
        # The listening part of the language exams plays from naec.ge too.
        "media-src 'self' https://naec.ge https://www.naec.ge",
        "frame-ancestors 'none'",
    ]
)
# FastAPI's interactive docs load Swagger UI from a CDN with inline scripts.
_DOCS_PATHS = ("/docs", "/docs/oauth2-redirect")


class RequestIdMiddleware:
    """Assign a request ID to every HTTP request and log one line per completed request.

    A client-supplied ``X-Request-ID`` is reused only if it matches a strict pattern, which
    prevents log injection. The ID is returned in the response header and attached to all log
    records produced while handling the request.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        incoming = Headers(scope=scope).get(REQUEST_ID_HEADER, "")
        request_id = incoming if _VALID_REQUEST_ID.match(incoming) else uuid.uuid4().hex
        # Deliberately not reset afterwards: the outermost 500 handler runs after this
        # middleware has exited and still needs the ID. Each request overwrites it.
        request_id_var.set(request_id)

        status_code = 500
        started = time.perf_counter()

        async def send_with_request_id(message: Message) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = message["status"]
                MutableHeaders(scope=message).append(REQUEST_ID_HEADER, request_id)
            await send(message)

        try:
            await self.app(scope, receive, send_with_request_id)
        finally:
            duration_ms = round((time.perf_counter() - started) * 1000, 1)
            # Log the path only: query strings may carry secrets such as password-reset tokens.
            logger.info(
                "%s %s -> %s (%.1f ms)",
                scope["method"],
                scope["path"],
                status_code,
                duration_ms,
                extra={
                    "http_method": scope["method"],
                    "http_path": scope["path"],
                    "http_status": status_code,
                    "duration_ms": duration_ms,
                },
            )


class SecurityHeadersMiddleware:
    """Add browser security and caching headers to every HTTP response.

    API responses are never cached (they contain private data). Frontend files are always
    revalidated with the server, so a deployment is visible immediately; unchanged files cost
    only a small ``304 Not Modified`` response.
    """

    def __init__(self, app: ASGIApp, *, enable_hsts: bool, api_prefix: str) -> None:
        self.app = app
        self.enable_hsts = enable_hsts
        self.api_prefix = api_prefix

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path: str = scope["path"]
        is_api = path == self.api_prefix or path.startswith(f"{self.api_prefix}/")

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers.setdefault("X-Content-Type-Options", "nosniff")
                headers.setdefault("Referrer-Policy", "same-origin")
                headers.setdefault("X-Frame-Options", "DENY")
                headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
                headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
                if path not in _DOCS_PATHS:
                    headers.setdefault("Content-Security-Policy", CONTENT_SECURITY_POLICY)
                if self.enable_hsts:
                    headers.setdefault("Strict-Transport-Security", "max-age=31536000")
                headers.setdefault("Cache-Control", "no-store" if is_api else "no-cache")
            await send(message)

        await self.app(scope, receive, send_with_headers)
