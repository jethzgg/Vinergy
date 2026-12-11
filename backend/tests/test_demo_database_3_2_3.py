"""AE-22 and REG-11 on a disposable PostgreSQL database."""

from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import sys
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

import psycopg
import pytest
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo

ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT / "scripts" / "demo_database.py"
TEST_URL = os.getenv("TEST_DATABASE_URL", "").strip()
pytestmark = pytest.mark.skipif(not TEST_URL, reason="TEST_DATABASE_URL not set")


@pytest.fixture
def isolated_db() -> Iterator[tuple[str, str]]:
    if not conninfo_to_dict(TEST_URL).get("dbname", "").endswith("_test"):
        pytest.fail("TEST_DATABASE_URL must name an isolated *_test database.")
    name = f"vinergy_demo_{uuid4().hex[:12]}_test"
    with psycopg.connect(TEST_URL, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        try:
            yield make_conninfo(TEST_URL, dbname=name), name
        finally:
            admin.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(name)))


def run_cli(
    url: str,
    *args: str,
    environment: str = "test",
    cli: Path = CLI,
) -> subprocess.CompletedProcess[str]:
    env = {
        **os.environ,
        "VINERGY_DEMO_DATABASE_URL": url,
        "APP_ENV": environment,
    }
    return subprocess.run(
        [sys.executable, str(cli), *args],
        env=env,
        text=True,
        capture_output=True,
        timeout=25,
        check=False,
    )


def seed(url: str) -> None:
    result = run_cli(url, "seed")
    assert result.returncode == 0, result.stderr
    assert "38" in result.stdout


def dirty_database(url: str) -> None:
    draft, order = uuid4(), uuid4()
    digest = hashlib.sha256(b"demo reset test fixture").hexdigest()
    with psycopg.connect(url) as conn:
        conn.execute(
            "INSERT INTO user_session (session_token_hash, user_id, expires_at) "
            "VALUES (%s, 'USER-A', now() + INTERVAL '30 minutes')",
            (digest,),
        )
        conn.execute(
            "INSERT INTO reservation_draft "
            "(draft_id, user_id, station_id, family_code, quantity, expires_at) "
            "VALUES (%s, 'USER-A', 'ST-01', 'FAM_A', 1, now() + INTERVAL '5 minutes')",
            (draft,),
        )
        conn.execute(
            "INSERT INTO reservation (reservation_id, draft_id, expires_at) "
            "VALUES (%s, %s, now() + INTERVAL '15 minutes')",
            (order, draft),
        )
        conn.execute(
            "INSERT INTO idempotency_record "
            "(user_id, operation, idempotency_key, request_hash, reservation_id) "
            "VALUES ('USER-A', 'CONFIRM_RESERVATION', 'demo-fixture-key', %s, %s)",
            (digest, order),
        )
        conn.execute(
            "UPDATE station_battery_stock SET available_batteries = 5 "
            "WHERE station_id = 'ST-01' AND family_code = 'FAM_A'"
        )


def snapshot(url: str) -> tuple[int, ...]:
    with psycopg.connect(url) as conn:
        row = conn.execute("""
            SELECT
              (SELECT count(*) FROM station),
              (SELECT available_batteries FROM station_battery_stock
               WHERE station_id = 'ST-01' AND family_code = 'FAM_A'),
              (SELECT count(*) FROM reservation),
              (SELECT count(*) FROM reservation_draft),
              (SELECT count(*) FROM user_session),
              (SELECT count(*) FROM idempotency_record)
            """).fetchone()
    assert row is not None
    return row


@pytest.mark.integration
def test_seed_and_three_reset_rounds_restore_sample_state(
    isolated_db: tuple[str, str],
) -> None:
    url, name = isolated_db
    seed(url)
    assert snapshot(url) == (18, 6, 0, 0, 0, 0)
    for _ in range(3):
        dirty_database(url)
        assert snapshot(url) == (18, 5, 1, 1, 1, 1)
        result = run_cli(url, "reset", "--confirm-reset", name)
        assert result.returncode == 0, result.stderr
        assert "38" in result.stdout
        assert snapshot(url) == (18, 6, 0, 0, 0, 0)


@pytest.mark.integration
def test_reset_guards_keep_existing_data(isolated_db: tuple[str, str]) -> None:
    url, name = isolated_db
    seed(url)
    dirty_database(url)
    before = snapshot(url)
    assert run_cli(url, "reset").returncode != 0
    assert run_cli(url, "reset", "--confirm-reset", "another_test").returncode != 0
    assert (
        run_cli(
            url, "reset", "--confirm-reset", name, environment="production"
        ).returncode
        != 0
    )
    assert run_cli(url, "seed").returncode != 0
    assert snapshot(url) == before


