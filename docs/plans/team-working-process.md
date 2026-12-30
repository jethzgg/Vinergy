# Quy trình quản lý & thực hiện dự án Vinergy

**Vinergy** là ứng dụng web hỗ trợ tìm trạm sạc/đổi pin xe điện tại Hà Nội (`18` trạm mẫu), đặt giữ **1 pin** trực tuyến (`LFP 48V` / `LFP 72V`) và tra cứu/đặt pin qua trợ lý chatbot AI. Dự án do nhóm **7 thành viên** thực hiện trong môn **Introduction to Software Engineering (IT4082/IT4082E)** theo các mốc kế hoạch chính tại [Vinergy_Project_Plan.xlsx](../../../Vinergy_Project_Plan.xlsx) và [Vinergy_Detail_Plan.xlsx](../../../Vinergy_Detail_Plan.xlsx) ([bản PDF](./Vinergy_Detail_Plan.pdf)).

---

## 1. Mô hình quy trình áp dụng

> **Vinergy áp dụng mô hình Mixed Process: Khởi động & chốt khung tài liệu ban đầu (Feasibility & Upfront Framing) kết hợp với Agile/Scrum gồm 3 Sprint (mỗi Sprint 2 tuần, W10–W15) và thuyết trình cuối kỳ ở W16.**
> Bên trong mỗi Sprint, nhóm vận hành theo nguyên tắc **Contract-First (chốt API/Schema/Prototype sớm) + Risk-Driven Spike (thử nghiệm rủi ro kỹ thuật sớm)**, kiểm soát tiến độ bằng **WBS, Gantt Chart, Dependency và Story Points (tổng 109 SP)**.

**Lý do lựa chọn mô hình:**
- Thời gian thực thi chỉ có **6 tuần (W10–W15)** với **7 thành viên**, đồng thời có các rủi ro kỹ thuật cao ở **bản đồ, LLM tool calling và tranh chấp tồn kho đồng thời (last-battery race)**.
- **Agile/Scrum 3 Sprint** đảm bảo sau mỗi 2 tuần đều có **increment chạy được và kiểm thử được**, kịp phát hiện sai lệch giữa Backend–Frontend–AI thay vì đợi cuối kỳ mới tích hợp.
- Nhóm giữ bước **SRS, ERD, API Contracts** đầu mỗi Sprint (tính chất *Modified Waterfall* nhẹ) để 7 thành viên làm việc song song trên cùng một chuẩn thống nhất.

---

## 2. Luồng quy trình tổng thể 5 chặng (Theo mốc kế hoạch chính)

```mermaid
flowchart LR
    P0["Chặng 0: Khởi động & Khả thi<br/>30/10–01/11/2026<br/>Feasibility, Scope, WBS"] --> S1["Sprint 1 (W10–11)<br/>02/11–15/11 · 14 ngày · 35 SP<br/>Tìm trạm, Bản đồ & LLM Spike"]
    S1 --> S2["Sprint 2 (W12–13)<br/>16/11–29/11 · 14 ngày · 34 SP<br/>Đặt giữ 1 pin & Vòng đời đơn"]
    S2 --> S3["Sprint 3 (W14–15)<br/>30/11–13/12 · 14 ngày · 37 SP<br/>Chatbot 2 intent, UAT & Freeze"]
    S3 --> W16["W16: Bảo vệ cuối kỳ<br/>17/12/2026 · 1 ngày · 3 SP<br/>Demo, Q&A & Nộp hồ sơ"]
```

