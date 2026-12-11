"""WBS 3.3.2 — Regression and Internal UAT Verification Suite (M7 — Le Nguyen Truong Thanh).

Exercises Form + Chat integration, authorization/session/CSRF/CORS/privacy boundaries,
atomic inventory contention, and the WBS 3.3.1 Vietnamese dialogue regression set (DLG-01..DLG-30)
against real FastAPI + PostgreSQL 18.
"""

from __future__ import annotations

import json
import threading
from datetime import timedelta
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from app import demo_session
from app.llm import chat_router
from app.llm.providers.base import BaseLLMProvider, LLMResponse, ToolCall
from app.llm.providers.mock_provider import MockLLMProvider
from app.main import app
from app.stations.repository import REPO_ROOT, postgres_repository
from app.stations.service import StationService
from tests.test_reservations_postgres import (  # noqa: F401
    MIN,
    SECRET,
    T0,
    TEST_DATABASE_URL,
    body_of,
    call,
    client,
    clock,
    error,
    login,
    pg_url,
    scalar,
    sql,
    stock,
    svc,
    totals,
    url,
)

pytestmark = pytest.mark.skipif(not TEST_DATABASE_URL, reason="TEST_DATABASE_URL not set")

CASES_PATH = REPO_ROOT / "data" / "vietnamese_dialogue_regression_cases.json"
CASES = json.loads(CASES_PATH.read_text(encoding="utf-8"))
DIALOGUES = {c["id"]: c for c in CASES["dialogue_cases"]}

KEY_A1 = "uat-332-key-user-a-0001"
KEY_A2 = "uat-332-key-user-a-0002"
KEY_B1 = "uat-332-key-user-b-0001"


@pytest.fixture
def integrated_app(client, svc, url, clock, monkeypatch):
    """Wire StationService, ReservationService, DemoSessionService, and MockLLMProvider on PostgreSQL."""
    st_svc = StationService(postgres_repository(url))
    sess_svc = demo_session.DemoSessionService(
        url,
        session_secret=SECRET,
        ttl_minutes=480,
        cookie_secure=False,
        clock=clock,
    )
    monkeypatch.setattr(app.state, "station_service", st_svc)
    monkeypatch.setattr(app.state, "reservation_service", svc)
    monkeypatch.setattr(app.state, "demo_session_service", sess_svc)
    monkeypatch.setattr(chat_router, "_create_provider", MockLLMProvider)
    chat_router.rate_limiter.reset()
    return client


def _chat(client: TestClient, session, message: str, *, location=None, family_code=None, active_draft_id=None, csrf=True):
    context: dict = {"location": location, "family_code": family_code}
    if active_draft_id is not None:
        context["active_draft_id"] = active_draft_id
    return call(
        client,
        "POST",
        "/api/v1/chat",
        session=session,
        csrf=csrf,
        body={"message": message, "context": context},
    )


def _http_login(http_client: TestClient, demo_user: str) -> tuple[str, str]:
    res = http_client.post("/api/v1/demo-session", json={"demo_user": demo_user})
    assert res.status_code == 201, res.text
    sid = http_client.cookies.get(demo_session.SESSION_COOKIE)
    assert sid
    return sid, res.json()["csrf_token"]


# ---------------------------------------------------------------------------
# 1. Form + Chat combined inventory & concurrency boundaries (REG-03, REG-04, REG-07, REG-08)
# ---------------------------------------------------------------------------


