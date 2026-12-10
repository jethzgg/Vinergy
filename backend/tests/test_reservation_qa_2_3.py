"""QA test suite for WBS 2.3.1 (fixtures & failure cases) and 2.3.2 (concurrency, retries, journeys).

Runs unit checks directly from data/reservation_test_fixtures.json and executes PostgreSQL
integration, concurrency, and HTTP journey tests against an isolated *_test database when
TEST_DATABASE_URL is set.
"""

from __future__ import annotations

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
from app.reservations.validation import (
    ConfirmRequest,
    DraftRequest,
    parse_confirm_request,
    parse_draft_request,
)
from app.stations.repository import MIGRATIONS_DIR, REPO_ROOT, SEED_SQL, postgres_repository
from app.stations.service import StationService

FIXTURES_PATH = REPO_ROOT / "data" / "reservation_test_fixtures.json"
SEED_JSON_PATH = REPO_ROOT / "data" / "seed_stations_v0.json"
RESET_SQL = REPO_ROOT / "db" / "reset.sql"

FIXTURES = json.loads(FIXTURES_PATH.read_text(encoding="utf-8"))
SEED_DATA = json.loads(SEED_JSON_PATH.read_text(encoding="utf-8"))

SECRET = "qa-232-test-session-secret-0123456789"
T0 = datetime(2026, 11, 25, 8, 0, tzinfo=timezone.utc)
MIN = timedelta(minutes=1)
SEC = timedelta(seconds=1)

DRAFT_UUID = "9a7e3c52-1f4b-4d8a-b6c2-0e5f7a9b1d34"
KEY_A1 = "qa-232-key-user-a-000001"
KEY_A2 = "qa-232-key-user-a-000002"
KEY_B1 = "qa-232-key-user-b-000001"


# --- Unit tests (no PostgreSQL required) -----------------------------------------------------

def test_fixture_file_matches_canonical_seed() -> None:
    """Verify data/reservation_test_fixtures.json stays consistent with data/seed_stations_v0.json."""
    stations_by_id = {s["station_id"]: s for s in SEED_DATA["stations"]}

    assert FIXTURES["base_seed"] == "data/seed_stations_v0.json"
    assert FIXTURES["default_settings"]["demo_users"] == SEED_DATA["demo_user_ids"]

    for item in FIXTURES["last_battery"]:
        st = stations_by_id[item["station_id"]]
        assert st["available_batteries_by_family"][item["family_code"]] == item["seed_stock"]

    for item in FIXTURES["charge_only_stations"]:
        if item.get("stage") == "CONFIRM_AFTER_STATION_MUTATION":
            assert item["station_id"] in stations_by_id
            continue
        st = stations_by_id[item["station_id"]]
        assert st["services"] == item["services"] == ["CHARGING"]
        assert st["supported_families"] == item["supported_families"]
        assert st["available_charging_ports_by_family"][item["family_code"]] == item["charging_ports_in_seed"]
        assert st["available_batteries_by_family"] == {}

    for item in FIXTURES["incompatible_families"]:
        if item.get("stage") == "CONFIRM_AFTER_STATION_MUTATION":
            assert item["station_id"] in stations_by_id
            continue
        st = stations_by_id[item["station_id"]]
        assert item["requested_family"] not in st["supported_families"]
        assert st["supported_families"] == item["supported_families"]
        assert st["available_batteries_by_family"] == item["other_family_stock_in_seed"]

    for item in FIXTURES["station_ineligibility_and_nearest"]:
        sid = item.get("station_id")
        if sid is None or sid == "ST-99":
            continue
        st = stations_by_id[sid]
        assert st["opening_status"] == item["opening_status"]
        assert st["available_batteries_by_family"][item["family_code"]] == item["stock_in_seed"]


