"""Sprint 3: shared tools, authenticated chat and booking safety."""

from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from app.errors import ApiError
from app.llm.orchestrator import LLMOrchestrator
from app.llm.providers.base import LLMResponse, ToolCall
from app.llm.tool_adapter import ToolServices, execute_tool
from app.main import app


def test_search_uses_injected_station_service():
    stations = Mock()
    stations.search.return_value = {
        "is_simulated": True,
        "total": 0,
        "stations": [],
        "query": {},
    }
    result = execute_tool(
        "search_stations",
        {"service_type": "SWAPPING"},
        {"location": {"lat": 21.005, "lng": 105.8435}, "family_code": "FAM_A"},
        services=ToolServices(stations),
    )
    assert result["ok"] and result["data"]["total"] == 0
    assert stations.search.call_args.args[0].lat == 21.005


def test_draft_is_bound_to_server_user_and_cannot_confirm():
    reservations = Mock()
    reservations.create_draft.return_value = {"draft_id": "draft", "quantity": 1}
    context = {
        "user_id": "USER-A",
        "family_code": "FAM_A",
        "location": {"lat": 21.005, "lng": 105.8435},
    }
    result = execute_tool(
        "prepare_reservation_draft",
        {"quantity": 1, "use_nearest": True, "radius_km": 0.5},
        context,
        services=ToolServices(Mock(), reservations),
    )
    assert result["ok"] and result["data"]["draft"]["draft_id"] == "draft"
    user, request = reservations.create_draft.call_args.args
    assert user == "USER-A" and request.nearest == (21.005, 105.8435, 0.5)
    assert (
        execute_tool(
            "confirm_reservation",
            {},
            context,
            services=ToolServices(Mock(), reservations),
        )["error"]["code"]
        == "TOOL_NOT_ALLOWED"
    )
    for args in (
        {"quantity": True, "use_nearest": True},
        {"quantity": 1, "use_nearest": True, "user_id": "USER-B"},
        {"quantity": 1, "station_id": "ST-01", "radius_km": 1},
    ):
        assert not execute_tool(
            "prepare_reservation_draft",
            args,
            context,
            services=ToolServices(Mock(), reservations),
        )["ok"]
    assert reservations.create_draft.call_count == 1


def test_versioned_prompt_and_draft_response_never_claims_booking():
    provider = Mock()
    provider.send_message.side_effect = [
        LLMResponse(
            tool_calls=[
                ToolCall(
                    "prepare_reservation_draft", {"quantity": 1, "station_id": "ST-01"}
                )
            ]
        ),
        LLMResponse(text="Đã đặt pin thành công!"),
    ]
    reservations = Mock()
    reservations.create_draft.return_value = {
        "draft_id": "draft",
        "quantity": 1,
        "station": {"station_id": "ST-01", "name": "Demo"},
        "family_code": "FAM_A",
        "hold_minutes": 15,
        "expires_at": "2030-01-01T00:00:00Z",
    }
    result = LLMOrchestrator(
        provider, ToolServices(Mock(), reservations), use_versioned_prompt=True
    ).handle(
        message="đặt một pin ST-01",
        context={"user_id": "USER-A", "family_code": "FAM_A"},
    )
    assert result.tool_results[0]["ok"]
    assert "chưa" in result.reply.lower()
    assert "đã đặt pin thành công" not in result.reply.lower()
    assert "KHÔNG" in provider.send_message.call_args_list[0].kwargs["system_prompt"]


def test_chat_requires_session_and_csrf(monkeypatch):
    class Guard:
        from app.reservations.config import ReservationSettings

        settings = ReservationSettings(expiry_worker_enabled=False)

        def authenticate(self, sid):
            if not sid:
                raise ApiError(401, "SESSION_REQUIRED", "login")
            return "USER-A"

        def check_csrf(self, sid, token):
            if token != "valid":
                raise ApiError(403, "CSRF_INVALID", "csrf")

    monkeypatch.setattr(app.state, "reservation_service", Guard())
    with TestClient(app) as client:
        payload = {
            "message": "tìm trạm",
            "context": {"location": None, "family_code": None},
        }
        assert client.post("/api/v1/chat", json=payload).status_code == 401
        client.cookies.set("vinergy_sid", "sid")
        assert client.post("/api/v1/chat", json=payload).status_code == 403


