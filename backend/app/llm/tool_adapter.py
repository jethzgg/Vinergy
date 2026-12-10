"""Tool Adapter: validates LLM tool calls and runs them on the shared backend services (WBS 3.1.4).

api_contracts §5, architecture P1/P3, AD-05, AD-06:
- Allowlist: only the tools declared in tool_schemas.json run (§5.1 rule 1).
- Arguments are validated again here with the same JSON field rules as the HTTP layer.
  Provider adapters strip `oneOf`/`const` before the model sees the schema (3.1 review F-05),
  so `quantity == 1` and "station_id XOR use_nearest" are enforced by this module, not the model.
- Trusted context: the user (from the server-side demo session), the location and the default
  family_code come from `context`, never from tool arguments. `user_id`, `owner`, `demo_user`,
  `lat`, `lng` in arguments are rejected as UNKNOWN_PARAM (AD-05, BR-10, AE-20).
- In-process execution on the services REST uses: StationService for search/detail, and
  ReservationService.create_draft for prepare_reservation_draft. A tool's `data` has the same
  shape as the matching REST body (§4.3, §4.4, §6.4).
- prepare_reservation_draft builds the exact body of POST /api/v1/reservation-drafts and runs it
  through the form's parser, so chat drafts and form drafts are the same object: bound to the
  session user, station, family and quantity 1, immutable, holding no stock (BR-06).
  No tool confirms: the user confirms in the UI with POST /api/v1/reservations, the endpoint
  the form uses, which re-checks owner, content, expiry and stock (BR-07, BR-08, D-01).
- Radius limit of the turn (TurnLimits, DLG-18 / AE-18): once a call of the turn used radius_km,
  later calls cannot widen it, by omitting it, raising it or naming a station outside it.

tool_schemas.json is the contract for arguments, checked exactly: an argument that is present is
validated even when it is JSON null, as in the form's body (`radius_km: null` is NOT_A_NUMBER,
not "no limit"). The schema does not allow null for any parameter.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from functools import lru_cache
from typing import TYPE_CHECKING, Any, Optional

from app.errors import ApiError
from app.llm.errors import SAFE_FALLBACK_MESSAGES, TOOL_ERROR_CODES, make_tool_error
from app.llm.schemas import load_tool_schemas
from app.reservations.validation import (
    Issues,
    as_finite_float,
    check_family,
    check_quantity,
    check_station_id,
    parse_draft_request,
)
from app.stations.domain import FAMILY_CODES, SERVICE_TYPES
from app.stations.repository import InMemoryStationRepository
from app.stations.service import StationService
from app.stations.validation import DetailQuery, SearchQuery

if TYPE_CHECKING:
    from app.reservations.service import ReservationService

logger = logging.getLogger(__name__)

SEARCH_PARAMS = ("service_type", "family_code", "only_open", "radius_km")
DETAIL_PARAMS = ("station_id", "family_code")
DRAFT_PARAMS = ("station_id", "use_nearest", "family_code", "quantity", "radius_km")

# Errors of the form's draft parser name the HTTP body fields; the tool names its own.
_DRAFT_FIELD_NAMES = {
    "nearest": "use_nearest",
    "nearest.lat": "location",
    "nearest.lng": "location",
    "nearest.radius_km": "radius_km",
}


# ---------------------------------------------------------------------------
# Services and trusted context
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class ToolServices:
    """The backend services the tools run on: the same instances the REST routes use."""

    stations: StationService
    reservations: Optional["ReservationService"] = None  # None when PostgreSQL is not configured

    @classmethod
    def from_app_state(cls, state) -> "ToolServices":
        return cls(state.station_service, getattr(state, "reservation_service", None))


@lru_cache(maxsize=1)
def default_services() -> ToolServices:
    """Seed-fixture stations and no reservations: for scripts and tests that run without the app."""
    return ToolServices(StationService(InMemoryStationRepository.from_fixture()))


@dataclass
class TurnLimits:
    """Server-held limits for one user turn (DLG-18, AE-18, BR-04).

    The orchestrator makes one per user message and passes it to every tool call of that turn.
    The user's stated radius applies on the first call. Later calls may narrow it. An omitted
    radius uses the current limit, and a station named by id must lie inside it.
    """

    radius_km: Optional[float] = None


def build_context(
    *,
    user_id: Optional[str] = None,
    location: Optional[dict] = None,
    family_code: Optional[str] = None,
) -> dict[str, Any]:
    """Trusted tool context. The chat endpoint fills `user_id` from the authenticated demo session
    (after its CSRF check), and `location`/`family_code` from the UI. Never from model output."""
    return {"user_id": user_id, "location": location, "family_code": family_code}


def _context_user(context: dict) -> Optional[str]:
    user_id = context.get("user_id")
    return user_id if isinstance(user_id, str) and user_id else None


def _context_location(context: dict) -> Optional[tuple[float, float]]:
    """(lat, lng) when the app supplied a usable location, else None."""
    location = context.get("location")
    if not isinstance(location, dict):
        return None
    lat, lng = as_finite_float(location.get("lat")), as_finite_float(location.get("lng"))
    if lat is None or lng is None or not -90 <= lat <= 90 or not -180 <= lng <= 180:
        return None
    return lat + 0.0, lng + 0.0


def _family(
    args: dict, context: dict, limits: TurnLimits | None,
) -> tuple[str | None, dict[str, Any] | None]:
    selected = context.get("family_code")
    confirmed = selected if isinstance(selected, str) and selected in FAMILY_CODES else None
    requested = args.get("family_code")  # the tool's field validator already ran
    if limits is None:
        return requested or confirmed, None
    if requested and confirmed and requested != confirmed:
        return None, _invalid_input([_detail(
            "family_code", "OUT_OF_RANGE",
            f"Nhóm pin đã chọn trong lượt này là {confirmed}. Chỉ đổi nhóm khi người dùng yêu cầu.",
        )])
    return confirmed, None


# ---------------------------------------------------------------------------
# Results
# ---------------------------------------------------------------------------

def _ok(data: dict) -> dict[str, Any]:
    return {"ok": True, "data": data}


def _detail(field: str, reason: str, message: str) -> dict:
    return {"field": field, "reason": reason, "message": message}


def _invalid_input(details: list) -> dict[str, Any]:
    return make_tool_error("INVALID_INPUT", "Một hoặc nhiều tham số không hợp lệ.", details)


def _session_required() -> dict[str, Any]:
    return make_tool_error(
        "SESSION_REQUIRED",
        "Chưa có phiên người dùng demo. Hãy mời người dùng chọn USER-A hoặc USER-B trong ứng dụng.",
    )


def _internal_error() -> dict[str, Any]:
    return make_tool_error("INTERNAL_ERROR", SAFE_FALLBACK_MESSAGES["TOOL_INTERNAL_ERROR"])


def _missing_context(location_missing: bool, family_missing: bool) -> dict[str, Any]:
    """LOCATION_REQUIRED also lists family_code when both are missing, so the model asks once (§5.2)."""
    family_detail = _detail("family_code", "REQUIRED", "Chưa xác định được nhóm pin (FAM_A hoặc FAM_B).")
    if location_missing:
        details = [_detail("location", "REQUIRED", "Chưa có tọa độ vị trí từ ứng dụng.")]
        if family_missing:
            details.append(family_detail)
            message = (
                "Chưa có vị trí và nhóm pin. Hãy đề nghị người dùng chia sẻ hoặc chọn vị trí "
                "cùng nhóm pin trong ứng dụng."
            )
        else:
            message = "Chưa có vị trí. Hãy đề nghị người dùng chia sẻ hoặc chọn vị trí trong ứng dụng."
        return make_tool_error("LOCATION_REQUIRED", message, details)
    return make_tool_error(
        "FAMILY_REQUIRED",
        "Chưa xác định được nhóm pin. Hãy hỏi người dùng chọn FAM_A hoặc FAM_B; không suy đoán từ hãng xe.",
        [family_detail],
    )


def _beyond_radius(field: str, what: str, limit: float) -> dict[str, Any]:
    return _invalid_input([_detail(
        field,
        "OUT_OF_RANGE",
        f"{what} vượt bán kính {limit:g} km đã dùng trong lượt này. Không tự nới bán kính: "
        "hãy báo kết quả và hỏi người dùng trước khi tìm hoặc đặt xa hơn.",
    )])


def _from_api_error(exc: ApiError, field_names: Optional[dict] = None) -> dict[str, Any]:
    """Pass a service rejection through unchanged (code, message, details). A code outside the tool
    contract would mean a service bug, so it becomes INTERNAL_ERROR instead of leaking."""
    if exc.code not in TOOL_ERROR_CODES:
        logger.error("Service error %s has no ToolError equivalent", exc.code)
        return _internal_error()
    names = field_names or {}
    details = [{**d, "field": names.get(d["field"], d["field"])} for d in exc.details]
    return make_tool_error(exc.code, exc.message, details)


# ---------------------------------------------------------------------------
# Argument validation (same JSON field rules as the HTTP bodies, AD-06)
# ---------------------------------------------------------------------------

def _check_radius(issues: Issues, value) -> None:
    number = as_finite_float(value)
    if number is None:
        issues.add("radius_km", "NOT_A_NUMBER", "radius_km phải là số hợp lệ.")
    elif number <= 0:
        issues.add("radius_km", "NOT_POSITIVE", "radius_km phải lớn hơn 0.")


def _check_unknown(issues: Issues, args: dict, allowed: tuple) -> None:
    for name in args:
        if name not in allowed:
            issues.add(name, "UNKNOWN_PARAM", f"Tham số {name} không được hỗ trợ.")


def _validate_search_params(args: dict[str, Any]) -> list[dict]:
    issues = Issues()
    if "service_type" not in args:
        issues.add("service_type", "REQUIRED", "service_type là bắt buộc.")
    elif not isinstance(args["service_type"], str):
        issues.add("service_type", "INVALID_FORMAT", "service_type phải là chuỗi.")
    elif args["service_type"] not in SERVICE_TYPES:
        issues.add("service_type", "NOT_IN_ENUM", f"service_type phải là một trong: {', '.join(SERVICE_TYPES)}.")
    if "family_code" in args:
        check_family(issues, args)
    if "only_open" in args and not isinstance(args["only_open"], bool):
        issues.add("only_open", "NOT_BOOLEAN", "only_open phải là true hoặc false.")
    if "radius_km" in args:
        _check_radius(issues, args["radius_km"])
    _check_unknown(issues, args, SEARCH_PARAMS)
    return issues.items


def _validate_detail_params(args: dict[str, Any]) -> list[dict]:
    issues = Issues()
    check_station_id(issues, args, required=True)
    if "family_code" in args:
        check_family(issues, args)
    _check_unknown(issues, args, DETAIL_PARAMS)
    return issues.items


def _validate_draft_params(args: dict[str, Any]) -> list[dict]:
    """prepare_reservation_draft: the schema's `oneOf`, `const` and `dependentRequired`, enforced
    here because provider adapters strip them before the model sees the schema."""
    issues = Issues()
    has_station, has_nearest = "station_id" in args, "use_nearest" in args
    if has_station:
        check_station_id(issues, args, required=True)
    if has_nearest:
        if not isinstance(args["use_nearest"], bool):
            issues.add("use_nearest", "NOT_BOOLEAN", "use_nearest phải là boolean true.")
        elif args["use_nearest"] is not True:
            issues.add("use_nearest", "NOT_IN_ENUM", "use_nearest chỉ nhận giá trị true.")
    if not has_station and not has_nearest:
        issues.add("station_id", "ONE_OF_REQUIRED", "Cần đúng một trong hai: station_id hoặc use_nearest = true.")
    elif has_station and has_nearest:
        issues.add("use_nearest", "MUTUALLY_EXCLUSIVE", "Chỉ được gửi một trong hai: station_id hoặc use_nearest.")
    if "family_code" in args:
        check_family(issues, args)
    check_quantity(issues, args)  # BR-05: only the JSON integer 1, exactly as the form
    if "radius_km" in args:
        if has_station and not has_nearest:  # dependentRequired: radius_km needs use_nearest
            issues.add("radius_km", "MUTUALLY_EXCLUSIVE", "radius_km chỉ dùng được với use_nearest = true.")
        else:
            _check_radius(issues, args["radius_km"])
    _check_unknown(issues, args, DRAFT_PARAMS)
    return issues.items


def _bound_radius(limits: Optional[TurnLimits], requested: Optional[float]) -> tuple[Optional[float], Optional[dict]]:
    """(radius to use, error) under the turn's limit. Narrowing tightens the limit; widening is refused."""
    if limits is None:
        return requested, None
    if limits.radius_km is not None:
        if requested is None:
            return limits.radius_km, None
        if requested > limits.radius_km:
            return None, _beyond_radius("radius_km", f"radius_km = {requested:g} km", limits.radius_km)
    if requested is not None:
        limits.radius_km = requested
    return requested, None


