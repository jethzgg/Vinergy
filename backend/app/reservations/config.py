"""Reservation timing configuration (architecture §8, SRS §8 demo proposal)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone


@dataclass(frozen=True)
class ReservationSettings:
    draft_ttl_minutes: int = 5  # DRAFT_TTL_MINUTES, counted from draft creation (AE-09a)
    hold_minutes: int = 15  # RESERVATION_HOLD_MINUTES, counted from successful confirmation (AE-10b)
    idempotency_lock_timeout_ms: int = 5000  # IDEMPOTENCY_LOCK_TIMEOUT_MS -> 409 REQUEST_IN_PROGRESS

    expiry_lock_timeout_ms: int = 5000
    expiry_worker_enabled: bool = True
    expiry_sweep_interval_seconds: int = 30
    expiry_max_release_delay_seconds: int = 60

    def __post_init__(self):
        if not isinstance(self.expiry_worker_enabled, bool):
            raise ValueError(f"expiry_worker_enabled must be a boolean, got {self.expiry_worker_enabled!r}")
        for name in ("draft_ttl_minutes", "hold_minutes", "idempotency_lock_timeout_ms", "expiry_sweep_interval_seconds", "expiry_max_release_delay_seconds", "expiry_lock_timeout_ms"):
            value = getattr(self, name)
            if not isinstance(value, int) or isinstance(value, bool) or value <= 0:
                raise ValueError(f"{name} must be a positive integer, got {value!r}")
        if self.expiry_sweep_interval_seconds > self.expiry_max_release_delay_seconds:
            raise ValueError("expiry_sweep_interval_seconds must not exceed expiry_max_release_delay_seconds")

    @property
    def draft_ttl(self) -> timedelta:
        return timedelta(minutes=self.draft_ttl_minutes)

    @property
    def hold(self) -> timedelta:
        return timedelta(minutes=self.hold_minutes)

    @classmethod
    def from_env(cls) -> "ReservationSettings":
        def read(name: str, default: int) -> int:
            raw = os.getenv(name, "").strip()
            return int(raw) if raw else default

        raw_enabled = os.getenv("EXPIRY_WORKER_ENABLED", "").strip().lower() or "true"
        if raw_enabled not in ("true", "false"):
            raise ValueError("EXPIRY_WORKER_ENABLED must be true or false")
        return cls(
            expiry_worker_enabled=raw_enabled == "true",
            expiry_lock_timeout_ms=read("EXPIRY_LOCK_TIMEOUT_MS", cls.expiry_lock_timeout_ms),
            expiry_sweep_interval_seconds=read("EXPIRY_SWEEP_INTERVAL_SECONDS", cls.expiry_sweep_interval_seconds),
            expiry_max_release_delay_seconds=read("EXPIRY_MAX_RELEASE_DELAY_SECONDS", cls.expiry_max_release_delay_seconds),
            draft_ttl_minutes=read("DRAFT_TTL_MINUTES", cls.draft_ttl_minutes),
            hold_minutes=read("RESERVATION_HOLD_MINUTES", cls.hold_minutes),
            idempotency_lock_timeout_ms=read("IDEMPOTENCY_LOCK_TIMEOUT_MS", cls.idempotency_lock_timeout_ms),
        )


def utc_now() -> datetime:
    """Server clock (AD-07). Injected into the service so tests can fix time (D-06)."""
    return datetime.now(timezone.utc)