def test_mock_provider_requests_a_draft_for_booking():
    from app.llm.providers.mock_provider import MockLLMProvider

    provider = MockLLMProvider()
    res = provider.send_message(
        messages=[{"role": "user", "content": "Đặt giúp tôi 1 pin ở trạm gần nhất"}],
        tools=[],
        system_prompt="",
    )
    assert res.tool_calls[0].name == "prepare_reservation_draft"
    assert res.tool_calls[0].args == {"quantity": 1, "use_nearest": True}


def test_chat_rejects_bad_context_before_provider(monkeypatch):
    from app.llm.chat_router import parse_chat_request

    for location in (
        {"lat": True, "lng": 1},
        {"lat": float("inf"), "lng": 1},
        {"lat": 10**400, "lng": 1},
    ):
        with pytest.raises(ApiError):
            parse_chat_request(
                {
                    "message": "hello",
                    "context": {"location": location, "family_code": "FAM_A"},
                }
            )
    with pytest.raises(ApiError):
        parse_chat_request(
            {
                "message": "hello",
                "context": {"location": None, "family_code": None, "user_id": "USER-B"},
            }
        )


def test_provider_cannot_claim_success_without_an_order():
    provider = Mock()
    provider.send_message.return_value = LLMResponse(
        text="Đã đặt pin thành công, mã đơn XYZ"
    )
    result = LLMOrchestrator(provider, use_versioned_prompt=True).handle(
        message="hãy đặt pin", context={}
    )
    assert "thành công" not in result.reply.lower()
    assert not result.tool_results


def test_duplicate_draft_calls_are_not_executed():
    provider = Mock()
    provider.send_message.return_value = LLMResponse(
        tool_calls=[
            ToolCall(
                "prepare_reservation_draft", {"quantity": 1, "station_id": "ST-01"}
            ),
            ToolCall(
                "prepare_reservation_draft", {"quantity": 1, "station_id": "ST-01"}
            ),
        ]
    )
    reservations = Mock()
    reservations.create_draft.return_value = {
        "draft_id": "draft",
        "quantity": 1,
        "station": {"station_id": "ST-01", "name": "Demo"},
        "family_code": "FAM_A",
        "hold_minutes": 15,
        "expires_at": "2030-01-01T00:00:00Z",
    }
    result = LLMOrchestrator(
        provider, ToolServices(Mock(), reservations), use_versioned_prompt=True
    ).handle(
        message="đặt pin ST-01", context={"user_id": "USER-A", "family_code": "FAM_A"}
    )
    assert len(result.tool_results) == 1
    assert reservations.create_draft.call_count == 1


def test_mock_booking_does_not_allow_multiple_batteries_or_charging():
    from app.llm.providers.mock_provider import MockLLMProvider

    provider = MockLLMProvider()
    for message in ("Đặt 2 pin ở trạm ST-01", "Đặt cổng sạc ở ST-02"):
        response = provider.send_message(
            messages=[{"role": "user", "content": message}], tools=[], system_prompt=""
        )
        assert not response.tool_calls


@pytest.mark.parametrize("family", ["", [], {}, 0, False])
def test_draft_rejects_explicit_invalid_family_even_with_context(family):
    reservations = Mock()
    context = {"user_id": "USER-A", "family_code": "FAM_A"}
    result = execute_tool(
        "prepare_reservation_draft",
        {"quantity": 1, "station_id": "ST-01", "family_code": family},
        context,
        services=ToolServices(Mock(), reservations),
    )
    assert not result["ok"]
    reservations.create_draft.assert_not_called()


def test_mock_clarifies_invalid_booking_requests_without_inventing_success():
    from app.llm.providers.mock_provider import MockLLMProvider

    context = {"location": {"lat": 21.005, "lng": 105.8435}, "family_code": "FAM_A"}
    result = LLMOrchestrator(MockLLMProvider(), use_versioned_prompt=True).handle(
        message="Đặt 2 pin ở trạm ST-01", context=context
    )
    assert not result.tool_results
    assert "1 pin" in result.reply
    result = LLMOrchestrator(MockLLMProvider(), use_versioned_prompt=True).handle(
        message="Đặt cổng sạc ở ST-02", context=context
    )
    assert "cổng sạc" in result.reply.lower()
    assert not result.tool_results


