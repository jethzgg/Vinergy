"""Regression tests for authentication quotas across PostgreSQL clients."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path

from fastapi import Request
import psycopg
import pytest

from app.errors import ApiError

DB_URL = os.getenv("TEST_DATABASE_URL", "")
NOW = datetime(2026, 12, 14, 16, 0, tzinfo=timezone.utc)
MIGRATION = Path(__file__).resolve().parents[2] / "db/migrations/004_auth_rate_limit.sql"
TEST_SECRET = "rate-limit-test-fixture-value-not-for-deployment"


@pytest.fixture
def database():
    if not DB_URL:
        pytest.skip("TEST_DATABASE_URL not set")
    db_name = psycopg.conninfo.conninfo_to_dict(DB_URL).get("dbname", "")
    assert db_name.endswith("_test"), "Requires an isolated test database"
    with psycopg.connect(DB_URL) as conn:
        conn.execute(MIGRATION.read_text())
        conn.execute("DELETE FROM auth_rate_window")
    return DB_URL


def test_local_rate_limit_uses_peer_instead_of_forwarded_header():
    from app.auth.rate_limit import client_bucket

    request = Request({
        "type": "http",
        "client": ("127.0.0.1", 4455),
        "headers": [(b"x-forwarded-for", b"192.0.2.1"), (b"x-vercel-forwarded-for", b"192.0.2.1")],
    })
    assert client_bucket(request, trust_vercel=False) == "127.0.0.1"
    assert client_bucket(request, trust_vercel=True) == "192.0.2.1"


@pytest.mark.integration
def test_atomic_quota_is_shared_and_resets_at_next_window(database):
    from app.auth.rate_limit import AuthRateLimiter

    clock = [NOW]
    first = AuthRateLimiter(database, TEST_SECRET, clock=lambda: clock[0])
    second = AuthRateLimiter(database, TEST_SECRET, clock=lambda: clock[0])

    def consume(limiter):
        try:
            limiter.require("test-callback", "192.0.2.7", 3)
        except ApiError as exc:
            assert exc.status == 429
            assert int(exc.headers["Retry-After"]) > 0
            return False
        return True

    with ThreadPoolExecutor(max_workers=6) as executor:
        assert sum(executor.map(consume, [first, second] * 3)) == 3
    second.require("test-callback", "192.0.2.8", 3)
    second.require("test-logout", "192.0.2.7", 3)
    clock[0] += timedelta(minutes=1)
    assert consume(first)


def test_unavailable_quota_database_returns_retryable_error(monkeypatch):
    from app.auth.rate_limit import AuthRateLimiter

    def unavailable(*args, **kwargs):
        raise psycopg.OperationalError("fixture connection error")

    monkeypatch.setattr(psycopg, "connect", unavailable)
    with pytest.raises(ApiError) as raised:
        AuthRateLimiter("unused", TEST_SECRET).require("test", "client", 3)

    assert raised.value.status == 503
    assert raised.value.code == "AUTH_RATE_LIMIT_UNAVAILABLE"


def test_callback_over_quota_never_calls_google(monkeypatch):
    from fastapi.testclient import TestClient

    from app.main import app

    class Driver:
        def complete_google_login(self, **kwargs):
            pytest.fail("A throttled callback reached the provider")

    class Deny:
        def require(self, action, identity, limit):
            assert action == "google-callback"
            raise ApiError(429, "AUTH_RATE_LIMITED", "Throttled", headers={"Retry-After": "30"})

    monkeypatch.setattr(app.state, "auth_rate_limiter", Deny())
    monkeypatch.setattr(app.state, "driver_auth_service", Driver())
    with TestClient(app, follow_redirects=False) as client:
        response = client.get("/api/v1/auth/google/callback", params={"state": "fixture", "code": "fixture"})
    assert response.status_code == 429
    assert response.headers["Retry-After"] == "30"