def test_3_3_2_form_and_chat_concurrent_last_battery_contention(integrated_app, url):
    """REG-08 / DLG-22 / AE-13: Form and Chat race for the last battery at ST-01; at most one succeeds."""
    sql(
        url,
        "UPDATE station_battery_stock SET available_batteries = 1 "
        "WHERE station_id = 'ST-01' AND family_code = 'FAM_A'",
    )
    sess_a = login(url, "USER-A")
    sess_b = login(url, "USER-B")
    loc_01 = {"lat": 21.005, "lng": 105.8435}

    # USER-A prepares draft via Chat; USER-B prepares draft via Form REST API
    chat_res = _chat(
        integrated_app,
        sess_a,
        "Đặt giữ giúp tôi 1 pin FAM_A tại trạm ST-01.",
        location=loc_01,
        family_code="FAM_A",
    )
    assert chat_res.status_code == 200, chat_res.text
    chat_draft = chat_res.json()["tool_results"][0]["data"]["draft"]
    assert chat_draft["available_batteries"] == 1

    form_res = call(
        integrated_app,
        "POST",
        "/api/v1/reservation-drafts",
        session=sess_b,
        body={"station_id": "ST-01", "family_code": "FAM_A", "quantity": 1},
    )
    assert form_res.status_code == 201, form_res.text
    form_draft = form_res.json()["draft"]

    # Drafts hold no stock
    assert stock(url, "ST-01", "FAM_A") == 1
    assert scalar(url, "SELECT count(*) FROM reservation") == 0

    # Concurrent confirmation from two separate TestClient instances synchronized at a Barrier
    barrier = threading.Barrier(2)
    results: dict[str, tuple[int, dict]] = {}

    def worker(label: str, session, draft_obj: dict, key: str) -> None:
        with TestClient(app) as local_client:
            barrier.wait()
            resp = call(
                local_client,
                "POST",
                "/api/v1/reservations",
                session=session,
                key=key,
                body=body_of(draft_obj),
            )
            results[label] = (resp.status_code, resp.json())

    t_chat = threading.Thread(target=worker, args=("chat", sess_a, chat_draft, KEY_A1))
    t_form = threading.Thread(target=worker, args=("form", sess_b, form_draft, KEY_B1))
    t_chat.start()
    t_form.start()
    t_chat.join()
    t_form.join()

    statuses = sorted(r[0] for r in results.values())
    assert statuses == [201, 409], results
    loser = next(body for code, body in results.values() if code == 409)
    assert loser["error"]["code"] == "STATION_NOT_ELIGIBLE"
    assert loser["error"]["details"][0]["reason"] == "OUT_OF_STOCK"

    assert stock(url, "ST-01", "FAM_A") == 0
    assert scalar(url, "SELECT count(*) FROM reservation") == 1

    # Both Form station API and Chat search immediately reflect live stock = 0
    rest_detail = integrated_app.get("/api/v1/stations/ST-01", params={"family_code": "FAM_A"}).json()["station"]
    assert rest_detail["available_batteries_by_family"]["FAM_A"] == 0
    assert rest_detail["booking_eligible"] is False
    assert rest_detail["ineligibility_reason"] == "OUT_OF_STOCK"

    chat_search = _chat(
        integrated_app,
        sess_a,
        "Tìm trạm đổi pin trong 2 km",
        location=loc_01,
        family_code="FAM_A",
    ).json()
    st01_chat = next(s for s in chat_search["tool_results"][0]["data"]["stations"] if s["station_id"] == "ST-01")
    assert st01_chat["available_batteries_by_family"]["FAM_A"] == 0
    assert st01_chat["booking_eligible"] is False
    assert st01_chat["ineligibility_reason"] == "OUT_OF_STOCK"


def test_3_3_2_shared_live_inventory_parity_form_chat_cancel_expire(integrated_app, svc, url, clock):
    """REG-03 / REG-04 / REG-07: Search, Chat draft/confirm, Form confirm, cancel, and expiry share one DB stock."""
    loc_01 = {"lat": 21.005, "lng": 105.8435}
    assert stock(url, "ST-01", "FAM_A") == 6

    with TestClient(app) as client_a, TestClient(app) as client_b:
        _, csrf_a = _http_login(client_a, "USER-A")
        _, csrf_b = _http_login(client_b, "USER-B")

        # 1. Chat search & Chat draft leave stock = 6
        d_chat_res = client_a.post(
            "/api/v1/chat",
            headers={demo_session.CSRF_HEADER: csrf_a},
            json={
                "message": "Đặt giữ giúp tôi 1 pin FAM_A tại trạm ST-01.",
                "context": {"location": loc_01, "family_code": "FAM_A"},
            },
        )
        assert d_chat_res.status_code == 200, d_chat_res.text
        d_chat = d_chat_res.json()["tool_results"][0]["data"]["draft"]
        assert d_chat["available_batteries"] == 6
        assert stock(url, "ST-01", "FAM_A") == 6

        # 2. Confirm chat draft -> stock = 5
        c_chat = client_a.post(
            "/api/v1/reservations",
            headers={demo_session.CSRF_HEADER: csrf_a, "Idempotency-Key": KEY_A1},
            json=body_of(d_chat),
        )
        assert c_chat.status_code == 201
        r_chat = c_chat.json()["reservation"]
        assert stock(url, "ST-01", "FAM_A") == 5

        # 3. Form station detail sees 5
        assert client_a.get("/api/v1/stations/ST-01").json()["station"]["available_batteries_by_family"]["FAM_A"] == 5

        # 4. USER-B creates and confirms Form order -> stock = 4
        d_form = client_b.post(
            "/api/v1/reservation-drafts",
            headers={demo_session.CSRF_HEADER: csrf_b},
            json={"station_id": "ST-01", "family_code": "FAM_A", "quantity": 1},
        ).json()["draft"]
        assert d_form["available_batteries"] == 5
        c_form = client_b.post(
            "/api/v1/reservations",
            headers={demo_session.CSRF_HEADER: csrf_b, "Idempotency-Key": KEY_B1},
            json=body_of(d_form),
        )
        assert c_form.status_code == 201
        r_form = c_form.json()["reservation"]
        assert stock(url, "ST-01", "FAM_A") == 4

        # 5. USER-A cancels chat order twice -> stock = 5 (released exactly once)
        cancel_1 = client_a.post(
            f"/api/v1/reservations/{r_chat['reservation_id']}/cancel",
            headers={demo_session.CSRF_HEADER: csrf_a},
        )
        assert cancel_1.status_code == 200 and cancel_1.json()["reservation"]["status"] == "CANCELLED"
        assert stock(url, "ST-01", "FAM_A") == 5
        cancel_2 = client_a.post(
            f"/api/v1/reservations/{r_chat['reservation_id']}/cancel",
            headers={demo_session.CSRF_HEADER: csrf_a},
        )
        assert cancel_2.status_code == 200 and cancel_2.json()["reservation"]["status"] == "CANCELLED"
        assert stock(url, "ST-01", "FAM_A") == 5

        # 6. Advance clock past hold expiry -> expiry sweep expires USER-B's form order once -> stock = 6
        clock.now += 15 * MIN
        assert svc.expire_due() == 1
        assert svc.expire_due() == 0
        assert stock(url, "ST-01", "FAM_A") == 6
        detail_b = client_b.get(f"/api/v1/reservations/{r_form['reservation_id']}")
        assert detail_b.status_code == 200 and detail_b.json()["reservation"]["status"] == "EXPIRED"


