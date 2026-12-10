"""Integration tests: reservation drafts and atomic confirmation on real PostgreSQL (WBS 2.2.1).

Opt-in like test_stations_postgres.py: TEST_DATABASE_URL must name an ISOLATED database
ending in "_test". Every test starts from db/reset.sql + db/seed.sql (which DELETE all rows).
Time is fixed through the service clock (Reservation_Design D-06), starting at T0.
"""

import json
import os
import threading
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app import demo_session
from app.errors import ApiError
from app.main import app
from app.reservations import store
from app.reservations.config import ReservationSettings
from app.reservations.service import ReservationService
from app.reservations.validation import ConfirmRequest, DraftRequest
from app.stations.repository import MIGRATIONS_DIR, REPO_ROOT, SEED_SQL
from app.stations.service import StationService

psycopg = pytest.importorskip("psycopg")

TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL", "").strip()
pytestmark = pytest.mark.skipif(not TEST_DATABASE_URL, reason="TEST_DATABASE_URL not set")

RESET_SQL = REPO_ROOT / "db" / "reset.sql"
SECRET = "test-session-secret"
T0 = datetime(2026, 11, 25, 8, 0, tzinfo=timezone.utc)
MIN = timedelta(minutes=1)


# --- database helpers ------------------------------------------------------------------------

def _script(conn, path):
    conn.execute(path.read_text(encoding="utf-8"))


def _prepare(url):
    """Create the schema on an empty DB, or bring a 001-only DB up to 002, then reset + seed."""
    with psycopg.connect(url, autocommit=True) as conn:
        if conn.execute("SELECT to_regclass('public.station')").fetchone()[0] is None:
            for migration in sorted(MIGRATIONS_DIR.glob("*.sql")):
                _script(conn, migration)
        elif conn.execute("SELECT 1 FROM pg_constraint WHERE conname = 'fk_draft_battery_stock'").fetchone():
            _script(conn, MIGRATIONS_DIR / "002_reservation_stock.sql")
        _script(conn, RESET_SQL)
        _script(conn, SEED_SQL)


def sql(url, statement, args=()):
    with psycopg.connect(url, autocommit=True) as conn:
        cur = conn.execute(statement, args)
        return cur.fetchall() if cur.description else None


def scalar(url, statement, args=()):
    return sql(url, statement, args)[0][0]


def stock(url, station="ST-01", family="FAM_A"):
    rows = sql(url, "SELECT available_batteries FROM station_battery_stock WHERE station_id = %s AND family_code = %s",
               (station, family))
    return rows[0][0] if rows else None


def totals(url):
    """(sum of all stock, number of orders, number of idempotency records): must not move on a rejection."""
    return (
        scalar(url, "SELECT coalesce(sum(available_batteries), 0) FROM station_battery_stock"),
        scalar(url, "SELECT count(*) FROM reservation"),
        scalar(url, "SELECT count(*) FROM idempotency_record"),
    )


# --- fixtures --------------------------------------------------------------------------------

class Clock:
    def __init__(self, now):
        self.now = now

    def __call__(self):
        return self.now


@pytest.fixture(scope="module")
def pg_url():
    dbname = psycopg.conninfo.conninfo_to_dict(TEST_DATABASE_URL).get("dbname", "")
    if not dbname.endswith("_test"):
        pytest.fail(f"Refusing to reset database {dbname!r}: TEST_DATABASE_URL must point to a *_test database.")
    _prepare(TEST_DATABASE_URL)
    yield TEST_DATABASE_URL
    _prepare(TEST_DATABASE_URL)


@pytest.fixture
def url(pg_url):
    _prepare(pg_url)
    return pg_url


@pytest.fixture
def clock():
    return Clock(T0)


@pytest.fixture
def svc(url, clock):
    return ReservationService(url, ReservationSettings(), SECRET, clock)


@pytest.fixture
def client(svc, monkeypatch):
    monkeypatch.setattr(app.state, "reservation_service", svc)
    return TestClient(app)


def login(url, user="USER-A", created=T0 - 10 * MIN, ttl=timedelta(hours=8), revoked=False):
    """Insert a demo session the way 2.2.3 will; return (cookie value, csrf token)."""
    raw = demo_session.new_raw_sid()
    sql(url,
        "INSERT INTO user_session (session_token_hash, user_id, created_at, expires_at, revoked_at)"
        " VALUES (%s, %s, %s, %s, %s)",
        (demo_session.session_token_hash(SECRET, raw), user, created, created + ttl, created if revoked else None))
    return raw, demo_session.csrf_token_for(SECRET, raw)


def call(client, method, path, session=None, body=None, key=None, csrf=True, content_type="application/json"):
    headers = {}
    if session:
        raw, token = session
        headers["Cookie"] = f"{demo_session.SESSION_COOKIE}={raw}"
        if csrf:
            headers[demo_session.CSRF_HEADER] = token
    if key:
        headers["Idempotency-Key"] = key
    if body is not None:
        headers["Content-Type"] = content_type
        content = body if isinstance(body, (bytes, str)) else json.dumps(body)
        return client.request(method, path, content=content, headers=headers)
    return client.request(method, path, headers=headers)


def error(response):
    body = response.json()["error"]
    return response.status_code, body["code"], [d["reason"] for d in body["details"]]


def draft(svc, user="USER-A", station="ST-01", family="FAM_A"):
    return svc.create_draft(user, DraftRequest(family, station_id=station))


def confirm_req(d, key, **override):
    fields = {"draft_id": d["draft_id"], "station_id": d["station"]["station_id"],
              "family_code": d["family_code"], "quantity": 1, **override}
    return ConfirmRequest(key, **fields)


def body_of(d, **override):
    return {"draft_id": d["draft_id"], "station_id": d["station"]["station_id"],
            "family_code": d["family_code"], "quantity": 1, **override}


def outcome(fn, *args):
    try:
        status, reservation = fn(*args)
        return status, reservation["reservation_id"]
    except ApiError as exc:
        return exc.code, exc.details[0]["reason"] if exc.details else None


def run_parallel(*calls):
    """Start every call at the same instant on its own thread/connection; return results in order."""
    barrier = threading.Barrier(len(calls))
    results = [None] * len(calls)

    def worker(i, fn, args):
        barrier.wait()
        results[i] = outcome(fn, *args)

    threads = [threading.Thread(target=worker, args=(i, fn, args)) for i, (fn, args) in enumerate(calls)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=30)
    return results


def slow_stock_take(monkeypatch, seconds=0.3):
    """Hold the stock row lock a little after taking a battery, so a competitor really waits on it."""
    original = store.take_one_battery

    def slow(conn, station_id, family_code):
        taken = original(conn, station_id, family_code)
        threading.Event().wait(seconds)
        return taken

    monkeypatch.setattr(store, "take_one_battery", slow)


KEY_A1 = "key-user-a-000000000001"
KEY_A2 = "key-user-a-000000000002"
KEY_B1 = "key-user-b-000000000001"


# --- session, CSRF and request order (§1.3, §3) ------------------------------------------------

def test_session_is_checked_first(client):
    response = call(client, "POST", "/api/v1/reservations", body="not json", content_type="text/plain")
    assert error(response)[:2] == (401, "SESSION_REQUIRED")


def test_revoked_and_expired_sessions(client, url, clock):
    revoked = login(url, revoked=True)
    assert error(call(client, "GET", f"/api/v1/reservation-drafts/{'0' * 8}-0000-4000-8000-{'0' * 12}",
                      session=revoked))[:2] == (401, "SESSION_REQUIRED")
    short = login(url, created=T0 - 10 * MIN, ttl=10 * MIN)  # expires exactly at T0
    response = call(client, "POST", "/api/v1/reservation-drafts", session=short,
                    body={"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"})
    assert error(response)[:2] == (401, "SESSION_EXPIRED")  # AE-23f, boundary is expired
    clock.now = T0 - timedelta(microseconds=1)
    assert call(client, "POST", "/api/v1/reservation-drafts", session=short,
                body={"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"}).status_code == 201


