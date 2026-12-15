# Drift Report — Vinergy (2026-12-15)

Đối chiếu tài liệu thiết kế, đặc tả và README trong `Project/Vinergy-main` với mã nguồn thực tế (`backend/app/`, `frontend/src/`, `db/`, `data/`, `vercel.json`, `.env.example`). Chỉ liệt kê các điểm sai lệch hoặc mã nguồn mới chưa được phản ánh trong tài liệu.

## README.md

- Dòng 3 vẫn ghi trạng thái *"Draft — team review pending. Application features, tests, provider setup and deployment are not implemented by this documentation package"*, không còn khớp với mã nguồn khi cả 3 sprint, Google OAuth, test suite và cấu hình deploy `vercel.json` đã triển khai.
- Mục `Requirements package` chỉ liệt kê `db/migrations/001_initial_schema.sql` và `002_reservation_stock.sql`, bỏ sót `db/migrations/003_driver_auth.sql` (`auth_identity`, `driver_partner_link`) và `db/migrations/004_auth_rate_limit.sql` (`auth_rate_window`).
- Chưa đề cập module xác thực mới `backend/app/auth/` (`GET /api/v1/auth/config`, Google OAuth 2.0 PKCE/OIDC `/api/v1/auth/google/*`, `/api/v1/auth/me`, `DELETE /api/v1/auth/session`, `/api/v1/driver/links/*`), giao diện `PartnerLinkModal.jsx` và `DemoSessionBar.jsx` (đăng nhập Google/email thay cho dropdown `USER-A`/`USER-B`).
- Mục `Sprint 3 chat backend` vẫn nói *"requires an active demo-session cookie"*, trong khi thực tế phiên hợp lệ có thể đến từ Google OAuth (`DRV-<12 hex>`) hoặc demo session.

## frontend/README.md

- Vẫn mô tả luồng Sprint 2 là *"Select USER-A or USER-B in Phiên demo"* và luồng chat là *"Open Trợ lý chat in the header"*, trong khi `DemoSessionBar.jsx` đã chuyển sang nút **Đăng nhập** mở `LoginDialog` (Google OAuth + email demo `minh.nguyen@vinergy.vn` / `linh.tran@vinergy.vn`), và nút **Trợ lý chat** trong `StationFinder.jsx` (dòng 1020–1031) là nút nổi cố định ở góc phải dưới (`fixed right-5 bottom-8`), không nằm trong header.
- Phần ví dụ/tên trạm vẫn giữ tên giả lập cũ, chưa phản ánh việc `data/seed_stations_v0.json` và `frontend/src/lib/searchOptions.js` đã đổi sang tên trạm theo quận Hà Nội và nhãn hiển thị `LFP 48V` / `LFP 72V`.

## docs/architecture/architecture.md

- **Bản đồ sai lệch nhà cung cấp:** Sơ đồ thành phần, bảng trách nhiệm (§3), luồng §4.1, quyết định `AD-08` và bảng biến môi trường §8 đều thiết kế dùng **Google Maps JavaScript API** (`MAPS_BROWSER_KEY`), nhưng `frontend/src/StationMap.jsx` triển khai bằng **MapLibre GL** + `@turf/circle` với `VITE_MAP_STYLE_URL` (mặc định `https://tiles.openfreemap.org/styles/liberty`) và không còn dùng `MAPS_BROWSER_KEY` hay `VITE_GOOGLE_MAPS_API_KEY`.
- **Chính sách CORS mâu thuẫn với code:** §6 ghi *"Không bật CORS: frontend và API cùng origin"*, nhưng `backend/app/main.py` (dòng 142–151) bật `CORSMiddleware` với biến `CORS_ORIGINS` (mặc định `http://localhost:5173,http://127.0.0.1:5173`) và `allow_credentials=True`.
- **Thiếu toàn bộ kiến trúc `app/auth/`:** Chưa có tài liệu cho `DriverAuthService`, `AuthRateLimiter`, Google OAuth 2.0 PKCE/OIDC, bảng `auth_identity` / `driver_partner_link` / `auth_rate_window`, cũng như luồng `POST/GET/DELETE /api/v1/auth/*` và `/api/v1/driver/links/*`.
- **Cấu hình môi trường (§8) thiếu và lệch biến:** Thiếu toàn bộ biến OAuth/rate-limit/CORS/deploy mới trong `backend/app/core/config.py` và `.env.example` (`GOOGLE_OAUTH_ENABLED`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `FRONTEND_ORIGIN`, `PARTNER_LINK_DEMO_ENABLED`, `AUTH_TRUST_VERCEL_IP`, `AUTH_*_LIMIT`, `CORS_ORIGINS`, `EXPIRY_WORKER_ENABLED`, `LLM_MAX_TOOL_CALLS_PER_TURN`, `LLM_PROVIDER_CALLS_PER_MINUTE`, `VITE_API_BASE_URL`, `VITE_MAP_STYLE_URL`).
- **Tài nguyên LLM đóng gói trùng cho Vercel:** `config.py` vẫn trỏ `tool_schemas_path` tới `docs/architecture/tool_schemas.json`, trong khi `backend/app/llm/schemas.py` và `orchestrator.py` bổ sung fallback đọc từ `backend/app/llm/assets/` để chạy trên Vercel serverless; điều này chưa được ghi nhận trong `architecture.md`.
- **Mục §10 "Quyết định còn mở":** Nhiều mục ghi trạng thái *"Mở"* hoặc *"Đề xuất"* (ví dụ ngôn ngữ/framework `AD-10`, cấu hình giữ pin 15p/5p, Expiry Worker 30s/60s, giới hạn đơn `ACTIVE`) dù đã được chốt và triển khai trong mã nguồn.

