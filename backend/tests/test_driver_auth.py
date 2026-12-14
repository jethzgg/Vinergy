"""Unit and PostgreSQL integration tests for Google OAuth (PKCE/OIDC) and simulated partner linking."""

from __future__ import annotations

import base64
import hashlib
import os
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient

from app import demo_session
from app.auth import google_oauth
from app.auth.google_oauth import (
    OAUTH_STATE_COOKIE,
    GoogleOAuthError,
    GoogleProfile,
    build_google_authorize_url,
    build_pkce_pair,
    sign_token_payload,
    verify_google_id_token,
    verify_token_payload,
)
from app.auth.service import DriverAuthService
from app.main import app
from app.reservations.config import ReservationSettings
from app.reservations.service import ReservationService
from app.stations.repository import MIGRATIONS_DIR, REPO_ROOT, SEED_SQL

SECRET = "driver-auth-test-private-secret-0123456789"
T0 = datetime(2026, 12, 14, 2, 0, tzinfo=timezone.utc)
RESET_SQL = REPO_ROOT / "db" / "reset.sql"


# --- 1. PKCE, signed state, and Google OIDC verification unit tests --------------------------


def test_pkce_pair_is_valid_s256() -> None:
    verifier, challenge = build_pkce_pair()
    assert len(verifier) >= 43
    expected = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).rstrip(b"=").decode("ascii")
    assert challenge == expected


def test_signed_state_token_verifies_and_rejects_tamper_or_expiry() -> None:
    token = sign_token_payload(SECRET, "google_oauth", {"state": "abc", "exp": T0.timestamp() + 300})
    assert verify_token_payload(SECRET, "google_oauth", token, T0) == {"state": "abc", "exp": T0.timestamp() + 300}
    assert verify_token_payload(SECRET, "wrong_purpose", token, T0) is None
    assert verify_token_payload(SECRET, "google_oauth", token + "x", T0) is None
    assert verify_token_payload(SECRET, "google_oauth", token, T0 + timedelta(seconds=301)) is None


def test_build_google_authorize_url_contains_pkce_and_oidc_params() -> None:
    url = build_google_authorize_url(
        client_id="client-123.apps.googleusercontent.com",
        redirect_uri="http://127.0.0.1:8000/api/v1/auth/google/callback",
        state="st-1",
        nonce="nc-1",
        code_challenge="ch-1",
    )
    parsed = urlparse(url)
    qs = parse_qs(parsed.query)
    assert parsed.netloc == "accounts.google.com"
    assert qs["client_id"] == ["client-123.apps.googleusercontent.com"]
    assert qs["response_type"] == ["code"]
    assert qs["scope"] == ["openid email profile"]
    assert qs["code_challenge_method"] == ["S256"]
    assert qs["code_challenge"] == ["ch-1"]
    assert qs["state"] == ["st-1"]
    assert qs["nonce"] == ["nc-1"]


def test_verify_google_id_token_valid_and_rejections(monkeypatch) -> None:
    claims = {
        "iss": "https://accounts.google.com",
        "sub": "google-sub-123",
        "email": "driver@example.com",
        "email_verified": True,
        "nonce": "expected-nonce",
        "name": "Nguyen Van Tai Xe",
        "picture": "https://lh3.googleusercontent.com/avatar.png",
    }
    monkeypatch.setattr(google_oauth.google_id_token, "verify_oauth2_token", lambda *a, **k: dict(claims))

    profile = verify_google_id_token("dummy-jwt", client_id="cid", expected_nonce="expected-nonce")
    assert profile == GoogleProfile(
        sub="google-sub-123",
        email="driver@example.com",
        email_verified=True,
        display_name="Nguyen Van Tai Xe",
        avatar_url="https://lh3.googleusercontent.com/avatar.png",
    )

    # Wrong nonce
    with pytest.raises(GoogleOAuthError, match="nonce"):
        verify_google_id_token("dummy-jwt", client_id="cid", expected_nonce="wrong-nonce")

    # Unverified email
    unverified = {**claims, "email_verified": False}
    monkeypatch.setattr(google_oauth.google_id_token, "verify_oauth2_token", lambda *a, **k: unverified)
    with pytest.raises(GoogleOAuthError, match="not verified"):
        verify_google_id_token("dummy-jwt", client_id="cid", expected_nonce="expected-nonce")

    # Bad issuer
    bad_iss = {**claims, "iss": "https://evil.example.com"}
    monkeypatch.setattr(google_oauth.google_id_token, "verify_oauth2_token", lambda *a, **k: bad_iss)
    with pytest.raises(GoogleOAuthError, match="issuer"):
        verify_google_id_token("dummy-jwt", client_id="cid", expected_nonce="expected-nonce")