@pytest.mark.integration
def test_cli_refuses_an_existing_database_without_its_marker(
    isolated_db: tuple[str, str],
) -> None:
    url, name = isolated_db
    with psycopg.connect(url) as conn:
        conn.execute("CREATE TABLE preserve_me (id integer)")
        conn.execute("INSERT INTO preserve_me VALUES (42)")
    assert run_cli(url, "seed").returncode != 0
    assert run_cli(url, "reset", "--confirm-reset", name).returncode != 0
    with psycopg.connect(url) as conn:
        assert conn.execute("SELECT id FROM preserve_me").fetchone() == (42,)
        assert conn.execute(
            "SELECT pg_catalog.to_regclass('public.vinergy_demo_guard')"
        ).fetchone() == (None,)


@pytest.mark.integration
def test_reset_rolls_back_if_seed_validation_fails(
    isolated_db: tuple[str, str], tmp_path: Path
) -> None:
    url, name = isolated_db
    seed(url)
    dirty_database(url)
    before = snapshot(url)
    faulty_cli = tmp_path / "scripts" / CLI.name
    faulty_cli.parent.mkdir()
    shutil.copy(CLI, faulty_cli)
    shutil.copytree(ROOT / "db", tmp_path / "db")
    faulty_seed = tmp_path / "db" / "seed.sql"
    sql_text = faulty_seed.read_text(encoding="utf-8")
    faulty_seed.write_text(
        sql_text.replace(
            "COMMIT;",
            "UPDATE station_battery_stock SET available_batteries = 3 "
            "WHERE station_id = 'ST-01' AND family_code = 'FAM_A';\nCOMMIT;",
        ),
        encoding="utf-8",
    )
    result = run_cli(url, "reset", "--confirm-reset", name, cli=faulty_cli)
    assert result.returncode != 0
    assert "K7" in result.stderr
    assert snapshot(url) == before


@pytest.mark.integration
def test_unsafe_database_name_is_rejected_without_exposing_connection_details(
    isolated_db: tuple[str, str],
) -> None:
    url, _ = isolated_db
    unsafe_url = make_conninfo(url, dbname="vinergy_production")
    result = run_cli(unsafe_url, "reset", "--confirm-reset", "vinergy_production")
    assert result.returncode != 0
    assert "_demo" in result.stderr and "_test" in result.stderr
    assert unsafe_url not in result.stderr


@pytest.mark.integration
def test_alternate_libpq_target_is_rejected_before_reset(
    isolated_db: tuple[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    url, name = isolated_db
    seed(url)
    dirty_database(url)
    before = snapshot(url)
    with monkeypatch.context() as patch:
        patch.setenv("PGHOSTADDR", "127.0.0.1")
        result = run_cli(url, "reset", "--confirm-reset", name)

    assert result.returncode != 0
    assert "kết nối" in result.stderr
    assert snapshot(url) == before


@pytest.mark.integration
def test_two_resets_are_serialized_and_restore_the_same_sample_state(
    isolated_db: tuple[str, str],
) -> None:
    url, name = isolated_db
    seed(url)
    dirty_database(url)
    with ThreadPoolExecutor(max_workers=2) as workers:
        attempts = [
            workers.submit(run_cli, url, "reset", "--confirm-reset", name)
            for _ in range(2)
        ]
    assert all(run.result().returncode == 0 for run in attempts)
    assert snapshot(url) == (18, 6, 0, 0, 0, 0)


@pytest.mark.integration
def test_wrong_marker_rejects_reset_and_preserves_existing_rows(
    isolated_db: tuple[str, str],
) -> None:
    url, name = isolated_db
    seed(url)
    dirty_database(url)
    before = snapshot(url)
    with psycopg.connect(url) as conn:
        conn.execute(
            "UPDATE vinergy_demo_guard SET database_name = %s",
            ("unrelated_demo_test",),
        )

    result = run_cli(url, "reset", "--confirm-reset", name)

    assert result.returncode != 0
    assert "nhận dạng" in result.stderr
    assert snapshot(url) == before


@pytest.mark.integration
def test_connection_failure_does_not_echo_the_supplied_password(
    isolated_db: tuple[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    url, _ = isolated_db
    sentinel = uuid4().hex
    missing_name = f"vinergy_missing_{uuid4().hex[:12]}_test"
    monkeypatch.delenv("PGPASSWORD", raising=False)
    invalid_target = make_conninfo(url, dbname=missing_name, password=sentinel)

    result = run_cli(invalid_target, "reset", "--confirm-reset", missing_name)

    assert result.returncode != 0
    assert "PostgreSQL" in result.stderr
    assert sentinel not in result.stdout + result.stderr