def _station_outside_limit(
    services: ToolServices, station_id: str, family: str, location: tuple[float, float], limit: float,
) -> Optional[dict]:
    """A station named by id must lie inside the turn's radius (read only, nothing is written)."""
    try:
        station = services.stations.detail(
            DetailQuery(station_id=station_id, family_code=family, lat=location[0], lng=location[1])
        )["station"]
    except ApiError as exc:
        return _from_api_error(exc)
    if station["distance_km"] > limit:
        return _beyond_radius("station_id", f"Trạm {station_id} cách {station['distance_display']},", limit)
    return None


# ---------------------------------------------------------------------------
# Public dispatch
# ---------------------------------------------------------------------------

def execute_tool(
    tool_name: str,
    tool_args: Any,
    context: dict[str, Any],
    services: Optional[ToolServices] = None,
    limits: Optional[TurnLimits] = None,
) -> dict[str, Any]:
    """Validate a tool call, inject trusted context and run it on the backend services.

    Args:
        tool_name: The name the model requested (must be in the allowlist).
        tool_args: Arguments the model produced.
        context: Trusted context from the chat endpoint (see build_context):
            - user_id: demo user of the authenticated session, or None
            - location: {"lat": float, "lng": float} or None
            - family_code: battery family selected in the UI, or None
        services: Backend services; defaults to seed-fixture stations without reservations.
        limits: The turn's TurnLimits, shared by all calls of one user message (the orchestrator
            passes one). None: the call is checked on its own.

    Returns:
        Canonical ToolResult: {"ok": True, "data": ...} or {"ok": False, "error": ...}.
        Unexpected exceptions (database down, ...) propagate; the orchestrator turns them
        into INTERNAL_ERROR with the MANUAL_FORM fallback.
    """
    if load_tool_schemas().get_tool(tool_name) is None:
        logger.warning("Tool not in allowlist: %s", tool_name)
        return make_tool_error("TOOL_NOT_ALLOWED", f"Công cụ '{tool_name}' không nằm trong danh sách cho phép.")
    if not isinstance(tool_args, dict):
        return _invalid_input([_detail("parameters", "INVALID_FORMAT", "Tham số công cụ phải là một đối tượng JSON.")])

    context = context if isinstance(context, dict) else {}
    services = services or default_services()
    if tool_name == "search_stations":
        return _execute_search(tool_args, context, services, limits)
    if tool_name == "get_station_detail":
        return _execute_detail(tool_args, context, services, limits)
    if tool_name == "prepare_reservation_draft":
        return _execute_draft(tool_args, context, services, limits)
    logger.error("Allowlisted tool %s has no handler", tool_name)
    return _internal_error()


