# Vinergy – Quy trình làm việc của từng cá nhân và cả nhóm

[Mở slide Vinergy – Công nghệ phần mềm và quy trình phát triển](https://chatgpt.com/space/page_52ef4a051a90819191976f4b60b33120)

Nhóm Vinergy có 7 thành viên. Mỗi người phụ trách một phần việc và bàn giao kết quả cho người tiếp theo dựa trên tiêu chí nghiệm thu chung. Nhóm phát triển sản phẩm qua ba Sprint, lần lượt tập trung vào tìm trạm, đặt giữ pin và tích hợp chatbot.

> Tài liệu này tóm tắt [quy trình và phân công của nhóm](../docs/plans/team-working-process.md) để chuẩn bị thuyết trình. Lịch dưới đây là lịch kế hoạch. Hồ sơ [Sprint 1](../docs/plans/1.3.4-sprint-1-review.md) và [Sprint 2](../docs/plans/2.3.3-sprint-2-review.md) còn thiếu thông tin xác nhận buổi họp. Chưa xác minh tần suất họp thực tế và việc từng thành viên thực hiện đầy đủ mọi bước.

## 1. Quy trình làm việc của từng cá nhân

### 1.1. Từ lúc nhận việc đến khi bàn giao

```mermaid
flowchart TD
    A[Nhận nhiệm vụ] --> B[Phân tích yêu cầu]
    B --> C[Lập kế hoạch cá nhân]
    C --> D[Thiết kế và thực hiện]
    D --> E[Tự kiểm tra kết quả]
    E --> F{Đạt yêu cầu?}
    F -- Chưa --> D
    F -- Có --> G[Gửi kết quả để đánh giá]
    G --> H{Được chấp thuận?}
    H -- Chưa --> D
    H -- Có --> I[Tích hợp và bàn giao]
    I --> J[Cập nhật tiến độ và tài liệu]
```

| Bước | Việc cần làm | Đầu ra |
|---|---|---|
| 1. Nhận nhiệm vụ | Xác định mã công việc trong bảng phân rã công việc (WBS), thời hạn và các phụ thuộc. | Phạm vi công việc và người nhận bàn giao |
| 2. Phân tích yêu cầu | Đọc đặc tả yêu cầu (SRS), câu chuyện người dùng và tiêu chí nghiệm thu. | Danh sách điều kiện cần đáp ứng |
| 3. Lập kế hoạch | Chia nhỏ công việc, ước lượng thời gian và xác định rủi ro. | Kế hoạch cá nhân |
| 4. Thực hiện | Thiết kế, lập trình, viết tài liệu hoặc xây dựng ca kiểm thử. | Sản phẩm công việc |
| 5. Tự kiểm tra | Đối chiếu kết quả với tiêu chí nghiệm thu, kiểm tra cả trường hợp lỗi. | Kết quả kiểm tra và các vấn đề còn mở |
| 6. Gửi đánh giá | Mở Pull Request hoặc gửi tài liệu cho thành viên liên quan. | Nhận xét và yêu cầu chỉnh sửa |
| 7. Bàn giao | Xử lý phản hồi, kiểm tra lại và chuyển đúng phiên bản cho người sử dụng. | Kết quả đã được chấp thuận |
| 8. Báo cáo | Cập nhật trạng thái, tài liệu và những vướng mắc cần hỗ trợ. | Tiến độ mới nhất |

### 1.2. Vai trò và cách làm việc của từng thành viên

#### M1 – Nguyễn Phúc Minh · Product Owner / Project Manager

Phân tích nhu cầu → Chốt phạm vi → Viết yêu cầu và tiêu chí nghiệm thu → Phân công, theo dõi tiến độ → Chủ trì đánh giá và tổng hợp báo cáo.

- **Sprint 1** – Xác định yêu cầu tìm trạm, lập SRS và danh sách tính năng ưu tiên.
- **Sprint 2** – Thống nhất quy tắc đặt giữ pin, quản lý đơn và các ví dụ nghiệm thu.
- **Sprint 3** – Soạn chỉ dẫn cho chatbot, hội thoại mẫu, chuẩn bị dữ liệu demo và hồ sơ bàn giao.

#### M2 – Vũ Duy Quang · Tech Lead / Scrum Master

Phân tích yêu cầu kỹ thuật → Thiết kế kiến trúc và thống nhất API → Thiết lập môi trường → Hỗ trợ triển khai, rà soát mã nguồn → Điều phối tích hợp và sửa lỗi.

- **Sprint 1** – Thiết kế kiến trúc, quy ước API và thiết lập kiểm tra tự động (CI).
- **Sprint 2** – Quản lý phiên, bảo vệ quyền truy cập và xử lý yêu cầu gửi lại.
- **Sprint 3** – Xử lý lỗi và thời gian chờ của AI, chuyển về biểu mẫu khi cần và điều phối sửa lỗi nghiêm trọng.

#### M3 – Phạm Đức Trí · UI/UX Designer

Phân tích thao tác người dùng → Phác thảo màn hình → Dựng nguyên mẫu → Nhận phản hồi → Hoàn thiện và kiểm tra giao diện.

- **Sprint 1** – Dựng nguyên mẫu tìm trạm.
- **Sprint 2** – Thiết kế và lập trình biểu mẫu đặt pin, màn hình xác nhận.
- **Sprint 3** – Thiết kế giao diện chatbot và thẻ xác nhận đặt pin.

#### M4 – Bùi Quang Minh · Backend / Database Developer

Phân tích nghiệp vụ → Thiết kế dữ liệu → Xây dựng API và xử lý nghiệp vụ → Kiểm thử giao dịch → Tích hợp với giao diện và chatbot.

- **Sprint 1** – Thiết kế cơ sở dữ liệu, tạo dữ liệu mẫu cho 18 trạm và xây dựng API tìm kiếm.
- **Sprint 2** – Thiết kế trạng thái đơn, xử lý tạo đơn và cập nhật tồn kho trong cùng giao dịch.
- **Sprint 3** – Kết nối công cụ của chatbot với dịch vụ nghiệp vụ và kiểm tra quyền xác nhận.

#### M5 – Vũ Khánh Toàn · Frontend / Maps Developer

Nhận nguyên mẫu và đặc tả API → Dựng giao diện với dữ liệu giả lập → Kết nối API thật → Xử lý trạng thái chờ và lỗi → Tự kiểm tra và bàn giao cho QA.

- **Sprint 1** – Hiển thị danh sách và bản đồ trạm, định vị, xem chi tiết và chỉ đường.
- **Sprint 2** – Xây dựng màn hình danh sách đơn, chi tiết đơn và thao tác hủy.
- **Sprint 3** – Tích hợp giao diện chatbot và liên kết đến đơn hàng.

#### M6 – Nguyễn Đăng Dương · AI / DevOps Engineer

Nghiên cứu giải pháp → Thử nghiệm tính khả thi → Đánh giá rủi ro → Triển khai và tích hợp dịch vụ → Kiểm tra các tình huống ngoại lệ.

- **Sprint 1** – Thử nghiệm khả năng gọi công cụ của mô hình ngôn ngữ.
- **Sprint 2** – Xử lý hủy đơn, đơn hết hạn và hoàn pin đúng một lần.
- **Sprint 3** – Điều phối hội thoại và gọi công cụ tìm trạm, đặt giữ pin.

#### M7 – Lê Nguyễn Trường Thành · QA / Test Engineer

Đọc tiêu chí nghiệm thu → Lập kế hoạch kiểm thử → Chuẩn bị dữ liệu và ca kiểm thử → Chạy thử → Báo lỗi → Kiểm tra lại và kiểm thử hồi quy → Báo cáo chất lượng.

- **Sprint 1** – Kiểm thử tìm kiếm trạm.
- **Sprint 2** – Kiểm thử đặt pin, tranh chấp tồn kho, hủy đơn và hết hạn.
- **Sprint 3** – Kiểm thử hội thoại tiếng Việt, kiểm thử hồi quy và nghiệm thu nội bộ (UAT).

## 2. Quy trình làm việc của cả nhóm

### 2.1. Các giai đoạn của dự án

Nhóm áp dụng mô hình kết hợp (Mixed Process). Trước khi phát triển, nhóm nghiên cứu tính khả thi, chốt phạm vi và phân công. Sau đó, nhóm tổ chức ba Sprint theo Agile/Scrum, mỗi Sprint kéo dài hai tuần và có một phần sản phẩm để trình diễn, kiểm thử.

```mermaid
flowchart TD
    A[Khảo sát và nghiên cứu khả thi] --> B[Xác định phạm vi dự án]
    B --> C[Lập kế hoạch và phân công]
    C --> D[Sprint 1 - Tìm trạm và bản đồ]
    D --> E[Đánh giá và rút kinh nghiệm]
    E --> F[Sprint 2 - Đặt giữ pin]
    F --> G[Đánh giá và rút kinh nghiệm]
    G --> H[Sprint 3 - Chatbot và hoàn thiện]
    H --> I[Kiểm thử toàn hệ thống]
    I --> J[Nghiệm thu và chốt phiên bản]
    J --> K[Demo và bàn giao sản phẩm]
```

| Giai đoạn | Lịch kế hoạch năm 2026 | Mục tiêu |
|---|---|---|
| Khởi động | 30/10–01/11 | Đánh giá khả thi, xác định phạm vi và phân công |
| Sprint 1 | 02/11–15/11 | Tìm trạm, hiển thị bản đồ và thử nghiệm AI |
| Sprint 2 | 16/11–29/11 | Đặt giữ một pin, xem đơn, hủy đơn và xử lý hết hạn |
| Sprint 3 | 30/11–13/12 | Tích hợp chatbot, kiểm thử toàn hệ thống và chốt bản demo |
| Bảo vệ | 17/12 | Trình diễn sản phẩm, trả lời câu hỏi và bàn giao tài liệu |

### 2.2. Cách tổ chức một Sprint

| Thời điểm | Hoạt động | Người phụ trách |
|---|---|---|
| Ngày 1–3 | Chốt mục tiêu, phân công, thống nhất yêu cầu, API, dữ liệu và nguyên mẫu giao diện. QA chuẩn bị ca kiểm thử. | M1, M2 và cả nhóm |
| Ngày 4–10 | Phát triển song song các chức năng theo đặc tả đã thống nhất. | M2, M3, M4, M5, M6 |
| Ngày 9–13 | Tích hợp từng phần, kiểm thử, phân loại lỗi, sửa lỗi và kiểm tra lại. | M7 cùng các thành viên phát triển |
| Ngày 14 | Trình diễn, đối chiếu tiêu chí hoàn thành, rút kinh nghiệm và điều chỉnh ưu tiên. | M1 và cả nhóm |

Từ ngày 9, QA có thể kiểm tra các phần đã tích hợp trong khi các thành viên khác hoàn thiện phần còn lại. Khi cập nhật tiến độ hằng ngày, mỗi người trả lời ba câu hỏi.

1. Hôm qua mình đã hoàn thành việc gì?
2. Hôm nay mình dự kiến thực hiện việc gì?
3. Mình đang gặp vướng mắc nào và cần ai hỗ trợ?

### 2.3. Phối hợp và bàn giao giữa các thành viên

```mermaid
flowchart TD
    A[M1 - Phân tích yêu cầu] --> B[M2 - Kiến trúc và đặc tả API]
    A --> C[M3 - Thiết kế giao diện]
    A --> D[M7 - Chuẩn bị ca kiểm thử]
    B --> E[M4 - Backend và cơ sở dữ liệu]
    B --> F[M6 - AI và dịch vụ nền]
    B --> G[M5 - Frontend và bản đồ]
    C --> G
    E --> H[Tích hợp hệ thống]
    F --> H
    G --> H
    H --> I[M7 - Kiểm thử]
    D --> I
    I --> J{Đạt tiêu chí nghiệm thu?}
    J -- Chưa --> K[M2 điều phối người phụ trách sửa lỗi]
    K --> H
    J -- Đạt --> L[M1 chủ trì nghiệm thu]
    L --> M[Cả nhóm rút kinh nghiệm]
```

Nhóm thống nhất sớm cấu trúc dữ liệu, đầu vào, đầu ra và mã lỗi của API (Contract-First). Nhờ đó, Frontend có thể dùng dữ liệu giả lập để dựng giao diện, Backend xây dựng dịch vụ và QA chuẩn bị kiểm thử cùng lúc.

**Ví dụ trong Sprint 2.** Khi trạm chỉ còn một pin và hai người cùng xác nhận, hệ thống chỉ được tạo một đơn. M1 ghi điều kiện nghiệm thu, M2 và M4 thống nhất cách xử lý yêu cầu, M4 triển khai giao dịch, M3 và M5 thể hiện kết quả trên giao diện. M6 xử lý hoàn pin khi hủy hoặc hết hạn. M7 gửi hai yêu cầu đồng thời rồi kiểm tra cả số đơn thành công lẫn tồn kho còn lại.

### 2.4. Quản lý mã nguồn và chất lượng

```mermaid
flowchart LR
    A[Nhận nhiệm vụ] --> B[Tạo nhánh]
    B --> C[Lập trình và tự kiểm thử]
    C --> D[Commit và push]
    D --> E[Mở Pull Request]
    E --> F[CI và rà soát mã nguồn]
    F --> G{Đạt yêu cầu?}
    G -- Chưa --> C
    G -- Có --> H[Hợp nhất vào main]
    H --> I[Kiểm thử tích hợp]
```

- **Tiến độ** — Theo dõi công việc bằng WBS, biểu đồ Gantt, Story Points và các quan hệ phụ thuộc.
- **Mã nguồn** — Phát triển trên nhánh riêng. Tech Lead và thành viên liên quan rà soát Pull Request trước khi hợp nhất.
- **Chất lượng** — Kết hợp kiểm thử đơn vị, kiểm thử tích hợp và kiểm thử toàn bộ luồng người dùng. Người phụ trách sửa lỗi, QA kiểm tra lại.
- **Thay đổi** — Khi sản phẩm và đặc tả khác nhau, nhóm xác định nguyên nhân, sửa phần sai lệch và đồng bộ tài liệu liên quan.
- **Nghiệm thu** — Đối chiếu tiêu chí của từng yêu cầu và điều kiện hoàn thành chung của Sprint.

## 3. Gợi ý trả lời khi vấn đáp

### Câu 1. Mỗi cá nhân trong nhóm làm việc như thế nào?

> Mỗi thành viên nhận nhiệm vụ theo bảng phân công, xác định đầu vào, đầu ra, thời hạn và người nhận bàn giao. Sau khi thực hiện, mỗi người tự kiểm tra theo tiêu chí nghiệm thu rồi gửi kết quả cho thành viên liên quan đánh giá. Nếu có góp ý, người phụ trách chỉnh sửa và kiểm tra lại trước khi bàn giao. Trong quá trình làm, mỗi người cập nhật tiến độ và báo sớm những vướng mắc cần hỗ trợ.

### Câu 2. Cả nhóm tổ chức công việc như thế nào?

> Nhóm em nghiên cứu tính khả thi, chốt phạm vi và phân công trước khi bước vào ba Sprint, mỗi Sprint kéo dài hai tuần. Sprint đầu tập trung vào tìm trạm, Sprint hai vào đặt giữ pin và Sprint ba vào chatbot. Trong mỗi Sprint, nhóm thống nhất yêu cầu, phát triển song song, tích hợp và kiểm thử. Cuối Sprint, nhóm trình diễn kết quả, đối chiếu tiêu chí nghiệm thu và rút kinh nghiệm cho đợt tiếp theo.

### Câu 3. Làm thế nào để các thành viên không phải chờ nhau?

> Nhóm em thống nhất sớm API, cấu trúc dữ liệu và nguyên mẫu giao diện. Ví dụ, khi làm chức năng đặt pin, Frontend có thể dùng dữ liệu giả lập để dựng màn hình xác nhận trong lúc Backend xử lý giao dịch. QA đồng thời chuẩn bị tình huống hai người cùng đặt viên pin cuối. Khi nối với API thật, cả nhóm kiểm tra kết quả trên giao diện và đối chiếu số đơn, số pin trong cơ sở dữ liệu.

## Tài liệu đối chiếu

- [Quy trình quản lý và thực hiện dự án Vinergy](../docs/plans/team-working-process.md)
- [Kế hoạch chi tiết và phân công công việc](../docs/plans/Vinergy_Detail_Plan.pdf)
- [Đặc tả yêu cầu](../docs/requirements/SRS.md) và [ví dụ nghiệm thu](../docs/requirements/Acceptance_Examples_and_Sample_Data.md)
- [Hồ sơ đánh giá Sprint 1](../docs/plans/1.3.4-sprint-1-review.md) và [Sprint 2](../docs/plans/2.3.3-sprint-2-review.md)
- [Kết quả kiểm thử hồi quy và nghiệm thu nội bộ Sprint 3](../docs/plans/3.3.2-regression-and-uat.md)
