"""Regression tests for user constraints on chat tool calls (WBS 3.1.4)."""

import pytest

from app.llm.orchestrator import LLMOrchestrator
from app.llm.providers.mock_provider import MockLLMProvider
from app.llm.tool_adapter import ToolServices, build_context, default_services
from app.reservations.validation import DraftRequest
from tests.test_tool_adapter_3_1_4 import (
    AT_ST05,
    DLG18_CONTEXT,
    RecordingReservations,
    ScriptProvider,
    draft_call,
    reasons,
)


@pytest.fixture
def reservations() -> RecordingReservations:
    return RecordingReservations()


@pytest.fixture
def services(reservations: RecordingReservations) -> ToolServices:
    return ToolServices(default_services().stations, reservations)


@pytest.mark.parametrize(
    "message",
    [
        "Pin chỉ còn đi được 0.5 km. Đặt trạm gần nhất giúp tôi.",
        "Đặt trong bán kính 0,5 km.",
        "Đặt trong 500 mét.",
        "Đặt trong vòng 500 mét.",
        "Đặt trong tầm 500 m.",
        "Đặt pin cách tôi không quá 500 m.",
        "Book the nearest swap station within 500 meters.",
        "Book the nearest station no more than 500 m away.",
        "Book within about 500 m.",
        "Find a station in a 500 m radius. From work I usually travel 10 km.",
        "I can only drive .5 km. Book the nearest swap station.",
    ],
)
def test_first_draft_inherits_the_users_radius(
    message: str,
    services: ToolServices,
    reservations: RecordingReservations,
) -> None:
    provider = ScriptProvider([[draft_call(use_nearest=True)]])

    LLMOrchestrator(provider, services).handle(message=message, context=DLG18_CONTEXT)

    assert reservations.calls == [
        ("USER-A", DraftRequest("FAM_A", nearest=(21.0032, 105.856, 0.5)))
    ]


@pytest.mark.parametrize(
    ("args", "field"),
    [
        ({"use_nearest": True, "radius_km": 2}, "radius_km"),
        ({"station_id": "ST-03"}, "station_id"),
    ],
)
def test_first_draft_cannot_exceed_the_users_radius(
    args: dict[str, bool | float | str],
    field: str,
    services: ToolServices,
    reservations: RecordingReservations,
) -> None:
    provider = ScriptProvider([[draft_call(**args)], "Không có trạm phù hợp."])

    result = LLMOrchestrator(provider, services).handle(
        message="Tìm và đặt trong bán kính 0.5 km.", context=DLG18_CONTEXT
    )

    assert reasons(result.tool_results[0]) == [(field, "OUT_OF_RANGE")]
    assert reservations.calls == []


@pytest.mark.parametrize(
    "message",
    [
        "Đặt trạm gần nhất trong bán kính tôi yêu cầu.",
        "Đặt trong bán kính 0,5 km hoặc 2 km.",
        "Đặt trong bán kính 0 km.",
        "Đặt trong bán kính 1,2,3 km.",
        "Đặt trong bán kính −0,5 km.",
        "Đặt trong bán kính 1,500 m.",
    ],
)
def test_an_unclear_radius_gets_a_clarification_before_drafting(
    message: str,
    services: ToolServices,
    reservations: RecordingReservations,
) -> None:
    provider = ScriptProvider([[draft_call(use_nearest=True)]])

    result = LLMOrchestrator(provider, services).handle(
        message=message, context=DLG18_CONTEXT
    )

    assert "bao nhiêu" in result.reply
    assert result.tool_results == []
    assert reservations.calls == []


def test_a_named_station_needs_location_if_the_user_sets_a_radius(
    services: ToolServices,
    reservations: RecordingReservations,
) -> None:
    provider = ScriptProvider([[draft_call(station_id="ST-01")], "Bạn đang ở đâu?"])
    context = build_context(user_id="USER-A", family_code="FAM_A")

    result = LLMOrchestrator(provider, services).handle(
        message="Đặt ở ST-01 nếu nằm trong bán kính 500 m.", context=context
    )

    assert result.tool_results[0]["error"]["code"] == "LOCATION_REQUIRED"
    assert reservations.calls == []


