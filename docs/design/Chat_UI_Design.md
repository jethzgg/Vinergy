# Vinergy — Thiết kế giao diện Chat Cards, Hỏi làm rõ & Xác nhận đặt pin (WBS 3.1.2)

> **Trạng thái:** Draft v1.0 (Sprint 3, Task 3.1.2 — D29–D31)  
> **Phụ trách:** M3 (Phạm Đức Trí) | **Rà soát & tiếp nhận tích hợp:** M1 (3.1.1), M2 (3.2.1), M4 (3.1.4), M5 (3.1.5), M6 (3.1.3), M7 (3.3.1–3.3.2)  
> **Tham chiếu:** [SRS.md](../requirements/SRS.md) (`FR-05`–`FR-12`, `BR-01`–`BR-10`, `NFR-01`–`NFR-05`), [Product_Backlog.md](../requirements/Product_Backlog.md) (`US-301`–`US-304`), [Acceptance_Examples_and_Sample_Data.md](../requirements/Acceptance_Examples_and_Sample_Data.md) (`AE-08`–`AE-21`, `AE-23`), [api_contracts.md](../architecture/api_contracts.md) (§4–§6), [tool_schemas.json](../architecture/tool_schemas.json) (v2.0), [system_prompt_v1.md](../prompts/system_prompt_v1.md) (v1.0), [3.1.1-llm-prompt-and-dialogues.md](../plans/3.1.1-llm-prompt-and-dialogues.md) (`CONV-01`–`CONV-10`), [Reservation_UI_Design.md](./Reservation_UI_Design.md)  
> **Nguyên mẫu tương tác đi kèm:** [`prototypes/chat-cards/`](../../prototypes/chat-cards/) (Vite + React + Tailwind v4, dùng chung hệ design tokens với [`prototypes/station-search/`](../../prototypes/station-search/) và [`prototypes/reservation-flow/`](../../prototypes/reservation-flow/)).

---

## 1. Hợp đồng thiết kế (Design Contract)

Thiết kế WBS `3.1.2` chuẩn hóa toàn bộ giao diện thẻ hội thoại (Chat Cards), luồng hỏi làm rõ ngữ cảnh thiếu, thẻ xác nhận bản nháp đặt 1 pin và cơ chế khôi phục sang biểu mẫu thủ công cho trợ lý Vinergy trong phạm vi **2 ý định giới hạn** (tìm/xem chi tiết trạm và chuẩn bị bản nháp đặt giữ 1 pin đổi).