@pytest.mark.parametrize("case", FIXTURES["invalid_quantities"], ids=lambda c: c["id"])
def test_fixture_invalid_quantities_rejected(case: dict) -> None:
    """AE-08: Every invalid quantity in 2.3.1 fixtures is rejected with 400 INVALID_INPUT."""
    draft_body = {"family_code": "FAM_A", "station_id": "ST-01"}
    confirm_body = {"draft_id": DRAFT_UUID, "station_id": "ST-01", "family_code": "FAM_A"}
    if case["present"]:
        draft_body["quantity"] = case["value"]
        confirm_body["quantity"] = case["value"]

    for fn, args in (
        (parse_draft_request, (draft_body,)),
        (parse_confirm_request, (KEY_A1, confirm_body)),
    ):
        with pytest.raises(ApiError) as exc_info:
            fn(*args)
        err = exc_info.value
        assert err.status == 400
        assert err.code == "INVALID_INPUT"
        assert any(d["field"] == "quantity" and d["reason"] == case["expected_reason"] for d in err.details)


def test_fixture_huge_integer_quantity_rejected() -> None:
    """BR-05 / AE-08: Unbounded Python integers must return 400 MUST_BE_ONE, not OverflowError."""
    body = {"family_code": "FAM_A", "station_id": "ST-01", "quantity": 10**400}
    with pytest.raises(ApiError) as exc_info:
        parse_draft_request(body)
    assert exc_info.value.status == 400
    assert [(d["field"], d["reason"]) for d in exc_info.value.details] == [("quantity", "MUST_BE_ONE")]


@pytest.mark.parametrize(
    "case",
    FIXTURES["invalid_users_and_sessions"]["invalid_demo_user_requests"],
    ids=lambda c: c["id"],
)
def test_fixture_invalid_demo_users_rejected(case: dict) -> None:
    """2.3.1: Invalid demo_user requests from fixture JSON fail validation cleanly."""
    with pytest.raises(ApiError) as exc_info:
        demo_session.parse_demo_session_request(case["body"], case["query"])
    err = exc_info.value
    assert err.status == 400
    assert err.code == "INVALID_INPUT"
    assert any(d["reason"] == case["expected_reason"] for d in err.details)


# --- PostgreSQL integration, concurrency, retry, and journey tests (WBS 2.3.2) ---------------

TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL", "").strip()


class _Clock:
    def __init__(self, now: datetime):
        self.now = now

    def __call__(self) -> datetime:
        return self.now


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


def _sql(url: str, statement: str, args=()):
    import psycopg

    with psycopg.connect(url, autocommit=True) as conn:
        cur = conn.execute(statement, args)
        return cur.fetchall() if cur.description else None


def _scalar(url: str, statement: str, args=()):
    return _sql(url, statement, args)[0][0]


def _stock(url: str, station: str = "ST-01", family: str = "FAM_A") -> int | None:
    rows = _sql(
        url,
        "SELECT available_batteries FROM station_battery_stock WHERE station_id = %s AND family_code = %s",
        (station, family),
    )
    return rows[0][0] if rows else None


def _totals(url: str) -> tuple[int, int, int, int]:
    return (
        _scalar(url, "SELECT coalesce(sum(available_batteries), 0) FROM station_battery_stock"),
        _scalar(url, "SELECT coalesce(sum(available_ports), 0) FROM station_charging_port"),
        _scalar(url, "SELECT count(*) FROM reservation_draft"),
        _scalar(url, "SELECT count(*) FROM reservation"),
    )


@pytest.fixture()
def pg_env(monkeypatch):
    if not TEST_DATABASE_URL:
        pytest.skip("TEST_DATABASE_URL not set")
    import psycopg

    dbname = psycopg.conninfo.conninfo_to_dict(TEST_DATABASE_URL).get("dbname", "")
    if not dbname.endswith("_test"):
        pytest.fail(f"Refusing destructive reset on database {dbname!r}: must end in '_test'.")
    _prepare_pg(TEST_DATABASE_URL)

    clock = _Clock(T0)
    res_svc = ReservationService(
        TEST_DATABASE_URL,
        ReservationSettings(expiry_worker_enabled=False),
        session_secret=SECRET,
        clock=clock,
    )
    sess_svc = demo_session.DemoSessionService(
        TEST_DATABASE_URL,
        session_secret=SECRET,
        ttl_minutes=480,
        cookie_secure=False,
        clock=clock,
    )
    st_svc = StationService(postgres_repository(TEST_DATABASE_URL))

    monkeypatch.setattr(app.state, "reservation_service", res_svc)
    monkeypatch.setattr(app.state, "demo_session_service", sess_svc)
    monkeypatch.setattr(app.state, "station_service", st_svc)

    with TestClient(app) as client_a, TestClient(app) as client_b:
        yield {
            "url": TEST_DATABASE_URL,
            "clock": clock,
            "svc": res_svc,
            "client_a": client_a,
            "client_b": client_b,
        }
    _prepare_pg(TEST_DATABASE_URL)