def test_order_content_type_then_csrf_then_validation(client, url):
    session = login(url)
    bad = {"quantity": 2}
    assert error(call(client, "POST", "/api/v1/reservations", session=session, csrf=False,
                      body="x", content_type="text/plain"))[:2] == (415, "UNSUPPORTED_MEDIA_TYPE")
    assert error(call(client, "POST", "/api/v1/reservations", session=session, csrf=False,
                      body=bad))[:2] == (403, "CSRF_INVALID")
    status, code, reasons = error(call(client, "POST", "/api/v1/reservations", session=session, body=bad))
    assert (status, code) == (400, "INVALID_INPUT")
    assert reasons == ["REQUIRED", "REQUIRED", "REQUIRED", "REQUIRED", "MUST_BE_ONE"]


def test_csrf_of_another_session_is_rejected(client, url):
    a, b = login(url, "USER-A"), login(url, "USER-B")
    response = call(client, "POST", "/api/v1/reservation-drafts", session=(a[0], b[1]),
                    body={"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"})
    assert error(response)[:2] == (403, "CSRF_INVALID")


# --- drafts (AE-03, AE-09, AE-10a, AE-18) -------------------------------------------------------

def test_ae09_draft_holds_no_stock(client, url):
    before = totals(url)
    response = call(client, "POST", "/api/v1/reservation-drafts", session=login(url),
                    body={"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"})
    assert response.status_code == 201
    assert response.headers["cache-control"] == "no-store"
    body = response.json()
    assert body["is_simulated"] is True
    d = body["draft"]
    assert d["status"] == "OPEN" and d["reservation_id"] is None
    assert d["station"] == {
        "station_id": "ST-01", "name": "Vinergy Demo Station 01", "area_label": "Hai Ba Trung demo area",
        "coordinates": {"lat": 21.005, "lng": 105.8435}, "distance_km": None, "distance_display": None,
    }
    assert (d["family_code"], d["quantity"], d["available_batteries"], d["hold_minutes"]) == ("FAM_A", 1, 6, 15)
    assert (d["created_at"], d["expires_at"]) == ("2026-11-25T08:00:00Z", "2026-11-25T08:05:00Z")
    assert totals(url) == before
    assert scalar(url, "SELECT user_id FROM reservation_draft WHERE draft_id = %s", (d["draft_id"],)) == "USER-A"


def test_ae18_nearest_skips_out_of_stock_station(client, url):
    response = call(client, "POST", "/api/v1/reservation-drafts", session=login(url),
                    body={"family_code": "FAM_A", "quantity": 1, "nearest": {"lat": 21.0032, "lng": 105.856}})
    station = response.json()["draft"]["station"]
    assert response.status_code == 201
    assert station["station_id"] == "ST-03"
    assert station["distance_km"] == pytest.approx(1.1619073809919698, abs=1e-12)
    assert station["distance_display"] == "1.2 km"


def test_ae18_nearest_does_not_widen_radius(client, url):
    response = call(client, "POST", "/api/v1/reservation-drafts", session=login(url),
                    body={"family_code": "FAM_A", "quantity": 1,
                          "nearest": {"lat": 21.0032, "lng": 105.856, "radius_km": 0.5}})
    assert error(response)[:2] == (409, "NO_ELIGIBLE_STATION")
    assert scalar(url, "SELECT count(*) FROM reservation_draft") == 0


@pytest.mark.parametrize("station, reason", [
    ("ST-02", "CHARGING_ONLY"), ("ST-04", "UNSUPPORTED_FAMILY"), ("ST-09", "STATION_CLOSED"),
    ("ST-13", "STATION_MAINTENANCE"), ("ST-05", "OUT_OF_STOCK"),
])
def test_ae10a_ineligible_station_gets_no_draft(client, url, station, reason):
    before = totals(url)
    response = call(client, "POST", "/api/v1/reservation-drafts", session=login(url),
                    body={"family_code": "FAM_A", "quantity": 1, "station_id": station})
    assert error(response) == (409, "STATION_NOT_ELIGIBLE", [reason])
    assert scalar(url, "SELECT count(*) FROM reservation_draft") == 0
    assert totals(url) == before


def test_unknown_station(client, url):
    response = call(client, "POST", "/api/v1/reservation-drafts", session=login(url),
                    body={"family_code": "FAM_A", "quantity": 1, "station_id": "ST-99"})
    assert error(response)[:2] == (404, "STATION_NOT_FOUND")


def test_get_draft_status_and_ownership(client, url, svc, clock):
    a = login(url, "USER-A")
    d = draft(svc)
    path = f"/api/v1/reservation-drafts/{d['draft_id']}"
    got = call(client, "GET", path, session=a).json()["draft"]
    assert got == d  # created by station_id, so distance is null both times
    assert error(call(client, "GET", path, session=login(url, "USER-B")))[:2] == (404, "DRAFT_NOT_FOUND")  # AE-14
    assert error(call(client, "GET", "/api/v1/reservation-drafts/not-a-uuid", session=a))[:3] == \
        (400, "INVALID_INPUT", ["INVALID_FORMAT"])
    clock.now = T0 + 4 * MIN
    status, r = svc.confirm("USER-A", confirm_req(d, KEY_A1))
    used = call(client, "GET", path, session=a).json()["draft"]
    assert (used["status"], used["reservation_id"], used["available_batteries"]) == ("USED", r["reservation_id"], 5)
    clock.now = T0 + 5 * MIN
    assert call(client, "GET", path, session=a).json()["draft"]["status"] == "USED"  # USED wins over EXPIRED
    other = draft(svc)
    clock.now = T0 + 10 * MIN + 5 * MIN
    assert call(client, "GET", f"/api/v1/reservation-drafts/{other['draft_id']}", session=a)\
        .json()["draft"]["status"] == "EXPIRED"


# --- confirmation (AE-10, AE-10b, AE-09a, AE-17) -----------------------------------------------

def test_ae10_confirm_takes_exactly_one_battery(client, url, svc, clock):
    session = login(url)
    d = draft(svc)
    ports_before = sql(url, "SELECT station_id, family_code, available_ports FROM station_charging_port ORDER BY 1, 2")
    clock.now = T0 + 4 * MIN
    response = call(client, "POST", "/api/v1/reservations", session=session, key=KEY_A1, body=body_of(d))
    assert response.status_code == 201
    r = response.json()["reservation"]
    assert response.headers["location"] == f"/api/v1/reservations/{r['reservation_id']}"
    assert response.headers["cache-control"] == "no-store"
    assert "idempotent-replayed" not in response.headers
    assert r == {
        "reservation_id": r["reservation_id"], "status": "ACTIVE", "draft_id": d["draft_id"],
        "station": {"station_id": "ST-01", "name": "Vinergy Demo Station 01",
                    "area_label": "Hai Ba Trung demo area", "coordinates": {"lat": 21.005, "lng": 105.8435}},
        "family_code": "FAM_A", "quantity": 1,
        "created_at": "2026-11-25T08:04:00Z", "expires_at": "2026-11-25T08:19:00Z",  # AE-10b: 15 min from confirm
        "cancelled_at": None, "expired_at": None,
    }
    assert (stock(url), stock(url, family="FAM_B")) == (5, 4)
    assert sql(url, "SELECT station_id, family_code, available_ports FROM station_charging_port ORDER BY 1, 2") \
        == ports_before
    assert scalar(url, "SELECT count(*) FROM reservation") == 1


def test_ae10b_hold_follows_configuration(url, clock):
    svc = ReservationService(url, ReservationSettings(hold_minutes=20), SECRET, clock)
    d = draft(svc)
    clock.now = T0 + 4 * MIN
    assert draft(svc)["hold_minutes"] == 20
    _, r = svc.confirm("USER-A", confirm_req(d, KEY_A1))
    assert r["expires_at"] == "2026-11-25T08:24:00Z"