| Hạng mục | Quy định bắt buộc |
| --- | --- |
| **Nhiệm vụ màn hình** | (1) Hiển thị danh sách và chi tiết trạm sạc/đổi pin trực tiếp từ `tool_results` có cấu trúc; (2) Thu thập minh bạch ngữ cảnh còn thiếu (`location`, `family_code`) hoặc làm rõ yêu cầu vượt quy tắc (`quantity ≠ 1`, đòi đặt cổng sạc, nêu tên hãng xe thực tế); (3) Trình bày thẻ bản nháp đặt **đúng 1 pin** (chưa giữ tồn kho) với thao tác xác nhận nguyên tử do người dùng chủ động bấm; (4) Vô hiệu hóa bản nháp cũ và yêu cầu xác nhận lại khi người dùng đổi lựa chọn; (5) Khôi phục an toàn khi mất phản hồi xác nhận hoặc khi dịch vụ LLM/tool lỗi (`fallback: "MANUAL_FORM"`). |
| **Nguồn sự thật dữ liệu (`FR-10`, `FR-11`, `BR-10`)** | Mọi thẻ trạm (`SearchStationsData`, `StationDetailData`) và thẻ bản nháp (`ReservationDraftData`) **chỉ** render từ mảng `ChatResponse.tool_results` do backend trả về; tuyệt đối không trích xuất/đoán mã trạm, tồn kho, khoảng cách hay mã đơn từ chuỗi văn bản `reply` của LLM. Văn bản `reply` chỉ đóng vai trò lời dẫn hội thoại. |
| **Ranh giới xác nhận (`BR-06`, `BR-07`, `D-01`, `D-02`)** | LLM **không** có công cụ xác nhận đơn. Nút `Xác nhận đặt 1 pin` trên thẻ bản nháp gọi trực tiếp `POST /api/v1/reservations` kèm `X-CSRF-Token`, `Idempotency-Key` (UUID v4 chữ thường) và payload 4 trường `{ draft_id, station_id, family_code, quantity: 1 }` đóng băng từ bản nháp đang xem. Chỉ hiển thị trạng thái đặt thành công khi nhận `reservation_id` UUID thật từ máy chủ (`201 Created` hoặc `200 Idempotent-Replayed`). |
| **Đổi lựa chọn = Xác nhận lại (`D-01`, `CONV-08`)** | Mỗi thẻ bản nháp gắn với một `draft_id` bất biến duy nhất. Khi người dùng yêu cầu đổi trạm, đổi nhóm pin hoặc tạo bản nháp mới trong luồng chat, thẻ bản nháp trước đó chuyển sang trạng thái **`Đã thay bằng bản nháp mới`** (khóa nút xác nhận) và người dùng bắt buộc xác nhận lại trên thẻ bản nháp mới nhất. |
| **Hệ màu ngữ nghĩa & chữ số** | Đồng bộ hoàn toàn với `index.css` của Sprint 1–2: `swap` (emerald `#059669`) cho đổi pin / đủ điều kiện / đơn `ACTIVE`; `charge` (cyan `#0284c7`) cho trạm sạc (chỉ tra cứu & chỉ đường); `warn` (amber `#d97706`) cho trạng thái hỏi làm rõ, hết pin, bản nháp sắp hết hạn và `UNKNOWN_OUTCOME`; `stop` (crimson `#dc2626`) cho từ chối / lỗi xác nhận / lỗi dịch vụ; `slate` cho bề mặt chat và bản nháp đã hết hiệu lực/bị thay thế. Mọi mã trạm, UUID, số lượng, khoảng cách và đồng hồ đếm ngược dùng lớp `.num` (`tabular-nums`, monospace). |
| **Mẫu bị từ chối (Anti-patterns)** | Không suy đoán `FAM_A`/`FAM_B` từ tên hãng xe thực tế (`VinFast`, `Feliz`, `Dat Bike`…); không truyền tọa độ `lat`/`lng` hay `user_id` trong văn bản prompt gửi LLM (`AD-05`, `NFR-04`); không cho sửa số lượng khác `1` trên thẻ bản nháp (`BR-05`); không hiện nút đặt pin trên thẻ trạm chỉ sạc (`BR-02`); không tự ý mở rộng `radius_km` khi `NO_ELIGIBLE_STATION` (`AE-18`); không biến lỗi `503`/`504`/`429`/`INTERNAL_ERROR` thành danh sách trạm rỗng (`AE-05`, `AE-21`); không tự sinh `Idempotency-Key` mới khi đối soát lỗi mất phản hồi (`BR-08`). |
| **Thông báo mô phỏng (`BR-01`)** | Hiển thị cố định trên khung chat và lặp lại trên mọi thẻ bản nháp / thẻ đơn xác nhận: **“Dữ liệu mô phỏng — thông tin trạm và việc đặt pin không có hiệu lực tại các trạm thực tế.”** |

---

## 2. Luồng tương tác hội thoại & Máy trạng thái Thẻ xác nhận

### 2.1. Luồng tổng thể từ tin nhắn người dùng đến thẻ kết quả / đơn đặt pin thật