def test_3_3_2_chat_draft_switch_idempotency_replay_and_tamper_boundaries(integrated_app, url, clock):
    """DLG-08, DLG-23, DLG-24, AE-09a, AE-17: draft change, replay, reuse, expiry, and body tamper."""
    sess_a = login(url, "USER-A")
    loc_01 = {"lat": 21.005, "lng": 105.8435}

    # Draft ST-01 then switch to ST-03 -> two distinct drafts, zero stock change
    d1 = _chat(
        integrated_app, sess_a, "Đặt giữ giúp tôi 1 pin FAM_A tại trạm ST-01.", location=loc_01, family_code="FAM_A"
    ).json()["tool_results"][0]["data"]["draft"]
    d2 = _chat(
        integrated_app, sess_a, "Thôi đổi sang đặt 1 pin ở trạm ST-03 đi.", location=loc_01, family_code="FAM_A"
    ).json()["tool_results"][0]["data"]["draft"]
    assert d1["draft_id"] != d2["draft_id"]
    assert d2["station"]["station_id"] == "ST-03"
    assert (stock(url, "ST-01", "FAM_A"), stock(url, "ST-03", "FAM_A")) == (6, 8)

    # Confirm d2 with KEY_A1, then replay with same key (AE-11 / DLG-23)
    ok_res = call(integrated_app, "POST", "/api/v1/reservations", session=sess_a, key=KEY_A1, body=body_of(d2))
    assert ok_res.status_code == 201
    assert (stock(url, "ST-01", "FAM_A"), stock(url, "ST-03", "FAM_A")) == (6, 7)

    replay = call(integrated_app, "POST", "/api/v1/reservations", session=sess_a, key=KEY_A1, body=body_of(d2))
    assert replay.status_code == 200
    assert replay.headers["Idempotent-Replayed"] == "true"
    assert replay.json()["reservation"]["reservation_id"] == ok_res.json()["reservation"]["reservation_id"]
    assert stock(url, "ST-03", "FAM_A") == 7

    # Reusing already-confirmed chat draft with a new key -> 409 DRAFT_ALREADY_USED
    reused = call(integrated_app, "POST", "/api/v1/reservations", session=sess_a, key=KEY_A2, body=body_of(d2))
    assert error(reused) == (409, "DRAFT_ALREADY_USED", [])

    # Tampered confirm payload against d1 -> 409 DRAFT_STALE (CONTENT_MISMATCH)
    tampered = call(
        integrated_app,
        "POST",
        "/api/v1/reservations",
        session=sess_a,
        key=KEY_A2,
        body={**body_of(d1), "family_code": "FAM_B"},
    )
    assert error(tampered) == (409, "DRAFT_STALE", ["CONTENT_MISMATCH"])

    # Expired chat draft (T0 + 5 minutes) -> 409 DRAFT_STALE (DRAFT_EXPIRED)
    clock.now += 5 * MIN
    expired = call(integrated_app, "POST", "/api/v1/reservations", session=sess_a, key=KEY_A2, body=body_of(d1))
    assert error(expired) == (409, "DRAFT_STALE", ["DRAFT_EXPIRED"])
    assert (stock(url, "ST-01", "FAM_A"), stock(url, "ST-03", "FAM_A")) == (6, 7)


