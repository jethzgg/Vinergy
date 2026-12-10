"""Tool Adapter — validates tool calls and dispatches to the Station Service.

Responsibilities (architecture.md §3, api_contracts §5):
- Allowlist enforcement: only tools declared in tool_schemas.json are executed.
- Parameter re-validation using the same rules as the HTTP layer (AD-06).
- Context injection: lat/lng and family_code come from the trusted app context,
  NEVER from LLM-provided parameters (AD-05, BR-10, AE-20).
- Returns canonical ToolResult payloads ({ok, data} or {ok, error}).
"""

from __future__ import annotations

import logging
import math
import re
import sys
from typing import Any

from app.llm.schemas import load_tool_schemas
from app.services.station_stub import search_stations, get_station_detail
from app.errors import ApiError
from app.stations.validation import SearchQuery, DetailQuery
from app.reservations.validation import parse_draft_request

logger = logging.getLogger(__name__)

# Valid enum values for validation
_SERVICE_TYPES = {"CHARGING", "SWAPPING"}
_FAMILY_CODES = {"FAM_A", "FAM_B"}


# ---------------------------------------------------------------------------
# Validation helpers
# ---------------------------------------------------------------------------

def _make_error(code: str, message: str, details: list[dict] | None = None) -> dict:
    """Build a canonical ToolError envelope."""
    return {
        "ok": False,
        "error": {
            "code": code,
            "message": message,
            "details": details or [],
        },
    }


def _make_detail(field: str, reason: str, message: str) -> dict:
    return {"field": field, "reason": reason, "message": message}


def _validate_search_params(args: dict[str, Any]) -> list[dict]:
    """Validate search_stations tool parameters. Returns list of error details."""
    errors: list[dict] = []

    # service_type — required, enum string
    st = args.get("service_type")
    if st is None:
        errors.append(_make_detail("service_type", "REQUIRED", "service_type is required."))
    elif not isinstance(st, str):
        errors.append(_make_detail("service_type", "INVALID_FORMAT", "service_type must be a string."))
    elif st not in _SERVICE_TYPES:
        errors.append(_make_detail("service_type", "NOT_IN_ENUM", f"service_type must be one of {sorted(_SERVICE_TYPES)}."))

    # family_code — optional, enum string (may come from context)
    fc = args.get("family_code")
    if fc is not None:
        if not isinstance(fc, str):
            errors.append(_make_detail("family_code", "INVALID_FORMAT", "family_code must be a string."))
        elif fc not in _FAMILY_CODES:
            errors.append(_make_detail("family_code", "NOT_IN_ENUM", f"family_code must be one of {sorted(_FAMILY_CODES)}."))

    # only_open — optional, boolean
    oo = args.get("only_open")
    if oo is not None and not isinstance(oo, bool):
        errors.append(_make_detail("only_open", "NOT_BOOLEAN", "only_open must be a boolean."))

    # radius_km — optional, positive finite number (strictly not boolean)
    rk = args.get("radius_km")
    if rk is not None:
        if isinstance(rk, bool) or not isinstance(rk, (int, float)) or abs(rk) > sys.float_info.max or not math.isfinite(rk):
            errors.append(_make_detail("radius_km", "NOT_A_NUMBER", "radius_km must be a finite number."))
        elif rk <= 0:
            errors.append(_make_detail("radius_km", "NOT_POSITIVE", "radius_km must be greater than 0."))

    # Reject unknown parameters
    known = {"service_type", "family_code", "only_open", "radius_km"}
    for key in args:
        if key not in known:
            errors.append(_make_detail(key, "UNKNOWN_PARAM", f"Unknown parameter: {key}"))

    return errors


def _validate_detail_params(args: dict[str, Any]) -> list[dict]:
    """Validate get_station_detail tool parameters."""
    errors: list[dict] = []

    sid = args.get("station_id")
    if sid is None:
        errors.append(_make_detail("station_id", "REQUIRED", "station_id is required."))
    elif not isinstance(sid, str) or not re.fullmatch(r"[A-Z0-9-]{1,32}", sid):
        errors.append(_make_detail("station_id", "INVALID_FORMAT", "station_id must be a string matching ^[A-Z0-9-]{1,32}$."))

    fc = args.get("family_code")
    if fc is not None:
        if not isinstance(fc, str):
            errors.append(_make_detail("family_code", "INVALID_FORMAT", "family_code must be a string."))
        elif fc not in _FAMILY_CODES:
            errors.append(_make_detail("family_code", "NOT_IN_ENUM", f"family_code must be one of {sorted(_FAMILY_CODES)}."))

    known = {"station_id", "family_code"}
    for key in args:
        if key not in known:
            errors.append(_make_detail(key, "UNKNOWN_PARAM", f"Unknown parameter: {key}"))

    return errors