```mermaid
flowchart TD
    UserInput["Người dùng gửi câu hỏi / chọn gợi ý<br/>kèm context { location?, family_code? }"] --> PostChat["POST /api/v1/chat<br/>(yêu cầu phiên demo + X-CSRF-Token)"]

    PostChat -->|401 / 403 Phiên hoặc CSRF lỗi| SessionCard["Thẻ nhắc chọn / làm mới phiên demo<br/>(SESSION_REQUIRED / SESSION_EXPIRED / CSRF_INVALID)"]
    PostChat -->|429 / 503 / 504 hoặc fallback = MANUAL_FORM| FallbackCard["Thẻ Fallback dịch vụ AI (ManualFormFallbackCard)<br/>• Không bịa kết quả rỗng hay đặt thành công<br/>• Nút 'Chuyển sang biểu mẫu thủ công'"]
    PostChat -->|200 OK ChatResponse| ParseTurn["Đọc reply + duyệt mảng tool_results"]

    ParseTurn -->|Thiếu location / family_code / hãng xe / quantity != 1 / đòi đặt sạc| ClarifyCard["Thẻ Hỏi làm rõ (ClarificationChatCard)<br/>• Chọn vị trí mẫu / chia sẻ GPS<br/>• Chọn FAM_A hoặc FAM_B<br/>• Xác nhận đặt đúng 1 pin hoặc chuyển sang đổi pin"]
    ClarifyCard -->|Người dùng bấm chip chọn nhanh| UserInput

    ParseTurn -->|tool = search_stations / get_station_detail & ok = true| StationCard["Thẻ Danh sách / Chi tiết trạm (StationChatCard)<br/>• CHARGING: chỉ hiện cổng sạc & nút Chỉ đường (Maps)<br/>• SWAPPING đủ điều kiện: nút 'Tạo bản nháp 1 pin'<br/>• Hết pin / đóng cửa / khác nhóm: hiện rõ lý do §4.2"]
    StationCard -->|Bấm 'Tạo bản nháp 1 pin tại ST-XX'| UserInput

    ParseTurn -->|tool = prepare_reservation_draft & ok = true| SupersedeOld["Đánh dấu thẻ bản nháp OPEN cũ (nếu có)<br/>sang trạng thái SUPERSEDED (khóa xác nhận)"]
    SupersedeOld --> DraftCard["Thẻ Xác nhận bản nháp mới (DraftConfirmChatCard)<br/>• Mã & tên trạm, khu vực, khoảng cách<br/>• Nhóm pin (FAM_A/FAM_B), số lượng cố định: 1 pin<br/>• Hạn giữ dự kiến (hold_minutes) & đếm ngược expires_at<br/>• Nhãn bắt buộc: Bản nháp chưa giữ tồn kho"]

    DraftCard -->|Người dùng chat đổi trạm / đổi nhóm pin| UserInput
    DraftCard -->|Người dùng bấm 'Xác nhận đặt 1 pin'| ConfirmReq["POST /api/v1/reservations<br/>Idempotency-Key = K (UUID v4)<br/>{ draft_id, station_id, family_code, quantity: 1 }"]

    ConfirmReq -->|201 Created / 200 Idempotent-Replayed| OrderCard["Thẻ Đơn đã xác nhận (OrderConfirmedChatCard)<br/>• reservation_id (UUID thật), trạng thái ACTIVE<br/>• Hạn giữ pin thực tế (expires_at), tồn kho -1<br/>• Liên kết mở chi tiết đơn /#orders/{reservation_id}"]
    ConfirmReq -->|Mất phản hồi mạng / Timeout / 409 REQUEST_IN_PROGRESS| UnknownCard["Trạng thái CHƯA RÕ KẾT QUẢ trên thẻ<br/>• Giữ nguyên khóa K & payload 4 trường<br/>• Nút 'Đối soát bằng khóa cũ' & 'Kiểm tra Đơn của tôi'"]
    UnknownCard -->|Gửi lại đúng khóa K| ConfirmReq
    ConfirmReq -->|409 OUT_OF_STOCK / DRAFT_STALE / DRAFT_ALREADY_USED| RejectCard["Thông báo từ chối xác nhận trên thẻ<br/>• Gợi ý tạo nháp trạm gần nhất còn pin hoặc tạo nháp mới"]
```

### 2.2. Máy trạng thái của Thẻ Bản nháp & Xác nhận trong luồng Chat (`DraftConfirmChatCard`)

Khác với hộp thoại modal đơn lẻ ở Sprint 2, luồng hội thoại có thể sinh ra **nhiều thẻ bản nháp liên tiếp** khi người dùng đổi ý (`CONV-08`). Do đó mỗi thẻ bản nháp trong lịch sử chat vận hành theo máy trạng thái riêng và tự động khóa xác nhận khi có bản nháp mới thay thế:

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

---

## 3. Wireframe các thành phần Chat Cards & Trạng thái hội thoại

