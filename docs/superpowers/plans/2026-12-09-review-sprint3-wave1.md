# Sprint 3 Wave 1 Review Plan (WBS 3.1.1, 3.1.2, 3.2.1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to execute this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Execute a structured, evidence-backed review of the first three Sprint 3 Wave 1 deliverables (`3.1.1`, `3.1.2`, `3.2.1`) and produce a signed-off review report with Go/No-Go handoff gates for WBS `3.1.3` (Nguyễn Đăng Dương), `3.1.4` (Bùi Quang Minh), and `3.3.1` (Lê Nguyễn Trường Thành).

**Architecture:** Review each deliverable in its own isolated git checkout (`main` for `3.1.1`, temporary worktrees for `origin/feat/3.1.2` and `origin/feat/3.2.1-llm-failure-limits`) in dependency order (`3.1.1` → `3.2.1` → `3.1.2`), running every automated test suite and static contract check, followed by a 3-way cross-contract audit (`3.1.1 ↔ 3.2.1 ↔ 3.1.2`) and a consolidated review report in `docs/plans/3.1-wave1-review.md`.

**Tech Stack:** Git worktrees, Python 3 + `pytest` / `pytest-cov` (`backend/.venv`), Node.js + Vite + Playwright (`prototypes/chat-cards`), JSON Schema Draft 2020-12.

**Spec:**
- `docs/plans/3.1.1-llm-prompt-and-dialogues.md`
- `docs/prompts/system_prompt_v1.md`
- `docs/architecture/tool_schemas.json` (v2.0)
- `docs/architecture/api_contracts.md` (§2.1–§2.2, §5.4–§5.6)
- `docs/design/Chat_UI_Design.md` (on `origin/feat/3.1.2`)
- `docs/requirements/SRS.md` (`FR-05`–`FR-13`, `BR-01`–`BR-10`, `NFR-01`–`NFR-08`) and `docs/requirements/Acceptance_Examples_and_Sample_Data.md` (`AE-08`–`AE-21`, `AE-23`)

## Global Constraints

- **Repo root:** `/Volumes/DESIGN/phucminh/HUST/2026.1/Software_engineering/Project/Vinergy-main`.
- **Target commits under review:** `3.1.1` on `main` (`c1b5a43`), `3.1.2` on `origin/feat/3.1.2` (`683480a`), `3.2.1` on `origin/feat/3.2.1-llm-failure-limits` (`92f2b42`).
- **Read-only during review:** Do not mutate source code on `main` or the feature branches during review; only write the review report `docs/plans/3.1-wave1-review.md` (and clean up temporary worktrees at the end).
- **Zero secret leakage (`NFR-03`):** Never log, print, or paste real `LLM_API_KEY` values, raw SQL, or stack traces into the review report.
- **Canonical allowlist (`3.1.1`):** Exactly 3 LLM tools (`search_stations`, `get_station_detail`, `prepare_reservation_draft`); `confirm_reservation` must NOT be exposed to the LLM.
- **Canonical error codes (`3.1.1` / `3.2.1`):** Exactly 13 `ToolError.code` values (`INVALID_INPUT`, `LOCATION_REQUIRED`, `FAMILY_REQUIRED`, `SESSION_REQUIRED`, `SESSION_EXPIRED`, `STATION_NOT_FOUND`, `STATION_NOT_ELIGIBLE`, `NO_ELIGIBLE_STATION`, `DRAFT_NOT_FOUND`, `DRAFT_STALE`, `DRAFT_ALREADY_USED`, `TOOL_NOT_ALLOWED`, `INTERNAL_ERROR`).
- **Canonical limits (`3.2.1`):** `LLM_TIMEOUT_MS=15000` (`1000..60000`), `LLM_MAX_TOOL_ROUNDS=3` (`1..10`), `LLM_MAX_TOOL_CALLS_PER_TURN=6` (`1..20`), `LLM_RATE_LIMIT_PER_MINUTE=10` (`>=1`), `LLM_PROVIDER_CALLS_PER_MINUTE` optional (`>=1`).
- **Coverage floor (`NFR-08`):** Backend `app/llm` test coverage must be `>= 80%`.
- **Severity policy:** `CRITICAL` blocks merge and handoff; `HIGH` must be fixed before `3.1.3`/`3.1.4` rely on the branch; `MEDIUM`/`LOW` are logged as follow-ups.