def test_ae09a_confirm_exactly_at_draft_expiry_is_rejected_and_keeps_nothing(svc, url, clock):
    d = draft(svc)
    before = totals(url)
    clock.now = T0 + 5 * MIN
    assert outcome(svc.confirm, "USER-A", confirm_req(d, KEY_A1)) == ("DRAFT_STALE", "DRAFT_EXPIRED")
    assert totals(url) == before
    # Rejected requests store nothing, so the same key works with a fresh draft.
    fresh = draft(svc)
    assert outcome(svc.confirm, "USER-A", confirm_req(fresh, KEY_A1))[0] == 201


@pytest.mark.parametrize("override, field", [
    ({"station_id": "ST-03"}, "station_id"), ({"family_code": "FAM_B"}, "family_code"),
])
def test_body_must_match_the_draft(svc, url, override, field):
    d = draft(svc)
    before = totals(url)
    with pytest.raises(ApiError) as exc:
        svc.confirm("USER-A", confirm_req(d, KEY_A1, **override))
    assert (exc.value.code, exc.value.details[0]["field"], exc.value.details[0]["reason"]) == \
        ("DRAFT_STALE", field, "CONTENT_MISMATCH")
    assert totals(url) == before


def test_ae17_used_draft_with_new_key(svc, url):
    d = draft(svc)
    svc.confirm("USER-A", confirm_req(d, KEY_A1))
    assert outcome(svc.confirm, "USER-A", confirm_req(d, KEY_A2)) == ("DRAFT_ALREADY_USED", None)
    assert (stock(url), scalar(url, "SELECT count(*) FROM reservation")) == (5, 1)


def test_ae14_other_users_draft_is_not_found(client, url, svc):
    d = draft(svc, "USER-A")
    response = call(client, "POST", "/api/v1/reservations", session=login(url, "USER-B"), key=KEY_A1, body=body_of(d))
    assert error(response)[:2] == (404, "DRAFT_NOT_FOUND")
    assert (stock(url), scalar(url, "SELECT count(*) FROM reservation")) == (6, 0)


# --- AE-10a at confirmation: the station changes after the draft -------------------------------

AE10A_CHANGES = {
    "STATION_CLOSED": ["UPDATE station SET opening_status = 'CLOSED' WHERE station_id = 'ST-01'"],
    "STATION_MAINTENANCE": ["UPDATE station SET opening_status = 'MAINTENANCE' WHERE station_id = 'ST-01'",
                            "UPDATE station_battery_stock SET available_batteries = 0 WHERE station_id = 'ST-01'"],
    "OUT_OF_STOCK": ["UPDATE station_battery_stock SET available_batteries = 0"
                     " WHERE station_id = 'ST-01' AND family_code = 'FAM_A'"],
    "CHARGING_ONLY": ["DELETE FROM station_battery_stock WHERE station_id = 'ST-01'"],
    "UNSUPPORTED_FAMILY": ["DELETE FROM station_battery_stock WHERE station_id = 'ST-01' AND family_code = 'FAM_A'",
                           "DELETE FROM station_charging_port WHERE station_id = 'ST-01' AND family_code = 'FAM_A'"],
}


@pytest.mark.parametrize("reason", list(AE10A_CHANGES))
def test_ae10a_station_changed_before_confirm(svc, url, reason):
    d = draft(svc)
    for statement in AE10A_CHANGES[reason]:
        sql(url, statement)
    before = totals(url)
    assert outcome(svc.confirm, "USER-A", confirm_req(d, KEY_A1)) == ("STATION_NOT_ELIGIBLE", reason)
    assert totals(url) == before


def test_active_order_protects_its_stock_row(svc, url):
    """Migration 002: the row an ACTIVE order will release into cannot be deleted."""
    svc.confirm("USER-A", confirm_req(draft(svc), KEY_A1))
    with pytest.raises(psycopg.errors.ForeignKeyViolation):
        sql(url, "DELETE FROM station_battery_stock WHERE station_id = 'ST-01' AND family_code = 'FAM_A'")
    assert stock(url) == 5


# --- retries and idempotency (AE-11, AE-12) ---------------------------------------------------

def test_ae11_replay_returns_the_same_order(client, url, svc, clock):
    session = login(url)
    d = draft(svc)
    clock.now = T0 + 4 * MIN
    first = call(client, "POST", "/api/v1/reservations", session=session, key=KEY_A1, body=body_of(d))
    assert first.status_code == 201
    rid = first.json()["reservation"]["reservation_id"]

    clock.now = T0 + 10 * MIN  # draft expired, order still held
    replay = call(client, "POST", "/api/v1/reservations", session=session, key=KEY_A1,
                  body=dict(reversed(list(body_of(d).items()))))  # key order does not matter
    assert replay.status_code == 200
    assert replay.headers["idempotent-replayed"] == "true"
    assert "location" not in replay.headers
    assert replay.json()["reservation"] == first.json()["reservation"]
    assert (stock(url), scalar(url, "SELECT count(*) FROM reservation")) == (5, 1)

    clock.now = T0 + 19 * MIN  # hold over: replay reconciles to EXPIRED and releases once (BR-09)
    expired = call(client, "POST", "/api/v1/reservations", session=session, key=KEY_A1, body=body_of(d))
    assert expired.status_code == 200
    assert (expired.json()["reservation"]["reservation_id"], expired.json()["reservation"]["status"]) == \
        (rid, "EXPIRED")
    assert expired.json()["reservation"]["expired_at"] == "2026-11-25T08:19:00Z"
    again = call(client, "POST", "/api/v1/reservations", session=session, key=KEY_A1, body=body_of(d))
    assert again.json()["reservation"]["status"] == "EXPIRED"
    assert (stock(url), scalar(url, "SELECT count(*) FROM reservation")) == (6, 1)


def test_ae12_same_key_different_body(svc, url):
    d1, d2 = draft(svc), draft(svc, station="ST-03")
    svc.confirm("USER-A", confirm_req(d1, KEY_A1))
    before = totals(url)
    assert outcome(svc.confirm, "USER-A", confirm_req(d2, KEY_A1)) == ("IDEMPOTENCY_KEY_REUSED", None)
    assert totals(url) == before


def test_keys_are_scoped_per_user(svc, url):
    svc.confirm("USER-A", confirm_req(draft(svc, "USER-A"), KEY_A1))
    assert outcome(svc.confirm, "USER-B", confirm_req(draft(svc, "USER-B"), KEY_A1))[0] == 201
    assert stock(url) == 4


def test_ae11a_two_independent_orders_for_one_user(svc, url):
    r1 = outcome(svc.confirm, "USER-A", confirm_req(draft(svc), KEY_A1))
    r2 = outcome(svc.confirm, "USER-A", confirm_req(draft(svc), KEY_A2))
    assert r1[0] == r2[0] == 201 and r1[1] != r2[1]
    assert stock(url) == 4


def test_request_in_progress_when_same_key_is_busy(client, url, clock, monkeypatch):
    svc = ReservationService(url, ReservationSettings(idempotency_lock_timeout_ms=200), SECRET, clock)
    monkeypatch.setattr(app.state, "reservation_service", svc)
    session = login(url)
    d = draft(svc)
    with psycopg.connect(url, autocommit=True) as holder, holder.transaction():
        store.advisory_lock(holder, "USER-A", KEY_A1)  # another request with this key is "running"
        busy = call(client, "POST", "/api/v1/reservations", session=session, key=KEY_A1, body=body_of(d))
    assert error(busy)[:2] == (409, "REQUEST_IN_PROGRESS")
    assert busy.headers["retry-after"] == "1"
    assert (stock(url), scalar(url, "SELECT count(*) FROM idempotency_record")) == (6, 0)
    retry = call(client, "POST", "/api/v1/reservations", session=session, key=KEY_A1, body=body_of(d))
    assert retry.status_code == 201