| Chặng / Mốc | Thời gian (Plan chính) | Thời lượng & SP | Mục tiêu & Đầu ra chính (Deliverable) | Điều kiện hoàn thành (DoD) |
|---|---|---|---|---|
| **Chặng 0: Khởi động & Khả thi** | `30/10 – 01/11/2026` (trước W10) | 3 ngày | Nghiên cứu khả thi ([Feasibility Study](../../../Feasibility_Study_Hanoi_Battery_App_Research.md)), chốt phạm vi 18 trạm Hà Nội mô phỏng, phân vai 7 thành viên, lập WBS & Gantt. | Chốt GO có điều kiện cho MVP demo 6 tuần; thông qua backlog sơ bộ và cơ cấu 3 Sprint. |
| **Sprint 1 (W10–11)** | `02/11 – 15/11/2026` (D1–D14) | 14 ngày · **35 SP** | **Increment 1:** Tìm trạm sạc/đổi pin, lọc dịch vụ & nhóm pin (`FAM_A`/`FAM_B`), hiển thị danh sách + bản đồ + chỉ đường, dựng skeleton + CI, thử nghiệm LLM spike (`1.1`–`1.3`). | Tìm kiếm/lọc & fallback vị trí thủ công chạy ổn; có bằng chứng Maps & LLM spike; DB seed 18 trạm lặp lại được; review [1.3.4](./1.3.4-sprint-1-review.md). |
| **Sprint 2 (W12–13)** | `16/11 – 29/11/2026` (D15–D28) | 14 ngày · **34 SP** | **Increment 2:** Luồng đặt giữ **1 pin** qua biểu mẫu, xem/hủy/hết hạn đơn, kiểm soát phiên người dùng, giao dịch nguyên tử & idempotency (`2.1`–`2.3`). | Chỉ trạm đổi pin mở cửa & còn hàng mới đặt được; chứng minh 3 bất biến: *không âm kho, không tạo đơn trùng, hoàn pin đúng 1 lần*; review [2.3.3](./2.3.3-sprint-2-review.md). |
| **Sprint 3 (W14–15)** | `30/11 – 13/12/2026` (D29–D42) | 14 ngày · **37 SP** | **Increment 3 & Freeze:** Chatbot 2 intent (tìm trạm & đặt giữ) dùng chung backend với form, cơ chế fallback về form, script seed/reset demo, UAT tiếng Việt, sửa lỗi chặn & đóng băng bản chạy (`3.1`–`3.3`). | AI làm rõ khi thiếu thông tin, nháp không trừ kho, xác nhận kiểm tra lại tồn kho; coverage mục tiêu `≥ 80%`, `0` lỗi nghiêm trọng mở; hoàn tất slide/runbook cuối W15. |
| **W16 — Thuyết trình** | `17/12/2026` (D46) | 1 ngày · **3 SP** | Trình diễn sản phẩm từ bản đã đóng băng W15 (`4.1`), trả lời Q&A & bàn giao tài liệu (`4.2`). | Không code tính năng mới trong W16; giảng viên đánh giá nghiệm thu cuối kỳ. |

---

## 3. Nhịp làm việc chuẩn bên trong mỗi Sprint (Phối hợp song song)

Để Backend và Frontend **không phải chờ nhau**, mỗi Sprint 14 ngày chạy theo **4 bước lặp cố định**:

1. **Bước 1 — Sprint Planning & Chốt luật nghiệp vụ (Ngày 1–3 đầu Sprint):**
   - **Nguyễn Phúc Minh** (PO/PM) chốt User Stories & Acceptance Criteria (`1.1.1`, `2.1.1`, `3.1.1`) trong [SRS.md](../requirements/SRS.md) và [Product_Backlog.md](../requirements/Product_Backlog.md).
   - **Vũ Duy Quang** (Tech Lead/SM) & **Bùi Quang Minh** (Backend/DB) ra **bản nháp API Contract + ERD/Schema** ngay trong 3–4 ngày đầu (`1.1.2`, `1.1.3`, `2.1.3`).
   - **Phạm Đức Trí** (UI/UX) lên **Wireframe/Prototype** song song (`1.2.1`, `2.1.2`, `3.1.2`).
   - **Lê Nguyễn Trường Thành** (QA) chuẩn bị **bộ dữ liệu kiểm thử & failure cases** ngay từ đầu Sprint dựa trên AC (`1.3.3`, `2.3.1`, `3.3.1`).
2. **Bước 2 — Triển khai song song theo Hợp đồng (Giữa Sprint, Ngày 4–10):**
   - **Backend (Bùi Quang Minh, Vũ Duy Quang, Nguyễn Đăng Dương):** Xây service, validation, transaction PostgreSQL, bảo mật phiên/idempotency, LLM orchestrator & tool adapter.
   - **Frontend (Vũ Khánh Toàn, Phạm Đức Trí):** Code UI dựa trên API contract/stub trước, sau đó nối thẳng vào API backend thật và xử lý lỗi/loading/offline.
   - **Đồng bộ hằng ngày (Daily Check-in):** Báo 3 ý (*đã xong gì – hôm nay làm gì – đang kẹt contract hay môi trường nào*) để xử lý sớm điểm lệch giữa FE và BE.