## Review Focus

1. **`google_genai.py` schema sanitizer vs `tool_schemas.json` v2.0:** `prepare_reservation_draft` introduces `oneOf`/`const`/`not` or mutually exclusive constraints (`station_id` vs `use_nearest`/`radius_km`) that `google-genai` SDK schema conversion can reject at runtime — verify `google_genai.py` strips/normalizes unsupported JSON Schema Draft 2020-12 keywords without dropping required fields (checked in Task 2, Step 4).
2. **Dual `MANUAL_FORM` transport shape (`HTTP 429/500/503/504` vs `HTTP 200 OK`):** `3.2.1` returns `fallback: "MANUAL_FORM"` inside an `ErrorEnvelope` on HTTP `429/500/503/504`, AND inside a `200 OK` chat payload when hitting `LLM_MAX_TOOL_ROUNDS`, `LLM_MAX_TOOL_CALLS_PER_TURN`, or a `ToolError(code="INTERNAL_ERROR")` — verify `3.1.2` UI handles both shapes cleanly instead of only catching HTTP error statuses (checked in Task 5, Step 2).
3. **`ToolError.details` structure drift across `3.1.1 ↔ 3.2.1 ↔ 3.1.2`:** Combined missing context (`LOCATION_REQUIRED` with `location` + `family_code`), `INVALID_INPUT` reasons (`MUST_BE_ONE`, `MUTUALLY_EXCLUSIVE`), and `STATION_NOT_ELIGIBLE` reasons (`CHARGING_ONLY`, `UNSUPPORTED_FAMILY`, `OUT_OF_STOCK`, `STATION_CLOSED`, `STATION_MAINTENANCE`) must use identical field names and reason codes across schema, backend `make_tool_error`, and UI clarification/error cards (checked in Task 5, Step 1).
4. **Rate-limiter edge cases under concurrent / multi-session traffic (`3.2.1`):** `InMemoryRateLimiter` uses `time.monotonic()`, a `Lock`, and periodic cleanup — verify `bool` limits (`True`/`False`) are rejected, `Retry-After` is always `>= 1`, and per-session vs global `LLM_PROVIDER_CALLS_PER_MINUTE` caps do not starve or miscount when one cap rejects (checked in Task 3, Step 2).
5. **Prototype-to-production boundary for `3.1.5` handoff (`3.1.2`):** `prototypes/chat-cards/src/lib/chatCardsCore.js` (1,758 lines) and `ChatPrototypeApp.jsx` (742 lines) are large — verify presentational cards (`StationChatCards`, `ClarificationChatCard`, `DraftConfirmChatCard`, `ManualFormFallbackCard`) consume pure contract props (`tool_results`, `ReservationDraftData`, `fallback`) rather than reaching into mock/harness internals (checked in Task 4, Step 3).

---

## File Structure

- **Create (review deliverable):** `Project/Vinergy-main/docs/plans/3.1-wave1-review.md` — Consolidated review report containing environment SHAs, automated test outputs, per-task checklists, 3-way contract matrix, severity-ranked findings, and Go/No-Go handoff decisions for `3.1.3`, `3.1.4`, and `3.3.1`.
- **Temporary worktrees (deleted in Task 5):**
  - `Project/review-3.1.2` — Detached checkout of `origin/feat/3.1.2` (`683480a`).
  - `Project/review-3.2.1` — Detached checkout of `origin/feat/3.2.1-llm-failure-limits` (`92f2b42`).

---

