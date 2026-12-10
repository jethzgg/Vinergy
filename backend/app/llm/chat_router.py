"""Authenticated Sprint 3 chat endpoint. Confirmation stays in the reservation API."""
from __future__ import annotations

import hashlib
import math
import re
from typing import Any

from fastapi import APIRouter, Request
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from app import demo_session
from app.errors import ApiError, JsonUtf8Response
from app.core.config import get_settings
from app.llm.errors import SAFE_FALLBACK_MESSAGES, build_fallback_error_response
from app.llm.limits import InMemoryRateLimiter
from app.llm.orchestrator import LLMOrchestrator
from app.llm.spike_router import _create_provider
from app.reservations.router import NoStoreRoute
from app.reservations.validation import UUID_RE, check_content_type, parse_json_object

router = APIRouter(prefix='/api/v1', tags=['chat'], route_class=NoStoreRoute)
rate_limiter = InMemoryRateLimiter()


def parse_chat_request(body: dict[str, Any], query_names=()) -> tuple[str, dict[str, Any]]:
    issues = []
    def issue(field: str, reason: str, message: str) -> None:
        issues.append({'field': field, 'reason': reason, 'message': message})
    message = body.get('message')
    if not isinstance(message, str):
        issue('message', 'REQUIRED' if message is None else 'INVALID_FORMAT', 'Cần tin nhắn dạng văn bản.')
    elif not message.strip():
        issue('message', 'EMPTY', 'Tin nhắn không được để trống.')
    elif len(message.strip()) > 1000:
        issue('message', 'TOO_LONG', 'Tin nhắn tối đa 1000 ký tự.')
    if isinstance(message, str):
        coordinates = r"(?<![\w.])-?\d{1,3}\.\d+\s*[,;\s]\s*-?\d{1,3}\.\d+(?![\w.])"
        named_coordinate = r"(?i)\b(?:lat|lng|latitude|longitude)\s*[:=]\s*-?\d"
        if re.search(coordinates, message) or re.search(named_coordinate, message):
            issue('message', 'INVALID_FORMAT', 'Vui lòng chọn vị trí qua ứng dụng thay vì nhập tọa độ vào tin nhắn.')
    context = body.get('context')
    if not isinstance(context, dict):
        issue('context', 'REQUIRED' if context is None else 'INVALID_FORMAT', 'Cần ngữ cảnh ứng dụng.')
        context = {}
    for name in ('location', 'family_code'):
        if name not in context:
            issue('context.' + name, 'REQUIRED', 'Trường này là bắt buộc; có thể để null.')
    location = context.get('location')
    if location is not None:
        if not isinstance(location, dict):
            issue('context.location', 'INVALID_FORMAT', 'Vị trí phải là đối tượng.')
        else:
            for name, limit in [('lat', 90), ('lng', 180)]:
                value = location.get(name)
                if type(value) not in (int, float) or abs(value) > limit or not math.isfinite(value):
                    issue('context.location.' + name, 'INVALID_FORMAT', 'Tọa độ không hợp lệ.')
            for name in location:
                if name not in ('lat', 'lng'):
                    issue('context.location.' + name, 'UNKNOWN_FIELD', 'Trường không được hỗ trợ.')
    family = context.get('family_code')
    if family is not None and (not isinstance(family, str) or family not in ('FAM_A', 'FAM_B')):
        issue('context.family_code', 'NOT_IN_ENUM', 'Chọn FAM_A hoặc FAM_B.')
    draft_id = context.get('active_draft_id')
    if draft_id is not None and (not isinstance(draft_id, str) or not UUID_RE.fullmatch(draft_id)):
        issue('context.active_draft_id', 'INVALID_FORMAT', 'Mã bản nháp không hợp lệ.')
    for name in context:
        if name not in ('location', 'family_code', 'active_draft_id'):
            issue('context.' + name, 'UNKNOWN_FIELD', 'Trường không được hỗ trợ.')
    for name in body:
        if name not in ('message', 'context'):
            issue(name, 'UNKNOWN_FIELD', 'Trường không được hỗ trợ.')
    for name in dict.fromkeys(query_names):
        issue(name, 'UNKNOWN_PARAM', 'Tham số không được hỗ trợ.')
    if issues:
        raise ApiError.invalid_input(issues)
    return message.strip(), {'location': location, 'family_code': family, 'active_draft_id': draft_id}


