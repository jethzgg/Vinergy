# Vinergy Diagram

## 1. Use Case Diagram

[`diagrams/use_case.drawio`](./diagrams/use_case.drawio)

### 1.1. Tác nhân và quan hệ giữa các ca sử dụng

| Tác nhân | Vai trò | Ca sử dụng tham gia |
| --- | --- | --- |
| **Người dùng / Tài xế** *(Primary)* | Tìm trạm sạc/đổi pin, đặt giữ 1 pin, xem/hủy đơn, dùng chatbot, đăng nhập và quản lý liên kết đối tác mô phỏng. | `UC-01`, `UC-02`, `UC-03`, `UC-04`, `UC-05` |
| **Browser Geolocation** *(Secondary)* | Cung cấp tọa độ GPS khi người dùng cấp quyền (luôn có phương án nhập tay thay thế). | `UC-01` (nhánh `<<extend>>` Định vị GPS) |
| **MapLibre GL / Google Maps URL** *(Secondary)* | Hiển thị bản đồ trạm (`MapLibre GL`) và mở chỉ đường ngoài tab mới (`Google Maps URL`). | `UC-01` (hiển thị bản đồ & `<<extend>>` Chỉ đường) |
| **Expiry Worker (Tác vụ nền)** *(Secondary / System)* | Quét định kỳ 30s các đơn `ACTIVE` quá hạn để chuyển `EXPIRED` và hoàn 1 pin vào tồn kho. | `UC-03` (Xử lý hết hạn tự động theo `BR-09`) |
| **LLM Provider** *(Secondary)* | Phân tích yêu cầu tiếng Việt và đề xuất gọi 3 công cụ trong allowlist (`search_stations`, `get_station_detail`, `prepare_reservation_draft`). | `UC-04` |
| **Google OAuth 2.0 (OIDC/PKCE)** *(Secondary)* | Xác thực danh tính Google và cấp `id_token` cho luồng đăng nhập thống nhất. | `UC-05` (Đăng nhập Google) |

**Các quan hệ `<<include>>` và `<<extend>>` trọng tâm:**
- `UC-01` (Tìm trạm phù hợp) **`<<include>>`** *Xem chi tiết trạm*; được **`<<extend>>`** bởi *Lấy vị trí GPS trình duyệt* và *Mở chỉ đường Google Maps*.
- `UC-02` (Đặt giữ 1 pin) **`<<include>>`** *Xác thực phiên & CSRF*, *Tạo bản nháp đặt pin (không giữ kho)*, và *Xác nhận đặt pin nguyên tử*; được **`<<extend>>`** bởi *Đối soát bằng `Idempotency-Key`* khi mất phản hồi mạng.
- `UC-03` (Xem / quản lý đơn của mình) **`<<include>>`** *Xác thực phiên & CSRF* và *Đối soát hết hạn theo giờ máy chủ (`BR-09`)*; được **`<<extend>>`** bởi *Hủy đơn `ACTIVE`*.
- `UC-04` (Hỗ trợ qua Chatbot) **`<<include>>`** *Xác thực phiên & CSRF* và tái sử dụng cùng dịch vụ tìm trạm (`UC-01`) / tạo bản nháp (`UC-02`); được **`<<extend>>`** bởi *Hỏi làm rõ ngữ cảnh thiếu* và *Chuyển sang biểu mẫu thủ công* khi LLM lỗi. Lưu ý: `UC-04` **không** bao gồm bước xác nhận đơn tự động — người dùng tự kích hoạt xác nhận ở `UC-02`.
- `UC-05` (Quản lý phiên & đối tác) gồm *Đăng nhập Google OAuth 2.0*, *Đăng nhập tài khoản demo*, *Đăng xuất* và nhánh **`<<extend>>`** *Liên kết / hủy liên kết đối tác mô phỏng (`GREENSM`/`GRAB`/`BE`)*.

### 1.2. Sơ đồ

