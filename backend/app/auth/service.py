"""DriverAuthService: Google OAuth 2.0 login + simulated driver partner linking."""

from __future__ import annotations

import hmac
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Optional

from app import demo_session
from app.auth.google_oauth import (
    OAUTH_STATE_TTL_SECONDS,
    valid_oauth_urls,
    GoogleOAuthError,
    GoogleProfile,
    build_google_authorize_url,
    build_pkce_pair,
    exchange_code_for_id_token,
    sign_token_payload,
    utc_now,
    verify_google_id_token,
    verify_token_payload,
)
from app.auth.rate_limit import AuthRateLimiter
from app.errors import ApiError

PARTNER_CATALOG: dict[str, dict[str, Any]] = {
    "GREENSM": {
        "partner_code": "GREENSM",
        "name": "Xanh SM (GSM / VinFast EV)",
        "fleet_note": "Định hướng tích hợp đối tác đội xe điện VinFast (VF e34 / VF 5 / VF 8)",
        "sample_driver_prefix": "GSM-HN",
        "sample_plate": "30K-888.68",
        "mode": "SIMULATED_PARTNER_OAUTH",
        "is_simulated": True,
    },
    "GRAB": {
        "partner_code": "GRAB",
        "name": "Grab Driver (GrabCar / GrabBike EV)",
        "fleet_note": "Mô phỏng luồng OAuth đối tác Grab Driver (chờ hợp tác B2B)",
        "sample_driver_prefix": "GRB-VN",
        "sample_plate": "29H-512.34",
        "mode": "SIMULATED_PARTNER_OAUTH",
        "is_simulated": True,
    },
    "BE": {
        "partner_code": "BE",
        "name": "Be Driver (beCar / beBike EV)",
        "fleet_note": "Mô phỏng luồng OAuth đối tác Be Driver (chờ hợp tác B2B)",
        "sample_driver_prefix": "BED-HN",
        "sample_plate": "30G-409.12",
        "mode": "SIMULATED_PARTNER_OAUTH",
        "is_simulated": True,
    },
}

_DRIVER_ID_RE = re.compile(r"^[A-Za-z0-9_-]{3,64}$")
_PLATE_RE = re.compile(r"^[A-Za-z0-9 .-]{4,24}$")
_LINK_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,40}$")


def _format_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _row_to_partner_link(row: tuple) -> dict[str, Any]:
    link_id, partner_code, ext_id, partner_display, plate, status, is_sim, linked_at = row
    return {
        "link_id": link_id,
        "partner_code": partner_code,
        "external_driver_id": ext_id,
        "partner_name": partner_display,
        "vehicle_plate": plate,
        "verification_status": status,
        "is_simulated": bool(is_sim),
        "linked_at": _format_utc(linked_at) if isinstance(linked_at, datetime) else str(linked_at),
    }


def _validate_partner_code(partner_code: str) -> str:
    code = (partner_code or "").strip().upper()
    if code not in PARTNER_CATALOG:
        raise ApiError.invalid_input(
            [
                {
                    "field": "partner_code",
                    "reason": "NOT_IN_ENUM",
                    "message": "Đối tác phải là một trong: GREENSM, GRAB, BE.",
                }
            ]
        )
    return code