def _execute_search(args: dict, context: dict, services: ToolServices, limits: Optional[TurnLimits]) -> dict[str, Any]:
    """search_stations == GET /api/v1/stations with lat/lng injected (§5.3)."""
    errors = _validate_search_params(args)
    if errors:
        return _invalid_input(errors)
    family, error = _family(args, context, limits)
    if error:
        return error
    location = _context_location(context)
    if location is None or family is None:
        return _missing_context(location is None, family is None)
    radius, error = _bound_radius(limits, as_finite_float(args["radius_km"]) if "radius_km" in args else None)
    if error:
        return error
    query = SearchQuery(
        lat=location[0],
        lng=location[1],
        service_type=args["service_type"],
        family_code=family,
        only_open=args.get("only_open", True),
        radius_km=radius,
    )
    return _ok(services.stations.search(query))


def _execute_detail(args: dict, context: dict, services: ToolServices, limits: TurnLimits | None) -> dict[str, Any]:
    """get_station_detail == GET /api/v1/stations/{station_id}, lat/lng injected when known (§5.3)."""
    errors = _validate_detail_params(args)
    if errors:
        return _invalid_input(errors)
    family, error = _family(args, context, limits)
    if error:
        return error
    location = _context_location(context)
    query = DetailQuery(
        station_id=args["station_id"],
        family_code=family,
        lat=location[0] if location else None,
        lng=location[1] if location else None,
    )
    try:
        return _ok(services.stations.detail(query))
    except ApiError as exc:
        return _from_api_error(exc)