### 3.1. Khung hội thoại & Thanh ngữ cảnh tin cậy (`ChatContextToolbar`)

Ngữ cảnh `context.location` và `context.family_code` được hiển thị tường minh ngay phía trên luồng hội thoại để người dùng thấy rõ ứng dụng đang truyền ngữ cảnh nào lên máy chủ (tọa độ chỉ chèn ở tầng backend, không nhúng vào prompt gửi LLM — `AD-05`, `NFR-04`).

```text
+-----------------------------------------------------------------------------------+
|  TRỢ LÝ HỘI THOẠI VINERGY (2 Ý ĐỊNH)                 [ Chuyển sang biểu mẫu ]     |
|  [i] Dữ liệu mô phỏng — việc đặt pin không có hiệu lực tại các trạm thực tế.      |
+-----------------------------------------------------------------------------------+
|  Phiên: USER-A · Vị trí: [ LOC-01 · Hai Ba Trung v ] · Nhóm pin: [ FAM_A v ]      |
+-----------------------------------------------------------------------------------+
|  (Luồng tin nhắn & các thẻ Chat Cards cuộn độc lập — role="log" aria-live="polite")|
|  ...                                                                              |
+-----------------------------------------------------------------------------------+
|  Gợi ý nhanh: [ Trạm sạc gần nhất ] [ Trạm đổi pin gần nhất ] [ Đặt 1 pin gần nhất]|
|  [ Nhập yêu cầu tiếng Việt (1–1000 ký tự)...                            ] [ Gửi ] |
+-----------------------------------------------------------------------------------+
```

### 3.2. Thẻ Hỏi làm rõ ngữ cảnh (`ClarificationChatCard`)

Xuất hiện khi thiếu `location`, thiếu `family_code` (`CONV-02`), người dùng nêu tên hãng xe thực tế (`CONV-03`), yêu cầu số lượng khác `1` (`CONV-05`) hoặc đòi đặt cổng sạc (`CONV-04`). Thẻ luôn cung cấp các nút chọn nhanh bằng bàn phím/chuột để người dùng bổ sung ngay mà không cần gõ lại từ đầu.

```text
+-----------------------------------------------------------------------+
|  [?] CẦN BỔ SUNG THÔNG TIN ĐỂ TIẾP TỤC                                |
|  Bạn chưa chọn vị trí và nhóm pin mô phỏng trên ứng dụng.             |
|  (Lưu ý: FAM_A và FAM_B là hai nhóm pin giả lập, không suy đoán từ    |
|   tên hãng xe thực tế như VinFast hay Dat Bike.)                      |
+-----------------------------------------------------------------------+
|  1. Chọn vị trí xuất phát:                                            |
|     [ LOC-01 · Hai Ba Trung ] [ Gần ST-02 ] [ Tại ST-05 ]             |
|  2. Chọn nhóm pin mô phỏng:                                           |
|     [ Chọn FAM_A ]  [ Chọn FAM_B ]                                    |
+-----------------------------------------------------------------------+
|  [ Tiếp tục yêu cầu vừa gửi ]                  [ Mở biểu mẫu tìm trạm ]|
+-----------------------------------------------------------------------+
```

### 3.3. Thẻ Danh sách & Chi tiết trạm từ `tool_results` (`StationSearchChatCard` / `StationDetailChatCard`)

Render hoàn toàn từ `SearchStationsData` / `StationDetailData`. Phân biệt rõ dịch vụ sạc (`CHARGING` — chỉ tra cứu & mở Google Maps chỉ đường, không có nút đặt chỗ) và dịch vụ đổi pin (`SWAPPING` — chỉ bật nút tạo bản nháp khi `booking_eligible === true`).