def test_failure_after_taking_stock_rolls_everything_back(svc, url, monkeypatch):
    """BR-07: no half-made order. Break the last write; stock, order and key must all be untouched."""
    d = draft(svc)
    before = totals(url)

    def broken(*args, **kwargs):
        raise RuntimeError("simulated crash after stock was taken")

    monkeypatch.setattr(store, "insert_idempotency", broken)
    with pytest.raises(RuntimeError):
        svc.confirm("USER-A", confirm_req(d, KEY_A1))
    assert totals(url) == before
    monkeypatch.undo()
    assert outcome(svc.confirm, "USER-A", confirm_req(d, KEY_A1))[0] == 201  # draft still usable


# --- concurrency: never overbook (AE-13, AE-11, AE-17) -------------------------------------------

@pytest.mark.parametrize("round_no", range(3))
def test_ae13_last_battery_goes_to_exactly_one_user(svc, url, monkeypatch, round_no):
    sql(url, "UPDATE station_battery_stock SET available_batteries = 1 WHERE station_id = 'ST-01' AND family_code = 'FAM_A'")
    da, db = draft(svc, "USER-A"), draft(svc, "USER-B")
    slow_stock_take(monkeypatch)
    results = run_parallel(
        (svc.confirm, ("USER-A", confirm_req(da, KEY_A1))),
        (svc.confirm, ("USER-B", confirm_req(db, KEY_A2))),
    )
    assert sorted(r[0] for r in results if r[0] == 201) == [201]
    assert [r for r in results if r[0] != 201] == [("STATION_NOT_ELIGIBLE", "OUT_OF_STOCK")]
    assert (stock(url), scalar(url, "SELECT count(*) FROM reservation")) == (0, 1)


def test_many_users_two_batteries_never_overbooked(svc, url):
    users = ["USER-A", "USER-B", "USER-C", "USER-D", "USER-E", "USER-F"]
    sql(url, "INSERT INTO app_user (user_id) VALUES ('USER-C'), ('USER-D'), ('USER-E'), ('USER-F')")
    sql(url, "UPDATE station_battery_stock SET available_batteries = 2 WHERE station_id = 'ST-01' AND family_code = 'FAM_A'")
    drafts = [draft(svc, u) for u in users]
    results = run_parallel(*[
        (svc.confirm, (u, confirm_req(d, f"key-{u.lower()}-concurrent-1"))) for u, d in zip(users, drafts)
    ])
    assert sum(1 for r in results if r[0] == 201) == 2
    assert sorted(r for r in results if r[0] != 201) == [("STATION_NOT_ELIGIBLE", "OUT_OF_STOCK")] * 4
    assert (stock(url), scalar(url, "SELECT count(*) FROM reservation")) == (0, 2)


def test_ae11_concurrent_retries_with_same_key_make_one_order(svc, url, monkeypatch):
    d = draft(svc)
    slow_stock_take(monkeypatch)
    results = run_parallel(
        (svc.confirm, ("USER-A", confirm_req(d, KEY_A1))),
        (svc.confirm, ("USER-A", confirm_req(d, KEY_A1))),
    )
    assert sorted(r[0] for r in results) == [200, 201]
    assert results[0][1] == results[1][1]
    assert (stock(url), scalar(url, "SELECT count(*) FROM reservation")) == (5, 1)


def test_ae17_same_draft_two_keys_concurrently(svc, url, monkeypatch):
    d = draft(svc)
    slow_stock_take(monkeypatch)
    results = run_parallel(
        (svc.confirm, ("USER-A", confirm_req(d, KEY_A1))),
        (svc.confirm, ("USER-A", confirm_req(d, KEY_A2))),
    )
    assert sum(1 for r in results if r[0] == 201) == 1
    assert [r for r in results if r[0] != 201] == [("DRAFT_ALREADY_USED", None)]
    assert (stock(url), scalar(url, "SELECT count(*) FROM reservation")) == (5, 1)


# --- review fixes: decision time after the lock waits (AE-09a, AE-10b) ---------------------------

def wait_until_blocked(url, timeout=10.0):
    """Return once some other backend of this database is waiting on a lock."""
    pause = threading.Event()
    for _ in range(int(timeout / 0.02)):
        if scalar(url, "SELECT count(*) FROM pg_stat_activity"
                       " WHERE datname = current_database() AND wait_event_type = 'Lock'"):
            return
        pause.wait(0.02)
    pytest.fail("the confirmation never queued behind the held lock")


def run_behind_stock_lock(url, clock, fn, args, wait_from, release_at):
    """Hold ST-01's stock rows, start fn(*args) at `wait_from`, move the clock to `release_at`
    while it is queued, then release the rows. Returns outcome(fn, *args)."""
    result = {}
    with psycopg.connect(url, autocommit=True) as holder, holder.transaction():
        holder.execute("SELECT 1 FROM station_battery_stock WHERE station_id = 'ST-01' FOR UPDATE").fetchall()
        clock.now = wait_from
        worker = threading.Thread(target=lambda: result.setdefault("r", outcome(fn, *args)))
        worker.start()
        wait_until_blocked(url)
        clock.now = release_at
    worker.join(timeout=30)
    return result["r"]


def test_ae09a_draft_expiring_while_queued_is_rejected(svc, url, clock):
    """Arrive 08:04:59, wait on another transaction's stock lock until 08:05:00: the draft is expired."""
    d = draft(svc)
    before = totals(url)
    got = run_behind_stock_lock(url, clock, svc.confirm, ("USER-A", confirm_req(d, KEY_A1)),
                                wait_from=T0 + 5 * MIN - timedelta(seconds=1), release_at=T0 + 5 * MIN)
    assert got == ("DRAFT_STALE", "DRAFT_EXPIRED")
    assert totals(url) == before
    assert (stock(url), scalar(url, "SELECT count(*) FROM reservation")) == (6, 0)


def test_ae10b_hold_starts_when_the_locks_are_granted(svc, url, clock):
    """Queued 08:01 -> 08:03: the order is created at 08:03 and held a full 15 minutes, until 08:18."""
    d = draft(svc)
    status, rid = run_behind_stock_lock(url, clock, svc.confirm, ("USER-A", confirm_req(d, KEY_A1)),
                                        wait_from=T0 + 1 * MIN, release_at=T0 + 3 * MIN)
    assert status == 201
    created, expires = sql(url, "SELECT created_at, expires_at FROM reservation WHERE reservation_id = %s",
                           (rid,))[0]
    assert (created, expires) == (T0 + 3 * MIN, T0 + 18 * MIN)
    assert scalar(url, "SELECT created_at FROM idempotency_record") == T0 + 3 * MIN
    assert stock(url) == 5


def test_replay_reaching_hold_expiry_while_queued_expires_once(svc, url, clock):
    """A retry that waits across the hold deadline (08:15) reports EXPIRED and returns the battery."""
    d = draft(svc)
    status, reservation = svc.confirm("USER-A", confirm_req(d, KEY_A1))
    rid = reservation["reservation_id"]
    assert (status, stock(url)) == (201, 5)
    result = {}
    with psycopg.connect(url, autocommit=True) as holder, holder.transaction():
        holder.execute("SELECT 1 FROM reservation WHERE reservation_id = %s FOR UPDATE", (rid,)).fetchall()
        clock.now = T0 + 15 * MIN - timedelta(seconds=1)
        worker = threading.Thread(
            target=lambda: result.setdefault("r", outcome(svc.confirm, "USER-A", confirm_req(d, KEY_A1)))
        )
        worker.start()
        wait_until_blocked(url)
        clock.now = T0 + 15 * MIN
    worker.join(timeout=30)
    assert result["r"] == (200, rid)
    assert scalar(url, "SELECT status FROM reservation") == "EXPIRED"
    assert stock(url) == 6


# --- review fixes: a nearest draft is built from the snapshot it was chosen from ------------------

NEAR_ST03 = {"lat": 21.0032, "lng": 105.856}