```mermaid
flowchart LR
    Driver(["Tài xế / Người dùng"])

    subgraph Vinergy["Hệ thống Vinergy"]
        UC01(["UC-01: Tìm trạm sạc / đổi pin"])
        UC01_Detail(["Xem chi tiết trạm"])
        UC01_GPS(["Lấy vị trí GPS trình duyệt"])
        UC01_Dir(["Mở chỉ đường Google Maps"])

        UC02(["UC-02: Đặt giữ 1 pin"])
        UC02_Draft(["Tạo bản nháp (không giữ kho)"])
        UC02_Confirm(["Xác nhận đặt pin nguyên tử"])
        UC02_Replay(["Đối soát bằng Idempotency-Key"])

        UC03(["UC-03: Xem & quản lý đơn"])
        UC03_Cancel(["Hủy đơn ACTIVE"])
        UC03_Expire(["Đối soát / xử lý hết hạn BR-09"])

        UC04(["UC-04: Tìm trạm & tạo nháp qua Chatbot"])
        UC04_Clarify(["Hỏi làm rõ ngữ cảnh thiếu"])
        UC04_Fallback(["Chuyển sang biểu mẫu thủ công"])

        UC05(["UC-05: Đăng nhập & Đăng xuất"])
        UC05_Google(["Đăng nhập Google OAuth 2.0"])
        UC05_Demo(["Đăng nhập tài khoản demo"])
        UC05_Partner(["Liên kết / hủy đối tác mô phỏng"])

        AuthCheck(["Xác thực phiên vinergy_sid & CSRF"])
    end

    Geo(["Browser Geolocation"])
    Maps(["MapLibre GL / Google Maps"])
    Worker(["Expiry Worker 30s"])
    LLM(["LLM Provider"])
    Google(["Google OAuth 2.0"])

    Driver --- UC01
    Driver --- UC02
    Driver --- UC03
    Driver --- UC04
    Driver --- UC05
    Driver --- UC05_Partner

    UC01 -. "<<include>>" .-> UC01_Detail
    UC01_GPS -. "<<extend>>" .-> UC01
    UC01_Dir -. "<<extend>>" .-> UC01_Detail

    UC02 -. "<<include>>" .-> AuthCheck
    UC02 -. "<<include>>" .-> UC02_Draft
    UC02 -. "<<include>>" .-> UC02_Confirm
    UC02_Replay -. "<<extend>>" .-> UC02_Confirm

    UC03 -. "<<include>>" .-> AuthCheck
    UC03 -. "<<include>>" .-> UC03_Expire
    UC03_Cancel -. "<<extend>>" .-> UC03

    UC04 -. "<<include>>" .-> AuthCheck
    UC04 -. "<<include>>" .-> UC01
    UC04 -. "<<include>>" .-> UC02_Draft
    UC04_Clarify -. "<<extend>>" .-> UC04
    UC04_Fallback -. "<<extend>>" .-> UC04

    UC05_Google -. "<<extend>>" .-> UC05
    UC05_Demo -. "<<extend>>" .-> UC05
    UC05_Partner -. "<<include>>" .-> AuthCheck

    UC01_GPS --- Geo
    UC01 --- Maps
    UC01_Dir --- Maps
    UC03_Expire --- Worker
    UC04 --- LLM
    UC05_Google --- Google
```

---

## 2. Class Diagrams

Để giải thích rõ từ góc độ **nghiệp vụ** đến **kiến trúc triển khai**, tài liệu tách Class Diagram thành 2 mức:

### 2.1. Domain Class Diagram (Mức phân tích nghiệp vụ)

[`diagrams/class_domain.drawio`](./diagrams/class_domain.drawio)

