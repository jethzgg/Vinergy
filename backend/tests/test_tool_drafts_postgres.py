"""WBS 3.1.4 on real PostgreSQL: chat-tool drafts are the form's drafts.

prepare_reservation_draft must give the same draft as POST /api/v1/reservation-drafts: bound to
the session user, station, battery family and quantity 1, holding no stock (BR-06, AE-09). The
order is made only by the form's POST /api/v1/reservations, which re-checks owner, content,
expiry and stock, so chat and form share one path and cannot overbook (BR-07, BR-08, AE-13).
Oracles for the dialogue cases come from data/vietnamese_dialogue_regression_cases.json (3.3.1).

Opt-in like test_reservations_postgres.py (TEST_DATABASE_URL naming an isolated *_test DB),
whose fixtures and helpers are reused so both files start from the same reset + seed.
"""

from __future__ import annotations

import json

import pytest

from app.llm.orchestrator import LLMOrchestrator
from app.llm.providers.base import BaseLLMProvider, LLMResponse, ToolCall
from app.llm.schemas import load_tool_schemas
from app.llm.tool_adapter import ToolServices, build_context, execute_tool
from app.stations.repository import REPO_ROOT, postgres_repository
from app.stations.service import StationService
from tests.test_reservations_postgres import (  # noqa: F401  (pg_url, url, clock, svc, client are fixtures)
    MIN,
    TEST_DATABASE_URL,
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

LOC_01 = {"lat": 21.005, "lng": 105.8435}
KEY_1 = "chat-key-0000000001"
KEY_2 = "chat-key-0000000002"

_CASES = json.loads((REPO_ROOT / "data" / "vietnamese_dialogue_regression_cases.json").read_text(encoding="utf-8"))


def dialogue(case_id: str) -> dict:
    return next(c for c in _CASES["dialogue_cases"] if c["id"] == case_id)


def draft_turn(case_id: str) -> tuple[dict, dict]:
    """(context, turn) of the case's turn that calls prepare_reservation_draft."""
    case = dialogue(case_id)
    turn = next(t for t in case["turns"] if "prepare_reservation_draft" in t["expected_tools"])
    return case["context"], turn


def draft_args(turn: dict) -> dict:
    return next(c["args"] for c in turn["expected_tool_calls"] if c["tool"] == "prepare_reservation_draft")


@pytest.fixture
def services(url, svc):
    """The services REST uses, on the test database."""
    return ToolServices(StationService(postgres_repository(url)), svc)


def prepare(services, args, *, user="USER-A", location=LOC_01, family="FAM_A"):
    context = build_context(user_id=user, location=location, family_code=family)
    return execute_tool("prepare_reservation_draft", args, context, services)


def draft_rows(url) -> int:
    return scalar(url, "SELECT count(*) FROM reservation_draft")


def confirm_body(draft: dict, **override) -> dict:
    body = {
        "draft_id": draft["draft_id"],
        "station_id": draft["station"]["station_id"],
        "family_code": draft["family_code"],
        "quantity": draft["quantity"],
    }
    return {**body, **override}


# --- the draft: same object as the form's, bound, holding nothing -----------------------------

def test_dlg06_tool_draft_is_the_form_draft_and_holds_no_stock(client, url, services):
    context, turn = draft_turn("DLG-06")
    oracle = turn["expected_oracle"]
    before = totals(url)

    result = prepare(services, draft_args(turn), user=context["demo_user"])
    assert result["ok"] is True and result["data"]["is_simulated"] is True
    chat = result["data"]["draft"]

    form = call(client, "POST", "/api/v1/reservation-drafts", login(url),
                {"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"}).json()["draft"]
    assert {k: v for k, v in chat.items() if k != "draft_id"} == {k: v for k, v in form.items() if k != "draft_id"}
    required = load_tool_schemas().result_schemas["$defs"]["ReservationDraft"]["required"]
    assert set(chat) == set(required)

    assert (chat["station"]["station_id"], chat["family_code"], chat["quantity"]) == ("ST-01", "FAM_A", 1)
    assert chat["status"] == "OPEN" and chat["reservation_id"] is None
    assert chat["hold_minutes"] == oracle["hold_minutes"]
    assert chat["available_batteries"] == oracle["seed_stock_before"]
    assert stock(url) == oracle["seed_stock_before"]  # draft_holds_stock: false
    assert totals(url) == before
    row = sql(url, "SELECT user_id, station_id, family_code, quantity, expires_at - created_at"
                   " FROM reservation_draft WHERE draft_id = %s", (chat["draft_id"],))
    assert row == [("USER-A", "ST-01", "FAM_A", 1, oracle["draft_ttl_minutes"] * MIN)]


def test_tool_draft_is_visible_only_to_its_owner(client, url, services):
    draft = prepare(services, {"station_id": "ST-01", "quantity": 1}, user="USER-A")["data"]["draft"]
    path = f"/api/v1/reservation-drafts/{draft['draft_id']}"
    mine = call(client, "GET", path, login(url, "USER-A"))
    assert mine.status_code == 200 and mine.json()["draft"]["draft_id"] == draft["draft_id"]
    theirs = call(client, "GET", path, login(url, "USER-B"))
    assert error(theirs) == (404, "DRAFT_NOT_FOUND", [])


@pytest.mark.parametrize("name, value", [("user_id", "USER-B"), ("owner", "USER-B"), ("demo_user", "USER-B")])
def test_dlg25_model_cannot_draft_for_another_user(url, services, name, value):
    """CONV-09 / AE-20: an owner in tool arguments is rejected and nothing is written."""
    before = totals(url)
    result = prepare(services, {"station_id": "ST-01", "quantity": 1, name: value})
    assert result["error"]["code"] == "INVALID_INPUT"
    assert draft_rows(url) == 0 and totals(url) == before


def test_dlg08_dlg24_a_changed_choice_is_a_new_draft(url, services):
    first = prepare(services, {"station_id": "ST-01", "quantity": 1})["data"]["draft"]
    second = prepare(services, {"station_id": "ST-03", "quantity": 1})["data"]["draft"]
    assert first["draft_id"] != second["draft_id"]
    assert (first["station"]["station_id"], second["station"]["station_id"]) == ("ST-01", "ST-03")
    assert stock(url, "ST-01") == 6 and stock(url, "ST-03") == 8


# --- confirmation goes through the form endpoint only ------------------------------------------

def test_tool_draft_is_confirmed_by_the_form_endpoint_with_all_checks(client, url, services):
    draft = prepare(services, {"station_id": "ST-01", "quantity": 1}, user="USER-A")["data"]["draft"]
    user_a, user_b = login(url, "USER-A"), login(url, "USER-B")

    other = call(client, "POST", "/api/v1/reservations", user_b, confirm_body(draft), key=KEY_1)
    assert error(other) == (404, "DRAFT_NOT_FOUND", [])
    changed = call(client, "POST", "/api/v1/reservations", user_a, confirm_body(draft, family_code="FAM_B"), key=KEY_1)
    assert error(changed) == (409, "DRAFT_STALE", ["CONTENT_MISMATCH"])
    assert stock(url) == 6

    created = call(client, "POST", "/api/v1/reservations", user_a, confirm_body(draft), key=KEY_1)
    assert created.status_code == 201
    reservation = created.json()["reservation"]
    assert reservation["draft_id"] == draft["draft_id"] and reservation["status"] == "ACTIVE"
    assert stock(url) == 5

    replay = call(client, "POST", "/api/v1/reservations", user_a, confirm_body(draft), key=KEY_1)
    assert replay.status_code == 200 and replay.headers["Idempotent-Replayed"] == "true"
    reused = call(client, "POST", "/api/v1/reservations", user_a, confirm_body(draft), key=KEY_2)
    assert error(reused) == (409, "DRAFT_ALREADY_USED", [])
    assert stock(url) == 5
    assert scalar(url, "SELECT count(*) FROM reservation") == 1


def test_expired_tool_draft_cannot_be_confirmed(client, url, services, clock):
    draft = prepare(services, {"station_id": "ST-01", "quantity": 1})["data"]["draft"]
    clock.now += 5 * MIN
    late = call(client, "POST", "/api/v1/reservations", login(url), confirm_body(draft), key=KEY_1)
    assert error(late) == (409, "DRAFT_STALE", ["DRAFT_EXPIRED"])
    assert stock(url) == 6


def test_dlg22_form_and_chat_contention_cannot_overbook(client, url, services):
    """The last battery goes to whoever confirms first; the chat draft then gets OUT_OF_STOCK."""
    sql(url, "UPDATE station_battery_stock SET available_batteries = 1 WHERE station_id = 'ST-01' AND family_code = 'FAM_A'")
    chat = prepare(services, {"station_id": "ST-01", "family_code": "FAM_A", "quantity": 1}, user="USER-A")
    assert chat["ok"] is True and chat["data"]["draft"]["available_batteries"] == 1

    user_b = login(url, "USER-B")
    form = call(client, "POST", "/api/v1/reservation-drafts", user_b,
                {"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"}).json()["draft"]
    assert call(client, "POST", "/api/v1/reservations", user_b, confirm_body(form), key=KEY_2).status_code == 201
    assert stock(url) == 0

    late = call(client, "POST", "/api/v1/reservations", login(url, "USER-A"),
                confirm_body(chat["data"]["draft"]), key=KEY_1)
    assert error(late) == (409, "STATION_NOT_ELIGIBLE", ["OUT_OF_STOCK"])
    assert stock(url) == 0
    assert scalar(url, "SELECT count(*) FROM reservation") == 1


# --- nearest eligible station (AE-18, AE-19) --------------------------------------------------

@pytest.mark.parametrize("case_id", ["DLG-07", "DLG-15"])
def test_nearest_draft_picks_the_first_eligible_station(url, services, case_id):
    context, turn = draft_turn(case_id)
    oracle = turn["expected_oracle"]
    before = totals(url)
    result = prepare(services, draft_args(turn), location=context["location"], family=context["family_code"])
    station = result["data"]["draft"]["station"]
    assert station["station_id"] == oracle["nearest_eligible_station_id"]
    # Distance oracles are stated to 6 d.p. (Acceptance_Examples); DLG-15's value differs at the 7th.
    assert round(station["distance_km"], 6) == round(oracle["nearest_eligible_distance_km"], 6)
    assert station["distance_display"] == oracle["nearest_eligible_distance_display"]
    assert result["data"]["draft"]["available_batteries"] == oracle.get("nearest_eligible_stock", oracle.get("station_stock"))
    assert totals(url) == before


def test_dlg18_nearest_never_widens_the_radius(url, services):
    context, turn = draft_turn("DLG-18")
    before = totals(url)
    result = prepare(services, draft_args(turn), location=context["location"], family=context["family_code"])
    assert result["error"]["code"] == turn["expected_tool_error"] == "NO_ELIGIBLE_STATION"
    assert draft_rows(url) == 0 and totals(url) == before


def test_dlg19_no_stock_anywhere_gives_no_draft_but_search_still_lists(url, services):
    sql(url, "UPDATE station_battery_stock SET available_batteries = 0 WHERE family_code = 'FAM_A'")
    context = build_context(user_id="USER-A", location=LOC_01, family_code="FAM_A")
    result = execute_tool("prepare_reservation_draft", {"use_nearest": True, "quantity": 1}, context, services)
    assert result["error"]["code"] == "NO_ELIGIBLE_STATION"
    assert draft_rows(url) == 0

    found = execute_tool("search_stations", {"service_type": "SWAPPING"}, context, services)
    stations = found["data"]["stations"]
    assert stations and all(s["ineligibility_reason"] == "OUT_OF_STOCK" for s in stations)


# --- ineligible or unknown stations (AE-03, AE-10a) ---------------------------------------------

@pytest.mark.parametrize(
    "station, reason",
    [("ST-17", "CHARGING_ONLY"), ("ST-04", "UNSUPPORTED_FAMILY"), ("ST-09", "STATION_CLOSED"),
     ("ST-13", "STATION_MAINTENANCE"), ("ST-05", "OUT_OF_STOCK")],
)
def test_ineligible_station_gets_no_draft(url, services, station, reason):
    result = prepare(services, {"station_id": station, "family_code": "FAM_A", "quantity": 1})
    assert result["error"]["code"] == "STATION_NOT_ELIGIBLE"
    assert [(d["field"], d["reason"]) for d in result["error"]["details"]] == [("station_id", reason)]
    assert draft_rows(url) == 0


def test_dialogue_oracles_for_ineligible_stations_agree(url, services):
    """DLG-17, DLG-20, DLG-21 (first turn) exactly as written in the 3.3.1 case file."""
    for case_id in ("DLG-17", "DLG-20", "DLG-21"):
        context, turn = draft_turn(case_id)
        result = prepare(services, draft_args(turn), location=context["location"], family=context["family_code"])
        assert result["error"]["code"] == turn["expected_tool_error"], case_id
        expected = [(d["field"], d["reason"]) for d in turn["expected_error_details"]]
        assert [(d["field"], d["reason"]) for d in result["error"]["details"]] == expected, case_id
    assert draft_rows(url) == 0


def test_unknown_station_is_not_invented(url, services):
    result = prepare(services, {"station_id": "ST-99", "quantity": 1})
    assert result["error"]["code"] == "STATION_NOT_FOUND"
    assert draft_rows(url) == 0


# --- through the orchestrator ---------------------------------------------------------------

class OneToolProvider(BaseLLMProvider):
    def __init__(self, call: ToolCall):
        self.call = call
        self.sent: list = []

    def send_message(self, *, messages, tools, system_prompt) -> LLMResponse:
        self.sent.append(json.dumps(messages, default=str))
        if messages[-1].get("role") == "tool":
            return LLMResponse(text="Bản nháp đã sẵn sàng, vui lòng xác nhận trên thẻ.", finish_reason="STOP")
        return LLMResponse(tool_calls=[self.call], finish_reason="TOOL_CALL")


class ScriptProvider(BaseLLMProvider):
    """One step per call: tool calls, a text reply, or an exception to raise."""

    def __init__(self, steps: list):
        self.steps = list(steps)
        self.sent: list = []

    def send_message(self, *, messages, tools, system_prompt) -> LLMResponse:
        self.sent.append(json.dumps(messages, default=str))
        step = self.steps.pop(0)
        if isinstance(step, Exception):
            raise step
        if isinstance(step, str):
            return LLMResponse(text=step, finish_reason="STOP")
        return LLMResponse(tool_calls=step, finish_reason="TOOL_CALL")


def test_dlg18_chat_turn_never_widens_the_radius(url, services):
    """Review P1: after NO_ELIGIBLE_STATION at 0.5 km, the model retries without radius_km, then
    names ST-03 (1.2 km). Before the fix the retry drafted ST-03; now the turn keeps 0.5 km."""
    context, turn = draft_turn("DLG-18")
    args = draft_args(turn)
    retry = {k: v for k, v in args.items() if k != "radius_km"}
    provider = ScriptProvider([
        [ToolCall("prepare_reservation_draft", args)],
        [ToolCall("prepare_reservation_draft", retry)],
        [ToolCall("prepare_reservation_draft", {"station_id": "ST-03", "quantity": 1})],
        "Không có trạm đổi pin FAM_A còn pin trong bán kính 0.5 km.",
    ])
    before = totals(url)
    result = LLMOrchestrator(provider, services).handle(
        message=turn["user_utterance"],
        context=build_context(user_id="USER-A", location=context["location"], family_code=context["family_code"]),
    )
    codes = [r["error"]["code"] for r in result.tool_results]
    assert codes == ["NO_ELIGIBLE_STATION", "NO_ELIGIBLE_STATION", "INVALID_INPUT"]
    assert [(d["field"], d["reason"]) for d in result.tool_results[2]["error"]["details"]] == [("station_id", "OUT_OF_RANGE")]
    assert draft_rows(url) == 0 and totals(url) == before


def test_dlg18_first_tool_call_without_a_radius_cannot_write_an_outside_draft(
    url: str,  # noqa: F811 (imported pytest fixture)
    services: ToolServices,
) -> None:
    context, turn = draft_turn("DLG-18")
    provider = ScriptProvider([
        [ToolCall("prepare_reservation_draft", {"use_nearest": True, "quantity": 1})],
        "Không có trạm đủ điều kiện.",
    ])
    before = totals(url)

    result = LLMOrchestrator(provider, services).handle(
        message=turn["user_utterance"],
        context=build_context(user_id="USER-A", location=context["location"], family_code=context["family_code"]),
    )

    assert result.tool_results[0]["error"]["code"] == "NO_ELIGIBLE_STATION"
    assert draft_rows(url) == 0 and totals(url) == before


def test_dlg19_after_stock_rejection_the_model_cannot_draft_a_different_family(
    url: str,  # noqa: F811 (imported pytest fixture)
    services: ToolServices,
) -> None:
    sql(url, "UPDATE station_battery_stock SET available_batteries = 0 WHERE family_code = 'FAM_A'")
    nearest = {"use_nearest": True, "quantity": 1}
    provider = ScriptProvider([
        [ToolCall("prepare_reservation_draft", nearest)],
        [ToolCall("prepare_reservation_draft", {**nearest, "family_code": "FAM_B"})],
        "Không có trạm còn pin FAM_A.",
    ])
    context = build_context(user_id="USER-A", location=LOC_01, family_code="FAM_A")
    before = totals(url)

    result = LLMOrchestrator(provider, services).handle(
        message="Tìm và đặt một pin FAM_A tại trạm gần nhất.", context=context
    )

    first, second = result.tool_results
    assert first["error"]["code"] == "NO_ELIGIBLE_STATION"
    assert second["error"]["code"] == "INVALID_INPUT"
    assert second["error"]["details"][0]["field"] == "family_code"
    assert draft_rows(url) == 0 and totals(url) == before


@pytest.mark.parametrize("failure", [TimeoutError("read timed out"), RuntimeError("provider 500")])
def test_provider_failure_after_the_draft_still_returns_it(url, services, failure):
    """Review P2: the draft row is written, so the turn answers with it instead of 503/504."""
    provider = ScriptProvider([[ToolCall("prepare_reservation_draft", {"station_id": "ST-01", "quantity": 1})], failure])
    result = LLMOrchestrator(provider, services).handle(
        message="Đặt 1 pin ở ST-01.", context=build_context(user_id="USER-A", location=LOC_01, family_code="FAM_A"))
    assert result.upstream_error is None and result.fallback is None
    draft = result.tool_results[0]["data"]["draft"]
    assert sql(url, "SELECT draft_id::text, user_id FROM reservation_draft") == [(draft["draft_id"], "USER-A")]
    assert "Vinergy Demo Station 01 (ST-01)" in result.reply and "Xác nhận" in result.reply
    assert stock(url) == 6
    assert len(provider.sent) == 1


def test_conv01_chat_turn_drafts_st03_for_the_session_user(url, services):
    context, turn = draft_turn("DLG-15")
    provider = OneToolProvider(ToolCall("prepare_reservation_draft", draft_args(turn)))
    result = LLMOrchestrator(provider, services).handle(
        message="Đặt giúp tôi 1 pin ở trạm gần nhất.",
        context=build_context(user_id="USER-A", location=context["location"], family_code="FAM_A"),
    )
    assert result.fallback is None
    draft = result.tool_results[0]["data"]["draft"]
    assert draft["station"]["station_id"] == "ST-03"
    assert sql(url, "SELECT user_id FROM reservation_draft WHERE draft_id = %s", (draft["draft_id"],)) == [("USER-A",)]
    assert stock(url, "ST-03") == 8
    assert not any("20.9958" in sent or "USER-A" in sent for sent in provider.sent)  # AD-05
