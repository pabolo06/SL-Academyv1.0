import os
import sys

# Path patch
backend_dir = os.path.dirname(os.path.abspath(__file__))
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, RedirectResponse
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.exceptions import HTTPException as StarletteHTTPException

from core.config import settings
from core.log_streams import split_stderr_handlers
from middleware.auth import SessionValidationMiddleware
from middleware.error_handler import (
    RequestContextMiddleware,
    http_exception_handler,
    unhandled_exception_handler,
    validation_exception_handler,
)

# ── Sentry error tracking (opt-in via SENTRY_DSN env var) ────────────────────
if settings.sentry_dsn:
    import sentry_sdk
    from sentry_sdk.integrations.fastapi import FastApiIntegration
    from sentry_sdk.integrations.starlette import StarletteIntegration

    sentry_sdk.init(
        dsn=settings.sentry_dsn,
        integrations=[StarletteIntegration(), FastApiIntegration()],
        traces_sample_rate=0.1,
        environment=settings.environment,
    )

logging.basicConfig(
    level=getattr(logging, settings.log_level),
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)

# ── Upgrade root logger to JSON format (structured observability) ──────────
try:
    from pythonjsonlogger import jsonlogger

    _json_formatter = jsonlogger.JsonFormatter(
        fmt="%(asctime)s %(name)s %(levelname)s %(message)s",
        rename_fields={"asctime": "timestamp", "levelname": "level"},
    )
    # Replace formatter on existing handlers
    for handler in logging.root.handlers:
        handler.setFormatter(_json_formatter)

    logging.getLogger(__name__).debug("JSON structured logging enabled")
except ImportError:
    logging.getLogger(__name__).warning(
        "python-json-logger not installed — using plain-text logs. "
        "Run: pip install python-json-logger"
    )

# Uvicorn's own INFO lines go to stderr by default and Railway shows them as
# errors; send them to stdout (warnings and errors stay on stderr).
split_stderr_handlers(logging.getLogger("uvicorn"))

logger = logging.getLogger(__name__)


# Ensure debug is always False in production regardless of env config
_debug_mode = settings.debug and settings.environment != "production"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """FastAPI lifespan: startup and shutdown hooks.
    Periodic background jobs are handled by Celery Beat (see core/celery_app.py).
    """
    logger.info(
        f"FastAPI application started. Environment: {settings.environment}, "
        f"Debug: {_debug_mode}"
    )
    # Auth diagnostics — helps confirm pydantic-settings loaded the right values
    logger.info(
        f"Auth config: supabase_url={'set' if settings.supabase_url != 'https://placeholder.supabase.co' else 'MISSING'}, "
        f"anon_key={'set' if settings.supabase_anon_key != 'placeholder' else 'MISSING'}, "
        f"jwt_secret={'set' if settings.supabase_jwt_secret else 'MISSING'}"
    )

    yield  # ← app is running