# --- 2. HTTP router unit tests (no PostgreSQL required) --------------------------------------


class _StubDriverAuthService:
    def __init__(self):
        self.ttl_minutes = 480
        self.cookie_secure = False
        self.frontend_origin = "http://localhost:5173"
        self.google_oauth_configured = True

    def public_config(self):
        return {
            "google_oauth_configured": True,
            "demo_login_enabled": True,
            "partner_link_demo_enabled": True,
            "partners": [{"partner_code": "GREENSM", "name": "Xanh SM"}],
        }

    def start_google_login(self):
        return "https://accounts.google.com/o/oauth2/v2/auth?state=s1", "signed-state-cookie"

    def complete_google_login(self, *, code, state, state_cookie, previous_raw_sid=None):
        return "issued-raw-sid", {"authenticated": True}


@pytest.fixture()
def stub_auth_client():
    prev = getattr(app.state, "driver_auth_service", None)
    app.state.driver_auth_service = _StubDriverAuthService()
    try:
        with TestClient(app, follow_redirects=False) as client:
            yield client
    finally:
        app.state.driver_auth_service = prev


def test_http_auth_config_and_google_redirect(stub_auth_client) -> None:
    cfg = stub_auth_client.get("/api/v1/auth/config")
    assert cfg.status_code == 200
    assert cfg.json()["google_oauth_configured"] is True

    login = stub_auth_client.get("/api/v1/auth/google/login")
    assert login.status_code == 302
    assert login.headers["location"].startswith("https://accounts.google.com/")
    assert login.headers.get("cache-control") == "no-store"
    assert f"{OAUTH_STATE_COOKIE}=signed-state-cookie" in login.headers.get("set-cookie", "")


def test_http_google_callback_sets_session_and_handles_cancel(stub_auth_client) -> None:
    cancel = stub_auth_client.get("/api/v1/auth/google/callback?error=access_denied")
    assert cancel.status_code == 302
    assert cancel.headers["location"] == "http://localhost:5173/?auth_error=access_denied"

    ok = stub_auth_client.get("/api/v1/auth/google/callback?code=c1&state=s1")
    assert ok.status_code == 302
    assert ok.headers["location"] == "http://localhost:5173/?auth=google_ok"
    cookies = ok.headers.get_list("set-cookie")
    assert any("vinergy_sid=issued-raw-sid" in c and "HttpOnly" in c for c in cookies)


# --- 3. PostgreSQL integration tests (runs when TEST_DATABASE_URL is set, e.g. CI) -----------

TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL", "").strip()


def _prepare_pg(url: str) -> None:
    import psycopg

    with psycopg.connect(url, autocommit=True) as conn:
        if conn.execute("SELECT to_regclass('public.station')").fetchone()[0] is None:
            for migration in sorted(MIGRATIONS_DIR.glob("*.sql")):
                conn.execute(migration.read_text(encoding="utf-8"))
        else:
            if conn.execute("SELECT 1 FROM pg_constraint WHERE conname = 'fk_draft_battery_stock'").fetchone() is not None:
                conn.execute((MIGRATIONS_DIR / "002_reservation_stock.sql").read_text(encoding="utf-8"))
            if conn.execute("SELECT to_regclass('public.auth_identity')").fetchone()[0] is None:
                conn.execute((MIGRATIONS_DIR / "003_driver_auth.sql").read_text(encoding="utf-8"))
            conn.execute((MIGRATIONS_DIR / "004_auth_rate_limit.sql").read_text(encoding="utf-8"))
        conn.execute(RESET_SQL.read_text(encoding="utf-8"))
        conn.execute(SEED_SQL.read_text(encoding="utf-8"))