def _http_login(client: TestClient, demo_user: str = "USER-A") -> str:
    res = client.post("/api/v1/demo-session", json={"demo_user": demo_user})
    assert res.status_code == 201
    return res.json()["csrf_token"]


def _confirm_body(draft_obj: dict) -> dict:
    return {
        "draft_id": draft_obj["draft_id"],
        "station_id": draft_obj["station"]["station_id"],
        "family_code": draft_obj["family_code"],
        "quantity": 1,
    }


def _outcome(fn, *args):
    try:
        status, reservation = fn(*args)
        return status, reservation["reservation_id"]
    except ApiError as exc:
        return exc.code, exc.details[0]["reason"] if exc.details else None


def _run_parallel(*calls):
    barrier = threading.Barrier(len(calls))
    results = [None] * len(calls)

    def worker(idx: int, fn, args):
        barrier.wait(timeout=10)
        results[idx] = _outcome(fn, *args)

    threads = [threading.Thread(target=worker, args=(i, fn, args)) for i, (fn, args) in enumerate(calls)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=30)
    assert not any(t.is_alive() for t in threads)
    return results


def _slow_stock_take(monkeypatch, seconds: float = 0.25) -> None:
    original = store.take_one_battery

    def slow(conn, station_id, family_code):
        taken = original(conn, station_id, family_code)
        threading.Event().wait(seconds)
        return taken

    monkeypatch.setattr(store, "take_one_battery", slow)


def test_2_3_1_all_charge_only_stations_rejected_over_http(pg_env) -> None:
    """2.3.1 / AE-03 / AE-10a: Every charge-only station fixture is rejected without DB changes."""
    url = pg_env["url"]
    client = pg_env["client_a"]
    csrf = _http_login(client, "USER-A")
    before = _totals(url)

    for case in FIXTURES["charge_only_stations"]:
        if case.get("stage") == "CONFIRM_AFTER_STATION_MUTATION":
            continue
        res = client.post(
            "/api/v1/reservation-drafts",
            json={"family_code": case["family_code"], "quantity": 1, "station_id": case["station_id"]},
            headers={"X-CSRF-Token": csrf},
        )
        assert res.status_code == case["expected_http_status"], case["id"]
        err = res.json()["error"]
        assert err["code"] == case["expected_code"], case["id"]
        assert err["details"][0]["reason"] == case["expected_reason"], case["id"]

    assert _totals(url) == before


def test_2_3_1_all_incompatible_family_pairs_rejected_over_http(pg_env) -> None:
    """2.3.1 / AE-02 / AE-10a: Every incompatible family pair fixture is rejected as UNSUPPORTED_FAMILY."""
    url = pg_env["url"]
    client = pg_env["client_a"]
    csrf = _http_login(client, "USER-A")
    before = _totals(url)

    for case in FIXTURES["incompatible_families"]:
        if case.get("stage") == "CONFIRM_AFTER_STATION_MUTATION":
            continue
        res = client.post(
            "/api/v1/reservation-drafts",
            json={"family_code": case["requested_family"], "quantity": 1, "station_id": case["station_id"]},
            headers={"X-CSRF-Token": csrf},
        )
        assert res.status_code == case["expected_http_status"], case["id"]
        err = res.json()["error"]
        assert err["code"] == case["expected_code"], case["id"]
        assert err["details"][0]["reason"] == case["expected_reason"], case["id"]

    assert _totals(url) == before