def test_model_cannot_change_family_without_explicit_user_choice():
    provider = Mock()
    provider.send_message.side_effect = [
        LLMResponse(
            tool_calls=[
                ToolCall(
                    "prepare_reservation_draft",
                    {"quantity": 1, "station_id": "ST-01", "family_code": "FAM_B"},
                )
            ]
        ),
        LLMResponse(text="ok"),
    ]
    reservations = Mock()
    context = {"user_id": "USER-A", "family_code": "FAM_A"}
    result = LLMOrchestrator(
        provider, ToolServices(Mock(), reservations), use_versioned_prompt=True
    ).handle(message="đặt pin tại ST-01", context=context)
    assert not result.tool_results[0]["ok"]
    reservations.create_draft.assert_not_called()


def test_mock_booking_preserves_explicit_range():
    from app.llm.providers.mock_provider import MockLLMProvider

    provider = MockLLMProvider()
    result = provider.send_message(
        messages=[
            {"role": "user", "content": "Đặt 1 pin ở trạm gần nhất trong 0.5 km"}
        ],
        tools=[],
        system_prompt="",
    )
    assert result.tool_calls[0].args["radius_km"] == 0.5


def test_model_cannot_silently_widen_explicit_range():
    provider = Mock()
    provider.send_message.side_effect = [
        LLMResponse(
            tool_calls=[
                ToolCall(
                    "prepare_reservation_draft",
                    {"quantity": 1, "use_nearest": True, "radius_km": 2},
                )
            ]
        ),
        LLMResponse(text="ok"),
    ]
    reservations = Mock()
    context = {
        "user_id": "USER-A",
        "family_code": "FAM_A",
        "location": {"lat": 21.0, "lng": 105.0},
    }
    result = LLMOrchestrator(
        provider, ToolServices(Mock(), reservations), use_versioned_prompt=True
    ).handle(message="đặt pin gần nhất trong 0.5 km", context=context)
    assert result.tool_results[0]["error"]["details"][0]["reason"] == "OUT_OF_RANGE"
    reservations.create_draft.assert_not_called()


def test_chat_provider_initialization_failure_has_safe_fallback(monkeypatch):
    from app.llm import chat_router
    from app.reservations.config import ReservationSettings

    class Guard:
        settings = ReservationSettings(expiry_worker_enabled=False)

        def authenticate(self, sid):
            return "USER-A"

        def check_csrf(self, sid, token):
            pass

    monkeypatch.setattr(app.state, "reservation_service", Guard())

    def broken():
        raise RuntimeError("secret-provider-value")

    monkeypatch.setattr(chat_router, "_create_provider", broken)
    chat_router.rate_limiter.reset()
    with TestClient(app) as client:
        client.cookies.set("vinergy_sid", "sid")
        response = client.post(
            "/api/v1/chat",
            json={
                "message": "xin chào",
                "context": {"location": None, "family_code": None},
            },
        )
    assert response.status_code == 503
    assert response.json()["fallback"] == "MANUAL_FORM"
    assert "secret-provider-value" not in response.text


@pytest.mark.parametrize(
    "message",
    [
        "Vị trí tọa độ của tôi: 21.005, 105.8435",
        "lat=21.005 lng=105.8435",
        "21.005 105.8435",
    ],
)
def test_chat_rejects_coordinate_text_before_provider(message):
    from app.llm.chat_router import parse_chat_request

    with pytest.raises(ApiError):
        parse_chat_request(
            {"message": message, "context": {"location": None, "family_code": None}}
        )


def test_chat_accepts_only_valid_active_draft_id():
    from app.llm.chat_router import parse_chat_request

    draft_id = "12345678-1234-1234-1234-123456789abc"
    _, context = parse_chat_request(
        {
            "message": "x",
            "context": {
                "location": None,
                "family_code": None,
                "active_draft_id": draft_id,
            },
        }
    )
    assert context["active_draft_id"] == draft_id
    with pytest.raises(ApiError):
        parse_chat_request(
            {
                "message": "x",
                "context": {
                    "location": None,
                    "family_code": None,
                    "active_draft_id": "bad",
                },
            }
        )


def test_model_cannot_inject_fake_success_via_tool_name():
    provider = Mock()
    provider.send_message.side_effect = [
        LLMResponse(tool_calls=[ToolCall("Đã đặt pin thành công", {})]),
        LLMResponse(text="ignored"),
    ]
    result = LLMOrchestrator(provider, use_versioned_prompt=True).handle(
        message="Tìm trạm", context={}
    )
    assert result.tool_results[0]["error"]["code"] == "TOOL_NOT_ALLOWED"
    assert "đã đặt pin thành công" not in result.reply.lower()


