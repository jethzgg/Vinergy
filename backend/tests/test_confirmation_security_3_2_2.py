"""WBS 3.2.2: confirmation security and form/chat contention on real PostgreSQL.

Three cases, each run end to end over HTTP: the chat draft is made by POST /api/v1/chat (a
scripted provider asks for prepare_reservation_draft; the real orchestrator and tool adapter
run it), the form draft by POST /api/v1/reservation-drafts, and both are confirmed through the
one POST /api/v1/reservations the UI uses (D-01: the model has no confirm tool).

1. Wrong user: another session cannot read, reuse or confirm a chat draft, nor replay its order.
2. Stock is checked again at confirmation: a draft holds nothing (BR-06), so a battery taken by
   someone else after the draft makes the confirmation fail cleanly (AE-10a, DLG-22).
3. Form and chat race for the last battery: both confirmations queue on the same stock row at
   the same moment; exactly one order is made and stock ends at 0 (AE-13, REG-08).

Opt-in like the other PostgreSQL suites: TEST_DATABASE_URL must name an isolated *_test DB.
"""

import threading
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from app.llm import chat_router
from app.llm.providers.base import LLMResponse, ToolCall
from app.main import app
from app.stations.repository import postgres_repository
from app.stations.service import StationService
from tests import test_reservations_postgres as reservation_tests
from tests.test_reservations_postgres import (
    AE10A_CHANGES,
    KEY_A1,
    KEY_A2,
    KEY_B1,
    TEST_DATABASE_URL,
    body_of,
    call,
    error,
    login,
    scalar,
    sql,
    stock,
    totals,
)

# Expose the existing PostgreSQL fixtures (reset + seed before every test) to this module.
client = reservation_tests.client
clock = reservation_tests.clock
pg_url = reservation_tests.pg_url
svc = reservation_tests.svc
url = reservation_tests.url

pytestmark = pytest.mark.skipif(not TEST_DATABASE_URL, reason="TEST_DATABASE_URL not set")

CONTEXT = {"location": {"lat": 21.005, "lng": 105.8435}, "family_code": "FAM_A"}
BOOK_ST01 = "Đặt giữ 1 pin FAM_A tại ST-01."  # DLG-22 wording


@pytest.fixture
def chat(client, url, monkeypatch):
    """Serve /chat from the same PostgreSQL services as the form, with a scripted provider.
    Returns the list of providers created, one per chat turn."""
    monkeypatch.setattr(app.state, "station_service", StationService(postgres_repository(url)))
    providers = []

    def make_provider():
        provider = Mock()
        provider.send_message.return_value = LLMResponse(
            tool_calls=[ToolCall("prepare_reservation_draft", {"quantity": 1, "station_id": "ST-01"})]
        )
        providers.append(provider)
        return provider

    monkeypatch.setattr(chat_router, "_create_provider", make_provider)
    chat_router.rate_limiter.reset()
    return providers


def chat_draft(client, session):
    response = call(client, "POST", "/api/v1/chat", session=session, body={"message": BOOK_ST01, "context": CONTEXT})
    assert response.status_code == 200, response.text
    result = response.json()["tool_results"][0]
    assert result["ok"] is True, result
    return result["data"]["draft"]


def form_draft(client, session):
    body = {"family_code": "FAM_A", "station_id": "ST-01", "quantity": 1}
    response = call(client, "POST", "/api/v1/reservation-drafts", session=session, body=body)
    assert response.status_code == 201, response.text
    return response.json()["draft"]


def confirm(client, session, d, key):
    return call(client, "POST", "/api/v1/reservations", session=session, key=key, body=body_of(d))


def set_stock(url, value):
    sql(url, "UPDATE station_battery_stock SET available_batteries = %s"
             " WHERE station_id = 'ST-01' AND family_code = 'FAM_A'", (value,))


def owner_of(url, reservation_id):
    return scalar(url, "SELECT d.user_id FROM reservation r JOIN reservation_draft d USING (draft_id)"
                       " WHERE r.reservation_id = %s", (reservation_id,))


def orders_of(url, user):
    return scalar(url, "SELECT count(*) FROM reservation r JOIN reservation_draft d USING (draft_id)"
                       " WHERE d.user_id = %s", (user,))


def test_chat_draft_is_a_normal_user_bound_draft_holding_no_stock(client, url, chat):
    a = login(url, "USER-A")
    d = chat_draft(client, a)
    assert (d["station"]["station_id"], d["family_code"], d["quantity"], d["status"]) == ("ST-01", "FAM_A", 1, "OPEN")
    assert scalar(url, "SELECT user_id FROM reservation_draft WHERE draft_id = %s", (d["draft_id"],)) == "USER-A"
    assert (stock(url), scalar(url, "SELECT count(*) FROM reservation")) == (6, 0)  # BR-06
    tools = {spec["name"] for spec in chat[0].send_message.call_args.kwargs["tools"]}
    assert "prepare_reservation_draft" in tools and not any("confirm" in name for name in tools)  # D-01