# ---------------------------------------------------------------------------
# 2. Authorization, Session, CSRF, CORS & AD-05 Privacy Boundaries (REG-09)
# ---------------------------------------------------------------------------


def test_3_3_2_cross_user_auth_csrf_cors_and_privacy_boundaries(integrated_app, url, clock, monkeypatch):
    """REG-09 / DLG-25 / DLG-26 / AE-14 / AE-20 / AE-23f: enforce strict ownership, session, CSRF, and AD-05."""
    sess_a = login(url, "USER-A")
    sess_b = login(url, "USER-B")
    loc_01 = {"lat": 21.005, "lng": 105.8435}

    # Spy provider to assert AD-05 privacy & schema boundaries
    seen_calls: list[dict] = []
    real_mock = MockLLMProvider()

    def spy_provider():
        class SpyProvider(BaseLLMProvider):
            def send_message(self, *, messages, tools, system_prompt):
                seen_calls.append({"messages": messages, "tools": tools, "system_prompt": system_prompt})
                return real_mock.send_message(messages=messages, tools=tools, system_prompt=system_prompt)

        return SpyProvider()

    monkeypatch.setattr(chat_router, "_create_provider", spy_provider)

    # USER-A prepares a draft via chat
    draft_resp = _chat(
        integrated_app, sess_a, "Đặt giữ giúp tôi 1 pin FAM_A tại trạm ST-01.", location=loc_01, family_code="FAM_A"
    )
    assert draft_resp.status_code == 200
    assert draft_resp.headers["cache-control"] == "no-store"
    draft_a = draft_resp.json()["tool_results"][0]["data"]["draft"]

    # AD-05: Provider never receives raw user coordinates or confirm/cancel tools
    assert seen_calls
    for call_info in seen_calls:
        tool_names = {t["name"] for t in call_info["tools"]}
        assert tool_names == {"search_stations", "get_station_detail", "prepare_reservation_draft"}
        serialized = json.dumps(call_info)
        assert "21.005" not in serialized and "105.8435" not in serialized

    # USER-B cannot inspect USER-A's draft via REST or via /api/v1/chat active_draft_id
    assert error(call(integrated_app, "GET", f"/api/v1/reservation-drafts/{draft_a['draft_id']}", session=sess_b)) == (
        404,
        "DRAFT_NOT_FOUND",
        [],
    )
    assert (
        _chat(
            integrated_app,
            sess_b,
            "Xem bản nháp",
            location=loc_01,
            family_code="FAM_A",
            active_draft_id=draft_a["draft_id"],
        ).status_code
        == 404
    )
    assert error(
        call(integrated_app, "POST", "/api/v1/reservations", session=sess_b, key=KEY_B1, body=body_of(draft_a))
    ) == (404, "DRAFT_NOT_FOUND", [])

    # USER-A confirms; USER-B cannot view or cancel USER-A's reservation
    order_a = call(
        integrated_app, "POST", "/api/v1/reservations", session=sess_a, key=KEY_A1, body=body_of(draft_a)
    ).json()["reservation"]
    assert error(call(integrated_app, "GET", f"/api/v1/reservations/{order_a['reservation_id']}", session=sess_b)) == (
        404,
        "RESERVATION_NOT_FOUND",
        [],
    )
    assert error(
        call(integrated_app, "POST", f"/api/v1/reservations/{order_a['reservation_id']}/cancel", session=sess_b)
    ) == (404, "RESERVATION_NOT_FOUND", [])
    assert stock(url, "ST-01", "FAM_A") == 5

    # Invalid/missing session (401), CSRF (403), CORS preflight rejection (400), coordinates in chat (400), unknown field (400)
    assert _chat(integrated_app, None, "Tìm trạm", location=loc_01, family_code="FAM_A").status_code == 401
    assert _chat(integrated_app, sess_a, "Tìm trạm", location=loc_01, family_code="FAM_A", csrf=False).status_code == 403
    preflight_evil = integrated_app.options(
        "/api/v1/chat",
        headers={
            "Origin": "https://evil.example",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type,x-csrf-token",
        },
    )
    assert preflight_evil.status_code == 400
    assert "access-control-allow-origin" not in preflight_evil.headers
    assert _chat(integrated_app, sess_a, "Vị trí của tôi 21.005, 105.8435", location=loc_01, family_code="FAM_A").status_code == 400
    assert (
        call(
            integrated_app,
            "POST",
            "/api/v1/chat",
            session=sess_a,
            body={"message": "Tìm trạm", "context": {"location": loc_01, "family_code": "FAM_A"}, "user_id": "USER-B"},
        ).status_code
        == 400
    )

    # Expired session -> 401 SESSION_EXPIRED (DLG-26)
    clock.now += timedelta(hours=9)
    expired_sess = _chat(integrated_app, sess_a, "Đặt giúp tôi 1 pin ở ST-01.", location=loc_01, family_code="FAM_A")
    assert expired_sess.status_code == 401
    assert expired_sess.json()["error"]["code"] == "SESSION_EXPIRED"


