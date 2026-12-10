"""WBS 3.1.4: validated tool adapters and user-bound draft preparation (no database needed).

The reservation service is replaced by a recorder so these tests pin the adapter itself:
- prepare_reservation_draft enforces the schema rules that provider adapters strip
  (quantity == 1, station_id XOR use_nearest, radius_km only with use_nearest; 3.1 review F-05);
- the user comes from the trusted context only, never from tool arguments (BR-10, AE-20);
- the service receives exactly the request the form's parser builds from the same body (AD-06);
- service rejections pass through as ToolErrors, and failures fall back to MANUAL_FORM.
PostgreSQL behaviour (binding, no stock held, confirmation through the form endpoint) is in
test_tool_drafts_postgres.py.
"""

from __future__ import annotations

import json
import re
from typing import Any

import psycopg
import pytest
from fastapi.testclient import TestClient

from app.errors import ApiError
from app.llm import orchestrator as orchestrator_mod
from app.llm import spike_router
from app.llm.errors import FALLBACK_MANUAL_FORM, should_offer_manual_form_fallback
from app.llm.orchestrator import LLMOrchestrator, draft_ready_reply, sanitize_tool_result_for_llm
from app.llm.providers.base import BaseLLMProvider, LLMResponse, ToolCall
from app.llm.schemas import load_tool_schemas
from app.llm.tool_adapter import (
    DETAIL_PARAMS,
    DRAFT_PARAMS,
    SEARCH_PARAMS,
    ToolServices,
    TurnLimits,
    build_context,
    default_services,
    execute_tool,
)
from app.main import app
from app.reservations.service import station_not_eligible
from app.reservations.validation import DraftRequest, parse_draft_request
from app.stations.repository import InMemoryStationRepository
from app.stations.service import StationService

LOC_01 = {"lat": 21.005, "lng": 105.8435}
AT_ST05 = {"lat": 21.0032, "lng": 105.856}
DRAFT = {"draft_id": "5f0c2a1e-7b3d-4c6e-9a10-2b4d6f8a0c11", "status": "OPEN"}


class RecordingReservations:
    """Stands in for ReservationService.create_draft: records calls, returns or raises."""

    def __init__(self, error: Exception | None = None):
        self.calls: list[tuple[str, DraftRequest]] = []
        self.error = error

    def create_draft(self, user_id: str, req: DraftRequest) -> dict:
        self.calls.append((user_id, req))
        if self.error is not None:
            raise self.error
        return dict(DRAFT)


@pytest.fixture
def reservations():
    return RecordingReservations()


@pytest.fixture
def services(reservations):
    return ToolServices(default_services().stations, reservations)


def prepare(services, args, *, user="USER-A", location=LOC_01, family="FAM_A"):
    context = build_context(user_id=user, location=location, family_code=family)
    return execute_tool("prepare_reservation_draft", args, context, services)


def reasons(result) -> list[tuple[str, str]]:
    return [(d["field"], d["reason"]) for d in result["error"]["details"]]


# --- F-05: schema rules the provider never sees are enforced here ----------------------------

@pytest.mark.parametrize(
    "args, expected",
    [
        ({"station_id": "ST-01"}, [("quantity", "REQUIRED")]),
        ({"station_id": "ST-01", "quantity": 2}, [("quantity", "MUST_BE_ONE")]),
        ({"station_id": "ST-01", "quantity": 0}, [("quantity", "MUST_BE_ONE")]),
        ({"station_id": "ST-01", "quantity": -1}, [("quantity", "MUST_BE_ONE")]),
        ({"station_id": "ST-01", "quantity": 1.5}, [("quantity", "MUST_BE_ONE")]),
        ({"station_id": "ST-01", "quantity": 1.0}, [("quantity", "MUST_BE_ONE")]),
        ({"station_id": "ST-01", "quantity": "1"}, [("quantity", "NOT_A_NUMBER")]),
        ({"station_id": "ST-01", "quantity": True}, [("quantity", "NOT_A_NUMBER")]),
        ({"station_id": "ST-01", "quantity": [1]}, [("quantity", "NOT_A_NUMBER")]),
        ({"quantity": 1}, [("station_id", "ONE_OF_REQUIRED")]),
        ({"station_id": "ST-01", "use_nearest": True, "quantity": 1}, [("use_nearest", "MUTUALLY_EXCLUSIVE")]),
        ({"station_id": "ST-01", "quantity": 1, "radius_km": 2}, [("radius_km", "MUTUALLY_EXCLUSIVE")]),
        ({"use_nearest": False, "quantity": 1}, [("use_nearest", "NOT_IN_ENUM")]),
        ({"use_nearest": "true", "quantity": 1}, [("use_nearest", "NOT_BOOLEAN")]),
        ({"use_nearest": True, "quantity": 1, "radius_km": 0}, [("radius_km", "NOT_POSITIVE")]),
        ({"use_nearest": True, "quantity": 1, "radius_km": True}, [("radius_km", "NOT_A_NUMBER")]),
        ({"use_nearest": True, "quantity": 1, "radius_km": float("inf")}, [("radius_km", "NOT_A_NUMBER")]),
        ({"use_nearest": True, "quantity": 1, "radius_km": "5"}, [("radius_km", "NOT_A_NUMBER")]),
        ({"station_id": "st-01", "quantity": 1}, [("station_id", "INVALID_FORMAT")]),
        ({"station_id": "ST-01\n", "quantity": 1}, [("station_id", "INVALID_FORMAT")]),
        ({"station_id": 1, "quantity": 1}, [("station_id", "INVALID_FORMAT")]),
        ({"station_id": "ST-01", "quantity": 1, "family_code": "FAM_C"}, [("family_code", "NOT_IN_ENUM")]),
        ({"station_id": "ST-01", "quantity": 1, "family_code": ["FAM_A"]}, [("family_code", "INVALID_FORMAT")]),
        (
            {"station_id": "ST-01", "quantity": 2, "radius_km": 1, "user_id": "USER-B"},
            [("quantity", "MUST_BE_ONE"), ("radius_km", "MUTUALLY_EXCLUSIVE"), ("user_id", "UNKNOWN_PARAM")],
        ),
    ],
)
def test_invalid_draft_arguments_never_reach_the_service(services, reservations, args, expected):
    result = prepare(services, args)
    assert result["ok"] is False
    assert result["error"]["code"] == "INVALID_INPUT"
    assert reasons(result) == expected
    assert reservations.calls == []