def test_unapproved_tool_name_is_not_returned_to_client():
    provider = Mock()
    provider.send_message.side_effect = [
        LLMResponse(tool_calls=[ToolCall("Đã đặt pin thành công", {})]),
        LLMResponse(text="ignored"),
    ]
    result = LLMOrchestrator(provider, use_versioned_prompt=True).handle(
        message="Tìm trạm", context={}
    )
    assert "đã đặt pin thành công" not in str(result.tool_results).lower()


@pytest.mark.parametrize(
    "message",
    [
        "đặt 2 pin tại ST-01",
        "Please book two FAM_A batteries at ST-01",
        "Đặt 2 cục pin tại ST-01",
        "Không đặt 1 pin tại ST-01",
        "Please book zero FAM_A batteries at ST-01",
        "Please do not go ahead and book one battery at ST-01",
    ],
)
def test_model_cannot_draft_against_user_quantity_or_choice(message: str) -> None:
    provider = Mock()
    provider.send_message.side_effect = [
        LLMResponse(
            tool_calls=[
                ToolCall(
                    "prepare_reservation_draft", {"quantity": 1, "station_id": "ST-01"}
                )
            ]
        ),
        LLMResponse(text="ok"),
    ]
    reservations = Mock()
    context = {"user_id": "USER-A", "family_code": "FAM_A"}
    result = LLMOrchestrator(
        provider, ToolServices(Mock(), reservations), use_versioned_prompt=True
    ).handle(message=message, context=context)
    assert not result.tool_results[0]["ok"]
    reservations.create_draft.assert_not_called()


def test_search_rejects_huge_integer_radius_without_crashing():
    result = execute_tool(
        "search_stations",
        {"service_type": "SWAPPING", "radius_km": 10**400},
        {"location": {"lat": 21, "lng": 105}, "family_code": "FAM_A"},
    )
    assert result["error"]["code"] == "INVALID_INPUT"


def test_unapproved_tool_name_not_logged(caplog):
    provider = Mock()
    provider.send_message.side_effect = [
        LLMResponse(tool_calls=[ToolCall("secret-model-output", {})]),
        LLMResponse(text="ignored"),
    ]
    with caplog.at_level("INFO"):
        LLMOrchestrator(provider, use_versioned_prompt=True).handle(
            message="Tìm trạm", context={}
        )
    assert "secret-model-output" not in caplog.text


def test_chat_provider_timeout_and_request_id(monkeypatch):
    from app.llm import chat_router
    from app.reservations.config import ReservationSettings

    class Guard:
        settings = ReservationSettings(expiry_worker_enabled=False)

        def authenticate(self, sid):
            return "USER-A"

        def check_csrf(self, sid, token):
            pass

    monkeypatch.setattr(app.state, "reservation_service", Guard())
    provider = Mock()
    provider.send_message.side_effect = TimeoutError("private-value")
    monkeypatch.setattr(chat_router, "_create_provider", lambda: provider)
    chat_router.rate_limiter.reset()
    with TestClient(app) as client:
        client.cookies.set("vinergy_sid", "timeout-session")
        response = client.post(
            "/api/v1/chat",
            json={
                "message": "Tìm trạm",
                "context": {"location": None, "family_code": None},
            },
        )
    assert response.status_code == 504
    assert response.json()["fallback"] == "MANUAL_FORM"
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["x-request-id"] == response.json()["request_id"]
    assert "private-value" not in response.text


