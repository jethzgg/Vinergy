"""Tests for WBS 3.2.1: LLM error contracts, timeout/limit configuration, and MANUAL_FORM fallback (AE-21)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.config import Settings, get_settings
from app.llm import orchestrator as orchestrator_mod
from app.llm.errors import (
    FALLBACK_ERROR_STATUS,
    FALLBACK_MANUAL_FORM,
    SAFE_FALLBACK_MESSAGES,
    TOOL_ERROR_CODES,
    make_tool_error,
    should_offer_manual_form_fallback,
)
from app.llm.limits import InMemoryRateLimiter, RateLimitExceeded
from app.llm.orchestrator import LLMOrchestrator
from app.llm.providers.base import BaseLLMProvider, LLMResponse, ToolCall
from app.llm.spike_router import rate_limiter as spike_rate_limiter
from app.main import app

REPO_ROOT = Path(__file__).resolve().parents[2]
TOOL_SCHEMAS_PATH = REPO_ROOT / "docs" / "architecture" / "tool_schemas.json"


# --- 1. Contract alignment with tool_schemas.json v2.0 ----------------------------------------


def test_tool_error_codes_match_tool_schemas_v2() -> None:
    raw = json.loads(TOOL_SCHEMAS_PATH.read_text(encoding="utf-8"))
    schema_codes = set(raw["result_schemas"]["$defs"]["ToolError"]["properties"]["code"]["enum"])
    assert TOOL_ERROR_CODES == schema_codes

    envelope_codes = set(
        raw["result_schemas"]["$defs"]["ErrorEnvelope"]["properties"]["error"]["properties"]["code"]["enum"]
    )
    assert set(FALLBACK_ERROR_STATUS.keys()).issubset(envelope_codes)


def test_make_tool_error_validates_code() -> None:
    for code in TOOL_ERROR_CODES:
        err = make_tool_error(code, "Safe message")
        assert err == {"ok": False, "error": {"code": code, "message": "Safe message", "details": []}}

    with pytest.raises(ValueError, match="Unsupported ToolError code"):
        make_tool_error("NON_EXISTENT_CODE", "bad")


def test_should_offer_manual_form_fallback_for_internal_error_and_disallowed_tools() -> None:
    assert should_offer_manual_form_fallback(make_tool_error("INTERNAL_ERROR", "db down")) is True
    assert should_offer_manual_form_fallback(make_tool_error("TOOL_NOT_ALLOWED", "blocked")) is True
    assert should_offer_manual_form_fallback(make_tool_error("NO_ELIGIBLE_STATION", "none")) is False
    assert should_offer_manual_form_fallback({"ok": True, "data": {}}) is False


# --- 2. Timeout & call-limit configuration validation ----------------------------------------


@pytest.mark.parametrize(
    ("kwargs",),
    [
        ({"llm_timeout_ms": 0},),
        ({"llm_timeout_ms": 999},),
        ({"llm_timeout_ms": 60_001},),
        ({"llm_max_tool_rounds": 0},),
        ({"llm_max_tool_rounds": 11},),
        ({"llm_max_tool_calls_per_turn": 0},),
        ({"llm_max_tool_calls_per_turn": 21},),
        ({"llm_rate_limit_per_minute": 0},),
        ({"llm_provider_calls_per_minute": 0},),
    ],
)
def test_settings_rejects_out_of_range_llm_limits(kwargs) -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **kwargs)


def test_settings_accepts_boundary_limits_and_masks_secret() -> None:
    s = Settings(
        _env_file=None,
        llm_timeout_ms=1_000,
        llm_max_tool_rounds=1,
        llm_max_tool_calls_per_turn=20,
        llm_rate_limit_per_minute=1,
        llm_provider_calls_per_minute=5,
        llm_api_key="super-secret-api-key",
    )
    summary = s.log_safe_summary()
    assert summary["llm_api_key"] == "***"
    assert "super-secret-api-key" not in json.dumps(summary)
    assert summary["llm_max_tool_calls_per_turn"] == 20


# --- 3. Deterministic sliding-window rate limiter --------------------------------------------


def test_rate_limiter_sliding_window_and_isolation() -> None:
    now = [100.0]
    limiter = InMemoryRateLimiter(clock=lambda: now[0])

    with pytest.raises(ValueError):
        limiter.is_allowed("sess-a", 0)
    with pytest.raises(ValueError):
        limiter.is_allowed("sess-a", True)

    assert limiter.is_allowed("sess-a", 2) == (True, 0)
    now[0] = 110.0
    assert limiter.is_allowed("sess-a", 2) == (True, 0)

    # 3rd request within window is blocked with Retry-After = ceil(100 - (110 - 60)) = 50s
    allowed, retry_after = limiter.is_allowed("sess-a", 2)
    assert allowed is False
    assert retry_after == 50

    # Other session is unaffected
    assert limiter.is_allowed("sess-b", 2) == (True, 0)

    # After 60s from the first request (t=160.1), sess-a is allowed again
    now[0] = 160.1
    assert limiter.is_allowed("sess-a", 2) == (True, 0)


# --- 4. Orchestrator failure, round/call limits, and tool exception fallback -----------------


class _StubProvider(BaseLLMProvider):
    def __init__(self, responses: list[LLMResponse | Exception]):
        self._responses = list(responses)
        self.calls = 0

    def send_message(self, *, messages, tools, system_prompt) -> LLMResponse:
        self.calls += 1
        item = self._responses.pop(0) if len(self._responses) > 1 else self._responses[0]
        if isinstance(item, Exception):
            raise item
        return item


def test_orchestrator_max_rounds_ignores_unverified_model_text(monkeypatch) -> None:
    monkeypatch.setenv("LLM_MAX_TOOL_ROUNDS", "1")
    get_settings.cache_clear()
    try:
        # Provider keeps demanding tool calls and claims fake booking success in text
        looping_response = LLMResponse(
            text="Đã đặt pin thành công mã RES-FAKE!",
            tool_calls=[ToolCall(name="search_stations", args={"service_type": "SWAPPING"})],
            finish_reason="TOOL_CALL",
        )
        provider = _StubProvider([looping_response])
        orch = LLMOrchestrator(provider)
        result = orch.handle(
            message="tìm trạm",
            context={"location": {"lat": 21.005, "lng": 105.8435}, "family_code": "FAM_A"},
        )
        assert result.fallback == FALLBACK_MANUAL_FORM
        assert result.reply == SAFE_FALLBACK_MESSAGES["MAX_TOOL_ROUNDS"]
        assert "RES-FAKE" not in result.reply
    finally:
        get_settings.cache_clear()


def test_orchestrator_enforces_max_tool_calls_per_turn(monkeypatch) -> None:
    monkeypatch.setenv("LLM_MAX_TOOL_ROUNDS", "5")
    monkeypatch.setenv("LLM_MAX_TOOL_CALLS_PER_TURN", "2")
    get_settings.cache_clear()
    executed: list[str] = []

    def fake_execute(name: str, args: dict[str, Any], ctx: dict[str, Any], **_: Any) -> dict[str, Any]:
        executed.append(name)
        return {"ok": True, "data": {"is_simulated": True, "total": 0, "stations": [], "query": {}}}

    monkeypatch.setattr(orchestrator_mod, "execute_tool", fake_execute)
    try:
        burst = LLMResponse(
            text=None,
            tool_calls=[
                ToolCall(name="search_stations", args={"service_type": "SWAPPING"}),
                ToolCall(name="search_stations", args={"service_type": "CHARGING"}),
                ToolCall(name="get_station_detail", args={"station_id": "ST-01"}),
            ],
            finish_reason="TOOL_CALL",
        )
        provider = _StubProvider([burst])
        result = LLMOrchestrator(provider).handle(message="burst", context={})
        assert len(executed) == 2
        assert result.fallback == FALLBACK_MANUAL_FORM
        assert result.reply == SAFE_FALLBACK_MESSAGES["MAX_TOOL_CALLS"]
    finally:
        get_settings.cache_clear()


def test_orchestrator_catches_unexpected_tool_exception_and_offers_fallback(monkeypatch) -> None:
    def exploding_tool(name: str, args: dict[str, Any], ctx: dict[str, Any], **_: Any) -> dict[str, Any]:
        raise RuntimeError("postgresql://secret:password@db/internal")

    monkeypatch.setattr(orchestrator_mod, "execute_tool", exploding_tool)

    provider = _StubProvider(
        [
            LLMResponse(
                text=None,
                tool_calls=[ToolCall(name="search_stations", args={"service_type": "SWAPPING"})],
                finish_reason="TOOL_CALL",
            ),
            LLMResponse(text="Hệ thống gặp lỗi, mời dùng form.", tool_calls=[], finish_reason="STOP"),
        ]
    )
    result = LLMOrchestrator(provider).handle(
        message="tìm trạm",
        context={"location": {"lat": 21.005, "lng": 105.8435}, "family_code": "FAM_A"},
    )
    assert result.fallback == FALLBACK_MANUAL_FORM
    assert len(result.tool_results) == 1
    assert result.tool_results[0]["ok"] is False
    assert result.tool_results[0]["error"]["code"] == "INTERNAL_ERROR"
    assert "secret" not in result.tool_results[0]["error"]["message"]
    assert "stations" not in result.tool_results[0]


def test_orchestrator_timeout_and_rate_limit_never_invent_results() -> None:
    timeout_provider = _StubProvider([TimeoutError("read timed out")])
    t_res = LLMOrchestrator(timeout_provider).handle(message="tìm trạm", context={})
    assert t_res.upstream_error == "UPSTREAM_TIMEOUT"
    assert t_res.upstream_message == SAFE_FALLBACK_MESSAGES["UPSTREAM_TIMEOUT"]
    assert t_res.reply == SAFE_FALLBACK_MESSAGES["UPSTREAM_TIMEOUT"]
    assert t_res.fallback == FALLBACK_MANUAL_FORM
    assert t_res.tool_results == []

    unavail_provider = _StubProvider([LLMResponse(text=None, tool_calls=[], finish_reason="ERROR")])
    u_res = LLMOrchestrator(unavail_provider).handle(message="tìm trạm", context={})
    assert u_res.upstream_error == "UPSTREAM_UNAVAILABLE"
    assert u_res.upstream_message == SAFE_FALLBACK_MESSAGES["UPSTREAM_UNAVAILABLE"]
    assert u_res.reply == SAFE_FALLBACK_MESSAGES["UPSTREAM_UNAVAILABLE"]
    assert u_res.fallback == FALLBACK_MANUAL_FORM

    rl_provider = _StubProvider([RateLimitExceeded(retry_after=12)])
    r_res = LLMOrchestrator(rl_provider).handle(message="tìm trạm", context={})
    assert r_res.retry_after == 12
    assert r_res.reply == SAFE_FALLBACK_MESSAGES["RATE_LIMITED"]
    assert r_res.fallback == FALLBACK_MANUAL_FORM
    assert r_res.tool_results == []


@pytest.mark.parametrize("empty_text", ["", "   \n\t  ", None])
def test_orchestrator_empty_reply_without_tools_falls_back(empty_text) -> None:
    provider = _StubProvider([LLMResponse(text=empty_text, tool_calls=[], finish_reason="STOP")])
    result = LLMOrchestrator(provider).handle(message="xin chào", context={})
    assert result.fallback == FALLBACK_MANUAL_FORM
    assert result.reply == SAFE_FALLBACK_MESSAGES["EMPTY_REPLY"]
    assert len(result.reply.strip()) >= 1


# --- 5. HTTP fallback envelope contract (no-store, req_ id, MANUAL_FORM) ---------------------


def test_http_fallback_responses_include_no_store_and_req_id(monkeypatch) -> None:
    spike_rate_limiter.reset()
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    monkeypatch.setenv("LLM_RATE_LIMIT_PER_MINUTE", "1")
    get_settings.cache_clear()
    try:
        with TestClient(app) as client:
            ok = client.post(
                "/api/v1/spike/llm-chat",
                json={"message": "tìm trạm đổi pin", "context": {"location": {"lat": 21.005, "lng": 105.8435}, "family_code": "FAM_A"}},
            )
            assert ok.status_code == 200
            assert ok.headers.get("cache-control") == "no-store"

            limited = client.post(
                "/api/v1/spike/llm-chat",
                json={"message": "tìm trạm đổi pin", "context": {}},
            )
            assert limited.status_code == 429
            assert limited.headers.get("cache-control") == "no-store"
            assert int(limited.headers["retry-after"]) >= 1
            body = limited.json()
            assert body["error"]["code"] == "RATE_LIMITED"
            assert body["error"]["message"] == SAFE_FALLBACK_MESSAGES["RATE_LIMITED"]
            assert body["fallback"] == FALLBACK_MANUAL_FORM
            assert body["request_id"].startswith("req_")
            assert body["request_id"] == limited.headers["x-request-id"]
    finally:
        spike_rate_limiter.reset()
        get_settings.cache_clear()


def test_http_global_provider_rate_limit_returns_429_manual_form(monkeypatch) -> None:
    from app.llm import spike_router

    spike_rate_limiter.reset()
    monkeypatch.setenv("LLM_RATE_LIMIT_PER_MINUTE", "10")
    get_settings.cache_clear()
    monkeypatch.setattr(spike_router, "_create_provider", lambda: _StubProvider([RateLimitExceeded(retry_after=9)]))
    try:
        with TestClient(app) as client:
            res = client.post("/api/v1/spike/llm-chat", json={"message": "tìm trạm đổi pin", "context": {}})
            assert res.status_code == 429
            assert res.headers.get("cache-control") == "no-store"
            assert res.headers.get("retry-after") == "9"
            body = res.json()
            assert body["error"]["code"] == "RATE_LIMITED"
            assert body["error"]["message"] == SAFE_FALLBACK_MESSAGES["RATE_LIMITED"]
            assert body["fallback"] == FALLBACK_MANUAL_FORM
            assert body["request_id"].startswith("req_")
    finally:
        spike_rate_limiter.reset()
        get_settings.cache_clear()


def test_settings_treats_blank_provider_calls_per_minute_as_none(monkeypatch) -> None:
    spike_rate_limiter.reset()
    monkeypatch.setenv("LLM_PROVIDER_CALLS_PER_MINUTE", "")
    monkeypatch.setenv("LLM_PROVIDER", "mock")
    get_settings.cache_clear()
    try:
        settings = Settings(_env_file=None)
        assert settings.llm_provider_calls_per_minute is None
        with TestClient(app) as client:
            res = client.post(
                "/api/v1/spike/llm-chat",
                json={
                    "message": "tìm trạm đổi pin",
                    "context": {"location": {"lat": 21.005, "lng": 105.8435}, "family_code": "FAM_A"},
                },
            )
        assert res.status_code == 200
    finally:
        spike_rate_limiter.reset()
        get_settings.cache_clear()