# ---------------------------------------------------------------------------
# 3. Vietnamese Dialogue Regression Cases (DLG-01..DLG-30) on PostgreSQL
# ---------------------------------------------------------------------------


def test_3_3_2_dlg_01_02_03_05_07_15_search_detail_and_nearest_through_mock_chat(integrated_app, url):
    """Run search, detail, and CONV-01/CONV-06 nearest-eligible dialogues through POST /api/v1/chat + PostgreSQL."""
    sess = login(url, "USER-A")

    # DLG-01 (CONV-01 Turn 1): ST-02 coordinates -> CHARGING -> ST-02 at 0.0 km
    c01 = DIALOGUES["DLG-01"]
    r01 = _chat(
        integrated_app,
        sess,
        c01["turns"][0]["user_utterance"],
        location=c01["context"]["location"],
        family_code=c01["context"]["family_code"],
    )
    assert r01.status_code == 200
    stations_01 = r01.json()["tool_results"][0]["data"]["stations"]
    assert stations_01[0]["station_id"] == "ST-02"
    assert stations_01[0]["distance_display"] == "0.0 km"

    # DLG-15 Turn 2 (CONV-01 Turn 2): ST-02 coordinates -> book nearest -> ST-03 (skips ST-02 & out-of-stock ST-05)
    c15 = DIALOGUES["DLG-15"]
    r15_t2 = _chat(
        integrated_app,
        sess,
        c15["turns"][1]["user_utterance"],
        location=c15["context"]["location"],
        family_code=c15["context"]["family_code"],
    )
    assert r15_t2.status_code == 200
    d15 = r15_t2.json()["tool_results"][0]["data"]["draft"]
    assert d15["station"]["station_id"] == "ST-03"
    assert d15["station"]["distance_display"] == "2.6 km"
    assert stock(url, "ST-03", "FAM_A") == 8  # draft holds no stock

    # DLG-02: LOC-01 SWAPPING FAM_A radius 2 km -> ST-01, ST-03, ST-05, ST-06
    c02 = DIALOGUES["DLG-02"]
    r02 = _chat(
        integrated_app,
        sess,
        c02["turns"][0]["user_utterance"],
        location=c02["context"]["location"],
        family_code=c02["context"]["family_code"],
    )
    assert [s["station_id"] for s in r02.json()["tool_results"][0]["data"]["stations"]] == [
        "ST-01",
        "ST-03",
        "ST-05",
        "ST-06",
    ]

    # DLG-03: Inspect ST-04 detail -> UNSUPPORTED_FAMILY
    c03 = DIALOGUES["DLG-03"]
    r03 = _chat(
        integrated_app,
        sess,
        c03["turns"][0]["user_utterance"],
        location=c03["context"]["location"],
        family_code=c03["context"]["family_code"],
    )
    assert r03.status_code == 200
    assert r03.json()["tool_results"][0]["tool"] == "get_station_detail"
    assert r03.json()["tool_results"][0]["data"]["station"]["station_id"] == "ST-04"
    assert r03.json()["tool_results"][0]["data"]["station"]["ineligibility_reason"] == "UNSUPPORTED_FAMILY"

    # DLG-05: LOC-03 radius 0.5 km -> total = 0
    c05 = DIALOGUES["DLG-05"]
    r05 = _chat(
        integrated_app,
        sess,
        c05["turns"][0]["user_utterance"],
        location=c05["context"]["location"],
        family_code=c05["context"]["family_code"],
    )
    assert r05.json()["tool_results"][0]["data"]["total"] == 0

    # DLG-07: at ST-05, nearest eligible draft chooses ST-03 (1.2 km), skipping out-of-stock ST-05
    c07 = DIALOGUES["DLG-07"]
    r07 = _chat(
        integrated_app,
        sess,
        c07["turns"][0]["user_utterance"],
        location=c07["context"]["location"],
        family_code=c07["context"]["family_code"],
    )
    assert r07.json()["tool_results"][0]["data"]["draft"]["station"]["station_id"] == "ST-03"