def test_2_3_1_invalid_users_sessions_and_ownership_over_http(pg_env) -> None:
    """2.3.1 / AE-14 / AE-23f / NFR-03: Invalid user, expired/revoked session, CSRF, spoofing, ownership."""
    url = pg_env["url"]
    clock = pg_env["clock"]
    client_a, client_b = pg_env["client_a"], pg_env["client_b"]

    # Unauthenticated draft attempt -> 401 SESSION_REQUIRED
    unauth = client_a.post(
        "/api/v1/reservation-drafts",
        json={"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"},
    )
    assert (unauth.status_code, unauth.json()["error"]["code"]) == (401, "SESSION_REQUIRED")

    # Invalid demo_user over HTTP -> 400 INVALID_INPUT
    bad_user = client_a.post("/api/v1/demo-session", json={"demo_user": "USER-C"})
    assert (bad_user.status_code, bad_user.json()["error"]["code"]) == (400, "INVALID_INPUT")

    csrf_a = _http_login(client_a, "USER-A")
    csrf_b = _http_login(client_b, "USER-B")

    # Missing or wrong CSRF on state-changing routes -> 403 CSRF_INVALID
    no_csrf = client_a.post(
        "/api/v1/reservation-drafts",
        json={"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"},
    )
    assert (no_csrf.status_code, no_csrf.json()["error"]["code"]) == (403, "CSRF_INVALID")
    cross_csrf = client_a.post(
        "/api/v1/reservation-drafts",
        json={"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"},
        headers={"X-CSRF-Token": csrf_b},
    )
    assert (cross_csrf.status_code, cross_csrf.json()["error"]["code"]) == (403, "CSRF_INVALID")

    # Identity spoofing in body and query rejected as 400 UNKNOWN_FIELD / UNKNOWN_PARAM
    for field in ("user_id", "owner", "demo_user"):
        spoof_body = client_a.post(
            "/api/v1/reservation-drafts",
            json={"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01", field: "USER-B"},
            headers={"X-CSRF-Token": csrf_a},
        )
        assert spoof_body.status_code == 400
        assert spoof_body.json()["error"]["details"][0] == {
            "field": field,
            "reason": "UNKNOWN_FIELD",
            "message": f"Trường {field} không được hỗ trợ.",
        }
        spoof_query = client_a.post(
            f"/api/v1/reservation-drafts?{field}=USER-B",
            json={"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"},
            headers={"X-CSRF-Token": csrf_a},
        )
        assert spoof_query.status_code == 400
        assert spoof_query.json()["error"]["details"][0]["reason"] == "UNKNOWN_PARAM"

    # USER-A creates draft and confirms order
    draft_a = client_a.post(
        "/api/v1/reservation-drafts",
        json={"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"},
        headers={"X-CSRF-Token": csrf_a},
    ).json()["draft"]
    # USER-B cannot read or confirm USER-A's draft
    assert client_b.get(f"/api/v1/reservation-drafts/{draft_a['draft_id']}").status_code == 404
    b_confirm = client_b.post(
        "/api/v1/reservations",
        json=_confirm_body(draft_a),
        headers={"X-CSRF-Token": csrf_b, "Idempotency-Key": KEY_B1},
    )
    assert (b_confirm.status_code, b_confirm.json()["error"]["code"]) == (404, "DRAFT_NOT_FOUND")
    assert _stock(url) == 6

    created = client_a.post(
        "/api/v1/reservations",
        json=_confirm_body(draft_a),
        headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": KEY_A1},
    )
    assert created.status_code == 201
    rid = created.json()["reservation"]["reservation_id"]
    assert _stock(url) == 5

    # USER-B cannot read, list, or cancel USER-A's order (stock untouched)
    assert client_b.get(f"/api/v1/reservations/{rid}").status_code == 404
    assert client_b.get("/api/v1/reservations").json()["total"] == 0
    b_cancel = client_b.post(f"/api/v1/reservations/{rid}/cancel", headers={"X-CSRF-Token": csrf_b})
    assert (b_cancel.status_code, b_cancel.json()["error"]["code"]) == (404, "RESERVATION_NOT_FOUND")
    assert _stock(url) == 5

    # Revoked session cannot access orders
    old_cookie = client_a.cookies.get(demo_session.SESSION_COOKIE)
    assert client_a.delete("/api/v1/demo-session", headers={"X-CSRF-Token": csrf_a}).status_code == 204
    client_a.cookies.set(demo_session.SESSION_COOKIE, old_cookie)
    revoked_get = client_a.get(f"/api/v1/reservations/{rid}")
    assert (revoked_get.status_code, revoked_get.json()["error"]["code"]) == (401, "SESSION_REQUIRED")

    # Session expired at exact expires_at (480 min) returns 401 SESSION_EXPIRED
    client_a.cookies.clear()
    _http_login(client_a, "USER-A")
    clock.now = T0 + timedelta(minutes=480)
    expired_get = client_a.get(f"/api/v1/reservations/{rid}")
    assert (expired_get.status_code, expired_get.json()["error"]["code"]) == (401, "SESSION_EXPIRED")