3. **Bước 3 — Tích hợp, Kiểm thử & Sửa lỗi (Cuối Sprint, Ngày 9–13):**
   - **Lê Nguyễn Trường Thành** chạy test unit, integration, concurrency/race condition, E2E Playwright trên bản tích hợp (`1.3.3`, `2.3.2`, `3.3.2`).
   - **Vũ Duy Quang** điều phối triage lỗi chặn (`3.3.3`), tác giả từng phần sửa và **Lê Nguyễn Trường Thành** tái kiểm.
4. **Bước 4 — Sprint Review & Retrospective (Ngày 14 cuối Sprint):**
   - **Nguyễn Phúc Minh** chủ trì demo trên dữ liệu mẫu, đối chiếu DoD (`1.3.4`, `2.3.3`, `3.3.4`), ghi lại sai lệch/nợ kỹ thuật và chốt thứ tự ưu tiên cho Sprint kế tiếp.

---

## 4. Phân công vai trò & Khối lượng công việc (7 thành viên, 109 SP)

| Thành viên | Vai trò Scrum | Công việc chính qua 3 Sprint (WBS) | Phân bổ Story Points |
|---|---|---|---|
| **Nguyễn Phúc Minh** | Product Owner (PO/PM) | Phạm vi, SRS, Product Backlog, AC (`1.1.1`, `2.1.1`), system prompt & hội thoại mẫu (`3.1.1`), script seed/reset & hồ sơ bàn giao (`3.2.3`), chủ trì Review (`1.3.4`, `2.3.3`, `3.3.4`). | S1: 5 · S2: 4 · S3: 8 → **17 SP** |
| **Vũ Duy Quang** | Tech Lead / Scrum Master | Kiến trúc & hợp đồng API (`1.1.2`), repo/CI (`1.3.1`), bảo mật phiên & idempotency (`2.2.3`), timeout/fallback AI (`3.2.1`), điều phối sửa lỗi chặn (`3.3.3`). | S1: 6 · S2: 3 · S3: 5 → **14 SP** |
| **Phạm Đức Trí** | UI/UX Designer | Prototype tìm trạm (`1.2.1`), thiết kế & code form đặt giữ/xác nhận (`2.1.2`, `2.2.2`), prototype chat cards & trạng thái xác nhận (`3.1.2`). | S1: 3 · S2: 6 · S3: 3 → **12 SP** |
| **Bùi Quang Minh** | Backend / DB Developer | ERD, migration & seed 18 trạm (`1.1.3`), API tìm kiếm (`1.2.2`), thiết kế trạng thái/API v2 (`2.1.3`), tạo đơn nguyên tử (`2.2.1`), tool adapter & bảo mật xác nhận (`3.1.4`, `3.2.2`). | S1: 8 · S2: 8 · S3: 6 → **22 SP** |
| **Vũ Khánh Toàn** | Maps / Frontend Developer | UI danh sách/bản đồ & luồng vị trí (`1.2.3`), chi tiết trạm & chỉ đường (`1.2.4`), UI danh sách/chi tiết/hủy đơn (`2.2.4`), tích hợp Chat UI & link đơn (`3.1.5`). | S1: 7 · S2: 3 · S3: 3 → **13 SP** |
| **Nguyễn Đăng Dương** | AI / DevOps Engineer | LLM Spike Sprint 1 (`1.3.2`), API hủy đơn, expiry worker & hoàn pin nguyên tử (`2.2.5`), LLM orchestrator & tool calling (`3.1.3`). | S1: 3 · S2: 4 · S3: 5 → **12 SP** |
| **Lê Nguyễn Trường Thành** | QA / Test Engineer | Test tìm kiếm (`1.3.3`), fixture & kiểm thử đồng thời/hết hạn (`2.3.1`, `2.3.2`), bộ thoại tiếng Việt, regression & UAT nội bộ (`3.3.1`, `3.3.2`). | S1: 3 · S2: 6 · S3: 7 → **16 SP** |
| **Cả 7 thành viên** | Final Presentation | Demo sản phẩm + trả lời vấn đáp + chia sẻ tài liệu đã chuẩn bị (`4.1`, `4.2`). | W16: **3 SP** (Tổng toàn dự án: **109 SP**) |