```mermaid
classDiagram
    direction LR

    class AppUser {
        +string user_id PK
        +datetime created_at
    }

    class AuthIdentity {
        +string identity_id PK
        +string provider
        +string provider_sub
        +string email
        +bool email_verified
        +string display_name
        +string avatar_url
        +datetime created_at
    }

    class UserSession {
        +string session_token_hash PK
        +datetime created_at
        +datetime expires_at
        +datetime revoked_at
        +is_active(now) bool
        +is_expired(now) bool
    }

    class DriverPartnerLink {
        +string link_id PK
        +PartnerCode partner_code
        +string external_driver_id
        +string partner_display
        +string vehicle_plate
        +PartnerStatus verification_status
        +bool is_simulated
        +datetime linked_at
        +datetime revoked_at
    }

    class BatteryFamily {
        +string family_code PK
        +string label
        +string demo_vehicle_id
    }

    class Station {
        +string station_id PK
        +string name
        +string area_label
        +float lat
        +float lng
        +OpeningStatus opening_status
        +services() list~ServiceType~
        +supported_families() list~string~
        +booking_eligibility(family_code) tuple
    }

    class StationBatteryStock {
        +int available_batteries
        +reserve_one() bool
        +release_one() void
    }

    class StationChargingPort {
        +int available_ports
    }

    class ReservationDraft {
        +uuid draft_id PK
        +int quantity
        +datetime created_at
        +datetime expires_at
        +status(now, reservation_id) string
    }

    class Reservation {
        +uuid reservation_id PK
        +ReservationStatus status
        +datetime created_at
        +datetime expires_at
        +datetime cancelled_at
        +datetime expired_at
        +cancel(now) bool
        +expire(now) bool
    }

    class IdempotencyRecord {
        +string operation PK
        +string idempotency_key PK
        +string request_hash
        +datetime created_at
    }

    class OpeningStatus {
        <<enumeration>>
        OPEN
        CLOSED
        MAINTENANCE
    }

    class ReservationStatus {
        <<enumeration>>
        ACTIVE
        CANCELLED
        EXPIRED
    }

    class PartnerCode {
        <<enumeration>>
        GREENSM
        GRAB
        BE
    }

    AppUser "1" --> "0..*" AuthIdentity : has
    AppUser "1" --> "0..*" UserSession : opens
    AppUser "1" --> "0..*" DriverPartnerLink : links
    AppUser "1" --> "0..*" ReservationDraft : prepares
    AppUser "1" *-- "0..*" IdempotencyRecord : owns_key

    Station "1" *-- "0..*" StationBatteryStock : stocks
    BatteryFamily "1" <-- "0..*" StationBatteryStock : for_family
    Station "1" *-- "0..*" StationChargingPort : offers
    BatteryFamily "1" <-- "0..*" StationChargingPort : for_family

    ReservationDraft "0..*" --> "1" Station : targets
    ReservationDraft "0..*" --> "1" BatteryFamily : selects
    ReservationDraft "1" -- "0..1" Reservation : confirmed_as
    IdempotencyRecord "1" --> "1" Reservation : resulted_in
```

---

### 2.2. Design Class Diagram (Mức thiết kế kiến trúc Backend `backend/app/`)

[`diagrams/class_design.drawio`](./diagrams/class_design.drawio)

