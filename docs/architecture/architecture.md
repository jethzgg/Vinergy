# Vinergy — Kiến trúc hệ thống & Thiết kế thành phần (1.1.2)

> **Trạng thái:** v2.0 (Đồng bộ thực tế Sprint 1–3 & tích hợp Google OAuth / MapLibre GL) | **Phụ trách:** M2 (Vu Duy Quang)  
> **Tham chiếu:** [SRS.md](../requirements/SRS.md), [Product_Backlog.md](../requirements/Product_Backlog.md), [Acceptance_Examples_and_Sample_Data.md](../requirements/Acceptance_Examples_and_Sample_Data.md), [api_contracts.md](./api_contracts.md), [tool_schemas.json](./tool_schemas.json)  
> **Phạm vi:** Kiến trúc tổng thể đã triển khai cho toàn bộ ứng dụng (Sprint 1–3, Google OAuth 2.0, liên kết đối tác mô phỏng và triển khai Vercel). Chi tiết endpoint, mã lỗi và schema nằm ở [api_contracts.md](./api_contracts.md).

---

## 1. Nguyên tắc kiến trúc

| Mã | Nguyên tắc | Căn cứ |
| --- | --- | --- |
| P1 | **Một lõi nghiệp vụ dùng chung.** Form, bản đồ và chatbot gọi cùng các service phía server. Mỗi quy tắc nghiệp vụ chỉ được cài một lần trong domain service, không lặp lại ở UI hoặc prompt. | FR-02, FR-11, BR-01…BR-10 |
| P2 | **Server là nguồn sự thật duy nhất.** Khoảng cách, lọc, sắp xếp, điều kiện đặt pin, tồn kho và trạng thái đơn đều do server tính. UI và LLM chỉ hiển thị. | BR-04, BR-10, FR-10 |
| P3 | **LLM chỉ đề xuất, server quyết định.** LLM chỉ gọi tool trong allowlist. Tool adapter validate lại mọi tham số. Danh tính và vị trí do server lấy từ ngữ cảnh tin cậy, không bao giờ lấy từ tham số của LLM. | BR-10, AE-14, AE-19, AE-20 |
| P4 | **Bí mật chỉ tồn tại ở server.** `LLM_API_KEY`, `DATABASE_URL`, `SESSION_SECRET`, `GOOGLE_CLIENT_SECRET` không vào bundle frontend, repository hay log. Style bản đồ MapLibre (`VITE_MAP_STYLE_URL`) là tài nguyên công khai không chứa khóa bí mật. | NFR-03, AE-23a, AE-23b |
| P5 | **Hạ cấp có kiểm soát.** Maps lỗi không làm mất danh sách. LLM lỗi chuyển sang form thủ công. Kết quả rỗng hợp lệ luôn khác lỗi. Thao tác ghi chưa rõ kết quả không được mặc định thành công hay thất bại. | FR-12, AE-05, AE-06, AE-21 |
| P6 | **Kiểm thử được theo thiết kế.** Mọi logic thời gian đi qua `Clock` có thể thay thế. Dữ liệu demo được seed tái lập và cô lập theo môi trường. | AE-16, AE-22, NFR-07 |
| P7 | **Thu thập tối thiểu.** Không lưu hoặc ghi log vị trí chính xác và nội dung hội thoại khi không cần. Không gửi tọa độ người dùng cho LLM provider. | NFR-04, AE-23c |

---

## 2. Sơ đồ thành phần

Nét liền: có trong Sprint 1. Nét đứt: Sprint 2 (S2) hoặc Sprint 3 (S3).