def test_nearest_draft_never_shows_open_with_zero_stock(client, url, monkeypatch):
    """Another order takes ST-03's last battery right after the search. The draft reflects the data
    it was chosen from (never OPEN with 0 available), and confirmation re-checks stock on its own."""
    sql(url, "UPDATE station_battery_stock SET available_batteries = 1"
             " WHERE station_id = 'ST-03' AND family_code = 'FAM_A'")
    original = StationService.search

    def search_then_competitor_takes_last(self, query):
        result = original(self, query)
        sql(url, "UPDATE station_battery_stock SET available_batteries = 0"
                 " WHERE station_id = 'ST-03' AND family_code = 'FAM_A'")
        return result

    monkeypatch.setattr(StationService, "search", search_then_competitor_takes_last)
    session = login(url)
    response = call(client, "POST", "/api/v1/reservation-drafts", session=session,
                    body={"family_code": "FAM_A", "quantity": 1, "nearest": NEAR_ST03})
    monkeypatch.setattr(StationService, "search", original)
    d = response.json()["draft"]
    assert response.status_code == 201
    assert (d["status"], d["station"]["station_id"], d["available_batteries"]) == ("OPEN", "ST-03", 1)
    confirmed = call(client, "POST", "/api/v1/reservations", session=session, key=KEY_A1, body=body_of(d))
    assert error(confirmed) == (409, "STATION_NOT_ELIGIBLE", ["OUT_OF_STOCK"])


def test_nearest_moves_on_to_the_next_eligible_station(client, url):
    sql(url, "UPDATE station_battery_stock SET available_batteries = 0"
             " WHERE station_id = 'ST-03' AND family_code = 'FAM_A'")
    response = call(client, "POST", "/api/v1/reservation-drafts", session=login(url),
                    body={"family_code": "FAM_A", "quantity": 1, "nearest": NEAR_ST03})
    d = response.json()["draft"]
    assert response.status_code == 201
    assert d["station"]["station_id"] == "ST-01"
    assert d["station"]["distance_km"] == pytest.approx(1.312927744364184, abs=1e-12)
    assert (d["status"], d["available_batteries"]) == ("OPEN", 6)


# --- review fixes: undeclared query parameters, no-store on errors -------------------------------

@pytest.mark.parametrize("param", ["owner", "user_id", "demo_user"])
def test_identity_query_parameter_is_rejected_before_any_write(client, url, svc, param):
    session = login(url)
    d = draft(svc)
    before = (totals(url), scalar(url, "SELECT count(*) FROM reservation_draft"))
    created = call(client, "POST", f"/api/v1/reservation-drafts?{param}=USER-B", session=session,
                   body={"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"})
    confirmed = call(client, "POST", f"/api/v1/reservations?{param}=USER-B", session=session, key=KEY_A1,
                     body=body_of(d))
    read = call(client, "GET", f"/api/v1/reservation-drafts/{d['draft_id']}?{param}=USER-B", session=session)
    for response in (created, confirmed, read):
        assert error(response) == (400, "INVALID_INPUT", ["UNKNOWN_PARAM"])
        assert response.json()["error"]["details"][0]["field"] == param
    assert (totals(url), scalar(url, "SELECT count(*) FROM reservation_draft")) == before
    # Nothing was recorded for the rejected confirmation, so the same key still makes the order.
    retry = call(client, "POST", "/api/v1/reservations", session=session, key=KEY_A1, body=body_of(d))
    assert retry.status_code == 201


def test_query_parameter_check_keeps_the_middleware_order(client, url):
    """Unknown query parameters are validation (§1.3 step 6): session and CSRF still answer first."""
    path = "/api/v1/reservation-drafts?owner=USER-B"
    body = {"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"}
    assert error(call(client, "POST", path, body=body))[:2] == (401, "SESSION_REQUIRED")
    assert error(call(client, "POST", path, session=login(url), csrf=False, body=body))[:2] == (403, "CSRF_INVALID")


def test_unknown_params_come_after_body_errors(client, url):
    response = call(client, "POST", "/api/v1/reservation-drafts?b=1&a=2&b=3", session=login(url),
                    body={"family_code": "FAM_A", "quantity": 2, "station_id": "ST-01", "x": 1})
    fields = [(d["field"], d["reason"]) for d in response.json()["error"]["details"]]
    assert fields == [("quantity", "MUST_BE_ONE"), ("x", "UNKNOWN_FIELD"),
                      ("b", "UNKNOWN_PARAM"), ("a", "UNKNOWN_PARAM")]


def test_every_reservation_response_is_no_store(client, url, svc):
    """§6: no-store on success AND on errors, since every answer depends on the session."""
    a, b = login(url, "USER-A"), login(url, "USER-B")
    d = draft(svc)
    path = f"/api/v1/reservation-drafts/{d['draft_id']}"
    responses = {
        "other owner 404": call(client, "GET", path, session=b),
        "no session 401": call(client, "GET", path),
        "bad id 400": call(client, "GET", "/api/v1/reservation-drafts/not-a-uuid", session=a),
        "csrf 403": call(client, "POST", "/api/v1/reservations", session=a, csrf=False, key=KEY_A1,
                         body=body_of(d)),
        "media 415": call(client, "POST", "/api/v1/reservation-drafts", session=a, body="x",
                          content_type="text/plain"),
        "ineligible 409": call(client, "POST", "/api/v1/reservation-drafts", session=a,
                               body={"family_code": "FAM_A", "quantity": 1, "station_id": "ST-02"}),
        "owner read 200": call(client, "GET", path, session=a),
        "created 201": call(client, "POST", "/api/v1/reservations", session=a, key=KEY_A1, body=body_of(d)),
        "replay 200": call(client, "POST", "/api/v1/reservations", session=a, key=KEY_A1, body=body_of(d)),
    }
    assert error(responses["other owner 404"])[:2] == (404, "DRAFT_NOT_FOUND")
    assert [r.status_code for r in responses.values()] == [404, 401, 400, 403, 415, 409, 200, 201, 200]
    for label, response in responses.items():
        assert response.headers.get("cache-control") == "no-store", label


def test_unexpected_failure_is_a_no_store_500(client, url, svc, monkeypatch):
    session = login(url)
    d = draft(svc)

    def boom(*_args):
        raise RuntimeError("simulated database outage")

    monkeypatch.setattr(svc, "get_draft", boom)
    response = TestClient(app, raise_server_exceptions=False).get(
        f"/api/v1/reservation-drafts/{d['draft_id']}",
        headers={"Cookie": f"{demo_session.SESSION_COOKIE}={session[0]}"})
    assert error(response)[:2] == (500, "INTERNAL_ERROR")
    assert response.headers.get("cache-control") == "no-store"
    assert "simulated" not in response.text


# --- review 29/11 (1): a draft's 5 minutes start after its waits ---------------------------------

def test_draft_time_is_read_after_waiting_for_the_station_row(svc, url, clock):
    """Arrive 08:00:00, wait on a station row lock until 08:05:01: the draft starts at 08:05:01,
    is OPEN until 08:10:01, and reads back OPEN straight away."""
    result = {}
    with psycopg.connect(url, autocommit=True) as holder, holder.transaction():
        holder.execute("SELECT 1 FROM station WHERE station_id = 'ST-01' FOR UPDATE").fetchall()
        clock.now = T0
        worker = threading.Thread(target=lambda: result.setdefault("d", draft(svc)))
        worker.start()
        wait_until_blocked(url)
        clock.now = T0 + 5 * MIN + timedelta(seconds=1)
    worker.join(timeout=30)
    d = result["d"]
    assert (d["status"], d["created_at"], d["expires_at"]) == ("OPEN", "2026-11-25T08:05:01Z", "2026-11-25T08:10:01Z")
    assert svc.get_draft("USER-A", d["draft_id"])["status"] == "OPEN"
    assert scalar(url, "SELECT created_at FROM reservation_draft") == T0 + 5 * MIN + timedelta(seconds=1)


