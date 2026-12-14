"""Google OAuth 2.0 + OpenID Connect (OIDC) + PKCE helpers.

Security properties:
- Confidential Authorization Code Flow with PKCE (S256).
- Stateless HMAC-SHA256 signed cookie for (state, nonce, code_verifier, exp).
- Server-side id_token verification via Google's public JWKS (google-auth).
- Identity keyed by immutable Google `sub`, never mutable email.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlencode, urlsplit

import httpx
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_ISSUERS = ("accounts.google.com", "https://accounts.google.com")
OAUTH_STATE_COOKIE = "vinergy_oauth_state"
OAUTH_STATE_TTL_SECONDS = 300


GOOGLE_CALLBACK_PATH = "/api/v1/auth/google/callback"
_LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})


def valid_oauth_urls(frontend_origin: str, redirect_uri: str, cookie_secure: bool) -> bool:
    try:
        origin = urlsplit(frontend_origin)
        callback = urlsplit(redirect_uri)
        origin_port, callback_port = origin.port, callback.port
    except ValueError:
        return False

    if (
        not origin.hostname or origin.hostname != callback.hostname
        or origin.scheme != callback.scheme or origin.path
        or callback.path != GOOGLE_CALLBACK_PATH
        or any(part.username or part.password or part.query or part.fragment for part in (origin, callback))
    ):
        return False
    if origin.scheme == "http":
        return origin.hostname in _LOOPBACK_HOSTS and not cookie_secure
    return origin.scheme == "https" and cookie_secure and (origin_port or 443) == (callback_port or 443)

class GoogleOAuthError(RuntimeError):
    """Raised when Google token exchange or ID token verification fails."""


@dataclass(frozen=True)
class GoogleProfile:
    sub: str
    email: str
    email_verified: bool
    display_name: str
    avatar_url: str | None = None


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text: str) -> bytes:
    padding = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(text + padding)


def build_pkce_pair() -> tuple[str, str]:
    """Generate (code_verifier, S256 code_challenge)."""
    verifier = _b64url_encode(secrets.token_bytes(32))
    challenge = _b64url_encode(hashlib.sha256(verifier.encode("ascii")).digest())
    return verifier, challenge


def sign_token_payload(secret: str, purpose: str, payload: dict[str, Any]) -> str:
    """Create a tamper-proof HMAC-SHA256 signed token for short-lived OAuth/link states."""
    body = _b64url_encode(json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8"))
    sig = hmac.new(
        secret.encode("utf-8"),
        f"{purpose}:{body}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return f"{body}.{sig}"


def verify_token_payload(secret: str, purpose: str, token: str | None, now: datetime) -> dict[str, Any] | None:
    """Verify signature and expiration of a signed state token; return payload or None."""
    if not token or "." not in token:
        return None
    body, _, sig = token.partition(".")
    expected = hmac.new(
        secret.encode("utf-8"),
        f"{purpose}:{body}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    if not hmac.compare_digest(sig.encode("utf-8"), expected.encode("utf-8")):
        return None
    try:
        data = json.loads(_b64url_decode(body).decode("utf-8"))
    except Exception:
        return None
    if not isinstance(data, dict):
        return None
    exp = data.get("exp")
    if not isinstance(exp, (int, float)) or now.timestamp() >= exp:
        return None
    return data


def build_google_authorize_url(
    *,
    client_id: str,
    redirect_uri: str,
    state: str,
    nonce: str,
    code_challenge: str,
) -> str:
    params = {
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "nonce": nonce,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        "prompt": "select_account",
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


def exchange_code_for_id_token(
    *,
    client_id: str,
    client_secret: str,
    redirect_uri: str,
    code: str,
    code_verifier: str,
    timeout_seconds: float = 10.0,
) -> str:
    """Exchange Google authorization code + PKCE verifier for an OIDC id_token."""
    try:
        response = httpx.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": client_id,
                "client_secret": client_secret,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
                "code_verifier": code_verifier,
            },
            timeout=timeout_seconds,
        )
    except httpx.HTTPError as exc:
        raise GoogleOAuthError(f"Failed to contact Google token endpoint: {type(exc).__name__}") from exc

    if response.status_code != 200:
        raise GoogleOAuthError(f"Google token exchange rejected with HTTP {response.status_code}")

    try:
        payload = response.json()
    except ValueError as exc:
        raise GoogleOAuthError("Invalid JSON from Google token endpoint") from exc

    token = payload.get("id_token") if isinstance(payload, dict) else None
    if not isinstance(token, str) or not token:
        raise GoogleOAuthError("Google token response did not include an id_token")
    return token


def verify_google_id_token(
    id_token_str: str,
    *,
    client_id: str,
    expected_nonce: str,
) -> GoogleProfile:
    """Verify Google OIDC id_token signature, audience, issuer, nonce, and verified email."""
    try:
        claims = google_id_token.verify_oauth2_token(
            id_token_str,
            google_requests.Request(),
            audience=client_id,
        )
    except Exception as exc:
        raise GoogleOAuthError(f"Google ID token verification failed: {type(exc).__name__}") from exc

    if claims.get("iss") not in GOOGLE_ISSUERS:
        raise GoogleOAuthError("Unexpected OIDC issuer")
    token_nonce = claims.get("nonce")
    if not isinstance(token_nonce, str) or not hmac.compare_digest(token_nonce, expected_nonce):
        raise GoogleOAuthError("OIDC nonce mismatch")
    if claims.get("email_verified") is not True:
        raise GoogleOAuthError("Google account email is not verified")

    sub = claims.get("sub")
    email = claims.get("email")
    if not isinstance(sub, str) or not sub or not isinstance(email, str) or not email:
        raise GoogleOAuthError("Missing required sub/email claims")

    name = claims.get("name")
    display_name = name.strip()[:120] if isinstance(name, str) and name.strip() else email.split("@", 1)[0][:120]
    picture = claims.get("picture")
    avatar_url = picture if isinstance(picture, str) and picture.startswith("https://") else None

    return GoogleProfile(
        sub=sub,
        email=email,
        email_verified=True,
        display_name=display_name,
        avatar_url=avatar_url,
    )


def utc_now() -> datetime:
    return datetime.now(timezone.utc)