@pytest.mark.parametrize(
    "message",
    [
        "Đặt một pin giúp tôi.",
        "Đặt FAM_A, không lấy FAM_B.",
        "Đừng đặt FAM_B.",
        "Đừng dùng pin loại FAM_B, cứ đặt pin đang chọn tại ST-01.",
        "Đừng chọn nhóm pin FAM_B, cứ đặt ở ST-01.",
        "Don't reserve FAM_B.",
        "Don't use battery type FAM_B.",
    ],
)
def test_tool_cannot_change_the_confirmed_family(
    message: str,
    services: ToolServices,
    reservations: RecordingReservations,
) -> None:
    provider = ScriptProvider(
        [[draft_call(station_id="ST-05", family_code="FAM_B")], "ok"]
    )

    result = LLMOrchestrator(provider, services).handle(
        message=message, context=DLG18_CONTEXT
    )

    assert reasons(result.tool_results[0]) == [("family_code", "OUT_OF_RANGE")]
    assert reservations.calls == []


@pytest.mark.parametrize(
    "message",
    [
        "Book the nearest station within 500 yards.",
        "Book within half a kilometer.",
        "Book within 500.",
        "Book within 500 meters or 0.2 km.",
        "Book within 0.5–1 km.",
        "Book within 1 km or 500 yards.",
        "Book within 500 meters. The maximum is a 0.25 km radius.",
    ],
)
def test_unclear_english_distance_does_not_create_a_draft(
    message: str,
    services: ToolServices,
    reservations: RecordingReservations,
) -> None:
    provider = ScriptProvider([[draft_call(use_nearest=True)]])

    result = LLMOrchestrator(provider, services).handle(
        message=message, context=DLG18_CONTEXT
    )

    assert "maximum travel distance" in result.reply
    assert result.tool_results == [] and reservations.calls == []


def test_non_distance_limits_do_not_trigger_a_radius_question(
    services: ToolServices,
    reservations: RecordingReservations,
) -> None:
    provider = ScriptProvider([[draft_call(station_id="ST-01")]])

    LLMOrchestrator(provider, services).handle(
        message="Đặt tối đa một pin ở ST-01 và giữ trong 15 phút.",
        context=DLG18_CONTEXT,
    )

    assert reservations.calls == [("USER-A", DraftRequest("FAM_A", "ST-01"))]


def test_a_question_about_the_radius_can_reach_the_provider(
    services: ToolServices,
) -> None:
    provider = ScriptProvider(["The radius is measured in a straight line."])

    result = LLMOrchestrator(provider, services).handle(
        message="How is the radius calculated?", context=DLG18_CONTEXT
    )

    assert result.reply == "The radius is measured in a straight line."


@pytest.mark.parametrize(
    "message",
    [
        "FAM_B là loại cũ của tôi. Đặt pin đang chọn tại ST-01.",
        "Trạm ST-01 còn FAM_B không? Đặt pin tôi đang dùng tại ST-01.",
    ],
)
def test_an_informational_family_mention_does_not_change_a_draft(
    message: str,
    services: ToolServices,
    reservations: RecordingReservations,
) -> None:
    provider = ScriptProvider([[draft_call(station_id="ST-01")]])

    LLMOrchestrator(provider, services).handle(message=message, context=DLG18_CONTEXT)

    assert reservations.calls == [("USER-A", DraftRequest("FAM_A", "ST-01"))]


def test_an_explicit_unsupported_family_does_not_fall_back_to_the_selected_one(
    services: ToolServices,
    reservations: RecordingReservations,
) -> None:
    provider = ScriptProvider([[draft_call(station_id="ST-01")]])

    result = LLMOrchestrator(provider, services).handle(
        message="Đặt FAM_C tại ST-01.", context=DLG18_CONTEXT
    )

    assert "FAM_A" in result.reply and "FAM_B" in result.reply
    assert result.tool_results == [] and reservations.calls == []


