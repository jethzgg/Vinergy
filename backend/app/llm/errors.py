"""Canonical LLM error contracts and MANUAL_FORM fallback helpers (WBS 3.2.1).

Shared by the LLM orchestrator, tool adapters, spike router, and Sprint 3 chat endpoint
(api_contracts §2.2, §5.4-§5.6, tool_schemas.json v2.0, AE-21).
"""

from __future__ import annotations

from typing import Any

from fastapi import Request

from app.errors import JsonUtf8Response, new_request_id

FALLBACK_MANUAL_FORM = "MANUAL_FORM"

# Canonical 13 ToolError codes matching docs/architecture/tool_schemas.json v2.0 ($defs.ToolError.code).
TOOL_ERROR_CODES: frozenset[str] = frozenset(
    {
        "INVALID_INPUT",
        "LOCATION_REQUIRED",
        "FAMILY_REQUIRED",
        "SESSION_REQUIRED",
        "SESSION_EXPIRED",
        "STATION_NOT_FOUND",
        "STATION_NOT_ELIGIBLE",
        "NO_ELIGIBLE_STATION",
        "DRAFT_NOT_FOUND",
        "DRAFT_STALE",
        "DRAFT_ALREADY_USED",
        "TOOL_NOT_ALLOWED",
        "INTERNAL_ERROR",
    }
)

# HTTP status mapping for chat-level failures that always offer the MANUAL_FORM fallback.
FALLBACK_ERROR_STATUS: dict[str, int] = {
    "RATE_LIMITED": 429,
    "INTERNAL_ERROR": 500,
    "UPSTREAM_UNAVAILABLE": 503,
    "UPSTREAM_TIMEOUT": 504,
}

# Safe, honest Vietnamese fallback messages (never invent booking success or empty station lists).
SAFE_FALLBACK_MESSAGES: dict[str, str] = {
    "UPSTREAM_TIMEOUT": (
        "Không nhận được phản hồi từ nhà cung cấp AI trong thời gian cho phép. "
        "Vui lòng thử lại hoặc sử dụng biểu mẫu (form) tìm kiếm/đặt pin thủ công."
    ),
    "UPSTREAM_UNAVAILABLE": (
        "Không thể kết nối hoặc nhà cung cấp AI gặp lỗi. "
        "Vui lòng thử lại hoặc sử dụng biểu mẫu (form) tìm kiếm/đặt pin thủ công."
    ),
    "RATE_LIMITED": (
        "Bạn đã vượt giới hạn số lượt chat trong một phút. "
        "Vui lòng đợi một lát hoặc sử dụng biểu mẫu (form) tìm kiếm/đặt pin thủ công."
    ),
    "MAX_TOOL_ROUNDS": (
        "Xin lỗi, trợ lý chưa thể hoàn tất yêu cầu trong số vòng xử lý cho phép. "
        "Vui lòng sử dụng biểu mẫu (form) tìm kiếm/đặt pin thủ công."
    ),
    "MAX_TOOL_CALLS": (
        "Xin lỗi, yêu cầu vượt quá giới hạn số lần gọi công cụ trong một lượt. "
        "Vui lòng sử dụng biểu mẫu (form) tìm kiếm/đặt pin thủ công."
    ),
    "TOOL_INTERNAL_ERROR": (
        "Hệ thống dữ liệu gặp sự cố tạm thời khi xử lý công cụ. "
        "Chưa có đơn nào được tạo thêm; vui lòng thử lại hoặc dùng biểu mẫu (form) thủ công."
    ),
    "EMPTY_REPLY": (
        "Xin lỗi, trợ lý AI không tạo được phản hồi hợp lệ. "
        "Vui lòng thử lại hoặc sử dụng biểu mẫu (form) tìm kiếm/đặt pin thủ công."
    ),
}


def make_tool_error(code: str, message: str, details: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """Build a canonical ToolResult error dict validated against TOOL_ERROR_CODES."""
    if code not in TOOL_ERROR_CODES:
        raise ValueError(f"Unsupported ToolError code: {code!r}")
    return {
        "ok": False,
        "error": {
            "code": code,
            "message": message,
            "details": list(details) if details else [],
        },
    }


def should_offer_manual_form_fallback(tool_result: dict[str, Any]) -> bool:
    """Return True when a tool result represents a service failure warranting MANUAL_FORM fallback."""
    if tool_result.get("ok") is not False:
        return False
    error = tool_result.get("error")
    return isinstance(error, dict) and error.get("code") == "INTERNAL_ERROR"


def build_fallback_error_response(
    request: Request,
    code: str,
    message: str,
    *,
    status: int | None = None,
    retry_after: int | None = None,
    details: list[dict[str, Any]] | None = None,
) -> JsonUtf8Response:
    """Build a standard ErrorEnvelope with fallback='MANUAL_FORM', X-Request-Id and Cache-Control: no-store."""
    http_status = status if status is not None else FALLBACK_ERROR_STATUS.get(code, 500)
    request_id = getattr(request.state, "request_id", None) or new_request_id()
    headers = {
        "X-Request-Id": request_id,
        "Cache-Control": "no-store",
    }
    if retry_after is not None:
        headers["Retry-After"] = str(max(1, int(retry_after)))
    return JsonUtf8Response(
        status_code=http_status,
        headers=headers,
        content={
            "error": {
                "code": code,
                "message": message,
                "details": list(details) if details else [],
            },
            "request_id": request_id,
            "fallback": FALLBACK_MANUAL_FORM,
        },
    )
