# Vinergy · Báo cáo đối chiếu và đóng sai lệch ngày 30/12/2026

**Kết luận** — Đã sửa và đối chiếu bốn sai lệch tài liệu. Chủ dự án xác nhận D02 là quyết định thiết kế có chủ đích. Còn một câu hỏi riêng về cảnh báo trên thẻ chat.

Báo cáo này đối chiếu tài liệu với mã nguồn tại `b940e49` và các thay đổi Markdown ngày 30/12. D01–D05 là mã của lần rà soát bổ sung. [Báo cáo gốc ngày 15/12](2026-12-15_DRIFT_REPORT.md) và [kế hoạch đồng bộ](docs/plans/2026-12-15-spec-sync-plan.md) lưu hiện trạng trước đợt sửa tài liệu đầu tiên. Kết luận dưới đây chỉ áp dụng cho năm mục đã nêu.

## Quyết định theo từng mục

| Mục | Sai lệch trước khi sửa | Quyết định và bằng chứng | Trạng thái |
|---|---|---|---|
| D01 · API thử nghiệm | Tài liệu thiếu đoạn `/spike` trong đường dẫn. | [Hợp đồng §5.6](docs/architecture/api_contracts.md#56-post-apiv1chat) phân biệt `POST /api/v1/spike/llm-chat` với `POST /api/v1/chat`. Đã đối chiếu [router](backend/app/llm/spike_router.py), [đăng ký route](backend/app/main.py) và [test spike](backend/tests/test_llm_spike.py). | **Closed** |
| D02 · Nhãn mô phỏng | UC-01 và US-104 vẫn yêu cầu nhãn trên màn hình tìm kiếm hoặc chi tiết sau khi bỏ banner. | Chủ dự án xác nhận chủ đích. [BR-01 và UC-01](docs/requirements/SRS.md), [US-104 và US-304](docs/requirements/Product_Backlog.md) và [AE-23e](docs/requirements/Acceptance_Examples_and_Sample_Data.md) thống nhất các vị trí cần nhãn. Giữ nguyên giao diện. | **Accepted — Intentional Change** |
| D03 · UAT-05 | Người đọc có thể áp dụng kết quả Sprint 3 cho giao diện sau khi bỏ banner. | Tại `6aed5ff`, test kiểm tra chữ trên trang chính và trong chat. Commit `61fe7df` bỏ kiểm tra trên trang chính. [Phụ chú UAT-05](docs/plans/3.3.2-regression-and-uat.md) giữ kết quả cũ và tách [phạm vi hiện tại](frontend/tests/fullstack-regression-uat-3-3-2.spec.js). Lần chạy mới đạt ở 320 × 640, kiểm tra bố cục, Escape và nhãn trong chat. | **Closed** |
| D04 · Quy tắc đặt pin | Backlog còn ghi chờ quyết định. Thiết kế liệt kê một biến giới hạn đơn mà dịch vụ không đọc. | [SRS §8](docs/requirements/SRS.md#8-truy-vết-và-các-quyết-định-còn-mở), [thiết kế đặt pin](docs/design/Reservation_Design.md) và [cấu hình backend](backend/app/reservations/config.py) thống nhất với chính sách dưới đây. [Test AE-11a](backend/tests/test_reservations_postgres.py) xác nhận hai đơn độc lập của một người. | **Closed** |
| D05 · Truy vết W16 | Hai story mới thiếu mã ví dụ nghiệm thu riêng. | Đã liên kết [UC-05](docs/requirements/SRS.md), [hai story](docs/requirements/Product_Backlog.md) và [AE-25, AE-26](docs/requirements/Acceptance_Examples_and_Sample_Data.md) với các ca kiểm thử có tên cụ thể. Giữ nguyên mã AE-01…AE-24. | **Closed** |

### D02 · Vị trí hiển thị

Trang tìm kiếm và chi tiết trạm không bắt buộc banner hoặc nhãn riêng. Đọc mã nguồn cho thấy [hộp thoại đặt pin](frontend/src/components/ReservationFormModal.jsx) và [kết quả](frontend/src/components/ReservationResultModal.jsx) chứa thông báo đầy đủ. [Đầu khung chat](frontend/src/components/chat/ChatPanel.jsx) có nhãn chung. [Hộp thoại đối tác](frontend/src/components/PartnerLinkModal.jsx) có chỉ báo chế độ mô phỏng. UAT-05 chỉ kiểm tra nội dung nhãn trong chat.

**Open · Cảnh báo riêng trên thẻ chat.** [Thiết kế §3.4](docs/design/Chat_UI_Design.md) mô tả thêm câu cảnh báo trên thẻ. [Thành phần hiện tại](frontend/src/components/chat/DraftConfirmChatCard.jsx) không chứa câu đó. Quyết định bỏ banner tìm kiếm chưa giải quyết yêu cầu này. Cần chốt liệu nhãn ở đầu khung chat đã đủ hay cần lặp trên từng thẻ. Giữ nguyên yêu cầu thiết kế để đối chiếu.

### D04 · Cấu hình mặc định của bản demo

Bản nháp hết hiệu lực sau 5 phút tính từ khi tạo. Xác nhận thành công bắt đầu thời hạn giữ pin 15 phút. Mỗi nháp chỉ tạo được một đơn. Một người có thể có nhiều đơn từ các nháp độc lập khi đủ điều kiện và còn pin. Dịch vụ không đọc biến `MAX_ACTIVE_RESERVATIONS_PER_USER`.

Khi bật, [tác vụ nền](backend/app/reservations/expiry_worker.py) quét theo chu kỳ 30 giây. [Dịch vụ đặt pin](backend/app/reservations/service.py) ghi cảnh báo khi độ trễ hoàn pin vượt mục tiêu 60 giây sau khi đơn hết hạn. Sự cố hoặc tranh chấp khóa có thể làm vượt mốc này.

### D05 · Phạm vi bằng chứng

| Chuỗi truy vết | Hành vi đã kiểm tra | Bằng chứng |
|---|---|---|
| FR-14 → US-305 → UC-05 → AE-25 | Chọn tài khoản demo, hủy đăng nhập Google, callback giả lập, tạo đơn, đăng xuất, tải lại và từ chối phiên cũ | [Backend](backend/tests/test_driver_auth.py), [phiên trình duyệt](frontend/tests/auth-session.spec.js), [đặt pin toàn trình](frontend/tests/fullstack-auth.spec.js) |
| FR-15 → US-306 → UC-05 → AE-26 | API `GREENSM` từ chối dùng mã của phiên khác, tạo liên kết mô phỏng, chặn trùng, chặn hủy sai chủ và cho phép chủ tài khoản hủy | [test_pg_partner_linking_csrf_ownership_and_revoke](backend/tests/test_driver_auth.py) |

**Not verified** — Đăng nhập Google thật trên HTTPS, luồng liên kết đối tác toàn trình qua giao diện và các luồng API riêng của `GRAB` và `BE`. [Ca chuyển tài khoản](frontend/tests/auth-session.spec.js) có mở hộp thoại và hủy liên kết với phản hồi giả lập. [Máy chủ thử nghiệm](backend/tests/auth_e2e_app.py) thay nhà cung cấp Google bằng dịch vụ cục bộ. D05 xác nhận khả năng truy vết của tài liệu.

## Kết quả kiểm tra ngày 30/12

Dùng PostgreSQL 18.6 tạm với hai cơ sở dữ liệu riêng cho pytest và Playwright. Đặt `TEST_DATABASE_URL` trỏ đến cơ sở dữ liệu thử nghiệm trống có tên kết thúc bằng `_test` trước khi chạy các ca PostgreSQL. Các ca này đặt lại dữ liệu. Dùng Python từ `backend/.venv` trong PATH khi chạy Playwright.

| Thư mục | Lệnh | Kết quả |
|---|---|---|
| `backend` | `.venv/bin/python -m pytest -q -rs tests/test_llm_spike.py tests/test_driver_auth.py tests/test_auth_rate_limit.py` | 51 đạt, 2 cảnh báo |
| `backend` | `.venv/bin/python -m pytest -q -rs` | 830 đạt, 30 cảnh báo |
| `frontend` | `npm test -- auth-session.spec.js` | 8 đạt |
| `frontend` | `npm test` | 78 đạt |
| `frontend` | `npm run test:fullstack -- fullstack-auth.spec.js fullstack-regression-uat-3-3-2.spec.js --grep 'Google callback\|UAT-05'` | 2 đạt |

Các nhóm 51 và 8 ca đã nằm trong hai bộ tương ứng. Hai ca full-stack chạy riêng. Lần khởi động Chromium đầu tiên bị môi trường chặn, các kết quả trên lấy từ lần chạy có quyền khởi động trình duyệt. Máy chủ ghi `ClientDisconnect` khi đọc yêu cầu tạo nháp trong lần chạy full-stack. Cả hai ca hoàn tất thành công. Chưa xác minh nguyên nhân của lần ngắt kết nối này.