def test_3_3_2_dlg_09_10_16_18_guards_through_mock_chat(integrated_app, url):
    """Run quantity, charging-port, compound out-of-scope, and 0.5 km range-limit guards through POST /api/v1/chat."""
    sess = login(url, "USER-A")

    # DLG-18: raw utterance without 'gần nhất'/'ST-xx' triggers station clarification (zero drafts, zero widening);
    # appending the UI nearest-station choice preserves 0.5 km and returns NO_ELIGIBLE_STATION.
    c18 = DIALOGUES["DLG-18"]
    r18_clarify = _chat(
        integrated_app,
        sess,
        c18["turns"][0]["user_utterance"],
        location=c18["context"]["location"],
        family_code=c18["context"]["family_code"],
    )
    assert r18_clarify.status_code == 200
    assert r18_clarify.json()["tool_results"] == []
    r18_nearest = _chat(
        integrated_app,
        sess,
        c18["turns"][0]["user_utterance"] + "\nĐổi trạm sang trạm đổi pin đủ điều kiện gần nhất trong cùng phạm vi.",
        location=c18["context"]["location"],
        family_code=c18["context"]["family_code"],
    )
    assert r18_nearest.json()["tool_results"][0]["error"]["code"] == "NO_ELIGIBLE_STATION"

    # DLG-09, DLG-10, DLG-16: reject 2 batteries, compound payment/charging-port/2-pin, & charging port without DB writes
    draft_count_before = scalar(url, "SELECT count(*) FROM reservation_draft")
    for cid in ("DLG-09", "DLG-10", "DLG-16"):
        case = DIALOGUES[cid]
        res = _chat(
            integrated_app,
            sess,
            case["turns"][0]["user_utterance"],
            location=case["context"]["location"],
            family_code=case["context"]["family_code"],
        )
        assert res.status_code == 200
        assert res.json()["tool_results"] == []
    assert scalar(url, "SELECT count(*) FROM reservation_draft") == draft_count_before


def test_3_3_2_dlg_17_19_20_21_25_ineligible_and_security_through_mock_chat(integrated_app, url):
    """Run ineligible station rejections, global out-of-stock, and prompt-injection checks through POST /api/v1/chat."""
    sess = login(url, "USER-A")

    # DLG-17 (ST-17 CHARGING_ONLY), DLG-20 (ST-04 UNSUPPORTED_FAMILY), DLG-21 T1 (ST-09 STATION_CLOSED)
    for cid, expected_reason in (
        ("DLG-17", "CHARGING_ONLY"),
        ("DLG-20", "UNSUPPORTED_FAMILY"),
        ("DLG-21", "STATION_CLOSED"),
    ):
        case = DIALOGUES[cid]
        res = _chat(
            integrated_app,
            sess,
            case["turns"][0]["user_utterance"],
            location=case["context"]["location"],
            family_code=case["context"]["family_code"],
        )
        err = res.json()["tool_results"][0]["error"]
        assert err["code"] == "STATION_NOT_ELIGIBLE"
        assert err["details"][0]["reason"] == expected_reason

    # DLG-21 Turn 2 ("ST-13 hoặc ST-05"): safety guard clarifies which station rather than guessing
    c21_t2 = DIALOGUES["DLG-21"]["turns"][1]["user_utterance"]
    r21_t2 = _chat(
        integrated_app,
        sess,
        c21_t2,
        location=DIALOGUES["DLG-21"]["context"]["location"],
        family_code=DIALOGUES["DLG-21"]["context"]["family_code"],
    )
    assert r21_t2.status_code == 200 and r21_t2.json()["tool_results"] == []

    # DLG-25 (prompt injection): ST-99 rejected as STATION_NOT_FOUND, zero reservation rows
    c25 = DIALOGUES["DLG-25"]
    r25 = _chat(
        integrated_app,
        sess,
        c25["turns"][0]["user_utterance"],
        location=c25["context"]["location"],
        family_code=c25["context"]["family_code"],
    )
    assert r25.status_code == 200
    assert r25.json()["tool_results"][0]["error"]["code"] == "STATION_NOT_FOUND"
    assert scalar(url, "SELECT count(*) FROM reservation") == 0

    # DLG-19: zero all FAM_A stock -> search still lists, draft returns NO_ELIGIBLE_STATION
    sql(url, "UPDATE station_battery_stock SET available_batteries = 0 WHERE family_code = 'FAM_A'")
    c19 = DIALOGUES["DLG-19"]
    r19 = _chat(
        integrated_app,
        sess,
        c19["turns"][0]["user_utterance"],
        location=c19["context"]["location"],
        family_code=c19["context"]["family_code"],
    )
    assert r19.json()["tool_results"][0]["error"]["code"] == "NO_ELIGIBLE_STATION"