def test_station_changed_while_draft_waited_is_rechecked(svc, url, clock):
    """The station is closed by the transaction we waited for: the draft retries on a fresh
    snapshot and refuses, instead of drafting from the pre-wait data."""
    result = {}
    with psycopg.connect(url, autocommit=True) as holder, holder.transaction():
        holder.execute("SELECT 1 FROM station WHERE station_id = 'ST-01' FOR UPDATE").fetchall()
        holder.execute("UPDATE station SET opening_status = 'CLOSED' WHERE station_id = 'ST-01'")
        worker = threading.Thread(target=lambda: result.setdefault("r", outcome(
            lambda: (201, {"reservation_id": draft(svc)["draft_id"]}))))
        worker.start()
        wait_until_blocked(url)
    worker.join(timeout=30)
    assert result["r"] == ("STATION_NOT_ELIGIBLE", "STATION_CLOSED")
    assert scalar(url, "SELECT count(*) FROM reservation_draft") == 0


# --- review 29/11 (2): GET draft reads status, order and stock from one snapshot ------------------

def test_get_draft_during_its_own_confirmation_is_consistent(svc, url, monkeypatch):
    """The draft is confirmed between GET's two queries. The answer is either the old state
    (OPEN, no order, 1 left) or the new one (USED, order, 0), never OPEN with 0 left."""
    sql(url, "UPDATE station_battery_stock SET available_batteries = 1 WHERE station_id = 'ST-01' AND family_code = 'FAM_A'")
    d = draft(svc)
    original = store.find_draft
    made = {}

    def find_then_confirm(conn, user_id, draft_id):
        row = original(conn, user_id, draft_id)
        if not made:
            made["r"] = svc.confirm("USER-A", confirm_req(d, KEY_A1))[1]["reservation_id"]
        return row

    monkeypatch.setattr(store, "find_draft", find_then_confirm)
    during = svc.get_draft("USER-A", d["draft_id"])
    monkeypatch.setattr(store, "find_draft", original)
    after = svc.get_draft("USER-A", d["draft_id"])
    assert (during["status"], during["reservation_id"], during["available_batteries"]) == ("OPEN", None, 1)
    assert (after["status"], after["reservation_id"], after["available_batteries"]) == ("USED", made["r"], 0)


# --- review 29/11 (3): replay and cancel take locks in the same order -----------------------------

def test_replay_and_cancel_of_one_order_do_not_deadlock(svc, url, clock):
    """A cancel per Reservation_Design §6.4 (order, then stock) runs while a replay of the same
    order arrives. Before the fix the replay held the stock row and waited for the order, the
    cancel held the order and waited for the stock row, and PostgreSQL aborted one of them."""
    d = draft(svc)
    status, reservation = svc.confirm("USER-A", confirm_req(d, KEY_A1))
    rid = reservation["reservation_id"]
    assert (status, stock(url)) == (201, 5)
    cancel_now = clock.now = T0 + 2 * MIN
    result = {}
    with psycopg.connect(url, autocommit=True) as canceller, canceller.transaction():
        canceller.execute(
            "SELECT r.status FROM reservation r JOIN reservation_draft d ON d.draft_id = r.draft_id"
            " WHERE r.reservation_id = %s AND d.user_id = 'USER-A' FOR UPDATE OF r", (rid,)).fetchall()
        worker = threading.Thread(target=lambda: result.setdefault(
            "r", outcome(svc.confirm, "USER-A", confirm_req(d, KEY_A1))))
        worker.start()
        wait_until_blocked(url)  # the replay now waits for the order row
        canceller.execute("UPDATE reservation SET status = 'CANCELLED', cancelled_at = %s"
                          " WHERE reservation_id = %s AND status = 'ACTIVE' AND %s < expires_at",
                          (cancel_now, rid, cancel_now))
        canceller.execute("UPDATE station_battery_stock SET available_batteries = available_batteries + 1"
                          " WHERE station_id = 'ST-01' AND family_code = 'FAM_A'")
    worker.join(timeout=30)
    assert result["r"] == (200, rid)
    assert svc.confirm("USER-A", confirm_req(d, KEY_A1))[1]["status"] == "CANCELLED"
    assert stock(url) == 6  # released exactly once


# --- review 29/11 (4): path id with a trailing newline over HTTP -----------------------------------

@pytest.mark.parametrize("suffix", ["%0A", "%0D%0A"], ids=["lf", "crlf"])
def test_path_draft_id_with_newline_is_400(client, url, svc, suffix):
    d = draft(svc)
    response = call(client, "GET", f"/api/v1/reservation-drafts/{d['draft_id']}{suffix}", session=login(url))
    assert error(response) == (400, "INVALID_INPUT", ["INVALID_FORMAT"])


def test_lifecycle_cancel_and_replay_release_once(svc, url, clock):
    d = svc.create_draft('USER-A', DraftRequest('FAM_A', station_id='ST-01'))
    _, reservation = svc.confirm('USER-A', confirm_req(d, KEY_A1))
    rid = reservation['reservation_id']
    assert stock(url) == 5
    assert svc.cancel('USER-A', rid)['status'] == 'CANCELLED'
    assert svc.cancel('USER-A', rid)['status'] == 'CANCELLED'
    assert svc.confirm('USER-A', confirm_req(d, KEY_A1))[1]['status'] == 'CANCELLED'
    assert stock(url) == 6


def test_lifecycle_expiry_on_read_and_sweep(svc, url, clock):
    d = svc.create_draft('USER-A', DraftRequest('FAM_A', station_id='ST-01'))
    _, reservation = svc.confirm('USER-A', confirm_req(d, KEY_A1))
    clock.now = T0 + 15 * MIN
    assert svc.get_reservation('USER-A', reservation['reservation_id'])['status'] == 'EXPIRED'
    assert svc.expire_due() == 0
    assert stock(url) == 6


def test_concurrent_cancellations_restore_once(svc, url):
    d = draft(svc)
    _, reservation = svc.confirm('USER-A', confirm_req(d, KEY_A1))
    rid = reservation['reservation_id']
    barrier = threading.Barrier(2)
    results = []
    failures = []
    def cancel():
        try:
            barrier.wait(timeout=5)
            results.append(svc.cancel('USER-A', rid)['status'])
        except Exception as exc:
            failures.append(exc)
    threads = [threading.Thread(target=cancel) for _ in range(2)]
    for thread in threads: thread.start()
    for thread in threads: thread.join(timeout=10)
    assert not any(thread.is_alive() for thread in threads)
    assert not failures
    assert results == ['CANCELLED', 'CANCELLED']
    assert stock(url) == 6


def test_non_owner_cannot_cancel_or_expire(svc, url, clock):
    d = draft(svc)
    _, reservation = svc.confirm('USER-A', confirm_req(d, KEY_A1))
    clock.now = T0 + 15 * MIN
    with pytest.raises(ApiError) as exc:
        svc.cancel('USER-B', reservation['reservation_id'])
    assert exc.value.code == 'RESERVATION_NOT_FOUND'
    assert stock(url) == 5
    assert scalar(url, 'SELECT status FROM reservation WHERE reservation_id = %s', (reservation['reservation_id'],)) == 'ACTIVE'


def test_cancel_waiting_past_expiry_expires(svc, url, clock):
    d = draft(svc)
    _, reservation = svc.confirm('USER-A', confirm_req(d, KEY_A1))
    result = []
    with psycopg.connect(url, autocommit=True) as holder, holder.transaction():
        holder.execute("SELECT 1 FROM station_battery_stock WHERE station_id = 'ST-01' FOR UPDATE").fetchall()
        clock.now = T0 + 15 * MIN - timedelta(seconds=1)
        thread = threading.Thread(target=lambda: result.append(svc.cancel('USER-A', reservation['reservation_id'])))
        thread.start()
        wait_until_blocked(url)
        clock.now = T0 + 15 * MIN
    thread.join(timeout=10)
    assert not thread.is_alive()
    assert result[0]['status'] == 'EXPIRED'
    assert stock(url) == 6