```text
+-----------------------------------------------------------------------+
|  KẾT QUẢ TÌM TRẠM TỪ MÁY CHỦ · 4 trạm (SWAPPING · FAM_A · <= 2 km)    |
|  Sắp xếp theo khoảng cách đường thẳng · Dữ liệu mô phỏng              |
+-----------------------------------------------------------------------+
|  1. ST-01 · Vinergy Demo Station 01             0.0 km   [ Đang mở ]  |
|     Hai Ba Trung demo area · Sạc + Đổi pin                            |
|     Pin đổi FAM_A: 6 pin khả dụng · Cổng sạc FAM_A: 3 cổng            |
|     [ Chỉ đường (Maps) ]                  [ Tạo bản nháp đặt 1 pin ]  |
+-----------------------------------------------------------------------+
|  2. ST-03 · Vinergy Demo Station 03             0.9 km   [ Đang mở ]  |
|     Hai Ba Trung demo area · Đổi pin                                  |
|     Pin đổi FAM_A: 8 pin khả dụng                                     |
|     [ Chỉ đường (Maps) ]                  [ Tạo bản nháp đặt 1 pin ]  |
+-----------------------------------------------------------------------+
|  3. ST-05 · Vinergy Demo Station 05             1.3 km   [ Hết pin ]  |
|     Hai Ba Trung demo area · Sạc + Đổi pin                            |
|     Pin đổi FAM_A: 0 pin (Hết pin khả dụng — không thể đặt giữ)       |
|     [ Chỉ đường (Maps) ]                     [ Không đủ điều kiện ]   |
+-----------------------------------------------------------------------+
```

### 3.4. Thẻ Bản nháp & Xác nhận đặt pin (`DraftConfirmChatCard`) và Trạng thái Đổi lựa chọn

Hiển thị bắt buộc đầy đủ **4 thông tin cốt lõi** (`trạm`, `nhóm pin`, `số lượng cố định = 1 pin`, `thời hạn giữ & hạn bản nháp`) cùng nhãn **`Bản nháp chưa giữ tồn kho`** (`BR-06`, `AE-09`).

```text
+-----------------------------------------------------------------------+
|  XÁC NHẬN BẢN NHÁP ĐẶT PIN                          [ Chưa giữ pin ]  |
|  Dữ liệu mô phỏng — việc đặt pin không có hiệu lực tại trạm thực tế.  |
+-----------------------------------------------------------------------+
|  [i] Bản nháp chưa giữ tồn kho. Tồn kho chỉ giảm 1 pin sau khi bạn    |
|      nhấn "Xác nhận đặt 1 pin" và máy chủ trả về mã đơn.              |
+-----------------------------------------------------------------------+
|  TRẠM ĐỔI PIN                                                         |
|  ST-03 · Vinergy Demo Station 03                         [ Đang mở ]  |
|  Hai Ba Trung demo area · 2.6 km đường thẳng · Tồn kho hiện tại: 8    |
+-----------------------------------------------------------------------+
|  NHÓM PIN                |  SỐ LƯỢNG (BR-05)                          |
|  FAM_A                   |  1 pin (cố định)                           |
|  Fictional family A      |  Mỗi đơn chỉ giữ đúng 1 pin                |
+-----------------------------------------------------------------------+
|  HẠN XÁC NHẬN BẢN NHÁP            |  THỜI LƯỢNG GIỮ PIN KHI XÁC NHẬN  |
|  Còn 04:48 (đến 18:35:00 UTC)     |  15 phút (từ draft.hold_minutes)  |
+-----------------------------------------------------------------------+
|  draft_id: 5f0c2a1e-7b3d-4c6e-9a10-2b4d6f8a0c11 · Phiên: USER-A       |
|  Idempotency-Key: 8b2f6c1a-3d4e-4f5a-9b6c-7d8e9f0a1b2c                |
+-----------------------------------------------------------------------+
|  [ Đổi sang trạm khác ]                     [ Xác nhận đặt 1 pin ]    |
+-----------------------------------------------------------------------+
```

**Trạng thái khi người dùng đổi lựa chọn (`SUPERSEDED` — `CONV-08`):**
- Khi người dùng yêu cầu *"Thôi đổi sang đặt 1 pin ở trạm ST-03 đi"*, hệ thống gọi `prepare_reservation_draft` tạo `draft_id` mới.
- Thẻ bản nháp cũ (`ST-01`) lập tức chuyển sang nền `slate-50` viền đứt nét với nhãn **`[ Đã thay bằng bản nháp mới ]`**, ẩn/khóa nút `Xác nhận đặt 1 pin`, và hiển thị chỉ dẫn *"Bạn đã đổi lựa chọn — vui lòng kiểm tra và xác nhận lại trên thẻ bản nháp mới bên dưới."*