# --- case 1: the wrong user is refused ----------------------------------------------------------

def test_wrong_user_cannot_read_reuse_or_confirm_a_chat_draft(client, url, chat):
    a, b = login(url, "USER-A"), login(url, "USER-B")
    d = chat_draft(client, a)
    before = totals(url)

    # B confirms A's chat draft through the form API, with B's own and with A's key.
    for key in (KEY_B1, KEY_A1):
        assert error(confirm(client, b, d, key))[:2] == (404, "DRAFT_NOT_FOUND")
    # B cannot read it, nor bring it into B's chat (refused before any provider is created).
    assert error(call(client, "GET", "/api/v1/reservation-drafts/" + d["draft_id"], session=b))[:2] == \
        (404, "DRAFT_NOT_FOUND")
    turns = len(chat)
    stolen = call(client, "POST", "/api/v1/chat", session=b,
                  body={"message": "Xác nhận bản nháp này", "context": {**CONTEXT, "active_draft_id": d["draft_id"]}})
    assert error(stolen)[:2] == (404, "DRAFT_NOT_FOUND")
    assert len(chat) == turns
    # B's cookie with A's CSRF token (a forged post) and no session at all are refused first.
    forged = call(client, "POST", "/api/v1/reservations", session=(b[0], a[1]), key=KEY_B1, body=body_of(d))
    assert error(forged)[0] == 403
    assert error(call(client, "POST", "/api/v1/reservations", key=KEY_B1, body=body_of(d)))[0] == 401
    assert totals(url) == before

    # None of that used the draft up: A still confirms it, exactly once.
    mine = confirm(client, a, d, KEY_A1)
    assert mine.status_code == 201, mine.text
    rid = mine.json()["reservation"]["reservation_id"]
    assert owner_of(url, rid) == "USER-A"
    # Keys are per user: B sending A's key and body after A's order does not replay A's order.
    assert error(confirm(client, b, d, KEY_A1))[:2] == (404, "DRAFT_NOT_FOUND")
    assert call(client, "GET", "/api/v1/reservations/" + rid, session=b).status_code == 404
    assert (stock(url), scalar(url, "SELECT count(*) FROM reservation"), orders_of(url, "USER-B")) == (5, 1, 0)


# --- case 2: stock is checked again at confirmation -------------------------------------------

def test_dlg22_form_takes_the_last_battery_after_the_chat_draft(client, url, chat):
    """DLG-22: A's chat draft is made while 1 battery is left; B books it through the form
    before A confirms. A's confirmation is refused and nothing moves."""
    set_stock(url, 1)
    a, b = login(url, "USER-A"), login(url, "USER-B")
    d = chat_draft(client, a)
    assert stock(url) == 1  # the draft held nothing
    won = confirm(client, b, form_draft(client, b), KEY_B1)
    assert won.status_code == 201, won.text
    assert stock(url) == 0
    before = totals(url)

    lost = confirm(client, a, d, KEY_A1)
    assert error(lost) == (409, "STATION_NOT_ELIGIBLE", ["OUT_OF_STOCK"])
    assert "reservation" not in lost.json()
    assert totals(url) == before
    assert orders_of(url, "USER-A") == 0
    # A retry with the same key gets the same refusal: a failure is not stored as an order.
    assert error(confirm(client, a, d, KEY_A1)) == (409, "STATION_NOT_ELIGIBLE", ["OUT_OF_STOCK"])
    assert totals(url) == before


def test_dlg22_chat_takes_the_last_battery_after_the_form_draft(client, url, chat):
    """The same case the other way round: the form draft loses to a chat confirmation."""
    set_stock(url, 1)
    a, b = login(url, "USER-A"), login(url, "USER-B")
    d = form_draft(client, b)
    assert confirm(client, a, chat_draft(client, a), KEY_A1).status_code == 201
    before = totals(url)
    assert error(confirm(client, b, d, KEY_B1)) == (409, "STATION_NOT_ELIGIBLE", ["OUT_OF_STOCK"])
    assert totals(url) == before
    assert (stock(url), orders_of(url, "USER-A"), orders_of(url, "USER-B")) == (0, 1, 0)


@pytest.mark.parametrize("reason", list(AE10A_CHANGES))
def test_station_change_after_the_chat_draft_is_caught_at_confirmation(client, url, chat, reason):
    a = login(url, "USER-A")
    d = chat_draft(client, a)
    for statement in AE10A_CHANGES[reason]:
        sql(url, statement)
    before = totals(url)
    assert error(confirm(client, a, d, KEY_A1)) == (409, "STATION_NOT_ELIGIBLE", [reason])
    assert totals(url) == before


