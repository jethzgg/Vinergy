# Vinergy station discovery and reservations

The production frontend opens the simulated Hanoi station finder (named across Hanoi districts, with `FAM_A` displayed as **LFP 48V** and `FAM_B` as **LFP 72V**). Its first search uses the explicitly labelled **LOC-01 demo origin** (Hai Bà Trưng), SWAPPING, `FAM_A`, open stations and a 2 km radius. The FastAPI Station Service supplies each row, marker position, displayed distance and booking verdict.

## Run locally

From the repository root, start FastAPI in one terminal. These commands use PowerShell and Python 3.10+.

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python -m uvicorn app.main:app --reload --no-access-log --no-proxy-headers
```

The backend serves an in-memory SQLite copy of the repository seed when `DATABASE_URL` is unset. An existing seeded PostgreSQL database can be selected with the backend's `DATABASE_URL`. The versioned health endpoint is available at `http://127.0.0.1:8000/api/v1/health`.

In another terminal, from the repository root, use Node 20+ and npm.

```sh
cd frontend
npm ci
npm run dev
```

Open `http://localhost:5173`. Vite loads the repository-root `.env` as described in `.env.example`. Restart Vite after editing the environment and rebuild for production.

| Setting | Use |
| --- | --- |
| `VITE_API_BASE_URL` | Versioned backend base URL. Defaults to `http://127.0.0.1:8000/api/v1`. For a separate frontend origin, add its full origin to the backend's comma-separated `CORS_ORIGINS`. |
| `VITE_MAP_STYLE_URL` | Optional URL of a public MapLibre style licensed for your deployment. Leave empty to use OpenFreeMap Liberty. |

