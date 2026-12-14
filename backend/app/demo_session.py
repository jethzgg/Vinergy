"""Demo-session guard: who is calling, and is the CSRF token right (api_contracts §3, Reservation_Design §4.1).

Only the *reading* side lives here (2.2.1 needs an authenticated user). Creating and
revoking sessions (`POST/GET/DELETE /api/v1/demo-session`) belongs to 2.2.3 (M2) and
should reuse `session_token_hash` and `csrf_token_for` so both sides agree.

Cookie `vinergy_sid` carries `raw_sid`: 32 random bytes, base64url without padding.
- `user_session.session_token_hash` = hex HMAC-SHA256(SESSION_SECRET, raw_sid)
- `csrf_token` = base64url(HMAC-SHA256(SESSION_SECRET, "csrf:" + raw_sid))
Both HMACs are computed over the cookie text exactly as sent. Never log either value.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Callable, Iterable, Optional

from app.core.config import DEFAULT_SESSION_SECRET
from app.errors import ApiError

SESSION_COOKIE = "vinergy_sid"
CSRF_HEADER = "X-CSRF-Token"
DEMO_USERS = ("USER-A", "USER-B")


class SessionSecretError(RuntimeError):
    """SESSION_SECRET is unusable for protecting sessions (configuration error, not a request error)."""


def require_usable_secret(secret: str | None) -> None:
    """Refuse an empty key or the public sample value from .env.example (Reservation_Design §4.1).

    Anyone who knows the key can compute every CSRF token, so the services that guard
    sessions must not start without a private one. The value itself is never echoed.
    """
    if secret is None or not secret.strip() or secret.strip() == DEFAULT_SESSION_SECRET:
        raise SessionSecretError(
            "SESSION_SECRET is empty or still the sample value from .env.example. "
            "Set a private random value in .env, for example the output of "
            "`python -c \"import secrets; print(secrets.token_urlsafe(32))\"`."
        )


def new_raw_sid() -> str:
    return base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=").decode("ascii")


def session_token_hash(secret: str, raw_sid: str) -> str:
    return hmac.new(secret.encode("utf-8"), raw_sid.encode("utf-8"), hashlib.sha256).hexdigest()


def csrf_token_for(secret: str, raw_sid: str) -> str:
    digest = hmac.new(secret.encode("utf-8"), ("csrf:" + raw_sid).encode("utf-8"), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")


def session_required() -> ApiError:
    return ApiError(401, "SESSION_REQUIRED", "Vui lòng chọn người dùng demo để tiếp tục.")


def resolve_session(conn, secret: str, raw_sid: str | None, now: datetime) -> tuple[str, datetime]:
    """Return (user_id, expires_at) bound to the cookie, or raise 401 (§3, AE-23f).

    Unknown and revoked sessions look the same to the caller (SESSION_REQUIRED);
    only a session past its absolute expiry reports SESSION_EXPIRED.
    """
    if not raw_sid:
        raise session_required()
    row = conn.execute(
        "SELECT user_id, expires_at, revoked_at FROM user_session WHERE session_token_hash = %s",
        (session_token_hash(secret, raw_sid),),
    ).fetchone()
    if row is None or row[2] is not None:
        raise session_required()
    if now >= row[1]:
        raise ApiError(401, "SESSION_EXPIRED", "Phiên demo đã hết hạn. Vui lòng chọn lại người dùng demo.")
    return row[0], row[1]


def resolve_user(conn, secret: str, raw_sid: str | None, now: datetime) -> str:
    """Return the user_id bound to the cookie, or raise 401 (§3, AE-23f)."""
    user_id, _ = resolve_session(conn, secret, raw_sid, now)
    return user_id


def require_csrf(secret: str, raw_sid: str, token: str | None) -> None:
    """403 CSRF_INVALID unless X-CSRF-Token matches the token derived from this session."""
    expected = csrf_token_for(secret, raw_sid)
    if not token or not hmac.compare_digest(token.encode("utf-8"), expected.encode("utf-8")):
        raise ApiError(403, "CSRF_INVALID", "Thiếu hoặc sai mã chống giả mạo yêu cầu (X-CSRF-Token).")


def _format_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_demo_session_request(body: dict, query_keys: Iterable[str] = ()) -> str:
    """Validate POST /api/v1/demo-session body and reject unknown fields/query params."""
    issues: list[dict] = []
    if "demo_user" not in body:
        issues.append({"field": "demo_user", "reason": "REQUIRED", "message": "demo_user là bắt buộc."})
    else:
        val = body["demo_user"]
        if not isinstance(val, str):
            issues.append({"field": "demo_user", "reason": "INVALID_FORMAT", "message": "demo_user phải là chuỗi."})
        elif val not in DEMO_USERS:
            issues.append(
                {
                    "field": "demo_user",
                    "reason": "NOT_IN_ENUM",
                    "message": "demo_user phải là USER-A hoặc USER-B.",
                }
            )
    for field in body:
        if field != "demo_user":
            issues.append({"field": field, "reason": "UNKNOWN_FIELD", "message": f"Trường {field} không được hỗ trợ."})
    for param in query_keys:
        issues.append({"field": param, "reason": "UNKNOWN_PARAM", "message": f"Tham số {param} không được hỗ trợ."})
    if issues:
        raise ApiError.invalid_input(issues)
    return body["demo_user"]


def _default_utc_now() -> datetime:
    return datetime.now(timezone.utc)


class DemoSessionService:
    """Create, read, and revoke server-side demo sessions (WBS 2.2.3, api_contracts §3)."""

    def __init__(
        self,
        database_url: str,
        session_secret: str,
        ttl_minutes: int = 480,
        demo_login_enabled: bool = True,
        cookie_secure: bool = False,
        clock: Callable[[], datetime] = _default_utc_now,
        logout_quota: Callable[[str], None] | None = None,
    ):
        require_usable_secret(session_secret)
        if not isinstance(ttl_minutes, int) or isinstance(ttl_minutes, bool) or ttl_minutes <= 0:
            raise ValueError(f"ttl_minutes must be a positive integer, got {ttl_minutes!r}")
        self._url = database_url
        self._secret = session_secret
        self.ttl_minutes = ttl_minutes
        self.demo_login_enabled = demo_login_enabled
        self.cookie_secure = cookie_secure
        self._clock = clock
        self._logout_quota = logout_quota

    def _connect(self):
        import psycopg

        return psycopg.connect(self._url, autocommit=False, connect_timeout=5)

    def create_session(self, demo_user: str, previous_raw_sid: Optional[str] = None) -> tuple[str, dict]:
        """Revoke any previous cookie session, issue a new session & CSRF token."""
        raw_sid = new_raw_sid()
        token_hash = session_token_hash(self._secret, raw_sid)
        with self._connect() as conn:
            with conn.transaction():
                now = self._clock()
                expires_at = now + timedelta(minutes=self.ttl_minutes)
                if previous_raw_sid:
                    conn.execute(
                        "UPDATE user_session SET revoked_at = %s "
                        "WHERE session_token_hash = %s AND revoked_at IS NULL",
                        (now, session_token_hash(self._secret, previous_raw_sid)),
                    )
                conn.execute(
                    "INSERT INTO user_session (session_token_hash, user_id, created_at, expires_at) "
                    "VALUES (%s, %s, %s, %s)",
                    (token_hash, demo_user, now, expires_at),
                )
        payload = {
            "session": {"demo_user": demo_user, "expires_at": _format_utc(expires_at)},
            "csrf_token": csrf_token_for(self._secret, raw_sid),
        }
        return raw_sid, payload

    def get_session(self, raw_sid: Optional[str]) -> dict:
        """Validate the session cookie and return user + CSRF token."""
        with self._connect() as conn:
            with conn.transaction():
                user_id, expires_at = resolve_session(conn, self._secret, raw_sid, self._clock())
        return {
            "session": {"demo_user": user_id, "expires_at": _format_utc(expires_at)},
            "csrf_token": csrf_token_for(self._secret, raw_sid),
        }

    def delete_session(
        self, raw_sid: Optional[str], csrf_token: Optional[str], query_keys: Iterable[str] = ()
    ) -> None:
        """Authenticate, verify X-CSRF-Token, reject unknown query params, and revoke the active session."""
        with self._connect() as conn:
            with conn.transaction():
                now = self._clock()
                user_id = resolve_user(conn, self._secret, raw_sid, now)
                require_csrf(self._secret, raw_sid, csrf_token)
                params = list(query_keys)
                if params:
                    raise ApiError.invalid_input(
                        [
                            {"field": k, "reason": "UNKNOWN_PARAM", "message": f"Tham số {k} không được hỗ trợ."}
                            for k in params
                        ]
                    )
                if self._logout_quota is not None:
                    self._logout_quota(user_id)
                conn.execute(
                    "UPDATE user_session SET revoked_at = %s "
                    "WHERE session_token_hash = %s AND revoked_at IS NULL",
                    (now, session_token_hash(self._secret, raw_sid)),
                )
