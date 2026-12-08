"""Unit and PostgreSQL integration tests for demo-session lifecycle, ownership, and idempotency (WBS 2.2.3)."""

from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app import demo_session
from app.errors import ApiError
from app.main import app
from app.reservations.config import ReservationSettings
from app.reservations.service import ReservationService
from app.stations.repository import MIGRATIONS_DIR, REPO_ROOT, SEED_SQL

SECRET = "unit-test-private-session-secret-0123456789"
T0 = datetime(2026, 12, 5, 10, 0, tzinfo=timezone.utc)
RESET_SQL = REPO_ROOT / "db" / "reset.sql"


# --- Unit tests (no database required) ---------------------------------------------------------


def test_parse_demo_session_valid() -> None:
    assert demo_session.parse_demo_session_request({"demo_user": "USER-A"}) == "USER-A"
    assert demo_session.parse_demo_session_request({"demo_user": "USER-B"}) == "USER-B"


@pytest.mark.parametrize(
    ("body", "query", "expected_reason"),
    [
        ({}, (), "REQUIRED"),
        ({"demo_user": 123}, (), "INVALID_FORMAT"),
        ({"demo_user": True}, (), "INVALID_FORMAT"),
        ({"demo_user": None}, (), "INVALID_FORMAT"),
        ({"demo_user": "USER-C"}, (), "NOT_IN_ENUM"),
        ({"demo_user": ""}, (), "NOT_IN_ENUM"),
        ({"demo_user": "USER-A", "extra": 1}, (), "UNKNOWN_FIELD"),
        ({"demo_user": "USER-A"}, ("owner",), "UNKNOWN_PARAM"),
    ],
)
def test_parse_demo_session_rejects_invalid(body, query, expected_reason) -> None:
    with pytest.raises(ApiError) as exc_info:
        demo_session.parse_demo_session_request(body, query)
    err = exc_info.value
    assert err.status == 400
    assert any(item["reason"] == expected_reason for item in err.details)


def test_demo_session_service_rejects_bad_config() -> None:
    with pytest.raises(demo_session.SessionSecretError):
        demo_session.DemoSessionService("postgresql://unused", "")
    with pytest.raises(demo_session.SessionSecretError):
        demo_session.DemoSessionService("postgresql://unused", "change-me-local-dev-only")
    with pytest.raises(ValueError):
        demo_session.DemoSessionService("postgresql://unused", SECRET, ttl_minutes=0)
    with pytest.raises(ValueError):
        demo_session.DemoSessionService("postgresql://unused", SECRET, ttl_minutes=True)


class _FakeDemoSessionService:
    """In-memory stub for HTTP adapter tests without PostgreSQL."""

    def __init__(self, demo_login_enabled: bool = True, cookie_secure: bool = False):
        self.demo_login_enabled = demo_login_enabled
        self.ttl_minutes = 480
        self.cookie_secure = cookie_secure
        self.deleted_calls: list[tuple[str | None, str | None]] = []

    def create_session(self, demo_user: str, previous_raw_sid: str | None = None):
        raw_sid = "fake-sid-" + demo_user.lower()
        return raw_sid, {
            "session": {"demo_user": demo_user, "expires_at": "2026-12-05T18:00:00Z"},
            "csrf_token": demo_session.csrf_token_for(SECRET, raw_sid),
        }

    def get_session(self, raw_sid: str | None):
        if not raw_sid:
            raise demo_session.session_required()
        return {
            "session": {"demo_user": "USER-A", "expires_at": "2026-12-05T18:00:00Z"},
            "csrf_token": demo_session.csrf_token_for(SECRET, raw_sid),
        }

    def delete_session(self, raw_sid: str | None, csrf_token: str | None, query_keys=()) -> None:
        if not raw_sid:
            raise demo_session.session_required()
        demo_session.require_csrf(SECRET, raw_sid, csrf_token)
        params = list(query_keys)
        if params:
            raise ApiError.invalid_input(
                [{"field": k, "reason": "UNKNOWN_PARAM", "message": f"Tham số {k} không được hỗ trợ."} for k in params]
            )
        self.deleted_calls.append((raw_sid, csrf_token))