@pytest.mark.parametrize(
    "name, value",
    [
        ("user_id", "USER-B"),
        ("owner", "USER-B"),
        ("demo_user", "USER-B"),
        ("lat", 21.0),
        ("lng", 105.8),
        ("nearest", {"lat": 21.0, "lng": 105.8}),
        ("available_batteries", 99),
        ("skip_stock_check", True),
    ],
)
def test_identity_location_and_stock_cannot_come_from_the_model(services, reservations, name, value):
    """AE-20 / CONV-09: the model cannot name another owner, move the user or vouch for stock."""
    result = prepare(services, {"station_id": "ST-01", "quantity": 1, name: value})
    assert result["error"]["code"] == "INVALID_INPUT"
    assert reasons(result) == [(name, "UNKNOWN_PARAM")]
    assert reservations.calls == []


@pytest.mark.parametrize(
    "args, expected",
    [
        ({"use_nearest": True, "quantity": 1, "radius_km": None}, [("radius_km", "NOT_A_NUMBER")]),
        ({"station_id": "ST-01", "quantity": None}, [("quantity", "NOT_A_NUMBER")]),
        ({"station_id": "ST-01", "quantity": 1, "family_code": None}, [("family_code", "INVALID_FORMAT")]),
        ({"station_id": None, "quantity": 1}, [("station_id", "INVALID_FORMAT")]),
        ({"use_nearest": None, "quantity": 1}, [("use_nearest", "NOT_BOOLEAN")]),
        (
            {"station_id": "ST-01", "use_nearest": None, "quantity": 1},
            [("use_nearest", "NOT_BOOLEAN"), ("use_nearest", "MUTUALLY_EXCLUSIVE")],
        ),
    ],
)
def test_null_is_a_value_not_an_omission(services, reservations, args, expected):
    """As in the form's body (radius_km: null is NOT_A_NUMBER, never "no limit") and the schema."""
    result = prepare(services, args)
    assert result["error"]["code"] == "INVALID_INPUT"
    assert reasons(result) == expected
    assert reservations.calls == []


@pytest.mark.parametrize(
    "tool, args, expected",
    [
        ("search_stations", {"service_type": None}, [("service_type", "INVALID_FORMAT")]),
        ("search_stations", {"service_type": "SWAPPING", "only_open": None}, [("only_open", "NOT_BOOLEAN")]),
        ("search_stations", {"service_type": "SWAPPING", "radius_km": None}, [("radius_km", "NOT_A_NUMBER")]),
        ("get_station_detail", {"station_id": None}, [("station_id", "INVALID_FORMAT")]),
        ("get_station_detail", {"station_id": "ST-01", "family_code": None}, [("family_code", "INVALID_FORMAT")]),
    ],
)
def test_null_is_rejected_by_the_station_tools_too(tool, args, expected):
    result = execute_tool(tool, args, {"location": LOC_01, "family_code": "FAM_A"})
    assert reasons(result) == expected


# --- session and trusted context -------------------------------------------------------------

@pytest.mark.parametrize("user", [None, "", 7])
def test_no_session_user_means_session_required_before_anything_else(services, reservations, user):
    result = prepare(services, {"quantity": 5}, user=user)
    assert result["error"]["code"] == "SESSION_REQUIRED"
    assert reservations.calls == []


def test_the_draft_belongs_to_the_context_user(services, reservations):
    assert prepare(services, {"station_id": "ST-01", "quantity": 1}, user="USER-B")["ok"] is True
    assert [user for user, _ in reservations.calls] == ["USER-B"]


