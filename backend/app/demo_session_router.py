"""HTTP adapter for demo-session lifecycle (WBS 2.2.3, api_contracts §3)."""

from __future__ import annotations

from fastapi import APIRouter, Request, Response
from starlette.concurrency import run_in_threadpool

from app import demo_session
from app.auth.rate_limit import limit_client
from app.core.config import get_settings
from app.errors import ApiError, JsonUtf8Response
from app.reservations.router import NoStoreRoute
from app.reservations.validation import check_content_type, parse_json_object

router = APIRouter(prefix="/api/v1", tags=["demo-session"], route_class=NoStoreRoute)


def _service(request: Request) -> demo_session.DemoSessionService:
    service = getattr(request.app.state, "demo_session_service", None)
    if service is None:
        raise ApiError(500, "INTERNAL_ERROR", "Chức năng phiên demo cần cơ sở dữ liệu PostgreSQL (DATABASE_URL).")
    return service


@router.post("/demo-session", response_class=JsonUtf8Response, status_code=201)
async def create_demo_session(request: Request) -> JsonUtf8Response:
    """Issue a new demo session cookie and CSRF token for USER-A or USER-B."""
    service = _service(request)
    if not service.demo_login_enabled:
        raise ApiError(404, "ROUTE_NOT_FOUND", "Không tìm thấy đường dẫn yêu cầu.")
    await limit_client(request, "demo-login", get_settings().auth_demo_limit)
    body = await request.body()
    check_content_type(request.headers.get("content-type"), has_body=bool(body))
    data = parse_json_object(body)
    demo_user = demo_session.parse_demo_session_request(data, request.query_params.keys())
    previous_sid = request.cookies.get(demo_session.SESSION_COOKIE)
    raw_sid, payload = await run_in_threadpool(service.create_session, demo_user, previous_sid)
    response = JsonUtf8Response(payload, status_code=201)
    response.set_cookie(
        key=demo_session.SESSION_COOKIE,
        value=raw_sid,
        max_age=service.ttl_minutes * 60,
        path="/",
        httponly=True,
        secure=service.cookie_secure,
        samesite="lax",
    )
    return response


@router.get("/demo-session", response_class=JsonUtf8Response)
async def get_demo_session(request: Request) -> JsonUtf8Response:
    """Return active demo user and CSRF token for the current session cookie."""
    service = _service(request)
    raw_sid = request.cookies.get(demo_session.SESSION_COOKIE)
    payload = await run_in_threadpool(service.get_session, raw_sid)
    if request.query_params:
        issues = [
            {"field": k, "reason": "UNKNOWN_PARAM", "message": f"Tham số {k} không được hỗ trợ."}
            for k in request.query_params.keys()
        ]
        raise ApiError.invalid_input(issues)
    return JsonUtf8Response(payload, status_code=200)


@router.delete("/demo-session", status_code=204)
async def delete_demo_session(request: Request) -> Response:
    """Revoke the active session (requires X-CSRF-Token) and clear the session cookie."""
    service = _service(request)
    raw_sid = request.cookies.get(demo_session.SESSION_COOKIE)
    csrf_token = request.headers.get(demo_session.CSRF_HEADER)
    await run_in_threadpool(service.delete_session, raw_sid, csrf_token, list(request.query_params.keys()))
    response = Response(status_code=204)
    response.delete_cookie(
        key=demo_session.SESSION_COOKIE,
        path="/",
        httponly=True,
        secure=service.cookie_secure,
        samesite="lax",
    )
    return response