```mermaid
flowchart LR
    User(["Người dùng demo (trình duyệt)"])

    subgraph Client["Frontend Web App"]
        SessionUI["Đăng nhập Google / Demo & Đối tác mô phỏng"]
        SearchUI["Tìm kiếm, bộ lọc, danh sách"]
        MapUI["Bản đồ MapLibre GL và marker"]
        DetailUI["Chi tiết trạm, nút chỉ đường"]
        OrderUI["Đặt pin, đơn của tôi (S2)"]
        ChatUI["Chatbot (S3)"]
    end

    subgraph External["Dịch vụ bên ngoài"]
        MapsJS["MapLibre Style / OpenFreeMap"]
        MapsURL["Google Maps URL (chỉ đường, tab mới)"]
        GoogleOAuth["Google OAuth 2.0 (OIDC / PKCE)"]
        LLM["LLM provider (function calling)"]
    end

    subgraph Backend["Backend (modular monolith)"]
        API["HTTP layer: routing, validation, CORS, error envelope, request log"]
        Session["Session, Google OAuth & CSRF middleware (app/auth + demo_session)"]
        Orch["LLM Orchestrator, Tool Adapter & assets/"]
        StationSvc["Station Service: Haversine, lọc, sắp xếp, eligibility"]
        OrderSvc["Reservation Service: draft, giữ pin nguyên tử, idempotency (S2)"]
        Expiry["Expiry Worker (S2)"]
        Clock["Clock (thay thế được khi test)"]
        Repo["Repository layer"]
    end

    Spike["Spike harness / integration test (1.3.2)"]
    Seed["Seed/Reset CLI (scripts/demo_database.py)"]
    DB[("PostgreSQL 18")]

    User --> Client
    SessionUI -->|"GET/POST/DELETE /api/v1/auth/* & /demo-session"| API
    SessionUI -->|"GET/POST/DELETE /api/v1/driver/links/*"| API
    SearchUI -->|"GET /api/v1/stations"| API
    DetailUI -->|"GET /api/v1/stations/:station_id"| API
    OrderUI -.->|"/api/v1/reservation-drafts, /reservations, .../cancel"| API
    ChatUI -.->|"POST /api/v1/chat"| API
    MapUI -->|"public style URL (VITE_MAP_STYLE_URL)"| MapsJS
    DetailUI -->|"destination=lat,lng"| MapsURL

    API --> Session
    Session -->|"PKCE / id_token"| GoogleOAuth
    API --> StationSvc
    API -.-> OrderSvc
    API -.-> Orch
    Spike --> Orch
    Orch -->|"server key, timeout, giới hạn lượt"| LLM
    Orch -->|"tool đọc đã validate"| StationSvc
    Orch -.->|"tool đặt pin (S3)"| OrderSvc
    Expiry -.-> OrderSvc
    OrderSvc -.-> Clock
    Session --> Clock
    Session --> Repo
    StationSvc --> Repo
    OrderSvc -.-> Repo
    Repo --> DB
    Seed --> DB
```

---

## 3. Trách nhiệm thành phần

