# Kế hoạch đồng bộ Spec & Tài liệu thiết kế Vinergy theo mã nguồn hiện tại

> **Ngày lập:** 15/12/2026 · **Nguồn đối chiếu:** [2026-12-15_DRIFT_REPORT.md](../../2026-12-15_DRIFT_REPORT.md)  
> **Mục tiêu:** Cập nhật toàn bộ tài liệu yêu cầu, kiến trúc, hợp đồng API, thiết kế CSDL/UI và README để khớp 100% với các thay đổi chủ đích đã triển khai trong mã nguồn (Google OAuth 2.0, Liên kết đối tác mô phỏng, MapLibre GL, CORS, Chat UI mới, dữ liệu Hà Nội `LFP 48V`/`LFP 72V`).

---

## Task 1: Cập nhật bộ Yêu cầu (`SRS.md`, `Product_Backlog.md`, `Acceptance_Examples_and_Sample_Data.md`)

- **Tệp chỉnh sửa:** `docs/requirements/SRS.md`, `docs/requirements/Product_Backlog.md`, `docs/requirements/Acceptance_Examples_and_Sample_Data.md`
- **Thay đổi cụ thể:**
  - Cập nhật `SRS.md` §1 (phạm vi & giả định): sửa ràng buộc thương hiệu — phân biệt rõ **dữ liệu trạm/tồn kho là giả lập** (không xác nhận quan hệ vận hành thực tế), đồng thời ghi nhận lộ trình **liên kết tài khoản đối tác tài xế mô phỏng** (`GREENSM` / `GRAB` / `BE`, `is_simulated: true`, đánh dấu roadmap B2B).
  - Cập nhật `SRS.md` §1 / `BR-01`: làm rõ vị trí hiển thị câu thông báo mô phỏng đầy đủ trong các luồng đặt pin/xác nhận/kết quả/liên kết đối tác và nhãn `"Dữ liệu mô phỏng"` trên chat, thay vì bắt buộc banner cố định trên đầu trang tìm kiếm.
  - Cập nhật `SRS.md` §2–§4, `UC-05` (mới), `FR-14`, `FR-15`: bổ sung luồng **Google OAuth 2.0 (PKCE/OIDC)** tạo tài khoản `DRV-<12 hex>`, đăng nhập bằng email demo (`minh.nguyen@vinergy.vn`, `linh.tran@vinergy.vn`) và **liên kết đối tác tài xế mô phỏng**.
  - Cập nhật `SRS.md` §8 (Bảng quyết định): chuyển các quyết định đã triển khai (ngôn ngữ/framework, MapLibre GL, cấu hình giữ pin, OAuth/CORS) từ trạng thái *"Mở/Chờ"* sang *"Đã chốt & triển khai"*.
  - Cập nhật `Product_Backlog.md`: bổ sung `US-305` (Google OAuth 2.0 & đăng nhập email) và `US-306` (Liên kết tài khoản đối tác mô phỏng) kèm tiêu chí nghiệm thu, liên kết `FR-14`/`FR-15`.
  - Cập nhật `Acceptance_Examples_and_Sample_Data.md`: cập nhật tên trạm Hà Nội và nhãn pin `LFP 48V` / `LFP 72V` theo `data/seed_stations_v0.json` (giữ nguyên mã `ST-01`..`ST-18`, `FAM_A`/`FAM_B`, tọa độ và giá trị đối chiếu khoảng cách).
- **Rủi ro / Lưu ý:** Phải giữ nguyên các mã định danh cũ (`FR-01`..`FR-13`, `BR-01`..`BR-10`, `AE-01`..`AE-24`, `US-101`..`US-304`) để không làm đứt liên kết truy vết trong các báo cáo QA (`1.3.4`, `2.3.3`, `3.3.2`).

## Task 2: Cập nhật Kiến trúc & Hợp đồng API (`architecture.md`, `api_contracts.md`)

- **Tệp chỉnh sửa:** `docs/architecture/architecture.md`, `docs/architecture/api_contracts.md`
- **Thay đổi cụ thể:**
  - Cập nhật `architecture.md` (§2, §3, §4.1, `AD-08`, §6, §8, §10):
    - Thay **Google Maps JavaScript API** (`MAPS_BROWSER_KEY`) bằng **MapLibre GL + `@turf/circle`** (`VITE_MAP_STYLE_URL`, mặc định OpenFreeMap Liberty) cho phần hiển thị bản đồ, giữ nguyên Google Maps URL cho nút **Chỉ đường**.
    - Sửa chính sách CORS ở §6: ghi nhận `CORSMiddleware` qua `CORS_ORIGINS` với `allow_credentials=True` và `expose_headers` (`X-Request-Id`, `Location`, `Idempotent-Replayed`, `Retry-After`).
    - Bổ sung module `app/auth/` (`DriverAuthService`, `google_oauth.py`, `AuthRateLimiter`), 3 bảng DB mới (`auth_identity`, `driver_partner_link`, `auth_rate_window`), cơ chế fallback đóng gói `backend/app/llm/assets/` cho Vercel serverless, và đầy đủ biến môi trường từ `config.py` / `.env.example`.
    - Chuyển các quyết định đã hoàn tất trong §10 sang trạng thái *Đã chốt*.
  - Cập nhật `api_contracts.md`:
    - Mở rộng §3 (Phiên & Xác thực) với mục **§3.5–§3.9** mô tả đủ 9 endpoint trong `backend/app/auth/router.py` (`GET /auth/config`, `GET /auth/google/login`, `GET /auth/google/callback`, `GET /auth/me`, `DELETE /auth/session`, `GET /driver/links`, `POST /driver/links/{partner_code}/start`, `POST /driver/links/{partner_code}/complete`, `DELETE /driver/links/{link_id}`), bảng mã lỗi OAuth/Partner (`GOOGLE_OAUTH_NOT_CONFIGURED`, `OAUTH_STATE_INVALID`, `GOOGLE_OAUTH_FAILED`, `LINK_STATE_INVALID`, `PARTNER_ALREADY_LINKED`, `PARTNER_LINK_NOT_FOUND`) và rate limit DB-backed (`AuthRateLimiter`).
    - Cập nhật §5.6 (`POST /api/v1/chat`): bỏ nhãn *"tạm thời"*, bổ sung trường tùy chọn `context.active_draft_id` (UUID) và quy tắc chặn chuỗi tọa độ trong `message`.
    - Cập nhật ví dụ JSON ở §4.3, §5.6, §6.4, §6.7 theo tên trạm Hà Nội hiện tại và chốt ghi chú `server_time` ở §6.12.
