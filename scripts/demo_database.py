"""Seed or atomically reset a dedicated Vinergy PostgreSQL demo database."""

from __future__ import annotations

import argparse
import os
import re
import sys
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict

DB_DIR = Path(__file__).resolve().parents[1] / "db"
URL_ENV = "VINERGY_DEMO_DATABASE_URL"
MODE_ENV = "APP_ENV"
CONNECT_TIMEOUT_SECONDS = 5
DEMO_NAME = re.compile(r"[a-z][a-z0-9_]{0,57}_(demo|test)")
TX_COMMANDS = {"BEGIN;", "COMMIT;", "ROLLBACK;"}
LOCK_RESET_TABLES = """
    LOCK TABLE public.app_user, public.battery_family, public.demo_origin,
      public.station, public.station_battery_stock, public.station_charging_port,
      public.user_session, public.reservation_draft, public.reservation,
      public.idempotency_record, public.vinergy_demo_guard
    IN ACCESS EXCLUSIVE MODE
"""


class DemoDatabaseError(Exception):
    """An action failed with an operator-facing message safe to display."""


@dataclass(frozen=True)
class DemoDatabase:
    dsn: str = field(repr=False)
    name: str
    mode: str


def load_target(env: Mapping[str, str]) -> DemoDatabase:
    mode = env.get(MODE_ENV, "").strip()
    if mode not in {"development", "test"}:
        raise DemoDatabaseError(f"Chỉ chấp nhận {MODE_ENV}=development hoặc test.")
    dsn = env.get(URL_ENV, "").strip()
    if not dsn:
        raise DemoDatabaseError(f"Cần khai báo {URL_ENV} cho PostgreSQL biệt lập.")
    try:
        params = conninfo_to_dict(dsn)
    except psycopg.Error:
        raise DemoDatabaseError(
            f"{URL_ENV} không phải kết nối PostgreSQL hợp lệ."
        ) from None

    name = params.get("dbname", "")
    if not DEMO_NAME.fullmatch(name) or (mode == "test" and not name.endswith("_test")):
        raise DemoDatabaseError(
            "Tên DB phải kết thúc bằng _demo hoặc _test và khớp môi trường đã chọn."
        )
    host = params.get("host", "")
    port = params.get("port", "")
    has_override = any(key in params for key in ("service", "hostaddr")) or any(
        env.get(key) for key in ("PGSERVICE", "PGHOSTADDR")
    )
    if (
        not host
        or "," in host
        or not re.fullmatch(r"[0-9]{1,5}", port)
        or not 1 <= int(port) <= 65535
        or has_override
    ):
        raise DemoDatabaseError(
            "Hãy chỉ định một đích kết nối trực tiếp với host và port."
        )
    return DemoDatabase(dsn, name, mode)


def script_body(path: Path) -> str:
    """Keep the transaction under the CLI's control, including validation."""
    lines = path.read_text(encoding="utf-8").splitlines()
    statements = [
        index
        for index, line in enumerate(lines)
        if line.strip() and not line.lstrip().startswith("--")
    ]
    if not statements:
        raise DemoDatabaseError(f"Tệp SQL rỗng: {path.name}.")
    boundaries = [
        index for index in statements if lines[index].strip().upper() in TX_COMMANDS
    ]
    if not boundaries:
        return "\n".join(lines)
    first, last = statements[0], statements[-1]
    if (
        boundaries != [first, last]
        or lines[first].strip().upper() != "BEGIN;"
        or lines[last].strip().upper() != "COMMIT;"
    ):
        raise DemoDatabaseError(f"Ranh giới giao dịch không hợp lệ: {path.name}.")
    return "\n".join(lines[first + 1 : last])