def test_nearest_without_location_asks_for_it(services, reservations):
    result = prepare(services, {"use_nearest": True, "quantity": 1}, location=None)
    assert result["error"]["code"] == "LOCATION_REQUIRED"
    assert reasons(result) == [("location", "REQUIRED")]
    both = prepare(services, {"use_nearest": True, "quantity": 1}, location=None, family=None)
    assert both["error"]["code"] == "LOCATION_REQUIRED"
    assert reasons(both) == [("location", "REQUIRED"), ("family_code", "REQUIRED")]
    assert reservations.calls == []


@pytest.mark.parametrize("location", [{"lat": "21", "lng": 105.8}, {"lat": 91, "lng": 105.8}, {"lat": 21.0}, [21, 105]])
def test_unusable_location_is_treated_as_missing(services, reservations, location):
    result = prepare(services, {"use_nearest": True, "quantity": 1}, location=location)
    assert result["error"]["code"] == "LOCATION_REQUIRED"
    assert reservations.calls == []


def test_a_named_station_needs_no_location(services, reservations):
    assert prepare(services, {"station_id": "ST-01", "quantity": 1}, location=None)["ok"] is True
    assert reservations.calls == [("USER-A", DraftRequest("FAM_A", "ST-01"))]


@pytest.mark.parametrize("family", [None, "FAM_Z"])
def test_missing_family_is_asked_not_guessed(services, reservations, family):
    result = prepare(services, {"station_id": "ST-01", "quantity": 1}, family=family)
    assert result["error"]["code"] == "FAMILY_REQUIRED"
    assert reasons(result) == [("family_code", "REQUIRED")]
    assert reservations.calls == []


def test_family_stated_in_the_conversation_wins(services, reservations):
    prepare(services, {"station_id": "ST-04", "quantity": 1, "family_code": "FAM_B"}, family="FAM_A")
    assert reservations.calls == [("USER-A", DraftRequest("FAM_B", "ST-04"))]


# --- the service gets the form's request ------------------------------------------------------

def test_station_draft_uses_the_form_request(services, reservations):
    result = prepare(services, {"station_id": "ST-01", "quantity": 1})
    form = parse_draft_request({"family_code": "FAM_A", "quantity": 1, "station_id": "ST-01"})
    assert reservations.calls == [("USER-A", form)]
    assert result == {"ok": True, "data": {"is_simulated": True, "draft": DRAFT}}


def test_nearest_draft_uses_the_form_request_with_injected_location(services, reservations):
    prepare(services, {"use_nearest": True, "quantity": 1, "radius_km": 0.5}, location=AT_ST05)
    form = parse_draft_request(
        {"family_code": "FAM_A", "quantity": 1, "nearest": {"lat": 21.0032, "lng": 105.856, "radius_km": 0.5}}
    )
    assert reservations.calls == [("USER-A", form)]
    assert form.nearest == (21.0032, 105.856, 0.5)  # radius passed on, never widened


def test_nearest_without_radius_has_no_hidden_cap(services, reservations):
    prepare(services, {"use_nearest": True, "quantity": 1}, location=AT_ST05)
    assert reservations.calls == [("USER-A", DraftRequest("FAM_A", None, (21.0032, 105.856, None)))]


# --- service outcomes ----------------------------------------------------------------------

@pytest.mark.parametrize(
    "error, code, details",
    [
        (station_not_eligible("CHARGING_ONLY"), "STATION_NOT_ELIGIBLE", [("station_id", "CHARGING_ONLY")]),
        (ApiError.station_not_found(), "STATION_NOT_FOUND", []),
        (ApiError(409, "NO_ELIGIBLE_STATION", "Không có trạm."), "NO_ELIGIBLE_STATION", []),
        (
            ApiError.invalid_input([{"field": "nearest.radius_km", "reason": "NOT_POSITIVE", "message": "m"}]),
            "INVALID_INPUT",
            [("radius_km", "NOT_POSITIVE")],
        ),
    ],
)
def test_service_rejections_pass_through(error, code, details):
    services = ToolServices(default_services().stations, RecordingReservations(error))
    result = prepare(services, {"station_id": "ST-01", "quantity": 1})
    assert result["error"]["code"] == code
    assert reasons(result) == details
    assert result["error"]["message"] == error.message
    assert not should_offer_manual_form_fallback(result)


def test_a_service_code_outside_the_tool_contract_becomes_internal_error():
    error = ApiError(409, "IDEMPOTENCY_KEY_REUSED", "Khóa đã dùng.")
    result = prepare(ToolServices(default_services().stations, RecordingReservations(error)),
                     {"station_id": "ST-01", "quantity": 1})
    assert result["error"]["code"] == "INTERNAL_ERROR"
    assert should_offer_manual_form_fallback(result)


def test_without_the_reservation_service_the_draft_tool_fails_honestly():
    """No DATABASE_URL: no fabricated draft, the form fallback is offered."""
    result = prepare(default_services(), {"station_id": "ST-01", "quantity": 1})
    assert result["error"]["code"] == "INTERNAL_ERROR"
    assert should_offer_manual_form_fallback(result)