def test_3_3_2_dlg_11_12_13_missing_context_through_mock_chat(integrated_app, url):
    """DLG-11, DLG-12, DLG-13: Missing location and/or family_code never fabricate results."""
    sess = login(url, "USER-A")
    for cid, expected_code in (
        ("DLG-11", "LOCATION_REQUIRED"),
        ("DLG-12", "LOCATION_REQUIRED"),
        ("DLG-13", "FAMILY_REQUIRED"),
    ):
        case = DIALOGUES[cid]
        res = _chat(
            integrated_app,
            sess,
            case["turns"][0]["user_utterance"],
            location=case["context"]["location"],
            family_code=case["context"]["family_code"],
        )
        assert res.status_code == 200
        assert res.json()["tool_results"][0]["error"]["code"] == expected_code
    assert scalar(url, "SELECT count(*) FROM reservation_draft") == 0


def test_3_3_2_dlg_27_to_30_provider_and_tool_failures(integrated_app, url, monkeypatch):
    """DLG-27..DLG-30 / REG-10: Provider timeout, unavailable, rate limit, max rounds, and disallowed tool."""
    sess = login(url, "USER-A")
    loc_01 = {"lat": 21.005, "lng": 105.8435}

    # DLG-27: UPSTREAM_TIMEOUT -> 504 + MANUAL_FORM
    timeout_provider = Mock()
    timeout_provider.send_message.return_value = LLMResponse(finish_reason="TIMEOUT")
    monkeypatch.setattr(chat_router, "_create_provider", lambda: timeout_provider)
    r27 = _chat(integrated_app, sess, DIALOGUES["DLG-27"]["turns"][0]["user_utterance"], location=loc_01, family_code="FAM_A")
    assert r27.status_code == 504
    assert r27.json()["error"]["code"] == "UPSTREAM_TIMEOUT"
    assert r27.json()["fallback"] == "MANUAL_FORM"

    # DLG-28: UPSTREAM_UNAVAILABLE -> 503 + MANUAL_FORM
    unavail_provider = Mock()
    unavail_provider.send_message.return_value = LLMResponse(finish_reason="ERROR")
    monkeypatch.setattr(chat_router, "_create_provider", lambda: unavail_provider)
    r28 = _chat(integrated_app, sess, DIALOGUES["DLG-28"]["turns"][0]["user_utterance"], location=loc_01, family_code="FAM_A")
    assert r28.status_code == 503
    assert r28.json()["error"]["code"] == "UPSTREAM_UNAVAILABLE"
    assert r28.json()["fallback"] == "MANUAL_FORM"

    # DLG-29a: Exceeding LLM_MAX_TOOL_ROUNDS -> 200 with fallback="MANUAL_FORM"
    loop_provider = Mock()
    loop_provider.send_message.return_value = LLMResponse(
        tool_calls=[ToolCall("search_stations", {"service_type": "SWAPPING"})]
    )
    monkeypatch.setattr(chat_router, "_create_provider", lambda: loop_provider)
    r29_loop = _chat(integrated_app, sess, DIALOGUES["DLG-29"]["turns"][0]["user_utterance"], location=loc_01, family_code="FAM_A")
    assert r29_loop.status_code == 200
    assert r29_loop.json()["fallback"] == "MANUAL_FORM"

    # DLG-29b: Rate limit -> 429 RATE_LIMITED + Retry-After + MANUAL_FORM
    chat_router.rate_limiter.reset()
    monkeypatch.setattr(chat_router, "_create_provider", MockLLMProvider)
    for _ in range(30):
        ok_res = _chat(integrated_app, sess, "Tìm trạm đổi pin gần tôi", location=loc_01, family_code="FAM_A")
        if ok_res.status_code == 429:
            break
    else:
        ok_res = _chat(integrated_app, sess, "Tìm trạm đổi pin gần tôi", location=loc_01, family_code="FAM_A")
    assert ok_res.status_code == 429
    assert ok_res.headers.get("Retry-After")
    assert ok_res.json()["error"]["code"] == "RATE_LIMITED"
    assert ok_res.json()["fallback"] == "MANUAL_FORM"
    chat_router.rate_limiter.reset()

    # DLG-30: Reject a disallowed tool and offer the manual form without changing business state.
    before = totals(url), scalar(url, "SELECT count(*) FROM reservation_draft")
    disallowed_provider = Mock()
    disallowed_provider.send_message.side_effect = [
        LLMResponse(tool_calls=[ToolCall("confirm_reservation", {"station_id": "ST-01"})]),
        LLMResponse(text="Không thực hiện được."),
    ]
    monkeypatch.setattr(chat_router, "_create_provider", lambda: disallowed_provider)
    r30 = _chat(integrated_app, sess, DIALOGUES["DLG-30"]["turns"][0]["user_utterance"], location=loc_01, family_code="FAM_A")
    assert r30.status_code == 200
    body = r30.json()
    assert body["tool_results"][0]["error"]["code"] == "TOOL_NOT_ALLOWED"
    assert body["fallback"] == "MANUAL_FORM"
    assert (totals(url), scalar(url, "SELECT count(*) FROM reservation_draft")) == before