def initialize_schema(conn: psycopg.Connection, target: DemoDatabase) -> None:
    has_objects = conn.execute("""
        SELECT EXISTS (
          SELECT 1 FROM pg_catalog.pg_namespace
          WHERE nspname NOT IN ('public', 'information_schema')
            AND nspname !~ '^pg_'
          UNION ALL
          SELECT 1 FROM pg_catalog.pg_class
          WHERE relnamespace = 'public'::pg_catalog.regnamespace
          UNION ALL
          SELECT 1 FROM pg_catalog.pg_proc
          WHERE pronamespace = 'public'::pg_catalog.regnamespace
        )
        """).fetchone()
    if has_objects != (False,):
        raise DemoDatabaseError("Lệnh seed yêu cầu cơ sở dữ liệu biệt lập vừa tạo.")
    for path in sorted((DB_DIR / "migrations").glob("*.sql")):
        conn.execute(script_body(path), prepare=False)
    conn.execute("""
        CREATE TABLE public.vinergy_demo_guard (
          database_name text PRIMARY KEY,
          environment text NOT NULL CHECK (environment IN ('development', 'test'))
        )
        """)
    conn.execute(
        "INSERT INTO public.vinergy_demo_guard VALUES (%s, %s)",
        (target.name, target.mode),
    )


def reset_schema(conn: psycopg.Connection, target: DemoDatabase) -> None:
    marker_table = conn.execute("""
        SELECT 1 FROM pg_catalog.pg_class AS rel
        JOIN pg_catalog.pg_namespace AS ns ON ns.oid = rel.relnamespace
        WHERE ns.nspname = 'public' AND rel.relname = 'vinergy_demo_guard'
          AND rel.relkind = 'r'
        """).fetchone()
    if marker_table is None:
        raise DemoDatabaseError("DB chưa được đánh dấu bởi lệnh seed của Vinergy.")
    conn.execute(LOCK_RESET_TABLES)
    marker = conn.execute(
        "SELECT database_name, environment FROM public.vinergy_demo_guard"
    ).fetchall()
    if marker != [(target.name, target.mode)]:
        raise DemoDatabaseError(
            "Dấu nhận dạng DB không khớp tên và môi trường cấu hình."
        )
    conn.execute(script_body(DB_DIR / "reset.sql"), prepare=False)


def update_demo_database(target: DemoDatabase, action: str) -> int:
    with psycopg.connect(
        target.dsn, autocommit=True, connect_timeout=CONNECT_TIMEOUT_SECONDS
    ) as conn, conn.transaction():
        conn.execute("SET LOCAL search_path TO public, pg_catalog, pg_temp")
        conn.execute("SET LOCAL lock_timeout = '5s'")
        name = conn.execute("SELECT pg_catalog.current_database()").fetchone()
        if name != (target.name,):
            raise DemoDatabaseError("Tên DB đang kết nối không khớp cấu hình.")
        conn.execute(
            "SELECT pg_catalog.pg_advisory_xact_lock("
            "pg_catalog.hashtext('vinergy.demo_database'))"
        )
        if action == "seed":
            initialize_schema(conn, target)
        else:
            reset_schema(conn, target)
        conn.execute(script_body(DB_DIR / "seed.sql"), prepare=False)
        checks = conn.execute(script_body(DB_DIR / "validate_seed.sql")).fetchall()
        if not checks:
            raise DemoDatabaseError("Không thu được kết quả xác minh dữ liệu mẫu.")
        failed = [str(row[0]) for row in checks if row[3] != "PASS"]
        if failed:
            raise DemoDatabaseError("Xác minh dữ liệu thất bại: " + ", ".join(failed))
        return len(checks)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Nạp hoặc đặt lại dữ liệu PostgreSQL demo của Vinergy."
    )
    parser.add_argument("action", choices=("seed", "reset"))
    parser.add_argument(
        "--confirm-reset", metavar="TEN_DB", help="Tên DB chính xác khi reset"
    )
    args = parser.parse_args(argv)
    try:
        target = load_target(os.environ)
        if args.action == "reset" and args.confirm_reset != target.name:
            raise DemoDatabaseError(
                f"Để xác nhận xóa dữ liệu demo, nhập --confirm-reset {target.name}."
            )
        count = update_demo_database(target, args.action)
    except DemoDatabaseError as exc:
        print(f"Từ chối thao tác. {exc}", file=sys.stderr)
        return 1
    except psycopg.Error as exc:
        status = exc.sqlstate or "kết nối thất bại"
        print(f"Thao tác PostgreSQL thất bại ({status}).", file=sys.stderr)
        return 1
    except (OSError, UnicodeError):
        print("Không đọc được tệp SQL mẫu.", file=sys.stderr)
        return 1
    print(f"{args.action} {target.name} thành công. {count}/{count} kiểm tra đạt.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
