# Vinergy Diagram

## 1. Use Case Diagram

[`diagrams/use_case.drawio`](./diagrams/use_case.drawio)

### 1.1. Tác nhân và quan hệ giữa các ca sử dụng

| Tác nhân | Vai trò | Ca sử dụng tham gia |
| --- | --- | --- |
| **Người dùng / Tài xế** *(Primary)* | Tìm trạm sạc/đổi pin, đặt giữ 1 pin, xem/hủy đơn, dùng chatbot, đăng nhập và quản lý liên kết đối tác mô phỏng. | `UC-01`, `UC-02`, `UC-03`, `UC-04`, `UC-05` |
| **Browser Geolocation** *(Secondary)* | Cung cấp tọa độ GPS khi người dùng cấp quyền (luôn có phương án nhập tay thay thế). | `UC-01` (nhánh `<<extend>>` Định vị GPS) |
| **OpenFreeMap** *(Secondary)* | Cung cấp bản đồ nền vector tiles (Liberty style) cho MapLibre GL trong trình duyệt. | `UC-01` (hiển thị bản đồ trạm) |
| **Google Maps URL** *(Secondary)* | Mở liên kết chỉ đường ở tab mới từ `DetailDrawer`, `StationChatCards`, `DraftConfirmChatCard`, `ReservationResultModal` và `OrderDetailPanel`. | `UC-01` (chỉ đường từ chi tiết trạm), `UC-02` / `UC-03` (chỉ đường từ đơn), `UC-04` (chỉ đường từ thẻ chat) |
| **Đồng hồ hệ thống (Sự kiện thời gian)** *(Secondary / Trigger)* | Kích hoạt chu kỳ quét 30s cho ca sử dụng độc lập *Quét đơn hết hạn định kỳ (`Expiry Worker` nội bộ trong `backend/app/main.py`)* để chuyển đơn `ACTIVE` quá hạn sang `EXPIRED` và hoàn 1 pin (`BR-09`). | *Quét đơn hết hạn định kỳ (30s)* |
| **Gemini** *(Secondary)* | Đề xuất lời đáp hoặc gọi công cụ trong allowlist (`search_stations`, `get_station_detail`, `prepare_reservation_draft`). Mock LLM chạy nội bộ. | `UC-04` |
| **Google OAuth 2.0 (OIDC/PKCE)** *(Secondary)* | Xác thực danh tính Google và cấp `id_token` cho luồng đăng nhập thống nhất. | `UC-05a` (*Đăng nhập Google*) |

**Các quan hệ `<<include>>`, `<<extend>>` và `Generalization` trọng tâm:**
- `UC-01` (Tìm trạm phù hợp) được **`<<extend>>`** bởi *Lấy vị trí GPS trình duyệt* và *Xem chi tiết trạm* (người dùng có thể chỉ xem danh sách/bản đồ rồi kết thúc, khớp AD-01); *Mở chỉ đường Google Maps* **`<<extend>>`** *Xem chi tiết trạm* (`DetailDrawer`), `UC-02` (`ReservationResultModal`), `UC-03` (`OrderDetailPanel`) và `UC-04` (`StationChatCards` / `DraftConfirmChatCard`).
- `UC-02` (Đặt giữ 1 pin) **`<<include>>`** *Xác thực phiên (`vinergy_sid`)*, *Tạo bản nháp đặt pin (không giữ kho)* và *Xác nhận đặt pin nguyên tử*; hai thao tác ghi (*Tạo bản nháp* và *Xác nhận đặt pin*) **`<<include>>`** *Kiểm tra CSRF (`X-CSRF-Token`)*; *Xác nhận đặt pin* được **`<<extend>>`** bởi *Đối soát bằng `Idempotency-Key`* khi mất phản hồi mạng.
- `UC-03` (Xem & quản lý đơn đặt pin) **`<<include>>`** *Xác thực phiên (`vinergy_sid`)*; được **`<<extend>>`** bởi *Hủy đơn `ACTIVE`* (`<<include>>` *Kiểm tra CSRF*) và *Đối soát hết hạn khi đọc / hủy / replay đơn* (cũng **`<<extend>>`** *Đối soát bằng `Idempotency-Key`* thuộc `UC-02`). Tác vụ nền *Quét đơn hết hạn định kỳ (`Expiry Worker` nội bộ 30s)* là ca sử dụng độc lập do *Đồng hồ hệ thống* kích hoạt. Cả ba luồng (*Hủy đơn `ACTIVE`*, *Đối soát hết hạn khi đọc / hủy / replay*, *Quét đơn hết hạn định kỳ*) đều **`<<include>>`** nghiệp vụ dùng chung *Hoàn 1 pin nguyên tử (`BR-09`)*.
- `UC-04` (Hỗ trợ hội thoại qua Chatbot) **`<<include>>`** *Xác thực phiên (`vinergy_sid`)* và *Kiểm tra CSRF (`X-CSRF-Token`)*; được **`<<extend>>`** có điều kiện theo ý định người dùng bởi *Tìm trạm qua Chatbot* (`<<include>>` `UC-01`), *Tạo bản nháp qua Chatbot* (`<<include>>` *Tạo bản nháp*), *Hỏi làm rõ ngữ cảnh thiếu* và *Chuyển sang biểu mẫu thủ công* khi dịch vụ lỗi hoặc vượt giới hạn gọi công cụ. Lưu ý: `UC-04` **không** bao gồm bước xác nhận đơn tự động — người dùng tự kích hoạt xác nhận ở `UC-02`.
- `UC-05` tách rõ ba mục tiêu: `UC-05a` (*Đăng nhập*) có 2 chuyên biệt hóa theo quan hệ **`Generalization`** (nét liền, đầu tam giác rỗng trong Draw.io) là *Đăng nhập Google OAuth 2.0* và *Đăng nhập tài khoản demo*; `UC-05b` (*Đăng xuất*) và `UC-05c` (*Liên kết / hủy liên kết đối tác mô phỏng `GREENSM`/`GRAB`/`BE`*) đều **`<<include>>`** *Xác thực phiên* và *Kiểm tra CSRF*.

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
        UC03_Reconcile(["Đối soát hết hạn khi đọc / hủy / replay đơn"])
        UC03_Sweep(["Quét đơn hết hạn định kỳ (Expiry Worker nội bộ 30s)"])
        UC03_Release(["Hoàn 1 pin nguyên tử (BR-09)"])

        UC04(["UC-04: Hỗ trợ hội thoại qua Chatbot AI"])
        UC04_Search(["Tìm trạm qua Chatbot"])
        UC04_Draft(["Tạo bản nháp qua Chatbot"])
        UC04_Clarify(["Hỏi làm rõ ngữ cảnh thiếu"])
        UC04_Fallback(["Chuyển sang biểu mẫu thủ công"])

        UC05_Login(["UC-05a: Đăng nhập"])
        UC05_Google(["Đăng nhập Google OAuth 2.0"])
        UC05_Demo(["Đăng nhập tài khoản demo"])
        UC05_Logout(["UC-05b: Đăng xuất"])
        UC05_Partner(["UC-05c: Liên kết / hủy đối tác mô phỏng"])

        SessionCheck(["Xác thực phiên (cookie vinergy_sid)"])
        CsrfCheck(["Kiểm tra CSRF (X-CSRF-Token — thao tác ghi)"])
    end

    Geo(["Browser Geolocation"])
    Tiles(["OpenFreeMap"])
    Maps(["Google Maps URL"])
    Clock(["Đồng hồ hệ thống (Sự kiện thời gian)"])
    LLM(["Gemini"])
    Google(["Google OAuth 2.0"])

    Driver --- UC01
    Driver --- UC02
    Driver --- UC03
    Driver --- UC04
    Driver --- UC05_Login
    Driver --- UC05_Logout
    Driver --- UC05_Partner

    UC01_GPS -. "«extend»" .-> UC01
    UC01_Detail -. "«extend»" .-> UC01
    UC01_Dir -. "«extend»" .-> UC01_Detail
    UC01_Dir -. "«extend»" .-> UC02
    UC01_Dir -. "«extend»" .-> UC03
    UC01_Dir -. "«extend»" .-> UC04

    UC02 -. "«include»" .-> SessionCheck
    UC02 -. "«include»" .-> UC02_Draft
    UC02 -. "«include»" .-> UC02_Confirm
    UC02_Draft -. "«include»" .-> CsrfCheck
    UC02_Confirm -. "«include»" .-> CsrfCheck
    UC02_Replay -. "«extend»" .-> UC02_Confirm

    UC03 -. "«include»" .-> SessionCheck
    UC03_Cancel -. "«extend»" .-> UC03
    UC03_Reconcile -. "«extend»" .-> UC03
    UC03_Reconcile -. "«extend»" .-> UC02_Replay
    UC03_Cancel -. "«include»" .-> CsrfCheck
    UC03_Cancel -. "«include»" .-> UC03_Release
    UC03_Reconcile -. "«include»" .-> UC03_Release
    UC03_Sweep -. "«include»" .-> UC03_Release

    UC04 -. "«include»" .-> SessionCheck
    UC04 -. "«include»" .-> CsrfCheck
    UC04_Search -. "«extend»" .-> UC04
    UC04_Search -. "«include»" .-> UC01
    UC04_Draft -. "«extend»" .-> UC04
    UC04_Draft -. "«include»" .-> UC02_Draft
    UC04_Clarify -. "«extend»" .-> UC04
    UC04_Fallback -. "«extend»" .-> UC04

    UC05_Google -->|"Generalization"| UC05_Login
    UC05_Demo -->|"Generalization"| UC05_Login
    UC05_Logout -. "«include»" .-> SessionCheck
    UC05_Logout -. "«include»" .-> CsrfCheck
    UC05_Partner -. "«include»" .-> SessionCheck
    UC05_Partner -. "«include»" .-> CsrfCheck

    UC01_GPS --- Geo
    UC01 --- Tiles
    UC01_Dir --- Maps
    UC03_Sweep --- Clock
    UC04 --- LLM
    UC05_Google --- Google
