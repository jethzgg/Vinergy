"""HTTP routes for Google OAuth 2.0 login, unified driver profile, and simulated partner links."""

from __future__ import annotations

from urllib.parse import urlencode

from fastapi import APIRouter, Request, Response
from fastapi.responses import RedirectResponse
from starlette.concurrency import run_in_threadpool

from app import demo_session
from app.auth.google_oauth import GOOGLE_CALLBACK_PATH, OAUTH_STATE_COOKIE, OAUTH_STATE_TTL_SECONDS
from app.auth.rate_limit import limit_client
from app.auth.service import PARTNER_CATALOG, DriverAuthService
from app.core.config import get_settings
from app.errors import ApiError, JsonUtf8Response
from app.reservations.router import NoStoreRoute
from app.reservations.validation import check_content_type, parse_json_object

router = APIRouter(prefix="/api/v1", tags=["driver-auth"], route_class=NoStoreRoute)


def _service(request: Request) -> DriverAuthService:
    service = getattr(request.app.state, "driver_auth_service", None)
    if service is None:
        raise ApiError(
            500,
            "INTERNAL_ERROR",
            "Chức năng đăng nhập Google và liên kết tài xế cần cơ sở dữ liệu PostgreSQL (DATABASE_URL).",
        )
    return service


@router.get("/auth/config", response_class=JsonUtf8Response)
async def get_auth_config(request: Request) -> JsonUtf8Response:
    """Public auth capability flags so the UI knows whether Google OAuth / demo login are active."""
    service = getattr(request.app.state, "driver_auth_service", None)
    if service is not None:
        return JsonUtf8Response(service.public_config(), status_code=200)
    return JsonUtf8Response(
        {
            "google_oauth_configured": False,
            "demo_login_enabled": False,
            "partner_link_demo_enabled": False,
            "partners": list(PARTNER_CATALOG.values()),
        },
        status_code=200,
    )


@router.get("/auth/google/login")
async def google_login(request: Request) -> Response:
    """Start Google OAuth 2.0 Authorization Code + PKCE flow."""
    service = _service(request)
    await limit_client(request, "google-login", get_settings().auth_google_limit)
    authorize_url, signed_state = await run_in_threadpool(service.start_google_login)
    response = RedirectResponse(url=authorize_url, status_code=302)
    response.set_cookie(
        key=OAUTH_STATE_COOKIE,
        value=signed_state,
        max_age=OAUTH_STATE_TTL_SECONDS,
        path=GOOGLE_CALLBACK_PATH,
        httponly=True,
        secure=service.cookie_secure,
        samesite="lax",
    )
    return response


@router.get("/auth/google/callback")
async def google_callback(request: Request) -> Response:
    """Handle Google OAuth callback, verify id_token, issue vinergy_sid, and redirect to UI."""
    service = _service(request)
    await limit_client(request, "google-callback", get_settings().auth_google_limit)
    oauth_error = request.query_params.get("error")
    if oauth_error:
        error_code = "access_denied" if oauth_error == "access_denied" else "GOOGLE_OAUTH_FAILED"
        url = f"{service.frontend_origin}/?{urlencode({'auth_error': error_code})}"
        response = RedirectResponse(url=url, status_code=302)
        response.delete_cookie(OAUTH_STATE_COOKIE, path=GOOGLE_CALLBACK_PATH)
        return response

    code = request.query_params.get("code")
    state = request.query_params.get("state")
    state_cookie = request.cookies.get(OAUTH_STATE_COOKIE)
    previous_sid = request.cookies.get(demo_session.SESSION_COOKIE)

    try:
        raw_sid, _ = await run_in_threadpool(
            service.complete_google_login,
            code=code,
            state=state,
            state_cookie=state_cookie,
            previous_raw_sid=previous_sid,
        )
    except ApiError as exc:
        if "text/html" in request.headers.get("accept", ""):
            url = f"{service.frontend_origin}/?{urlencode({'auth_error': exc.code})}"
            response = RedirectResponse(url=url, status_code=302)
            response.delete_cookie(OAUTH_STATE_COOKIE, path=GOOGLE_CALLBACK_PATH)
            return response
        raise

    response = RedirectResponse(url=f"{service.frontend_origin}/?auth=google_ok", status_code=302)
    response.delete_cookie(OAUTH_STATE_COOKIE, path=GOOGLE_CALLBACK_PATH)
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


