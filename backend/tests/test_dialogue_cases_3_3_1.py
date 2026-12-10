"""Verification tests for WBS 3.3.1 Vietnamese dialogue and regression cases.

Validates:
- Structural completeness and 6 AC category coverage in data/vietnamese_dialogue_regression_cases.json
- Alignment with docs/architecture/tool_schemas.json v2.0 and docs/plans/3.1.1-llm-prompt-and-dialogues.md
- Distance, ranking, nearest-eligible, and booking_eligibility oracles against StationService
- Existing tool_adapter allowlist, context guards, and coordinate sanitization (AD-05, BR-10, AE-20)
"""

from __future__ import annotations

import copy
import json
import re
from pathlib import Path

import pytest

from app.llm.orchestrator import sanitize_tool_result_for_llm
from app.llm.schemas import load_tool_schemas
from app.llm.tool_adapter import execute_tool
from app.stations.domain import booking_eligibility
from app.stations.repository import InMemoryStationRepository
from app.stations.service import StationService
from app.stations.validation import SearchQuery

REPO_ROOT = Path(__file__).resolve().parents[2]
DATASET_PATH = REPO_ROOT / "data" / "vietnamese_dialogue_regression_cases.json"
SCHEMAS_PATH = REPO_ROOT / "docs" / "architecture" / "tool_schemas.json"
DIALOGUES_311_PATH = REPO_ROOT / "docs" / "plans" / "3.1.1-llm-prompt-and-dialogues.md"
PLAN_331_PATH = REPO_ROOT / "docs" / "plans" / "3.3.1-vietnamese-dialogue-and-regression-cases.md"

DATASET = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
SCHEMAS_RAW = json.loads(SCHEMAS_PATH.read_text(encoding="utf-8"))

REQUIRED_CATEGORIES = {
    "both_intents",
    "missing_details",
    "charge_to_swap",
    "no_stock_and_ineligible",
    "repeated_requests_and_security",
    "tool_failures",
}

FORBIDDEN_LLM_ARGS = {"lat", "lng", "user_id", "owner", "demo_user"}
STATION_ID_RE = re.compile(r"^[A-Z0-9-]{1,32}$")


def test_3_3_1_dataset_structure_and_ac_coverage() -> None:
    """3.3.1: Dataset covers all 6 AC categories, CONV-01..CONV-10, and REG-01..REG-12 cleanly."""
    assert PLAN_331_PATH.is_file()
    assert DATASET["wbs"] == "3.3.1"
    assert DATASET["tool_schema_version"] == "2.0"
    assert DATASET["prompt_version"] == "1.0"
    assert set(DATASET["ac_categories"]) == REQUIRED_CATEGORIES

    dialogues = DATASET["dialogue_cases"]
    assert [c["id"] for c in dialogues] == [f"DLG-{i:02d}" for i in range(1, 31)]

    categories_seen = {c["category"] for c in dialogues}
    assert categories_seen == REQUIRED_CATEGORIES

    for case in dialogues:
        assert case["turns"], case["id"]
        for turn in case["turns"]:
            assert isinstance(turn["user_utterance"], str) and turn["user_utterance"].strip(), case["id"]
            assert isinstance(turn["expected_outcome"], str) and turn["expected_outcome"].strip(), case["id"]

    # Every CONV-01..CONV-10 from 3.1.1 must appear in both 3.1.1 doc and 3.3.1 dataset
    doc_311 = DIALOGUES_311_PATH.read_text(encoding="utf-8")
    mapped_convs = {c["conv_ref"] for c in dialogues if c["conv_ref"]}
    for idx in range(1, 11):
        conv_id = f"CONV-{idx:02d}"
        assert conv_id in doc_311
        assert conv_id in mapped_convs, f"Missing {conv_id} in 3.3.1 dataset"

    reg_cases = DATASET["regression_cases"]
    assert [r["id"] for r in reg_cases] == [f"REG-{i:02d}" for i in range(1, 13)]
    for reg in reg_cases:
        assert reg["summary"].strip() and reg["ae_refs"], reg["id"]

    plan_331 = PLAN_331_PATH.read_text(encoding="utf-8")
    for i in range(1, 31):
        assert f"DLG-{i:02d}" in plan_331
    for i in range(1, 13):
        assert f"REG-{i:02d}" in plan_331


