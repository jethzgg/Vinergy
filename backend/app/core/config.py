"""Application configuration loaded from environment variables (NFR-03, AE-23a).

Secrets are never logged or exposed. The `.env` file is loaded automatically
by pydantic-settings when present but must NEVER be committed to Git.
"""

from __future__ import annotations

import logging
from pathlib import Path
from functools import lru_cache
from typing import Literal

from pydantic import Field, PositiveInt, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.auth.google_oauth import valid_oauth_urls

logger = logging.getLogger(__name__)

DEFAULT_SESSION_SECRET = "change-me-local-dev-only"

# Resolve project root (two levels up from this file → backend/app/core → repo root)
_PROJECT_ROOT = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    """Typed, validated application settings."""

    model_config = SettingsConfigDict(
        env_file=str(_PROJECT_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # --- General ---
    app_env: Literal["development", "test", "demo"] = "development"
    backend_host: str = "127.0.0.1"
    backend_port: int = 8000

    # --- Database ---
    database_path: str = "data/vinergy_dev.db"

    # --- Session ---
    session_secret: str = DEFAULT_SESSION_SECRET
    demo_login_enabled: bool = True
    session_ttl_minutes: PositiveInt = 480
    cookie_secure: bool = False

    # --- Google OAuth 2.0 / OIDC & Partner Linking ---
    google_oauth_enabled: bool = True
    google_client_id: str = ""
    google_client_secret: str = ""  # NEVER log this value
    google_redirect_uri: str = "http://127.0.0.1:8000/api/v1/auth/google/callback"
    frontend_origin: str = "http://127.0.0.1:5173"
    partner_link_demo_enabled: bool = True
    auth_trust_vercel_ip: bool = False
    auth_google_limit: PositiveInt = 20
    auth_demo_limit: PositiveInt = 10
    auth_profile_limit: PositiveInt = 60
    auth_write_limit: PositiveInt = 10

    # --- LLM Provider (server-side only) ---
    llm_provider: str = ""          # e.g. "google", "openai", "mock"
    llm_model: str = ""             # e.g. "gemini-2.5-flash"
    llm_api_key: str = ""           # NEVER log this value

    # --- LLM Orchestrator limits (WBS 3.2.1) ---
    llm_timeout_ms: int = Field(default=15_000, ge=1_000, le=60_000)
    llm_max_tool_rounds: int = Field(default=3, ge=1, le=10)
    llm_max_tool_calls_per_turn: int = Field(default=6, ge=1, le=20)
    llm_rate_limit_per_minute: PositiveInt = 10
    llm_provider_calls_per_minute: PositiveInt | None = None

    @field_validator("llm_provider_calls_per_minute", mode="before")
    @classmethod
    def _blank_provider_cap_to_none(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    # --- Seed data ---
    seed_stations_path: str = str(_PROJECT_ROOT / "data" / "seed_stations_v0.json")

    # --- Tool schemas ---
    tool_schemas_path: str = str(
        _PROJECT_ROOT / "docs" / "architecture" / "tool_schemas.json"
    )

    def log_safe_summary(self) -> dict:
        """Return a dict safe for logging — secrets are masked."""
        return {
            "app_env": self.app_env,
            "google_oauth_configured": bool(
                self.google_oauth_enabled and self.google_client_id.strip() and self.google_client_secret.strip()
                and valid_oauth_urls(self.frontend_origin.rstrip("/"), self.google_redirect_uri.strip(), self.cookie_secure)
            ),
            "google_client_secret": "***" if self.google_client_secret else "(not set)",
            "llm_provider": self.llm_provider or "(not set)",
            "llm_model": self.llm_model or "(not set)",
            "llm_api_key": "***" if self.llm_api_key else "(not set)",
            "llm_timeout_ms": self.llm_timeout_ms,
            "llm_max_tool_rounds": self.llm_max_tool_rounds,
            "llm_max_tool_calls_per_turn": self.llm_max_tool_calls_per_turn,
            "llm_rate_limit_per_minute": self.llm_rate_limit_per_minute,
        }


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Singleton accessor — parsed once, cached for the process lifetime."""
    settings = Settings()
    logger.info("Settings loaded: %s", settings.log_safe_summary())
    return settings