@pytest.fixture()
def fake_session_client():
    prev = getattr(app.state, "demo_session_service", None)
    fake = _FakeDemoSessionService()
    app.state.demo_session_service = fake
    try:
        with TestClient(app) as client:
            yield client, fake
    finally:
        app.state.demo_session_service = prev


def test_http_demo_login_disabled_returns_404(fake_session_client) -> None:
    client, fake = fake_session_client
    fake.demo_login_enabled = False
    res = client.post("/api/v1/demo-session", json={"demo_user": "USER-A"})
    assert res.status_code == 404
    assert res.json()["error"]["code"] == "ROUTE_NOT_FOUND"
    assert res.headers.get("cache-control") == "no-store"


def test_http_post_requires_json_content_type(fake_session_client) -> None:
    client, _ = fake_session_client
    res = client.post("/api/v1/demo-session", content=b'{"demo_user":"USER-A"}', headers={"Content-Type": "text/plain"})
    assert res.status_code == 415
    assert res.headers.get("cache-control") == "no-store"


def test_http_post_sets_cookie_and_delete_clears_it(fake_session_client) -> None:
    client, fake = fake_session_client
    res = client.post("/api/v1/demo-session", json={"demo_user": "USER-A"})
    assert res.status_code == 201
    assert res.headers.get("cache-control") == "no-store"
    set_cookie = res.headers.get("set-cookie", "")
    assert "vinergy_sid=fake-sid-user-a" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "SameSite=lax" in set_cookie.replace("SameSite=Lax", "SameSite=lax")

    csrf = res.json()["csrf_token"]
    del_res = client.delete("/api/v1/demo-session", headers={"X-CSRF-Token": csrf})
    assert del_res.status_code == 204
    assert del_res.headers.get("cache-control") == "no-store"
    del_cookie = del_res.headers.get("set-cookie", "")
    assert "vinergy_sid=" in del_cookie
    assert "Max-Age=0" in del_cookie
    assert fake.deleted_calls == [("fake-sid-user-a", csrf)]


def test_http_get_and_delete_check_order_and_query_params(fake_session_client) -> None:
    client, fake = fake_session_client

    # Unauthenticated GET with query param must return 401 before 400
    unauth = client.get("/api/v1/demo-session?x=1")
    assert unauth.status_code == 401
    assert unauth.json()["error"]["code"] == "SESSION_REQUIRED"

    # Authenticated GET with query param returns 400 UNKNOWN_PARAM
    created = client.post("/api/v1/demo-session", json={"demo_user": "USER-A"})
    csrf = created.json()["csrf_token"]
    bad_get = client.get("/api/v1/demo-session?demo_user=USER-B")
    assert bad_get.status_code == 400
    assert bad_get.json()["error"]["details"][0]["reason"] == "UNKNOWN_PARAM"

    # Authenticated DELETE with valid CSRF and query param returns 400 UNKNOWN_PARAM without revoking
    bad_del = client.delete("/api/v1/demo-session?user_id=USER-B", headers={"X-CSRF-Token": csrf})
    assert bad_del.status_code == 400
    assert bad_del.json()["error"]["details"][0]["reason"] == "UNKNOWN_PARAM"
    assert fake.deleted_calls == []


# --- PostgreSQL integration tests (skipped unless TEST_DATABASE_URL is set) ------------------

TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL", "").strip()


def _prepare_pg(url: str) -> None:
    import psycopg

    with psycopg.connect(url, autocommit=True) as conn:
        if conn.execute("SELECT to_regclass('public.station')").fetchone()[0] is None:
            for migration in sorted(MIGRATIONS_DIR.glob("*.sql")):
                conn.execute(migration.read_text(encoding="utf-8"))
        elif conn.execute("SELECT 1 FROM pg_constraint WHERE conname = 'fk_draft_battery_stock'").fetchone() is not None:
            conn.execute((MIGRATIONS_DIR / "002_reservation_stock.sql").read_text(encoding="utf-8"))
        conn.execute(RESET_SQL.read_text(encoding="utf-8"))
        conn.execute(SEED_SQL.read_text(encoding="utf-8"))