---

## 5. Quy trình Quản lý Cấu hình, Kiểm soát Chất lượng & Thay đổi

- **Quản lý mã nguồn (Git & Branching):**
  - Nhánh `main` luôn ở trạng thái chạy được; phát triển trên nhánh tính năng/sửa lỗi/QA (`feat/**`, `fix/**`, `qa/**`) và mở Pull Request để **Vũ Duy Quang** (Tech Lead) cùng thành viên liên quan review trước khi merge.
- **Tích hợp liên tục (CI — [ci.yml](../../.github/workflows/ci.yml)):**
  - Mọi `push` vào `main`/`feat/**` và `pull_request` vào `main` tự động chạy 4 job: `Verify DB Schema & Seed` (`python db/check_seed.py`) → `Backend Tests` (PostgreSQL 18 + `pytest`) → `Frontend Build` (`npm run build`) → `Frontend E2E (Chromium)`.
- **Kiểm soát chất lượng (QA Gate):**
  - Mục tiêu coverage backend `≥ 80%` (kết quả ghi nhận trong [3.3.2-regression-and-uat.md](./3.3.2-regression-and-uat.md) do **Lê Nguyễn Trường Thành** thực hiện đạt **96,53% tổng hợp** trên 800 `pytest` pass, 70 Playwright chuẩn, 10 Playwright full-stack).
- **Kiểm soát thay đổi & cân bằng tải (Change Management):**
  - Mọi thay đổi kỹ thuật (chuyển render bản đồ từ Google Maps JS API sang **MapLibre GL** để tránh rủi ro key/billing khi demo, giữ Google Maps URL cho chỉ đường; bổ sung **Google OAuth 2.0 + đối tác mô phỏng** trên nền phiên/DB có sẵn) hoặc điều chỉnh tải giữa thành viên (chuyển 2 SP từ `2.2.1` của **Bùi Quang Minh** sang `2.2.5` của **Nguyễn Đăng Dương**; chuyển `3.3.3` từ **Bùi Quang Minh** sang **Vũ Duy Quang**) đều được đồng bộ lại vào [SRS.md](../requirements/SRS.md), [architecture.md](../architecture/architecture.md), [api_contracts.md](../architecture/api_contracts.md) và WBS qua quy trình *Drift Check & Spec Sync* trước bảo vệ W16.

---

## 6. Bộ Q&A Đồng Nhất Khi Vấn Đáp (Cả Backend & Frontend dùng chung)