def _execute_draft(args: dict, context: dict, services: ToolServices, limits: Optional[TurnLimits]) -> dict[str, Any]:
    """prepare_reservation_draft == POST /api/v1/reservation-drafts for the session user (§6.4).

    Same check order as the HTTP route: session, then input, then business rules. Missing
    context and the turn's radius limit are checked before the database is written, so nothing
    is written on any rejection.
    """
    user_id = _context_user(context)
    if user_id is None:
        return _session_required()
    errors = _validate_draft_params(args)
    if errors:
        return _invalid_input(errors)
    use_nearest = "use_nearest" in args
    family, error = _family(args, context, limits)
    if error:
        return error
    location = _context_location(context)
    radius_limit = limits.radius_km if limits is not None else None
    location_required = use_nearest or radius_limit is not None
    if (location_required and location is None) or family is None:
        return _missing_context(location_required and location is None, family is None)
    if services.reservations is None:
        logger.error("prepare_reservation_draft needs the reservation service (DATABASE_URL)")
        return _internal_error()

    body: dict[str, Any] = {"family_code": family, "quantity": args["quantity"]}
    if use_nearest:
        radius, error = _bound_radius(limits, as_finite_float(args["radius_km"]) if "radius_km" in args else None)
        if error:
            return error
        nearest = {"lat": location[0], "lng": location[1]}
        if radius is not None:
            nearest["radius_km"] = radius
        body["nearest"] = nearest
    else:
        if radius_limit is not None and location is not None:
            error = _station_outside_limit(services, args["station_id"], family, location, radius_limit)
            if error:
                return error
        body["station_id"] = args["station_id"]
    try:
        draft = services.reservations.create_draft(user_id, parse_draft_request(body))
    except ApiError as exc:
        return _from_api_error(exc, _DRAFT_FIELD_NAMES)
    return _ok({"is_simulated": True, "draft": draft})
