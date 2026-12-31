# Vinergy · Ma trận truy vết yêu cầu

**Phạm vi** · [main tại 9b6e004](https://github.com/jethzgg/Vinergy/commit/9b6e004311ad681a3925581f91890ad97f95a8a7) · 3 sprint và phần mở rộng tuần 16 · Đặc tả 0.6.1

**Ví dụ để demo.** Mở US-201 và theo dõi tồn kho 48V tại Bách Khoa. Với 6 pin ban đầu, tạo nháp vẫn còn 6, xác nhận thành công còn 5. Hủy trước hạn hoặc đọc đơn khi hết hạn sẽ đưa kho về 6. Hai cách kết thúc này loại trừ nhau. [Xem ca toàn trình](../../frontend/tests/fullstack-journey.spec.js#L126) và [ca hết hạn](../../frontend/tests/fullstack-journey.spec.js#L361).

[Ma trận chính](#2-ma-trận-chính) · [Yêu cầu phi chức năng](#3-yêu-cầu-phi-chức-năng) · [Thiết kế và mã nguồn](#4-thiết-kế-và-mã-nguồn) · [Kiểm thử và CI](#5-kiểm-thử-và-ci) · [Phạm vi xác minh](#6-phạm-vi-xác-minh)

## 1. Cách đọc

Mỗi dòng nối một hành vi cần nghiệm thu với đặc tả và ca kiểm thử. Chọn mã **US** để xem nguyên văn câu chuyện và tiêu chí trong [Product Backlog](Product_Backlog.md), chọn **AE** để xem dữ liệu và kết quả mong đợi. Dùng tìm kiếm theo mã AE hoặc REG để truy ngược về yêu cầu. Các AC dưới đây tóm tắt tiêu chí trong backlog và giữ nguyên mã gốc của dự án.

```mermaid
flowchart LR
    US["US-201 · Đặt một pin"] --> AC["AC · Nháp chưa giữ pin"]
    AC --> S["FR-06 · BR-06 · UC-02"]
    AC --> A["AE-09 · Kho vẫn còn 6"]
    S --> D["POST /api/v1/reservation-drafts"]
    D --> T["Kiểm thử nháp trên PostgreSQL"]
    A --> T
    T --> C["GitHub Actions · Backend Tests"]
```

- **US** là câu chuyện người dùng, **AC** là tiêu chí nghiệm thu, **AE** là ví dụ nghiệm thu. **EN** là công việc kỹ thuật hoặc bàn giao.
- [SRS](SRS.md) quy định **FR** (yêu cầu chức năng), **BR** (quy tắc nghiệp vụ), **UC** (ca sử dụng) và **NFR** (yêu cầu phi chức năng).
- **REG** là nhóm kiểm thử hồi quy, **DLG** là tình huống hội thoại, **UAT** là ca nghiệm thu nội bộ. Một ca có thể kiểm tra nhiều tiêu chí. Các liên kết tới mã nguồn chỉ ra nơi kiểm tra hành vi. Kết quả thực thi và giới hạn được ghi ở mục 5–6.

## 2. Ma trận chính

| Giai đoạn · Story | Tính năng | AC và kết quả quan sát được | Đặc tả | Ví dụ | Kiểm thử đối chiếu |
|---|---|---|---|---|---|
| S1 · [US-101][s1] | Vị trí | Dùng vị trí được cấp quyền và báo lỗi khi tọa độ thiếu hoặc sai. Nếu từ chối, người lái nhập tay và nhận kết quả theo vị trí mới. | [FR-01][FR], [FR-12][FR], [UC-01][UC01] | [AE-04][AE04], [AE-07a][AE07] | REG-01 · [Nhập tay][st306], [Tọa độ][sv61], [GPS][st435] |
| S1 · [US-102][s1] | Bộ lọc | Báo lỗi khi thiếu dịch vụ, nhóm pin hoặc bán kính sai. Mặc định chỉ xét trạm mở, có thể bỏ giới hạn bán kính. | [FR-02][FR], [BR-02][BR], [BR-03][BR], [UC-01][UC01] | [AE-07][AE07], [AE-07b][AE07], [AE-07c][AE07], [AE-07d][AE07], [AE-07e][AE07] | REG-02 · [Đầu vào][sv78], [Mặc định][svc140] |
| S1 · [US-102][s1] | Tương thích | Khi tìm đổi 48V, loại ST-02 chỉ sạc và ST-04 chỉ hỗ trợ 72V. Giữ ST-05 trong danh sách nhưng khóa đặt vì hết 48V. | [FR-02][FR], [BR-02][BR], [BR-03][BR], [UC-01][UC01] | [AE-01][AE01], [AE-02][AE02], [AE-03][AE03] | REG-02 · [Ba lý do từ chối][journey388] |
| S1 · [US-103][s1] | Danh sách và bản đồ | Từ LOC-01, đổi 48V trong 2 km cho thứ tự ST-01, ST-03, ST-05, ST-06. Sắp theo khoảng cách trước khi làm tròn, hòa thì so mã. Các điểm trên bản đồ khớp danh sách. | [FR-03][FR], [BR-04][BR], [UC-01][UC01] | [AE-01][AE01] | REG-01 · [Thứ tự][svc40], [Đồng hạng][svc54], [Bản đồ][st20] |
| S1 · [US-103][s1] | Kết quả rỗng và lỗi | Tìm ở LOC-03 trong 0,5 km cho danh sách rỗng và xóa điểm cũ. Lỗi máy chủ cho phép thử lại. Nếu chỉ bản đồ lỗi, vẫn xem được danh sách. | [FR-03][FR], [FR-12][FR], [UC-01][UC01] | [AE-05][AE05], [AE-06][AE06], [AE-07f][AE07] | REG-01 · [Rỗng][st284], [Mất nền][st331], [Lỗi API][st449] |
| S1 · [US-104][s1] | Chi tiết và chỉ đường | Hiển thị đúng dịch vụ, nhóm pin, số lượng, trạng thái và khoảng cách. Mở chỉ đường tới đúng tọa độ, không cho giữ cổng sạc. | [FR-04][FR], [BR-01][BR], [BR-02][BR], [BR-03][BR], [UC-01][UC01] | [AE-02][AE02], [AE-03][AE03], [AE-06][AE06] | REG-02 · [Chi tiết][api106], [Điểm đến][st20], [Chỉ sạc][svc90] |
| S1 · [US-105][s1] | Thử nghiệm LLM | Chỉ gọi công cụ đọc được phép. Xử lý trường hợp thiếu đầu vào và nhà cung cấp lỗi. Phạm vi Sprint 1 dừng ở thử nghiệm kỹ thuật. | [FR-05][FR], [BR-10][BR] | [AE-20][AE20], [AE-21][AE21] | [Danh sách cho phép][spike98], [Tìm kiếm][spike201], [báo cáo thử nghiệm](../spikes/LLM_Spike_Report.md) |
| S2 · [US-201][s2] | Lập nháp | Số lượng phải là số nguyên 1. Hiển thị mã và tên trạm, loại pin, số lượng, hạn nháp 5 phút và thời lượng giữ 15 phút. Chưa tạo đơn hoặc trừ kho. | [FR-06][FR], [BR-05][BR], [BR-06][BR], [UC-02][UC02] | [AE-08][AE08], [AE-09][AE09], [AE-09a][AE09] | REG-03 · [Số lượng][val60], [Tồn kho][pg251], [Biểu mẫu][journey126] |
| S2 · [US-201][s2] | Xác nhận | Máy chủ kiểm tra lại trạng thái, dịch vụ, nhóm pin và tồn kho. Một giao dịch tạo đơn ACTIVE và trừ một pin. Khi từ chối, giữ nguyên dữ liệu. | [FR-06][FR], [BR-07][BR], [UC-02][UC02] | [AE-10][AE10], [AE-10a][AE10] | REG-02, REG-03 · [Thành công][pg331], [Trạm thay đổi][pg418], [Hoàn tác][pg501] |
| S2 · [US-201][s2] | Hai thời hạn | Nháp tạo 10:00 hết hiệu lực lúc 10:05. Nếu đã xác nhận lúc 10:04, đơn vẫn ACTIVE lúc 10:05 và giữ tới 10:19. Xác nhận mới đúng hạn nháp bị từ chối. | [FR-06][FR], [BR-06][BR], [BR-07][BR], [UC-02][UC02] | [AE-09a][AE09], [AE-10b][AE10] | REG-03 · [Hạn nháp][pg365], [Hạn giữ][pg356], [Thời điểm lấy khóa][pg609] |
| S2 · [US-201][s2] | Viên cuối | Hai người cùng xác nhận khi còn một pin chỉ tạo được một đơn. Kho về 0, người còn lại nhận lý do hết pin. | [FR-06][FR], [BR-07][BR], [NFR-01][NFR], [UC-02][UC02] | [AE-13][AE13] | REG-04, REG-08 · [Tranh chấp][pg520], [UAT-01][UAT01] |
| S2 · [US-201][s2] | Ràng buộc nháp | Từ chối nháp hết hạn, sai chủ, sai nội dung hoặc đã dùng. Hai khóa khác nhau cùng xác nhận một nháp vẫn chỉ tạo một đơn. | [FR-06][FR], [BR-06][BR], [BR-08][BR], [UC-02][UC02] | [AE-17][AE17] | [Nội dung][pg379], [Chủ nháp][pg396], [Hai khóa][pg558], [Sau hủy hoặc hết hạn][qa433] |
| S2 · [US-202][s2] | Đơn của tôi | Chỉ chủ đơn xem hoặc hủy được. Máy chủ xác định chủ đơn từ phiên. | [FR-07][FR], [BR-10][BR], [UC-03][UC03] | [AE-14][AE14] | REG-09 · [Đọc đơn][pg1070], [Hủy đơn][pg1017], [UAT-03][UAT03] |
| S2 · [US-202][s2] | Gửi lại yêu cầu | Cùng khóa và nội dung trả về đúng đơn cũ, kể cả sau khi mất phản hồi. Đổi nội dung dưới cùng khóa gây xung đột. | [FR-07][FR], [BR-06][BR], [BR-08][BR], [UC-02][UC02], [UC-03][UC03] | [AE-11][AE11], [AE-12][AE12], [AE-17][AE17] | REG-10 · [Gửi lại][pg437], [Xung đột][pg465], [Đồng thời][pg546] |
| S2 · [US-202][s2] | Hai đơn độc lập | Cùng USER-A, hai nháp ST-01 hợp lệ và hai khóa riêng tạo hai mã đơn. Kho 48V từ 6 xuống 4. | [FR-07][FR], [BR-06][BR], [BR-08][BR], [UC-02][UC02] | [AE-11a][AE11] | [Hai đơn cùng trạm][pg479] |
| S2 · [US-203][s2] | Hủy trước hạn | Chủ đơn hủy khi còn hiệu lực. ACTIVE chuyển thành CANCELLED, hoàn đúng một pin. Hủy lặp hoặc quét lại giữ nguyên kho. | [FR-08][FR], [BR-09][BR], [UC-03][UC03] | [AE-15][AE15], [AE-16a][AE16] | REG-03 · [Trước hạn][qa484], [Hủy đồng thời][pg884] |
| S2 · [US-204][s2] | Hết hạn | Đọc, gửi lại hoặc hủy tại hay sau hạn phải trả EXPIRED cho đơn quá hạn chưa hủy. Xử lý nền và hủy đồng thời chỉ hoàn một lần. | [FR-09][FR], [BR-08][BR], [BR-09][BR], [UC-03][UC03] | [AE-11][AE11], [AE-16][AE16], [AE-16b][AE16], [AE-16c][AE16], [AE-16d][AE16] | REG-04 · [Đúng hạn][qa507], [Quét lại][worker7], [Tranh chấp][qa592], [Tải lại][journey361] |
| S3 · [US-301][s3] | Tìm qua chat | Hỏi lại khi thiếu vị trí, dịch vụ hoặc nhóm pin. Hiển thị kết quả máy chủ xếp hạng, phân biệt hết pin với không tương thích. | [FR-10][FR], [BR-03][BR], [BR-10][BR], [UC-04][UC04] | [AE-18][AE18], [AE-19][AE19], [AE-20][AE20] | REG-05 · [Tìm kiếm][reg428], [Thiếu ngữ cảnh][reg614], [UAT-04][UAT04] |
| S3 · [US-302][s3] | Chọn trạm | Tại ST-02, hỏi sạc trả ST-02. Khi chuyển sang đặt 48V, đề xuất ST-03. Nếu không đủ tầm di chuyển thì không tự nới bán kính hay tạo nháp. | [FR-11][FR], [BR-02][BR], [BR-03][BR], [BR-07][BR], [UC-04][UC04] | [AE-18][AE18], [AE-19][AE19] | REG-06 · [Gần nhất][pg271], [Bán kính][pg281], [UAT-02][UAT02], [UAT-04][UAT04] |
| S3 · [US-302][s3] | Xác nhận qua chat | Chat lập nháp, người dùng xác nhận. Kiểm tra lại kho, không cho đổi nội dung hoặc tạo trùng. Chỉ báo thành công khi có mã đơn từ máy chủ. | [FR-11][FR], [BR-06][BR], [BR-07][BR], [BR-08][BR], [BR-09][BR], [BR-10][BR], [UC-04][UC04] | [AE-09][AE09], [AE-10][AE10], [AE-11][AE11], [AE-12][AE12], [AE-13][AE13], [AE-17][AE17], [AE-20][AE20] | REG-07, REG-08 · [Đổi nháp][reg266], [Hai kênh][reg102], [UAT-01][UAT01] |
| S3 · [US-303][s3] | Phục hồi sau lỗi | Lỗi công cụ đọc cho phép dùng biểu mẫu. Khi chưa biết kết quả xác nhận, đối soát bằng khóa cũ trước khi kết luận. | [FR-12][FR], [BR-08][BR], [NFR-02][NFR], [NFR-03][NFR], [UC-04][UC04] | [AE-05][AE05], [AE-06][AE06], [AE-21][AE21] | REG-10 · [Lỗi công cụ][reg635], [Mất phản hồi][journey195], [Hết kho sau xác nhận][journey259] |
| S3 · [US-304][s3] | Khả năng sử dụng và riêng tư | Điều khiển bằng bàn phím, hiển thị nhãn mô phỏng đúng vị trí, bảo vệ dữ liệu phiên và hội thoại. Áp dụng từ khi từng tính năng xuất hiện. | [BR-01][BR], [NFR-03][NFR], [NFR-04][NFR], [NFR-05][NFR] | [AE-23][AE23] | REG-09, REG-12 · [Tiêu điểm][orders92], [UAT-03][UAT03], [UAT-05][UAT05] · Xem mục 3 |
| W16 · [US-305][w16] | Đăng nhập | Chọn tài khoản demo hoặc Google khi được cấu hình. Xử lý từ chối đăng nhập, cấp phiên, thu hồi khi đăng xuất và chặn phiên cũ. | [FR-14][FR], [NFR-03][NFR], [UC-05][UC05] | [AE-25][AE25], [AE-23f][AE23] | [Chọn tài khoản][login32], [Callback][auth161], [Google giả lập][oauth7] |
| W16 · [US-306][w16] | Đối tác mô phỏng | Mã liên kết phải thuộc phiên. Chặn liên kết trùng và hủy sai chủ. Chủ tài khoản có thể hủy. Giới hạn tần suất ghi. | [FR-15][FR], [BR-01][BR], [NFR-03][NFR], [UC-05][UC05] | [AE-26][AE26], [AE-23f][AE23] | [API GREENSM][auth294], [giới hạn tần suất](../../backend/tests/test_auth_rate_limit.py) · Xem mục 6 |

## 3. Yêu cầu phi chức năng

| Mã | Phạm vi kiểm tra | Đối chiếu và giới hạn |
|---|---|---|
| [NFR-01][NFR] | [US-201][s2], [US-202][s2], [US-203][s2], [US-204][s2] · Toàn vẹn đơn và kho | [AE-11][AE11], [AE-13][AE13], [AE-16d][AE16] · REG-04 và REG-08. Đếm cả số đơn và tồn kho sau [hai xác nhận đồng thời][reg102] và [hủy cạnh tranh với hết hạn][qa592]. |
| [NFR-02][NFR] | [US-101][s1], [US-103][s1], [US-303][s3] · Khả năng phục hồi | [AE-04][AE04], [AE-05][AE05], [AE-06][AE06], [AE-21][AE21] · REG-01 và REG-10. Có [danh sách khi mất bản đồ][st331] và [đối soát đơn][journey195]. Ca tải lại bản đồ từng thất bại ở CI, xem mục 5. |
| [NFR-03][NFR] | [US-304][s3], [US-305][w16], [US-306][w16] · Bảo mật | [AE-23a][AE23], [AE-23b][AE23], [AE-23f][AE23] · REG-09 kiểm tra [phiên, CSRF, CORS][reg320]. Có [kiểm thử hạn mức](../../backend/tests/test_auth_rate_limit.py). Chưa xác minh toàn bộ log, gói phát hành và giới hạn khóa của từng môi trường bản đồ. |
| [NFR-04][NFR] | [US-101][s1], [US-304][s3] · Quyền riêng tư | [AE-23c][AE23] · [Từ chối vị trí][st306] và [dữ liệu hội thoại][reg320]. SRS §8 ghi quyết định về GPS và lịch sử chat. Phần §7 vẫn ghi chính sách lưu giữ đang chờ chốt. Cần đối chiếu cấu hình log thực tế. |
| [NFR-05][NFR] | [US-304][s3] · Bàn phím, màn hình nhỏ và nhãn | [AE-23d][AE23], [AE-23e][AE23] · REG-12. [UAT-05][UAT05] kiểm tra bố cục 320 px, Escape và nhãn ở đầu chat. Phạm vi nhãn trên hộp thoại đặt pin, kết quả và đối tác cần bằng chứng riêng. |
| [NFR-06][NFR] | [EN-105][engineering] · Hiệu năng | [AE-24][AE24] · [Số liệu Sprint 3](../plans/evidence-3.3.2/ae-24-latency.md) ghi trung vị và p95 trên 18 trạm. Chưa đo dịch vụ Maps và Gemini bên ngoài hoặc xác minh ngưỡng nghiệm thu cho chúng. |
| [NFR-07][NFR] | [EN-104][engineering] · Khả năng tái lập | [AE-22][AE22] · REG-11. [Ba vòng đặt lại][demo115], [chặn thao tác sai][demo131] và [hoàn tác khi lỗi][demo166] trên cơ sở dữ liệu biệt lập. |
| [NFR-08][NFR] | [EN-103][engineering] · Truy vết và độ bao phủ | [AE-24][AE24] · REG-12. [Báo cáo độ bao phủ](../plans/evidence-3.3.2/coverage-backend.json) và [hồ sơ Sprint 3](../plans/3.3.2-regression-and-uat.md) ghi 96,53% tổng hợp dòng và nhánh cho `backend/app/` tại lần đo đó. CI #86 không đo lại chỉ số này. |

## 4. Thiết kế và mã nguồn

Các đường dẫn API dưới đây có tiền tố `/api/v1`. Xem [kiến trúc](../architecture/architecture.md), [hợp đồng API](../architecture/api_contracts.md) và [sơ đồ UML](../design/UML_Diagrams.md) để lần từ thao tác giao diện tới dịch vụ.

| Phạm vi | Giao diện, thiết kế | API hoặc công cụ | Phần xử lý |
|---|---|---|---|
| [US-101][s1], [US-102][s1], [US-103][s1], [US-104][s1] | [Tìm trạm](../../frontend/src/StationFinder.jsx), [bản đồ](../../frontend/src/StationMap.jsx), [chi tiết](../../frontend/src/DetailDrawer.jsx) | [§4.3](../architecture/api_contracts.md#43-tìm-kiếm-và-lọc-trạm--get-apiv1stations) · `GET /stations`, `GET /stations/{station_id}` | [Kiểm tra đầu vào](../../backend/app/stations/validation.py), [nghiệp vụ](../../backend/app/stations/domain.py), [tìm kiếm](../../backend/app/stations/service.py) |
| [US-105][s1] | [Thử nghiệm gọi công cụ](../spikes/LLM_Spike_Report.md) | `POST /spike/llm-chat` | [Router thử nghiệm](../../backend/app/llm/spike_router.py) |
| [US-201][s2] | [Thiết kế đặt pin](../design/Reservation_Design.md), [biểu mẫu](../../frontend/src/components/ReservationFormModal.jsx), [kết quả](../../frontend/src/components/ReservationResultModal.jsx) | [§6.1](../architecture/api_contracts.md#61-endpoints) · `POST /reservation-drafts`, `POST /reservations` | [Tạo nháp](../../backend/app/reservations/service.py#L86), [xác nhận](../../backend/app/reservations/service.py#L180), [giao dịch](../../backend/app/reservations/store.py) |
| [US-202][s2], [US-203][s2], [US-204][s2] | [Quản lý đơn](../../frontend/src/components/OrderManagement.jsx), [yêu cầu chờ đối soát](../../frontend/src/lib/pendingConfirmations.js) | §6.8–6.10 · `GET /reservations`, `GET /reservations/{reservation_id}`, `POST /reservations/{reservation_id}/cancel` | [Hủy](../../backend/app/reservations/service.py#L281), [quét hết hạn](../../backend/app/reservations/expiry_worker.py), [mốc thời gian](../../backend/app/reservations/config.py) |
| [US-301][s3], [US-302][s3], [US-303][s3] | [Thiết kế chat](../design/Chat_UI_Design.md), [thẻ xác nhận](../../frontend/src/components/chat/DraftConfirmChatCard.jsx), [biểu mẫu dự phòng](../../frontend/src/components/chat/ManualFormFallbackCard.jsx) | §5.6 · `POST /chat` và API đặt pin chung ở §6 | [Điều phối](../../backend/app/llm/orchestrator.py), [gọi công cụ](../../backend/app/llm/tool_adapter.py), [giới hạn](../../backend/app/llm/limits.py) |
| [US-304][s3] | [Bàn phím](../../frontend/src/lib/useDialogFocusTrap.js), [khung chat](../../frontend/src/components/chat/ChatPanel.jsx), [thông báo đặt pin](../../frontend/src/components/ReservationResultModal.jsx) | [BR-01][BR], [NFR-03][NFR], [NFR-04][NFR], [NFR-05][NFR] áp dụng xuyên suốt | [Kiểm tra đầu vào chat](../../backend/app/llm/turn_input.py), [phiên người lái](../../frontend/src/lib/useDriverSession.js) |
| [US-305][w16], [US-306][w16] | [Đăng nhập](../../frontend/src/components/DemoSessionBar.jsx), [đối tác](../../frontend/src/components/PartnerLinkModal.jsx) | §3.1, §3.5–3.8 · `/demo-session`, `/auth/*`, `/driver/links/*` | [Phiên demo](../../backend/app/demo_session_router.py), [router xác thực](../../backend/app/auth/router.py), [dịch vụ](../../backend/app/auth/service.py) |

### Công việc kỹ thuật và bàn giao

| Mã | Đầu ra cần đối chiếu | Bằng chứng hoặc nội dung còn mở |
|---|---|---|
| [EN-101][engineering] | SRS, kiến trúc, dữ liệu và hợp đồng công cụ | [Thiết kế dữ liệu](../design/Database_Design.md), [18 trạm](../../data/seed_stations_v0.json), [lược đồ công cụ](../architecture/tool_schemas.json) |
| [EN-102][engineering] | Khung ứng dụng và CI | [Hướng dẫn chạy](../../README.md), [workflow](../../.github/workflows/ci.yml), [kiểm tra dữ liệu](../../db/check_seed.py) |
| [EN-103][engineering] | Kế hoạch và bằng chứng nghiệm thu | [Tìm trạm](../plans/1.3.3-search-verification.md), [đặt pin](../plans/2.3.2-reservation-verification.md), [hồi quy](../plans/3.3.2-regression-and-uat.md), [đối chiếu W16](../../2026-12-30_DRIFT_CLOSURE.md) |
| [EN-104][engineering] | [FR-13][FR], [NFR-07][NFR] · Nạp và đặt lại dữ liệu biệt lập | [AE-22][AE22] · [Công cụ](../../scripts/demo_database.py), [hướng dẫn](../plans/3.2.3-demo-runbook.md), [kiểm thử PostgreSQL][demo115] |
| [EN-105][engineering] | [NFR-06][NFR] · Đo theo từng thành phần | [AE-24][AE24] · [Dữ liệu đo](../plans/evidence-3.3.2/ae-24-latency.csv). Cần phân biệt kết quả đo và ngưỡng cam kết. |
| [EN-106][engineering] | Hồ sơ phát hành, báo cáo và diễn tập | [Slide](../../presentation/Vinergy_IT4082E_HUST.pptx), [quy trình](../../presentation/quy-trinh-lam-viec.md). Chưa xác minh video, việc đóng băng bản phát hành và buổi diễn tập. |
| [EN-107][engineering] | Chỉ dẫn cho mô hình, lược đồ công cụ và hội thoại mẫu | [System prompt](../prompts/system_prompt_v1.md), [10 hội thoại](../plans/3.1.1-llm-prompt-and-dialogues.md), [test đồng bộ tài nguyên](../../backend/tests/test_prompt_and_schemas_3_1_1.py) |

## 5. Kiểm thử và CI

### Từ hội thoại đến ca nghiệm thu

[Bộ tình huống tiếng Việt](../plans/3.3.1-vietnamese-dialogue-and-regression-cases.md) mô tả đầu vào. [Báo cáo Sprint 3, mục 3](../plans/3.3.2-regression-and-uat.md) ghi kết quả theo nhóm. Các liên kết UAT dưới đây mở trực tiếp ca Playwright tương ứng. Một ca UAT có thể chỉ bao phủ một phần của nhóm.

| Hành vi | Mã hội thoại | Kiểm thử liên quan |
|---|---|---|
| Tìm sạc, lọc, xem chi tiết, trạm đóng cửa và kết quả rỗng | DLG-01, DLG-02, DLG-03, DLG-04, DLG-05 | REG-05 · [Tìm và xem][reg428], [Hiện trạm đóng cửa][reg699] |
| Hỏi lại khi thiếu vị trí, nhóm pin hoặc chỉ có tên xe | DLG-11, DLG-12, DLG-13, DLG-14 | REG-05 · [Thiếu thông tin][reg614], [Tên xe][reg752], [UAT-04][UAT04] |
| Chọn trạm đủ điều kiện, chuyển sạc sang đổi pin | DLG-07, DLG-15, DLG-16, DLG-17, DLG-18, DLG-19 | REG-06 · [UAT-02][UAT02] kiểm tra ST-02 → ST-03. [UAT-04][UAT04] kiểm tra bán kính 0,5 km. |
| Lập nháp, đổi trạm, tạo thêm đơn độc lập | DLG-06, DLG-08, DLG-24 | REG-07 · [Thay đổi nháp][reg266], [Xác nhận trong chat][journey101], [Hai đơn][pg479] |
| Chặn số lượng sai, yêu cầu ngoài phạm vi và trạm không đủ điều kiện | DLG-09, DLG-10, DLG-20, DLG-21 | [Kiểm tra ý định][reg514], [Kiểm tra trạm][reg555], [UAT-04][UAT04]. Khi có hai mã trạm, hệ thống hỏi lại. |
| Tranh viên pin cuối | DLG-22 | REG-08 · [UAT-01][UAT01] cho B xác nhận trước A. [Ca backend][reg102] dùng hai luồng xác nhận đồng thời. |
| Chặn giả mạo, thiếu phiên, đổi tài khoản | DLG-25, DLG-26 | REG-09 · [Phiên][reg320], [Trạm giả][reg555], [UAT-03][UAT03] kiểm tra cách ly đơn và hội thoại. |
| Mất phản hồi, lỗi dịch vụ, hạn mức và công cụ bị cấm | DLG-23, DLG-27, DLG-28, DLG-29, DLG-30 | REG-10 · [Đối soát][journey195], [Lỗi nhà cung cấp][reg635], [kiểm thử phục hồi](../../backend/tests/test_llm_resilience_3_2_1.py) |

### GitHub Actions · [Vinergy CI #86](https://github.com/jethzgg/Vinergy/actions/runs/52883775296)

| Bằng chứng tại `9b6e004` | Kết quả |
|---|---|
| [Kiểm tra schema và seed](https://github.com/jethzgg/Vinergy/actions/runs/52883775296/job/163718644096) và [build frontend](https://github.com/jethzgg/Vinergy/actions/runs/52883775296/job/163718644021) | Cả hai job đạt. `check_seed.py` dùng SQLite trong bộ nhớ. REG-11 có bộ kiểm thử PostgreSQL riêng. |
| [Backend Tests](https://github.com/jethzgg/Vinergy/actions/runs/52883775296/job/163718643697) | 830 ca đạt, 2 cảnh báo. Workflow cung cấp PostgreSQL 18 cho kiểm thử tích hợp. |
| [Frontend E2E lần đầu](https://github.com/jethzgg/Vinergy/actions/runs/52883775296/job/163718644388) | 77 đạt, 1 lỗi tại [thao tác tải lại bản đồ][st246]. Hai bước full-stack và PWA bị bỏ qua. |
| [Frontend E2E chạy lại](https://github.com/jethzgg/Vinergy/actions/runs/52883775296/job/163755044915) | 78 ca frontend, 13 ca full-stack và 1 ca PWA đạt. Kết quả cuối của workflow là **thành công**. Lỗi chờ nút tải lại vẫn có thể tái diễn. |

## 6. Phạm vi xác minh

**Độ phủ truy vết theo mã** được tính bằng số mã gốc có ít nhất một dòng đối chiếu trong các bảng trên, chia cho số mã trong tài liệu nguồn. Mỗi mã chỉ tính một lần. Chỉ số này cho biết khả năng tìm lại yêu cầu và bằng chứng, chưa đủ để kết luận mọi tiêu chí đã đạt.

| Nguồn | Số mã có liên kết đối chiếu |
|---|---|
| Product Backlog | 15/15 US · 7/7 EN |
| SRS | 15/15 FR · 10/10 BR · 5/5 UC · 8/8 NFR |
| Ví dụ nghiệm thu | 26/26 AE chính · 20/20 mã con có hậu tố chữ cái |
| Kế hoạch và báo cáo kiểm thử | 12/12 REG · 30/30 DLG · 5/5 UAT |

**Các giới hạn cần nêu khi demo**

- **Hai đơn.** AE-11a có bằng chứng cho hai đơn độc lập của cùng người tại ST-01. Kịch bản giữ đồng thời ở hai trạm khác nhau chưa được xác minh riêng trong bảng này.
- **Thời điểm hoàn pin.** Theo [SRS §8](SRS.md#8-truy-vết-và-các-quyết-định-còn-mở), 60 giây là mục tiêu sau khi hết hạn. Chưa xác minh độ trễ thực tế trên production.
- **Xác thực và đối tác.** AE-25 dùng Google giả lập trong ca toàn trình. AE-26 có bằng chứng API với GREENSM. Chưa xác minh Google thật qua HTTPS, quy trình liên kết trọn vẹn trên giao diện hoặc hai đối tác GRAB và BE. Xem [D05](../../2026-12-30_DRIFT_CLOSURE.md).
- **Giao diện.** Phạm vi UAT-05 hiện tại chỉ kiểm tra nội dung nhãn trong chat. [Đối chiếu D02 và D03](../../2026-12-30_DRIFT_CLOSURE.md) cũng ghi câu hỏi còn mở về cảnh báo trên từng thẻ chat. Chưa xác minh cài PWA thủ công trên thiết bị thật.

[st306]: ../../frontend/tests/stations.spec.js#L306
[sv61]: ../../backend/tests/test_station_validation.py#L61
[st435]: ../../frontend/tests/stations.spec.js#L435
[sv78]: ../../backend/tests/test_station_validation.py#L78
[svc140]: ../../backend/tests/test_station_service.py#L140
[journey388]: ../../frontend/tests/fullstack-journey.spec.js#L388
[svc40]: ../../backend/tests/test_station_service.py#L40
[svc54]: ../../backend/tests/test_station_service.py#L54
[st20]: ../../frontend/tests/stations.spec.js#L20
[st284]: ../../frontend/tests/stations.spec.js#L284
[st331]: ../../frontend/tests/stations.spec.js#L331
[st449]: ../../frontend/tests/stations.spec.js#L449
[api106]: ../../backend/tests/test_stations_api.py#L106
[svc90]: ../../backend/tests/test_station_service.py#L90
[spike98]: ../../backend/tests/test_llm_spike.py#L98
[spike201]: ../../backend/tests/test_llm_spike.py#L201
[val60]: ../../backend/tests/test_reservation_validation.py#L60
[pg251]: ../../backend/tests/test_reservations_postgres.py#L251
[journey126]: ../../frontend/tests/fullstack-journey.spec.js#L126
[pg331]: ../../backend/tests/test_reservations_postgres.py#L331
[pg418]: ../../backend/tests/test_reservations_postgres.py#L418
[pg501]: ../../backend/tests/test_reservations_postgres.py#L501
[pg365]: ../../backend/tests/test_reservations_postgres.py#L365
[pg356]: ../../backend/tests/test_reservations_postgres.py#L356
[pg609]: ../../backend/tests/test_reservations_postgres.py#L609
[pg520]: ../../backend/tests/test_reservations_postgres.py#L520
[pg379]: ../../backend/tests/test_reservations_postgres.py#L379
[pg396]: ../../backend/tests/test_reservations_postgres.py#L396
[pg558]: ../../backend/tests/test_reservations_postgres.py#L558
[qa433]: ../../backend/tests/test_reservation_qa_2_3.py#L433
[pg1070]: ../../backend/tests/test_reservations_postgres.py#L1070
[pg1017]: ../../backend/tests/test_reservations_postgres.py#L1017
[pg437]: ../../backend/tests/test_reservations_postgres.py#L437
[pg465]: ../../backend/tests/test_reservations_postgres.py#L465
[pg546]: ../../backend/tests/test_reservations_postgres.py#L546
[pg479]: ../../backend/tests/test_reservations_postgres.py#L479
[qa484]: ../../backend/tests/test_reservation_qa_2_3.py#L484
[pg884]: ../../backend/tests/test_reservations_postgres.py#L884
[qa507]: ../../backend/tests/test_reservation_qa_2_3.py#L507
[worker7]: ../../backend/tests/test_expiry_worker.py#L7
[qa592]: ../../backend/tests/test_reservation_qa_2_3.py#L592
[journey361]: ../../frontend/tests/fullstack-journey.spec.js#L361
[reg428]: ../../backend/tests/test_regression_uat_3_3_2.py#L428
[reg614]: ../../backend/tests/test_regression_uat_3_3_2.py#L614
[pg271]: ../../backend/tests/test_reservations_postgres.py#L271
[pg281]: ../../backend/tests/test_reservations_postgres.py#L281
[reg266]: ../../backend/tests/test_regression_uat_3_3_2.py#L266
[reg102]: ../../backend/tests/test_regression_uat_3_3_2.py#L102
[reg635]: ../../backend/tests/test_regression_uat_3_3_2.py#L635
[journey195]: ../../frontend/tests/fullstack-journey.spec.js#L195
[journey259]: ../../frontend/tests/fullstack-journey.spec.js#L259
[orders92]: ../../frontend/tests/orders.spec.js#L92
[login32]: ../../frontend/tests/auth-session.spec.js#L32
[auth161]: ../../backend/tests/test_driver_auth.py#L161
[oauth7]: ../../frontend/tests/fullstack-auth.spec.js#L7
[auth294]: ../../backend/tests/test_driver_auth.py#L294
[reg320]: ../../backend/tests/test_regression_uat_3_3_2.py#L320
[demo115]: ../../backend/tests/test_demo_database_3_2_3.py#L115
[demo131]: ../../backend/tests/test_demo_database_3_2_3.py#L131
[demo166]: ../../backend/tests/test_demo_database_3_2_3.py#L166
[reg699]: ../../backend/tests/test_regression_uat_3_3_2.py#L699
[reg752]: ../../backend/tests/test_regression_uat_3_3_2.py#L752
[journey101]: ../../frontend/tests/fullstack-journey.spec.js#L101
[reg514]: ../../backend/tests/test_regression_uat_3_3_2.py#L514
[reg555]: ../../backend/tests/test_regression_uat_3_3_2.py#L555
[st246]: ../../frontend/tests/stations.spec.js#L246
[s1]: Product_Backlog.md#sprint-1--ngày-215-tháng-11-năm-2026
[FR]: SRS.md#4-yêu-cầu-chức-năng
[UC01]: SRS.md#uc-01--tìm-trạm-phù-hợp
[AE04]: Acceptance_Examples_and_Sample_Data.md#ae-04--từ-chối-quyền-vị-trí-và-nhập-vị-trí-thủ-công
[AE07]: Acceptance_Examples_and_Sample_Data.md#ae-07--dữ-liệu-đầu-vào-không-hợp-lệ
[BR]: SRS.md#3-quy-tắc-nghiệp-vụ
[AE01]: Acceptance_Examples_and_Sample_Data.md#ae-01--tìm-trạm-tương-thích-và-sắp-xếp-đúng
[AE02]: Acceptance_Examples_and_Sample_Data.md#ae-02--phân-biệt-không-tương-thích-với-hết-pin
[AE03]: Acceptance_Examples_and_Sample_Data.md#ae-03--tách-biệt-sạc-và-đổi-pin
[AE05]: Acceptance_Examples_and_Sample_Data.md#ae-05--kết-quả-rỗng-khác-với-lỗi-máy-chủ
[AE06]: Acceptance_Examples_and_Sample_Data.md#ae-06--chỉ-bản-đồ-gặp-lỗi-thì-danh-sách-vẫn-hoạt-động
[AE20]: Acceptance_Examples_and_Sample_Data.md#ae-20--công-cụ-không-được-tự-tạo-dữ-liệu-làm-căn-cứ
[AE21]: Acceptance_Examples_and_Sample_Data.md#ae-21--lỗi-llmcông-cụ-và-chưa-rõ-kết-quả-thay-đổi-dữ-liệu
[s2]: Product_Backlog.md#sprint-2--ngày-1629-tháng-11-năm-2026
[UC02]: SRS.md#uc-02--đặt-một-pin
[AE08]: Acceptance_Examples_and_Sample_Data.md#ae-08--số-lượng-phải-đúng-bằng-số-nguyên-một
[AE09]: Acceptance_Examples_and_Sample_Data.md#ae-09--đề-xuất-đặt-pin-không-giữ-tồn-kho
[AE10]: Acceptance_Examples_and_Sample_Data.md#ae-10--xác-nhận-và-giữ-pin-đúng-một-lần-bằng-thao-tác-nguyên-tử
[NFR]: SRS.md#7-yêu-cầu-phi-chức-năng-và-kế-hoạch-kiểm-chứng
[AE13]: Acceptance_Examples_and_Sample_Data.md#ae-13--cạnh-tranh-đặt-viên-pin-cuối-cùng
[UAT01]: ../../frontend/tests/fullstack-regression-uat-3-3-2.spec.js#L94
[AE17]: Acceptance_Examples_and_Sample_Data.md#ae-17--xác-nhận-hết-hiệu-lực-hoặc-bị-thay-đổi
[UC03]: SRS.md#uc-03--xem-hủy-hoặc-xử-lý-hết-hạn-đơn-của-mình
[AE14]: Acceptance_Examples_and_Sample_Data.md#ae-14--bên-gọi-không-được-tự-khai-quyền-sở-hữu
[UAT03]: ../../frontend/tests/fullstack-regression-uat-3-3-2.spec.js#L189
[AE11]: Acceptance_Examples_and_Sample_Data.md#ae-11--gửi-lại-sau-khi-mất-phản-hồi-phải-trả-về-cùng-đơn
[AE12]: Acceptance_Examples_and_Sample_Data.md#ae-12--nội-dung-thay-đổi-không-được-dùng-lại-khóa
[AE15]: Acceptance_Examples_and_Sample_Data.md#ae-15--hủy-đơn-chỉ-hoàn-lại-pin-một-lần
[AE16]: Acceptance_Examples_and_Sample_Data.md#ae-16--mốc-hết-hạn-và-cạnh-tranh-giữa-hủy-với-hết-hạn
[s3]: Product_Backlog.md#sprint-3--ngày-30-tháng-1113-tháng-12-năm-2026
[UC04]: SRS.md#uc-04--yêu-cầu-tìm-trạm-hoặc-đặt-pin-qua-hội-thoại
[AE18]: Acceptance_Examples_and_Sample_Data.md#ae-18--trạm-gần-nhất-khi-tìm-kiếm-khác-trạm-gần-nhất-đủ-điều-kiện-đặt-pin
[AE19]: Acceptance_Examples_and_Sample_Data.md#ae-19--hai-yêu-cầu-tiếng-việt-mục-tiêu
[UAT04]: ../../frontend/tests/fullstack-regression-uat-3-3-2.spec.js#L218
[UAT02]: ../../frontend/tests/fullstack-regression-uat-3-3-2.spec.js#L145
[AE23]: Acceptance_Examples_and_Sample_Data.md#ae-23--khóa-truy-cập-quyền-riêng-tư-và-thao-tác-bàn-phím
[UAT05]: ../../frontend/tests/fullstack-regression-uat-3-3-2.spec.js#L261
[w16]: Product_Backlog.md#phần-mở-rộng-tích-hợp-w16--xác-thực-google--liên-kết-đối-tác-14122026
[UC05]: SRS.md#uc-05--đăng-nhập-phiên-thống-nhất-và-liên-kết-đối-tác-mô-phỏng
[AE25]: Acceptance_Examples_and_Sample_Data.md#ae-25--đăng-nhập-và-thu-hồi-phiên
[AE26]: Acceptance_Examples_and_Sample_Data.md#ae-26--liên-kết-và-hủy-liên-kết-đối-tác-mô-phỏng
[engineering]: Product_Backlog.md#công-việc-kỹ-thuật-và-phát-hành-bắt-buộc
[AE24]: Acceptance_Examples_and_Sample_Data.md#ae-24--đo-hiệu-năng-không-đưa-ra-cam-kết-thiếu-căn-cứ
[AE22]: Acceptance_Examples_and_Sample_Data.md#ae-22--đặt-lại-dữ-liệu-mẫu-độc-lập-và-tái-lập-được
