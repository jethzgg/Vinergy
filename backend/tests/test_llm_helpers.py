"""Unit tests for google_genai helper functions and adapter edge cases."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from google.genai import types

from app.llm.orchestrator import LLMOrchestrator
from app.llm.providers.base import BaseLLMProvider, LLMResponse, ToolCall
from app.llm.providers.google_genai import GoogleGenAIProvider, _strip_unsupported_keywords
from app.llm.tool_adapter import execute_tool


class TestGoogleGenAIHelpers:
    def test_strip_unsupported_keywords(self):
        schema = {
            "$schema": "https://json-schema.org/draft/2020-12/schema",
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "service_type": {
                    "type": "string",
                    "default": "SWAPPING",
                },
                "radius_km": {
                    "type": "number",
                    "exclusiveMinimum": 0,
                },
                "nested": {
                    "type": "array",
                    "items": {
                        "default": "val",
                        "name": "item",
                    },
                },
            },
        }

        cleaned = _strip_unsupported_keywords(schema)
        assert "$schema" not in cleaned
        assert "additionalProperties" not in cleaned
        assert "default" not in cleaned["properties"]["service_type"]
        assert "exclusiveMinimum" not in cleaned["properties"]["radius_km"]
        assert "default" not in cleaned["properties"]["nested"]["items"]
        assert cleaned["properties"]["nested"]["items"]["name"] == "item"


class TestToolAdapterEdgeCases:
    def test_invalid_param_types(self):
        # only_open not a bool
        res = execute_tool(
            "search_stations",
            {"service_type": "SWAPPING", "only_open": "yes"},
            {"location": {"lat": 21.0, "lng": 105.0}, "family_code": "FAM_A"},
        )
        assert res["ok"] is False
        assert any(d["reason"] == "NOT_BOOLEAN" for d in res["error"]["details"])

        # radius_km not a number
        res2 = execute_tool(
            "search_stations",
            {"service_type": "SWAPPING", "radius_km": "far"},
            {"location": {"lat": 21.0, "lng": 105.0}, "family_code": "FAM_A"},
        )
        assert res2["ok"] is False
        assert any(d["reason"] == "NOT_A_NUMBER" for d in res2["error"]["details"])

        # unknown param in search
        res3 = execute_tool(
            "search_stations",
            {"service_type": "SWAPPING", "extra_param": 123},
            {"location": {"lat": 21.0, "lng": 105.0}, "family_code": "FAM_A"},
        )
        assert res3["ok"] is False
        assert any(d["reason"] == "UNKNOWN_PARAM" for d in res3["error"]["details"])

        # invalid station_id type in get_station_detail
        res4 = execute_tool(
            "get_station_detail",
            {"station_id": 12345},
            {},
        )
        assert res4["ok"] is False
        assert any(d["reason"] == "INVALID_FORMAT" for d in res4["error"]["details"])

        # invalid family_code in get_station_detail
        res5 = execute_tool(
            "get_station_detail",
            {"station_id": "ST-01", "family_code": "INVALID"},
            {},
        )
        assert res5["ok"] is False
        assert any(d["reason"] == "NOT_IN_ENUM" for d in res5["error"]["details"])

        # unknown param in detail
        res6 = execute_tool(
            "get_station_detail",
            {"station_id": "ST-01", "unknown_foo": "bar"},
            {},
        )
        assert res6["ok"] is False
        assert any(d["reason"] == "UNKNOWN_PARAM" for d in res6["error"]["details"])


class TestThoughtSignaturePreservation:
    def _make_provider(self, monkeypatch, fake_client=None):
        monkeypatch.setattr(
            "app.llm.providers.google_genai.get_settings",
            lambda: SimpleNamespace(llm_provider_calls_per_minute=30),
        )
        monkeypatch.setattr(
            "app.llm.providers.google_genai.google_call_limiter.is_allowed",
            lambda *_args, **_kwargs: (True, 0),
        )
        provider = GoogleGenAIProvider(api_key="test-key", model="gemini-4-hydrogen")
        if fake_client is not None:
            provider._client = fake_client
        return provider

    def test_send_message_preserves_thought_signature_and_skips_thought_text(self, monkeypatch):
        sig = b"opaque-thought-sig"
        fake_response = SimpleNamespace(
            candidates=[
                SimpleNamespace(
                    content=SimpleNamespace(
                        parts=[
                            SimpleNamespace(text="internal reasoning", thought=True, function_call=None),
                            SimpleNamespace(
                                text=None,
                                thought=False,
                                function_call=SimpleNamespace(name="search_stations", args={"service_type": "CHARGING"}),
                                thought_signature=sig,
                            ),
                        ]
                    )
                )
            ]
        )
        fake_client = SimpleNamespace(models=SimpleNamespace(generate_content=lambda **_kw: fake_response))
        provider = self._make_provider(monkeypatch, fake_client)

        res = provider.send_message(
            messages=[{"role": "user", "content": "Tìm trạm sạc"}],
            tools=[],
            system_prompt="sys",
        )

        assert res.finish_reason == "TOOL_CALL"
        assert res.text is None
        assert res.tool_calls == [
            ToolCall(name="search_stations", args={"service_type": "CHARGING"}, thought_signature=sig)
        ]

    def test_build_contents_replays_thought_signature_and_groups_tool_responses(self, monkeypatch):
        sig = b"opaque-thought-sig"
        provider = self._make_provider(monkeypatch)
        contents = provider._build_contents([
            {"role": "user", "content": "Tìm trạm"},
            {
                "role": "model",
                "content": None,
                "tool_calls": [
                    {"name": "search_stations", "args": {"service_type": "CHARGING"}, "thought_signature": sig},
                    {"name": "get_station_detail", "args": {"station_id": "ST-01"}},
                ],
            },
            {"role": "tool", "tool_name": "search_stations", "content": {"ok": True}},
            {"role": "tool", "tool_name": "get_station_detail", "content": {"ok": True}},
        ])

        assert len(contents) == 3
        assert contents[1].role == "model"
        assert contents[1].parts[0].thought_signature == sig
        assert contents[1].parts[1].thought_signature is None
        assert contents[2].role == "user"
        assert len(contents[2].parts) == 2
        assert contents[2].parts[0].function_response.name == "search_stations"
        assert contents[2].parts[1].function_response.name == "get_station_detail"

    def test_orchestrator_passes_thought_signature_to_round_2(self):
        sig = b"round-1-sig"
        seen_messages = []

        class TwoTurnProvider(BaseLLMProvider):
            def send_message(self, *, messages, tools, system_prompt):
                seen_messages.append([dict(m) for m in messages])
                if len(seen_messages) == 1:
                    return LLMResponse(
                        tool_calls=[
                            ToolCall(
                                name="search_stations",
                                args={"service_type": "CHARGING"},
                                thought_signature=sig,
                            )
                        ],
                        finish_reason="TOOL_CALL",
                    )
                return LLMResponse(text="Tìm thấy trạm.", finish_reason="STOP")

        orchestrator = LLMOrchestrator(TwoTurnProvider())
        result = orchestrator.handle(
            message="Tìm trạm sạc gần tôi",
            context={"location": {"lat": 21.005, "lng": 105.8435}, "family_code": "FAM_A"},
        )

        assert result.upstream_error is None
        assert len(seen_messages) == 2
        model_turn = seen_messages[1][1]
        assert model_turn["role"] == "model"
        assert model_turn["tool_calls"][0]["thought_signature"] == sig