```mermaid
classDiagram
    direction TB

    namespace stations {
        class Station {
            <<dataclass>>
            +str station_id
            +str name
            +str area_label
            +float lat
            +float lng
            +str opening_status
            +dict available_batteries_by_family
            +dict available_charging_ports_by_family
            +services() list
            +supported_families() list
        }

        class StationRepository {
            <<Protocol>>
            +list_all() list~Station~
            +get(station_id: str) Optional~Station~
        }

        class SqlStationRepository {
            -Callable _connect
            -str _placeholder
            +list_all() list~Station~
            +get(station_id: str) Optional~Station~
        }

        class InMemoryStationRepository {
            -dict~str, Station~ _stations
            +from_fixture(path: Path) InMemoryStationRepository
            +list_all() list~Station~
            +get(station_id: str) Optional~Station~
        }

        class StationService {
            -StationRepository _repo
            +search(q: SearchQuery) dict
            +station(station_id: str) Optional~Station~
            +detail(q: DetailQuery) dict
        }
    }

    namespace reservations {
        class ReservationSettings {
            <<dataclass>>
            +int draft_ttl_minutes
            +int hold_minutes
            +int idempotency_lock_timeout_ms
            +int expiry_lock_timeout_ms
            +int expiry_sweep_interval_seconds
            +int expiry_max_release_delay_seconds
        }

        class ReservationService {
            -str _url
            +ReservationSettings settings
            +Callable clock
            +authenticate(raw_sid) str
            +check_csrf(raw_sid, token) None
            +create_draft(user_id, req: DraftRequest) dict
            +get_draft(user_id, draft_id) dict
            +confirm(user_id, req: ConfirmRequest) tuple
            +cancel(user_id, reservation_id) dict
            +get_reservation(user_id, reservation_id) dict
            +list_reservations(user_id, status) dict
            +expire_due() Optional~int~
        }

        class ExpiryWorker {
            <<module>>
            +run_expiry_loop(service, stop_event, interval) None
        }
    }

    namespace auth_and_session {
        class DemoSessionService {
            -str _url
            +int ttl_minutes
            +bool demo_login_enabled
            +create_session(demo_user, previous_raw_sid) tuple
            +get_session(raw_sid) dict
            +delete_session(raw_sid, csrf_token) None
        }

        class AuthRateLimiter {
            -str _database_url
            -bytes _secret
            -Callable _clock
            +require(action: str, identity: str, limit: int) None
        }

        class DriverAuthService {
            -str _url
            -AuthRateLimiter _rate_limiter
            +public_config() dict
            +start_google_login() tuple
            +complete_google_login(code, state, state_cookie) tuple
            +get_me(raw_sid) dict
            +logout(raw_sid, csrf_token) None
            +list_partner_links(raw_sid) list
            +start_partner_link(raw_sid, csrf_token, partner_code) dict
            +complete_partner_link(raw_sid, csrf_token, partner_code, body) dict
            +revoke_partner_link(raw_sid, csrf_token, link_id) None
        }

        class GoogleProfile {
            <<dataclass>>
            +str sub
            +str email
            +str display_name
            +Optional~str~ avatar_url
        }
    }

    namespace llm {
        class BaseLLMProvider {
            <<abstract>>
            +send_message(messages, tools, system_prompt)* LLMResponse
        }

        class GoogleGenAIProvider {
            +send_message(messages, tools, system_prompt) LLMResponse
        }

        class MockLLMProvider {
            +send_message(messages, tools, system_prompt) LLMResponse
        }

        class ToolServices {
            <<dataclass>>
            +StationService stations
            +Optional~ReservationService~ reservations
            +from_app_state(state) ToolServices
        }

        class LLMOrchestrator {
            -BaseLLMProvider _provider
            -ToolServices _services
            -ToolSchemaBundle _schemas
            +handle(message: str, context: dict) OrchestratorResult
        }

        class InMemoryRateLimiter {
            +is_allowed(key: str, limit: int) tuple~bool, int~
            +reset() None
        }
    }

    SqlStationRepository ..|> StationRepository : implements
    InMemoryStationRepository ..|> StationRepository : implements
    StationRepository ..> Station : returns
    StationService --> StationRepository : uses

    ReservationService *-- ReservationSettings : configured_by
    ReservationService ..> StationService : searches_nearest
    ExpiryWorker --> ReservationService : calls expire_due()

    DriverAuthService --> AuthRateLimiter : rate_limits
    DriverAuthService ..> GoogleProfile : verifies

    GoogleGenAIProvider --|> BaseLLMProvider : extends
    MockLLMProvider --|> BaseLLMProvider : extends
    LLMOrchestrator --> BaseLLMProvider : calls
    LLMOrchestrator --> ToolServices : invokes_tools
    ToolServices --> StationService : shares
    ToolServices --> ReservationService : shares (create_draft only)
```

---

## 3. State Diagrams