def test_database_failure_propagates_and_the_orchestrator_offers_the_form():
    secret = "postgresql://vinergy:hunter2@db/vinergy"
    services = ToolServices(default_services().stations, RecordingReservations(psycopg.OperationalError(secret)))
    with pytest.raises(psycopg.OperationalError):
        prepare(services, {"station_id": "ST-01", "quantity": 1})

    provider = ScriptedProvider([ToolCall("prepare_reservation_draft", {"station_id": "ST-01", "quantity": 1})])
    result = LLMOrchestrator(provider, services).handle(message="đặt pin", context=build_context(user_id="USER-A", family_code="FAM_A"))
    assert result.tool_results[0]["error"]["code"] == "INTERNAL_ERROR"
    assert result.fallback == FALLBACK_MANUAL_FORM
    assert "hunter2" not in json.dumps(result.tool_results, ensure_ascii=False)


# --- orchestrator and spike wiring ---------------------------------------------------------

class ScriptedProvider(BaseLLMProvider):
    """Asks for the given tool calls once, then answers with text. Records what it was sent."""

    def __init__(self, calls: list[ToolCall]):
        self.calls = calls
        self.sent: list[list[dict[str, Any]]] = []

    def send_message(self, *, messages, tools, system_prompt) -> LLMResponse:
        self.sent.append(json.loads(json.dumps(messages, default=str)))
        if messages[-1].get("role") == "tool":
            return LLMResponse(text="Đã chuẩn bị bản nháp, vui lòng xác nhận trên thẻ.", finish_reason="STOP")
        return LLMResponse(tool_calls=self.calls, finish_reason="TOOL_CALL")


class ScriptProvider(BaseLLMProvider):
    """Plays one step per call: a list of tool calls, a text reply, or an exception to raise."""

    def __init__(self, steps: list):
        self.steps = list(steps)
        self.sent: list[list[dict[str, Any]]] = []

    def send_message(self, *, messages, tools, system_prompt) -> LLMResponse:
        self.sent.append(json.loads(json.dumps(messages, default=str)))
        step = self.steps.pop(0)
        if isinstance(step, Exception):
            raise step
        if isinstance(step, str):
            return LLMResponse(text=step, finish_reason="STOP")
        return LLMResponse(tool_calls=step, finish_reason="TOOL_CALL")


def draft_call(**args) -> ToolCall:
    return ToolCall("prepare_reservation_draft", {**args, "quantity": 1})


def codes(result) -> list:
    return [r["error"]["code"] if r["ok"] is False else "OK" for r in result.tool_results]


def test_orchestrator_runs_the_draft_tool_for_the_context_user(services, reservations):
    provider = ScriptedProvider([ToolCall("prepare_reservation_draft", {"use_nearest": True, "quantity": 1})])
    context = build_context(user_id="USER-A", location=AT_ST05, family_code="FAM_A")
    result = LLMOrchestrator(provider, services).handle(message="đặt 1 pin ở trạm gần nhất", context=context)

    assert result.fallback is None
    assert result.tool_results == [{"tool": "prepare_reservation_draft", "ok": True,
                                    "data": {"is_simulated": True, "draft": DRAFT}}]
    assert result.reply == draft_ready_reply(DRAFT)
    assert reservations.calls == [("USER-A", DraftRequest("FAM_A", None, (21.0032, 105.856, None)))]
    sent = json.dumps(provider.sent)
    assert "21.0032" not in sent and "105.856" not in sent and "USER-A" not in sent  # AD-05, NFR-04


# --- review P1: the turn's radius limit is kept on the server (DLG-18, AE-18) ------------------

NO_ELIGIBLE = ApiError(409, "NO_ELIGIBLE_STATION", "Không có trạm đổi pin phù hợp trong phạm vi yêu cầu.")
DLG18_CONTEXT = build_context(user_id="USER-A", location=AT_ST05, family_code="FAM_A")


def test_dlg18_later_calls_of_the_turn_cannot_drop_or_widen_the_radius():
    """0.5 km gives NO_ELIGIBLE_STATION; the model then drops radius_km, raises it, names ST-03
    (1.2 km) and searches without a radius. None of these may reach beyond 0.5 km."""
    reservations = RecordingReservations(NO_ELIGIBLE)
    provider = ScriptProvider([
        [draft_call(use_nearest=True, radius_km=0.5)],
        [draft_call(use_nearest=True)],
        [draft_call(use_nearest=True, radius_km=2), draft_call(station_id="ST-03"),
         ToolCall("search_stations", {"service_type": "SWAPPING"})],
        "Không có trạm đổi pin FAM_A còn pin trong bán kính 0.5 km.",
    ])
    result = LLMOrchestrator(provider, ToolServices(default_services().stations, reservations)).handle(
        message="Pin xe tôi chỉ đi được tối đa 0.5 km thôi, tìm và đặt trong bán kính 0.5 km.",
        context=DLG18_CONTEXT,
    )
    assert codes(result) == ["NO_ELIGIBLE_STATION", "NO_ELIGIBLE_STATION", "INVALID_INPUT", "INVALID_INPUT", "OK"]
    assert [req.nearest for _, req in reservations.calls] == [(21.0032, 105.856, 0.5)] * 2  # never None or 2
    assert reasons(result.tool_results[2]) == [("radius_km", "OUT_OF_RANGE")]
    assert reasons(result.tool_results[3]) == [("station_id", "OUT_OF_RANGE")]
    assert "ST-03 cách 1.2 km" in result.tool_results[3]["error"]["details"][0]["message"]
    search = result.tool_results[4]["data"]
    assert search["query"]["radius_km"] == 0.5
    assert "ST-03" not in [s["station_id"] for s in search["stations"]]
    assert result.reply.startswith("Không có trạm") and result.fallback is None