- **Rủi ro / Lưu ý:** Kiểm tra kỹ mọi mã HTTP status và tên trường JSON trong `api_contracts.md` khớp chính xác 100% với `backend/app/auth/router.py`, `service.py` và `chat_router.py`.

## Task 3: Cập nhật Thiết kế CSDL & Đặt pin (`Database_Design.md`, `Reservation_Design.md`)

- **Tệp chỉnh sửa:** `docs/design/Database_Design.md`, `docs/design/Reservation_Design.md`
- **Thay đổi cụ thể:**
  - Cập nhật `Database_Design.md`:
    - Bổ sung 3 bảng từ `003_driver_auth.sql` & `004_auth_rate_limit.sql`: `auth_identity`, `driver_partner_link`, `auth_rate_window` vào §2 (ER), §3.2 (lược đồ quan hệ), §3.3 (miền giá trị), §3.4 (chỉ mục) và §3.6 (danh sách migration `001`–`004`).
    - Cập nhật R1/R6 trong §1.1: hỗ trợ `user_id` cả dạng `USER-A`/`USER-B` lẫn `DRV-<12 hex>` (Google OAuth) và `short_label` (`LFP 48V` / `LFP 72V`) trong `seed_stations_v0.json`.
  - Cập nhật `Reservation_Design.md`:
    - Cập nhật tham chiếu lên `SRS.md v0.6` / `Acceptance_Examples_and_Sample_Data.md v0.6` (hoặc phiên bản mới sau Task 1).
    - Bổ sung nhánh **Google OAuth callback (`GET /api/v1/auth/google/callback`)** và **`DELETE /api/v1/auth/session`** vào sơ đồ vòng đời phiên `user_session` (§3.1) dùng chung cookie `vinergy_sid` và `user_id`.

## Task 4: Cập nhật Thiết kế Giao diện (`Reservation_UI_Design.md`, `Chat_UI_Design.md`)

- **Tệp chỉnh sửa:** `docs/design/Reservation_UI_Design.md`, `docs/design/Chat_UI_Design.md`
- **Thay đổi cụ thể:**
  - Cập nhật `Reservation_UI_Design.md`:
    - Sửa wireframe header từ dropdown `USER-A`/`USER-B` sang nút **Đăng nhập** (`LoginDialog`: Google OAuth + tài khoản email `minh.nguyen@vinergy.vn` / `linh.tran@vinergy.vn`) và menu tài khoản (**Chuyển tài khoản**, **Đối tác mô phỏng**, **Đăng xuất**).
    - Bổ sung đặc tả màn hình **`PartnerLinkModal`** (danh sách đối tác Xanh SM / Grab / Be, luồng consent mô phỏng `start` → `complete`, hủy liên kết `revoke`).
    - Cập nhật wireframe tên trạm (`Vinergy Bách Khoa`), nhãn pin (`LFP 48V`/`LFP 72V`) và phạm vi hiển thị thông báo mô phỏng trong modal đặt pin/kết quả.
  - Cập nhật `Chat_UI_Design.md`:
    - Sửa vị trí kích hoạt trợ lý AI sang **nút nổi góc phải dưới** (`Trợ lý chat`).
    - Cập nhật thanh ngữ cảnh `ChatPanel.jsx` (hiển thị `Dữ liệu mô phỏng · <email>`), nút **Đăng nhập** mở `LoginDialog`, nhãn pin `LFP 48V`/`LFP 72V` và trạng thái chuyển nút **Gửi** thành **Dừng chờ** (`cancelChat`) khi đang chờ phản hồi.

## Task 5: Cập nhật `README.md` & `frontend/README.md` và Kiểm tra chéo cuối

- **Tệp chỉnh sửa:** `README.md`, `frontend/README.md`
- **Thay đổi cụ thể:**
  - Cập nhật `README.md`: đổi trạng thái dự án sang bản đã triển khai đủ 3 sprint + Google OAuth + deploy Vercel (`vercel.json`), bổ sung migration `003`–`004` và tóm tắt nhanh module `app/auth/`.
  - Cập nhật `frontend/README.md`: sửa hướng dẫn thao tác cũ (*dropdown `USER-A`/`USER-B`*, *nút chat trên header*) cho khớp với `LoginDialog` và nút chat nổi góc phải dưới, cập nhật tên trạm Hà Nội và `LFP 48V`/`LFP 72V`.
- **Kiểm tra xác nhận sau khi sửa:**
  - Chạy lại đối chiếu drift trên các tệp vừa sửa (xác nhận không còn mục lệch chủ đích nào chưa đồng bộ).
  - Kiểm tra `backend` tests liên quan tới `docs/architecture/tool_schemas.json` hoặc `docs/prompts/system_prompt_v1.md` không bị ảnh hưởng (`pytest -q`).