# ---------------------------------------------------------------------------
# Public dispatch
# ---------------------------------------------------------------------------

def execute_tool(
    tool_name: str,
    tool_args: dict[str, Any],
    context: dict[str, Any],
) -> dict[str, Any]:
    """Validate, inject context, and dispatch a tool call.

    Args:
        tool_name: The name the LLM requested (must be in allowlist).
        tool_args: Parameters extracted by the LLM.
        context: Trusted app context with optional keys:
            - location: {"lat": float, "lng": float} | None
            - family_code: str | None

    Returns:
        Canonical ToolResult dict: {"ok": True, "data": ...} or {"ok": False, "error": ...}
    """
    schemas = load_tool_schemas()

    # 1. Allowlist check (§5.1 rule 1)
    if not isinstance(tool_name, str) or schemas.get_tool(tool_name) is None:
        logger.warning("Tool not in allowlist")
        return _make_error(
            "TOOL_NOT_ALLOWED",
            "Tool is not in the allowed tool list.",
        )

    # 1b. Check argument container type
    if not isinstance(tool_args, dict):
        return _make_error(
            "INVALID_INPUT",
            "Tool arguments must be a JSON object.",
            [_make_detail("parameters", "INVALID_FORMAT", "Expected a dictionary of parameters.")],
        )

    # A model may only override the UI family when the current user message names it.
    family_override = tool_args.get("family_code")
    message = context.get("_user_message")
    if (message is not None and isinstance(family_override, str)
            and family_override in _FAMILY_CODES and family_override != context.get("family_code")):
        letter = family_override[-1]
        if not re.search(r"(?i)(?<![A-Za-z0-9])(?:fam[_\s-]*|family\s+|nhóm\s+)" + letter + r"(?![A-Za-z0-9])", message):
            return _make_error("INVALID_INPUT", "Battery family must be explicitly selected by the user.")

    # A model must not quietly convert an explicit multi-battery request into one.
    if message is not None and tool_name == "prepare_reservation_draft":
        station_id = tool_args.get("station_id")
        if isinstance(station_id, str) and not re.search(r"(?<![A-Za-z0-9-])" + re.escape(station_id) + r"(?![A-Za-z0-9-])", message, re.IGNORECASE):
            return _make_error("INVALID_INPUT", "Ask the user to choose the station explicitly.")
        if tool_args.get("use_nearest") is True and not re.search(r"(gần nhất|near(?:est)?|closest)", message, re.IGNORECASE):
            return _make_error("INVALID_INPUT", "Ask the user to request the nearest station explicitly.")
        quantity = re.search(r"\b(\d+)\s*(?:viên\s*)?(?:pin|batter(?:y|ies))", message, re.IGNORECASE)
        if quantity and int(quantity.group(1)) != 1:
            return _make_error("INVALID_INPUT", "Each draft is for exactly one battery; ask the user first.")
        if re.search(r"(đặt|reserve|book).*(cổng sạc|charging port)", message, re.IGNORECASE):
            return _make_error("INVALID_INPUT", "Charging ports cannot be reserved.")

    # Preserve a single explicit distance bound; never silently omit or widen it.
    if message is not None and tool_name in ("search_stations", "prepare_reservation_draft"):
        ranges = re.findall(r"(?<![\w.])(\d+(?:[.,]\d+)?)\s*km\b", message, re.IGNORECASE)
        uses_nearest = tool_name == "search_stations" or tool_args.get("use_nearest") is True
        if ranges and uses_nearest:
            requested = float(ranges[0].replace(",", ".")) if len(ranges) == 1 else None
            actual = tool_args.get("radius_km")
            if (requested is None or not math.isfinite(requested) or type(actual) not in (int, float)
                    or actual != requested):
                return _make_error("INVALID_INPUT", "The requested distance must be preserved exactly.")

    # 2. Dispatch by tool name
    if tool_name == "search_stations":
        return _execute_search(tool_args, context)
    elif tool_name == "get_station_detail":
        return _execute_detail(tool_args, context)
    elif tool_name == "prepare_reservation_draft":
        return _execute_draft(tool_args, context)
    else:
        # Schema lists it but we have no handler — defensive guard
        return _make_error("INTERNAL_ERROR", f"No handler for tool '{tool_name}'.")