### Task 1: Isolated Review Environment & Git Lineage Check

**Files:**
- Create: `Project/Vinergy-main/docs/plans/3.1-wave1-review.md` (skeleton with exact SHAs & merge-tree results)

**Interfaces:**
- Consumes: Git refs `main`, `origin/feat/3.1.2`, `origin/feat/3.2.1-llm-failure-limits` in `Project/Vinergy-main`.
- Produces: Two isolated worktrees (`Project/review-3.1.2`, `Project/review-3.2.1`) and initialized `docs/plans/3.1-wave1-review.md` with verified SHAs and mergeability status.

- [ ] **Step 1: Verify exact SHAs and merge-bases**

Run:
```bash
cd /Volumes/DESIGN/phucminh/HUST/2026.1/Software_engineering/Project/Vinergy-main
git fetch origin
git rev-parse main origin/feat/3.1.2 origin/feat/3.2.1-llm-failure-limits
git merge-base main origin/feat/3.1.2
git merge-base main origin/feat/3.2.1-llm-failure-limits
```
Expected: Both merge-bases equal `main` (`c1b5a4371d3ccbe066092b891f6700cfa56c47da`), confirming both feature branches include `3.1.1`.

- [ ] **Step 2: Dry-run mergeability between `3.1.2` and `3.2.1`**

Run:
```bash
cd /Volumes/DESIGN/phucminh/HUST/2026.1/Software_engineering/Project/Vinergy-main
git merge-tree --write-tree origin/feat/3.1.2 origin/feat/3.2.1-llm-failure-limits
```
Expected: Exit code `0` with a tree SHA and zero conflict markers.

- [ ] **Step 3: Create temporary detached worktrees**

Run:
```bash
cd /Volumes/DESIGN/phucminh/HUST/2026.1/Software_engineering/Project/Vinergy-main
git worktree add --detach ../review-3.1.2 origin/feat/3.1.2
git worktree add --detach ../review-3.2.1 origin/feat/3.2.1-llm-failure-limits
git worktree list
```
Expected: `git worktree list` shows `Vinergy-main` (`main`), `review-3.1.2` (`683480a`), and `review-3.2.1` (`92f2b42`).

- [ ] **Step 4: Initialize `docs/plans/3.1-wave1-review.md`**

Create `Project/Vinergy-main/docs/plans/3.1-wave1-review.md` with sections:
1. Metadata & Verified SHAs (from Step 1–2)
2. Task 3.1.1 Review Results
3. Task 3.2.1 Review Results
4. Task 3.1.2 Review Results
5. 3-Way Cross-Contract Audit (`3.1.1 ↔ 3.2.1 ↔ 3.1.2`)
6. Consolidated Findings (`CRITICAL` / `HIGH` / `MEDIUM` / `LOW`)
7. Handoff Gate (`3.1.3`, `3.1.4`, `3.3.1`)

---

### Task 2: Review WBS `3.1.1` — System Prompt v1, `tool_schemas.json` v2.0 & `CONV-01..10`

**Files:**
- Read: `Project/Vinergy-main/docs/prompts/system_prompt_v1.md`
- Read: `Project/Vinergy-main/docs/architecture/tool_schemas.json`
- Read: `Project/Vinergy-main/docs/plans/3.1.1-llm-prompt-and-dialogues.md`
- Read: `Project/Vinergy-main/backend/app/llm/providers/google_genai.py`
- Read: `Project/Vinergy-main/backend/tests/test_prompt_and_schemas_3_1_1.py`
- Read: `Project/Vinergy-main/data/seed_stations_v0.json`
- Modify: `Project/Vinergy-main/docs/plans/3.1-wave1-review.md` (Section 2)

**Interfaces:**
- Consumes: `main` checkout (`c1b5a43`) and `backend/.venv/bin/pytest`.
- Produces: Verified `3.1.1` contract inventory (3 tools, 13 `ToolError.code` values, `ReservationDraftData` fields, `CONV-01..10` accuracy) and `3.1.1` findings in `docs/plans/3.1-wave1-review.md`.