## docs/architecture/api_contracts.md

- **Thiếu hợp đồng cho 9 endpoint xác thực & liên kết đối tác (`backend/app/auth/router.py`):** Chưa tài liệu hóa `GET /api/v1/auth/config`, `GET /api/v1/auth/google/login`, `GET /api/v1/auth/google/callback`, `GET /api/v1/auth/me`, `DELETE /api/v1/auth/session`, `GET /api/v1/driver/links`, `POST /api/v1/driver/links/{partner_code}/start`, `POST /api/v1/driver/links/{partner_code}/complete`, `DELETE /api/v1/driver/links/{link_id}`.
- **Endpoint `/api/v1/chat` (§5.6) chưa đồng bộ với `backend/app/llm/chat_router.py`:**
  - Tài liệu vẫn gắn nhãn *"tạm thời"* và chỉ khai báo `context.location` và `context.family_code`.
  - Thực tế `parse_chat_request` chấp nhận thêm `context.active_draft_id` (UUID tùy chọn) và chủ động chặn chuỗi có dạng tọa độ trong `message` (`400 INVALID_FORMAT`).
  - `backend/app/llm/spike_router.py` (`POST /api/v1/llm-chat`) vẫn đang được mount trong `main.py` song song với `/api/v1/chat` nhưng không nằm trong hợp đồng API chính thức ngoài phần spike.
- **Mục §6.12 dòng 13 ghi chưa chốt `server_time`**, dù thực tế đã triển khai xong Sprint 2–3 mà chưa cập nhật trạng thái mục này.
- **Ví dụ JSON trong §4.3 và §6.4/§6.7** vẫn dùng `"Vinergy Demo Station 01"`, `"Hai Ba Trung demo area"` thay vì dữ liệu seed hiện tại (`"Vinergy Bách Khoa"`, `"Quận Hai Bà Trưng, Hà Nội"`).

## docs/design/Database_Design.md

- **Thiếu 2 migration và 3 bảng mới:** §3.2 và §3.6 chỉ mô tả 10 bảng và `001_initial_schema.sql` / `002_reservation_stock.sql`. Mã nguồn hiện có thêm `003_driver_auth.sql` (bảng `auth_identity`, `driver_partner_link` với check `partner_code IN ('GREENSM', 'GRAB', 'BE')`) và `004_auth_rate_limit.sql` (bảng `auth_rate_window`).
- **Ràng buộc `user_id` mở rộng ngoài `USER-A`/`USER-B`:** §1.1 R6 chỉ ghi người dùng demo `USER-A`/`USER-B`; thực tế `003_driver_auth.sql` tạo user Google dạng `DRV-<12 hex>`.
- **Dữ liệu seed đổi nhãn:** `data/seed_stations_v0.json` thêm trường `short_label` cho `battery_families`, đổi `label` sang `"LFP 48V (Tiêu chuẩn)"` / `"LFP 72V (Hiệu năng cao)"` và đổi tên/khu vực 18 trạm sang địa danh Hà Nội.

## docs/design/Reservation_Design.md

- **Sơ đồ phiên (§3.1) và bảng cấu hình (§2) chỉ phản ánh `/demo-session`:** Chưa cập nhật luồng cấp/thu hồi phiên qua Google OAuth (`GET /api/v1/auth/google/callback`, `DELETE /api/v1/auth/session`) dùng chung bảng `user_session` và cookie `vinergy_sid`.
- **Tham chiếu phiên bản SRS cũ:** Phần đầu vẫn ghi tham chiếu `SRS.md v0.4` và `Acceptance_Examples_and_Sample_Data.md v0.4` dù cả hai tài liệu đã lên `v0.5`.

## docs/design/Reservation_UI_Design.md