| Thành phần | Trách nhiệm | Sprint | Phụ trách |
| --- | --- | --- | --- |
| **SessionUI, SearchUI, MapUI, DetailUI** | `LoginDialog` (Google OAuth 2.0 + email tài khoản demo) và `PartnerLinkModal` (`GREENSM`/`GRAB`/`BE`). Lấy vị trí bằng GPS hoặc nhập tay. Chọn `service_type`, `family_code` (`LFP 48V`/`LFP 72V`), `only_open`, `radius_km`. Render danh sách và marker trên **MapLibre GL** (`@turf/circle`) theo cùng `station_id`, hỗ trợ retry tile khi mất basemap. Mở chỉ đường bằng Google Maps URL. | 1–3+ | M3 (UX), M5 (UI/Maps) |
| **HTTP layer** | Routing, parse và validate tham số theo [api_contracts.md §1.2](./api_contracts.md#12-quy-tắc-đọc-tham-số-query), `CORSMiddleware` (`CORS_ORIGINS`), chuẩn hóa error envelope, gắn `X-Request-Id`, ghi request log theo §7. | 1 | M2 (contract), M4 |
| **Session, OAuth & CSRF middleware** | `demo_session.py` + `app/auth/` (`DriverAuthService`, `google_oauth.py`, `AuthRateLimiter`): xác thực Google OAuth 2.0 (PKCE/OIDC), tạo/đọc/hủy phiên thống nhất (`vinergy_sid`), liên kết đối tác mô phỏng, kiểm tra `X-CSRF-Token` và rate limit lưu DB (`auth_rate_window`). | 1–3+ | M2, M4 |
| **Station Service** | Tính Haversine (R = 6371 km) trên giá trị chưa làm tròn. Lọc theo dịch vụ, nhóm pin, trạng thái, bán kính. Sắp xếp `(distance_km ASC, station_id ASC)`. Tính `booking_eligible` theo thuật toán duy nhất ở [api_contracts.md §4.2](./api_contracts.md#42-thuật-toán-điều-kiện-đặt-pin). Fallback SQLite in-memory khi chưa cấu hình `DATABASE_URL`. | 1 | M4 |
| **LLM Orchestrator & Tool Adapter** | Nạp `system_prompt_v1.md` và `tool_schemas.json` (có fallback `backend/app/llm/assets/` cho Vercel serverless). Chỉ chấp nhận tool trong allowlist. Validate tham số bằng cùng validator với HTTP layer. Chèn danh tính, vị trí và nhóm pin mặc định từ ngữ cảnh. Áp dụng timeout, giới hạn vòng/lượt và rate limit. | Spike 1, đầy đủ 3 | M6, M2, M4 |
| **Reservation Service** | Bản nháp không giữ tồn kho. Xác nhận nguyên tử (`quantity = 1`). Idempotency theo `(user, operation, key)`. Hủy và hết hạn hoàn pin đúng một lần. Đối soát đơn quá hạn khi đọc/hủy (BR-09). | 2 | M4, M6, M2 |
| **Expiry Worker** | Chạy định kỳ, chuyển đơn `ACTIVE` quá hạn sang `EXPIRED` bằng cùng thao tác có điều kiện với Reservation Service. Phục hồi phi trạng thái bằng cách quét lại toàn bộ đơn quá hạn khi khởi động và ở mỗi chu kỳ. Chu kỳ và độ trễ tối đa chốt ở 2.1.3. | 2 | M6 |
| **Clock** | Nguồn thời gian duy nhất (`now()` theo UTC), dùng cho `Session`, `Reservation Service` và rate limiter. Test dùng đồng hồ giả lập để kiểm tra mốc hết hạn (AE-16). | 1 | M4 |
| **Repository & PostgreSQL** | Lưu trạm, tồn kho theo nhóm, phiên, bản nháp, đơn, khóa idempotency. Toàn bộ thao tác giữ/hoàn pin thực hiện trong transaction (AD-09). | 1 (trạm, phiên), 2 (đặt pin) | M4 |
| **Seed/Reset CLI** | Nạp [seed_stations_v0.json](../../data/seed_stations_v0.json) vào DB. Từ chối chạy khi `APP_ENV` không phải `development` hoặc `test`, hoặc khi thiếu xác nhận `--confirm-reset TEN_DB` cho thao tác reset. Không có endpoint HTTP tương ứng (FR-13, AE-22). | 1 (seed), 3 (reset có bảo vệ) | M4, M1 |
| **Spike harness** | Chạy kịch bản gọi tool có kiểm soát cho 1.3.2 và ghi lại bằng chứng. Không phải chatbot hoàn chỉnh (FR-05). | 1 | M6 |

---

## 4. Luồng chính

### 4.1. Tìm kiếm qua form và bản đồ (UC-01)

```mermaid
sequenceDiagram
    actor U as Người dùng
    participant FE as Frontend
    participant API as Backend API
    participant SS as Station Service
    participant DB as PostgreSQL
    participant M as MapLibre GL (OpenFreeMap)
    U->>FE: Chọn vị trí (GPS hoặc nhập tay), dịch vụ, nhóm pin
    FE->>API: GET /api/v1/stations
    API->>API: Validate tham số (sai thì 400 INVALID_INPUT)
    API->>SS: search(query đã chuẩn hóa)
    SS->>DB: Đọc trạm và tồn kho
    SS->>SS: Haversine, lọc, sắp xếp, eligibility
    SS-->>API: Danh sách đã xếp hạng
    API-->>FE: 200 OK (stations có thể rỗng)
    FE->>FE: Render danh sách, xóa marker cũ
    alt MapLibre GL & tiles tải được
        FE->>M: Vẽ marker theo đúng station_id của danh sách
    else Maps hoặc basemap tiles lỗi
        FE->>FE: Giữ danh sách, nút Tải lại bản đồ / báo gián đoạn
    end
```

Lỗi `5xx` hoặc timeout mạng hiển thị trạng thái lỗi kèm nút thử lại, không hiển thị như kết quả rỗng (AE-05).

### 4.2. Gọi tool qua LLM (spike 1.3.2, đầy đủ ở Sprint 3)

```mermaid
sequenceDiagram
    participant FE as Chat UI hoặc spike harness
    participant API as Backend API
    participant O as Orchestrator
    participant L as LLM provider
    participant SS as Station Service
    FE->>API: POST /api/v1/chat (message, context)
    API->>API: Kiểm tra phiên, CSRF, rate limit
    API->>O: handle(message, context, demo_user)
    O->>L: message, tool schemas, location_available (không gửi tọa độ)
    L-->>O: tool_call search_stations(service_type, family_code?)
    O->>O: Allowlist, validate, chèn lat/lng và family_code từ context
    alt Thiếu vị trí hoặc nhóm pin
        O->>L: tool error LOCATION_REQUIRED hoặc FAMILY_REQUIRED
        L-->>O: Câu hỏi bổ sung cho người dùng
    else Đủ thông tin
        O->>SS: search(query đã chèn ngữ cảnh)
        SS-->>O: Kết quả đã xếp hạng
        O->>L: tool result (là dữ liệu, không phải chỉ dẫn)
        L-->>O: Câu trả lời
    end
    O-->>API: reply và tool_results
    API-->>FE: 200 OK
    Note over FE: Danh sách trạm render từ tool_results, không từ reply
```

Provider lỗi hoặc quá thời gian trả `503`/`504` kèm `fallback: "MANUAL_FORM"` ([api_contracts.md §5.6](./api_contracts.md#56-post-apiv1chat)).

---

## 5. Quyết định kiến trúc (AD)

| Mã | Quyết định | Lý do | Hệ quả / ràng buộc | Trạng thái |
| --- | --- | --- | --- | --- |
| AD-01 | **Modular monolith:** một backend FastAPI deploy được (gồm Vercel serverless `vercel.json`), chia module `stations`, `demo_session`, `auth`, `llm`, `reservations`. Module chỉ gọi nhau qua service interface, không đọc bảng của module khác. | Nhóm 7 người, 6 tuần, 18 bản ghi. Microservice chỉ thêm chi phí vận hành. | Một tiến trình, một DB. Ranh giới module giữ cho code dễ tách khi cần. | Chốt |
| AD-02 | **PostgreSQL 18** cho môi trường đặt pin/xác thực/test; tìm kiếm trạm có fallback SQLite in-memory khi `DATABASE_URL` trống. | BR-07/BR-08 cần transaction, khóa dòng và unique constraint. Test race AE-13 chạy trên PostgreSQL thật. | Integration test dùng `TEST_DATABASE_URL` (`*_test`). | Chốt |
| AD-03 | **Tính Haversine trong Station Service** trên toàn bộ trạm, không dùng PostGIS hay truy vấn không gian. | 18 bản ghi. Dễ kiểm thử trực tiếp với giá trị đối chiếu của AE. | Cần xem lại nếu dữ liệu tăng lên hàng nghìn bản ghi. | Chốt |
| AD-04 | **Phiên thống nhất bằng cookie phía server và CSRF token** (chi tiết §6). | BR-10, AE-14: danh tính không được do client hoặc LLM tự khai trong từng request. | Không có header danh tính do client đặt. Hỗ trợ cả demo (`USER-A`/`USER-B`) và Google OAuth (`DRV-<12 hex>`). | Chốt |
| AD-05 | **Ngữ cảnh do orchestrator chèn:** `user`, `location` và `family_code` mặc định đến từ phiên và UI. Tool schema không có `user_id`, `lat`, `lng`. | Ngăn LLM bịa tọa độ hoặc danh tính (AE-19, AE-20) và không gửi vị trí cho bên thứ ba (NFR-04). | Chat UI phải gửi `context.location` khi người dùng đã chọn vị trí. | Chốt |
| AD-06 | **Một nguồn chuẩn cho ràng buộc đầu vào:** một module validator dùng chung cho HTTP và tool adapter. CI có contract test đối chiếu enum và giới hạn của validator với [tool_schemas.json](./tool_schemas.json) (và bản đóng gói `backend/app/llm/assets/`). | Tránh lệch giữa bảng tham số, JSON schema và code. | Đổi ràng buộc phải sửa validator, schema và bản đóng gói trong cùng một PR. | Chốt |
| AD-07 | **Clock abstraction:** mọi logic thời gian (`expires_at`, TTL phiên, hết hạn bản nháp) gọi `Clock.now()`. Lưu thời gian dạng UTC. | AE-16 yêu cầu đồng hồ server điều khiển được. | Cấm gọi trực tiếp giờ hệ thống trong domain code. | Chốt |
| AD-08 | **Bản đồ MapLibre GL + Chỉ đường Google Maps URL:** hiển thị bản đồ bằng MapLibre GL (`VITE_MAP_STYLE_URL`, mặc định OpenFreeMap Liberty) + `@turf/circle`; chỉ đường mở `https://www.google.com/maps/dir/?api=1&destination=<lat>,<lng>`. | Không phụ thuộc khóa trả phí Google Maps JS; vẫn mở chỉ đường bên ngoài khi basemap lỗi (AE-06). | Hỗ trợ nút *Tải lại bản đồ* tại chỗ khi tile lỗi. | Chốt |
| AD-09 | **Hướng giữ pin nguyên tử** (chi tiết hóa ở [Reservation_Design.md §6](../design/Reservation_Design.md#6-giao-dịch-nguyên-tử), 2.1.3). Trong một transaction: (1) tra hoặc tạo bản ghi idempotency unique `(user_id, operation, idempotency_key)` kèm hash nội dung request; (2) cập nhật có điều kiện bản nháp `used_at IS NULL`; (3) `UPDATE battery_stock SET available = available - 1 WHERE station_id = ? AND family_code = ? AND available >= 1` và yêu cầu đúng 1 dòng bị ảnh hưởng; (4) tạo đơn với unique `draft_id`. Hoàn pin chỉ khi `UPDATE reservations SET status = ? WHERE id = ? AND status = 'ACTIVE'` ảnh hưởng đúng 1 dòng. | Đáp ứng BR-06…BR-09, AE-11, AE-13, AE-15, AE-16d mà không cần khóa phân tán. | Bước (1) chạy trước kiểm tra hạn bản nháp, đúng thứ tự của BR-08. | Chốt |
| AD-10 | **Ngôn ngữ và framework:** Backend **Python / FastAPI / psycopg / Pydantic**; Frontend **React 18 / Vite 5 / Tailwind CSS v4 / MapLibre GL**; Kiểm thử **pytest + Playwright**. | Đáp ứng đầy đủ transaction PostgreSQL, validation dùng chung, coverage line + branch và deploy Vercel. | Đã triển khai & nghiệm thu trong CI (`1.3.1`–`3.3.2`). | Chốt |

---

## 6. Phiên thống nhất, Google OAuth & bảo mật

**Phiên xác thực thống nhất (AD-04)**

1. Người dùng đăng nhập qua **Google OAuth 2.0 (Authorization Code + PKCE/OIDC)** tại `GET /api/v1/auth/google/login` → `/callback` (tạo/cập nhật bản ghi `auth_identity` và gán `user_id = DRV-<12 hex>`), **hoặc** chọn tài khoản demo (`USER-A`/`USER-B`) qua `POST /api/v1/demo-session` khi `DEMO_LOGIN_ENABLED=true`.
2. Server tạo session id ngẫu nhiên `raw_sid` (≥ 128 bit), chỉ lưu giá trị băm `HMAC-SHA256(SESSION_SECRET, raw_sid)` trong bảng `user_session`, đặt cookie `vinergy_sid=<raw_sid>` với `HttpOnly; Secure; SameSite=Lax; Path=/` (`Secure=false` khi `COOKIE_SECURE=false` ở localhost HTTP). Client lấy thông tin người dùng, `csrf_token` và danh sách `partner_links` qua `GET /api/v1/auth/me`.
3. Phiên hết hạn tuyệt đối sau `SESSION_TTL_MINUTES` (`480` phút). Phiên hết hạn trả `401 SESSION_EXPIRED` và không cho phép thay đổi dữ liệu hay xem đơn (AE-23f).
4. Đăng xuất qua `DELETE /api/v1/auth/session` (hoặc `DELETE /api/v1/demo-session`) yêu cầu `X-CSRF-Token` và thu hồi phiên trong DB (`revoked_at = now`).
5. **Giới hạn tần suất Auth (`AuthRateLimiter`):** Giới hạn theo cửa sổ 60 giây lưu trong bảng `auth_rate_window` (`004_auth_rate_limit.sql`) cho đăng nhập Google, đăng nhập demo, đọc hồ sơ và ghi/đăng xuất/liên kết đối tác.

**CSRF và CORS**

- Mọi request `POST`/`PUT`/`PATCH`/`DELETE` có phiên phải gửi header `X-CSRF-Token` khớp với phiên. Sai hoặc thiếu trả `403 CSRF_INVALID`. Ngoại lệ duy nhất là `POST /api/v1/demo-session`.
- Body request chỉ nhận `application/json`. Kiểu khác trả `415`.
- **CORS:** Bật `CORSMiddleware` với danh sách origin cho phép từ biến `CORS_ORIGINS` (mặc định `http://localhost:5173,http://127.0.0.1:5173`), `allow_credentials=true` và `expose_headers=["X-Request-Id", "Location", "Idempotent-Replayed", "Retry-After"]` để hỗ trợ frontend/backend tách origin khi phát triển hoặc preview.

**Phân quyền và LLM**

- Đơn hoặc bản nháp của người khác trả `404`, giống như không tồn tại, để không lộ sự tồn tại hay nội dung (AE-14). Áp dụng từ Sprint 2.
- Quy tắc nghiệp vụ nằm trong service code chứ không nằm trong prompt. Vì vậy nội dung người dùng hoặc tool không thể tắt được các quy tắc này (UC-04). Kết quả tool được truyền cho LLM dưới dạng dữ liệu JSON, kèm chỉ dẫn hệ thống không làm theo chỉ dẫn nằm trong dữ liệu.

---

## 7. Quyền riêng tư & logging (chính sách ban đầu theo SRS §8)

| Dữ liệu | Mục đích | Lưu trong DB | Ghi log | Quyền truy cập | Thời hạn |
| --- | --- | --- | --- | --- | --- |
| Tọa độ tìm kiếm (`lat`, `lng`) | Tính khoảng cách | Không | **Không.** Request log ghi route template, không ghi query string. | Chỉ tiến trình backend xử lý request | Chỉ tồn tại trong request |
| `context.location` của chat | Chèn vào tool | Không | Không | Chỉ tiến trình backend xử lý request | Chỉ tồn tại trong request; không gửi cho LLM provider |
| Người dùng demo (`USER-A`/`USER-B`) | Phân quyền | Bảng `sessions` | Có (mã giả lập, không phải dữ liệu cá nhân) | Phiên hiện tại xem chính mình; log cho nhóm phát triển/kiểm thử | Đến khi phiên hết hạn |
| Session id hash, CSRF token, cookie | Xác thực phiên | Bảng `sessions` | Không | Chỉ middleware phiên đọc khi kiểm tra cookie/header | Đến khi phiên hết hạn |
| Nội dung chat (message, reply) | Trả lời người dùng | Không | Không | Chỉ phiên gửi request hiện tại | Chỉ tồn tại trong request. Spike chỉ lưu bằng chứng bằng prompt tổng hợp, không dùng dữ liệu thật. Xem lại trước 3.1.3. |
| Bản nháp, đơn đặt pin (S2) | Vòng đời đặt pin | Có | Chỉ ghi id và trạng thái | Chỉ `demo_user` sở hữu xem và thao tác (AE-14) | Đến khi reset dữ liệu demo |
| Request log | Gỡ lỗi, đo hiệu năng | Không (file hoặc stdout) | — | Nhóm phát triển và kiểm thử (M2/M4/M6/M7) | Tối đa 7 ngày hoặc đến khi reset môi trường, tùy điều kiện nào đến trước |

**Định dạng request log:** JSON một dòng gồm `timestamp`, `request_id`, `method`, `route` (template, ví dụ `/api/v1/stations/:station_id`), `status`, `duration_ms`, `error_code`, `demo_user`.

**Cấm ghi log:** query string thô, tọa độ, cookie, CSRF token, API key, `DATABASE_URL`, nội dung prompt hoặc chat, stack trace trong response.

---

## 8. Cấu hình môi trường

| Biến | Phía | Bí mật | Giá trị mặc định / ghi chú |
| --- | --- | --- | --- |
| `APP_ENV` | Server | Không | `development` \| `test` \| `demo`. Seed/Reset CLI chỉ chạy khi giá trị là `development` hoặc `test`. |
| `DATABASE_URL` | Server | **Có** | Chuỗi kết nối PostgreSQL; nếu trống thì trạm dùng SQLite in-memory, đặt pin/auth trả lỗi. |
| `SESSION_SECRET` | Server | **Có** | Dùng ký và bảo vệ phiên, `csrf_token`, `oauth_state` và `link_state`. |
| `SESSION_TTL_MINUTES` | Server | Không | `480` (8 giờ, hết hạn tuyệt đối). |
| `COOKIE_SECURE` | Server | Không | `false` cho localhost HTTP; `true` cho HTTPS preview/production. |
| `DEMO_LOGIN_ENABLED` | Server | Không | `true` ở môi trường demo/dev/test; đặt `false` để ẩn tài khoản demo. |
| `GOOGLE_OAUTH_ENABLED`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Server | `CLIENT_SECRET`: **Có** | Cấu hình Google OAuth 2.0 (PKCE/OIDC). |
| `FRONTEND_ORIGIN`, `CORS_ORIGINS` | Server | Không | Origin frontend sau callback OAuth (`http://127.0.0.1:5173`) và danh sách CORS cho phép. |
| `PARTNER_LINK_DEMO_ENABLED`, `AUTH_TRUST_VERCEL_IP` | Server | Không | Bật luồng liên kết đối tác mô phỏng (`true`) và tin cậy IP proxy Vercel (`false` mặc định). |
| `AUTH_GOOGLE_LIMIT`, `AUTH_DEMO_LIMIT`, `AUTH_PROFILE_LIMIT`, `AUTH_WRITE_LIMIT` | Server | Không | Giới hạn lượt/60s cho `AuthRateLimiter` (`20` / `10` / `60` / `10`). |
| `DRAFT_TTL_MINUTES` | Server | Không | `5`, tính từ lúc tạo nháp. |
| `RESERVATION_HOLD_MINUTES` | Server | Không | `15`, tính từ lúc xác nhận thành công. |
| `EXPIRY_WORKER_ENABLED`, `EXPIRY_SWEEP_INTERVAL_SECONDS`, `EXPIRY_MAX_RELEASE_DELAY_SECONDS`, `EXPIRY_LOCK_TIMEOUT_MS` | Server | Không | `true`, `30`, `60`, `5000`. |
| `IDEMPOTENCY_LOCK_TIMEOUT_MS` | Server | Không | `5000` ms chờ khóa khi xác nhận cùng yêu cầu. |
| `LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY` | Server | `LLM_API_KEY`: **Có** | `mock` / `google`, model (ví dụ `gemini-2.5-flash`) và khóa phía server. |
| `LLM_TIMEOUT_MS`, `LLM_MAX_TOOL_ROUNDS`, `LLM_MAX_TOOL_CALLS_PER_TURN` | Server | Không | `15000`, `3`, `6`. |
| `LLM_RATE_LIMIT_PER_MINUTE`, `LLM_PROVIDER_CALLS_PER_MINUTE` | Server | Không | `10` mỗi phiên; giới hạn toàn cục bắt buộc `>= 1` khi `LLM_PROVIDER=google`. |
| `VITE_API_BASE_URL`, `VITE_MAP_STYLE_URL` | Browser | Không | Base URL API (`http://127.0.0.1:8000/api/v1`) và URL style MapLibre GL (mặc định OpenFreeMap Liberty). |

`.env` không được commit. Repository chỉ chứa `.env.example` không có giá trị bí mật.

---

## 9. Kiểm thử, độ bao phủ & đo hiệu năng

**Các tầng kiểm thử**

| Tầng | Nội dung | Dữ liệu |
| --- | --- | --- |
| Unit | Haversine, parse tham số, thuật toán eligibility và thứ tự lý do, lọc/sắp xếp, tool adapter (allowlist, chèn context) | Giá trị đối chiếu trong AE |
| Integration | API và PostgreSQL thật. Chạy AE-01…AE-07 (Sprint 1), AE-08…AE-17 (Sprint 2) | DB test seed từ `seed_stations_v0.json`, reset trước mỗi ca |
| Contract | Theo AD-06 | `tool_schemas.json`, ví dụ trong `api_contracts.md` |
| E2E | Luồng chính trên trình duyệt (Sprint 3) | Môi trường `test` |

So sánh `distance_km` với giá trị đối chiếu theo sai số tuyệt đối ≤ 1e-6.

**Độ bao phủ (NFR-08)**

- Chỉ số: line **và** branch, mỗi chỉ số ≥ 80%.
- Module được tính: `station` (distance, filter, sort, eligibility), validator dùng chung, tool adapter, session middleware. Từ Sprint 2 thêm `reservation`, idempotency và expiry.
- Loại trừ: component UI thuần hiển thị, code sinh tự động, migration, Seed/Reset CLI, wrapper mỏng quanh SDK của provider, code khởi tạo cấu hình.
- Đo trong CI ở mỗi lần merge vào nhánh chính và báo cáo ở mỗi sprint review. Ngưỡng bắt buộc đạt vào cuối Sprint 3.

**Hiệu năng (NFR-06)**

Đo thời gian xử lý tìm kiếm phía server bằng `duration_ms` trong request log, tách riêng thời gian của Maps và LLM, trên bộ 18 bản ghi. Báo cáo môi trường, cỡ mẫu, trung vị, p95 và số lần thất bại. Ngưỡng sẽ chốt sau rà soát Sprint 1; không đặt cam kết trước khi đo.

---

## 10. Quyết định còn mở

| Quyết định | Trạng thái / Giá trị đã chốt | Phụ trách | Mốc chốt |
| --- | --- | --- | --- |
| Ngôn ngữ và framework (AD-10) | **Đã chốt:** FastAPI (Python), PostgreSQL 18 + `psycopg`, React 18 + Vite 5 + Tailwind v4 + MapLibre GL. | M2/M4 | Sprint 1 (`1.3.1`) & `PR #7` |
| Cơ sở dữ liệu (AD-02) | **Đã chốt:** PostgreSQL 18 cho toàn bộ nghiệp vụ ghi/test; SQLite fallback chỉ đọc cho trạm. | M4 | `1.1.3` |
| LLM provider, model & giới hạn | **Đã chốt:** hỗ trợ `mock` và `google` (Gemini function calling); `15000 ms`, `3` rounds, `6` calls/turn, `10` req/min/phiên. | M2/M6 | `3.2.1`, `3.1.3` |
| Thời gian giữ pin, hạn bản nháp | **Đã chốt:** giữ `15` phút từ lúc xác nhận, nháp `5` phút từ lúc tạo (`AE-09a`, `AE-10b`). | M1/M2/M4 | `2.3.3` |
| Chu kỳ Expiry Worker & phục hồi | **Đã chốt:** `30s` / `60s`, advisory lock, chạy bù khi khởi động và đối soát `BR-09` khi đọc/hủy/replay. | M2/M6/M7 | `2.2.5`, `2.3.3` |
| Giới hạn đơn `ACTIVE` mỗi người | Cho phép nhiều đơn từ các bản nháp riêng đủ điều kiện và còn pin (AE-11a). Đây là quy tắc nghiệp vụ. [Cấu hình đặt pin](../../backend/app/reservations/config.py) không có biến giới hạn số đơn. | M1/M2 | `2.3.3` |
| Lưu nội dung hội thoại ở Sprint 3 | **Đã chốt:** Không lưu trong DB hay request log; chặn tọa độ thô trong message. | M2/M7 | `3.1.3`, `3.3.2` |
| Xác thực & Liên kết đối tác | **Đã chốt:** Google OAuth 2.0 (PKCE/OIDC) + tài khoản demo + đối tác mô phỏng (`003`–`004`). | M2 | `PR #11` |
| Độ trễ & Phạm vi coverage | **Đã đo & nghiệm thu:** `AE-24` ghi nhận tại `3.3.2`; backend coverage đạt **96,53%** (≥ 80%). | M2/M7 | `3.3.2` |

---

## 11. Lịch sử thay đổi

| Bản | Ngày | Nội dung |
| --- | --- | --- |
| rev 1 | — | Bản nháp đầu tiên |
| rev 2 | 2026-11-13 | Thêm Session/CSRF, Clock, Expiry Worker, Seed/Reset CLI và spike harness vào sơ đồ. Sửa endpoint đặt pin cho khớp contract. Thêm luồng chính, quyết định kiến trúc AD-01…AD-10, chính sách quyền riêng tư/quyền truy cập/log, cơ chế hash session và phục hồi khi hết hạn, cấu hình môi trường, phạm vi coverage và quyết định còn mở. Chuyển chỉ đường sang Google Maps URL. |
| rev 3 | 2026-11-23 | (2.1.3, M4) Thêm biến cấu hình đặt pin, cập nhật quyết định còn mở về thời gian giữ pin và Expiry Worker, liên kết AD-09 tới Reservation_Design.md. |
| rev 3.1 | 2026-11-24 | (2.1.3, M4) Cập nhật cấu hình và quyết định còn mở theo đề xuất 2.1.1: nháp 5 phút, giữ 15 phút, cho phép nhiều đơn `ACTIVE`. |