```

---

## 2. Class Diagrams

Để giải thích rõ từ góc độ **nghiệp vụ** đến **kiến trúc triển khai**, tài liệu tách Class Diagram thành 2 mức:

Trong cả hai sơ đồ, `Station.services` và `Station.supported_families` là thuộc tính dẫn xuất (`@property`). Tham số tùy chọn `query_keys` của `DemoSessionService.delete_session` mặc định là `()`.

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
        +revoke(now) void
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
        +revoke(now) void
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
        +list~ServiceType~ services
        +list~string~ supported_families
        +booking_eligibility(family_code) tuple
        +haversine_km(lat, lng) float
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
        +string user_id PK
        +string operation PK
        +string idempotency_key PK
        +string request_hash
        +datetime created_at
    }

    class ServiceType {
        <<enumeration>>
        CHARGING
        SWAPPING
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

    class PartnerStatus {
        <<enumeration>>
        PENDING
        VERIFIED
        REVOKED
    }

    AppUser "1" --> "0..*" AuthIdentity : has
    AppUser "1" --> "0..*" UserSession : opens
    AppUser "1" --> "0..*" DriverPartnerLink : links
    AppUser "1" --> "0..*" ReservationDraft : prepares
    AppUser "1" --> "0..*" IdempotencyRecord : owns_key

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
            +list services
            +list supported_families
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
            +bool expiry_worker_enabled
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
            -Optional~Callable~ _logout_quota
            +create_session(demo_user, previous_raw_sid) tuple
            +get_session(raw_sid) dict
            +delete_session(raw_sid, csrf_token, query_keys) None
        }

        class AuthRateLimiter {
            -str _database_url
            -bytes _secret
            -Callable _clock
            +require(action: str, identity: str, limit: int) None
        }

        class DriverAuthService {
            -str _url
            -Optional~AuthRateLimiter~ _rate_limiter
            +public_config() dict
            +start_google_login() tuple
            +complete_google_login(code, state, state_cookie, previous_raw_sid) tuple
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
            +bool email_verified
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
            -Optional~ToolServices~ _services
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

    ReservationService --> ReservationSettings : configured_by
    ReservationService ..> StationService : searches_nearest
    ExpiryWorker --> ReservationService : calls expire_due()

    DemoSessionService ..> AuthRateLimiter : logout_quota callback (wired in main.py)
    DriverAuthService --> AuthRateLimiter : rate_limits
    DriverAuthService ..> GoogleProfile : verifies

    GoogleGenAIProvider --|> BaseLLMProvider : extends
    MockLLMProvider --|> BaseLLMProvider : extends
    GoogleGenAIProvider ..> InMemoryRateLimiter : rate_limits (provider cap)
    note for InMemoryRateLimiter "Used by chat_router.py (session cap) & GoogleGenAIProvider (provider cap)"
    LLMOrchestrator --> BaseLLMProvider : calls
    LLMOrchestrator --> ToolServices : invokes_tools
    ToolServices --> StationService : shares
    ToolServices --> ReservationService : shares (create_draft only)
```

---

## 3. State Diagrams