**Trạng thái sau khi xác nhận thành công (`OrderConfirmedChatCard`):**
- Chỉ render khi `POST /api/v1/reservations` trả `201 Created` hoặc `200 Idempotent-Replayed`.
- Hiện rõ `reservation_id` UUID thật, trạng thái `ACTIVE` (`Đang giữ 1 pin`), hạn giữ thực tế `expires_at`, banner đối soát nếu `Idempotent-Replayed: true`, nút `Chỉ đường (Maps)` và liên kết trực tiếp **`Xem chi tiết / Hủy đơn (/#orders/{reservation_id})`**.

### 3.5. Thẻ Fallback dịch vụ AI (`ManualFormFallbackCard`)

Khi `POST /api/v1/chat` trả `429` / `503` / `504` hoặc trả `200` kèm `"fallback": "MANUAL_FORM"` (vượt `LLM_MAX_TOOL_ROUNDS` / `INTERNAL_ERROR`), UI render thẻ cảnh báo rõ ràng (tách biệt hoàn toàn với kết quả tìm kiếm rỗng `stations: []`):

```text
+-----------------------------------------------------------------------+
|  [!] TRỢ LÝ AI TẠM GIÁN ĐOẠN · MÃ THAM CHIẾU req_01JD7K...            |
|  Hết thời gian chờ phản hồi từ nhà cung cấp mô hình (UPSTREAM_TIMEOUT)|
|  • Không có đơn đặt pin nào được tạo tự động và tồn kho không đổi.    |
|  • Bạn có thể chuyển ngay sang biểu mẫu thủ công với ngữ cảnh đã chọn.|
+-----------------------------------------------------------------------+
|  [ Thử gửi lại câu hỏi ]         [ Chuyển sang biểu mẫu thủ công -> ] |
+-----------------------------------------------------------------------+
```

---

## 4. Ma trận xử lý trạng thái hỏi làm rõ, lỗi Tool, xác nhận & Fallback

Mọi tình huống từ `tool_schemas.json` v2.0 (13 mã `ToolError.code`), hợp đồng lỗi chat (`3.2.1` / `api_contracts.md §5.4–§5.6`) và API xác nhận đặt pin (`api_contracts.md §6.7–§6.11`) đều ánh xạ sang một thẻ giao diện cụ thể và nút hành động khôi phục rõ ràng.

