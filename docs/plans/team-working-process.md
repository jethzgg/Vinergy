# Tổng quan quá trình xây dựng ứng dụng Vinergy

**Vinergy** là ứng dụng web hỗ trợ tìm trạm sạc/đổi pin xe điện tại Hà Nội, đặt giữ **1 pin** trực tuyến và tra cứu/đặt pin qua trợ lý chatbot AI. Dự án do nhóm **7 thành viên** thực hiện theo mô hình **Agile/Scrum** trong **3 Sprint** (từ đầu tháng 11 đến giữa tháng 12/2026) và chốt bằng buổi thuyết trình cuối kỳ (**W16**).

### Phân công vai trò chính

| Nhóm công việc | Phụ trách |
|---|---|
| Quản lý sản phẩm, yêu cầu, prompt AI & tổng hợp bàn giao | Nguyễn Phúc Minh (PO/PM) |
| Kiến trúc hệ thống, hợp đồng API, bảo mật phiên & OAuth | Vũ Duy Quang (Tech Lead / SM) |
| Thiết kế UI/UX, nguyên mẫu & hoàn thiện giao diện | Phạm Đức Trí (UI/UX) |
| Cơ sở dữ liệu, API tìm kiếm, giao dịch đặt pin & tool backend | Bùi Quang Minh (Backend / DB) |
| Bản đồ, giao diện quản lý đơn & tích hợp giao diện chat | Vũ Khánh Toàn (Maps / FE) |
| Tích hợp AI/LLM, API hủy đơn & tác vụ hết hạn tự động | Nguyễn Đăng Dương (AI / DevOps) |
| Kế hoạch kiểm thử, kiểm thử tự động, hồi quy & UAT | Lê Nguyễn Trường Thành (QA) |

---

## 1. Khởi động & Chốt yêu cầu (Đầu tháng 11/2026)

- [x] **Xác định phạm vi sản phẩm:** Tập trung vào bài toán tìm trạm sạc/đổi pin, lọc theo nhóm pin và đặt giữ 1 pin trên bộ dữ liệu 18 trạm khu vực Hà Nội; loại bỏ rõ các phần ngoài phạm vi như thanh toán hay kết nối thiết bị thật.
- [x] **Xây dựng tài liệu nền tảng:** Hoàn thiện đặc tả yêu cầu (`docs/requirements/SRS.md`), danh sách User Stories theo 3 sprint (`docs/requirements/Product_Backlog.md`) và bộ ví dụ nghiệm thu để cả nhóm bám sát chung một chuẩn.
- [x] **Lập kế hoạch thực hiện:** Chia nhỏ công việc theo từng sprint, phân công trách nhiệm và quy ước làm việc theo nhánh tính năng + kiểm tra CI trước khi gộp mã.

---

## 2. Sprint 1 — Tìm kiếm trạm, Bản đồ & Thử nghiệm AI (Giữa tháng 11/2026)

- [x] **Dựng nền móng kỹ thuật:** Thiết kế kiến trúc, hợp đồng API, lược đồ cơ sở dữ liệu cùng 18 trạm mẫu và dựng khung ứng dụng web (FastAPI + React/Vite) có kiểm thử tự động.
- [x] **Xây dựng luồng tìm kiếm & bản đồ:** Triển khai lọc theo dịch vụ (sạc/đổi pin), nhóm pin, trạng thái mở cửa, xếp hạng theo khoảng cách, đồng bộ danh sách với bản đồ, hỗ trợ nhập vị trí thủ công và mở chỉ đường.
- [x] **Thử nghiệm kỹ thuật AI (LLM Spike):** Kiểm chứng khả năng gọi công cụ tìm trạm bằng AI và phương án chuyển về biểu mẫu khi nhà cung cấp AI gặp lỗi, làm cơ sở cho Sprint 3.

---

## 3. Sprint 2 — Đặt giữ 1 pin & Vòng đời đơn (Cuối tháng 11 – Đầu tháng 12/2026)

- [x] **Chốt quy tắc giữ pin an toàn:** Đảm bảo bản nháp chưa trừ tồn kho, mỗi lần đặt chỉ giữ đúng 1 pin và kiểm tra lại điều kiện trạm nguyên tử khi xác nhận để không bao giờ bị âm kho hay tạo đơn trùng.
- [x] **Hoàn thiện luồng đặt & quản lý đơn:** Xây dựng biểu mẫu xác nhận, danh sách/chi tiết đơn, tính năng hủy đơn hoàn pin một lần và tác vụ nền tự động xử lý đơn hết hạn.
- [x] **Bảo mật phiên & triển khai bản chạy:** Cô lập dữ liệu đơn theo từng người dùng, bảo vệ chống gửi lặp và triển khai bản web chạy thực tế trên Vercel kèm bộ kiểm thử đồng thời.

---

## 4. Sprint 3 — Chatbot AI tích hợp & Kiểm thử toàn diện (08 – 12/12/2026)

- [x] **Thiết kế & chuẩn hóa luồng hội thoại:** Soạn hướng dẫn cho AI, giới hạn đúng 3 công cụ được phép gọi (không cho AI tự ý chốt đơn), thiết kế thẻ giao diện chat và cơ chế fallback an toàn về biểu mẫu khi lỗi.
- [x] **Tích hợp AI với dữ liệu thật:** Kết nối chatbot trực tiếp với dịch vụ tìm trạm và đặt pin trên cùng cơ sở dữ liệu với biểu mẫu để tồn kho luôn đồng bộ; đồng thời ổn định lại dịch vụ tải bản đồ.
- [x] **Kiểm thử hồi quy & chuẩn bị vận hành:** Chạy kiểm thử toàn bộ luồng từ Sprint 1 đến Sprint 3 cùng bộ hội thoại tiếng Việt, bổ sung công cụ đặt lại dữ liệu demo có bảo vệ (`docs/plans/3.2.3-demo-runbook.md`) và sửa dứt điểm các lỗi phát sinh.

---

## 5. Hoàn thiện sản phẩm & Chuẩn bị bảo vệ W16 (14 – 17/12/2026)

- [x] **Nâng cấp trải nghiệm người dùng:** Chuyển tên trạm theo các quận thực tế tại Hà Nội, hiển thị nhãn pin rõ ràng (`LFP 48V` / `LFP 72V`), tối ưu giao diện thẻ trạm và nút trợ lý AI nổi.
- [x] **Tích hợp đăng nhập Google (OAuth 2.0):** Bổ sung luồng đăng nhập bằng tài khoản Google và email thay cho bộ chọn phiên thử nghiệm, kiểm tra lại toàn bộ hành trình từ đăng nhập đến đặt/hủy pin.
- [x] **Ổn định bản deploy thật:** Hoàn tất đóng gói tài nguyên AI trên Vercel và sửa lỗi tương thích khi chạy với mô hình Gemini thực tế.
- [ ] **Thuyết trình cuối kỳ (17/12/2026):** Diễn tập kịch bản demo, chuẩn bị tài liệu/bằng chứng kiểm thử và trình bày sản phẩm trước giảng viên.
