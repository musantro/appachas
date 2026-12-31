import hmac
import logging
import os
import threading
import time
from collections import defaultdict, deque
from ipaddress import IPv6Address, ip_address
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from psycopg import OperationalError
from psycopg_pool import PoolTimeout
from starlette.middleware.base import BaseHTTPMiddleware

from appachas.contexts.groups.shared.domain.errors import (
    BusinessError,
    Conflict,
    Forbidden,
    Unavailable,
)
from appachas.contexts.groups.shared.infrastructure.http.dependencies import cookie_name

logger = logging.getLogger("appachas")


def client_address(request: Request) -> str:
    address = request.client.host if request.client else ""
    if os.environ.get("VERCEL") == "1":
        address = request.headers.get("x-vercel-forwarded-for", address)
    try:
        ip = ip_address(address)
    except ValueError:
        return "unknown"
    if isinstance(ip, IPv6Address):
        # Collapse IPv4-mapped addresses and temporary IPv6 addresses in a /64.
        return str(ip.ipv4_mapped or IPv6Address(int(ip) >> 64 << 64))
    return str(ip)


def creation_bucket(address: str, secret: str) -> int:
    if not secret:
        return 0  # A single shared quota when running without a configured key.
    digest = hmac.digest(secret.encode(), f"appachas:create:{address}".encode(), "sha256")
    return int.from_bytes(digest[:8], signed=True)


def rate_limited(bucket: str):
    logger.warning("rate_limited endpoint=%s", bucket)
    response = problem(429, "rate_limited", "Demasiadas peticiones. Espera un minuto.")
    response.headers["Retry-After"] = "60"
    response.headers["Cache-Control"] = "no-store"
    return response


def problem(status: int, code: str, detail: str, fields: dict | None = None):
    titles = {
        403: "Forbidden",
        404: "Not Found",
        409: "Conflict",
        413: "Content Too Large",
        422: "Unprocessable Content",
        429: "Too Many Requests",
        500: "Internal Server Error",
        503: "Service Unavailable",
    }
    return JSONResponse(
        status_code=status,
        media_type="application/problem+json",
        content={
            "type": f"https://appachas.dev/problems/{code.replace('_', '-')}",
            "title": titles.get(status, "Error"),
            "status": status,
            "code": code,
            "detail": detail,
            "fields": fields or {},
        },
    )


def install_errors(app: FastAPI):
    @app.exception_handler(BusinessError)
    async def business_error(request: Request, error: BusinessError):
        status = (
            409
            if isinstance(error, Conflict)
            else 403
            if isinstance(error, Forbidden)
            else 404
            if isinstance(error, Unavailable)
            else 422
        )
        if error.code == "identity_required":
            group_id = request.headers.get("x-appachas-group", "")
            present = cookie_name(group_id) in request.cookies
            # Only describe the requesting browser. Never identify the former member.
            return problem(
                status, error.code, error.detail, {"session": "inactive" if present else "missing"}
            )
        return problem(status, error.code, error.detail, error.fields)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_request: Request, error: RequestValidationError):
        fields = {str(e["loc"][-1]): "Revisa este campo." for e in error.errors()}
        return problem(422, "validation_error", "Revisa los campos indicados.", fields)

    @app.exception_handler(PoolTimeout)
    @app.exception_handler(OperationalError)
    async def database_error(_request: Request, _error: Exception):
        logger.error("database_unavailable")
        return problem(
            503, "service_unavailable", "El servicio no está disponible. Inténtalo de nuevo."
        )

    @app.exception_handler(Exception)
    async def unexpected_error(_request: Request, error: Exception):
        # Exception messages and SQL parameters may contain private data.
        logger.error("unexpected_error exception_type=%s", type(error).__name__)
        return problem(500, "unexpected_error", "Ha ocurrido un error. Inténtalo de nuevo.")


class SecurityMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, settings):
        super().__init__(app)
        self.settings = settings
        self.events: dict[str, deque] = defaultdict(deque)
        self.lock = threading.Lock()

    async def dispatch(self, request: Request, call_next):
        if (
            request.url.path.startswith("/api/group")
            and request.headers.get("sec-fetch-site") == "cross-site"
        ):
            return problem(403, "origin_forbidden", "El origen de la petición no está permitido.")
        origin = request.headers.get("origin")
        if not origin and request.headers.get("referer"):
            try:
                referer = urlsplit(request.headers["referer"])
                origin = f"{referer.scheme}://{referer.netloc}"
            except ValueError:
                origin = None
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            if not trusted_origin(request, origin, self.settings):
                return problem(
                    403, "origin_forbidden", "El origen de la petición no está permitido."
                )
            length = request.headers.get("content-length", "0")
            if not length.isdigit() or int(length) > 65536:
                return problem(413, "payload_too_large", "La petición es demasiado grande.")
        if request.url.path.startswith("/api/"):
            address = client_address(request)
            bucket = {"/api/groups": "create", "/api/health": "health"}.get(request.url.path, "api")
            maximum = 1200 if bucket == "api" else self.settings.creation_rate_limit
            key = f"{address}:{bucket}"
            now = time.monotonic()
            with self.lock:
                if len(self.events) > 10000:
                    self.events = defaultdict(
                        deque, {k: v for k, v in self.events.items() if v and v[-1] > now - 60}
                    )
                events = self.events[key]
                while events and events[0] <= now - 60:
                    events.popleft()
                if len(events) >= maximum:
                    return rate_limited(bucket)
                events.append(now)
            if bucket == "create":
                request.state.creation_bucket = creation_bucket(address, self.settings.cron_secret)
        # Check chunked bodies after the local quota, before parsing or touching PostgreSQL.
        if request.method not in ("GET", "HEAD", "OPTIONS") and len(await request.body()) > 65536:
            return problem(413, "payload_too_large", "La petición es demasiado grande.")
        try:
            response = await call_next(request)
        except Exception as error:
            # Contain unexpected failures before Starlette re-raises them to Uvicorn, whose
            # default traceback logging would expose exception messages and SQL parameters.
            logger.error("unexpected_error exception_type=%s", type(error).__name__)
            response = problem(500, "unexpected_error", "Ha ocurrido un error. Inténtalo de nuevo.")
        response.headers["Cache-Control"] = "no-store"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        return response


def trusted_origin(request: Request, origin: str | None, settings) -> bool:
    canonical = "https://appachas.es"
    base = str(request.base_url).rstrip("/")
    if settings.app_env in ("test", "development") and request.url.hostname in (
        "localhost",
        "127.0.0.1",
        "testserver",
    ):
        allowed = {
            f"http://{host}:{port}"
            for host in ("127.0.0.1", "localhost")
            for port in (5173, 4173, 8000)
        }
        if settings.app_env == "test":
            allowed.add("http://testserver")
        if base not in allowed or origin not in allowed:
            return False
        request.state.entry_origin = base
        return True

    # Neither a Host header nor a forwarding header can expand this allowlist.
    # Legacy clients retain the migration bridge but cannot create invitations.
    if base != origin or base not in (canonical, "https://appachas.vercel.app"):
        return False
    request.state.entry_origin = canonical
    return request.url.path.rstrip("/") != "/api/groups" or base == canonical
