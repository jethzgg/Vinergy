# Vinergy

An academic web demo for finding charging/swapping stations in Hanoi and reserving one compatible battery (`LFP 48V` / `LFP 72V`) through a form or bounded AI chatbot. **Status: Sprint 1–3, Google OAuth 2.0 (PKCE/OIDC), simulated partner linking, and Vercel deployment (`vercel.json`) are implemented on `main`.**

## Requirements package

| File | Purpose |
| --- | --- |
| [Software Requirements Specification](docs/requirements/SRS.md) | Canonical scope, rules, functional/nonfunctional requirements, nine-field use cases, semantic data draft and open decisions |
| [Product Backlog](docs/requirements/Product_Backlog.md) | Required stories/enablers for all three sprints, acceptance criteria and actual WBS mapping |
| [Acceptance Examples and Sample Data](docs/requirements/Acceptance_Examples_and_Sample_Data.md) | 26 acceptance examples (AE-01–24 for Sprints 1–3, AE-25–26 for authentication and partner linking), fixture definitions and calculated distance oracles |
| [Station fixture JSON](data/seed_stations_v0.json) | 18 fictional Hanoi-area records, two fictional families and empty starting orders/drafts; data only, no executable loader |
| [Database design](docs/design/Database_Design.md) | Draft data requirements, ER entities/relationships, relational schema and normalization (task 1.1.3, review pending) |
| [UML diagrams package](docs/design/UML_Diagrams.md) | Consolidated Use Case, Domain & Design Class, State, Sequence, and full ERD (`001`–`004`) diagrams with UML 2.x `.drawio` sources for the final report |
| [Reservation design](docs/design/Reservation_Design.md) / [evidence](docs/design/Reservation_Design_Evidence.md) | Task 2.1.3 v2.4: session, draft, reservation and idempotency states; sequence diagrams; ERD v2 (no schema change); atomic confirm/cancel/expiry SQL; `python db/check_reservation_tx.py` verifies them on a `*_test` PostgreSQL database. Booking API contract in [api_contracts.md §6](docs/architecture/api_contracts.md) |
| [Create-reservation API evidence](docs/design/Reservation_Create_API_Evidence.md) | Task 2.2.1: `POST /reservation-drafts`, `GET /reservation-drafts/{id}`, `POST /reservations` with atomic stock hold on PostgreSQL; validation, retry and last-battery concurrency tests |
| [Migrations](db/migrations/) / [seed](db/seed.sql) SQL | Numbered PostgreSQL schema migrations (`001_initial_schema.sql`, `002_reservation_stock.sql`, `003_driver_auth.sql`, `004_auth_rate_limit.sql`) and insert-only seed generated from the station fixture |
| [Demo database CLI](scripts/demo_database.py) / [runbook](docs/plans/3.2.3-demo-runbook.md) | Guarded seed and reset for an isolated PostgreSQL demo database, with 38 checks in the same transaction |
| [Seed check](db/check_seed.py) | SQL smoke check on throwaway in-memory SQLite |

See the [drift closure report](2026-12-30_DRIFT_CLOSURE.md) for the scope of the December 30 checks and the remaining verification limits. The [master plan](../Vinergy_Project_Plan.xlsx) and [detailed plan](../Vinergy_Detail_Plan.xlsx) own scheduling and Story Points; this package does not alter them or introduce work-hour assumptions.

## Scope decisions