def test_2_3_2_ae17_used_draft_rejected_after_cancel_and_after_expiry(pg_env) -> None:
    """AE-17: A used draft can never create another order even after CANCELLED or EXPIRED."""
    url, clock, svc = pg_env["url"], pg_env["clock"], pg_env["svc"]

    d1 = svc.create_draft("USER-A", DraftRequest("FAM_A", station_id="ST-01"))
    _, r1 = svc.confirm("USER-A", ConfirmRequest(KEY_A1, **_confirm_body(d1)))
    assert svc.cancel("USER-A", r1["reservation_id"])["status"] == "CANCELLED"
    assert _stock(url) == 6

    with pytest.raises(ApiError) as exc1:
        svc.confirm("USER-A", ConfirmRequest(KEY_A2, **_confirm_body(d1)))
    assert exc1.value.code == "DRAFT_ALREADY_USED"
    assert (_stock(url), _scalar(url, "SELECT count(*) FROM reservation")) == (6, 1)

    d2 = svc.create_draft("USER-A", DraftRequest("FAM_A", station_id="ST-01"))
    _, r2 = svc.confirm("USER-A", ConfirmRequest("qa-232-key-user-a-000003", **_confirm_body(d2)))
    clock.now = T0 + 15 * MIN
    assert svc.get_reservation("USER-A", r2["reservation_id"])["status"] == "EXPIRED"
    assert _stock(url) == 6

    with pytest.raises(ApiError) as exc2:
        svc.confirm("USER-A", ConfirmRequest("qa-232-key-user-a-000004", **_confirm_body(d2)))
    assert exc2.value.code == "DRAFT_ALREADY_USED"
    assert (_stock(url), _scalar(url, "SELECT count(*) FROM reservation")) == (6, 2)


def test_2_3_2_ae18_all_fam_a_zero_stock_nearest_unavailable_search_still_lists(pg_env) -> None:
    """AE-18: Zeroing all FAM_A swapping stock blocks nearest draft while search still lists stations."""
    url = pg_env["url"]
    client = pg_env["client_a"]
    csrf = _http_login(client, "USER-A")

    _sql(url, "UPDATE station_battery_stock SET available_batteries = 0 WHERE family_code = 'FAM_A'")

    draft_res = client.post(
        "/api/v1/reservation-drafts",
        json={"family_code": "FAM_A", "quantity": 1, "nearest": {"lat": 21.005, "lng": 105.8435}},
        headers={"X-CSRF-Token": csrf},
    )
    assert (draft_res.status_code, draft_res.json()["error"]["code"]) == (409, "NO_ELIGIBLE_STATION")
    assert _scalar(url, "SELECT count(*) FROM reservation_draft") == 0

    search_res = client.get("/api/v1/stations?lat=21.005&lng=105.8435&service_type=SWAPPING&family_code=FAM_A")
    assert search_res.status_code == 200
    stations = search_res.json()["stations"]
    assert len(stations) > 0
    assert stations[0]["station_id"] == "ST-01"
    assert stations[0]["available_batteries_by_family"]["FAM_A"] == 0
    assert all(s["booking_eligible"] is False and s["ineligibility_reason"] == "OUT_OF_STOCK" for s in stations)