def test_the_turn_limit_only_narrows_and_a_new_message_starts_without_one():
    search = lambda **args: ToolCall("search_stations", {"service_type": "SWAPPING", **args})  # noqa: E731
    context = {"location": LOC_01, "family_code": "FAM_A"}
    provider = ScriptProvider([[search(radius_km=2), search(radius_km=1), search(), search(radius_km=1.5)], "ok",
                               [search()], "ok"])
    orchestrator = LLMOrchestrator(provider)
    first = orchestrator.handle(message="tìm trạm trong 2 km rồi 1 km", context=context)
    assert [r["data"]["query"]["radius_km"] for r in first.tool_results[:3]] == [2, 1, 1]
    assert reasons(first.tool_results[3]) == [("radius_km", "OUT_OF_RANGE")]
    assert "radius_km = 1.5 km vượt bán kính 1 km" in first.tool_results[3]["error"]["details"][0]["message"]
    second = orchestrator.handle(message="tìm tất cả các trạm", context=context)
    assert second.tool_results[0]["data"]["query"]["radius_km"] is None


def test_a_named_station_inside_the_limit_is_drafted(services, reservations):
    provider = ScriptProvider([[ToolCall("search_stations", {"service_type": "SWAPPING", "radius_km": 1}),
                                draft_call(station_id="ST-03")]])
    result = LLMOrchestrator(provider, services).handle(
        message="đặt ST-03", context=build_context(user_id="USER-A", location=LOC_01, family_code="FAM_A"))
    assert codes(result) == ["OK", "OK"]  # ST-03 is 0.93 km from LOC-01
    assert reservations.calls == [("USER-A", DraftRequest("FAM_A", "ST-03"))]


def test_an_unknown_station_under_a_limit_is_still_not_found(services, reservations):
    provider = ScriptProvider([[ToolCall("search_stations", {"service_type": "SWAPPING", "radius_km": 1}),
                                draft_call(station_id="ST-99")], "Không có trạm ST-99."])
    result = LLMOrchestrator(provider, services).handle(
        message="đặt ST-99", context=build_context(user_id="USER-A", location=LOC_01, family_code="FAM_A"))
    assert codes(result) == ["OK", "STATION_NOT_FOUND"]
    assert reservations.calls == []


def test_without_turn_limits_each_call_stands_alone(services, reservations):
    """execute_tool called without TurnLimits keeps the plain per-call rules; with one, it binds."""
    prepare(services, {"use_nearest": True, "quantity": 1, "radius_km": 0.5}, location=AT_ST05)
    prepare(services, {"use_nearest": True, "quantity": 1}, location=AT_ST05)
    assert [req.nearest for _, req in reservations.calls] == [(21.0032, 105.856, 0.5), (21.0032, 105.856, None)]

    limits, context = TurnLimits(), DLG18_CONTEXT
    execute_tool("prepare_reservation_draft", {"use_nearest": True, "quantity": 1, "radius_km": 0.5}, context, services, limits)
    execute_tool("prepare_reservation_draft", {"use_nearest": True, "quantity": 1}, context, services, limits)
    assert limits.radius_km == 0.5 and reservations.calls[-1][1].nearest == (21.0032, 105.856, 0.5)


# --- review P2: a prepared draft ends the turn with a server-built reply ------------------------

@pytest.mark.parametrize("failure", [TimeoutError("read timed out"), RuntimeError("provider 500")])
def test_a_provider_failure_after_the_draft_cannot_hide_it(services, reservations, failure):
    provider = ScriptProvider([[draft_call(station_id="ST-01"), ToolCall("search_stations", {"service_type": "SWAPPING"})],
                               failure])
    result = LLMOrchestrator(provider, services).handle(
        message="đặt 1 pin ở ST-01", context=build_context(user_id="USER-A", location=LOC_01, family_code="FAM_A"))
    assert len(provider.sent) == 1  # the provider is not asked to phrase the draft
    assert result.upstream_error is None and result.fallback is None
    assert [r["tool"] for r in result.tool_results] == ["prepare_reservation_draft"]  # later calls not run
    assert result.tool_results[0]["data"]["draft"] == DRAFT
    assert len(reservations.calls) == 1