def test_stock_is_read_at_confirmation_not_copied_from_the_draft(client, url, chat):
    """1 at draft time, 0 for a while, 1 again: the refusal and the later success both follow
    the stock at the moment of confirmation."""
    set_stock(url, 1)
    a = login(url, "USER-A")
    d = chat_draft(client, a)
    set_stock(url, 0)
    assert error(confirm(client, a, d, KEY_A1))[2] == ["OUT_OF_STOCK"]
    set_stock(url, 1)
    assert confirm(client, a, d, KEY_A2).status_code == 201
    assert (stock(url), scalar(url, "SELECT count(*) FROM reservation")) == (0, 1)


# --- case 3: form and chat race for the last battery ------------------------------------------

def lock_waiters(url):
    return scalar(url, "SELECT count(*) FROM pg_stat_activity"
                       " WHERE datname = current_database() AND wait_event_type = 'Lock'")


def wait_for_waiters(url, n, timeout=10.0):
    pause = threading.Event()
    for _ in range(int(timeout / 0.02)):
        if lock_waiters(url) >= n:
            return
        pause.wait(0.02)
    pytest.fail(f"expected {n} confirmations queued on the stock row, saw {lock_waiters(url)}")


@pytest.mark.parametrize("first", ["chat", "form"])
@pytest.mark.parametrize("round_no", range(3))
def test_reg08_form_and_chat_race_for_the_last_battery(client, url, chat, first, round_no):
    """Both confirmations are made to wait on ST-01's stock row, then released together.
    Exactly one wins; the other gets OUT_OF_STOCK; stock is 0 and there is one order."""
    set_stock(url, 1)
    a, b = login(url, "USER-A"), login(url, "USER-B")
    sides = {
        "chat": (a, chat_draft(client, a), KEY_A1, "USER-A"),
        "form": (b, form_draft(client, b), KEY_B1, "USER-B"),
    }
    assert (stock(url), scalar(url, "SELECT count(*) FROM reservation_draft")) == (1, 2)
    order = [first, "form" if first == "chat" else "chat"]
    responses = {}

    def worker(side):
        session, d, key, _ = sides[side]
        responses[side] = confirm(TestClient(app), session, d, key)  # own client and DB connection

    threads = {side: threading.Thread(target=worker, args=(side,)) for side in order}
    with reservation_tests.psycopg.connect(url, autocommit=True) as holder, holder.transaction():
        holder.execute("SELECT 1 FROM station_battery_stock WHERE station_id = 'ST-01' FOR UPDATE").fetchall()
        for n, side in enumerate(order, start=1):
            threads[side].start()
            wait_for_waiters(url, n)  # both are really queued before the row is released
    for t in threads.values():
        t.join(timeout=30)

    statuses = {side: r.status_code for side, r in responses.items()}
    assert sorted(statuses.values()) == [201, 409], {s: r.text for s, r in responses.items()}
    winner = next(side for side, code in statuses.items() if code == 201)
    loser = next(side for side, code in statuses.items() if code == 409)
    assert error(responses[loser]) == (409, "STATION_NOT_ELIGIBLE", ["OUT_OF_STOCK"])
    rid = responses[winner].json()["reservation"]["reservation_id"]
    assert owner_of(url, rid) == sides[winner][3]
    assert (stock(url), scalar(url, "SELECT count(*) FROM reservation")) == (0, 1)
    assert scalar(url, "SELECT count(*) FROM idempotency_record") == 1


def test_reg08_free_running_rounds_never_overbook(client, url, chat):
    """Ten more rounds without the held lock: both sides start on a barrier and run free."""
    a, b = login(url, "USER-A"), login(url, "USER-B")
    for round_no in range(10):
        set_stock(url, 1)
        sides = [(a, chat_draft(client, a), f"key-race-chat-{round_no:010d}"),
                 (b, form_draft(client, b), f"key-race-form-{round_no:010d}")]
        before = scalar(url, "SELECT count(*) FROM reservation")
        barrier = threading.Barrier(2)
        codes = [None, None]

        def worker(i):
            session, d, key = sides[i]
            http = TestClient(app)
            barrier.wait()
            codes[i] = confirm(http, session, d, key).status_code

        threads = [threading.Thread(target=worker, args=(i,)) for i in range(2)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=30)
        assert sorted(codes) == [201, 409], (round_no, codes)
        assert stock(url) == 0
        assert scalar(url, "SELECT count(*) FROM reservation") == before + 1