def test_2_3_2_ae16a_cancel_before_deadline_unaffected_by_later_sweep(pg_env) -> None:
    """AE-16a: Cancel before E keeps CANCELLED and expired_at=None even after sweep runs past E."""
    url, clock, svc = pg_env["url"], pg_env["clock"], pg_env["svc"]
    d = svc.create_draft("USER-A", DraftRequest("FAM_A", station_id="ST-01"))
    _, r = svc.confirm("USER-A", ConfirmRequest(KEY_A1, **_confirm_body(d)))
    rid = r["reservation_id"]
    assert _stock(url) == 5

    clock.now = T0 + 15 * MIN - SEC
    cancelled = svc.cancel("USER-A", rid)
    assert cancelled["status"] == "CANCELLED"
    assert cancelled["cancelled_at"] == "2026-11-25T08:14:59Z"
    assert cancelled["expired_at"] is None
    assert _stock(url) == 6

    clock.now = T0 + 20 * MIN
    assert svc.expire_due() == 0
    after = svc.get_reservation("USER-A", rid)
    assert after["status"] == "CANCELLED"
    assert after["expired_at"] is None
    assert _stock(url) == 6


def test_2_3_2_ae16b_http_list_and_cancel_reconcile_at_exact_expiry(pg_env) -> None:
    """AE-16b: At exact E, cancel and list reconcile ACTIVE -> EXPIRED (never CANCELLED) and restore once."""
    url, clock = pg_env["url"], pg_env["clock"]
    client = pg_env["client_a"]
    csrf = _http_login(client, "USER-A")

    rids = []
    for idx, key in enumerate((KEY_A1, KEY_A2), start=1):
        d = client.post(
            "/api/v1/reservation-drafts",
            json={"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"},
            headers={"X-CSRF-Token": csrf},
        ).json()["draft"]
        res = client.post(
            "/api/v1/reservations",
            json=_confirm_body(d),
            headers={"X-CSRF-Token": csrf, "Idempotency-Key": key},
        )
        assert res.status_code == 201, idx
        rids.append(res.json()["reservation"]["reservation_id"])
    assert _stock(url) == 4

    clock.now = T0 + 15 * MIN  # exact E
    cancel_at_e = client.post(f"/api/v1/reservations/{rids[0]}/cancel", headers={"X-CSRF-Token": csrf})
    assert cancel_at_e.status_code == 200
    r0 = cancel_at_e.json()["reservation"]
    assert r0["status"] == "EXPIRED"
    assert r0["cancelled_at"] is None
    assert r0["expired_at"] == "2026-11-25T08:15:00Z"
    assert _stock(url) == 5

    listed = client.get("/api/v1/reservations")
    assert listed.status_code == 200
    items = listed.json()["reservations"]
    assert len(items) == 2
    assert all(item["status"] == "EXPIRED" and item["cancelled_at"] is None for item in items)
    assert _stock(url) == 6
    assert pg_env["svc"].expire_due() == 0
    assert _stock(url) == 6