# ── Middleware ─────────────────────────────────────────────────────────────────


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Adds standard security headers to every response."""

    async def dispatch(self, request, call_next):
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["X-XSS-Protection"] = "1; mode=block"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
        if settings.environment != "production" and request.url.path in {
            "/docs",
            "/redoc",
        }:
            response.headers["Content-Security-Policy"] = (
                "default-src 'self'; "
                "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
                "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
                "img-src 'self' data: https://fastapi.tiangolo.com; "
                "frame-ancestors 'none'"
            )
        else:
            response.headers[
                "Content-Security-Policy"
            ] = "default-src 'none'; frame-ancestors 'none'"
        if settings.environment == "production":
            response.headers[
                "Strict-Transport-Security"
            ] = "max-age=31536000; includeSubDomains; preload"
        return response


_HEALTHCHECK_PATHS = {"/health", "/ping"}


class HTTPSRedirectMiddleware(BaseHTTPMiddleware):
    """Force HTTPS in production. Redirects HTTP requests to HTTPS.
    Health check paths are excluded — Railway sends them with x-forwarded-proto: http
    and does not follow 301 redirects."""

    async def dispatch(self, request: Request, call_next):
        if (
            settings.environment == "production"
            and request.headers.get("x-forwarded-proto") == "http"
            and request.url.path not in _HEALTHCHECK_PATHS
        ):
            https_url = str(request.url).replace("http://", "https://", 1)
            return RedirectResponse(url=https_url, status_code=301)
        return await call_next(request)


# ── App creation ─────────────────────────────────────────────────────────────

app = FastAPI(
    title="SL Academy Platform API",
    version="2.0.0",
    debug=_debug_mode,
    lifespan=lifespan,
    docs_url=None if settings.environment == "production" else "/docs",
    redoc_url=None if settings.environment == "production" else "/redoc",
    openapi_url=None if settings.environment == "production" else "/openapi.json",
)

app.add_exception_handler(RequestValidationError, validation_exception_handler)
app.add_exception_handler(Exception, unhandled_exception_handler)
app.add_exception_handler(HTTPException, http_exception_handler)
app.add_exception_handler(StarletteHTTPException, http_exception_handler)

# Middleware stack (innermost first, outermost last)
app.add_middleware(SessionValidationMiddleware)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(HTTPSRedirectMiddleware)
app.add_middleware(RequestContextMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=[
        "Content-Type",
        "Authorization",
        "Cookie",
        "Idempotency-Key",
        "X-CSRF-Token",
        "X-Request-ID",
    ],
    max_age=3600,
)


# Health / ping endpoints (used by Railway health check and CI)
@app.get("/health")
async def health():
    return JSONResponse({"status": "ok"})


@app.get("/ping")
async def ping():
    return JSONResponse({"status": "ok"})


# Root endpoint
@app.get("/")
async def root():
    return JSONResponse({"message": "SL Academy Platform API", "version": "2.0.0"})


# Import routers — fail-fast: missing module must never silently produce a broken app
from api.routes import (
    admin,
    ai,
    auth,
    calendar,
    cdss,
    doubts,
    health,
    indicators,
    lessons,
    mandatory_campaigns,
    manager,
    monitoring,
    occupational,
    on_call,
    pa_results,
    questions,
    rostering,
    schedule,
    shift_swap,
    teams,
    test_attempts,
    tracks,
    upload,
    watcher,
    youtube,
)

app.include_router(auth.router, prefix="/api/auth", tags=["Authentication"])
app.include_router(tracks.router, prefix="/api/tracks", tags=["Tracks"])
app.include_router(lessons.router, prefix="/api/lessons", tags=["Lessons"])
app.include_router(questions.router, prefix="/api", tags=["Questions"])
app.include_router(test_attempts.router, prefix="/api/test-attempts", tags=["Test Attempts"])
app.include_router(doubts.router, prefix="/api/doubts", tags=["Doubts"])
app.include_router(teams.router, prefix="/api/teams", tags=["Teams"])
app.include_router(indicators.router, prefix="/api/indicators", tags=["Indicators"])
app.include_router(ai.router, tags=["AI"])
app.include_router(upload.router, prefix="/api/upload", tags=["Upload"])
app.include_router(admin.router, prefix="/api/admin", tags=["Admin"])
app.include_router(manager.router, prefix="/api/manager", tags=["Manager"])
app.include_router(
    pa_results.router,
    prefix="/api/manager/pa-results",
    tags=["PA Results"],
)
app.include_router(
    mandatory_campaigns.router,
    prefix="/api/manager/mandatory-campaigns",
    tags=["Mandatory Campaigns"],
)
app.include_router(
    mandatory_campaigns.doctor_router,
    prefix="/api/mandatory-campaigns",
    tags=["Mandatory Campaigns"],
)
app.include_router(youtube.router, prefix="/api", tags=["YouTube"])
app.include_router(schedule.router, tags=["Schedule"])
app.include_router(calendar.router)  # prefix="/api/calendar" already set in router
app.include_router(monitoring.router)  # prefix="/api/monitoring" already set in router
app.include_router(cdss.router)  # prefix="/api/cdss" already set in router
app.include_router(rostering.router)  # prefix="/api/rostering" already set in router
app.include_router(watcher.router)  # prefix="/api/watcher" already set in router
app.include_router(occupational.router)  # prefix="/api/occupational" already set in router
app.include_router(
    health.router, prefix="/api"
)  # /api/healthz/worker — aligns with frontend proxy /api/*
app.include_router(shift_swap.router)  # prefix="/api/shift-swap" already set in router
app.include_router(on_call.router)  # prefix="/api/on-call" already set in router

logger.info("All routers imported and registered successfully")

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "main:app",
        host=settings.api_host,
        port=settings.api_port,
        reload=settings.api_reload,
    )
