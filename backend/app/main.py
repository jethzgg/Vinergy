"""Vinergy FastAPI app: health check (1.3.1) and station search/detail (Sprint 1)."""

import logging
import asyncio
from contextlib import asynccontextmanager
import os
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import demo_session, errors
from app.auth.rate_limit import AuthRateLimiter
from app.auth.router import router as driver_auth_router
from app.auth.service import DriverAuthService
from app.core.config import get_settings
from app.demo_session_router import router as demo_session_router
from app.llm.chat_router import router as chat_router
from app.llm.spike_router import router as spike_router
from app.reservations.config import ReservationSettings
from app.reservations.router import router as reservations_router
from app.reservations.service import ReservationService
from app.stations.repository import postgres_repository, sqlite_repository
from app.stations.router import router as stations_router
from app.stations.service import StationService

# Secrets live in the repo-root .env (never committed, see .env.example). Real env vars win.
load_dotenv(Path(__file__).resolve().parents[2] / ".env", override=False)

@asynccontextmanager
async def lifespan(application: FastAPI):
    from app.reservations.expiry_worker import run_expiry_loop
    service = application.state.reservation_service
    stop = asyncio.Event()
    task = None
    if service is not None and service.settings.expiry_worker_enabled:
        task = asyncio.create_task(run_expiry_loop(service, stop, service.settings.expiry_sweep_interval_seconds))
    try:
        yield
    finally:
        stop.set()
        if task is not None:
            await task


app = FastAPI(
    lifespan=lifespan,
    title="Vinergy API",
    version="0.1.0",
    description="Academic demo API for charging/swapping station discovery and battery reservation.",
    # A trailing slash is a different (unknown) route, not a 307 redirect.
    redirect_slashes=False,
)

errors.install(app)


def _station_repository():
    database_url = os.getenv("DATABASE_URL", "").strip()
    if database_url:
        return postgres_repository(database_url)
    logging.getLogger("vinergy").warning(
        "DATABASE_URL is not set: serving stations from an in-memory SQLite copy of db/seed.sql."
    )
    return sqlite_repository()


def _reservation_service():
    """Reservations need PostgreSQL (row locks, advisory locks). Without it the endpoints answer 500.

    With DATABASE_URL set, startup fails with SessionSecretError when SESSION_SECRET is
    empty or the public sample value: the service never runs with a known session key.
    """
    database_url = os.getenv("DATABASE_URL", "").strip()
    if not database_url:
        return None
    return ReservationService(database_url, ReservationSettings.from_env(), get_settings().session_secret)


def _limit_demo_logout(user_id: str) -> None:
    limiter = app.state.auth_rate_limiter
    if limiter is not None:
        limiter.require("logout", user_id, get_settings().auth_write_limit)


def _demo_session_service():
    database_url = os.getenv("DATABASE_URL", "").strip()
    if not database_url:
        return None
    settings = get_settings()
    return demo_session.DemoSessionService(
        database_url=database_url,
        session_secret=settings.session_secret,
        ttl_minutes=settings.session_ttl_minutes,
        demo_login_enabled=settings.demo_login_enabled,
        cookie_secure=settings.cookie_secure,
        logout_quota=_limit_demo_logout,
    )


def _driver_auth_service():
    database_url = os.getenv("DATABASE_URL", "").strip()
    if not database_url:
        return None
    settings = get_settings()
    return DriverAuthService(
        database_url=database_url,
        session_secret=settings.session_secret,
        ttl_minutes=settings.session_ttl_minutes,
        cookie_secure=settings.cookie_secure,
        google_oauth_enabled=settings.google_oauth_enabled,
        google_client_id=settings.google_client_id,
        google_client_secret=settings.google_client_secret,
        google_redirect_uri=settings.google_redirect_uri,
        frontend_origin=settings.frontend_origin,
        demo_login_enabled=settings.demo_login_enabled,
        partner_link_demo_enabled=settings.partner_link_demo_enabled,
        rate_limiter=app.state.auth_rate_limiter,
        write_limit=settings.auth_write_limit,
    )


# Tests can swap these services (see tests/conftest.py, tests/test_reservations_postgres.py).
app.state.station_service = StationService(_station_repository())
app.state.reservation_service = _reservation_service()
app.state.demo_session_service = _demo_session_service()
auth_database_url = os.getenv("DATABASE_URL", "").strip()
auth_settings = get_settings()
app.state.auth_rate_limiter = (
    AuthRateLimiter(auth_database_url, auth_settings.session_secret) if auth_database_url else None
)
app.state.auth_trust_vercel_ip = auth_settings.auth_trust_vercel_ip and os.getenv("VERCEL") == "1"
app.state.driver_auth_service = _driver_auth_service()
app.include_router(stations_router)
app.include_router(driver_auth_router)
app.include_router(demo_session_router)
app.include_router(reservations_router)
app.include_router(spike_router)
app.include_router(chat_router)

allowed_origins = os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in allowed_origins if origin.strip()],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    # The reservation client reads these on cross-origin responses (api_contracts §6.7).
    expose_headers=["X-Request-Id", "Location", "Idempotent-Replayed", "Retry-After"],
)


@app.get("/health", tags=["health"])
@app.get("/api/v1/health", tags=["health"])
def health_check() -> dict:
    """Return service health status for local verification and CI."""
    return {
        "status": "ok",
        "service": "vinergy-backend",
        "is_simulated": True,
    }