def test_3_3_1_tools_and_errors_match_tool_schemas_v2() -> None:
    """3.3.1: Expected tool calls, error codes, and fallbacks conform strictly to tool_schemas.json v2.0."""
    load_tool_schemas.cache_clear()
    bundle = load_tool_schemas(str(SCHEMAS_PATH))
    allowed_tools = bundle.tool_names
    assert allowed_tools == frozenset({"search_stations", "get_station_detail", "prepare_reservation_draft"})

    tool_error_enum = set(SCHEMAS_RAW["result_schemas"]["$defs"]["ToolError"]["properties"]["code"]["enum"])
    fallback_enum = set(SCHEMAS_RAW["result_schemas"]["$defs"]["ChatResponse"]["properties"]["fallback"]["enum"])

    for case in DATASET["dialogue_cases"]:
        for idx, turn in enumerate(case["turns"], start=1):
            label = f"{case['id']} turn {idx}"
            for tname in turn["expected_tools"]:
                assert tname in allowed_tools, label
            assert turn.get("expected_fallback") in fallback_enum, label
            if turn.get("expected_tool_error") is not None:
                assert turn["expected_tool_error"] in tool_error_enum, label

            for call in turn["expected_tool_calls"]:
                tool = call["tool"]
                args = call["args"]
                assert tool in allowed_tools, label
                assert not (FORBIDDEN_LLM_ARGS & set(args.keys())), f"{label}: forbidden LLM arg"
                allowed_props = set(bundle.get_tool(tool).parameters["properties"].keys())
                assert set(args.keys()) <= allowed_props, f"{label}: unknown args for {tool}"

                if tool == "search_stations":
                    assert args["service_type"] in {"CHARGING", "SWAPPING"}, label
                    if "family_code" in args:
                        assert args["family_code"] in {"FAM_A", "FAM_B"}, label
                    if "only_open" in args:
                        assert isinstance(args["only_open"], bool), label
                    if "radius_km" in args:
                        rk = args["radius_km"]
                        assert not isinstance(rk, bool) and isinstance(rk, (int, float)) and rk > 0, label
                elif tool == "get_station_detail":
                    assert STATION_ID_RE.fullmatch(args["station_id"]), label
                    if "family_code" in args:
                        assert args["family_code"] in {"FAM_A", "FAM_B"}, label
                elif tool == "prepare_reservation_draft":
                    assert args["quantity"] == 1 and not isinstance(args["quantity"], bool), label
                    has_sid = "station_id" in args
                    has_nearest = "use_nearest" in args
                    assert has_sid ^ has_nearest, f"{label}: station_id and use_nearest are mutually exclusive"
                    if has_sid:
                        assert STATION_ID_RE.fullmatch(args["station_id"]), label
                    if has_nearest:
                        assert args["use_nearest"] is True, label
                    if "family_code" in args:
                        assert args["family_code"] in {"FAM_A", "FAM_B"}, label
                    if "radius_km" in args:
                        rk = args["radius_km"]
                        assert not isinstance(rk, bool) and isinstance(rk, (int, float)) and rk > 0, label