def test_2_3_2_last_battery_contention_then_cancel_and_rebook(pg_env, monkeypatch) -> None:
    """FIX-LB-01 / FIX-LB-03: Two users race for last battery -> winner cancels -> loser rebooks."""
    url, svc = pg_env["url"], pg_env["svc"]
    _sql(url, "UPDATE station_battery_stock SET available_batteries = 1 WHERE station_id = 'ST-01' AND family_code = 'FAM_A'")

    da = svc.create_draft("USER-A", DraftRequest("FAM_A", station_id="ST-01"))
    db = svc.create_draft("USER-B", DraftRequest("FAM_A", station_id="ST-01"))
    with monkeypatch.context() as mp:
        _slow_stock_take(mp)
        results = _run_parallel(
            (svc.confirm, ("USER-A", ConfirmRequest(KEY_A1, **_confirm_body(da)))),
            (svc.confirm, ("USER-B", ConfirmRequest(KEY_B1, **_confirm_body(db)))),
        )
    winners = [(u, res[1]) for u, res in zip(("USER-A", "USER-B"), results) if res[0] == 201]
    losers = [u for u, res in zip(("USER-A", "USER-B"), results) if res == ("STATION_NOT_ELIGIBLE", "OUT_OF_STOCK")]
    assert len(winners) == 1 and len(losers) == 1
    assert _stock(url) == 0

    winner_user, winner_rid = winners[0]
    loser_user = losers[0]

    assert svc.cancel(winner_user, winner_rid)["status"] == "CANCELLED"
    assert _stock(url) == 1

    fresh = svc.create_draft(loser_user, DraftRequest("FAM_A", station_id="ST-01"))
    status, rebooked = svc.confirm(loser_user, ConfirmRequest("qa-232-rebook-key-0001", **_confirm_body(fresh)))
    assert status == 201 and rebooked["status"] == "ACTIVE"
    assert _stock(url) == 0
    assert _scalar(url, "SELECT count(*) FROM reservation") == 2


def test_2_3_2_four_way_concurrent_same_key_retry_storm(pg_env, monkeypatch) -> None:
    """FIX-IDEM-02 / AE-11: Four simultaneous retries with identical key create exactly 1 order."""
    url, svc = pg_env["url"], pg_env["svc"]
    d = svc.create_draft("USER-A", DraftRequest("FAM_A", station_id="ST-01"))
    req = ConfirmRequest(KEY_A1, **_confirm_body(d))
    _slow_stock_take(monkeypatch)

    results = _run_parallel(*[(svc.confirm, ("USER-A", req)) for _ in range(4)])
    assert sorted(r[0] for r in results) == [200, 200, 200, 201]
    assert len({r[1] for r in results}) == 1
    assert (_stock(url), _scalar(url, "SELECT count(*) FROM reservation")) == (5, 1)