- Charging is discovery only. Only an eligible swapping station can reserve **exactly one battery**.
- `FAM_A`/`FAM_B` and all stations are fictional fixture categories, not real battery specifications or operator/manufacturer affiliations. Coordinates are approximate illustrations, not verified physical sites.
- A compatible zero-stock station remains discoverable but cannot be booked. Booking's nearest candidate must be open, compatible, swapping-capable and currently stocked.
- Drafts hold no stock. Confirmation, atomic checks, idempotency, ownership and release-once cancellation/expiry are shared by form and chat.
- A driver may hold multiple active reservations, each from a separate eligible draft while stock lasts. The demo defaults are five minutes from draft creation to confirm and fifteen minutes from confirmation to expiry. See [SRS §8](docs/requirements/SRS.md#8-truy-vết-và-các-quyết-định-còn-mở).

Sprint 1 (2–15 Nov) delivers discovery and an LLM tool spike; Sprint 2 (16–29 Nov) the form reservation lifecycle; Sprint 3 (30 Nov–13 Dec) full bounded chat and the frozen release. **17 Dec 2026 is one presentation session**, with no new development week.

The requirements are written in English; Vietnamese sample utterances represent the intended demo conversations.

## Quickstart (Local Setup & Tests)

> Task 1.3.1 runnable skeleton. Credentials and API keys must never be committed to source control.

1. **Environment configuration**
   ```bash
   cp .env.example .env
   ```
   Fill in local values if needed (leave secrets out of Git).

2. **Database seed & reset verification (SQLite, Python 3.8+)**
   ```bash
   python db/check_seed.py
   ```

3. **Backend (FastAPI)**
   ```bash
   cd backend
   python -m venv .venv
   # Windows PowerShell: .venv\Scripts\Activate.ps1
   # macOS/Linux: source .venv/bin/activate
   pip install -r requirements.txt
   python -m pytest -v
   uvicorn app.main:app --reload --no-access-log --no-proxy-headers
   ```
   Health check: `http://127.0.0.1:8000/health`

4. **Frontend (React + Vite)**
   ```bash
   cd frontend
   npm ci
   npm run build
   npm run dev
   ```
   Dev server: `http://localhost:5173`

   The frontend opens the API-connected station finder. See the [station discovery guide](frontend/README.md) for Maps configuration, browser tests and acceptance checks.

## Reservation lifecycle and expiry

Reservation creation, cancellation and owner-scoped order reads require a seeded PostgreSQL database configured through `DATABASE_URL` and a private `SESSION_SECRET`. For a local demonstration, prepare the PostgreSQL database with the [demo runbook](docs/plans/3.2.3-demo-runbook.md) before starting the API. The server starts an expiry worker when PostgreSQL is configured. It sweeps immediately and then periodically; expired holds are also reconciled on reads, cancellation and confirmation replay. `EXPIRY_WORKER_ENABLED=false` disables the scheduled worker without disabling request-time reconciliation. See `.env.example` for configuration.

The demo worker sweeps every 30 seconds by default and targets release within 60 seconds of expiry. Downtime, lock contention or database failures can delay release. The worker retries after errors and rechecks overdue holds on restart. Cancellation and expiry operate on simulated reservations only.

PostgreSQL integration tests require `TEST_DATABASE_URL` pointing to a disposable database whose name ends in `_test`. These tests reset its contents; never point them at data you need to keep. Run `python -m pytest -q` from `backend/` and confirm the PostgreSQL tests are not skipped before relying on concurrency results.

`EXPIRY_LOCK_TIMEOUT_MS` bounds an individual database lock wait during a sweep (default 5000 ms). A timeout rolls back that sweep and the worker retries. It does not bound connection stalls or total sweep duration. After a successful sweep commits, a warning is logged if its measured maximum release delay exceeds the configured draft target.

## Sprint 3 chat backend

`POST /api/v1/chat` requires an active authenticated session cookie (`vinergy_sid` from Google OAuth or demo login) and `X-CSRF-Token`. Its JSON body contains `message` and `context` with `location` (`{ "lat": ..., "lng": ... }` or `null`) and `family_code` (`"FAM_A"`, `"FAM_B"`, or `null`). `context.active_draft_id` may optionally refer to a draft owned by the current user. Responses contain `reply`, `tool_results`, and `fallback`; clients should render station and draft cards from structured tool results.

## Driver authentication & simulated partner linking

`backend/app/auth/` provides unified session management via **Google OAuth 2.0 (Authorization Code + PKCE/OIDC)** (`/api/v1/auth/google/login`, `/callback`, creating `DRV-<12 hex>` accounts in `auth_identity`), alongside demo account sign-in (`/api/v1/demo-session` when `DEMO_LOGIN_ENABLED=true`), unified profile/logout (`/api/v1/auth/me`, `DELETE /api/v1/auth/session`), DB-backed rate limiting (`auth_rate_window`), and simulated B2B partner linking (`GREENSM`, `GRAB`, `BE` under `/api/v1/driver/links/*`). See [api_contracts.md §3.5–§3.8](docs/architecture/api_contracts.md) and [frontend/README.md](frontend/README.md#google-oauth-and-demo-sign-in).

The server loads the versioned Sprint 3 prompt and uses the same station and reservation services as the form. Chat may prepare one user-bound draft but cannot confirm a reservation; the user confirms through `POST /api/v1/reservations`. Provider and service failures offer the manual-form fallback. The mock provider supports a limited set of deterministic English/Vietnamese phrases for local tests; it is not a substitute for testing a configured real provider.

Exact location should be supplied in structured application context, not message text. Common coordinate formats in message text are rejected before the provider call, but this free-text check is heuristic, not a guarantee that every possible textual description of a location is removed. See the [chat UI guide](frontend/README.md#use-the-station-and-reservation-assistant-wbs-315) for the browser flow.

For safety, chat replies are bounded and generated from validated tool outcomes instead of displaying the provider's free-form claims. Draft selection is conservative: name a station ID explicitly or ask for the nearest station, and use structured context for location and family. This can ask for clarification on otherwise understandable phrases; it does not infer missing choices from prior unstructured conversation.