- **Sai lệch thanh phiên & đăng nhập:** Wireframe và luồng mô tả dropdown `Phiên: [ USER-A v ]` trên header; thực tế `DemoSessionBar.jsx` hiển thị nút **Đăng nhập** mở `LoginDialog` (Google OAuth + email tài khoản demo `minh.nguyen@vinergy.vn` / `linh.tran@vinergy.vn`) và menu tài khoản có thêm **Đối tác mô phỏng**.
- **Thiếu modal mới trong tài liệu UI:** `frontend/src/components/PartnerLinkModal.jsx` (liên kết đối tác mô phỏng Xanh SM / Grab / Be) chưa được mô tả trong `Reservation_UI_Design.md`.
- **Thông báo mô phỏng trên màn hình chính & danh sách đơn:** §1 yêu cầu luôn hiển thị *"Dữ liệu mô phỏng — việc đặt pin không có hiệu lực tại các trạm thực tế."* Mã nguồn hiện tại đã gỡ banner mô phỏng ở đầu trang (`StationFinder.jsx`) và không hiển thị câu này trên trang tìm trạm hay `OrderManagement.jsx`, chỉ giữ lại trong `ReservationFormModal.jsx` và `ReservationResultModal.jsx`.
- **Tên trạm và nhãn nhóm pin trong wireframe:** Vẫn dùng `"Vinergy Demo Station 01"`, `"Fictional family A"` thay vì `"Vinergy Bách Khoa"`, `"LFP 48V"` / `"LFP 72V"`.

## docs/design/Chat_UI_Design.md

- **Vị trí mở chat:** Thiết kế đặt nút mở ở header; thực tế `StationFinder.jsx` đặt nút nổi ở góc phải dưới (`fixed right-5 bottom-8`).
- **Thanh ngữ cảnh & đăng nhập trong chat (`ChatPanel.jsx`):** Thực tế hiển thị email tài khoản (`userLabel || getUserEmail(user)`) và nút **Đăng nhập** mở `LoginDialog` thay vì `Phiên: USER-A` chọn nhanh; nhãn pin hiển thị qua `getFamilyLabel()` (`LFP 48V` / `LFP 72V`) thay vì chỉ `FAM_A`/`FAM_B`.
- **Nút Dừng chờ khi đang phản hồi:** `ChatPanel.jsx` (dòng 249–251) chuyển nút **Gửi** thành nút **Dừng chờ** trong lúc chờ phản hồi từ LLM; trạng thái/nút này chưa có trong wireframe §3.1.
- **Thông báo mô phỏng rút gọn:** §1 quy định lặp lại câu *"Dữ liệu mô phỏng — thông tin trạm và việc đặt pin không có hiệu lực tại các trạm thực tế."* trên khung chat và mọi thẻ bản nháp/xác nhận, nhưng `ChatPanel.jsx` (dòng 200) chỉ hiển thị ngắn gọn `"Dữ liệu mô phỏng · <email>"`.

## docs/requirements/SRS.md & docs/requirements/Acceptance_Examples_and_Sample_Data.md

- **Vi phạm ràng buộc không liên kết hãng/đơn vị vận hành (`SRS.md` §1, `seed_stations_v0.json`):** `SRS.md` §1 quy định *"Không khẳng định mối liên kết với VinFast hoặc bất kỳ nhà sản xuất/đơn vị vận hành nào khác"*. Tuy nhiên `backend/app/auth/service.py` (dòng 29–56) và `frontend/src/components/PartnerLinkModal.jsx` (dòng 166) đưa trực tiếp tên **VinFast (VF e34 / VF 5 / VF 8)**, **Xanh SM (GSM)**, **Grab Driver**, **Be Driver** vào danh mục liên kết đối tác mô phỏng.
- **Thông báo mô phỏng bắt buộc (`BR-01`, `SRS.md` §1):** Yêu cầu hiển thị *"Dữ liệu mô phỏng — việc đặt pin không có hiệu lực tại các trạm thực tế."* trên màn hình tìm kiếm/chi tiết (`US-104`) không còn xuất hiện trên `StationFinder.jsx` hay `DetailDrawer.jsx` sau khi gỡ banner đầu trang.
- **Tính năng Google OAuth & Liên kết đối tác nằm ngoài `SRS.md` / `Product_Backlog.md`:** Toàn bộ cụm tính năng Google OAuth 2.0 (PKCE/OIDC), đăng nhập email và liên kết đối tác tài xế trong `backend/app/auth/` chưa có `FR` / `US` / `UC` tương ứng trong `SRS.md` hay `Product_Backlog.md`.
- **Dữ liệu mẫu thay đổi nhãn hiển thị:** `data/seed_stations_v0.json` đã đổi `name`, `area_label` và `battery_families` (`LFP 48V` / `LFP 72V`), làm các tên minh họa cũ trong `SRS.md` / `Acceptance_Examples_and_Sample_Data.md` không còn khớp hoàn toàn với text hiển thị trên UI (dù mã `ST-01`..`ST-18`, `FAM_A`/`FAM_B`, tọa độ và số lượng vẫn giữ nguyên).

## docs/design/Reservation_Design_Evidence.md

- No drift detected đối với phạm vi kiểm chứng câu SQL tham chiếu trong `db/check_reservation_tx.py` (chỉ có điểm cần cập nhật sau này là script dùng `db/migrations/001`–`002` trước khi thêm `003`–`004`).

## docs/design/Reservation_Create_API_Evidence.md

- No drift detected đối với phạm vi WBS `2.2.1` (`POST /reservation-drafts`, `GET /reservation-drafts/{draft_id}`, `POST /reservations` trong `backend/app/reservations/`).