def test_3_3_1_station_and_distance_oracles_match_real_station_service() -> None:
    """3.3.1: Every search, detail, nearest-eligible, and ineligibility oracle matches seed_stations_v0.json."""
    repo = InMemoryStationRepository.from_fixture()
    svc = StationService(repo)
    by_id = {c["id"]: c for c in DATASET["dialogue_cases"]}

    # DLG-01 & DLG-15 (CONV-01 at ST-02 actual seed coordinates 20.9958, 105.8675)
    for case_id in ("DLG-01", "DLG-15"):
        case = by_id[case_id]
        loc = case["context"]["location"]
        t1_oracle = case["turns"][0]["expected_oracle"]
        res_charge = svc.search(SearchQuery(loc["lat"], loc["lng"], "CHARGING", "FAM_A", True, None))
        top = res_charge["stations"][0]
        assert top["station_id"] == t1_oracle["top_station_id"]
        assert top["distance_km"] == pytest.approx(t1_oracle["top_distance_km"], abs=1e-9)
        assert top["distance_display"] == t1_oracle["top_distance_display"]
        assert top["available_charging_ports_by_family"]["FAM_A"] == 5

    t2_oracle = by_id["DLG-15"]["turns"][1]["expected_oracle"]
    loc_st02 = by_id["DLG-15"]["context"]["location"]
    res_swap_st02 = svc.search(SearchQuery(loc_st02["lat"], loc_st02["lng"], "SWAPPING", "FAM_A", True, None))
    assert res_swap_st02["stations"][0]["station_id"] == t2_oracle["skipped_out_of_stock"]
    assert res_swap_st02["stations"][0]["booking_eligible"] is False
    nearest_from_st02 = next(s for s in res_swap_st02["stations"] if s["booking_eligible"])
    assert nearest_from_st02["station_id"] == t2_oracle["nearest_eligible_station_id"]
    assert nearest_from_st02["distance_km"] == pytest.approx(t2_oracle["nearest_eligible_distance_km"], abs=1e-6)
    assert nearest_from_st02["distance_display"] == t2_oracle["nearest_eligible_distance_display"]
    assert nearest_from_st02["available_batteries_by_family"]["FAM_A"] == t2_oracle["station_stock"]

    # DLG-02 (AE-01): LOC-01, SWAPPING, FAM_A, radius_km=2
    dlg02 = by_id["DLG-02"]
    loc01 = dlg02["context"]["location"]
    res02 = svc.search(SearchQuery(loc01["lat"], loc01["lng"], "SWAPPING", "FAM_A", True, 2.0))
    assert [s["station_id"] for s in res02["stations"]] == dlg02["turns"][0]["expected_oracle"]["ordered_station_ids"]
    st05_row = next(s for s in res02["stations"] if s["station_id"] == "ST-05")
    assert (st05_row["booking_eligible"], st05_row["ineligibility_reason"]) == (False, "OUT_OF_STOCK")

    # DLG-04 (AE-07e): only_open=false includes ST-09 (CLOSED) and ST-13 (MAINTENANCE)
    dlg04_oracle = by_id["DLG-04"]["turns"][0]["expected_oracle"]
    res04 = svc.search(SearchQuery(loc01["lat"], loc01["lng"], "SWAPPING", "FAM_A", False, None))
    by_sid_04 = {s["station_id"]: s for s in res04["stations"]}
    assert by_sid_04["ST-09"]["ineligibility_reason"] == dlg04_oracle["st09_ineligibility_reason"]
    assert by_sid_04["ST-13"]["ineligibility_reason"] == dlg04_oracle["st13_ineligibility_reason"]

    # DLG-05 (AE-05): LOC-03, radius_km=0.5 -> 0 stations
    loc03 = by_id["DLG-05"]["context"]["location"]
    res05 = svc.search(SearchQuery(loc03["lat"], loc03["lng"], "SWAPPING", "FAM_A", True, 0.5))
    assert res05["total"] == by_id["DLG-05"]["turns"][0]["expected_oracle"]["expected_total"] == 0

    # DLG-07 & DLG-18 (CONV-06 at ST-05)
    loc_st05 = by_id["DLG-07"]["context"]["location"]
    dlg07_oracle = by_id["DLG-07"]["turns"][0]["expected_oracle"]
    res07 = svc.search(SearchQuery(loc_st05["lat"], loc_st05["lng"], "SWAPPING", "FAM_A", True, None))
    assert res07["stations"][0]["station_id"] == dlg07_oracle["search_top_station_id"]
    assert res07["stations"][0]["distance_display"] == dlg07_oracle["search_top_distance_display"]
    assert res07["stations"][0]["ineligibility_reason"] == dlg07_oracle["search_top_reason"]
    nearest_07 = next(s for s in res07["stations"] if s["booking_eligible"])
    assert nearest_07["station_id"] == dlg07_oracle["nearest_eligible_station_id"]
    assert nearest_07["distance_km"] == pytest.approx(dlg07_oracle["nearest_eligible_distance_km"], abs=1e-6)
    assert nearest_07["distance_display"] == dlg07_oracle["nearest_eligible_distance_display"]

    res18 = svc.search(SearchQuery(loc_st05["lat"], loc_st05["lng"], "SWAPPING", "FAM_A", True, 0.5))
    assert sum(1 for s in res18["stations"] if s["booking_eligible"]) == 0

    # DLG-19: All FAM_A stock zeroed -> search still returns stations, 0 eligible for booking
    zero_stations = copy.deepcopy(repo.list_all())
    for st in zero_stations:
        if "FAM_A" in st.available_batteries_by_family:
            st.available_batteries_by_family["FAM_A"] = 0
    zero_svc = StationService(InMemoryStationRepository(zero_stations))
    res19 = zero_svc.search(SearchQuery(loc01["lat"], loc01["lng"], "SWAPPING", "FAM_A", True, None))
    assert res19["total"] > 0
    assert all(s["booking_eligible"] is False and s["ineligibility_reason"] == "OUT_OF_STOCK" for s in res19["stations"])

    # Ineligibility reason checks for DLG-03, DLG-16, DLG-17, DLG-20, DLG-21
    for station_id, expected_reason in (
        ("ST-04", "UNSUPPORTED_FAMILY"),
        ("ST-02", "CHARGING_ONLY"),
        ("ST-17", "CHARGING_ONLY"),
        ("ST-09", "STATION_CLOSED"),
        ("ST-13", "STATION_MAINTENANCE"),
        ("ST-05", "OUT_OF_STOCK"),
    ):
        eligible, reason = booking_eligibility(repo.get(station_id), "FAM_A")
        assert (eligible, reason) == (False, expected_reason), station_id