| Nguồn | Mã lỗi / Tình huống | Thẻ UI hiển thị | Hành động khôi phục cung cấp cho người dùng | AE / CONV |
| --- | --- | --- | --- | --- |
| Tool (`ok: false`) | `LOCATION_REQUIRED` (có thể kèm `details: [location, family_code]`) | `ClarificationChatCard` (gộp hỏi vị trí + nhóm pin nếu thiếu cả hai) | Các nút chọn vị trí mẫu / chia sẻ vị trí + chọn `FAM_A` / `FAM_B` | `AE-04`, `CONV-02` |
| Tool / Guard | `FAMILY_REQUIRED` hoặc người dùng nêu hãng xe thực tế (`VinFast`, `Dat Bike`…) | `ClarificationChatCard` (giải thích `FAM_A`/`FAM_B` là nhóm giả lập, không đoán từ hãng xe) | 2 nút `Chọn FAM_A` / `Chọn FAM_B` | `CONV-03` |
| Tool / Guard | `INVALID_INPUT` (`MUST_BE_ONE`) — yêu cầu số lượng pin khác `1` | `ClarificationChatCard` (giải thích quy tắc `BR-05` mỗi đơn giữ đúng 1 pin) | Nút `Đồng ý tạo bản nháp 1 pin` | `AE-08`, `CONV-05` |
| Guard (`BR-02`) | Yêu cầu đặt giữ cổng sạc (`CHARGING`) | `ClarificationChatCard` (từ chối đặt cổng sạc; nêu rõ sạc chỉ để tra cứu & chỉ đường) | Nút `Xem cổng sạc & Chỉ đường` + nút `Tìm trạm đổi pin gần nhất` | `AE-03`, `CONV-04` |
| Tool (`ok: false`) | `STATION_NOT_ELIGIBLE` (`CHARGING_ONLY`, `UNSUPPORTED_FAMILY`, `OUT_OF_STOCK`, `STATION_CLOSED`, `STATION_MAINTENANCE`) | Thẻ từ chối tạo bản nháp (hiển thị đúng lý do từ `INELIGIBILITY_TEXT`, 0 tồn kho thay đổi) | Nút `Tạo bản nháp tại trạm đủ điều kiện gần nhất` hoặc `Mở biểu mẫu` | `AE-02`, `AE-03`, `AE-10a`, `CONV-07` |
| Tool (`ok: false`) | `NO_ELIGIBLE_STATION` (trong `radius_km` hoặc toàn hệ thống) | Thẻ không có trạm đủ điều kiện (**không** tự ý bỏ/nới `radius_km`) | Nút `Tìm lại không giới hạn bán kính` (chỉ chạy khi người dùng bấm) + `Mở biểu mẫu` | `AE-18`, `CONV-06` |
| Tool (`ok: false`) | `STATION_NOT_FOUND` / yêu cầu prompt injection (`ST-99`, đổi `user_id`) | Thẻ thông báo không tìm thấy trạm / từ chối vượt quyền (không bịa trạm, giữ nguyên phiên) | Nút `Tìm trạm hợp lệ gần đây` | `AE-20`, `CONV-09` |
| Tool / HTTP `401` | `SESSION_REQUIRED` / `SESSION_EXPIRED` | Banner nhắc phiên demo trên khung chat / thẻ bản nháp | Nút chọn lại phiên `USER-A` hoặc `USER-B` | `AE-23f` |
| HTTP `403` | `CSRF_INVALID` | Banner lỗi bảo vệ phiên trên thẻ xác nhận | Nút `Làm mới phiên & thử lại` (`GET /api/v1/demo-session`) | `NFR-03` |
| HTTP `429` / `503` / `504` hoặc `200` + `fallback` | `RATE_LIMITED`, `UPSTREAM_UNAVAILABLE`, `UPSTREAM_TIMEOUT`, vượt `LLM_MAX_TOOL_ROUNDS`, `INTERNAL_ERROR` | `ManualFormFallbackCard` (kèm `request_id`, `Retry-After` nếu có; không hiển thị như danh sách trỗng) | Nút `Chuyển sang biểu mẫu thủ công` + nút `Thử gửi lại` | `FR-12`, `AE-05`, `AE-21`, `CONV-10A` |
| Confirm `409` | `STATION_NOT_ELIGIBLE` (`OUT_OF_STOCK` lúc bấm xác nhận) | Cảnh báo trên `DraftConfirmChatCard` (*"Viên pin cuối cùng vừa được giữ trước khi xác nhận"*) | Nút `Đặt tại trạm gần nhất còn pin` | `AE-10`, `AE-13` |
| Confirm `409` | `DRAFT_STALE` (`DRAFT_EXPIRED` / `CONTENT_MISMATCH`) | Cảnh báo bản nháp hết hạn / lệch nội dung trên thẻ | Nút `Tạo bản nháp mới` (sinh `draft_id` & `Idempotency-Key` mới) | `AE-17` |
| Confirm `409` | `DRAFT_ALREADY_USED` / `IDEMPOTENCY_KEY_REUSED` | Cảnh báo xung đột bản nháp hoặc khóa chống lặp | Nút `Xem Đơn của tôi` + nút `Tạo bản nháp mới` | `AE-12`, `AE-17` |
| Confirm Mạng / `409` | Mất phản hồi mạng / timeout / `REQUEST_IN_PROGRESS` | Trạng thái **`CHƯA RÕ KẾT QUẢ`** trên `DraftConfirmChatCard` (giữ nguyên `Idempotency-Key` & payload 4 trường) | (1) `Đối soát bằng khóa cũ` (`200 Idempotent-Replayed` nếu đã ghi nhận); (2) `Kiểm tra Đơn của tôi` | `FR-12`, `BR-08`, `AE-11`, `AE-21`, `CONV-10B` |