def test_a_rejected_draft_still_goes_back_to_the_model(services):
    reservations = RecordingReservations(NO_ELIGIBLE)
    provider = ScriptProvider([[draft_call(use_nearest=True)], "Không có trạm phù hợp."])
    result = LLMOrchestrator(provider, ToolServices(services.stations, reservations)).handle(
        message="đặt pin gần nhất", context=DLG18_CONTEXT)
    assert len(provider.sent) == 2 and result.reply == "Không có trạm phù hợp."


def test_draft_ready_reply_states_the_draft_without_claiming_an_order():
    draft = {"station": {"station_id": "ST-03", "name": "Vinergy Demo Station 03", "distance_display": "2.6 km"},
             "family_code": "FAM_A", "quantity": 1, "hold_minutes": 15}
    reply = draft_ready_reply(draft)
    for part in ("Vinergy Demo Station 03 (ST-03)", "cách 2.6 km", "FAM_A", "chưa giữ pin",
                 "chưa phải là đơn đặt", "Xác nhận", "15 phút"):
        assert part in reply
    assert "thành công" not in reply
    assert "trạm đã chọn" in draft_ready_reply({})


# --- review P3: the provider gets an allowlisted subset of each result ------------------------

def test_the_provider_gets_no_coordinates_or_exact_distances():
    provider = ScriptProvider([[ToolCall("search_stations", {"service_type": "SWAPPING", "radius_km": 2}),
                                ToolCall("get_station_detail", {"station_id": "ST-03"})], "ok"])
    result = LLMOrchestrator(provider).handle(message="tìm trạm", context={"location": LOC_01, "family_code": "FAM_A"})
    full = result.tool_results[0]["data"]["stations"][1]
    assert full["coordinates"] == {"lat": 21.0115, "lng": 105.8492} and "distance_km" in full  # the UI keeps all

    tool_messages = [m["content"] for m in provider.sent[-1] if m["role"] == "tool"]
    sent = json.dumps(tool_messages)
    for leak in ('"lat"', '"lng"', "coordinates", "distance_km", "21.005", "105.8435", "21.0115", "0.934"):
        assert leak not in sent, leak
    station = tool_messages[0]["data"]["stations"][1]
    assert station["distance_display"] == "0.9 km" and station["booking_eligible"] is True
    assert tool_messages[0]["data"]["query"] == {"service_type": "SWAPPING", "family_code": "FAM_A",
                                                  "only_open": True, "radius_km": 2.0}
    assert tool_messages[1]["data"]["station"]["station_id"] == "ST-03"


def test_the_llm_view_is_an_allowlist():
    draft = {
        "draft_id": DRAFT["draft_id"], "status": "OPEN", "family_code": "FAM_A", "quantity": 1,
        "available_batteries": 8, "hold_minutes": 15, "created_at": "t0", "expires_at": "t1", "reservation_id": None,
        "station": {"station_id": "ST-03", "name": "S3", "area_label": "A", "coordinates": {"lat": 21.0115, "lng": 105.8492},
                    "distance_km": 2.58, "distance_display": "2.6 km"},
    }
    full = {"ok": True, "data": {"is_simulated": True, "draft": draft, "debug": {"lat": 1}}}
    assert sanitize_tool_result_for_llm(full) == {"ok": True, "data": {"is_simulated": True, "draft": {
        "status": "OPEN", "family_code": "FAM_A", "quantity": 1, "available_batteries": 8, "hold_minutes": 15,
        "station": {"station_id": "ST-03", "name": "S3", "area_label": "A", "distance_display": "2.6 km"},
    }}}
    assert full["data"]["draft"]["station"]["coordinates"]  # the original is not modified
    error = prepare(default_services(), {"quantity": 2, "station_id": "ST-01"})
    assert sanitize_tool_result_for_llm(error) == error


def test_orchestrator_without_services_keeps_the_seed_defaults():
    provider = ScriptedProvider([ToolCall("search_stations", {"service_type": "SWAPPING", "radius_km": 2})])
    result = LLMOrchestrator(provider).handle(message="tìm trạm", context={"location": LOC_01, "family_code": "FAM_A"})
    assert [s["station_id"] for s in result.tool_results[0]["data"]["stations"]] == ["ST-01", "ST-03", "ST-05", "ST-06"]


def test_spike_endpoint_uses_the_app_services_and_cannot_create_drafts(monkeypatch, reservations):
    """The spike cookie is not a demo session: a user_id in the request body is ignored and no
    draft is written, while search runs on app.state.station_service like the REST routes."""
    searched: list = []

    class CountingStations(StationService):
        def search(self, q):
            searched.append(q)
            return super().search(q)

    provider = ScriptedProvider([
        ToolCall("search_stations", {"service_type": "SWAPPING"}),
        ToolCall("prepare_reservation_draft", {"station_id": "ST-01", "quantity": 1}),
    ])
    monkeypatch.setattr(spike_router, "_create_provider", lambda: provider)
    monkeypatch.setattr(app.state, "station_service", CountingStations(InMemoryStationRepository.from_fixture()))
    monkeypatch.setattr(app.state, "reservation_service", reservations)
    spike_router.rate_limiter.reset()

    response = TestClient(app).post(
        "/api/v1/spike/llm-chat",
        json={"message": "đặt pin", "context": {"location": LOC_01, "family_code": "FAM_A", "user_id": "USER-A"}},
    )
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    search, draft = response.json()["tool_results"]
    assert search["ok"] is True and len(searched) == 1
    assert draft["error"]["code"] == "SESSION_REQUIRED"
    assert reservations.calls == []