@pytest.fixture()
def pg_clients():
    if not TEST_DATABASE_URL:
        pytest.skip("TEST_DATABASE_URL not set")
    import psycopg

    dbname = psycopg.conninfo.conninfo_to_dict(TEST_DATABASE_URL).get("dbname", "")
    if not dbname.endswith("_test"):
        pytest.fail(f"Refusing to run destructive reset on database {dbname!r}: TEST_DATABASE_URL must end in '_test'")
    _prepare_pg(TEST_DATABASE_URL)

    now = [T0]

    def clock():
        return now[0]

    prev_res = app.state.reservation_service
    prev_sess = app.state.demo_session_service
    app.state.reservation_service = ReservationService(
        TEST_DATABASE_URL, ReservationSettings(expiry_worker_enabled=False), session_secret=SECRET, clock=clock
    )
    app.state.demo_session_service = demo_session.DemoSessionService(
        TEST_DATABASE_URL, session_secret=SECRET, ttl_minutes=480, clock=clock
    )
    try:
        with TestClient(app) as client_a, TestClient(app) as client_b:
            yield client_a, client_b, now
    finally:
        app.state.reservation_service = prev_res
        app.state.demo_session_service = prev_sess


def test_pg_demo_session_lifecycle_and_revocation(pg_clients) -> None:
    client, _, now = pg_clients

    # Initially unauthenticated
    assert client.get("/api/v1/demo-session").status_code == 401

    # Login as USER-A
    created = client.post("/api/v1/demo-session", json={"demo_user": "USER-A"})
    assert created.status_code == 201
    csrf_a = created.json()["csrf_token"]
    assert created.json()["session"]["demo_user"] == "USER-A"

    # Refresh / GET returns same user & CSRF token
    fetched = client.get("/api/v1/demo-session")
    assert fetched.status_code == 200
    assert fetched.json()["session"]["demo_user"] == "USER-A"
    assert fetched.json()["csrf_token"] == csrf_a

    # DELETE without CSRF -> 403, session stays active
    assert client.delete("/api/v1/demo-session").status_code == 403
    assert client.delete("/api/v1/demo-session", headers={"X-CSRF-Token": "wrong"}).status_code == 403
    assert client.get("/api/v1/demo-session").status_code == 200

    # Save old cookie before logout, then logout
    old_sid = client.cookies.get(demo_session.SESSION_COOKIE)
    deleted = client.delete("/api/v1/demo-session", headers={"X-CSRF-Token": csrf_a})
    assert deleted.status_code == 204
    assert client.get("/api/v1/demo-session").status_code == 401

    # Reusing revoked cookie is rejected as 401 SESSION_REQUIRED
    client.cookies.clear()
    client.cookies.set(demo_session.SESSION_COOKIE, old_sid)
    reused = client.get("/api/v1/demo-session")
    assert reused.status_code == 401
    assert reused.json()["error"]["code"] == "SESSION_REQUIRED"


def test_pg_switch_user_revokes_previous_session(pg_clients) -> None:
    client, _, _ = pg_clients

    r1 = client.post("/api/v1/demo-session", json={"demo_user": "USER-A"})
    assert r1.status_code == 201
    sid_a = client.cookies.get(demo_session.SESSION_COOKIE)

    # Switching to USER-B on the same client revokes sid_a
    r2 = client.post("/api/v1/demo-session", json={"demo_user": "USER-B"})
    assert r2.status_code == 201
    assert r2.json()["session"]["demo_user"] == "USER-B"
    sid_b = client.cookies.get(demo_session.SESSION_COOKIE)
    assert sid_b != sid_a

    client.cookies.clear()
    client.cookies.set(demo_session.SESSION_COOKIE, sid_a)
    assert client.get("/api/v1/demo-session").status_code == 401

    client.cookies.clear()
    client.cookies.set(demo_session.SESSION_COOKIE, sid_b)
    assert client.get("/api/v1/demo-session").json()["session"]["demo_user"] == "USER-B"