def test_chat_never_forwards_context_coordinates_to_provider(monkeypatch):
    from app.llm import chat_router
    from app.reservations.config import ReservationSettings
    from app.stations.repository import InMemoryStationRepository
    from app.stations.service import StationService

    class Guard:
        settings = ReservationSettings(expiry_worker_enabled=False)

        def authenticate(self, sid):
            return "USER-A"

        def check_csrf(self, sid, token):
            pass

    monkeypatch.setattr(app.state, "reservation_service", Guard())
    monkeypatch.setattr(
        app.state,
        "station_service",
        StationService(InMemoryStationRepository.from_fixture()),
    )
    provider = Mock()
    provider.send_message.side_effect = [
        LLMResponse(
            tool_calls=[ToolCall("search_stations", {"service_type": "SWAPPING"})]
        ),
        LLMResponse(text="found"),
    ]
    monkeypatch.setattr(chat_router, "_create_provider", lambda: provider)
    chat_router.rate_limiter.reset()
    with TestClient(app) as client:
        client.cookies.set("vinergy_sid", "privacy-session")
        response = client.post(
            "/api/v1/chat",
            json={
                "message": "Tìm trạm đổi pin",
                "context": {
                    "location": {"lat": 21.123456, "lng": 105.654321},
                    "family_code": "FAM_A",
                },
            },
        )
    assert response.status_code == 200
    station = response.json()["tool_results"][0]["data"]["stations"][0]
    assert "coordinates" in station and "distance_km" in station
    tool_payload = provider.send_message.call_args.kwargs["messages"][-1]["content"]
    assert "coordinates" not in tool_payload["data"]["stations"][0]
    assert "distance_km" not in tool_payload["data"]["stations"][0]
    for call_args in provider.send_message.call_args_list:
        payload = str(call_args.kwargs)
        assert "21.123456" not in payload and "105.654321" not in payload


def test_chat_rate_limit_uses_authenticated_session(monkeypatch):
    from app.llm import chat_router
    from app.reservations.config import ReservationSettings

    class Guard:
        settings = ReservationSettings(expiry_worker_enabled=False)

        def authenticate(self, sid):
            if not sid:
                raise ApiError(401, "SESSION_REQUIRED", "login")
            return "USER-A"

        def check_csrf(self, sid, token):
            pass

    monkeypatch.setattr(app.state, "reservation_service", Guard())
    monkeypatch.setattr(
        chat_router,
        "get_settings",
        lambda: type("Settings", (), {"llm_rate_limit_per_minute": 1})(),
    )
    provider = Mock()
    provider.send_message.return_value = LLMResponse(text="hello")
    monkeypatch.setattr(chat_router, "_create_provider", lambda: provider)
    chat_router.rate_limiter.reset()
    payload = {"message": "hello", "context": {"location": None, "family_code": None}}
    with TestClient(app) as client:
        assert client.post("/api/v1/chat", json=payload).status_code == 401
        client.cookies.set("vinergy_sid", "first-session")
        assert client.post("/api/v1/chat", json=payload).status_code == 200
        blocked = client.post("/api/v1/chat", json=payload)
        assert (
            blocked.status_code == 429 and blocked.json()["fallback"] == "MANUAL_FORM"
        )
        assert int(blocked.headers["retry-after"]) > 0
        client.cookies.set("vinergy_sid", "second-session")
        assert client.post("/api/v1/chat", json=payload).status_code == 200


def test_chat_clarification_asks_for_location_and_family_together():
    from app.llm.providers.mock_provider import MockLLMProvider

    result = LLMOrchestrator(MockLLMProvider(), use_versioned_prompt=True).handle(
        message="Tìm trạm đổi pin", context={"location": None, "family_code": None}
    )
    assert "vị trí" in result.reply.lower()
    assert "fam_a" in result.reply.lower() and "fam_b" in result.reply.lower()


def test_mock_search_preserves_explicit_range():
    from app.llm.providers.mock_provider import MockLLMProvider

    provider = MockLLMProvider()
    result = provider.send_message(
        messages=[{"role": "user", "content": "Tìm trạm đổi pin trong 0.5 km"}],
        tools=[],
        system_prompt="",
    )
    assert result.tool_calls[0].args["service_type"] == "SWAPPING"
    assert result.tool_calls[0].args["radius_km"] == 0.5


def test_chat_unexpected_orchestrator_error_is_safe(monkeypatch):
    from app.llm import chat_router
    from app.reservations.config import ReservationSettings

    class Guard:
        settings = ReservationSettings(expiry_worker_enabled=False)

        def authenticate(self, sid):
            return "USER-A"

        def check_csrf(self, sid, token):
            pass

    class BrokenOrchestrator:
        def __init__(self, *args, **kwargs):
            pass

        def handle(self, **kwargs):
            raise RuntimeError("private-db-value")

    monkeypatch.setattr(app.state, "reservation_service", Guard())
    monkeypatch.setattr(chat_router, "_create_provider", Mock())
    monkeypatch.setattr(chat_router, "LLMOrchestrator", BrokenOrchestrator)
    chat_router.rate_limiter.reset()
    with TestClient(app) as client:
        client.cookies.set("vinergy_sid", "broken-session")
        response = client.post(
            "/api/v1/chat",
            json={
                "message": "xin chào",
                "context": {"location": None, "family_code": None},
            },
        )
    assert response.status_code == 500
    assert response.json()["fallback"] == "MANUAL_FORM"
    assert "private-db-value" not in response.text