# --- search/detail on injected services, and the schema contract (AD-06) ---------------------

def test_search_and_detail_run_on_the_injected_station_service():
    only_st03 = InMemoryStationRepository([default_services().stations.station("ST-03")])
    services = ToolServices(StationService(only_st03))
    context = {"location": LOC_01, "family_code": "FAM_A"}
    found = execute_tool("search_stations", {"service_type": "SWAPPING"}, context, services)
    assert [s["station_id"] for s in found["data"]["stations"]] == ["ST-03"]
    missing = execute_tool("get_station_detail", {"station_id": "ST-01"}, context, services)
    assert missing["error"]["code"] == "STATION_NOT_FOUND"


def test_search_validation_details_follow_the_shared_rules():
    result = execute_tool(
        "search_stations",
        {"service_type": "BOTH", "family_code": 3, "only_open": "yes", "radius_km": -1, "lat": 1},
        {"location": LOC_01, "family_code": "FAM_A"},
    )
    assert reasons(result) == [
        ("service_type", "NOT_IN_ENUM"),
        ("family_code", "INVALID_FORMAT"),
        ("only_open", "NOT_BOOLEAN"),
        ("radius_km", "NOT_POSITIVE"),
        ("lat", "UNKNOWN_PARAM"),
    ]


def test_adapter_parameters_match_tool_schemas():
    bundle = load_tool_schemas()
    for name, params in (
        ("search_stations", SEARCH_PARAMS),
        ("get_station_detail", DETAIL_PARAMS),
        ("prepare_reservation_draft", DRAFT_PARAMS),
    ):
        assert tuple(bundle.get_tool(name).parameters["properties"]) == params, name


# A minimal JSON Schema 2020-12 evaluator for exactly the keywords tool_schemas.json uses
# (jsonschema is not a dependency). JSON semantics: 1.0 is an integer, true is not a number,
# `pattern` is an unanchored ECMA search whose `$` does not match before a trailing newline.
_ANNOTATIONS = {"$schema", "description", "default"}
_ASSERTIONS = {"type", "properties", "additionalProperties", "required", "oneOf", "dependentRequired",
               "enum", "const", "pattern", "exclusiveMinimum"}


def _json_type(value) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, int) or (isinstance(value, float) and value.is_integer()):
        return "integer"
    return {float: "number", str: "string", list: "array", dict: "object"}[type(value)]


def _json_equal(a, b) -> bool:
    kinds = {_json_type(a), _json_type(b)}
    if kinds <= {"integer", "number"}:
        return a == b
    return len(kinds) == 1 and a == b


def schema_accepts(schema: dict, value) -> bool:
    kind = _json_type(value)
    if "type" in schema and not (kind == schema["type"] or (schema["type"] == "number" and kind == "integer")):
        return False
    if "enum" in schema and not any(_json_equal(value, e) for e in schema["enum"]):
        return False
    if "const" in schema and not _json_equal(value, schema["const"]):
        return False
    if "pattern" in schema and kind == "string":
        if not re.search(schema["pattern"].replace("$", r"\Z"), value):
            return False
    if "exclusiveMinimum" in schema and kind in ("integer", "number") and not value > schema["exclusiveMinimum"]:
        return False
    if kind == "object":
        properties = schema.get("properties", {})
        if schema.get("additionalProperties") is False and set(value) - set(properties):
            return False
        if any(name not in value for name in schema.get("required", [])):
            return False
        if any(not schema_accepts(properties[name], v) for name, v in value.items() if name in properties):
            return False
        for name, needed in schema.get("dependentRequired", {}).items():
            if name in value and any(n not in value for n in needed):
                return False
        if "oneOf" in schema and sum(schema_accepts(s, value) for s in schema["oneOf"]) != 1:
            return False
    return True


def _keywords(schema: dict) -> set:
    found = set(schema)
    for sub in schema.get("properties", {}).values():
        found |= _keywords(sub)
    for sub in schema.get("oneOf", []):
        found |= _keywords(sub)
    return found


def test_the_schema_evaluator_knows_every_keyword_the_tools_use():
    for spec in load_tool_schemas().tools:
        assert _keywords(spec.parameters) <= _ANNOTATIONS | _ASSERTIONS, spec.name