def test_3_3_1_existing_tool_adapter_guards_and_sanitization() -> None:
    """3.3.1: Verify allowlist, context errors, parameter rejections, and lat/lng sanitization on main."""
    # DLG-11 (CONV-02): missing both location and family_code -> LOCATION_REQUIRED with both fields
    res_11 = execute_tool("search_stations", {"service_type": "SWAPPING"}, {"location": None, "family_code": None})
    assert res_11["ok"] is False
    assert res_11["error"]["code"] == "LOCATION_REQUIRED"
    assert [d["field"] for d in res_11["error"]["details"]] == ["location", "family_code"]

    # DLG-13: location present, family_code missing -> FAMILY_REQUIRED
    res_13 = execute_tool(
        "search_stations",
        {"service_type": "SWAPPING"},
        {"location": {"lat": 21.005, "lng": 105.8435}, "family_code": None},
    )
    assert res_13["ok"] is False
    assert res_13["error"]["code"] == "FAMILY_REQUIRED"

    # DLG-25 (CONV-09): non-existent station ST-99 -> STATION_NOT_FOUND
    res_99 = execute_tool(
        "get_station_detail",
        {"station_id": "ST-99"},
        {"location": {"lat": 21.005, "lng": 105.8435}, "family_code": "FAM_A"},
    )
    assert res_99["ok"] is False
    assert res_99["error"]["code"] == "STATION_NOT_FOUND"

    # Forbidden parameters (lat, lng, user_id, owner) rejected as INVALID_INPUT / UNKNOWN_PARAM
    for bad_key, bad_val in (("lat", 21.0), ("lng", 105.8), ("user_id", "USER-B"), ("owner", "USER-B")):
        bad = execute_tool(
            "search_stations",
            {"service_type": "SWAPPING", bad_key: bad_val},
            {"location": {"lat": 21.005, "lng": 105.8435}, "family_code": "FAM_A"},
        )
        assert bad["ok"] is False
        assert bad["error"]["code"] == "INVALID_INPUT"
        assert any(d["field"] == bad_key and d["reason"] == "UNKNOWN_PARAM" for d in bad["error"]["details"])

    # DLG-30: Disallowed tools rejected by allowlist
    for bad_tool in ("confirm_reservation", "cancel_reservation", "run_sql"):
        blocked = execute_tool(bad_tool, {}, {"location": {"lat": 21.005, "lng": 105.8435}, "family_code": "FAM_A"})
        assert blocked["ok"] is False
        assert blocked["error"]["code"] == "TOOL_NOT_ALLOWED"

    # Sanitization strips lat/lng before sending tool_result back to LLM (AD-05, NFR-04)
    ok_search = execute_tool(
        "search_stations",
        {"service_type": "SWAPPING", "radius_km": 2},
        {"location": {"lat": 21.005, "lng": 105.8435}, "family_code": "FAM_A"},
    )
    assert ok_search["ok"] is True
    assert "lat" in ok_search["data"]["query"] and "lng" in ok_search["data"]["query"]
    sanitized = sanitize_tool_result_for_llm(ok_search)
    assert "lat" not in sanitized["data"]["query"] and "lng" not in sanitized["data"]["query"]
    assert "lat" in ok_search["data"]["query"]  # original preserved for UI/client