@pytest.fixture()
def pg_driver_auth():
    if not TEST_DATABASE_URL:
        pytest.skip("TEST_DATABASE_URL not set")
    import psycopg

    dbname = psycopg.conninfo.conninfo_to_dict(TEST_DATABASE_URL).get("dbname", "")
    if not dbname.endswith("_test"):
        pytest.fail(f"Refusing to reset non-test database {dbname!r}")
    _prepare_pg(TEST_DATABASE_URL)

    now = [T0]
    profiles = {
        "code-alice": GoogleProfile(
            sub="sub-alice-001",
            email="alice@gmail.com",
            email_verified=True,
            display_name="Alice Driver",
            avatar_url="https://lh3.googleusercontent.com/alice.png",
        ),
        "code-bob": GoogleProfile(
            sub="sub-bob-002",
            email="bob@gmail.com",
            email_verified=True,
            display_name="Bob Driver",
            avatar_url=None,
        ),
    }

    def fake_exchange(*, code, **kwargs):
        return f"id-token-for:{code}"

    def fake_verify(id_token_str, *, client_id, expected_nonce):
        code = id_token_str.split(":", 1)[1]
        return profiles[code]

    prev_auth = getattr(app.state, "driver_auth_service", None)
    prev_res = app.state.reservation_service
    app.state.driver_auth_service = DriverAuthService(
        database_url=TEST_DATABASE_URL,
        session_secret=SECRET,
        google_client_id="cid-test",
        google_client_secret="csec-test",
        clock=lambda: now[0],
        exchange_code_fn=fake_exchange,
        verify_id_token_fn=fake_verify,
    )
    app.state.reservation_service = ReservationService(
        TEST_DATABASE_URL, ReservationSettings(), session_secret=SECRET, clock=lambda: now[0]
    )
    try:
        with TestClient(app, follow_redirects=False) as client_a, TestClient(app, follow_redirects=False) as client_b:
            yield client_a, client_b
    finally:
        app.state.driver_auth_service = prev_auth
        app.state.reservation_service = prev_res


def _login_google(client: TestClient, code: str) -> dict:
    login_res = client.get("/api/v1/auth/google/login")
    assert login_res.status_code == 302
    state = parse_qs(urlparse(login_res.headers["location"]).query)["state"][0]
    cb = client.get(f"/api/v1/auth/google/callback?code={code}&state={state}")
    assert cb.status_code == 302
    assert cb.headers["location"].endswith("/?auth=google_ok")
    me = client.get("/api/v1/auth/me")
    assert me.status_code == 200
    return me.json()


def test_pg_google_oauth_creates_driver_and_works_with_reservations(pg_driver_auth) -> None:
    client_a, _ = pg_driver_auth
    me = _login_google(client_a, "code-alice")
    user_id = me["user"]["user_id"]
    csrf = me["csrf_token"]
    assert user_id.startswith("DRV-")
    assert len(user_id) <= 20
    assert me["user"]["auth_provider"] == "google"
    assert me["user"]["email"] == "alice@gmail.com"

    # Google-authenticated driver can create a reservation draft using the shared Reservation API
    draft = client_a.post(
        "/api/v1/reservation-drafts",
        json={"station_id": "ST-01", "family_code": "FAM_A", "quantity": 1},
        headers={"X-CSRF-Token": csrf},
    )
    assert draft.status_code == 201

    # Re-logging in with the same Google sub keeps the same user_id and revokes the old session
    old_sid = client_a.cookies.get(demo_session.SESSION_COOKIE)
    me2 = _login_google(client_a, "code-alice")
    assert me2["user"]["user_id"] == user_id
    assert client_a.cookies.get(demo_session.SESSION_COOKIE) != old_sid

    client_a.cookies.clear()
    client_a.cookies.set(demo_session.SESSION_COOKIE, old_sid)
    assert client_a.get("/api/v1/auth/me").status_code == 401


def test_pg_partner_linking_csrf_ownership_and_revoke(pg_driver_auth) -> None:
    client_a, client_b = pg_driver_auth
    me_a = _login_google(client_a, "code-alice")
    me_b = _login_google(client_b, "code-bob")
    csrf_a, csrf_b = me_a["csrf_token"], me_b["csrf_token"]

    # Alice starts linking Xanh SM (GREENSM)
    start_res = client_a.post("/api/v1/driver/links/GREENSM/start", headers={"X-CSRF-Token": csrf_a})
    assert start_res.status_code == 200
    link_state_a = start_res.json()["link_state"]

    # Bob cannot hijack Alice's link_state (anti-Link-CSRF)
    hijack = client_b.post(
        "/api/v1/driver/links/GREENSM/complete",
        json={"link_state": link_state_a, "external_driver_id": "GSM-HN-99999"},
        headers={"X-CSRF-Token": csrf_b},
    )
    assert hijack.status_code == 400
    assert hijack.json()["error"]["code"] == "LINK_STATE_INVALID"

    # Alice completes linking Xanh SM
    done = client_a.post(
        "/api/v1/driver/links/GREENSM/complete",
        json={"link_state": link_state_a, "external_driver_id": "GSM-HN-48219", "vehicle_plate": "30K-888.68"},
        headers={"X-CSRF-Token": csrf_a},
    )
    assert done.status_code == 201
    link = done.json()["link"]
    assert link["partner_code"] == "GREENSM"
    assert link["is_simulated"] is True
    assert link["verification_status"] == "VERIFIED"

    # Duplicate active link for GREENSM returns 409
    dup = client_a.post(
        "/api/v1/driver/links/GREENSM/complete",
        json={"link_state": link_state_a, "external_driver_id": "GSM-HN-77777"},
        headers={"X-CSRF-Token": csrf_a},
    )
    assert dup.status_code == 409
    assert dup.json()["error"]["code"] == "PARTNER_ALREADY_LINKED"

    # Bob cannot revoke Alice's link (ownership enforced -> 404)
    cross_del = client_b.delete(f"/api/v1/driver/links/{link['link_id']}", headers={"X-CSRF-Token": csrf_b})
    assert cross_del.status_code == 404

    # Alice revokes her own link -> 204
    own_del = client_a.delete(f"/api/v1/driver/links/{link['link_id']}", headers={"X-CSRF-Token": csrf_a})
    assert own_del.status_code == 204
    assert client_a.get("/api/v1/driver/links").json()["links"] == []

    # Logout revokes session
    logout = client_a.delete("/api/v1/auth/session", headers={"X-CSRF-Token": csrf_a})
    assert logout.status_code == 204
    assert "set-cookie" not in logout.headers
    assert client_a.get("/api/v1/auth/me").status_code == 401