def _execute_search(args: dict[str, Any], context: dict[str, Any]) -> dict[str, Any]:
    """Handle search_stations tool call."""
    # Validate parameters
    errors = _validate_search_params(args)
    if errors:
        return _make_error("INVALID_INPUT", "One or more parameters are invalid.", errors)

    # Context injection: location (AD-05)
    location = context.get("location")
    if location is None:
        details = [_make_detail("location", "REQUIRED", "App location is not available.")]
        # Also flag family_code if missing (§5.2)
        fc = args.get("family_code") or context.get("family_code")
        if fc is None:
            details.append(_make_detail("family_code", "REQUIRED", "Battery family is not determined."))
        return _make_error(
            "LOCATION_REQUIRED",
            "Location is required. Ask the user to share or select their location in the app.",
            details,
        )

    lat = location["lat"]
    lng = location["lng"]

    # Context injection: family_code — LLM explicit > context default (§5.2)
    family_code = args.get("family_code") or context.get("family_code")
    if family_code is None:
        return _make_error(
            "FAMILY_REQUIRED",
            "Battery family is required. Ask the user which battery family they have.",
            [_make_detail("family_code", "REQUIRED", "Battery family is not determined.")],
        )

    # Execute
    service = context.get("station_service")
    if service is not None:
        return {"ok": True, "data": service.search(SearchQuery(
            lat, lng, args["service_type"], family_code,
            args.get("only_open", True), args.get("radius_km"),
        ))}
    data = search_stations(
        lat=lat,
        lng=lng,
        service_type=args["service_type"],
        family_code=family_code,
        only_open=args.get("only_open", True),
        radius_km=args.get("radius_km"),
    )

    return {"ok": True, "data": data}


def _execute_detail(args: dict[str, Any], context: dict[str, Any]) -> dict[str, Any]:
    """Handle get_station_detail tool call."""
    errors = _validate_detail_params(args)
    if errors:
        return _make_error("INVALID_INPUT", "One or more parameters are invalid.", errors)

    # Context injection
    location = context.get("location")
    lat = location["lat"] if location else None
    lng = location["lng"] if location else None
    family_code = args.get("family_code") or context.get("family_code")

    service = context.get("station_service")
    if service is not None:
        try:
            return {"ok": True, "data": service.detail(DetailQuery(args["station_id"], family_code, lat, lng))}
        except ApiError as exc:
            return _make_error(exc.code, exc.message, exc.details)
    result = get_station_detail(
        station_id=args["station_id"],
        lat=lat,
        lng=lng,
        family_code=family_code,
    )

    if result is None:
        return _make_error(
            "STATION_NOT_FOUND",
            f"Station '{args['station_id']}' does not exist.",
        )

    return {"ok": True, "data": result}


def _execute_draft(args: dict[str, Any], context: dict[str, Any]) -> dict[str, Any]:
    """Validate model output, then call the user-bound reservation service."""
    allowed = {"quantity", "station_id", "use_nearest", "family_code", "radius_km"}
    extra = [key for key in args if key not in allowed]
    if extra:
        return _make_error("INVALID_INPUT", "Unknown parameters.", [_make_detail(k, "UNKNOWN_PARAM", "Unknown parameter.") for k in extra])
    if type(args.get("quantity")) is not int or args["quantity"] != 1:
        return _make_error("INVALID_INPUT", "Quantity must be one integer.", [_make_detail("quantity", "MUST_BE_ONE", "Quantity must be one.")])
    has_station = "station_id" in args
    has_nearest = "use_nearest" in args
    if has_station == has_nearest or (has_nearest and args["use_nearest"] is not True) or (has_station and "radius_km" in args):
        return _make_error("INVALID_INPUT", "Choose exactly one station or nearest option.", [_make_detail("station_id", "MUTUALLY_EXCLUSIVE", "Invalid station selection.")])
    family = args["family_code"] if "family_code" in args else context.get("family_code")
    if family is None:
        return _make_error("FAMILY_REQUIRED", "Choose a battery family.")
    user = context.get("user_id")
    service = context.get("reservation_service")
    if user is None or service is None:
        return _make_error("INTERNAL_ERROR", "Reservation service is unavailable.")
    body = {"family_code": family, "quantity": args["quantity"]}
    if has_station:
        body["station_id"] = args["station_id"]
    else:
        location = context.get("location")
        if location is None:
            return _make_error("LOCATION_REQUIRED", "Location is required for nearest station.")
        body["nearest"] = {"lat": location["lat"], "lng": location["lng"]}
        if "radius_km" in args:
            body["nearest"]["radius_km"] = args["radius_km"]
    try:
        request = parse_draft_request(body)
        return {"ok": True, "data": {"is_simulated": True, "draft": service.create_draft(user, request)}}
    except ApiError as exc:
        return _make_error(exc.code, exc.message, exc.details)