def test_2_3_2_four_way_expiry_cancel_replay_read_race_releases_once(pg_env) -> None:
    """FIX-EXP-05 / AE-16d: Simultaneous cancel, worker sweep, replay, and read at E release stock once."""
    url, clock, svc = pg_env["url"], pg_env["clock"], pg_env["svc"]
    d = svc.create_draft("USER-A", DraftRequest("FAM_A", station_id="ST-01"))
    req = ConfirmRequest(KEY_A1, **_confirm_body(d))
    _, r = svc.confirm("USER-A", req)
    rid = r["reservation_id"]
    assert _stock(url) == 5

    clock.now = T0 + 15 * MIN
    barrier = threading.Barrier(4)
    outcomes: list[tuple[str, object]] = []
    errors: list[Exception] = []
    lock = threading.Lock()

    def run(label: str, fn):
        try:
            barrier.wait(timeout=10)
            val = fn()
            with lock:
                outcomes.append((label, val))
        except Exception as exc:  # pragma: no cover - any exception fails the test
            with lock:
                errors.append(exc)

    threads = [
        threading.Thread(target=run, args=("cancel", lambda: svc.cancel("USER-A", rid)["status"])),
        threading.Thread(target=run, args=("sweep", svc.expire_due)),
        threading.Thread(target=run, args=("replay", lambda: svc.confirm("USER-A", req)[1]["status"])),
        threading.Thread(target=run, args=("read", lambda: svc.get_reservation("USER-A", rid)["status"])),
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join(timeout=20)

    assert not any(t.is_alive() for t in threads)
    assert not errors
    assert len(outcomes) == 4
    for label, val in outcomes:
        if label != "sweep":
            assert val == "EXPIRED", (label, val)

    assert _stock(url) == 6
    assert svc.cancel("USER-A", rid)["status"] == "EXPIRED"
    assert svc.expire_due() == 0
    assert svc.confirm("USER-A", req)[1]["status"] == "EXPIRED"
    assert _stock(url) == 6


def test_2_3_2_full_api_reservation_journey(pg_env) -> None:
    """2.3.2: End-to-end HTTP journey across search, draft, confirm, replay, ownership, cancel, and logout."""
    url = pg_env["url"]
    client_a, client_b = pg_env["client_a"], pg_env["client_b"]

    csrf_a = _http_login(client_a, "USER-A")

    # 1. Search shows ST-01 with 6 FAM_A batteries
    s1 = client_a.get("/api/v1/stations?lat=21.005&lng=105.8435&service_type=SWAPPING&family_code=FAM_A&radius_km=2")
    assert s1.status_code == 200
    st01 = next(s for s in s1.json()["stations"] if s["station_id"] == "ST-01")
    assert st01["available_batteries_by_family"]["FAM_A"] == 6

    # 2. Draft does not decrement stock
    d_res = client_a.post(
        "/api/v1/reservation-drafts",
        json={"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"},
        headers={"X-CSRF-Token": csrf_a},
    )
    assert d_res.status_code == 201
    draft_obj = d_res.json()["draft"]
    assert _stock(url) == 6

    # 3. Confirm decrements stock 6 -> 5; replay returns 200 without taking another battery
    confirm_payload = _confirm_body(draft_obj)
    c_res = client_a.post(
        "/api/v1/reservations",
        json=confirm_payload,
        headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": KEY_A1},
    )
    assert c_res.status_code == 201
    order = c_res.json()["reservation"]
    rid = order["reservation_id"]
    assert c_res.headers["location"] == f"/api/v1/reservations/{rid}"
    assert _stock(url) == 5

    replay_res = client_a.post(
        "/api/v1/reservations",
        json=confirm_payload,
        headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": KEY_A1},
    )
    assert replay_res.status_code == 200
    assert replay_res.headers["idempotent-replayed"] == "true"
    assert replay_res.json()["reservation"]["reservation_id"] == rid
    assert _stock(url) == 5

    # 4. Station search now reflects 5 available FAM_A batteries
    s2 = client_a.get("/api/v1/stations/ST-01?family_code=FAM_A")
    assert s2.json()["station"]["available_batteries_by_family"]["FAM_A"] == 5

    # 5. Another user cannot view or cancel
    csrf_b = _http_login(client_b, "USER-B")
    assert client_b.get(f"/api/v1/reservations/{rid}").status_code == 404
    assert client_b.post(f"/api/v1/reservations/{rid}/cancel", headers={"X-CSRF-Token": csrf_b}).status_code == 404
    assert _stock(url) == 5

    # 6. Owner reads list & detail, cancels, repeats cancel, and replays confirm -> stock restored once to 6
    assert client_a.get("/api/v1/reservations").json()["total"] == 1
    assert client_a.get(f"/api/v1/reservations/{rid}").json()["reservation"]["status"] == "ACTIVE"

    cancel_1 = client_a.post(f"/api/v1/reservations/{rid}/cancel", headers={"X-CSRF-Token": csrf_a})
    assert (cancel_1.status_code, cancel_1.json()["reservation"]["status"]) == (200, "CANCELLED")
    assert _stock(url) == 6

    cancel_2 = client_a.post(f"/api/v1/reservations/{rid}/cancel", headers={"X-CSRF-Token": csrf_a})
    assert (cancel_2.status_code, cancel_2.json()["reservation"]["status"]) == (200, "CANCELLED")
    assert _stock(url) == 6

    replay_after_cancel = client_a.post(
        "/api/v1/reservations",
        json=confirm_payload,
        headers={"X-CSRF-Token": csrf_a, "Idempotency-Key": KEY_A1},
    )
    assert replay_after_cancel.status_code == 200
    assert replay_after_cancel.json()["reservation"]["status"] == "CANCELLED"
    assert _stock(url) == 6

    # 7. Logout revokes session
    assert client_a.delete("/api/v1/demo-session", headers={"X-CSRF-Token": csrf_a}).status_code == 204
    assert client_a.get(f"/api/v1/reservations/{rid}").status_code == 401