The default style is `https://tiles.openfreemap.org/styles/liberty`. OpenFreeMap allows its public instance to be embedded in websites without registering or obtaining a key. MapLibre displays the source attribution. [OpenFreeMap usage](https://openfreemap.org/) · [Integration guide](https://openfreemap.org/quick_start/)

For a custom GoGoDuk style, set `VITE_MAP_STYLE_URL` in the root environment file or Vercel build environment. Use a style and underlying tiles, fonts and sprites authorized for Vinergy. The previous demo style referenced a third-party CARTO key. Remove the old `VITE_GOGODUK_STYLE_URL` setting when migrating. Restart Vite or rebuild the deployed frontend after changing the style.

Station positions come from FastAPI and directions open Google Maps. An individual tile failure can leave a gap in the basemap while the station pins remain interactive. When the current view has no usable tiles, **Tải lại bản đồ** retries the basemap in place. Station markers remain available by mouse and keyboard. If the renderer cannot initialize, the list and directions remain available with a map retry button.

For existing Vercel installations, remove the obsolete `OPNAVI_SECURITY_JS_CODE`, `VITE_OPNAVI_REGION` and `VITE_OPNAVI_API_KEY` environment entries and redeploy the frontend and backend. Revoke the old provider credentials if previous deployments still have access to them.

The app retains React 18 and Vite 5. Tailwind CSS and its Vite plugin are pinned to the compatible 4.1.13 release for the prototype's utility classes and theme. Lucide React supplies the existing icons. The WBS 1.2.1 review harness imports the same controls, cards and drawer and injects its fixture transport and Leaflet map.

## Verify the increment

| Scenario | What to check |
| --- | --- |
| AE-01 | At the default origin, compare the list and pins for ST-01, ST-03, ST-05, ST-06 in distance order (0.0, 0.9, 1.3, 1.7 km). Select a card, close with Escape, then select a pin. Both open fresh details for the same station. |
| AE-02 | ST-05 has zero FAM_A batteries and stays discoverable. ST-04 is absent for FAM_A. Switch to FAM_B and inspect ST-04's five FAM_B batteries and unsupported FAM_A row. Direct API detail at `/api/v1/stations/ST-04?family_code=FAM_A` reports `UNSUPPORTED_FAMILY`. |
| AE-04 / AE-07 | Under **Đổi vị trí**, try browser location on localhost or HTTPS. Deny permission, enter an out-of-range latitude and submit. Correct the coordinates or choose LOC-02 to search again. A blank radius means unlimited range. |
| AE-05 | Set radius to 0.5 km and choose LOC-03. Both result surfaces clear. Stop FastAPI and search again to see the service error. Restart it and use **Thử lại**. |
| AE-06 | Block the basemap style request in browser developer tools, reload, and open a station from the list. **Chỉ đường tới trạm** opens a new tab at that station's coordinates. After unblocking the request and retrying, repeat AE-01 and confirm the tiles, pins, hover and selection on the live map. |

All inventory and locations are simulated. The distance shown is straight-line distance. Charging is discovery-only. Compatible swapping stations can open the Sprint 2 reservation form.

## Manage demo reservations (WBS 2.2.4)

Open the frontend at `http://127.0.0.1:5173` when using the default API URL. Use the same hostname for both services so the browser sends the session cookie. For real demo sessions, configure the repository-root `.env` with a seeded PostgreSQL `DATABASE_URL`, a private `SESSION_SECRET` and `DEMO_LOGIN_ENABLED=true`. Apply the numbered SQL migrations in `db/migrations/` in order, then `db/seed.sql`. For local HTTP use `COOKIE_SECURE=false`. Order management uses the existing `VITE_API_BASE_URL` and works independently of basemap availability.

1. Click **Đăng nhập** in the header to sign in with Google or choose a demo account (`minh.nguyen@vinergy.vn` / `linh.tran@vinergy.vn`), then open **Đơn của tôi**. You can also choose **Xem đơn của tôi** after confirming a reservation.
2. Select an order to load its details. The status filters apply to the current user's history. Dates are displayed in UTC. The selected order has its own URL, so reloading the page fetches the session, history and order again.
3. For an **Đang giữ pin** order, choose **Hủy đơn này**. Review the station, family and order ID. **Giữ lại đơn** or Escape dismisses the dialog. **Xác nhận hủy đơn** sends a single cancellation request with the session cookie and CSRF token.
4. The history retains **Đã hủy** and **Hết hạn** orders. Both are read-only. **Làm mới** retrieves history and the selected detail. Reaching a hold deadline also triggers a read. The backend decides the status. If the cancellation response is lost, the UI reads the server state before reporting the outcome. If that read fails, use **Làm mới chi tiết** once connectivity returns.

### Backend integration

| Endpoint under `/api/v1` | Availability on the base revision |
| --- | --- |
| `GET/POST /demo-session`, `POST /reservation-drafts`, `GET /reservation-drafts/{id}`, `POST /reservations` | Implemented. Sessions and reservation writes require PostgreSQL. |
| `GET /reservations`, `GET /reservations/{id}`, `POST /reservations/{id}/cancel` | Implemented in the reservation router. These endpoints require PostgreSQL and a valid Google OAuth or demo session. |

Order Management reads the selected order again on navigation to `/#orders/{reservation_id}`. Its Playwright tests use HTTP fixtures for ownership, cancellation and expiry.

## Use the station and reservation assistant (WBS 3.1.5)

1. Configure the seeded PostgreSQL database, session secret, demo login and cookie settings described above. From `backend/`, activate its virtual environment, install `requirements.txt` and run `python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-proxy-headers --no-access-log`. From `frontend/`, run `npm ci` and `npm run dev -- --host 127.0.0.1`. Open `http://127.0.0.1:5173`. The default API base is `http://127.0.0.1:8000/api/v1`. For a different deployment set `VITE_API_BASE_URL` and the backend's `CORS_ORIGINS` for the frontend origin.
2. Click **Đăng nhập** to create a session. Open the floating **Trợ lý chat** button at the bottom-right corner. Expand **Vị trí và loại pin** to edit the current form coordinates and battery family (`LFP 48V` / `LFP 72V`), use browser location, or select LOC-01. Clearing a coordinate or the family sends the corresponding context as `null`. Enter sends a message, Shift+Enter adds a line, **Dừng chờ** aborts a pending reply, and Escape closes the panel. Closing cancels a pending chat read. A confirmation already sent can still finish.
3. The client posts the trimmed message and only `context.location` and `context.family_code` to `POST /api/v1/chat`. The existing cookie and CSRF header identify and protect the session. Search and detail cards show the station service's stock, port counts, straight-line distances and eligibility. **Xem chi tiết** requests a new detail turn. When context is missing, supply it and press **Tiếp tục yêu cầu** to resend the original request, including its radius.
4. For a battery request, review the server-issued draft ID, station, family, one-battery quantity, hold duration and draft expiry. The draft holds no inventory. Press **Xác nhận đặt 1 pin** to submit the displayed contents to the existing Reservation API. A new turn or changed station/context retires the previous open approval. A matching reservation from a 201 or a 200 with `Idempotent-Replayed: true` displays the order ID, current status and hold expiry. **Xem đơn của tôi** opens the existing order detail.
5. For a timeout or incomplete confirmation, **Đối soát bằng khóa cũ** repeats the original four-field body and UUID idempotency key. **Kiểm tra Đơn của tôi** opens order history. The tab retains only the pending write and its key in session storage, scoped to the demo user, until resolution. Without browser storage, recovery is available while the page remains loaded. Switching accounts clears the conversation. For an unavailable assistant, **Chuyển sang biểu mẫu thủ công** opens the station form with the active location and family available for review.

### Backend and provider availability

The chat panel uses the authenticated `POST /api/v1/chat` route with the shared station and reservation adapters. A seeded PostgreSQL database and an active session from Google OAuth or demo sign-in are required. The deterministic mock provider is used by default for local verification. The Spike route retains its separate session.

Provider settings belong in the repository-root, untracked `.env`. For deterministic backend provider development use `LLM_PROVIDER=mock`. For Google, configure `LLM_PROVIDER=google`, a supported `LLM_MODEL`, private `LLM_API_KEY`, dedicated `SESSION_SECRET` and a positive `LLM_PROVIDER_CALLS_PER_MINUTE`. Restart FastAPI after changing them.

The UI consumes the documented `reply`, `tool_results` and `fallback` envelope. It derives questions and recovery actions from tool errors, reply cues and the pending request. Free-form prose cannot supply inventory, drafts or order success. The contract has no top-level `clarification`, client user ID, conversation history or server clock field. The UI uses the returned expiry timestamp and the browser clock for the local deadline. The server decides whether a submitted draft has expired.

### Verify the two conversations

Run `npm test -- chat.spec.js` from `frontend/` with the backend environment activated. The tests start FastAPI with the seeded SQLite station repository. The chat HTTP fixture passes through actual station search/detail data. Demo sessions, chat orchestration, draft issuance, reservation writes and order reads are fixtures. An ID received in this suite is a test ID.

- **Target A.** Clear the location and family in chat. Ask “Tìm trạm đổi pin gần tôi trong bán kính 2 km.” Supply LOC-01 and FAM_A when prompted, resume, and inspect ST-05. At the original seed it supports FAM_A with zero batteries. A valid empty search and a service error have different presentations.
- **Target B / CONV-01.** Set coordinates to `20.9958, 105.8675` and choose FAM_A. Ask “Tìm giúp tôi trạm sạc gần tôi nhất.” Then ask “Đặt giúp tôi 1 pin ở trạm gần nhất.” At the original seed, ST-02 is the closest charging station and ST-03 is the nearest eligible swapping station. Confirm the actual draft and follow the returned order link. Later inventory can change the eligible station.

Run `npm run test:fullstack` with a disposable `TEST_DATABASE_URL` to exercise the chat route and reservation confirmation against FastAPI and PostgreSQL.

## Automated checks

From `frontend/`, with the backend virtual environment activated so `python` can import Uvicorn, run the following.

```sh
npm run build
npx playwright install chromium
npm test
```

Playwright starts FastAPI on port 8013 and Vite on 5183 using an isolated seeded SQLite repository. Tests use real HTTP search and detail responses, control failures and response ordering, and serve a local test style to the real MapLibre renderer for deterministic marker checks. Set `PLAYWRIGHT_CHANNEL=chrome` to use installed Chrome. On PowerShell, use `$env:PLAYWRIGHT_CHANNEL = 'chrome'`.

Run `python -m pytest -q` from `backend/` for the service suite and `npm run check:oracle` from `prototypes/station-search/` for the prototype oracle. PostgreSQL tests require a separately provisioned, disposable `TEST_DATABASE_URL` as described in the backend test module.

Run `npm test -- orders.spec.js` in `frontend/` for the order screen and `npm test -- reservation.spec.js` for navigation after confirmation. The full `npm test` runs both together with station discovery checks.

### Google OAuth and demo sign-in

Local OAuth uses `http://127.0.0.1:5173` for the frontend and
`http://127.0.0.1:8000/api/v1/auth/google/callback` as the exact Google
redirect URI. Use the same hostname for the browser and API. Apply all
PostgreSQL migrations, including 003 (identities) and 004 (auth quotas),
before enabling auth. Set Google credentials in the server environment.

On an HTTPS preview, use its stable origin as `FRONTEND_ORIGIN`, register
the exact callback on that origin, set `VITE_API_BASE_URL=/api/v1` and
`COOKIE_SECURE=true`. Set `DEMO_LOGIN_ENABLED=false` to hide the sample
accounts and `PARTNER_LINK_DEMO_ENABLED=false` to disable simulated partner
linking. Enable `AUTH_TRUST_VERCEL_IP` only after verifying direct Vercel
ingress. Rate limits and their defaults are documented in `.env.example`.

The full-stack Playwright suite uses an isolated `*_test` database and
an injected Google provider. Confirm production configuration with a real
test Google account on an HTTPS preview.

Disable access logs that capture full request URLs on OAuth callbacks. The unified logout revokes the server session and leaves the shared cookie slot untouched so a late response cannot erase a newly issued session in another tab. A revoked cookie cannot authorize requests.