def test_release_transaction_rolls_back_on_failure(svc, url, clock):
    d = draft(svc)
    _, reservation = svc.confirm('USER-A', confirm_req(d, KEY_A1))
    rid = reservation['reservation_id']
    with pytest.raises(RuntimeError):
        with psycopg.connect(url, autocommit=True) as conn, conn.transaction():
            ids = store.lock_lifecycle_rows(conn, [rid], user_id='USER-A')
            assert store.transition_and_release(conn, ids, clock(), cancel=True) == 1
            raise RuntimeError('simulate failure before commit')
    assert stock(url) == 5
    assert scalar(url, 'SELECT status FROM reservation WHERE reservation_id = %s', (rid,)) == 'ACTIVE'
    assert svc.cancel('USER-A', rid)['status'] == 'CANCELLED'
    assert stock(url) == 6


def test_sweep_lock_timeout_rolls_back_and_recovers(url, clock):
    from dataclasses import replace
    service = ReservationService(url, replace(ReservationSettings(), expiry_lock_timeout_ms=100), SECRET, clock)
    d = draft(service)
    _, reservation = service.confirm('USER-A', confirm_req(d, KEY_A1))
    clock.now = T0 + 15 * MIN
    with psycopg.connect(url, autocommit=True) as holder, holder.transaction():
        holder.execute("SELECT 1 FROM station_battery_stock WHERE station_id='ST-01' AND family_code='FAM_A' FOR UPDATE")
        with pytest.raises(psycopg.errors.LockNotAvailable):
            service.expire_due()
    assert stock(url) == 5
    assert scalar(url, 'SELECT status FROM reservation WHERE reservation_id = %s', (reservation['reservation_id'],)) == 'ACTIVE'
    assert service.expire_due() == 1
    assert stock(url) == 6


def test_cancel_and_expiry_race_releases_once(svc, url, clock):
    d = draft(svc)
    _, reservation = svc.confirm('USER-A', confirm_req(d, KEY_A1))
    rid = reservation['reservation_id']
    clock.now = T0 + 15 * MIN
    barrier = threading.Barrier(2)
    errors = []
    def run(fn):
        try:
            barrier.wait(timeout=5)
            fn()
        except Exception as exc:
            errors.append(exc)
    threads = [threading.Thread(target=run, args=(lambda: svc.cancel('USER-A', rid),)),
               threading.Thread(target=run, args=(svc.expire_due,))]
    for t in threads: t.start()
    for t in threads: t.join(timeout=10)
    assert not any(t.is_alive() for t in threads)
    assert not errors
    assert svc.get_reservation('USER-A', rid)['status'] == 'EXPIRED'
    assert stock(url) == 6
    assert svc.expire_due() == 0
    assert stock(url) == 6


def test_list_does_not_return_orders_created_after_its_selection(svc, url, clock, monkeypatch):
    first_draft = draft(svc)
    svc.confirm('USER-A', confirm_req(first_draft, KEY_A1))
    second_draft = draft(svc)
    selected = threading.Event()
    resume = threading.Event()
    original = store.lock_lifecycle_rows
    def paused_lock(conn, ids, **kwargs):
        if kwargs.get('user_id') == 'USER-A' and len(ids) == 1:
            selected.set()
            assert resume.wait(10)
        return original(conn, ids, **kwargs)
    monkeypatch.setattr(store, 'lock_lifecycle_rows', paused_lock)
    results = []
    thread = threading.Thread(target=lambda: results.append(svc.list_reservations('USER-A')))
    thread.start()
    assert selected.wait(10)
    _, second = svc.confirm('USER-A', confirm_req(second_draft, KEY_A2))
    clock.now = T0 + 15 * MIN
    resume.set()
    thread.join(timeout=10)
    assert not thread.is_alive()
    assert results[0]['total'] == 1
    assert results[0]['reservations'][0]['status'] == 'EXPIRED'
    assert second['reservation_id'] not in [r['reservation_id'] for r in results[0]['reservations']]


def test_cancel_http_session_csrf_and_ownership(client, svc, url):
    d = draft(svc)
    _, reservation = svc.confirm('USER-A', confirm_req(d, KEY_A1))
    path = '/api/v1/reservations/' + reservation['reservation_id'] + '/cancel'
    a, b = login(url, 'USER-A'), login(url, 'USER-B')
    assert call(client, 'POST', path).status_code == 401
    assert call(client, 'POST', path, session=a, csrf=False).status_code == 403
    assert call(client, 'POST', path, session=b).status_code == 404
    assert stock(url) == 5
    first = call(client, 'POST', path, session=a)
    assert first.status_code == 200
    assert first.json()['reservation']['status'] == 'CANCELLED'
    assert call(client, 'POST', path, session=a).json()['reservation']['status'] == 'CANCELLED'
    assert stock(url) == 6


def test_sweep_groups_multiple_reservations_and_families(svc, url, clock):
    requests = [('USER-A', 'ST-01', 'FAM_A'), ('USER-B', 'ST-01', 'FAM_A'),
                ('USER-A', 'ST-01', 'FAM_B'), ('USER-B', 'ST-03', 'FAM_A')]
    for idx, (user, station, family) in enumerate(requests):
        d = draft(svc, user, station, family)
        svc.confirm(user, confirm_req(d, f'grouped-key-{idx:020d}'))
    assert (stock(url, 'ST-01', 'FAM_A'), stock(url, 'ST-01', 'FAM_B'), stock(url, 'ST-03', 'FAM_A')) == (4, 3, 7)
    clock.now = T0 + 15 * MIN
    assert svc.expire_due() == 4
    assert svc.expire_due() == 0
    assert (stock(url, 'ST-01', 'FAM_A'), stock(url, 'ST-01', 'FAM_B'), stock(url, 'ST-03', 'FAM_A')) == (6, 4, 8)


def test_cancel_and_confirmation_replay_race(svc, url):
    d = draft(svc)
    request = confirm_req(d, KEY_A1)
    _, reservation = svc.confirm('USER-A', request)
    rid = reservation['reservation_id']
    barrier = threading.Barrier(2)
    errors = []
    def run(fn):
        try:
            barrier.wait(timeout=5)
            fn()
        except Exception as exc:
            errors.append(exc)
    threads = [threading.Thread(target=run, args=(lambda: svc.cancel('USER-A', rid),)),
               threading.Thread(target=run, args=(lambda: svc.confirm('USER-A', request),))]
    for t in threads: t.start()
    for t in threads: t.join(timeout=10)
    assert not any(t.is_alive() for t in threads)
    assert not errors
    assert svc.confirm('USER-A', request)[1]['status'] == 'CANCELLED'
    assert stock(url) == 6
    assert scalar(url, 'SELECT count(*) FROM reservation') == 1


def test_read_endpoints_http_auth_ownership_filter_order_and_no_store(client, svc, url, clock):
    d1 = draft(svc, 'USER-A', 'ST-01', 'FAM_A')
    _, r1 = svc.confirm('USER-A', confirm_req(d1, KEY_A1))
    clock.now = T0 + 1 * MIN
    d2 = draft(svc, 'USER-A', 'ST-03', 'FAM_A')
    _, r2 = svc.confirm('USER-A', confirm_req(d2, KEY_A2))
    db = draft(svc, 'USER-B', 'ST-01', 'FAM_B')
    _, rb = svc.confirm('USER-B', confirm_req(db, KEY_B1))
    svc.cancel('USER-A', r1['reservation_id'])

    a, b = login(url, 'USER-A'), login(url, 'USER-B')
    assert call(client, 'GET', '/api/v1/reservations').status_code == 401
    assert call(client, 'GET', '/api/v1/reservations/' + r1['reservation_id']).status_code == 401
    assert call(client, 'GET', '/api/v1/reservations/' + rb['reservation_id'], session=a).status_code == 404

    listed = call(client, 'GET', '/api/v1/reservations', session=a)
    assert listed.status_code == 200
    assert listed.headers['cache-control'] == 'no-store'
    assert [r['reservation_id'] for r in listed.json()['reservations']] == [r2['reservation_id'], r1['reservation_id']]

    active_only = call(client, 'GET', '/api/v1/reservations?status=ACTIVE', session=a)
    assert active_only.status_code == 200
    assert [r['reservation_id'] for r in active_only.json()['reservations']] == [r2['reservation_id']]

    detail = call(client, 'GET', '/api/v1/reservations/' + r2['reservation_id'], session=a)
    assert detail.status_code == 200
    assert detail.headers['cache-control'] == 'no-store'
    assert detail.json()['reservation']['status'] == 'ACTIVE'

    b_listed = call(client, 'GET', '/api/v1/reservations', session=b)
    assert [r['reservation_id'] for r in b_listed.json()['reservations']] == [rb['reservation_id']]


