"""Exercise the chat route against the shared PostgreSQL services."""

from unittest.mock import Mock

import pytest

from app.llm import chat_router
from app.llm.providers.base import LLMResponse, ToolCall
from app.llm.providers.mock_provider import MockLLMProvider
from app.main import app
from app.stations.repository import postgres_repository
from app.stations.service import StationService
from tests import test_reservations_postgres as reservation_tests
from tests.test_reservations_postgres import (
    KEY_A1,
    TEST_DATABASE_URL,
    body_of,
    call,
    draft,
    login,
    scalar,
    sql,
    stock,
)

# Expose the existing PostgreSQL fixtures to this test module.
client = reservation_tests.client
clock = reservation_tests.clock
pg_url = reservation_tests.pg_url
svc = reservation_tests.svc
url = reservation_tests.url

pytestmark = pytest.mark.skipif(
    not TEST_DATABASE_URL, reason="TEST_DATABASE_URL not set"
)


def test_chat_uses_shared_inventory_and_prepares_user_bound_draft(
    client, svc, url, monkeypatch
):
    monkeypatch.setattr(
        app.state, "station_service", StationService(postgres_repository(url))
    )
    a = login(url, "USER-A")
    b = login(url, "USER-B")
    provider = Mock()
    provider.send_message.side_effect = [
        LLMResponse(
            tool_calls=[ToolCall("search_stations", {"service_type": "SWAPPING"})]
        ),
        LLMResponse(text="Model summary"),
        LLMResponse(
            tool_calls=[
                ToolCall(
                    "prepare_reservation_draft", {"quantity": 1, "station_id": "ST-01"}
                )
            ]
        ),
    ]
    monkeypatch.setattr(chat_router, "_create_provider", lambda: provider)
    chat_router.rate_limiter.reset()
    sql(
        url,
        "UPDATE station_battery_stock SET available_batteries = 2 WHERE station_id = 'ST-01' AND family_code = 'FAM_A'",
    )
    context = {"location": {"lat": 21.005, "lng": 105.8435}, "family_code": "FAM_A"}
    search = call(
        client,
        "POST",
        "/api/v1/chat",
        session=a,
        body={"message": "tìm trạm đổi pin", "context": context},
    )
    assert search.status_code == 200, search.text
    assert search.headers["cache-control"] == "no-store"
    stations = search.json()["tool_results"][0]["data"]["stations"]
    assert (
        next(s for s in stations if s["station_id"] == "ST-01")[
            "available_batteries_by_family"
        ]["FAM_A"]
        == 2
    )
    draft_response = call(
        client,
        "POST",
        "/api/v1/chat",
        session=a,
        body={"message": "đặt 1 pin ST-01", "context": context},
    )
    assert draft_response.status_code == 200, draft_response.text
    assert draft_response.headers["cache-control"] == "no-store"
    prepared = draft_response.json()["tool_results"][0]["data"]["draft"]
    assert prepared["station"]["station_id"] == "ST-01"
    assert stock(url) == 2
    assert (
        call(
            client,
            "GET",
            "/api/v1/reservation-drafts/" + prepared["draft_id"],
            session=b,
        ).status_code
        == 404
    )
    confirm = call(
        client,
        "POST",
        "/api/v1/reservations",
        session=a,
        key=KEY_A1,
        body=body_of(prepared),
    )
    assert confirm.status_code == 201
    assert confirm.json()["reservation"]["reservation_id"]
    assert stock(url) == 1
    assert all(
        spec["name"] != "confirm_reservation"
        for call_args in provider.send_message.call_args_list
        for spec in call_args.kwargs["tools"]
    )


def test_chat_rejects_unauthenticated_and_invalid_csrf(client, url):
    a = login(url, "USER-A")
    payload = {
        "message": "tìm trạm",
        "context": {"location": None, "family_code": None},
    }
    assert call(client, "POST", "/api/v1/chat", body=payload).status_code == 401
    assert (
        call(
            client, "POST", "/api/v1/chat", session=a, csrf=False, body=payload
        ).status_code
        == 403
    )


def test_chat_mock_two_intents_and_radius_respects_current_stock(
    client, svc, url, monkeypatch
):
    monkeypatch.setattr(
        app.state, "station_service", StationService(postgres_repository(url))
    )
    monkeypatch.setattr(chat_router, "_create_provider", MockLLMProvider)
    chat_router.rate_limiter.reset()
    a = login(url, "USER-A")
    context = {"location": {"lat": 21.0032, "lng": 105.856}, "family_code": "FAM_A"}
    search = call(
        client,
        "POST",
        "/api/v1/chat",
        session=a,
        body={"message": "Tìm trạm đổi pin gần nhất", "context": context},
    )
    assert search.status_code == 200
    results = search.json()["tool_results"][0]["data"]["stations"]
    assert results[0]["station_id"] == "ST-05" and not results[0]["booking_eligible"]
    booking = call(
        client,
        "POST",
        "/api/v1/chat",
        session=a,
        body={"message": "Đặt 1 pin ở trạm gần nhất trong 0.5 km", "context": context},
    )
    assert booking.status_code == 200
    assert booking.json()["tool_results"][0]["error"]["code"] == "NO_ELIGIBLE_STATION"
    assert scalar(url, "SELECT count(*) FROM reservation_draft") == 0
    assert scalar(url, "SELECT count(*) FROM reservation") == 0


def test_chat_active_draft_is_owner_checked_before_provider(
    client, svc, url, monkeypatch
):
    d = draft(svc, "USER-A")
    b = login(url, "USER-B")
    provider_factory = Mock()
    monkeypatch.setattr(chat_router, "_create_provider", provider_factory)
    body = {
        "message": "Xem bản nháp của tôi",
        "context": {
            "location": None,
            "family_code": "FAM_A",
            "active_draft_id": d["draft_id"],
        },
    }
    response = call(client, "POST", "/api/v1/chat", session=b, body=body)
    assert response.status_code == 404
    provider_factory.assert_not_called()