@router.get("/auth/me", response_class=JsonUtf8Response)
async def auth_me(request: Request) -> JsonUtf8Response:
    """Return active authenticated driver (Google or Demo), CSRF token, and linked partner accounts."""
    raw_sid = request.cookies.get(demo_session.SESSION_COOKIE)
    if raw_sid is None:
        raise demo_session.session_required()
    service = _service(request)
    await limit_client(request, "profile", get_settings().auth_profile_limit)
    payload = await run_in_threadpool(service.get_me, raw_sid)
    return JsonUtf8Response(payload, status_code=200)


@router.delete("/auth/session", status_code=204)
async def auth_logout(request: Request) -> Response:
    """Revoke active session (requires X-CSRF-Token) and clear vinergy_sid cookie."""
    service = _service(request)
    raw_sid = request.cookies.get(demo_session.SESSION_COOKIE)
    csrf_token = request.headers.get(demo_session.CSRF_HEADER)
    await run_in_threadpool(service.logout, raw_sid, csrf_token)
    # Revocation is authoritative. A late Set-Cookie deletion could erase a new session from another tab.
    return Response(status_code=204)


@router.get("/driver/links", response_class=JsonUtf8Response)
async def list_driver_links(request: Request) -> JsonUtf8Response:
    """Return active partner links owned by the authenticated driver."""
    service = _service(request)
    raw_sid = request.cookies.get(demo_session.SESSION_COOKIE)
    links = await run_in_threadpool(service.list_partner_links, raw_sid)
    return JsonUtf8Response({"is_simulated": True, "links": links}, status_code=200)


@router.post("/driver/links/{partner_code}/start", response_class=JsonUtf8Response)
async def start_driver_link(partner_code: str, request: Request) -> JsonUtf8Response:
    """Issue a session-bound link_state token to begin simulated partner OAuth linking."""
    service = _service(request)
    raw_sid = request.cookies.get(demo_session.SESSION_COOKIE)
    csrf_token = request.headers.get(demo_session.CSRF_HEADER)
    payload = await run_in_threadpool(service.start_partner_link, raw_sid, csrf_token, partner_code)
    return JsonUtf8Response(payload, status_code=200)


@router.post("/driver/links/{partner_code}/complete", response_class=JsonUtf8Response, status_code=201)
async def complete_driver_link(partner_code: str, request: Request) -> JsonUtf8Response:
    """Complete simulated partner OAuth linking after verifying session-bound link_state."""
    service = _service(request)
    body = await request.body()
    check_content_type(request.headers.get("content-type"), has_body=bool(body))
    data = parse_json_object(body)
    raw_sid = request.cookies.get(demo_session.SESSION_COOKIE)
    csrf_token = request.headers.get(demo_session.CSRF_HEADER)
    payload = await run_in_threadpool(service.complete_partner_link, raw_sid, csrf_token, partner_code, data)
    return JsonUtf8Response(payload, status_code=201)


@router.delete("/driver/links/{link_id}", status_code=204)
async def delete_driver_link(link_id: str, request: Request) -> Response:
    """Revoke a partner link owned by the authenticated driver (requires X-CSRF-Token)."""
    service = _service(request)
    raw_sid = request.cookies.get(demo_session.SESSION_COOKIE)
    csrf_token = request.headers.get(demo_session.CSRF_HEADER)
    await run_in_threadpool(service.revoke_partner_link, raw_sid, csrf_token, link_id)
    return Response(status_code=204)