Tài liệu gốc gồm [Reservation_Design.md §3](./Reservation_Design.md#3-sơ-đồ-trạng-thái), [Reservation_UI_Design.md §2.2](./Reservation_UI_Design.md#22-máy-trạng-thái-màn-hình-xác-nhận-bản-nháp) và [Chat_UI_Design.md §2.2](./Chat_UI_Design.md#22-máy-trạng-thái-của-thẻ-bản-nháp--xác-nhận-trong-luồng-chat-draftconfirmchatcard).

### 3.1. Phiên xác thực (Demo và Google OAuth)

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: POST /demo-session hoặc<br/>GET /auth/google/callback<br/>(tạo raw_sid, lưu HMAC)
    ACTIVE --> ACTIVE: request hợp lệ<br/>(không gia hạn)
    ACTIVE --> REVOKED: DELETE /auth/session, DELETE /demo-session<br/>hoặc đăng nhập phiên mới
    ACTIVE --> EXPIRED: now >= expires_at
    REVOKED --> [*]
    EXPIRED --> [*]
```

### 3.2. Bản nháp đặt pin

```mermaid
stateDiagram-v2
    [*] --> OPEN: POST /reservation-drafts<br/>(trạm đủ điều kiện, KHÔNG trừ pin)
    OPEN --> USED: xác nhận thành công<br/>(đơn mới trỏ tới draft_id)
    OPEN --> EXPIRED: now >= draft.expires_at
    USED --> [*]
    EXPIRED --> [*]
    note right of USED
        Bất biến: không bao giờ tạo đơn thứ hai,
        kể cả khi đơn đã CANCELLED/EXPIRED (AE-17).
    end note
```

### 3.3. Đơn đặt pin

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: xác nhận thành công<br/>(tồn kho -1, expires_at = now + hold)
    ACTIVE --> CANCELLED: hủy với now < expires_at<br/>(tồn kho +1)
    ACTIVE --> EXPIRED: đối soát khi đọc/gửi lại/hủy<br/>hoặc worker, với now >= expires_at<br/>(tồn kho +1)
    CANCELLED --> [*]
    EXPIRED --> [*]
```

### 3.4. Khóa idempotency

```mermaid
stateDiagram-v2
    [*] --> UNUSED
    UNUSED --> HELD: request đầu tiên lấy advisory lock
    HELD --> UNUSED: request bị từ chối (400/404/409)<br/>không ghi bản ghi, được thử lại
    HELD --> BOUND: tạo đơn thành công<br/>(INSERT idempotency_record cùng giao dịch)
    BOUND --> BOUND: cùng request_hash → trả đơn gốc (200)<br/>khác request_hash → 409 IDEMPOTENCY_KEY_REUSED
```

### 3.5. Màn hình xác nhận bản nháp đặt pin

```mermaid
stateDiagram-v2
    [*] --> CreatingDraft: Nhấn Đặt 1 pin / Trạm gần nhất
    CreatingDraft --> ReadyToConfirm: 201 Draft trả về
    CreatingDraft --> DraftError: 400 / 401 / 409 / 500
    ReadyToConfirm --> DraftExpiredLocal: Đếm ngược về 00:00
    DraftExpiredLocal --> CreatingDraft: Tạo bản nháp mới
    ReadyToConfirm --> Submitting: Nhấn Xác nhận đặt 1 pin (sinh khóa K)
    Submitting --> Confirmed: 201 Created hoặc 200 Replay
    Submitting --> ConfirmError: 400 / 401 / 404 / 409 (trừ IN_PROGRESS) / 500
    Submitting --> UnknownOutcome: Mất phản hồi mạng / 409 REQUEST_IN_PROGRESS
    UnknownOutcome --> Submitting: Đối soát (gửi lại đúng khóa K)
    ConfirmError --> CreatingDraft: Tạo bản nháp mới / Tìm trạm khác
    Confirmed --> [*]: Chuyển sang Chi tiết đơn
```

### 3.6. Thẻ xác nhận đặt pin trong hội thoại (`DraftConfirmChatCard`)

```mermaid
stateDiagram-v2
    [*] --> OpenReady: Nhận tool_result prepare_reservation_draft (ok = true)

    OpenReady --> Superseded: Lượt chat sau tạo draft_id mới (đổi trạm / đổi nhóm pin)
    OpenReady --> ExpiredLocal: Đồng hồ đếm ngược expires_at về 00:00
    OpenReady --> Submitting: Bấm "Xác nhận đặt 1 pin" (đóng băng payload 4 trường + khóa K)

    ExpiredLocal --> [*]: Bấm "Tạo bản nháp mới" (sinh thẻ draft_id mới ở cuối hội thoại)
    Superseded --> [*]: Chỉ đọc lịch sử — người dùng xác nhận trên thẻ mới nhất

    Submitting --> Confirmed: 201 Created hoặc 200 Idempotent-Replayed
    Submitting --> UnknownOutcome: Mất kết nối / Timeout / 409 REQUEST_IN_PROGRESS
    Submitting --> Rejected: 400 / 401 / 403 / 404 / 409 (OUT_OF_STOCK, DRAFT_STALE, DRAFT_ALREADY_USED)

    UnknownOutcome --> Submitting: Bấm "Đối soát bằng khóa cũ" (gửi lại đúng khóa K & payload cũ)
    Rejected --> [*]: Bấm "Tạo bản nháp mới" / "Đặt trạm gần nhất còn pin" / "Xem Đơn của tôi"
    Confirmed --> [*]: Hiển thị reservation_id thật & liên kết /#orders/{reservation_id}
```

### 3.7. Vòng đời liên kết đối tác mô phỏng (`DriverPartnerLink`)

```mermaid
stateDiagram-v2
    [*] --> LinkInitiated: POST /api/v1/driver/links/{partner}/start<br/>(ký token link_state gắn phiên, chưa ghi DB)
    LinkInitiated --> [*]: link_state hết hạn (OAUTH_STATE_TTL_SECONDS = 300s)<br/>hoặc người dùng đóng hộp thoại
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

## 4. Sequence Diagrams

Tài liệu gốc gồm [architecture.md §4](../architecture/architecture.md#4-luồng-chính) và [Reservation_Design.md §7](./Reservation_Design.md#7-sơ-đồ-tuần-tự).

### 4.1. `UC-01` — Tìm trạm qua biểu mẫu và bản đồ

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

### 4.2. `UC-02` — Tạo bản nháp tại trạm gần nhất đủ điều kiện (AE-18)

```mermaid
sequenceDiagram
    autonumber
    participant FE as Frontend / Chat
    participant RS as Reservation Service
    participant SS as Station Service
    participant DB as PostgreSQL
    FE->>RS: POST /reservation-drafts {family_code: FAM_A, quantity: 1, nearest: {lat, lng}}
    RS->>SS: search(SWAPPING, FAM_A, only_open=true, radius)
    SS->>DB: đọc trạm + tồn kho
    SS-->>RS: ST-05 (0.0 km, OUT_OF_STOCK), ST-03 (1.16 km, eligible), ...
    RS->>RS: chọn trạm đầu tiên booking_eligible = ST-03
    RS->>DB: INSERT reservation_draft (ST-03, FAM_A, 1, expires_at)
    Note over DB: tồn kho KHÔNG đổi (AE-09)
    RS-->>FE: 201 draft {ST-03, 1.2 km, expires_at, hold_minutes}
```

### 4.3. `UC-02` — Xác nhận đặt pin và gửi lại khi mất phản hồi (AE-10, AE-11)

```mermaid
sequenceDiagram
    autonumber
    participant FE as Frontend
    participant RS as Reservation Service
    participant DB as PostgreSQL
    FE->>RS: POST /reservations, Idempotency-Key K1, {draft, ST-01, FAM_A, 1}
    RS->>DB: BEGIN, advisory lock(USER-A, K1)
    RS->>DB: idempotency_record(K1)? → chưa có
    RS->>DB: draft FOR UPDATE, station FOR SHARE, stock FOR UPDATE theo family_code
    RS->>DB: UPDATE stock -1 WHERE available >= 1 → 1 dòng (6 → 5)
    RS->>DB: INSERT reservation, INSERT idempotency_record(K1, hash)
    RS->>DB: COMMIT
    RS--xFE: 201 (phản hồi bị mất)
    FE->>RS: gửi lại: K1, cùng body
    RS->>DB: BEGIN, advisory lock, idempotency_record(K1) → có, cùng hash
    RS->>DB: đối soát hết hạn đơn gốc (nếu đã quá hạn)
    RS->>DB: COMMIT
    RS-->>FE: 200 + Idempotent-Replayed: true, cùng reservation_id (tồn kho vẫn 5)
```

### 4.4. `UC-02` — Hai người cùng đặt viên pin cuối (AE-13)

```mermaid
sequenceDiagram
    autonumber
    participant A as USER-A
    participant B as USER-B
    participant DB as PostgreSQL
    Note over DB: ST-01/FAM_A available = 1
    par
        A->>DB: UPDATE stock -1 WHERE available >= 1
    and
        B->>DB: UPDATE stock -1 WHERE available >= 1
    end
    DB-->>A: 1 dòng (khóa dòng, available = 0)
    Note over B: chờ khóa dòng của A
    A->>DB: INSERT reservation, COMMIT
    DB-->>B: đánh giá lại WHERE: 0 >= 1 sai → 0 dòng
    B->>DB: ROLLBACK
    Note over A,B: A: 201 ACTIVE — B: 409 STATION_NOT_ELIGIBLE (OUT_OF_STOCK) — tồn kho 0
```

### 4.5. `UC-03` — Hủy đơn khi tác vụ xử lý hết hạn đang chạy (AE-15, AE-16)

```mermaid
sequenceDiagram
    autonumber
    participant FE as Frontend
    participant RS as Reservation Service
    participant W as Expiry Worker
    participant DB as PostgreSQL
    FE->>RS: POST /reservations/{id}/cancel
    RS->>DB: BEGIN, SELECT … FOR UPDATE (chủ sở hữu)
    W->>DB: UPDATE … SET EXPIRED WHERE status='ACTIVE' AND expires_at <= now
    Note over W,DB: chờ khóa dòng của giao dịch hủy
    alt now < expires_at
        RS->>DB: UPDATE … CANCELLED WHERE status='ACTIVE' → 1 dòng, stock +1
    else now >= expires_at
        RS->>DB: UPDATE … EXPIRED WHERE status='ACTIVE' → 1 dòng, stock +1
    end
    RS->>DB: COMMIT
    DB-->>W: đánh giá lại: status ≠ ACTIVE → 0 dòng, không hoàn pin
    RS-->>FE: 200 {status: CANCELLED | EXPIRED}
    FE->>RS: hủy lần nữa
    RS-->>FE: 200 {status như cũ}, không hoàn pin thêm
```

### 4.6. `UC-04` — Tìm trạm qua công cụ của LLM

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

### 4.7. `UC-04` — Đặt pin qua Chatbot (Tạo nháp qua LLM → Xác nhận nguyên tử trên UI)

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
    Orch->>Orch: read_turn_input, xác định ý định bằng read_draft_intent
    Orch->>LLM: send_message(messages, tools, system_prompt) với 3 schema và trạng thái vị trí, không gửi lat/lng
    LLM-->>Orch: ToolCall prepare_reservation_draft(use_nearest=true, quantity=1)
    Orch->>Orch: Kiểm tra draft_intent.allows(args) trước khi tạo nháp
    Orch->>TA: execute_tool(name, args, context), kiểm tra schema và bổ sung dữ liệu từ context
    TA->>RS: create_draft(user_id, DraftRequest)
    RS->>DB: REPEATABLE READ chọn trạm gần nhất booking_eligible=true & INSERT reservation_draft
    Note over DB: Bản nháp KHÔNG trừ tồn kho (BR-06)
    RS-->>TA: Draft (OPEN, expires_at = +5p, hold_minutes = 15)
    TA-->>Orch: {ok: true, data: {is_simulated, draft}}
    Orch->>Orch: Gắn tên tool vào kết quả cho UI
    Note over Orch: Kết thúc lượt ngay khi tạo nháp thành công (orchestrator.py)<br/>Không gọi lại LLM — tránh timeout làm người dùng thử lại và tạo nháp trùng
    Orch->>Orch: Tạo lời dẫn từ server (draft_ready_reply), đặt fallback = null & dừng vòng lặp
    Orch-->>API: OrchestratorResult(reply, tool_results, fallback: null)
    API-->>UI: 200 OK {reply, tool_results, fallback: null}
    UI->>UI: Đánh dấu thẻ nháp cũ SUPERSEDED (nếu có) & render DraftConfirmChatCard từ tool_results

    Note over U,UI: Ranh giới an toàn: LLM không có quyền xác nhận đơn
    U->>UI: Nhấn nút "Xác nhận đặt 1 pin"
    UI->>API: POST /api/v1/reservations (Idempotency-Key: K, X-CSRF-Token, {draft_id, station_id, family_code, quantity: 1})
    API->>RS: confirm(user_id, ConfirmRequest)
    RS->>DB: Advisory lock → kiểm tra idempotency → khóa nháp/trạm/kho → kiểm tra hạn và điều kiện
    RS->>DB: Trừ 1 pin, INSERT reservation và idempotency_record trong cùng giao dịch
    DB-->>RS: COMMIT
    RS-->>API: (201 Created, reservation ACTIVE)
    API-->>UI: 201 Created {is_simulated: true, reservation: {reservation_id, status: ACTIVE, expires_at, ...}}
    UI-->>U: Cập nhật DraftConfirmChatCard (confirmed) kèm mã reservation_id thật (nếu lỗi/chưa rõ xử lý như AD-02/AD-03)
```

### 4.8. Đăng nhập demo và gọi API có phiên

```mermaid
sequenceDiagram
    autonumber
    actor U as Người dùng
    participant FE as Frontend
    participant API as Backend
    participant DB as PostgreSQL
    U->>FE: Chọn USER-A
    FE->>API: POST /demo-session {demo_user}
    API->>DB: UPDATE user_session SET revoked_at (phiên cũ, nếu có)
    API->>DB: INSERT user_session (HMAC(raw_sid), USER-A, expires_at)
    API-->>FE: 201 + Set-Cookie vinergy_sid + csrf_token
    FE->>API: POST /reservation-drafts (cookie + X-CSRF-Token)
    API->>DB: SELECT user_id FROM user_session WHERE hash = HMAC(cookie)
    alt không có / đã thu hồi
        API-->>FE: 401 SESSION_REQUIRED
    else hết hạn
        API-->>FE: 401 SESSION_EXPIRED
    else hợp lệ
        API->>API: so CSRF bằng compare_digest
        API-->>FE: tiếp tục xử lý với user_id từ phiên
    end
```

### 4.9. `UC-05a` — Đăng nhập Google OAuth 2.0 (PKCE + OIDC)

```mermaid
sequenceDiagram
    autonumber
    actor U as Tài xế
    participant FE as Trình duyệt (LoginDialog)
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
    G-->>FE: Chuyển hướng đến callback với error hoặc code và state
    FE->>API: GET /api/v1/auth/google/callback kèm tham số và cookie vinergy_oauth_state
    API->>RL: require("google-callback", client_ip, limit)
    alt Người dùng từ chối quyền (error=access_denied)
        API-->>FE: 302 Redirect /?auth_error=access_denied (xóa cookie state)
    else Người dùng đồng ý (code & state)
        API->>Auth: complete_google_login(code, state, state_cookie, previous_raw_sid)
        Auth->>Auth: Kiểm tra chữ ký cookie state & so sánh state (compare_digest)
        Auth->>G: Đổi authorization code + code_verifier lấy id_token
        G-->>Auth: id_token (JWT)
        Auth->>Auth: Xác thực chữ ký/aud/nonce của id_token → GoogleProfile
        Auth->>DB: BEGIN + pg_advisory_xact_lock("google:" + sub)
        Auth->>DB: Tra auth_identity, nếu có thì UPDATE hồ sơ, nếu mới thì tạo app_user (DRV- và 12 ký tự hex) và INSERT auth_identity
        Auth->>DB: Thu hồi phiên cũ (nếu có) & INSERT user_session (HMAC-SHA256(raw_sid))
        DB-->>Auth: COMMIT
        API-->>FE: 302 Redirect /?auth=google_ok (xóa cookie state + Set-Cookie vinergy_sid HttpOnly)
        FE->>API: GET /api/v1/auth/me (kèm cookie vinergy_sid)
        API->>RL: require("profile", client_ip, limit)
        API->>Auth: get_me(raw_sid)
        Auth->>DB: Đọc user_session, auth_identity, driver_partner_link
        API-->>FE: 200 OK {user, csrf_token, partner_links}
    end
```

### 4.10. `UC-05c` — Liên kết và hủy liên kết đối tác mô phỏng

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
    Auth->>Auth: Validate định dạng partner_code, external_driver_id & vehicle_plate
    Auth->>DB: BEGIN → kiểm tra user_session, CSRF & AuthRateLimiter("partner-write")
    Auth->>Auth: Verify link_state khớp đúng (session_hash, user_id, partner_code, exp)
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
        Auth->>Auth: Validate định dạng link_id
        Auth->>DB: BEGIN → kiểm tra user_session, CSRF & AuthRateLimiter("partner-write")
        Auth->>DB: UPDATE driver_partner_link SET revoked_at=now, verification_status='REVOKED' WHERE link_id=? AND user_id=? AND revoked_at IS NULL
        alt Không tồn tại hoặc không thuộc chủ sở hữu
            API-->>FE: 404 PARTNER_LINK_NOT_FOUND
        else Cập nhật 1 dòng
            API-->>FE: 204 No Content
        end
    end
```

---

## 5. Data Flow Diagrams (DFD — Gane & Sarson)

### 5.1. DFD Level 0 — Context Diagram

[`diagrams/dfd_level0.drawio`](./diagrams/dfd_level0.drawio)

```mermaid
flowchart LR
    Driver["Tài xế / Người dùng"]
    Vinergy(["0. Hệ thống Vinergy"])
    Google["Google OAuth 2.0"]
    Geo["Browser Geolocation"]
    Maps["Dịch vụ bản đồ (OpenFreeMap / Google Maps)"]
    LLM["Gemini"]

    Driver -->|"Yêu cầu đăng nhập / đăng xuất"| Vinergy
    Vinergy -->|"Cookie phiên & CSRF token"| Driver
    Driver -->|"Tiêu chí tìm trạm & tọa độ"| Vinergy
    Vinergy -->|"Danh sách, chi tiết trạm & chỉ đường"| Driver
    Driver -->|"Yêu cầu nháp & xác nhận đặt pin"| Vinergy
    Vinergy -->|"Bản nháp & đơn đặt pin đã xác nhận"| Driver
    Driver -->|"Yêu cầu xem / hủy đơn"| Vinergy
    Vinergy -->|"Trạng thái đơn (ACTIVE/CANCELLED/EXPIRED)"| Driver
    Driver -->|"Tin nhắn hội thoại & ngữ cảnh"| Vinergy
    Vinergy -->|"Phản hồi AI, thẻ trạm / nháp & fallback"| Driver
    Driver -->|"Thông tin liên kết / hủy đối tác"| Vinergy
    Vinergy -->|"Kết quả liên kết đối tác mô phỏng"| Driver

    Vinergy -->|"Yêu cầu OAuth PKCE & mã ủy quyền"| Google
    Google -->|"Mã xác thực & id_token (OIDC)"| Vinergy
    Vinergy -->|"Yêu cầu quyền định vị"| Geo
    Geo -->|"Tọa độ GPS trình duyệt"| Vinergy
    Vinergy -->|"Yêu cầu tile bản đồ & URL chỉ đường"| Maps
    Maps -->|"Bản đồ nền (basemap tiles)"| Vinergy
    Vinergy -->|"Prompt, tin nhắn, schema và kết quả đã lọc"| LLM
    LLM -->|"Đề xuất gọi công cụ & lời dẫn AI"| Vinergy
```

### 5.2. DFD Level 1 — Phân rã nghiệp vụ (6 tiến trình & 6 kho dữ liệu)

[`diagrams/dfd_level1.drawio`](./diagrams/dfd_level1.drawio)

| Tiến trình | Chức năng | Kho dữ liệu chính |
| --- | --- | --- |
| `1.0` | Quản lý xác thực và phiên (Google OAuth 2.0 PKCE/OIDC & tài khoản demo) | `D1` Người dùng & Phiên (`app_user`, `auth_identity`, `user_session`, `auth_rate_window`), `D6` (đọc `partner_links` khi `/auth/me` & callback) |
| `2.0` | Tìm kiếm và tra cứu trạm (Haversine, lọc, xếp hạng, `booking_eligible`) | `D2` Thông tin trạm, `D3` Tồn kho pin |
| `3.0` | Tạo bản nháp và xác nhận đặt pin nguyên tử (`quantity = 1`, idempotency & đối soát hết hạn khi replay) | `D1`, `D2`, `D3`, `D4` Bản nháp đặt pin, `D5` Đơn đặt pin & Idempotency (`reservation`, `idempotency_record`), trao đổi hai chiều với `2.0` (nhánh `nearest`) |
| `4.0` | Quản lý, hủy và xử lý đơn hết hạn (`BR-09`, hoàn pin đúng 1 lần) | `D1`, `D2` (`store.py` JOIN `station`), `D3` (khóa & hoàn tồn kho pin), `D4` (`store.py` JOIN `reservation_draft`), `D5` (`reservation`; view `v_reservation_detail` có trong migration `001` cho mục đích tra cứu schema, runtime đọc trực tiếp bảng qua `store.py`) |
| `5.0` | Xử lý hội thoại AI & gọi công cụ trong allowlist (tái sử dụng `2.0` & `3.0`) | `D1` (thông tin phiên), trao đổi dữ liệu hai chiều với `2.0` và `3.0` |
| `6.0` | Quản lý liên kết đối tác mô phỏng (`GREENSM`/`GRAB`/`BE`) | `D1` (đọc phiên & ghi `auth_rate_window`), `D6` Liên kết đối tác (`driver_partner_link`) |

> **Lưu ý kho dữ liệu `D2` (chỉ đọc ở runtime):** Danh mục 18 trạm mẫu và cổng sạc trong `D2` được nạp/đặt lại ngoại tuyến trước phiên chạy bằng công cụ `Seed/Reset CLI` (`scripts/demo_database.py`, `FR-13`); đồ án không bao gồm nghiệp vụ quản trị CRUD trạm trong thời gian chạy nên `D2` chỉ có luồng đọc ra ở DFD Level 1.

```mermaid
flowchart LR
    Driver["Tài xế / Người dùng"]
    Google["Google OAuth 2.0"]
    Geo["Browser Geolocation"]
    Maps["Dịch vụ bản đồ (OpenFreeMap / Google Maps)"]
    LLM["Gemini"]

    P1(["1.0 Quản lý xác thực & phiên"])
    P2(["2.0 Tìm kiếm & tra cứu trạm"])
    P3(["3.0 Tạo bản nháp & xác nhận đặt pin"])
    P4(["4.0 Quản lý, hủy & xử lý hết hạn"])
    P5(["5.0 Xử lý hội thoại AI"])
    P6(["6.0 Quản lý liên kết đối tác"])

    D1[("D1 | Người dùng & Phiên")]
    D2[("D2 | Thông tin trạm")]
    D3[("D3 | Tồn kho pin")]
    D4[("D4 | Bản nháp đặt pin")]
    D5[("D5 | Đơn đặt pin & Idempotency")]
    D6[("D6 | Liên kết đối tác")]

    Driver -->|"Yêu cầu đăng nhập / đăng xuất"| P1
    P1 -->|"Cookie phiên & CSRF token"| Driver
    P1 -->|"Yêu cầu OAuth PKCE & mã ủy quyền"| Google
    Google -->|"Mã xác thực & id_token (OIDC)"| P1
    P1 -->|"Thông tin phiên & danh tính mới / thu hồi"| D1
    D1 -->|"Hồ sơ & trạng thái phiên"| P1
    D6 -->|"Danh sách liên kết đối tác"| P1

    Driver -->|"Tiêu chí tìm trạm & tọa độ"| P2
    P2 -->|"Danh sách, chi tiết trạm & chỉ đường"| Driver
    P2 -->|"Yêu cầu quyền định vị"| Geo
    Geo -->|"Tọa độ GPS trình duyệt"| P2
    P2 -->|"Yêu cầu tile bản đồ & URL chỉ đường"| Maps
    Maps -->|"Bản đồ nền (basemap tiles)"| P2
    D2 -->|"Danh mục trạm & cổng sạc"| P2
    D3 -->|"Số pin khả dụng"| P2

    Driver -->|"Yêu cầu nháp & xác nhận đặt pin"| P3
    P3 -->|"Bản nháp & đơn đặt pin đã xác nhận"| Driver
    D1 -->|"Dữ liệu phiên người dùng"| P3
    D2 -->|"Thông tin trạm & nhóm pin"| P3
    P3 -->|"Yêu cầu tìm trạm gần nhất"| P2
    P2 -->|"Trạm đổi pin đủ điều kiện gần nhất"| P3
    D3 -->|"Tồn kho pin hiện tại"| P3
    P3 -->|"−1 đơn mới, +1 nếu replay làm đơn hết hạn"| D3
    P3 -->|"Bản nháp đặt pin mới"| D4
    D4 -->|"Dữ liệu bản nháp"| P3
    P3 -->|"Đơn đặt pin ACTIVE & bản ghi idempotency (hoặc EXPIRED khi replay quá hạn)"| D5
    D5 -->|"Đơn cũ & bản ghi idempotency"| P3

    Driver -->|"Yêu cầu xem / hủy đơn"| P4
    P4 -->|"Trạng thái đơn (ACTIVE/CANCELLED/EXPIRED)"| Driver
    D1 -->|"Thông tin phiên & chủ sở hữu đơn"| P4
    D2 -->|"Thông tin trạm & tọa độ"| P4
    D3 -->|"Khóa & đọc tồn kho pin"| P4
    D4 -->|"Dữ liệu bản nháp gắn đơn"| P4
    D5 -->|"Đơn đặt pin của chủ sở hữu"| P4
    P4 -->|"Trạng thái đơn mới (CANCELLED / EXPIRED)"| D5
    P4 -->|"Số lượng pin hoàn lại (+1)"| D3

    Driver -->|"Tin nhắn hội thoại & ngữ cảnh"| P5
    P5 -->|"Phản hồi AI, thẻ trạm / nháp & fallback"| Driver
    D1 -->|"Thông tin phiên hội thoại"| P5
    P5 -->|"Prompt, tin nhắn, schema và kết quả đã lọc"| LLM
    LLM -->|"Đề xuất gọi công cụ & lời dẫn AI"| P5
    P5 -->|"Tiêu chí tìm kiếm, mã trạm"| P2
    P2 -->|"Kết quả tìm kiếm & chi tiết trạm"| P5
    P5 -->|"Yêu cầu tạo / đọc bản nháp (trạm, nhóm pin)"| P3
    P3 -->|"Bản nháp hoặc kết quả từ chối tạo nháp"| P5

    Driver -->|"Thông tin liên kết / hủy đối tác"| P6
    P6 -->|"Kết quả liên kết đối tác mô phỏng"| Driver
    D1 -->|"Dữ liệu phiên người dùng"| P6
    P6 -->|"Cập nhật cửa sổ giới hạn tần suất"| D1
    P6 -->|"Bản ghi liên kết đối tác mới / thu hồi"| D6
    D6 -->|"Danh sách liên kết hoạt động"| P6
```

---

## 6. Activity Diagrams (UML 2.x)

### 6.1. AD-01 — Tìm kiếm trạm & Đồng bộ bản đồ (`UC-01`)

[`diagrams/activity_ad01_search.drawio`](./diagrams/activity_ad01_search.drawio)

Sơ đồ Draw.io ([`activity_ad01_search.drawio`](./diagrams/activity_ad01_search.drawio)) trình bày đầy đủ 3 swimlane (**Tài xế**, **Frontend**, **Backend**) theo chuẩn UML 2.x; khối Mermaid dưới đây tóm lược luồng xử lý trong Markdown.

```mermaid
flowchart TD
    S((Bắt đầu)) --> Open["Mở trang tìm trạm"]
    Open --> Default["Tự tìm theo DEFAULT_FORM<br/>LOC-01 · SWAPPING · FAM_A · 2 km · only_open=true"]
    Default --> MSearch{" "}
    Change{"Cách thay đổi tiêu chí?"} -->|"GPS"| GPS{"Browser Geolocation trả tọa độ?"}
    Change -->|"Mẫu / nhập tay"| MMan{" "}
    Change -->|"Chỉ đổi bộ lọc"| MCri{" "}
    GPS -->|"Lỗi / từ chối"| MMan
    MMan --> Manual["Chọn mẫu LOC-01..03 hoặc nhập tay"] --> MCri
    GPS -->|"Có"| MCri
    MCri --> Criteria["Dùng bộ lọc hiện tại hoặc chỉnh dịch vụ, nhóm pin, bán kính và lọc mở cửa"] --> MSearch
    MSearch --> Validate{"Dữ liệu trên form hợp lệ?"}
    Validate -->|"Không"| M400{" "}
    Validate -->|"Có"| API["GET /api/v1/stations"] --> ApiValid{"Tham số API hợp lệ?"}
    ApiValid -->|"400"| M400
    M400 --> Fix["Chỉ ra trường cần sửa"] --> MCri
    ApiValid -->|"Hợp lệ"| Compute["Tính Haversine, lọc, xếp hạng và tính booking_eligible"] --> ApiOk{"Truy vấn thành công?"}
    ApiOk -->|"5xx / Timeout"| Err5xx["Báo lỗi dịch vụ & nút Thử lại"] --> Retry5xx{"Người dùng chọn Thử lại?"}
    Retry5xx -->|"Có"| MSearch
    Retry5xx -->|"Không"| E((Kết thúc))
    ApiOk -->|"200 OK"| Fork["━━ Fork: Đồng bộ danh sách và bản đồ ━━"]
    Fork --> List["Hiện danh sách xếp hạng hoặc thông báo không có kết quả"]
    Fork --> MapOk{"MapLibre GL tải được bản đồ OpenFreeMap?"}
    MapOk -->|"Có"| Draw["Đồng bộ marker theo station_id"]
    MapOk -->|"Lỗi tile"| MapFB["Giữ danh sách và hiện nút Tải lại bản đồ"]
    Draw --> MergeMap{" "}
    MapFB --> MergeMap
    List --> Join["━━ Join hai nhánh ━━"]
    MergeMap --> Join
    Join --> Detail{"Thao tác tiếp theo?"}
    Detail -->|"Đổi vị trí / bộ lọc"| Change
    Detail -->|"Kết thúc"| E
    Detail -->|"Chọn trạm"| Drawer["GET /api/v1/stations/:id → DetailDrawer"]
    Drawer --> OpenDir{"Mở chỉ đường Google Maps?"}
    OpenDir -->|"Không"| E
    OpenDir -->|"Có"| GMaps["Mở Google Maps URL ở tab mới"] --> E
    style Fork fill:#0F172A,stroke:#0F172A,color:#FFFFFF
    style Join fill:#0F172A,stroke:#0F172A,color:#FFFFFF
```

### 6.2. AD-02 — Đặt giữ 1 pin, Idempotency Replay, Xác nhận nguyên tử, Hủy & Hết hạn (`UC-02` / `UC-03`)

[`diagrams/activity_ad02_reservation.drawio`](./diagrams/activity_ad02_reservation.drawio)

Các ví dụ dùng mặc định của [ReservationSettings](../../backend/app/reservations/config.py). Nháp có hiệu lực 5 phút từ lúc tạo (`DRAFT_TTL_MINUTES`), đơn giữ pin 15 phút từ khi xác nhận thành công (`RESERVATION_HOLD_MINUTES`). Worker quét mỗi 30 giây (`EXPIRY_SWEEP_INTERVAL_SECONDS`) khi được bật và có PostgreSQL.

Sơ đồ Draw.io ([`activity_ad02_reservation.drawio`](./diagrams/activity_ad02_reservation.drawio)) chia đầy đủ 4 swimlane (**Tài xế**, **Frontend**, **Backend**, **Database**); khối Mermaid dưới đây trình bày dạng luồng tóm lược để đọc nhanh trong Markdown, phản ánh đúng thứ tự thực thi trong [ReservationService.confirm()](../../backend/app/reservations/service.py#L180): lấy advisory lock (`409 REQUEST_IN_PROGRESS` kèm `Retry-After` → chờ và cho phép đối soát lại bằng cùng khóa `K` và payload) → kiểm tra `idempotency_record` trước khi kiểm tra nháp (`409 IDEMPOTENCY_KEY_REUSED` hoặc `200` trạng thái hiện tại `ACTIVE`/`CANCELLED`/`EXPIRED`) → khóa nháp/trạm/kho rồi đọc `Clock.now()` (D-06) mới kiểm tra hết hạn nháp → trừ tồn kho nguyên tử (`409 STATION_NOT_ELIGIBLE` với reason `OUT_OF_STOCK` nếu hết pin) → nhánh đối soát mạng (`UNKNOWN_OUTCOME`) gửi lại đúng khóa `K`.

```mermaid
flowchart TD
    S((Bắt đầu)) --> Req["POST /api/v1/reservation-drafts"]
    Req --> D1{"Phiên và CSRF hợp lệ?"}
    D1 -->|"Không (401/403)"| ErrAuth["Nhắc đăng nhập / làm mới phiên"] --> E((Kết thúc))
    D1 -->|"Có"| D2{"Chọn trạm trong REPEATABLE READ"}
    D2 -->|"station_id"| D3{"Trạm tồn tại và đủ điều kiện?"}
    D3 -->|"Không tìm thấy"| NotFound["404 STATION_NOT_FOUND"] --> E
    D3 -->|"Không đủ điều kiện"| ErrElig["409 STATION_NOT_ELIGIBLE kèm lý do"] --> E
    D2 -->|"nearest"| Near{"Có trạm đổi pin đủ điều kiện trong phạm vi?"}
    Near -->|"Không"| NoneFound["409 NO_ELIGIBLE_STATION"] --> E
    Near -->|"Chọn trạm gần nhất đủ điều kiện"| MDraft{" "}
    D3 -->|"Có"| MDraft
    MDraft --> Draft["Khóa các dòng tham chiếu → đọc giờ → INSERT reservation_draft<br/>TTL 5 phút, chưa trừ kho"]
    Draft --> D4{"Người dùng xác nhận đặt 1 pin?"}
    D4 -->|"Hủy / Đóng"| Abandon["Bỏ bản nháp (0 đổi kho)"] --> E
    D4 -->|"Xác nhận"| MConf{" "}
    MConf --> Confirm["POST /reservations (Idempotency-Key K)"] --> ConfAuth{"Phiên, CSRF & đầu vào hợp lệ?"}
    ConfAuth -->|"Không (401/403/400/415)"| ErrConfAuth["Nhắc đăng nhập/làm mới phiên hoặc báo lỗi đầu vào"] --> E
    ConfAuth -->|"Hợp lệ"| AdvLock["Yêu cầu Advisory Lock (user, K)"] --> D5{"Lấy được advisory lock?"}
    D5 -->|"Timeout (409 REQUEST_IN_PROGRESS)"| InProg["Hiển thị trạng thái đang xử lý & chờ theo Retry-After"] --> MRec{" "}
    MRec --> AskRec{"Người dùng chọn đối soát?"}
    AskRec -->|"Có"| Reconcile["Gửi lại cùng Idempotency-Key K và payload"] --> MConf
    AskRec -->|"Để sau"| KeepPending["Giữ yêu cầu đang chờ đối soát"] --> E
    D5 -->|"Đã khóa"| D6{"Khóa K đã tồn tại?"}
    D6 -->|"Có (Replay)"| D7{"Payload (request_hash) trùng khớp?"}
    D7 -->|"Không (409 IDEMPOTENCY_KEY_REUSED)"| MErrConf{" "}
    MErrConf --> ErrConf["Báo lỗi từ chối xác nhận (404 / 409)"] --> E
    D7 -->|"Trùng khớp"| Replay["Khóa đơn cũ, đối soát hết hạn nếu đến hạn → 200 (ACTIVE/CANCELLED/EXPIRED)"] --> MNet{" "}
    D6 -->|"Không (Khóa K mới)"| LockDraft["SELECT reservation_draft FOR UPDATE"]
    LockDraft --> DraftValid{"Nháp tồn tại, chưa dùng & khớp nội dung?"}
    DraftValid -->|"404 DRAFT_NOT_FOUND / 409 DRAFT_ALREADY_USED hoặc DRAFT_STALE (CONTENT_MISMATCH)"| MRoll{" "}
    DraftValid -->|"Hợp lệ"| LockSt["SELECT station FOR SHARE & station_battery_stock FOR UPDATE"]
    LockSt --> ClockNow["Đọc Clock.now() sau lần chờ khóa cuối (D-06)"]
    ClockNow --> D8{"Còn hạn bản nháp (now < draft_expires_at)?"}
    D8 -->|"Hết hạn (409 DRAFT_STALE)"| MRoll
    D8 -->|"Còn hạn"| Eligible{"booking_eligibility trên dữ liệu đã khóa?"}
    Eligible -->|"Không"| Refused["409 STATION_NOT_ELIGIBLE<br/>CHARGING_ONLY / UNSUPPORTED_FAMILY / STATION_CLOSED<br/>STATION_MAINTENANCE / OUT_OF_STOCK"] --> MRoll
    Eligible -->|"Có"| Dec["UPDATE station_battery_stock −1 WHERE available_batteries ≥ 1"]
    Dec --> D9{"Số dòng cập nhật?"}
    D9 -->|"0 dòng"| Empty["409 STATION_NOT_ELIGIBLE (OUT_OF_STOCK)"] --> MRoll
    MRoll --> Rollback["ROLLBACK"] --> MErrConf
    D9 -->|"1 dòng"| Commit["INSERT reservation (ACTIVE, +15p) & idempotency_record → COMMIT (201)"] --> MNet
    MNet --> Net{"Nhận được phản hồi mạng?"}
    Net -->|"Mất phản hồi (UNKNOWN_OUTCOME)"| MRec
    Net -->|"Nhận 201 / 200 Replay"| ShowOrder["Hiển thị trạng thái đơn (ACTIVE / CANCELLED / EXPIRED)"]
    ShowOrder --> IsActive{"Đơn đang ACTIVE?"}
    IsActive -->|"CANCELLED / EXPIRED"| E
    IsActive -->|"ACTIVE"| D12{"Hủy trước hạn hay đã đến hạn?"}
    D12 -->|"Hủy trước hạn"| Cancel["ACTIVE → CANCELLED"] --> MChg{" "}
    D12 -->|"Đến hạn khi đọc, hủy, replay hoặc quét định kỳ"| Expire["ACTIVE → EXPIRED"] --> MChg
    MChg --> Changed{"UPDATE chuyển trạng thái được 1 dòng?"}
    Changed -->|"Có"| Restore["Hoàn 1 pin trong cùng giao dịch (BR-09)"] --> E
    Changed -->|"Không"| Skip["Không hoàn thêm pin"] --> E
```

### 6.3. AD-03 — Chatbot AI, Gọi công cụ & Fallback biểu mẫu (`UC-04`)

[`diagrams/activity_ad03_chat.drawio`](./diagrams/activity_ad03_chat.drawio)

Sơ đồ Draw.io ([`activity_ad03_chat.drawio`](./diagrams/activity_ad03_chat.drawio)) trình bày đầy đủ 4 swimlane (**Tài xế**, **Frontend**, **Backend**, **LLM Provider**) theo chuẩn UML 2.x; khối Mermaid dưới đây tóm lược luồng xử lý trong Markdown.

Với cấu hình mặc định, một lượt chat chạy tối đa 3 vòng công cụ và xử lý tối đa 6 yêu cầu gọi công cụ trên tất cả các vòng. Lần gọi provider thứ tư vẫn có thể trả lời bằng văn bản. Nếu provider tiếp tục yêu cầu công cụ, backend trả `200` với `fallback=MANUAL_FORM`. [LLMOrchestrator](../../backend/app/llm/orchestrator.py) cũng có thể bật fallback khi phản hồi trống hoặc công cụ trả `INTERNAL_ERROR` hay `TOOL_NOT_ALLOWED`. Tạo nháp thành công sẽ xóa fallback và kết thúc lượt ngay. (Nếu client gửi thêm trường tùy chọn `context.active_draft_id` không tồn tại, `chat_router.py` trả `404 DRAFT_NOT_FOUND`.)

```mermaid
flowchart TD
    S((Bắt đầu)) --> MMsg{" "}
    MMsg --> Msg["POST /api/v1/chat với message và context"]
    Msg --> Guard{"Phiên, CSRF, đầu vào và giới hạn tần suất?"}
    Guard -->|"401"| MLogin{" "}
    MLogin --> Login["onUnauthorized → yêu cầu đăng nhập"] --> E((Kết thúc))
    Guard -->|"403"| Refresh["Cho phép làm mới phiên"] --> MFB{" "}
    Guard -->|"400 / 415 / 404"| InputErr["Báo lỗi đầu vào (tọa độ thô, Content-Type hoặc active_draft_id)"] --> MFB
    Guard -->|"429 / 500 / 503"| MFB
    MFB --> Fallback["ManualFormFallbackCard → thử lại hoặc mở biểu mẫu"] --> E
    Guard -->|"Hợp lệ"| Early{"read_turn_input yêu cầu làm rõ ngay?"}
    Early -->|"Có, bỏ qua LLM"| MCla{" "}
    MCla --> Clarify["Hỏi làm rõ (sửa yêu cầu hoặc bổ sung ngữ cảnh)"] --> MMsg
    Early -->|"Không"| Init["Đọc draft_intent, tạo prompt và cung cấp 3 schema công cụ"] --> MLLM{" "}
    MLLM --> LLM{"Provider trả kết quả?"}
    LLM -->|"429 / 503 / 504"| MFB
    LLM -->|"Có"| HasTool{"Có ToolCall?"}
    HasTool -->|"Không, kể cả sau vòng thứ 3"| Reply["Backend tạo lời đáp dựa trên kết quả và ngữ cảnh"] --> ReplyType{"Phân loại kết quả trả về?"}
    HasTool -->|"Có"| MCap{" "}
    MCap --> Cap{"Còn trong giới hạn mặc định<br/>3 vòng và 6 tool calls mỗi lượt?"}
    Cap -->|"Không"| Limit["200 với fallback=MANUAL_FORM"] --> MFB
    Cap -->|"Có"| Intent{"Yêu cầu tạo nháp khớp draft_intent.allows(args)?"}
    Intent -->|"Không khớp"| Deny["ToolError INVALID_INPUT, không ghi nháp"] --> MFil{" "}
    Intent -->|"Khớp hoặc công cụ khác"| Adapter["ToolAdapter kiểm tra allowlist, schema và bổ sung context"]
    Adapter --> Exec["Tra cứu trạm, tạo nháp hoặc trả ToolError"]
    Exec --> DraftOk{"Tạo nháp thành công?"}
    DraftOk -->|"Có"| ServerReply["draft_ready_reply, fallback=null<br/>Dừng ngay, bỏ qua các lệnh còn lại"] --> MRen{" "}
    DraftOk -->|"Không"| MFil
    MFil --> Filter["Lưu kết quả cho UI, lọc dữ liệu gửi LLM"]
    Filter --> More{"Còn ToolCall trong cùng phản hồi?"}
    More -->|"Có"| MCap
    More -->|"Không, gửi kết quả đã lọc"| MLLM
    ReplyType -->|"200 với MANUAL_FORM"| MFB
    ReplyType -->|"Cần làm rõ"| MCla
    ReplyType -->|"Trả lời / thẻ trạm"| MRen
    MRen --> Render["Hiện câu trả lời và thẻ từ tool_results<br/>Nháp mới thay thế nháp cũ"]
    Render --> UserConf{"Người dùng bấm xác nhận trên thẻ nháp?"}
    UserConf -->|"Không"| E
    UserConf -->|"Có"| SubConfirm[["AD-02 · POST /api/v1/reservations trực tiếp, không qua LLM"]]
    SubConfirm --> ConfRes{"Kết quả xác nhận?"}
    ConfRes -->|"201 / 200"| CardOk["confirmed · Hiện reservation_id thật"] --> E
    ConfRes -->|"401"| MLogin
    ConfRes -->|"403"| CardCsrf["csrf · Làm mới phiên"] --> E
    ConfRes -->|"409 DRAFT_STALE"| CardExp["expired · Nháp hết hạn hoặc sai nội dung, cần tạo lại"] --> E
    ConfRes -->|"REQUEST_IN_PROGRESS, mất mạng hoặc phản hồi chưa rõ"| CardUnk["unknown · Đối soát cùng khóa và payload"] --> E
    ConfRes -->|"400 INVALID_INPUT / 404 DRAFT_NOT_FOUND / 409 xác định khác"| CardRej["rejected · Hiển thị lý do"] --> E
```

---

## 7. UML Component Diagram

[`diagrams/component.drawio`](./diagrams/component.drawio)

> Giữ nguyên [architecture.md §2](../architecture/architecture.md#2-sơ-đồ-thành-phần) làm **Architecture Overview**; sơ đồ này chuẩn hóa ký pháp UML 2.x (Component, Provided/Required Interface, Realization và Dependency).

```mermaid
flowchart LR
    subgraph FE["«subsystem» Frontend Web App"]
        FE_UI["«component» Auth / Discovery / Order / Chat UI"]
        FE_Map["«component» MapLibre Adapter"]
        FE_API["«component» API Client Layer"]
        FE_UI -. "«use»" .-> FE_Map
        FE_UI -. "«use»" .-> FE_API
    end

    IF_REST(["«interface» IRestApi (/api/v1/*)"])
    FE_API -. "«use»" .-> IF_REST

    subgraph BE["«subsystem» Backend Modular Monolith"]
        HTTP["«component» FastAPI HTTP Layer"]
        Auth["«component» Auth & Session"]
        Station["«component» StationService"]
        Reserve["«component» ReservationService"]
        Worker["«component» ExpiryWorker (30s)"]
        Orch["«component» LLMOrchestrator & ToolAdapter"]
        Clock["«component» Clock (UTC)"]
        Store["«component» PostgreSQL Data Access (psycopg)"]

        IF_Repo(["«interface» StationRepository"])
        SqlRepo["«component» SqlStationRepository"]
        MemRepo["«component» InMemoryStationRepository"]

        IF_LLM(["«interface» BaseLLMProvider"])
        GGLLM["«component» GoogleGenAIProvider"]
        MockLLM["«component» MockLLMProvider"]

        HTTP -. "«realize»" .-> IF_REST
        HTTP -. "«use»" .-> Auth
        HTTP -. "«use»" .-> Station
        HTTP -. "«use»" .-> Reserve
        HTTP -. "«use»" .-> Orch
        Worker -. "«use»" .-> Reserve
        Reserve -. "«use»" .-> Station
        Orch -. "«use»" .-> Station
        Orch -. "«use» create_draft" .-> Reserve
        Station -. "«use»" .-> IF_Repo
        SqlRepo -. "«realize»" .-> IF_Repo
        MemRepo -. "«realize»" .-> IF_Repo
        Orch -. "«use»" .-> IF_LLM
        GGLLM -. "«realize»" .-> IF_LLM
        MockLLM -. "«realize»" .-> IF_LLM
        Auth -. "«use»" .-> Clock
        Reserve -. "«use»" .-> Clock
        Auth -. "«use»" .-> Store
        Reserve -. "«use»" .-> Store
    end

    PG["«component / database» PostgreSQL 18"]
    ExtGG["«component» Google OAuth 2.0"]
    ExtGem["«component» Gemini API"]
    ExtOFM["«component» OpenFreeMap (Liberty Tiles)"]
    ExtGMaps["«component» Google Maps URL"]

    FE_Map -. "«use» Style Tiles" .-> ExtOFM
    FE_UI -. "«use» Directions URL (DetailDrawer, StationChatCards, DraftConfirmChatCard, ReservationResultModal, OrderDetailPanel)" .-> ExtGMaps
    Auth -. "«use»" .-> ExtGG
    GGLLM -. "«use»" .-> ExtGem
    SqlRepo -. "«use»" .-> PG
    Store -. "«use»" .-> PG
```

---

## 8. UML Deployment Diagram

[`diagrams/deployment.drawio`](./diagrams/deployment.drawio)

| Node | Môi trường / Thành phần triển khai | Ghi chú vận hành |
| --- | --- | --- |
| **1. Client Device** | Web Browser: React 18 SPA, PWA Service Worker (`registerSw.js`), MapLibre GL JS + `@turf/circle`, Browser Geolocation | Không chứa bí mật server (`NFR-03`) |
| **2A. Vercel Platform (Production)** | Vercel Edge CDN (`frontend/dist`) + Vercel Serverless Runtime (`FastAPI app.main:app`, `backend/app/llm/assets/`). | Chạy theo HTTP request (stateless), đối soát đơn quá hạn khi đọc, hủy hoặc gửi lại yêu cầu xác nhận. Việc giải phóng tự động các lượt giữ không có truy cập cần tác vụ quét định kỳ độc lập; khả năng đáp ứng đầy đủ `BR-09` trên môi trường production chưa được xác minh. |
| **2B. Local / Long-lived Host (Dev / Demo / E2E)** | Uvicorn ASGI, mock LLM trong tiến trình, Seed/Reset CLI (`scripts/demo_database.py`). | Thiếu `DATABASE_URL` thì SQLite in-memory chỉ phục vụ tra cứu trạm. Đặt pin cần PostgreSQL. `ExpiryWorker` chạy trong `lifespan()` khi có PostgreSQL và bật `EXPIRY_WORKER_ENABLED`, mặc định quét mỗi 30 giây. |
| **3. Database Server** | PostgreSQL 18 (Migrations `001`–`004`: trạm, tồn kho, phiên, bản nháp, đơn, idempotency, OAuth, đối tác, rate window) | ACID, khóa dòng & advisory lock |
| **4. External Authentication** | Google OAuth 2.0 / OIDC (Authorization Code + PKCE, JWKS) | Xác thực danh tính phía server |
| **5. External AI Service** | Gemini API với function calling | Nhận prompt, tin nhắn, 3 schema công cụ và kết quả đã lọc. Backend giữ lại `user_id`, tọa độ và khoảng cách chính xác. |
| **6. External Map Service** | OpenFreeMap (Liberty style tiles) & Google Maps URL (`destination=lat,lng`) | Tài nguyên bản đồ công khai |

```mermaid
flowchart LR
    subgraph N1["«device» Client Device"]
        Browser["Web Browser: React 18 SPA + PWA + MapLibre GL"]
    end

    subgraph N2A["«cloud» Vercel Platform (Production)"]
        ProdCDN["Vercel Edge / CDN (frontend/dist)"]
        ProdSLS["Vercel Serverless (FastAPI app.main:app)<br/>Đối soát hết hạn khi đọc/hủy/replay (stateless; quét nền cần worker riêng)"]
    end

    subgraph N2B["«device» Local / Long-lived Host (Dev / Demo / E2E)"]
        LocalSrv["Uvicorn ASGI và mock LLM nội bộ<br/>SQLite chỉ tra cứu khi thiếu DATABASE_URL<br/>Worker tùy chọn với PostgreSQL · Seed/Reset CLI"]
    end

    subgraph N3["«device» Database Server"]
        PG[("PostgreSQL 18<br/>Migrations 001–004")]
    end

    N4["«external» Google OAuth 2.0 / OIDC"]
    N5["«external» LLM Provider (Gemini API)"]
    N6["«external» OpenFreeMap & Google Maps URL"]

    Browser ---|"HTTPS Static (Prod)"| ProdCDN
    Browser ---|"HTTPS /api/v1/* + Cookie + CSRF (Prod)"| ProdSLS
    Browser -.-|"HTTP localhost (Dev / Demo)"| LocalSrv
    Browser ---|"HTTPS Tiles & Maps URL"| N6
    ProdSLS ---|"TLS / psycopg SQL"| PG
    LocalSrv -.-|"SQL / Expiry Worker 30s"| PG
    ProdSLS ---|"HTTPS OAuth PKCE"| N4
    LocalSrv -.-|"HTTPS OAuth (Dev)"| N4
    ProdSLS ---|"HTTPS Function Calling"| N5
    LocalSrv -.-|"HTTPS khi dùng Gemini"| N5
```

---

## 9. Phụ lục — Sơ đồ ER đầy đủ (Migration `001`–`004`)

Bổ sung 3 bảng mới (`AUTH_IDENTITY`, `DRIVER_PARTNER_LINK`, `AUTH_RATE_WINDOW`) và bảng vị trí mẫu (`DEMO_ORIGIN`) so với bản ERD Sprint 2 ở [Reservation_Design.md §5.2](./Reservation_Design.md#52-sơ-đồ-er-v2-phần-đặt-pin).

**Ràng buộc duy nhất theo SQL**

- `auth_identity` áp dụng `UNIQUE(provider, provider_sub)`. `reservation` áp dụng `UNIQUE(draft_id)`.
- `idempotency_record` áp dụng `UNIQUE(operation, reservation_id)` bên cạnh khóa chính.
- `driver_partner_link` chỉ yêu cầu duy nhất theo `(user_id, partner_code)` và `(partner_code, external_driver_id)` với các dòng có `revoked_at IS NULL`.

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
        uuid draft_id UK, FK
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

---

## 10. Phụ lục bổ sung — Quản lý tiến độ (CPM) & Kỹ thuật thiết kế kiểm thử (CFG, Decision Table)

Phần này bổ sung 3 kỹ thuật phân tích cốt lõi của môn Công nghệ phần mềm, đối chiếu trực tiếp với kế hoạch WBS [Vinergy_Detail_Plan.pdf](../plans/Vinergy_Detail_Plan.pdf) và mã nguồn thực thi.

### 10.1. Activity Graph & Critical Path Method (CPM) — Sprint 2 (W12–W13, 14 ngày lịch D15–D28)

Sprint 2 có rủi ro kỹ thuật cao nhất (tranh chấp viên pin cuối, idempotency, hủy/hết hạn). Để áp dụng công thức CPM chuẩn (Finish-to-Start, tính theo ngày lịch kể từ đầu D15 = ngày 0), mạng Activity-on-Node (AoN) dưới đây lấy trực tiếp danh mục WBS Sprint 2 từ [Vinergy_Detail_Plan.pdf](../plans/Vinergy_Detail_Plan.pdf); trong đó `2.1.3` (tổng 10 ngày) tách phần chốt contract nháp 3 ngày đầu vào mốc `2.1.1` và phần hoàn thiện spec/ERD 7 ngày sau vào `T4`, `2.1.2` (`T3`, lịch gốc D16–D18) được chuẩn hóa về `ES = 0` trong mạng FS không phụ thuộc trước (không ảnh hưởng đường găng 14 ngày do có `Slack = 3`), còn `2.3.2` tách phần soạn kịch bản song song (`2.3.1`) với cổng chạy kiểm thử tích hợp cuối (`T10`, 1 ngày D27 sau khi `2.2.5` tích hợp xong D26).

| Mã | WBS & Nhiệm vụ | Phụ trách | Thời lượng (ngày) | Phụ thuộc trước (FS) | ES | EF | LS | LF | Slack (`LS−ES`) | Đường găng? |
| --- | --- | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | --- |
| `T1` | `2.1.1` Chốt quy tắc đặt pin & Contract nháp v2 | M1 / M4 | 3 | — | 0 | 3 | 0 | 3 | **0** | **Có** |
| `T2` | `2.3.1` Chuẩn bị fixture & kịch bản lỗi | M7 | 4 | — | 0 | 4 | 8 | 12 | 8 | Không |
| `T3` | `2.1.2` Thiết kế UI xác nhận, đơn & hủy | M3 | 3 | — | 0 | 3 | 3 | 6 | 3 | Không |
| `T4` | `2.1.3` Hoàn thiện thiết kế trạng thái, ERD & API v2 | M4 | 7 | `T1` | 3 | 10 | 6 | 13 | 3 | Không |
| `T5` | `2.2.1` Triển khai tạo đơn nguyên tử (`confirm`) | M4 | 5 | `T1` | 3 | 8 | 3 | 8 | **0** | **Có** |
| `T6` | `2.2.2` Xây dựng form đặt pin & màn hình xác nhận | M3 | 6 | `T3` | 3 | 9 | 6 | 12 | 3 | Không |
| `T7` | `2.2.3` Bảo mật phiên, quyền sở hữu & Idempotency | M2 | 6 | `T1` | 3 | 9 | 6 | 12 | 3 | Không |
| `T8` | `2.2.4` UI danh sách, chi tiết & hủy đơn | M5 | 4 | `T5` | 8 | 12 | 9 | 13 | 1 | Cận găng |
| `T9` | `2.2.5` API hủy đơn, Expiry Worker & hoàn pin | M6 | 4 | `T5` | 8 | 12 | 8 | 12 | **0** | **Có** |
| `T10` | `2.3.2` Chạy chốt kiểm thử đồng thời, retry & E2E | M7 | 1 | `T2, T6, T7, T9` | 12 | 13 | 12 | 13 | **0** | **Có** |
| `T11` | `2.3.3` Cập nhật tài liệu & chủ trì Review Sprint 2 | M1 | 1 | `T4, T8, T10` | 13 | 14 | 13 | 14 | **0** | **Có** |

- **Đường găng (Critical Path, `Slack = 0`):** **`T1 (2.1.1) → T5 (2.2.1) → T9 (2.2.5) → T10 (2.3.2) → T11 (2.3.3)`** với tổng thời gian **14 ngày** (`3 + 5 + 4 + 1 + 1 = 14`).
- **Nhánh cận găng (`Slack = 1 ngày`):** `T1 → T5 → T8 (2.2.4) → T11`.
- **Ý nghĩa quản trị thực tế:** Vì chuỗi `2.2.1 → 2.2.5` nằm trực tiếp trên đường găng, nhóm đã chuyển 2 SP phần hủy đơn & expiry worker từ `2.2.1` (M4) sang `2.2.5` (M6) để giảm nghẽn cổ chai (xem [team-working-process.md §5](../plans/team-working-process.md#5-quy-trình-quản-lý-cấu-hình-kiểm-soát-chất-lượng--thay-đổi)).

```mermaid
flowchart LR
    START((Start)) --> T1["T1: 2.1.1 (3d)<br/>ES=0 EF=3 | Slack=0"]
    START --> T2["T2: 2.3.1 (4d)<br/>ES=0 EF=4 | Slack=8"]
    START --> T3["T3: 2.1.2 (3d)<br/>ES=0 EF=3 | Slack=3"]

    T1 --> T4["T4: 2.1.3 (7d)<br/>ES=3 EF=10 | Slack=3"]
    T1 ==> T5["T5: 2.2.1 (5d)<br/>ES=3 EF=8 | Slack=0"]
    T1 --> T7["T7: 2.2.3 (6d)<br/>ES=3 EF=9 | Slack=3"]
    T3 --> T6["T6: 2.2.2 (6d)<br/>ES=3 EF=9 | Slack=3"]

    T5 --> T8["T8: 2.2.4 (4d)<br/>ES=8 EF=12 | Slack=1"]
    T5 ==> T9["T9: 2.2.5 (4d)<br/>ES=8 EF=12 | Slack=0"]

    T2 --> T10["T10: 2.3.2 (1d chốt)<br/>ES=12 EF=13 | Slack=0"]
    T6 --> T10
    T7 --> T10
    T9 ==> T10

    T4 --> T11["T11: 2.3.3 (1d)<br/>ES=13 EF=14 | Slack=0"]
    T8 --> T11
    T10 ==> T11
    T11 ==> FINISH((End: 14d))

    style T1 fill:#FEE2E2,stroke:#DC2626,stroke-width:2.5px
    style T5 fill:#FEE2E2,stroke:#DC2626,stroke-width:2.5px
    style T9 fill:#FEE2E2,stroke:#DC2626,stroke-width:2.5px
    style T10 fill:#FEE2E2,stroke:#DC2626,stroke-width:2.5px
    style T11 fill:#FEE2E2,stroke:#DC2626,stroke-width:2.5px
```

---

### 10.2. Control Flow Graph (CFG) & Độ phức tạp Cyclomatic — `booking_eligibility()`

Đối tượng phân tích hộp trắng là hàm quy tắc lõi [`booking_eligibility(station, family_code)`](../../backend/app/stations/domain.py#L64-L80) (dùng chung cho tìm kiếm, chi tiết trạm, tạo nháp và xác nhận đơn):

```mermaid
flowchart TD
    N1{"N1: 'SWAPPING' not in station.services?"}
    N2["N2: return (False, 'CHARGING_ONLY')"]
    N3{"N3: family_code not in supported_families?"}
    N4["N4: return (False, 'UNSUPPORTED_FAMILY')"]
    N5{"N5: opening_status == 'CLOSED'?"}
    N6["N6: return (False, 'STATION_CLOSED')"]
    N7{"N7: opening_status == 'MAINTENANCE'?"}
    N8["N8: return (False, 'STATION_MAINTENANCE')"]
    N9{"N9: available_batteries < 1?"}
    N10["N10: return (False, 'OUT_OF_STOCK')"]
    N11["N11: return (True, None)"]
    N12((N12: Exit))

    N1 -->|True| N2 --> N12
    N1 -->|False| N3
    N3 -->|True| N4 --> N12
    N3 -->|False| N5
    N5 -->|True| N6 --> N12
    N5 -->|False| N7
    N7 -->|True| N8 --> N12
    N7 -->|False| N9
    N9 -->|True| N10 --> N12
    N9 -->|False| N11 --> N12
```

**Tính độ phức tạp Cyclomatic (McCabe) $V(G)$ theo đủ 3 công thức:**
- Số đỉnh $N = 12$ (`N1`–`N12`), số cạnh $E = 16$, số nút điều kiện nhị phân $P = 5$ (`N1, N3, N5, N7, N9`):
  - $V(G) = E - N + 2 = 16 - 12 + 2 = \mathbf{6}$
  - $V(G) = P + 1 = 5 + 1 = \mathbf{6}$
  - Số miền phẳng (Regions) $= 5$ miền kín $+ 1$ miền ngoài $= \mathbf{6}$

**Tập 6 đường đi cơ sở độc lập tuyến tính (Basis Path Set — phủ 100% nhánh & câu lệnh):**

| Đường đi | Chuỗi nút | Kết quả trả về | Ví dụ nghiệm thu đối chiếu |
| --- | --- | --- | --- |
| `Path 1` | `N1 → N2 → N12` | `(False, "CHARGING_ONLY")` | `AE-10a` (trạm chỉ sạc) |
| `Path 2` | `N1 → N3 → N4 → N12` | `(False, "UNSUPPORTED_FAMILY")` | `AE-10a` (sai nhóm pin) |
| `Path 3` | `N1 → N3 → N5 → N6 → N12` | `(False, "STATION_CLOSED")` | `AE-10a` (trạm đóng cửa) |
| `Path 4` | `N1 → N3 → N5 → N7 → N8 → N12` | `(False, "STATION_MAINTENANCE")` | `AE-10a` (trạm bảo trì) |
| `Path 5` | `N1 → N3 → N5 → N7 → N9 → N10 → N12` | `(False, "OUT_OF_STOCK")` | `AE-10a` (tồn kho = 0) |
| `Path 6` | `N1 → N3 → N5 → N7 → N9 → N11 → N12` | `(True, None)` | `AE-08` / `AE-19` (đủ điều kiện) |

---

### 10.3. Decision Table (Kỹ thuật thiết kế kiểm thử hộp đen)

#### A. Bảng quyết định rút gọn cho `booking_eligibility()` (24 tổ hợp lý thuyết, 15 tổ hợp khả thi)

`Y` là đúng, `N` là sai, `-` là điều kiện không ảnh hưởng đến luật đã khớp. Tích `2 × 2 × 3 × 2` cho 24 tổ hợp lý thuyết. Theo [Station](../../backend/app/stations/domain.py), nếu C4 đúng thì nhóm pin có trong kho, nên cả C1 và C2 đều đúng. Loại 9 tổ hợp mâu thuẫn này còn 15 tổ hợp khả thi.

| Điều kiện / Hành động | `R1` | `R2` | `R3` | `R4` | `R5` | `R6` |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| **C1:** Trạm có dịch vụ `SWAPPING` | `N` | `Y` | `Y` | `Y` | `Y` | `Y` |
| **C2:** Trạm hỗ trợ `family_code` | `-` | `N` | `Y` | `Y` | `Y` | `Y` |
| **C3:** Trạng thái `opening_status` | `-` | `-` | `CLOSED` | `MAINTENANCE` | `OPEN` | `OPEN` |
| **C4:** `available_batteries >= 1` | `-` | `-` | `-` | `-` | `N` | `Y` |
| **Số tổ hợp lý thuyết** | `12` | `6` | `2` | `2` | `1` | `1` |
| **Số tổ hợp khả thi** | `6` | `3` | `2` | `2` | `1` | `1` |
| **A1:** `booking_eligible` | `False` | `False` | `False` | `False` | `False` | `True` |
| **A2:** `ineligibility_reason` | `CHARGING_ONLY` | `UNSUPPORTED_FAMILY` | `STATION_CLOSED` | `STATION_MAINTENANCE` | `OUT_OF_STOCK` | `None` |
| **A3:** HTTP với trạm cụ thể, yêu cầu mới và các kiểm tra khác đều đạt | `409` | `409` | `409` | `409` | `409` | `201` |

#### B. Bảng quyết định cho giao dịch xác nhận đặt pin [`ReservationService.confirm()`](../../backend/app/reservations/service.py#L180)

| Điều kiện / Hành động | `R1` | `R2` | `R3` | `R4` | `R5` | `R6` | `R7` | `R8` | `R9` |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **C1:** Lấy được advisory lock `(user, K)` | `N` | `Y` | `Y` | `Y` | `Y` | `Y` | `Y` | `Y` | `Y` |
| **C2:** `Idempotency-Key K` đã tồn tại | `-` | `Y` | `Y` | `N` | `N` | `N` | `N` | `N` | `N` |
| **C3:** `request_hash` trùng bản ghi cũ | `-` | `N` | `Y` | `-` | `-` | `-` | `-` | `-` | `-` |
| **C4:** Bản nháp tồn tại & thuộc chủ sở hữu | `-` | `-` | `-` | `N` | `Y` | `Y` | `Y` | `Y` | `Y` |
| **C5:** Bản nháp chưa dùng (`!draft_is_used`) | `-` | `-` | `-` | `-` | `N` | `Y` | `Y` | `Y` | `Y` |
| **C6:** Nội dung xác nhận khớp bản nháp | `-` | `-` | `-` | `-` | `-` | `N` | `Y` | `Y` | `Y` |
| **C7:** Còn hạn (`Clock.now() < draft_expires_at`, D-06) | `-` | `-` | `-` | `-` | `-` | `-` | `N` | `Y` | `Y` |
| **C8:** Trạm đủ điều kiện & `UPDATE stock -1` = 1 dòng | `-` | `-` | `-` | `-` | `-` | `-` | `-` | `N` | `Y` |
| **A1:** HTTP Status | `409` | `409` | `200` | `404` | `409` | `409` | `409` | `409` | `201` |
| **A2:** Mã lỗi / Kết quả | `REQUEST_IN_PROGRESS` | `IDEMPOTENCY_KEY_REUSED` | Replay trạng thái hiện tại | `DRAFT_NOT_FOUND` | `DRAFT_ALREADY_USED` | `DRAFT_STALE` (`CONTENT_MISMATCH`) | `DRAFT_STALE` (`DRAFT_EXPIRED`) | `STATION_NOT_ELIGIBLE` (`OUT_OF_STOCK` / ...) | Tạo đơn `ACTIVE` (+15p) |
| **A3:** Thay đổi tồn kho | `0` | `0` | `0` (hoặc `+1` nếu vừa hết hạn) | `0` | `0` | `0` | `0` | `0` | `-1` |
| **Đối chiếu AC** | `AE-11` (concurrent) | `AE-12` | `AE-11` | `AE-14` / AuthZ | `AE-17` | `AE-17` | `AE-09a` / `AE-17` | `AE-10/10a/13` | `AE-10` |