async def _handle_chat(request: Request) -> JsonUtf8Response:
    service = request.app.state.reservation_service
    if service is None:
        return build_fallback_error_response(request, 'UPSTREAM_UNAVAILABLE', SAFE_FALLBACK_MESSAGES['UPSTREAM_UNAVAILABLE'], status=503)
    sid = request.cookies.get(demo_session.SESSION_COOKIE)
    user_id = await run_in_threadpool(service.authenticate, sid)
    raw = await request.body()
    check_content_type(request.headers.get('content-type'), has_body=bool(raw))
    service.check_csrf(sid, request.headers.get(demo_session.CSRF_HEADER))
    message, context = parse_chat_request(parse_json_object(raw), request.query_params.keys())
    draft_id = context.pop('active_draft_id')
    if draft_id is not None:
        context['active_draft'] = await run_in_threadpool(service.get_draft, user_id, draft_id)
    try:
        settings = get_settings()
    except ValidationError:
        return build_fallback_error_response(request, 'UPSTREAM_UNAVAILABLE', SAFE_FALLBACK_MESSAGES['UPSTREAM_UNAVAILABLE'], status=503)
    session_key = hashlib.sha256(sid.encode('utf-8')).hexdigest()
    allowed, retry_after = rate_limiter.is_allowed(session_key, settings.llm_rate_limit_per_minute)
    if not allowed:
        return build_fallback_error_response(request, 'RATE_LIMITED', SAFE_FALLBACK_MESSAGES['RATE_LIMITED'], status=429, retry_after=retry_after)
    try:
        provider = _create_provider()
    except Exception:  # Do not expose provider SDK exceptions or credentials.
        return build_fallback_error_response(request, 'UPSTREAM_UNAVAILABLE', SAFE_FALLBACK_MESSAGES['UPSTREAM_UNAVAILABLE'], status=503)
    context.update(user_id=user_id, station_service=request.app.state.station_service, reservation_service=service)
    try:
        orchestrator = LLMOrchestrator(provider, use_versioned_prompt=True)
        result = await run_in_threadpool(orchestrator.handle, message=message, context=context)
    except Exception:
        # Do not disclose prompt, session data, SQL, or upstream exception strings.
        return build_fallback_error_response(request, 'INTERNAL_ERROR', SAFE_FALLBACK_MESSAGES['TOOL_INTERNAL_ERROR'], status=500)
    if result.retry_after is not None:
        return build_fallback_error_response(request, 'RATE_LIMITED', SAFE_FALLBACK_MESSAGES['RATE_LIMITED'], status=429, retry_after=result.retry_after)
    if result.upstream_error:
        status = 504 if result.upstream_error == 'UPSTREAM_TIMEOUT' else 503
        return build_fallback_error_response(request, result.upstream_error, SAFE_FALLBACK_MESSAGES[result.upstream_error], status=status)
    return JsonUtf8Response({'reply': result.reply, 'tool_results': result.tool_results, 'fallback': result.fallback})


@router.post('/chat', response_class=JsonUtf8Response)
async def chat(request: Request) -> JsonUtf8Response:
    try:
        return await _handle_chat(request)
    except ApiError as exc:
        if exc.status in (429, 500, 503, 504):
            codes = {429: 'RATE_LIMITED', 500: 'INTERNAL_ERROR', 503: 'UPSTREAM_UNAVAILABLE', 504: 'UPSTREAM_TIMEOUT'}
            code = codes[exc.status]
            message_key = 'TOOL_INTERNAL_ERROR' if code == 'INTERNAL_ERROR' else code
            retry = exc.headers.get('Retry-After', '1')
            retry_after = max(1, int(retry)) if exc.status == 429 and str(retry).isdigit() else None
            return build_fallback_error_response(request, code, SAFE_FALLBACK_MESSAGES[message_key], status=exc.status, retry_after=retry_after)
        raise
    except Exception:
        # Database/SDK exceptions can contain secrets; never log raw exception text.
        return build_fallback_error_response(request, 'INTERNAL_ERROR', SAFE_FALLBACK_MESSAGES['TOOL_INTERNAL_ERROR'], status=500)