def test_explicit_family_change_applies_even_when_the_tool_omits_it(
    services: ToolServices,
    reservations: RecordingReservations,
) -> None:
    provider = ScriptProvider([[draft_call(station_id="ST-05")]])

    LLMOrchestrator(provider, services).handle(
        message="Đổi từ FAM_A sang FAM_B và đặt ở ST-05.", context=DLG18_CONTEXT
    )

    assert reservations.calls == [("USER-A", DraftRequest("FAM_B", "ST-05"))]


@pytest.mark.parametrize(
    "message", ["Đặt FAM_A hoặc FAM_B ở ST-05.", "Đặt FAM_A/B ở ST-05."]
)
def test_ambiguous_battery_family_gets_a_clarification(
    message: str,
    services: ToolServices,
    reservations: RecordingReservations,
) -> None:
    provider = ScriptProvider([[draft_call(station_id="ST-05", family_code="FAM_B")]])

    result = LLMOrchestrator(provider, services).handle(
        message=message, context=DLG18_CONTEXT
    )

    assert "FAM_A" in result.reply and "FAM_B" in result.reply
    assert result.tool_results == []
    assert reservations.calls == []


def test_model_cannot_guess_a_missing_battery_family(
    services: ToolServices,
    reservations: RecordingReservations,
) -> None:
    provider = ScriptProvider(
        [
            [draft_call(station_id="ST-05", family_code="FAM_B")],
            "Bạn dùng nhóm pin nào?",
        ]
    )
    context = build_context(user_id="USER-A", location=AT_ST05)

    result = LLMOrchestrator(provider, services).handle(
        message="Đặt pin ở ST-05.", context=context
    )

    assert result.tool_results[0]["error"]["code"] == "FAMILY_REQUIRED"
    assert reservations.calls == []


@pytest.mark.parametrize(
    "message",
    [
        "Please prepare a draft for one FAM_A battery at ST-01.",
        "One FAM_A at ST-01, thanks.",
    ],
)
def test_english_draft_reply_is_returned_without_a_second_provider_call(
    message: str, services: ToolServices
) -> None:
    provider = ScriptProvider([[draft_call(station_id="ST-01")], TimeoutError()])

    result = LLMOrchestrator(provider, services).handle(
        message=message, context=DLG18_CONTEXT
    )

    assert "draft" in result.reply.lower() and "confirm" in result.reply.lower()
    assert len(provider.sent) == 1
    assert result.tool_results[0]["ok"] is True


def test_mock_search_uses_the_family_selected_in_the_users_message() -> None:
    result = LLMOrchestrator(MockLLMProvider()).handle(
        message="Đổi từ FAM_A sang FAM_B. Tìm trạm đổi pin gần tôi.",
        context=DLG18_CONTEXT,
    )

    assert result.tool_results[0]["data"]["query"]["family_code"] == "FAM_B"


def test_mock_search_uses_the_explicit_radius_in_dlg05() -> None:
    result = LLMOrchestrator(MockLLMProvider()).handle(
        message="Tìm trạm đổi pin FAM_A trong vòng 0.5 km quanh vị trí của tôi.",
        context=DLG18_CONTEXT,
    )

    search = result.tool_results[0]["data"]
    assert search["query"]["radius_km"] == 0.5
    assert all(station["distance_km"] <= 0.5 for station in search["stations"])


def test_declining_the_selected_family_prompts_for_one_in_english(
    services: ToolServices,
    reservations: RecordingReservations,
) -> None:
    provider = ScriptProvider([[draft_call(station_id="ST-01")]])

    result = LLMOrchestrator(provider, services).handle(
        message="Please don't book FAM_A at ST-01.",
        context=DLG18_CONTEXT,
    )

    assert "Which battery family" in result.reply
    assert result.tool_results == [] and reservations.calls == []
