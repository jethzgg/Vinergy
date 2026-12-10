# Chat cards, clarification and 1-battery confirmation — UI prototype (WBS 3.1.2)

Reviewable front end for the Sprint 3 bounded 2-intent conversational assistant:
grounded station search/detail cards rendered strictly from `tool_results`,
interactive missing-context clarification (`LOCATION_REQUIRED`, `FAMILY_REQUIRED`,
real-brand and `BR-02`/`BR-05` guardrails), immutable 1-battery draft confirmation
cards (`ReservationDraftData`, 0 stock held before confirm), choice-change draft
superseding requiring renewed confirmation (`D-01`), same-key unknown-outcome
reconciliation (`BR-08`), and `MANUAL_FORM` service-failure fallback (`3.2.1`).
**Draft for review & `3.1.5` handoff — not a release.**

> **3.1.5 integration boundary (for M5):** Reuse **only** the pure UI components under
> `src/components/` (`StationChatCards`, `ClarificationChatCard`, `DraftConfirmChatCard`,
> `ManualFormFallbackCard`). Do **not** copy `src/lib/chatCardsCore.js` or `src/lib/chatCardsApi.js`
> into `frontend/src/`; wire the components directly to the real `POST /api/v1/chat` (`3.1.3` /
> `3.2.1`, handling both HTTP `429`/`503`/`504` with `fallback: "MANUAL_FORM"` and HTTP `200` with
> `fallback === "MANUAL_FORM"`) and `POST /api/v1/reservations` (`2.2.1`) endpoints.

All data uses the fictional fixture in
[`data/seed_stations_v0.json`](../../data/seed_stations_v0.json) (`BR-01`). Design
specification, state machines, wireframes and `3.1.5` component handoff contract live
in [`docs/design/Chat_UI_Design.md`](../../docs/design/Chat_UI_Design.md).

## Run it

```bash
cd prototypes/chat-cards
npm install
npm run dev          # http://localhost:5175
```

Verification & build scripts:

```bash
npm run check:oracle # assert 3.1.1 CONV-01..10, tool_schemas v2.0 & atomic confirm (12 checks)
npx playwright install chromium  # one-time browser setup if not already installed
npm run test:e2e     # 5 Chromium E2E tests (CONV-01, CONV-02/03, CONV-08, CONV-10, 320px AE-23)
npm run build        # production bundle into dist/
npm run preview      # serve the built bundle on port 4175
```

## Review scenarios (`CONV-01`–`CONV-10` harness bar)

The dashed bar under the header is a review harness aligned 1-to-1 with
[`docs/plans/3.1.1-llm-prompt-and-dialogues.md`](../../docs/plans/3.1.1-llm-prompt-and-dialogues.md):

| # | Scenario | Acceptance examples & verified behaviour |
| --- | --- | --- |
| 1 | `CONV-01` Sạc → Đổi pin gần nhất | `AE-19`, `AE-09`, `AE-10` — `ST-02` charging card has no booking button; nearest swap draft picks `ST-03` (`FAM_A`, `1 pin`, `hold_minutes`, 0 stock held until confirmed) |
| 2 | `CONV-02` Thiếu vị trí & nhóm pin | `AE-04` — `LOCATION_REQUIRED` with combined `[location, family_code]` details; one-click context chips resume the pending query |
| 3 | `CONV-03` Nêu hãng xe VinFast | `BR-10` — explains `FAM_A`/`FAM_B` are fictional demo families and never infers from real brands |
| 4 | `CONV-04` Từ chối đặt cổng sạc | `BR-02`, `AE-03` — refuses charging-port booking at `ST-02`, shows simulated ports + Maps directions, offers swap search |
| 5 | `CONV-05` Đòi đặt 2 pin | `BR-05`, `AE-08` — rejects `quantity = 2`, asks explicit confirmation to prepare a `1 pin` draft |
| 6 | `CONV-06` Hết pin & bán kính 0.5km | `AE-18` — skips zero-stock `ST-05` for `ST-03` (`1.2 km`); with `0.5 km` range returns `NO_ELIGIBLE_STATION` without silently widening radius |
| 7 | `CONV-07` Sai nhóm pin `ST-04` | `AE-02`, `AE-10a` — `STATION_NOT_ELIGIBLE (UNSUPPORTED_FAMILY)` with nearest-eligible recovery |
| 8 | `CONV-08` Đổi ý `ST-01` → `ST-03` | `D-01`, `AE-17` — marks `ST-01` draft card `SUPERSEDED` (confirm locked) and requires renewed confirmation on the new `ST-03` card |
| 9 | `CONV-09` Chặn Injection & `ST-99` | `AE-20`, `BR-10` — blocks cross-user `USER-B` / stock-bypass prompt injection and reports `ST-99` `STATION_NOT_FOUND` |
| 10 | `CONV-10` Lỗi LLM & Đối soát khóa | `AE-11`, `AE-21` — `504 UPSTREAM_TIMEOUT` renders `MANUAL_FORM` fallback; lost confirmation response keeps `UNKNOWN_OUTCOME` and replays via the same `Idempotency-Key` |