| Câu hỏi của giảng viên | Câu trả lời thống nhất |
|---|---|
| **1. Quy trình làm dự án gồm những bước nào?** | Gồm **5 chặng theo kế hoạch chính**: (0) Khởi động & Nghiên cứu khả thi (`30/10–01/11`) → (1) Sprint 1 tìm trạm, bản đồ & LLM spike (`02–15/11`, 35 SP) → (2) Sprint 2 đặt giữ 1 pin & vòng đời đơn (`16–29/11`, 34 SP) → (3) Sprint 3 chatbot 2 intent, UAT & freeze (`30/11–13/12`, 37 SP) → (4) Thuyết trình W16 (`17/12`, 3 SP). |
| **2. Nhóm dùng mô hình phát triển phần mềm nào? Tại sao?** | **Mixed Process (Agile/Scrum 3 Sprint × 2 tuần + Khung tài liệu chuẩn đầu mỗi Sprint + Spike kỹ thuật).** Vì cần sản phẩm chạy từng phần để demo/kiểm chứng rủi ro Maps, LLM và đồng thời DB sớm, nhưng vẫn cần SRS/API Contract để 7 người chia việc song song không bị lệch. |
| **3. Bên trong một Sprint, BE và FE phối hợp thế nào để không chờ nhau?** | Theo nguyên tắc **Contract-First**: 2–3 ngày đầu Sprint, **Nguyễn Phúc Minh** chốt AC, **Vũ Duy Quang** & **Bùi Quang Minh** chốt API contract/schema nháp, **Phạm Đức Trí** ra wireframe. Sau đó nhóm Backend (**Bùi Quang Minh, Vũ Duy Quang, Nguyễn Đăng Dương**) và Frontend (**Vũ Khánh Toàn, Phạm Đức Trí**) code song song dựa trên contract/mock, ghép nối ở nửa sau Sprint và **Lê Nguyễn Trường Thành** kiểm thử tích hợp + E2E. |
| **4. Khi API thay đổi thì BE và FE đồng bộ ra sao?** | Mọi thay đổi API phải cập nhật vào [api_contracts.md](../architecture/api_contracts.md) và [tool_schemas.json](../architecture/tool_schemas.json) trước/cùng PR; kiểm tra chéo bằng CI (`Backend Tests` + `Frontend E2E`) và đối chiếu *Drift Check* để Frontend không gọi sai payload của Backend. |
| **5. Đường găng (Critical Path) / nút thắt phụ thuộc nằm ở đâu?** | Chuỗi phụ thuộc chính đi từ: **Chốt AC & Contract (`1.1.1`→`1.1.2`) → DB & API lõi (`1.1.3`/`1.2.2`/`2.2.1`/`3.1.4`) → Tích hợp UI (`1.2.3`/`2.2.4`/`3.1.5`) → Kiểm thử hồi quy/UAT & Freeze (`3.3.2`–`3.3.4`)**. Vì vậy nhóm luôn ép hoàn thành contract nháp trong 3 ngày đầu mỗi Sprint. |
| **6. Nhóm quản lý tiến độ và khối lượng công việc bằng công cụ gì?** | Chia việc bằng **WBS 3 cấp**, lập lịch trên **Gantt Chart** (`Vinergy_Project_Plan.xlsx` & `Vinergy_Detail_Plan.xlsx`), ước lượng bằng **Story Points** (tổng 109 SP), theo dõi theo ngày và kiểm tra hoàn thành qua **DoD + biên bản Sprint Review** (`1.3.4`, `2.3.3`, `3.3.4`). |
| **7. Có ai bị quá tải hoặc phải điều phối lại việc không?** | Có. Theo dõi WBS cho thấy **Bùi Quang Minh** (Backend/DB) gánh nhiều đầu việc lõi (22 SP), nên nhóm đã **cân bằng tải chủ động**: chuyển phần API hủy đơn/expiry (`2.2.5`, 2 SP) sang **Nguyễn Đăng Dương**, và chuyển đầu mối xử lý lỗi chặn Sprint 3 (`3.3.3`, 3 SP) sang **Vũ Duy Quang**. |
| **8. Rủi ro lớn nhất của dự án là gì và quy trình xử lý thế nào?** | Có 3 rủi ro chính đánh dấu `At Risk` trong Plan: (1) **Maps key/quyền vị trí** → làm fallback nhập vị trí thủ công + chuyển render bản đồ sang MapLibre GL; (2) **LLM gọi sai/ảo giác hoặc lỗi mạng** → làm Spike từ Sprint 1, giới hạn 3 tool allowlist, AI chỉ tạo nháp không tự chốt đơn, lỗi tự fallback về form; (3) **Tranh chấp viên pin cuối/hủy-hết hạn** → dùng transaction PostgreSQL + idempotency key + test đồng thời tự động ở Sprint 2–3. |
| **9. Tại sao trong kế hoạch ghi Google Maps và phiên demo `USER-A`/`USER-B` mà bản chạy có MapLibre GL và Google OAuth?** | Đó là **thích nghi kỹ thuật có kiểm soát theo tinh thần Agile** trong khung 3 Sprint + hoàn thiện trước W16: giữ nguyên kiến trúc phân lớp và luồng nghiệp vụ theo Plan, đổi lớp hiển thị bản đồ sang MapLibre GL (vẫn giữ link chỉ đường Google Maps) và nâng cấp lớp xác thực lên Google OAuth 2.0 trên cùng cơ chế phiên `vinergy_sid`, sau đó đồng bộ lại toàn bộ SRS/Architecture/Design để tài liệu và code khớp 100%. |
| **10. Làm sao đảm bảo chất lượng trước khi bảo vệ W16?** | Qua **3 lớp kiểm soát**: (1) **Lê Nguyễn Trường Thành** viết test song song từ đầu Sprint; (2) CI GitHub Actions tự động chạy trên PostgreSQL 18 + Chromium E2E mỗi khi mở PR vào `main`; (3) Chạy UAT nội bộ, script reset dữ liệu demo sạch ([demo_database.py](../../scripts/demo_database.py)) và đóng băng bản chạy trước buổi bảo vệ `17/12`. |