def test_pg_expired_session_returns_session_expired(pg_clients) -> None:
    client, _, now = pg_clients
    created = client.post("/api/v1/demo-session", json={"demo_user": "USER-A"})
    assert created.status_code == 201
    csrf = created.json()["csrf_token"]

    now[0] = T0 + timedelta(minutes=480)
    res = client.get("/api/v1/demo-session")
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "SESSION_EXPIRED"

    del_res = client.delete("/api/v1/demo-session", headers={"X-CSRF-Token": csrf})
    assert del_res.status_code == 401
    assert del_res.json()["error"]["code"] == "SESSION_EXPIRED"


def test_pg_ownership_and_idempotency_across_real_sessions(pg_clients) -> None:
    client_a, client_b, _ = pg_clients

    # Both users log in via POST /api/v1/demo-session
    csrf_a = client_a.post("/api/v1/demo-session", json={"demo_user": "USER-A"}).json()["csrf_token"]
    csrf_b = client_b.post("/api/v1/demo-session", json={"demo_user": "USER-B"}).json()["csrf_token"]

    # USER-A creates a draft
    draft_a_res = client_a.post(
        "/api/v1/reservation-drafts",
        json={"station_id": "ST-01", "family_code": "FAM_A", "quantity": 1},
        headers={"X-CSRF-Token": csrf_a},
    )
    assert draft_a_res.status_code == 201
    draft_a_id = draft_a_res.json()["draft"]["draft_id"]

    # USER-B cannot read or confirm USER-A's draft (ownership enforced)
    assert client_b.get(f"/api/v1/reservation-drafts/{draft_a_id}").status_code == 404
    cross_confirm = client_b.post(
        "/api/v1/reservations",
        json={"draft_id": draft_a_id, "station_id": "ST-01", "family_code": "FAM_A", "quantity": 1},
        headers={"X-CSRF-Token": csrf_b, "Idempotency-Key": "cross-user-key-123456"},
    )
    assert cross_confirm.status_code == 404

    # USER-A confirms with Idempotency-Key -> 201; retry with same key -> 200 (same order)
    shared_key = "shared-idem-key-12345678"
    confirm_a1 = client_a.post(
        "/api/v1/reservations",
        json={"draft_id": draft_a_id, "station_id": "ST-01", "family_code": "FAM_A", "quantity": 1},
        headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": shared_key},
    )
    assert confirm_a1.status_code == 201
    order_a_id = confirm_a1.json()["reservation"]["reservation_id"]

    confirm_a2 = client_a.post(
        "/api/v1/reservations",
        json={"draft_id": draft_a_id, "station_id": "ST-01", "family_code": "FAM_A", "quantity": 1},
        headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": shared_key},
    )
    assert confirm_a2.status_code == 200
    assert confirm_a2.headers.get("idempotent-replayed") == "true"
    assert confirm_a2.json()["reservation"]["reservation_id"] == order_a_id

    # USER-B can use the exact same Idempotency-Key independently for their own draft
    draft_b_id = client_b.post(
        "/api/v1/reservation-drafts",
        json={"station_id": "ST-01", "family_code": "FAM_A", "quantity": 1},
        headers={"X-CSRF-Token": csrf_b},
    ).json()["draft"]["draft_id"]

    confirm_b = client_b.post(
        "/api/v1/reservations",
        json={"draft_id": draft_b_id, "station_id": "ST-01", "family_code": "FAM_A", "quantity": 1},
        headers={"X-CSRF-Token": csrf_b, "Idempotency-Key": shared_key},
    )
    assert confirm_b.status_code == 201
    assert confirm_b.json()["reservation"]["reservation_id"] != order_a_id