def test_google_cookies_use_matching_local_hostname() -> None:
    from app.core.config import Settings

    settings = Settings(_env_file=None)
    assert settings.frontend_origin == "http://127.0.0.1:5173"
    assert settings.google_redirect_uri == "http://127.0.0.1:8000/api/v1/auth/google/callback"


@pytest.mark.parametrize(
    ("frontend", "redirect", "secure", "configured"),
    [
        ("http://localhost:5173", "http://127.0.0.1:8000/api/v1/auth/google/callback", False, False),
        ("https://preview.invalid", "https://preview.invalid/api/v1/auth/google/callback", True, True),
        ("https://preview.invalid", "https://preview.invalid/api/v1/auth/google/callback", False, False),
        ("https://preview.invalid", "https://preview.invalid:444/api/v1/auth/google/callback", True, False),
        ("http://preview.invalid", "http://preview.invalid/api/v1/auth/google/callback", False, False),
        ("https://preview.invalid", "https://preview.invalid/wrong", True, False),
    ],
)
def test_google_capability_checks_browser_cookie_topology(
    frontend: str, redirect: str, secure: bool, configured: bool
) -> None:
    service = DriverAuthService(
        database_url="unused",
        session_secret=SECRET,
        cookie_secure=secure,
        frontend_origin=frontend,
        google_redirect_uri=redirect,
        google_client_id="test-client",
        google_client_secret="test-provider-fixture",
    )

    assert service.public_config()["google_oauth_configured"] is configured


@pytest.mark.parametrize(
    ("status", "payload", "expected_error"),
    [
        (200, '{"id_token":"fixture"}', None),
        (502, '{}', "rejected"),
        (200, 'malformed', "Invalid JSON"),
        (200, '{}', "did not include"),
        (200, '[]', "did not include"),
    ],
)
def test_token_exchange_enforces_provider_response_contract(monkeypatch, status, payload, expected_error):
    import httpx
    from app.auth import google_oauth

    def respond(url, *, data, timeout):
        assert url == google_oauth.GOOGLE_TOKEN_URL
        assert data["code_verifier"] == "fixture-verifier"
        assert data["grant_type"] == "authorization_code"
        assert timeout > 0
        return httpx.Response(status, text=payload)

    monkeypatch.setattr(google_oauth.httpx, "post", respond)
    args = {
        "client_id": "client-fixture",
        "client_secret": "fixture-secret",
        "redirect_uri": "http://127.0.0.1:8000/api/v1/auth/google/callback",
        "code": "fixture-code",
        "code_verifier": "fixture-verifier",
    }

    if expected_error:
        with pytest.raises(google_oauth.GoogleOAuthError, match=expected_error):
            google_oauth.exchange_code_for_id_token(**args)
    else:
        assert google_oauth.exchange_code_for_id_token(**args) == "fixture"


@pytest.mark.integration
def test_two_first_logins_for_one_google_subject_use_one_driver(pg_driver_auth):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    first, second = pg_driver_auth
    service = app.state.driver_auth_service
    verify = service._verify_id_token
    barrier = Barrier(2)

    def verify_together(*args, **kwargs):
        profile = verify(*args, **kwargs)
        barrier.wait(timeout=5)
        return profile

    service._verify_id_token = verify_together
    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(lambda client: _login_google(client, "code-alice"), (first, second)))
    assert results[0]["user"]["user_id"] == results[1]["user"]["user_id"]