- [ ] **Step 1: Run `3.1.1` automated contract tests**

Run:
```bash
cd /Volumes/DESIGN/phucminh/HUST/2026.1/Software_engineering/Project/Vinergy-main/backend
.venv/bin/pytest -v tests/test_prompt_and_schemas_3_1_1.py tests/test_llm_helpers.py
```
Expected: All tests `PASS` (0 failures, 0 errors).

- [ ] **Step 2: Audit `tool_schemas.json` v2.0 against SRS & `BR-*` rules**

Inspect `docs/architecture/tool_schemas.json` and confirm each invariant:
- `schema_version` is `2.0` and Draft 2020-12.
- Tool allowlist contains **only** `search_stations`, `get_station_detail`, `prepare_reservation_draft` (no `confirm_reservation`).
- Every tool input schema sets `additionalProperties: false` and excludes `lat`, `lng`, `user_id`, `owner`, `demo_user`.
- `prepare_reservation_draft` pins `quantity` to `1`, enforces mutually exclusive `station_id` vs `use_nearest: true`, and disallows `radius_km` when `station_id` is supplied.
- `$defs.ToolError.properties.code.enum` contains the exact 13 canonical codes.
- `$defs.ReservationDraftData` defines `draft_id`, `station_id`, `family_code`, `quantity`, `hold_minutes`, `expires_at` (and optional `distance_display`).

- [ ] **Step 3: Audit `system_prompt_v1.md` and `CONV-01..10` against `seed_stations_v0.json`**