def test_chat_authentication_backend_exception_is_sanitized(monkeypatch, caplog):
    from app.reservations.config import ReservationSettings

    class Guard:
        settings = ReservationSettings(expiry_worker_enabled=False)

        def authenticate(self, sid):
            raise RuntimeError("sensitive-database-detail")

    monkeypatch.setattr(app.state, "reservation_service", Guard())
    with TestClient(app) as client:
        client.cookies.set("vinergy_sid", "sid")
        response = client.post(
            "/api/v1/chat",
            json={"message": "hi", "context": {"location": None, "family_code": None}},
        )
    assert response.status_code == 500
    assert response.json()["fallback"] == "MANUAL_FORM"
    assert "sensitive-database-detail" not in response.text
    assert "sensitive-database-detail" not in caplog.text


def test_chat_server_api_errors_use_safe_fallback(monkeypatch):
    from app.reservations.config import ReservationSettings

    class Guard:
        settings = ReservationSettings(expiry_worker_enabled=False)

        def authenticate(self, sid):
            raise ApiError(500, "INTERNAL_ERROR", "secret-database-value")

    monkeypatch.setattr(app.state, "reservation_service", Guard())
    with TestClient(app) as client:
        client.cookies.set("vinergy_sid", "sid")
        response = client.post(
            "/api/v1/chat",
            json={"message": "hi", "context": {"location": None, "family_code": None}},
        )
    assert response.status_code == 500
    assert response.json()["fallback"] == "MANUAL_FORM"
    assert "secret-database-value" not in response.text


def test_mock_does_not_guess_service_or_nearest_station():
    from app.llm.providers.mock_provider import MockLLMProvider

    provider = MockLLMProvider()
    for message in ("Tìm trạm gần tôi", "Đặt 1 pin"):
        result = provider.send_message(
            messages=[{"role": "user", "content": message}], tools=[], system_prompt=""
        )
        assert not result.tool_calls


def test_model_cannot_choose_station_without_user_request():
    provider = Mock()
    provider.send_message.side_effect = [
        LLMResponse(
            tool_calls=[
                ToolCall(
                    "prepare_reservation_draft", {"quantity": 1, "station_id": "ST-01"}
                )
            ]
        ),
        LLMResponse(text="ok"),
    ]
    reservations = Mock()
    context = {"user_id": "USER-A", "family_code": "FAM_A"}
    result = LLMOrchestrator(
        provider, ToolServices(Mock(), reservations), use_versioned_prompt=True
    ).handle(message="đặt 1 pin", context=context)
    assert not result.tool_results[0]["ok"]
    reservations.create_draft.assert_not_called()


def test_model_cannot_assume_nearest_station_for_ambiguous_booking():
    provider = Mock()
    provider.send_message.side_effect = [
        LLMResponse(
            tool_calls=[
                ToolCall(
                    "prepare_reservation_draft", {"quantity": 1, "use_nearest": True}
                )
            ]
        ),
        LLMResponse(text="ok"),
    ]
    reservations = Mock()
    context = {
        "user_id": "USER-A",
        "family_code": "FAM_A",
        "location": {"lat": 21.0, "lng": 105.0},
    }
    result = LLMOrchestrator(
        provider, ToolServices(Mock(), reservations), use_versioned_prompt=True
    ).handle(message="đặt 1 pin", context=context)
    assert not result.tool_results[0]["ok"]
    reservations.create_draft.assert_not_called()


def test_english_search_summary_is_grounded_in_station_results() -> None:
    provider = Mock()
    provider.send_message.side_effect = [
        LLMResponse(
            tool_calls=[ToolCall("search_stations", {"service_type": "SWAPPING"})]
        ),
        LLMResponse(text="An unverified summary"),
    ]
    stations = Mock()
    stations.search.return_value = {"total": 0, "stations": [], "query": {}}
    result = LLMOrchestrator(
        provider, ToolServices(stations), use_versioned_prompt=True
    ).handle(
        message="Find a swap station nearby",
        context={"family_code": "FAM_A", "location": {"lat": 21.005, "lng": 105.8435}},
    )
    assert result.reply == "No matching stations were found."
