"""Measure Sprint 3 station search and mock LLM stages. Write raw CSV to stdout."""

from __future__ import annotations

import csv
import math
import os
import statistics
import sys
from collections.abc import Callable
from time import perf_counter
from typing import NamedTuple

from app.llm.orchestrator import LLMOrchestrator
from app.llm.providers.mock_provider import MockLLMProvider
from app.llm.tool_adapter import ToolServices, build_context
from fastapi.testclient import TestClient
from psycopg import ProgrammingError
from psycopg.conninfo import conninfo_to_dict
from starlette.types import ASGIApp, Message, Receive, Scope, Send

WARMUP_RUNS = 5
MEASURED_RUNS = 100
P95 = 0.95
EXPECTED_LOC_01 = ("ST-01", "ST-03", "ST-05", "ST-06")


class Sample(NamedTuple):
    outcome: str
    http_status: int | None = None
    total_ms: float | None = None
    provider_ms: float | None = None
    tool_ms: float | None = None


class TimedAsgiApp:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        self.duration_ms: float | None = None

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        start = perf_counter()

        async def observe(event: Message) -> None:
            if event["type"] == "http.response.body" and not event.get("more_body"):
                self.duration_ms = (perf_counter() - start) * 1000
            await send(event)

        await self.app(scope, receive, observe)


def station_ids(data: object) -> tuple[object, ...] | None:
    if not isinstance(data, dict) or not isinstance(data.get("stations"), list):
        return None
    stations = data["stations"]
    if any(not isinstance(station, dict) for station in stations):
        return None
    return tuple(station.get("station_id") for station in stations)


def search(
    client: TestClient,
    timer: TimedAsgiApp,
    lat: float,
    lng: float,
    radius: float,
    expected: tuple[str, ...],
) -> Sample:
    timer.duration_ms = None
    response = client.get(
        "/api/v1/stations",
        params={
            "lat": lat,
            "lng": lng,
            "radius_km": radius,
            "service_type": "SWAPPING",
            "family_code": "FAM_A",
        },
    )
    status = response.status_code
    outcome = "error"
    if status in (408, 504):
        outcome = "timeout"
    elif status == 200 and timer.duration_ms is not None:
        try:
            if station_ids(response.json()) == expected:
                outcome = "ok"
        except ValueError:
            outcome = "invalid_json"
    return Sample(outcome, status, timer.duration_ms)


def mock_chat(orchestrator: LLMOrchestrator) -> Sample:
    result = orchestrator.handle(
        message="Tìm trạm đổi pin trong bán kính 2 km",
        context=build_context(
            location={"lat": 21.005, "lng": 105.8435}, family_code="FAM_A"
        ),
    )
    metrics = result.metrics
    outcome = "error"
    if result.upstream_error == "UPSTREAM_TIMEOUT":
        outcome = "timeout"
    elif result.reply and not result.fallback and len(result.tool_results) == 1:
        tool = result.tool_results[0]
        if (
            tool.get("tool") == "search_stations"
            and tool.get("ok") is True
            and station_ids(tool.get("data")) == EXPECTED_LOC_01
        ):
            outcome = "ok"
    return Sample(
        outcome,
        total_ms=metrics.total_ms,
        provider_ms=metrics.llm_total_ms if metrics.llm_durations_ms else None,
        tool_ms=metrics.tool_total_ms if metrics.tool_durations_ms else None,
    )


def run_case(
    case: str,
    measure: Callable[[], Sample],
    write_row: Callable[[tuple[object, ...]], object],
) -> bool:
    succeeded = True
    for phase, count in (("warmup", WARMUP_RUNS), ("measured", MEASURED_RUNS)):
        samples = []
        for run in range(1, count + 1):
            try:
                sample = measure()
            except TimeoutError:
                sample = Sample("timeout")
            # Record an unexpected failure and continue the remaining attempts.
            except Exception as error:  # noqa: BLE001
                sample = Sample(type(error).__name__)
            samples.append(sample)
            write_row((case, phase, run, *sample))
        errors = sum(sample.outcome != "ok" for sample in samples)
        timeouts = sum(sample.outcome == "timeout" for sample in samples)
        succeeded = succeeded and errors == 0
        print(
            f"{case}/{phase}: {count} attempts, {errors} failures, {timeouts} timeouts",
            file=sys.stderr,
        )
        if phase == "measured":
            for field in ("total_ms", "provider_ms", "tool_ms"):
                durations = sorted(
                    value
                    for sample in samples
                    if (value := getattr(sample, field)) is not None
                )
                if durations:
                    p95 = durations[math.ceil(P95 * len(durations)) - 1]
                    print(
                        f"  {field} n={len(durations)} median={statistics.median(durations):.3f} p95={p95:.3f}",
                        file=sys.stderr,
                    )
    return succeeded


def main() -> int:
    try:
        database = conninfo_to_dict(os.environ.get("DATABASE_URL", ""))
    except ProgrammingError:
        raise SystemExit("DATABASE_URL is invalid.") from None
    if (
        database.get("host") != "127.0.0.1"
        or database.get("dbname") != "vinergy_latency"
    ):
        raise SystemExit(
            "Set DATABASE_URL to the disposable local vinergy_latency database."
        )
    os.environ.update(
        EXPIRY_WORKER_ENABLED="false",
        LLM_PROVIDER="mock",
        LLM_API_KEY="",
        LLM_PROVIDER_CALLS_PER_MINUTE="",
    )
    from app.main import app

    timer = TimedAsgiApp(app)
    orchestrator = LLMOrchestrator(
        MockLLMProvider(),
        ToolServices.from_app_state(app.state),
        use_versioned_prompt=True,
    )
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(("case", "phase", "run", *Sample._fields))
    with TestClient(timer, raise_server_exceptions=False) as client:
        outcomes = [
            run_case(
                "rest_loc_01",
                lambda: search(client, timer, 21.005, 105.8435, 2, EXPECTED_LOC_01),
                writer.writerow,
            ),
            run_case(
                "rest_loc_03",
                lambda: search(client, timer, 21.2, 105.2, 0.5, ()),
                writer.writerow,
            ),
            run_case(
                "mock_chat_loc_01", lambda: mock_chat(orchestrator), writer.writerow
            ),
        ]
    return int(not all(outcomes))


if __name__ == "__main__":
    raise SystemExit(main())