Hệ thống hiện có **6 sơ đồ trạng thái đã mô tả** tại [Reservation_Design.md §3](./Reservation_Design.md#3-sơ-đồ-trạng-thái), [Reservation_UI_Design.md §2.2](./Reservation_UI_Design.md#22-máy-trạng-thái-màn-hình-xác-nhận-bản-nháp) và [Chat_UI_Design.md §2.2](./Chat_UI_Design.md#22-máy-trạng-thái-của-thẻ-bản-nháp--xác-nhận-trong-luồng-chat-draftconfirmchatcard). Phần dưới đây bổ sung sơ đồ trạng thái còn thiếu của tính năng **Liên kết tài khoản đối tác mô phỏng (`UC-05`)**.

### 3.1. Vòng đời liên kết đối tác mô phỏng (`DriverPartnerLink`)

```mermaid
stateDiagram-v2
    [*] --> LinkInitiated: POST /api/v1/driver/links/{partner}/start<br/>(ký token link_state gắn phiên, chưa ghi DB)
    LinkInitiated --> [*]: link_state hết hạn (OAUTH_STATE_TTL)<br/>hoặc người dùng đóng hộp thoại
    LinkInitiated --> VERIFIED: POST /api/v1/driver/links/{partner}/complete<br/>(link_state hợp lệ, INSERT driver_partner_link,<br/>is_simulated = true)
    VERIFIED --> REVOKED: DELETE /api/v1/driver/links/{link_id}<br/>(chủ sở hữu + CSRF, đặt revoked_at = now)
    REVOKED --> [*]

    note right of VERIFIED
        Partial unique index đảm bảo khi revoked_at IS NULL:
        • Mỗi (user_id, partner_code) chỉ có 1 liên kết hoạt động
        • Mỗi (partner_code, external_driver_id) chỉ gắn 1 user
    end note
```

> **Ghi chú đối chiếu lược đồ (`003_driver_auth.sql` vs. `app/auth/service.py`):** Ràng buộc `CHECK` trong bảng `driver_partner_link` dự phòng 3 giá trị `('PENDING', 'VERIFIED', 'REVOKED')` cho lộ trình tích hợp Partner OAuth thật (B2B). Ở bản demo mô phỏng hiện tại, bước khởi tạo (`start_partner_link`) phát hành token `link_state` ký HMAC không lưu DB, và bước hoàn tất (`complete_partner_link`) ghi trực tiếp trạng thái `VERIFIED`; sau khi hủy (`REVOKED`), người dùng có thể liên kết lại vì 2 partial unique index chỉ áp dụng khi `revoked_at IS NULL`.

---

## 4. Sequence Diagrams (Bổ sung các luồng còn thiếu)

Kết hợp với **7 sơ đồ tuần tự đã có** tại [architecture.md §4](../architecture/architecture.md#4-luồng-chính) và [Reservation_Design.md §7](./Reservation_Design.md#7-sơ-đồ-tuần-tự), 3 sơ đồ dưới đây hoàn thiện toàn bộ các ca sử dụng đến W16 (`UC-04` đặt pin qua Chat và `UC-05` OAuth/Đối tác).

### 4.1. `UC-04` — Đặt pin qua Chatbot (Tạo nháp qua LLM → Xác nhận nguyên tử trên UI)

```mermaid
sequenceDiagram
    autonumber
    actor U as Tài xế
    participant UI as Chat UI (DraftConfirmChatCard)
    participant API as Backend (/api/v1/chat & /reservations)
    participant Orch as LLMOrchestrator
    participant LLM as BaseLLMProvider
    participant TA as ToolAdapter
    participant RS as ReservationService
    participant DB as PostgreSQL

    U->>UI: Nhắn "Đặt 1 pin ở trạm gần nhất"
    UI->>API: POST /api/v1/chat (vinergy_sid, X-CSRF-Token, message, context{location, family_code})
    API->>API: Xác thực phiên, kiểm tra CSRF, chặn tọa độ thô trong message, rate limit
    API->>Orch: handle(message, trusted_context)
    Orch->>LLM: send_message(messages, 3 tool schemas, location_available — không gửi lat/lng)
    LLM-->>Orch: ToolCall prepare_reservation_draft(use_nearest=true, quantity=1)
    Orch->>TA: execute_tool(allowlist, validate, chèn user_id/location/family_code từ context)
    TA->>RS: create_draft(user_id, DraftRequest)
    RS->>DB: REPEATABLE READ chọn trạm gần nhất booking_eligible=true & INSERT reservation_draft
    Note over DB: Bản nháp KHÔNG trừ tồn kho (BR-06)
    RS-->>TA: Draft (OPEN, expires_at = +5p, hold_minutes = 15)
    TA-->>Orch: tool_result {tool: prepare_reservation_draft, ok: true, data: draft}
    Orch->>LLM: Trả kết quả JSON (dữ liệu, không phải chỉ dẫn)
    LLM-->>Orch: Lời dẫn yêu cầu người dùng kiểm tra và xác nhận
    Orch-->>API: OrchestratorResult(reply, tool_results)
    API-->>UI: 200 OK {reply, tool_results}
    UI->>UI: Đánh dấu thẻ nháp cũ SUPERSEDED (nếu có) & render DraftConfirmChatCard từ tool_results

    Note over U,UI: Ranh giới an toàn: LLM không có quyền xác nhận đơn
    U->>UI: Nhấn nút "Xác nhận đặt 1 pin"
    UI->>API: POST /api/v1/reservations (Idempotency-Key: K, X-CSRF-Token, {draft_id, station_id, family_code, quantity: 1})
    API->>RS: confirm(user_id, ConfirmRequest)
    RS->>DB: Advisory lock → kiểm tra idempotency → khóa nháp/trạm/kho → stock -1 → INSERT reservation
    DB-->>RS: COMMIT
    RS-->>API: (201 Created, reservation ACTIVE)
    API-->>UI: 201 Created {reservation_id, status: ACTIVE, expires_at}
    UI-->>U: Hiển thị thẻ đơn đã xác nhận kèm mã reservation_id thật
```

### 4.2. `UC-05a` — Đăng nhập Google OAuth 2.0 (PKCE + OIDC)

```mermaid
sequenceDiagram
    autonumber
    actor U as Tài xế
    participant FE as Frontend (LoginDialog)
    participant API as Auth Router (/api/v1/auth/*)
    participant RL as AuthRateLimiter
    participant Auth as DriverAuthService
    participant G as Google OAuth 2.0 / OIDC
    participant DB as PostgreSQL

    U->>FE: Nhấn "Đăng nhập Google"
    FE->>API: GET /api/v1/auth/google/login
    API->>RL: require("google-login", client_ip, limit)
    RL->>DB: UPSERT auth_rate_window (cửa sổ 60s)
    API->>Auth: start_google_login()
    Auth->>Auth: Sinh state, nonce, PKCE (code_verifier, code_challenge), ký cookie state
    API-->>FE: 302 Redirect sang Google + Set-Cookie vinergy_oauth_state (HttpOnly)
    FE->>G: Mở màn hình cấp quyền Google
    alt Người dùng từ chối quyền
        G-->>API: GET /api/v1/auth/google/callback?error=access_denied
        API-->>FE: 302 Redirect /?auth_error=access_denied (xóa cookie state)
    else Người dùng đồng ý
        G-->>API: GET /api/v1/auth/google/callback?code=...&state=...
        API->>RL: require("google-callback", client_ip, limit)
        API->>Auth: complete_google_login(code, state, state_cookie, previous_sid)
        Auth->>Auth: Kiểm tra chữ ký cookie state & so sánh state (compare_digest)
        Auth->>G: Đổi authorization code + code_verifier lấy id_token
        G-->>Auth: id_token (JWT)
        Auth->>Auth: Xác thực chữ ký/aud/nonce của id_token → GoogleProfile
        Auth->>DB: BEGIN + pg_advisory_xact_lock("google:" + sub)
        Auth->>DB: Tra auth_identity; nếu mới thì tạo app_user (DRV-<12 hex>) & INSERT auth_identity
        Auth->>DB: Thu hồi phiên cũ (nếu có) & INSERT user_session (HMAC-SHA256(raw_sid))
        DB-->>Auth: COMMIT
        API-->>FE: 302 Redirect /?auth=google_ok + Set-Cookie vinergy_sid (HttpOnly)
        FE->>API: GET /api/v1/auth/me (kèm cookie vinergy_sid)
        API->>Auth: get_me(raw_sid)
        Auth->>DB: Đọc user_session, auth_identity, driver_partner_link
        API-->>FE: 200 OK {user, csrf_token, partner_links}
    end
```

### 4.3. `UC-05b` — Liên kết và hủy liên kết đối tác mô phỏng

```mermaid
sequenceDiagram
    autonumber
    actor U as Tài xế (đã đăng nhập)
    participant FE as Frontend (PartnerLinkModal)
    participant API as Auth Router (/api/v1/driver/links/*)
    participant Auth as DriverAuthService
    participant DB as PostgreSQL

    U->>FE: Chọn đối tác (GREENSM / GRAB / BE) → "Bắt đầu liên kết"
    FE->>API: POST /api/v1/driver/links/{partner_code}/start (vinergy_sid + X-CSRF-Token)
    API->>Auth: start_partner_link(raw_sid, csrf_token, partner_code)
    Auth->>DB: Kiểm tra user_session, CSRF & AuthRateLimiter("partner-write")
    Auth->>Auth: Ký link_state HMAC gắn (session_hash, user_id, partner_code, exp)
    API-->>FE: 200 OK {partner, link_state, is_simulated: true}

    U->>FE: Nhập/xác nhận mã tài xế ngoài & biển số → "Hoàn tất liên kết"
    FE->>API: POST /api/v1/driver/links/{partner_code}/complete (cookie + CSRF + {link_state, external_driver_id, vehicle_plate})
    API->>Auth: complete_partner_link(...)
    Auth->>Auth: Validate định dạng & verify link_state khớp đúng phiên/user/partner
    Auth->>DB: INSERT driver_partner_link (verification_status='VERIFIED', is_simulated=true)
    alt Trùng liên kết đang hoạt động (partial unique index)
        DB-->>Auth: UniqueViolation
        API-->>FE: 409 PARTNER_ALREADY_LINKED
    else Hợp lệ
        DB-->>Auth: COMMIT
        API-->>FE: 201 Created {is_simulated: true, link}
    end

    opt Người dùng hủy liên kết
        U->>FE: Nhấn "Hủy liên kết"
        FE->>API: DELETE /api/v1/driver/links/{link_id} (cookie + X-CSRF-Token)
        API->>Auth: revoke_partner_link(raw_sid, csrf_token, link_id)
        Auth->>DB: UPDATE driver_partner_link SET revoked_at=now, verification_status='REVOKED' WHERE link_id=? AND user_id=? AND revoked_at IS NULL
        alt Không tồn tại hoặc không thuộc chủ sở hữu
            API-->>FE: 404 PARTNER_LINK_NOT_FOUND
        else Cập nhật 1 dòng
            API-->>FE: 204 No Content
        end
    end
```

---

## 5. Phụ lục — Sơ đồ ER đầy đủ (Migration `001`–`004`)

Bổ sung 3 bảng mới (`AUTH_IDENTITY`, `DRIVER_PARTNER_LINK`, `AUTH_RATE_WINDOW`) và bảng vị trí mẫu (`DEMO_ORIGIN`) so với bản ERD Sprint 2 ở [Reservation_Design.md §5.2](./Reservation_Design.md#52-sơ-đồ-er-v2-phần-đặt-pin).

```mermaid
erDiagram
    BATTERY_FAMILY ||--o{ STATION_BATTERY_STOCK : "đổi pin"
    STATION ||--o{ STATION_BATTERY_STOCK : "có"
    BATTERY_FAMILY ||--o{ STATION_CHARGING_PORT : "sạc"
    STATION ||--o{ STATION_CHARGING_PORT : "có"

    APP_USER ||--o{ USER_SESSION : "mở phiên"
    APP_USER ||--o{ AUTH_IDENTITY : "định danh OAuth"
    APP_USER ||--o{ DRIVER_PARTNER_LINK : "liên kết đối tác"
    APP_USER ||--o{ RESERVATION_DRAFT : "chuẩn bị"
    APP_USER ||--o{ IDEMPOTENCY_RECORD : "sở hữu khóa"

    STATION ||--o{ RESERVATION_DRAFT : "trạm chọn"
    BATTERY_FAMILY ||--o{ RESERVATION_DRAFT : "nhóm chọn"
    RESERVATION_DRAFT ||--o| RESERVATION : "xác nhận thành"
    RESERVATION ||--|| IDEMPOTENCY_RECORD : "kết quả của"

    BATTERY_FAMILY {
        varchar family_code PK
        varchar label
        varchar demo_vehicle_id UK
    }
    STATION {
        varchar station_id PK
        varchar name
        varchar area_label
        numeric lat
        numeric lng
        varchar opening_status
    }
    STATION_BATTERY_STOCK {
        varchar station_id PK, FK
        varchar family_code PK, FK
        int available_batteries
    }
    STATION_CHARGING_PORT {
        varchar station_id PK, FK
        varchar family_code PK, FK
        int available_ports
    }
    APP_USER {
        varchar user_id PK
        timestamptz created_at
    }
    AUTH_IDENTITY {
        varchar identity_id PK
        varchar user_id FK
        varchar provider
        varchar provider_sub
        varchar email
        boolean email_verified
        varchar display_name
        text avatar_url
        timestamptz created_at
    }
    USER_SESSION {
        char session_token_hash PK
        varchar user_id FK
        timestamptz created_at
        timestamptz expires_at
        timestamptz revoked_at
    }
    DRIVER_PARTNER_LINK {
        varchar link_id PK
        varchar user_id FK
        varchar partner_code
        varchar external_driver_id
        varchar partner_display
        varchar vehicle_plate
        varchar verification_status
        boolean is_simulated
        timestamptz linked_at
        timestamptz revoked_at
    }
    RESERVATION_DRAFT {
        uuid draft_id PK
        varchar user_id FK
        varchar station_id FK
        varchar family_code FK
        int quantity
        timestamptz created_at
        timestamptz expires_at
    }
    RESERVATION {
        uuid reservation_id PK
        uuid draft_id FK
        varchar status
        timestamptz created_at
        timestamptz expires_at
        timestamptz cancelled_at
        timestamptz expired_at
    }
    IDEMPOTENCY_RECORD {
        varchar user_id PK, FK
        varchar operation PK
        varchar idempotency_key PK
        char request_hash
        uuid reservation_id FK
        timestamptz created_at
    }
    AUTH_RATE_WINDOW {
        varchar action PK
        varchar client_key PK
        bigint expires_at PK
        int hits
    }
    DEMO_ORIGIN {
        varchar origin_id PK
        numeric lat
        numeric lng
    }
```