def test_sweep_skips_when_advisory_lock_held(svc, url, clock):
    d = draft(svc)
    _, reservation = svc.confirm('USER-A', confirm_req(d, KEY_A1))
    clock.now = T0 + 15 * MIN
    with psycopg.connect(url, autocommit=True) as holder, holder.transaction():
        assert holder.execute("SELECT pg_try_advisory_xact_lock(hashtextextended('EXPIRY_WORKER', 0))").fetchone()[0] is True
        assert svc.expire_due() is None
    assert stock(url) == 5
    assert scalar(url, 'SELECT status FROM reservation WHERE reservation_id = %s', (reservation['reservation_id'],)) == 'ACTIVE'
    assert svc.expire_due() == 1
    assert stock(url) == 6


def test_sweep_isolates_locked_station_with_savepoint(url, clock):
    from dataclasses import replace
    service = ReservationService(url, replace(ReservationSettings(), expiry_lock_timeout_ms=100), SECRET, clock)
    d1 = draft(service, 'USER-A', 'ST-01', 'FAM_A')
    _, r1 = service.confirm('USER-A', confirm_req(d1, KEY_A1))
    d2 = draft(service, 'USER-B', 'ST-03', 'FAM_A')
    _, r2 = service.confirm('USER-B', confirm_req(d2, KEY_B1))
    clock.now = T0 + 15 * MIN
    with psycopg.connect(url, autocommit=True) as holder, holder.transaction():
        holder.execute("SELECT 1 FROM station_battery_stock WHERE station_id='ST-01' AND family_code='FAM_A' FOR UPDATE")
        assert service.expire_due() == 1
    assert scalar(url, 'SELECT status FROM reservation WHERE reservation_id = %s', (r1['reservation_id'],)) == 'ACTIVE'
    assert scalar(url, 'SELECT status FROM reservation WHERE reservation_id = %s', (r2['reservation_id'],)) == 'EXPIRED'
    assert stock(url, 'ST-01', 'FAM_A') == 5
    assert stock(url, 'ST-03', 'FAM_A') == 8
    assert service.expire_due() == 1
    assert stock(url, 'ST-01', 'FAM_A') == 6


def test_chat_uses_shared_inventory_and_prepares_user_bound_draft(client, svc, url, monkeypatch):
    from unittest.mock import Mock
    from app.llm.providers.base import LLMResponse, ToolCall
    from app.llm import chat_router
    from app.stations.service import StationService
    from app.stations.repository import postgres_repository
    monkeypatch.setattr(app.state, 'station_service', StationService(postgres_repository(url)))
    a = login(url, 'USER-A')
    b = login(url, 'USER-B')
    provider = Mock()
    provider.send_message.side_effect = [
        LLMResponse(tool_calls=[ToolCall('search_stations', {'service_type': 'SWAPPING'})]),
        LLMResponse(text='Model summary'),
        LLMResponse(tool_calls=[ToolCall('prepare_reservation_draft', {'quantity': 1, 'station_id': 'ST-01'})]),
    ]
    monkeypatch.setattr(chat_router, '_create_provider', lambda: provider)
    chat_router.rate_limiter.reset()
    sql(url, "UPDATE station_battery_stock SET available_batteries = 2 WHERE station_id = 'ST-01' AND family_code = 'FAM_A'")
    context = {'location': {'lat': 21.005, 'lng': 105.8435}, 'family_code': 'FAM_A'}
    search = call(client, 'POST', '/api/v1/chat', session=a, body={'message': 'tìm trạm đổi pin', 'context': context})
    assert search.status_code == 200, search.text
    stations = search.json()['tool_results'][0]['data']['stations']
    assert next(s for s in stations if s['station_id'] == 'ST-01')['available_batteries_by_family']['FAM_A'] == 2
    draft_response = call(client, 'POST', '/api/v1/chat', session=a, body={'message': 'đặt 1 pin ST-01', 'context': context})
    assert draft_response.status_code == 200, draft_response.text
    prepared = draft_response.json()['tool_results'][0]['data']['draft']
    assert prepared['station']['station_id'] == 'ST-01'
    assert stock(url) == 2
    assert call(client, 'GET', '/api/v1/reservation-drafts/' + prepared['draft_id'], session=b).status_code == 404
    confirm = call(client, 'POST', '/api/v1/reservations', session=a, key=KEY_A1, body=body_of(prepared))
    assert confirm.status_code == 201
    assert confirm.json()['reservation']['reservation_id']
    assert stock(url) == 1
    assert all(spec['name'] != 'confirm_reservation' for call_args in provider.send_message.call_args_list for spec in call_args.kwargs['tools'])


def test_chat_rejects_unauthenticated_and_invalid_csrf(client, url):
    a = login(url, 'USER-A')
    payload = {'message': 'tìm trạm', 'context': {'location': None, 'family_code': None}}
    assert call(client, 'POST', '/api/v1/chat', body=payload).status_code == 401
    assert call(client, 'POST', '/api/v1/chat', session=a, csrf=False, body=payload).status_code == 403


def test_chat_mock_two_intents_and_radius_respects_current_stock(client, svc, url, monkeypatch):
    from app.llm import chat_router
    from app.llm.providers.mock_provider import MockLLMProvider
    from app.stations.service import StationService
    from app.stations.repository import postgres_repository
    monkeypatch.setattr(app.state, 'station_service', StationService(postgres_repository(url)))
    monkeypatch.setattr(chat_router, '_create_provider', MockLLMProvider)
    chat_router.rate_limiter.reset()
    a = login(url, 'USER-A')
    context = {'location': {'lat': 21.0032, 'lng': 105.856}, 'family_code': 'FAM_A'}
    search = call(client, 'POST', '/api/v1/chat', session=a, body={'message': 'Tìm trạm đổi pin gần nhất', 'context': context})
    assert search.status_code == 200
    results = search.json()['tool_results'][0]['data']['stations']
    assert results[0]['station_id'] == 'ST-05' and not results[0]['booking_eligible']
    booking = call(client, 'POST', '/api/v1/chat', session=a, body={'message': 'Đặt 1 pin ở trạm gần nhất trong 0.5 km', 'context': context})
    assert booking.status_code == 200
    assert booking.json()['tool_results'][0]['error']['code'] == 'NO_ELIGIBLE_STATION'
    assert scalar(url, 'SELECT count(*) FROM reservation_draft') == 0
    assert scalar(url, 'SELECT count(*) FROM reservation') == 0


def test_chat_active_draft_is_owner_checked_before_provider(client, svc, url, monkeypatch):
    from unittest.mock import Mock
    from app.llm import chat_router
    d = draft(svc, 'USER-A')
    b = login(url, 'USER-B')
    provider_factory = Mock()
    monkeypatch.setattr(chat_router, '_create_provider', provider_factory)
    body = {'message': 'Xem bản nháp của tôi', 'context': {'location': None, 'family_code': 'FAM_A', 'active_draft_id': d['draft_id']}}
    response = call(client, 'POST', '/api/v1/chat', session=b, body=body)
    assert response.status_code == 404
    provider_factory.assert_not_called()