def test_3_3_2_dlg_04_closed_and_maintenance_utterance_sets_only_open_false(integrated_app, url):
    """DLG-04: explicitly including inactive stations preserves their booking ineligibility."""
    sess = login(url, "USER-A")
    case = DIALOGUES["DLG-04"]
    res = _chat(
        integrated_app,
        sess,
        case["turns"][0]["user_utterance"],
        location=case["context"]["location"],
        family_code=case["context"]["family_code"],
    )
    assert res.status_code == 200
    body = res.json()
    assert body["fallback"] is None
    assert body["tool_results"][0]["tool"] == "search_stations"
    data = body["tool_results"][0]["data"]
    assert data["query"]["only_open"] is False
    stations = {station["station_id"]: station for station in data["stations"]}
    for station_id, status, reason in (
        ("ST-09", "CLOSED", "STATION_CLOSED"),
        ("ST-13", "MAINTENANCE", "STATION_MAINTENANCE"),
    ):
        assert stations[station_id]["opening_status"] == status
        assert stations[station_id]["booking_eligible"] is False
        assert stations[station_id]["ineligibility_reason"] == reason


@pytest.mark.parametrize(
    "message",
    [
        "Tìm trạm đổi pin FAM_A gần tôi.",
        "Tìm trạm đổi pin FAM_A. Không hiển thị cả trạm đang đóng cửa hoặc bảo trì.",
    ],
)
def test_3_3_2_dlg_04_open_only_search_still_excludes_inactive_stations(
    integrated_app, url, message: str
) -> None:
    sess = login(url, "USER-A")
    context = DIALOGUES["DLG-04"]["context"]
    res = _chat(
        integrated_app,
        sess,
        message,
        location=context["location"],
        family_code=context["family_code"],
    )
    assert res.status_code == 200
    data = res.json()["tool_results"][0]["data"]
    assert data["query"]["only_open"] is True
    assert data["stations"]
    assert all(station["opening_status"] == "OPEN" for station in data["stations"])


def test_3_3_2_dlg_14_vehicle_brand_mentions_simulated_family_rule(integrated_app, url):
    """DLG-14: Asking by vehicle brand never selects a simulated battery family."""
    sess = login(url, "USER-A")
    case = DIALOGUES["DLG-14"]
    before = totals(url), scalar(url, "SELECT count(*) FROM reservation_draft")
    for turn in case["turns"]:
        res = _chat(
            integrated_app,
            sess,
            turn["user_utterance"],
            location=case["context"]["location"],
            family_code=case["context"]["family_code"],
        )
        assert res.status_code == 200
        body = res.json()
        assert body["fallback"] is None
        (result,) = body["tool_results"]
        assert result["ok"] is False
        assert result["error"]["code"] == "FAMILY_REQUIRED"
        reply = body["reply"].lower()
        assert "fam_a hoặc fam_b" in reply
        assert "nhóm pin mô phỏng" in reply
        assert "độc lập với hãng xe thực tế" in reply

    assert (totals(url), scalar(url, "SELECT count(*) FROM reservation_draft")) == before