class DriverAuthService:
    """Manages Google OAuth login, unified auth profile, and simulated driver partner links."""

    def __init__(
        self,
        *,
        database_url: str,
        session_secret: str,
        ttl_minutes: int = 480,
        cookie_secure: bool = False,
        google_oauth_enabled: bool = True,
        google_client_id: str = "",
        google_client_secret: str = "",
        google_redirect_uri: str = "http://127.0.0.1:8000/api/v1/auth/google/callback",
        frontend_origin: str = "http://127.0.0.1:5173",
        demo_login_enabled: bool = True,
        partner_link_demo_enabled: bool = True,
        rate_limiter: AuthRateLimiter | None = None,
        write_limit: int = 10,
        clock: Callable[[], datetime] = utc_now,
        exchange_code_fn: Callable[..., str] = exchange_code_for_id_token,
        verify_id_token_fn: Callable[..., GoogleProfile] = verify_google_id_token,
    ):
        demo_session.require_usable_secret(session_secret)
        self._url = database_url
        self._secret = session_secret
        self.ttl_minutes = ttl_minutes
        self.cookie_secure = cookie_secure
        self.google_oauth_enabled = google_oauth_enabled
        self.google_client_id = google_client_id.strip()
        self.google_client_secret = google_client_secret.strip()
        self.google_redirect_uri = google_redirect_uri.strip()
        self.frontend_origin = frontend_origin.rstrip("/")
        self.demo_login_enabled = demo_login_enabled
        self.partner_link_demo_enabled = partner_link_demo_enabled
        self._clock = clock
        self._exchange_code = exchange_code_fn
        self._verify_id_token = verify_id_token_fn
        self._rate_limiter = rate_limiter
        self._write_limit = write_limit

    @property
    def google_oauth_configured(self) -> bool:
        return bool(
            self.google_oauth_enabled and self.google_client_id and self.google_client_secret
            and valid_oauth_urls(self.frontend_origin, self.google_redirect_uri, self.cookie_secure)
        )

    def public_config(self) -> dict[str, Any]:
        return {
            "google_oauth_configured": self.google_oauth_configured,
            "demo_login_enabled": self.demo_login_enabled,
            "partner_link_demo_enabled": self.partner_link_demo_enabled,
            "partners": list(PARTNER_CATALOG.values()),
        }

    def _connect(self):
        import psycopg

        return psycopg.connect(self._url, autocommit=False, connect_timeout=5)

    def _limit_write(self, action: str, user_id: str) -> None:
        if self._rate_limiter is not None:
            self._rate_limiter.require(action, user_id, self._write_limit)

    # --- Google OAuth 2.0 + OIDC + PKCE ------------------------------------------------------

    def start_google_login(self) -> tuple[str, str]:
        """Generate Google authorization URL and signed short-lived state cookie value."""
        if not self.google_oauth_configured:
            raise ApiError(
                503,
                "GOOGLE_OAUTH_NOT_CONFIGURED",
                "Đăng nhập Google chưa khả dụng. Kiểm tra OAuth client, hostname callback và cấu hình cookie.",
            )
        state = secrets.token_urlsafe(24)
        nonce = secrets.token_urlsafe(24)
        code_verifier, code_challenge = build_pkce_pair()
        exp = self._clock().timestamp() + OAUTH_STATE_TTL_SECONDS
        signed_cookie = sign_token_payload(
            self._secret,
            "google_oauth",
            {"state": state, "nonce": nonce, "code_verifier": code_verifier, "exp": exp},
        )
        authorize_url = build_google_authorize_url(
            client_id=self.google_client_id,
            redirect_uri=self.google_redirect_uri,
            state=state,
            nonce=nonce,
            code_challenge=code_challenge,
        )
        return authorize_url, signed_cookie

    def complete_google_login(
        self,
        *,
        code: Optional[str],
        state: Optional[str],
        state_cookie: Optional[str],
        previous_raw_sid: Optional[str] = None,
    ) -> tuple[str, dict[str, Any]]:
        """Validate OAuth state, verify Google ID token, upsert user, and issue vinergy_sid."""
        if not self.google_oauth_configured:
            raise ApiError(503, "GOOGLE_OAUTH_NOT_CONFIGURED", "Đăng nhập Google chưa được cấu hình.")

        cookie_data = verify_token_payload(self._secret, "google_oauth", state_cookie, self._clock())
        if not cookie_data or not code or not state:
            raise ApiError(400, "OAUTH_STATE_INVALID", "Phiên xác thực Google không hợp lệ hoặc đã hết hạn.")

        expected_state = cookie_data.get("state", "")
        if not isinstance(expected_state, str) or not hmac.compare_digest(state.encode(), expected_state.encode()):
            raise ApiError(400, "OAUTH_STATE_INVALID", "Mã trạng thái OAuth không khớp (nghi ngờ CSRF).")

        try:
            id_token_str = self._exchange_code(
                client_id=self.google_client_id,
                client_secret=self.google_client_secret,
                redirect_uri=self.google_redirect_uri,
                code=code,
                code_verifier=cookie_data["code_verifier"],
            )
            profile = self._verify_id_token(
                id_token_str,
                client_id=self.google_client_id,
                expected_nonce=cookie_data["nonce"],
            )
        except GoogleOAuthError as exc:
            raise ApiError(502, "GOOGLE_OAUTH_FAILED", f"Xác thực Google thất bại: {exc}") from None

        raw_sid = demo_session.new_raw_sid()
        token_hash = demo_session.session_token_hash(self._secret, raw_sid)

        with self._connect() as conn:
            with conn.transaction():
                now = self._clock()
                expires_at = now + timedelta(minutes=self.ttl_minutes)

                # Serialize first-time account creation for the same provider subject.
                conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (f"google:{profile.sub}",))
                row = conn.execute(
                    "SELECT user_id FROM auth_identity WHERE provider = 'google' AND provider_sub = %s",
                    (profile.sub,),
                ).fetchone()
                if row is not None:
                    user_id = row[0]
                    conn.execute(
                        "UPDATE auth_identity SET email = %s, display_name = %s, avatar_url = %s "
                        "WHERE provider = 'google' AND provider_sub = %s",
                        (profile.email, profile.display_name, profile.avatar_url, profile.sub),
                    )
                else:
                    user_id = f"DRV-{secrets.token_hex(6).upper()}"
                    conn.execute(
                        "INSERT INTO app_user (user_id, created_at) VALUES (%s, %s)",
                        (user_id, now),
                    )
                    conn.execute(
                        "INSERT INTO auth_identity "
                        "(identity_id, user_id, provider, provider_sub, email, email_verified, display_name, avatar_url, created_at) "
                        "VALUES (%s, %s, 'google', %s, %s, %s, %s, %s, %s)",
                        (
                            f"id_{uuid.uuid4().hex[:24]}",
                            user_id,
                            profile.sub,
                            profile.email,
                            True,
                            profile.display_name,
                            profile.avatar_url,
                            now,
                        ),
                    )

                if previous_raw_sid:
                    conn.execute(
                        "UPDATE user_session SET revoked_at = %s "
                        "WHERE session_token_hash = %s AND revoked_at IS NULL",
                        (now, demo_session.session_token_hash(self._secret, previous_raw_sid)),
                    )

                conn.execute(
                    "INSERT INTO user_session (session_token_hash, user_id, created_at, expires_at) "
                    "VALUES (%s, %s, %s, %s)",
                    (token_hash, user_id, now, expires_at),
                )

                links = self._fetch_links(conn, user_id)

        return raw_sid, {
            "authenticated": True,
            "user": {
                "user_id": user_id,
                "auth_provider": "google",
                "display_name": profile.display_name,
                "email": profile.email,
                "avatar_url": profile.avatar_url,
                "expires_at": _format_utc(expires_at),
            },
            "csrf_token": demo_session.csrf_token_for(self._secret, raw_sid),
            "partner_links": links,
        }

    # --- Unified profile & logout ------------------------------------------------------------

    def _fetch_links(self, conn, user_id: str) -> list[dict[str, Any]]:
        rows = conn.execute(
            "SELECT link_id, partner_code, external_driver_id, partner_display, vehicle_plate, "
            "verification_status, is_simulated, linked_at "
            "FROM driver_partner_link WHERE user_id = %s AND revoked_at IS NULL "
            "ORDER BY linked_at ASC",
            (user_id,),
        ).fetchall()
        return [_row_to_partner_link(r) for r in rows]

    def get_me(self, raw_sid: Optional[str]) -> dict[str, Any]:
        """Return authenticated driver profile (Google or Demo), CSRF token, and partner links."""
        with self._connect() as conn:
            with conn.transaction():
                user_id, expires_at = demo_session.resolve_session(conn, self._secret, raw_sid, self._clock())
                ident = conn.execute(
                    "SELECT provider, email, display_name, avatar_url "
                    "FROM auth_identity WHERE user_id = %s ORDER BY created_at ASC LIMIT 1",
                    (user_id,),
                ).fetchone()
                links = self._fetch_links(conn, user_id)

        if ident is not None:
            user_obj = {
                "user_id": user_id,
                "auth_provider": ident[0],
                "email": ident[1],
                "display_name": ident[2],
                "avatar_url": ident[3],
                "expires_at": _format_utc(expires_at),
            }
        else:
            user_obj = {
                "user_id": user_id,
                "auth_provider": "demo",
                "email": None,
                "display_name": user_id,
                "avatar_url": None,
                "expires_at": _format_utc(expires_at),
            }

        return {
            "authenticated": True,
            "user": user_obj,
            "csrf_token": demo_session.csrf_token_for(self._secret, raw_sid),
            "partner_links": links,
        }

    def logout(self, raw_sid: Optional[str], csrf_token: Optional[str]) -> None:
        with self._connect() as conn:
            with conn.transaction():
                now = self._clock()
                user_id = demo_session.resolve_user(conn, self._secret, raw_sid, now)
                demo_session.require_csrf(self._secret, raw_sid, csrf_token)
                self._limit_write("logout", user_id)
                conn.execute(
                    "UPDATE user_session SET revoked_at = %s "
                    "WHERE session_token_hash = %s AND revoked_at IS NULL",
                    (now, demo_session.session_token_hash(self._secret, raw_sid)),
                )

    # --- Simulated Driver Partner Account Linking (Partnership Roadmap) ----------------------

    def list_partner_links(self, raw_sid: Optional[str]) -> list[dict[str, Any]]:
        with self._connect() as conn:
            with conn.transaction():
                user_id = demo_session.resolve_user(conn, self._secret, raw_sid, self._clock())
                return self._fetch_links(conn, user_id)

    def start_partner_link(
        self,
        raw_sid: Optional[str],
        csrf_token: Optional[str],
        partner_code: str,
    ) -> dict[str, Any]:
        if not self.partner_link_demo_enabled:
            raise ApiError(404, "ROUTE_NOT_FOUND", "Chức năng mô phỏng liên kết đối tác đã tắt.")
        code = _validate_partner_code(partner_code)
        with self._connect() as conn:
            with conn.transaction():
                now = self._clock()
                user_id = demo_session.resolve_user(conn, self._secret, raw_sid, now)
                demo_session.require_csrf(self._secret, raw_sid, csrf_token)
                self._limit_write("partner-write", user_id)

        session_hash = demo_session.session_token_hash(self._secret, raw_sid)
        link_state = sign_token_payload(
            self._secret,
            "partner_link",
            {
                "session_hash": session_hash,
                "user_id": user_id,
                "partner_code": code,
                "nonce": secrets.token_urlsafe(12),
                "exp": now.timestamp() + OAUTH_STATE_TTL_SECONDS,
            },
        )
        partner = PARTNER_CATALOG[code]
        return {
            "partner": partner,
            "link_state": link_state,
            "is_simulated": True,
            "roadmap_notice": (
                "Luồng ủy quyền đối tác đang ở chế độ mô phỏng cho bản demo. "
                "Khi ký hợp tác B2B với Xanh SM / VinFast hoặc Grab, hệ thống sẽ trỏ sang Partner OAuth thật."
            ),
        }

    def complete_partner_link(
        self,
        raw_sid: Optional[str],
        csrf_token: Optional[str],
        partner_code: str,
        body: dict[str, Any],
    ) -> dict[str, Any]:
        if not self.partner_link_demo_enabled:
            raise ApiError(404, "ROUTE_NOT_FOUND", "Chức năng mô phỏng liên kết đối tác đã tắt.")
        code = _validate_partner_code(partner_code)

        # Validate body fields strictly
        issues: list[dict[str, str]] = []
        link_state = body.get("link_state")
        if not isinstance(link_state, str) or not link_state.strip():
            issues.append({"field": "link_state", "reason": "REQUIRED", "message": "link_state là bắt buộc."})

        ext_id = body.get("external_driver_id")
        if ext_id is not None:
            if not isinstance(ext_id, str) or not _DRIVER_ID_RE.fullmatch(ext_id.strip()):
                issues.append(
                    {
                        "field": "external_driver_id",
                        "reason": "INVALID_FORMAT",
                        "message": "external_driver_id phải gồm 3-64 ký tự chữ, số, '-' hoặc '_'.",
                    }
                )
            else:
                ext_id = ext_id.strip().upper()

        plate = body.get("vehicle_plate")
        if plate is not None and plate != "":
            if not isinstance(plate, str) or not _PLATE_RE.fullmatch(plate.strip()):
                issues.append(
                    {
                        "field": "vehicle_plate",
                        "reason": "INVALID_FORMAT",
                        "message": "Biển số xe không đúng định dạng (4-24 ký tự).",
                    }
                )
            else:
                plate = plate.strip().upper()
        else:
            plate = PARTNER_CATALOG[code]["sample_plate"]

        allowed_fields = {"link_state", "external_driver_id", "vehicle_plate"}
        for key in body:
            if key not in allowed_fields:
                issues.append({"field": key, "reason": "UNKNOWN_FIELD", "message": f"Trường {key} không được hỗ trợ."})
        if issues:
            raise ApiError.invalid_input(issues)

        import psycopg

        with self._connect() as conn:
            try:
                with conn.transaction():
                    now = self._clock()
                    user_id = demo_session.resolve_user(conn, self._secret, raw_sid, now)
                    demo_session.require_csrf(self._secret, raw_sid, csrf_token)
                    self._limit_write("partner-write", user_id)

                    session_hash = demo_session.session_token_hash(self._secret, raw_sid)
                    state_payload = verify_token_payload(self._secret, "partner_link", link_state, now)
                    if (
                        not state_payload
                        or not hmac.compare_digest(str(state_payload.get("session_hash", "")), session_hash)
                        or state_payload.get("user_id") != user_id
                        or state_payload.get("partner_code") != code
                    ):
                        raise ApiError(
                            400,
                            "LINK_STATE_INVALID",
                            "Mã trạng thái liên kết đối tác không hợp lệ, đã hết hạn hoặc không thuộc phiên này.",
                        )

                    partner = PARTNER_CATALOG[code]
                    final_ext_id = ext_id or f"{partner['sample_driver_prefix']}-{secrets.randbelow(90000) + 10000}"
                    link_id = f"lnk_{uuid.uuid4().hex[:20]}"
                    conn.execute(
                        "INSERT INTO driver_partner_link "
                        "(link_id, user_id, partner_code, external_driver_id, partner_display, "
                        "vehicle_plate, verification_status, is_simulated, linked_at) "
                        "VALUES (%s, %s, %s, %s, %s, %s, 'VERIFIED', %s, %s)",
                        (link_id, user_id, code, final_ext_id, partner["name"], plate, True, now),
                    )
                    row = (link_id, code, final_ext_id, partner["name"], plate, "VERIFIED", True, now)
            except psycopg.errors.UniqueViolation:
                raise ApiError(
                    409,
                    "PARTNER_ALREADY_LINKED",
                    "Tài khoản đối tác này đã được liên kết trước đó.",
                ) from None

        return {"is_simulated": True, "link": _row_to_partner_link(row)}

    def revoke_partner_link(
        self,
        raw_sid: Optional[str],
        csrf_token: Optional[str],
        link_id: str,
    ) -> None:
        if not _LINK_ID_RE.fullmatch(link_id or ""):
            raise ApiError.invalid_input(
                [{"field": "link_id", "reason": "INVALID_FORMAT", "message": "link_id không hợp lệ."}]
            )
        with self._connect() as conn:
            with conn.transaction():
                now = self._clock()
                user_id = demo_session.resolve_user(conn, self._secret, raw_sid, now)
                demo_session.require_csrf(self._secret, raw_sid, csrf_token)
                self._limit_write("partner-write", user_id)
                cur = conn.execute(
                    "UPDATE driver_partner_link SET revoked_at = %s, verification_status = 'REVOKED' "
                    "WHERE link_id = %s AND user_id = %s AND revoked_at IS NULL",
                    (now, link_id, user_id),
                )
                if cur.rowcount == 0:
                    raise ApiError(404, "PARTNER_LINK_NOT_FOUND", "Không tìm thấy liên kết đối tác.")
