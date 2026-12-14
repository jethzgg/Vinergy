"""Verification tests for WBS 3.1.1 deliverables:
- docs/prompts/system_prompt_v1.md
- docs/architecture/tool_schemas.json (v2.0)
- docs/plans/3.1.1-llm-prompt-and-dialogues.md
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from types import SimpleNamespace

from google.genai import types

from app.llm import orchestrator
from app.llm.providers.google_genai import _strip_unsupported_keywords
from app.llm.schemas import load_tool_schemas

REPO_ROOT = Path(__file__).resolve().parents[2]
PROMPT_PATH = REPO_ROOT / "docs" / "prompts" / "system_prompt_v1.md"
SCHEMAS_PATH = REPO_ROOT / "docs" / "architecture" / "tool_schemas.json"
DIALOGUES_PATH = REPO_ROOT / "docs" / "plans" / "3.1.1-llm-prompt-and-dialogues.md"


def test_system_prompt_v1_contract() -> None:
    """3.1.1: Versioned system prompt exists with required placeholders and safety rules."""
    assert PROMPT_PATH.is_file()
    text = PROMPT_PATH.read_text(encoding="utf-8")

    assert "prompt_version: 1.0" in text
    assert "wbs: 3.1.1" in text

    match = re.search(r"```prompt\n(.*?)\n```", text, re.DOTALL)
    assert match is not None, "Expected delimited ```prompt block"
    prompt_body = match.group(1)

    for placeholder in ("{location_status}", "{family_code_status}", "{active_draft_status}"):
        assert placeholder in prompt_body

    for tool_name in ("search_stations", "get_station_detail", "prepare_reservation_draft"):
        assert tool_name in prompt_body

    assert "dữ liệu mô phỏng" in prompt_body.lower()
    assert "FAM_A" in prompt_body and "FAM_B" in prompt_body
    assert "MANUAL_FORM" in prompt_body
    assert "reservation_id" in prompt_body
    assert "location_available: false" not in prompt_body
    assert "DRAFT_NOT_FOUND" in prompt_body
    assert "DRAFT_ALREADY_USED" in prompt_body


def test_tool_schemas_v2_loads_and_matches_3_1_1_contract() -> None:
    """3.1.1: tool_schemas.json v2.0 loads via app.llm.schemas and enforces bounded Sprint 3 contract."""
    raw = json.loads(SCHEMAS_PATH.read_text(encoding="utf-8"))
    assert raw["schema_version"] == "2.0"
    assert raw["api_version"] == "v1"

    load_tool_schemas.cache_clear()
    bundle = load_tool_schemas(str(SCHEMAS_PATH))
    assert bundle.tool_names == frozenset(
        {"search_stations", "get_station_detail", "prepare_reservation_draft"}
    )
    assert "confirm_reservation" not in bundle.tool_names
    assert "cancel_reservation" not in bundle.tool_names

    forbidden_llm_params = {"lat", "lng", "user_id", "owner", "demo_user"}
    for spec in bundle.tools:
        params = spec.parameters
        assert params["additionalProperties"] is False, spec.name
        assert not (forbidden_llm_params & set(params["properties"].keys())), spec.name

    draft_tool = bundle.get_tool("prepare_reservation_draft")
    assert draft_tool is not None
    draft_params = draft_tool.parameters
    assert draft_params["required"] == ["quantity"]
    assert draft_params["oneOf"] == [{"required": ["station_id"]}, {"required": ["use_nearest"]}]
    assert draft_params["properties"]["quantity"]["const"] == 1
    assert draft_params["properties"]["use_nearest"]["const"] is True
    assert draft_params["properties"]["family_code"]["enum"] == ["FAM_A", "FAM_B"]
    assert draft_params["properties"]["radius_km"]["exclusiveMinimum"] == 0
    assert "MUTUALLY_EXCLUSIVE" in draft_params["properties"]["radius_km"]["description"]


def test_tool_result_schemas_align_with_api_contracts_v2_2() -> None:
    """3.1.1: Result schemas cover ReservationDraftData, ReservationData, and Sprint 2/3 errors."""
    raw = json.loads(SCHEMAS_PATH.read_text(encoding="utf-8"))
    defs = raw["result_schemas"]["$defs"]

    assert {"MUST_BE_ONE", "ONE_OF_REQUIRED", "MUTUALLY_EXCLUSIVE"}.issubset(
        set(defs["ValidationReason"]["enum"])
    )
    assert {
        "STATION_NOT_ELIGIBLE",
        "NO_ELIGIBLE_STATION",
        "SESSION_REQUIRED",
        "SESSION_EXPIRED",
        "DRAFT_NOT_FOUND",
        "DRAFT_STALE",
        "DRAFT_ALREADY_USED",
    }.issubset(set(defs["ToolError"]["properties"]["code"]["enum"]))

    assert defs["DraftStaleReason"]["enum"] == ["DRAFT_EXPIRED", "CONTENT_MISMATCH"]
    reason_one_of = defs["ErrorDetail"]["properties"]["reason"]["oneOf"]
    assert reason_one_of == [
        {"$ref": "#/$defs/ValidationReason"},
        {"$ref": "#/$defs/IneligibilityReason"},
        {"$ref": "#/$defs/DraftStaleReason"},
    ]

    draft_props = defs["ReservationDraft"]["properties"]
    assert draft_props["quantity"]["const"] == 1
    assert draft_props["status"]["enum"] == ["OPEN", "USED", "EXPIRED"]
    assert set(defs["ReservationDraftData"]["required"]) == {"is_simulated", "draft"}
    assert set(defs["ReservationData"]["required"]) == {"is_simulated", "reservation"}

    chat_tools_enum = defs["ChatResponse"]["properties"]["tool_results"]["items"]["oneOf"][0]["properties"][
        "tool"
    ]["enum"]
    assert chat_tools_enum == ["search_stations", "get_station_detail", "prepare_reservation_draft"]


def test_dialogue_spec_contains_all_ten_sample_conversations() -> None:
    """3.1.1: Dialogue specification defines CONV-01..CONV-10 for M3/M6/M7 handoff."""
    assert DIALOGUES_PATH.is_file()
    content = DIALOGUES_PATH.read_text(encoding="utf-8")
    for idx in range(1, 11):
        assert f"CONV-{idx:02d}" in content

    seed = json.loads((REPO_ROOT / "data" / "seed_stations_v0.json").read_text(encoding="utf-8"))
    st02 = next(s for s in seed["stations"] if s["station_id"] == "ST-02")
    expected_coord = f"{st02['coordinates']['lat']}, {st02['coordinates']['lng']}"
    assert f"ST-02 ({expected_coord})" in content


def test_tool_schemas_v2_builds_valid_google_function_declarations() -> None:
    """3.1.1: Every tool in tool_schemas.json v2.0 converts cleanly to Gemini FunctionDeclaration."""
    load_tool_schemas.cache_clear()
    bundle = load_tool_schemas(str(SCHEMAS_PATH))
    for spec in bundle.tools:
        cleaned = _strip_unsupported_keywords(spec.parameters)
        decl = types.FunctionDeclaration(
            name=spec.name,
            description=spec.description,
            parameters=cleaned,
        )
        assert decl.name == spec.name


def test_bundled_llm_assets_stay_in_sync_with_docs() -> None:
    """Bundled assets inside backend/app/llm/assets must match canonical docs files."""
    assets_dir = REPO_ROOT / "backend" / "app" / "llm" / "assets"
    assert (assets_dir / "tool_schemas.json").read_bytes() == SCHEMAS_PATH.read_bytes()
    assert (assets_dir / "system_prompt_v1.md").read_bytes() == PROMPT_PATH.read_bytes()


def test_bundled_llm_assets_fallback_when_docs_absent(monkeypatch) -> None:
    """Serverless bundles without docs/ fall back to backend/app/llm/assets."""
    monkeypatch.setattr(
        "app.llm.schemas.get_settings",
        lambda: SimpleNamespace(tool_schemas_path="/nonexistent/tool_schemas.json"),
    )
    monkeypatch.setattr(
        orchestrator,
        "_REPO_PROMPT_PATH",
        Path("/nonexistent/system_prompt_v1.md"),
    )

    load_tool_schemas.cache_clear()
    orchestrator._versioned_prompt.cache_clear()
    try:
        bundle = load_tool_schemas()
        assert bundle.tool_names == frozenset(
            {"search_stations", "get_station_detail", "prepare_reservation_draft"}
        )
        prompt = orchestrator._versioned_prompt()
        assert "{location_status}" in prompt
        assert "{family_code_status}" in prompt
        assert "{active_draft_status}" in prompt
    finally:
        load_tool_schemas.cache_clear()
        orchestrator._versioned_prompt.cache_clear()
