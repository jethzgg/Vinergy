"""Shared, fixed-window quotas for authentication and partner writes."""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
import hmac
from ipaddress import ip_address
from typing import TYPE_CHECKING

import psycopg
from starlette.concurrency import run_in_threadpool

from app.auth.google_oauth import utc_now
from app.errors import ApiError

if TYPE_CHECKING:
    from fastapi import Request

WINDOW_SECONDS = 60


class AuthRateLimiter:
    def __init__(self, database_url: str, secret: str, *, clock: Callable[[], datetime] = utc_now):
        self._database_url = database_url
        self._secret = secret.encode()
        self._clock = clock

    def require(self, action: str, identity: str, limit: int) -> None:
        timestamp = int(self._clock().timestamp())
        expiry = timestamp - timestamp % WINDOW_SECONDS + WINDOW_SECONDS
        identity_key = hmac.digest(self._secret, f"auth-quota:{action}:{identity}".encode(), "sha256").hex()
        try:
            with psycopg.connect(self._database_url, connect_timeout=5) as conn:
                row = conn.execute(
                    """
                    INSERT INTO auth_rate_window (action, client_key, expires_at, hits)
                    VALUES (%s, %s, %s, 1)
                    ON CONFLICT (action, client_key, expires_at)
                    DO UPDATE SET hits = auth_rate_window.hits + 1
                    WHERE auth_rate_window.hits < %s
                    RETURNING hits
                    """,
                    (action, identity_key, expiry, limit),
                ).fetchone()
                if row is not None:
                    conn.execute(
                        """
                        WITH expired AS (
                            SELECT action, client_key, expires_at FROM auth_rate_window
                            WHERE expires_at <= %s ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
                        )
                        DELETE FROM auth_rate_window AS quota USING expired
                        WHERE (quota.action, quota.client_key, quota.expires_at) =
                              (expired.action, expired.client_key, expired.expires_at)
                        """,
                        (timestamp,),
                    )
        except psycopg.Error:
            raise ApiError(
                503, "AUTH_RATE_LIMIT_UNAVAILABLE", "Dịch vụ đăng nhập đang bận. Vui lòng thử lại.",
                headers={"Retry-After": str(WINDOW_SECONDS)},
            ) from None
        if row is None:
            raise ApiError(
                429, "AUTH_RATE_LIMITED", "Có quá nhiều yêu cầu. Vui lòng thử lại sau.",
                headers={"Retry-After": str(expiry - timestamp)},
            )


def client_bucket(request: Request, *, trust_vercel: bool) -> str:
    peer = request.client.host if request.client else ""
    value = request.headers.get("x-vercel-forwarded-for", peer) if trust_vercel else peer
    try:
        address = ip_address(value)
    except ValueError:
        return "unknown"
    return str(getattr(address, "ipv4_mapped", None) or address)


async def limit_client(request: Request, action: str, limit: int) -> None:
    limiter = getattr(request.app.state, "auth_rate_limiter", None)
    if limiter is not None:
        identity = client_bucket(request, trust_vercel=request.app.state.auth_trust_vercel_ip)
        await run_in_threadpool(limiter.require, action, identity, limit)