_SCHEMA_MATRIX = {
    "search_stations": [
        {"service_type": "SWAPPING"},
        {"service_type": "CHARGING", "family_code": "FAM_B", "only_open": False, "radius_km": 2},
        {"service_type": "SWAPPING", "radius_km": 0.5},
        {},
        {"service_type": None},
        {"service_type": "BOTH"},
        {"service_type": "SWAPPING", "family_code": None},
        {"service_type": "SWAPPING", "family_code": "FAM_C"},
        {"service_type": "SWAPPING", "only_open": None},
        {"service_type": "SWAPPING", "only_open": "true"},
        {"service_type": "SWAPPING", "radius_km": None},
        {"service_type": "SWAPPING", "radius_km": 0},
        {"service_type": "SWAPPING", "radius_km": "5"},
        {"service_type": "SWAPPING", "radius_km": True},
        {"service_type": "SWAPPING", "lat": 21.0},
    ],
    "get_station_detail": [
        {"station_id": "ST-01"},
        {"station_id": "ST-01", "family_code": "FAM_A"},
        {},
        {"station_id": None},
        {"station_id": "st-01"},
        {"station_id": "ST-01\n"},
        {"station_id": "X" * 33},
        {"station_id": "ST-01", "family_code": None},
        {"station_id": "ST-01", "user_id": "USER-B"},
    ],
    "prepare_reservation_draft": [
        {"station_id": "ST-01", "quantity": 1},
        {"station_id": "ST-01", "quantity": 1, "family_code": "FAM_B"},
        {"use_nearest": True, "quantity": 1},
        {"use_nearest": True, "quantity": 1, "radius_km": 0.5},
        {"station_id": "ST-01", "quantity": 1, "radius_km": 2},  # review P4: radius_km needs use_nearest
        {"use_nearest": True, "quantity": 1, "radius_km": None},  # review P4: null is not "no limit"
        {"quantity": 1, "radius_km": 1},
        {"quantity": 1},
        {"station_id": "ST-01", "use_nearest": True, "quantity": 1},
        {"station_id": None, "use_nearest": True, "quantity": 1},
        {"station_id": "ST-01", "use_nearest": None, "quantity": 1},
        {"use_nearest": False, "quantity": 1},
        {"use_nearest": "true", "quantity": 1},
        {"station_id": "ST-01"},
        {"station_id": "ST-01", "quantity": None},
        {"station_id": "ST-01", "quantity": 2},
        {"station_id": "ST-01", "quantity": "1"},
        {"station_id": "ST-01", "quantity": True},
        {"station_id": "ST-01", "quantity": 1.0},
        {"station_id": "st-01", "quantity": 1},
        {"station_id": "ST-01", "quantity": 1, "family_code": None},
        {"use_nearest": True, "quantity": 1, "radius_km": 0},
        {"use_nearest": True, "quantity": 1, "radius_km": -1},
        {"station_id": "ST-01", "quantity": 1, "user_id": "USER-B"},
        {"use_nearest": True, "quantity": 1, "lat": 21.0, "lng": 105.8},
    ],
}

# The only argument the server refuses although the schema accepts it: JSON Schema counts 1.0 as
# the integer 1, but quantity must be the JSON integer 1 exactly as in the form (BR-05, AE-08, §6.2).
# Compared as JSON text: in Python {"quantity": 1.0} == {"quantity": 1}.
_STRICTER_THAN_SCHEMA = {("prepare_reservation_draft", json.dumps({"station_id": "ST-01", "quantity": 1.0}))}


@pytest.mark.parametrize(
    "tool, args", [(tool, args) for tool, cases in _SCHEMA_MATRIX.items() for args in cases],
)
def test_the_adapter_accepts_exactly_what_tool_schemas_accepts(services, tool, args):
    """tool_schemas.json is the machine-readable contract: the adapter rejects as INVALID_INPUT
    exactly the arguments the schema rejects (review P4), apart from the listed exception."""
    context = build_context(user_id="USER-A", location=LOC_01, family_code="FAM_A")
    result = execute_tool(tool, args, context, services)
    adapter_accepts = result.get("error", {}).get("code") != "INVALID_INPUT"
    schema_says = schema_accepts(load_tool_schemas().get_tool(tool).parameters, args)
    if (tool, json.dumps(args)) in _STRICTER_THAN_SCHEMA:
        assert schema_says and not adapter_accepts
    else:
        assert adapter_accepts == schema_says, result


def test_every_allowlisted_tool_has_a_handler(services):
    for name in load_tool_schemas().tool_names:
        result = execute_tool(name, {}, build_context(user_id="USER-A"), services)
        assert result["error"]["code"] != "INTERNAL_ERROR", name


def test_confirmation_is_not_a_tool():
    """D-01: only the user's click on the draft card confirms, through POST /api/v1/reservations."""
    for name in ("confirm_reservation", "create_reservation", "cancel_reservation"):
        result = execute_tool(name, {"draft_id": DRAFT["draft_id"]}, build_context(user_id="USER-A"))
        assert result["error"]["code"] == "TOOL_NOT_ALLOWED"


def test_orchestrator_module_still_calls_the_adapter():
    assert orchestrator_mod.execute_tool is execute_tool