Check:
- `system_prompt_v1.md` encloses prompt text in a single ````prompt` fence, defines `{location_status}`, `{family_code_status}`, `{active_draft_status}`, forbids inferring `FAM_A`/`FAM_B` from real vehicle brands, forbids booking `CHARGING`, forbids `quantity != 1`, enforces prompt-injection defense (`BR-10`, `AE-20`), and requires simulated-data disclosure (`BR-01`).
- Spot-check `CONV-01`, `CONV-06`, `CONV-07` against `data/seed_stations_v0.json`: `ST-02` is `CHARGING`-only, `ST-04` supports `FAM_B` only, `ST-05` has `0` `FAM_A` stock, and Haversine distance from `ST-05 (21.0032, 105.856)` to `ST-03` (`1.2 km`) is shorter than to `ST-01` (`1.3 km`).

- [ ] **Step 4: Verify Review Focus #1 — `google_genai.py` schema sanitization on v2.0**

Inspect `backend/app/llm/providers/google_genai.py` (especially the lines changed in `c1b5a43`) and confirm how `prepare_reservation_draft` (including `oneOf`/`anyOf`/`const`/`not` or nested `$ref`) is converted into `google.genai.types.FunctionDeclaration`. Run a quick one-liner with `.venv/bin/python` to instantiate the schema converter against all 3 tools from `docs/architecture/tool_schemas.json` and confirm no exception and no stripped required properties.

- [ ] **Step 5: Record `3.1.1` findings in `docs/plans/3.1-wave1-review.md`**

Append test output summary, checklist pass/fail table, and any `CRITICAL`/`HIGH`/`MEDIUM`/`LOW` findings to Section 2 of `docs/plans/3.1-wave1-review.md`.

---

### Task 3: Review WBS `3.2.1` — Error Contracts, Timeout, Call Limits & `MANUAL_FORM` Fallback

**Files:**
- Read: `Project/review-3.2.1/backend/app/llm/errors.py`
- Read: `Project/review-3.2.1/backend/app/llm/limits.py`
- Read: `Project/review-3.2.1/backend/app/llm/orchestrator.py`
- Read: `Project/review-3.2.1/backend/app/llm/spike_router.py`
- Read: `Project/review-3.2.1/backend/app/core/config.py`
- Read: `Project/review-3.2.1/.env.example`
- Read: `Project/review-3.2.1/docs/architecture/api_contracts.md`
- Read: `Project/review-3.2.1/backend/tests/test_llm_resilience_3_2_1.py`
- Modify: `Project/Vinergy-main/docs/plans/3.1-wave1-review.md` (Section 3)

**Interfaces:**
- Consumes: `Project/review-3.2.1` worktree (`92f2b42`), `3.1.1` 13-code list from Task 2, and `Project/Vinergy-main/backend/.venv/bin/pytest`.
- Produces: Verified `3.2.1` backend test + coverage evidence and `3.2.1` findings in `docs/plans/3.1-wave1-review.md`.

- [ ] **Step 1: Run `3.2.1` tests, regression tests, and coverage report**

Run:
```bash
cd /Volumes/DESIGN/phucminh/HUST/2026.1/Software_engineering/Project/review-3.2.1/backend
../../Vinergy-main/backend/.venv/bin/pytest -v tests/test_llm_resilience_3_2_1.py
../../Vinergy-main/backend/.venv/bin/pytest -v --cov=app/llm --cov-report=term-missing tests/test_llm_resilience_3_2_1.py tests/test_llm_spike.py tests/test_spike_fixes.py tests/test_prompt_and_schemas_3_1_1.py tests/test_llm_helpers.py
```
Expected: All tests `PASS` and `app/llm` coverage `>= 80%`.

- [ ] **Step 2: Audit `errors.py`, `limits.py`, `config.py`, and `.env.example` (includes Review Focus #4)**

Verify:
- `TOOL_ERROR_CODES` in `errors.py` matches the 13 codes in `tool_schemas.json` v2.0 1-to-1.
- `FALLBACK_ERROR_STATUS` maps `RATE_LIMITED: 429`, `INTERNAL_ERROR: 500`, `UPSTREAM_UNAVAILABLE: 503`, `UPSTREAM_TIMEOUT: 504`.
- `build_fallback_error_response` sets `X-Request-Id`, `Cache-Control: no-store`, `Retry-After` (clamped `>= 1`), and root-level `"fallback": "MANUAL_FORM"`.
- `config.py` validates ranges for all 5 env vars (`LLM_TIMEOUT_MS`, `LLM_MAX_TOOL_ROUNDS`, `LLM_MAX_TOOL_CALLS_PER_TURN`, `LLM_RATE_LIMIT_PER_MINUTE`, `LLM_PROVIDER_CALLS_PER_MINUTE`) and matches `.env.example` defaults.
- **Review Focus #4:** Check `limits.py` (`InMemoryRateLimiter`) and `spike_router.py` when both per-session limit and global `LLM_PROVIDER_CALLS_PER_MINUTE` are active: confirm a rejected global limit does not permanently corrupt per-session quota (or document the exact order of checks), `bool` limits raise `ValueError`, and `Retry-After` is always `>= 1`.

- [ ] **Step 3: Audit `orchestrator.py` and `spike_router.py` failure & no-retry invariants**

Verify:
- Zero automatic retries on provider timeout/error or tool exception (`AE-21`).
- Exceeding `LLM_MAX_TOOL_ROUNDS` or `LLM_MAX_TOOL_CALLS_PER_TURN` stops before executing over-budget tool calls and returns `200 OK` with an honest Vietnamese message + `"fallback": "MANUAL_FORM"`.
- Unexpected tool exceptions are wrapped into `make_tool_error("INTERNAL_ERROR", ...)` without leaking stack traces, SQL, or `LLM_API_KEY`, and trigger `"fallback": "MANUAL_FORM"`.
- Provider/tool errors are never converted into `stations: []` or fabricated booking confirmations.

- [ ] **Step 4: Record `3.2.1` findings in `docs/plans/3.1-wave1-review.md`**

Append pytest + coverage summary, checklist results, and any `CRITICAL`/`HIGH`/`MEDIUM`/`LOW` findings to Section 3 of `docs/plans/3.1-wave1-review.md`.

---

### Task 4: Review WBS `3.1.2` — Chat UI Design & `prototypes/chat-cards` Prototype

**Files:**
- Read: `Project/review-3.1.2/docs/design/Chat_UI_Design.md`
- Read: `Project/review-3.1.2/prototypes/chat-cards/README.md`
- Read: `Project/review-3.1.2/prototypes/chat-cards/scripts/check-oracle.mjs`
- Read: `Project/review-3.1.2/prototypes/chat-cards/tests/chat-cards.spec.js`
- Read: `Project/review-3.1.2/prototypes/chat-cards/src/components/StationChatCards.jsx`
- Read: `Project/review-3.1.2/prototypes/chat-cards/src/components/ClarificationChatCard.jsx`
- Read: `Project/review-3.1.2/prototypes/chat-cards/src/components/DraftConfirmChatCard.jsx`
- Read: `Project/review-3.1.2/prototypes/chat-cards/src/components/ManualFormFallbackCard.jsx`
- Read: `Project/review-3.1.2/prototypes/chat-cards/src/ChatPrototypeApp.jsx`
- Modify: `Project/Vinergy-main/docs/plans/3.1-wave1-review.md` (Section 4)

**Interfaces:**
- Consumes: `Project/review-3.1.2` worktree (`683480a`), Node/npm + Playwright Chromium.
- Produces: Verified oracle, Playwright E2E, and production build results plus `3.1.2` design/code findings in `docs/plans/3.1-wave1-review.md`.

- [ ] **Step 1: Install dependencies and run oracle, Playwright E2E, and Vite build**

Run:
```bash
cd /Volumes/DESIGN/phucminh/HUST/2026.1/Software_engineering/Project/review-3.1.2/prototypes/chat-cards
npm ci
npm run check:oracle
npm run test:e2e
npm run build
```
Expected: `check:oracle` passes all 12 checks; `test:e2e` passes all 5 Chromium E2E tests (including `320px` `AE-23`); `npm run build` exits `0` with no errors.

- [ ] **Step 2: Audit `docs/design/Chat_UI_Design.md` and UI guardrails**

Verify:
- Station cards render strictly from `tool_results` (`FR-10`), display simulated-data notice (`BR-01`), and omit any booking CTA on `CHARGING`-only stations (`ST-02`, `CONV-01`/`CONV-04`).
- Clarification card handles missing `location`, missing `family_code`, combined `[location, family_code]` (`CONV-02`), real-brand guardrail (`CONV-03`), and `quantity != 1` guardrail (`CONV-05`).
- Draft confirmation card displays `station_id`, station name, `family_code`, `quantity: 1`, `hold_minutes`, `expires_at`, explicit "chưa giữ tồn kho" copy, locks superseded drafts (`SUPERSEDED` on `ST-01 → ST-03`, `CONV-08`/`D-01`), and preserves `UNKNOWN_OUTCOME` with same `Idempotency-Key` replay (`CONV-10`/`BR-08`).
- Fallback card renders `MANUAL_FORM` recovery path on provider failures (`504`/`503`/`429`).

- [ ] **Step 3: Verify Review Focus #5 — `3.1.5` component handoff boundary**

Inspect imports and props of `StationChatCards.jsx`, `ClarificationChatCard.jsx`, `DraftConfirmChatCard.jsx`, and `ManualFormFallbackCard.jsx`: confirm whether they depend only on pure contract props or are tightly coupled to `chatCardsCore.js` / `chatCardsApi.js` mock internals. Flag any tight coupling or oversized-file maintainability risks (`chatCardsCore.js` 1,758 lines, `ChatPrototypeApp.jsx` 742 lines) with concrete recommendations for `3.1.5`.

- [ ] **Step 4: Record `3.1.2` findings in `docs/plans/3.1-wave1-review.md`**

Append `check:oracle`, `test:e2e`, and `build` results, checklist table, and `CRITICAL`/`HIGH`/`MEDIUM`/`LOW` findings to Section 4 of `docs/plans/3.1-wave1-review.md`.

---

### Task 5: 3-Way Cross-Contract Audit, Handoff Gate & Cleanup

**Files:**
- Modify: `Project/Vinergy-main/docs/plans/3.1-wave1-review.md` (Sections 5, 6, 7)

**Interfaces:**
- Consumes: Findings and verified contract details from Tasks 2, 3, and 4.
- Produces: Final `docs/plans/3.1-wave1-review.md` with 3-way contract parity table, severity-ranked findings, Go/No-Go handoff checklist for `3.1.3` / `3.1.4` / `3.3.1`, and cleaned-up worktrees.

- [ ] **Step 1: Verify Review Focus #3 — 13 `ToolError.code` & `details` parity (`3.1.1 ↔ 3.2.1 ↔ 3.1.2`)**

Compare side-by-side:
- `tool_schemas.json` v2.0 (`3.1.1`)
- `backend/app/llm/errors.py` & `docs/architecture/api_contracts.md` (`3.2.1`)
- `docs/design/Chat_UI_Design.md` & `prototypes/chat-cards/src/lib/chatCardsCore.js` (`3.1.2`)

Confirm 1-to-1 match on all 13 error codes, `details` item shape (`{field, reason}` vs string list), reason enum values (`MUST_BE_ONE`, `MUTUALLY_EXCLUSIVE`, `CHARGING_ONLY`, `UNSUPPORTED_FAMILY`, `OUT_OF_STOCK`, `STATION_CLOSED`, `STATION_MAINTENANCE`), and `ReservationDraftData` fields. Log any mismatch as `CRITICAL` (if breaking) or `HIGH`.

- [ ] **Step 2: Verify Review Focus #2 — Dual `MANUAL_FORM` transport parity (`3.2.1 ↔ 3.1.2`)**

Check that `3.1.2`'s `ManualFormFallbackCard` / `ChatPrototypeApp` and `docs/design/Chat_UI_Design.md` handle **both**:
1. HTTP `429 / 500 / 503 / 504` `ErrorEnvelope` containing top-level `"fallback": "MANUAL_FORM"`, `request_id`, and `Retry-After` (for `429`), AND
2. HTTP `200 OK` chat response containing `"fallback": "MANUAL_FORM"` (when `LLM_MAX_TOOL_ROUNDS`, `LLM_MAX_TOOL_CALLS_PER_TURN`, or tool `INTERNAL_ERROR` occurs).

Log any gap in `3.1.2` or `3.2.1` with exact file/line references.

- [ ] **Step 3: Finalize severity-ranked findings & Go/No-Go Handoff Gate in `docs/plans/3.1-wave1-review.md`**

Populate Sections 5, 6, and 7:
- Consolidated findings table (`ID | WBS | Severity | File:Line | Issue | Required Fix | Owner`).
- Explicit Go/No-Go gate for:
  - **Nguyễn Đăng Dương (`3.1.3`)** — Orchestrator + real prompt/schema/limits integration
  - **Bùi Quang Minh (`3.1.4`)** — `prepare_reservation_draft` tool adapter + `ReservationService` integration
  - **Lê Nguyễn Trường Thành (`3.3.1`)** — Vietnamese prompt suite & regression cases (`CONV-01..10`)

- [ ] **Step 4: Remove temporary review worktrees**

Run:
```bash
cd /Volumes/DESIGN/phucminh/HUST/2026.1/Software_engineering/Project/Vinergy-main
git worktree remove ../review-3.1.2
git worktree remove ../review-3.2.1
git worktree list
git status --short
```
Expected: Only `Project/Vinergy-main` remains in `git worktree list`; `git status --short` shows only `docs/plans/3.1-wave1-review.md` (and `docs/superpowers/plans/2026-12-09-review-sprint3-wave1.md` if untracked).
