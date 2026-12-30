# Đặc tả yêu cầu phần mềm Vinergy

Phiên bản 0.6.1. Cập nhật ngày 30 tháng 12 năm 2026. **Sprint 1, Sprint 2 và Sprint 3 đã triển khai và nghiệm thu kỹ thuật; phần hoàn thiện UX, Google OAuth 2.0 và liên kết đối tác mô phỏng đã tích hợp trên `main`.** Người phụ trách: M1; người rà soát đề xuất: M2, M4 và M7. Tài liệu mô tả yêu cầu của ba sprint và bản phát hành W16. Phần tìm kiếm Sprint 1 được đối chiếu trong [báo cáo Sprint 1](../plans/1.3.4-sprint-1-review.md); phần đặt pin Sprint 2 được tổng hợp trong [báo cáo Sprint 2 (2.3.3)](../plans/2.3.3-sprint-2-review.md); phần hồi quy/UAT Sprint 3 nằm trong [báo cáo 3.3.2](../plans/3.3.2-regression-and-uat.md).

## 1. Mục đích, phạm vi và cơ sở yêu cầu

Vinergy là bản trình diễn ứng dụng web phục vụ đồ án, dùng để tìm trạm sạc/đổi pin và đặt giữ **đúng một pin** tại trạm đổi pin đủ điều kiện. Ứng dụng sử dụng 18 bản ghi trạm mô phỏng tại khu vực Hà Nội, hai nhóm xe/pin (`FAM_A` — `LFP 48V` và `FAM_B` — `LFP 72V`), bản đồ MapLibre GL kết hợp chỉ đường Google Maps URL, xác thực phiên (Google OAuth 2.0 PKCE/OIDC hoặc tài khoản demo) và chatbot có phạm vi hoạt động giới hạn.

Đây là tài liệu yêu cầu chính cho nhiệm vụ **1.1.1, D1–D3, ngày 2–4 tháng 11 năm 2026**. Tài liệu liên quan: [Danh sách yêu cầu sản phẩm](Product_Backlog.md) và [Ví dụ nghiệm thu và dữ liệu mẫu](Acceptance_Examples_and_Sample_Data.md). Nguồn lịch thực hiện: [kế hoạch tổng](../../../Vinergy_Project_Plan.xlsx) và [kế hoạch sprint chi tiết](../../../Vinergy_Detail_Plan.xlsx).

| Phần sản phẩm bàn giao | Khoảng thời gian cố định | Kết quả bắt buộc |
| --- | --- | --- |
| Sprint 1, W10–11 | 2–15/11/2026 | Tìm kiếm/danh sách/bản đồ, yêu cầu/thiết kế/dữ liệu, thử nghiệm kỹ thuật gọi công cụ bằng LLM |
| Sprint 2, W12–13 | 16–29/11/2026 | Đặt pin qua biểu mẫu, quyền sở hữu đơn, hủy/hết hạn, tính toàn vẹn tồn kho |
| Sprint 3, W14–15 | 30/11–13/12/2026 | Chatbot hoàn chỉnh trong phạm vi giới hạn, kiểm thử hồi quy, kiểm thử chấp nhận người dùng nội bộ, chốt phiên bản phát hành |
| W16 | Chỉ ngày 17/12/2026, D46 | Một buổi thuyết trình/hỏi đáp và chia sẻ tài liệu đã chuẩn bị |

Trong phạm vi: vị trí hiện tại/nhập thủ công, lọc theo dịch vụ/nhóm xe-pin/trạng thái, xếp hạng theo khoảng cách đường thẳng, danh sách/bản đồ/chi tiết/chỉ đường, vòng đời đặt pin giả lập, các công cụ dùng chung ở phía máy chủ và yêu cầu đặt lại bộ dữ liệu demo biệt lập. Thử nghiệm kỹ thuật ở Sprint 1 chưa phải chatbot hoàn chỉnh. Các chức năng Sprint 2/3 là bắt buộc, không phải phần mở rộng tùy chọn.

Ngoài phạm vi: đặt cổng sạc, thanh toán, giao dịch thực với đơn vị vận hành/quy trình quản trị, hoàn tất đổi pin hoặc trả pin ngoài thực tế, IoT/dữ liệu thiết bị trực tiếp, bảo đảm thành phần hóa học/điện áp/trạng thái sạc của pin, ứng dụng di động gốc và hỗ trợ mọi loại xe. Không cam kết dự đoán thời gian di chuyển/tình trạng giao thông. Không khẳng định mối liên kết thương mại chính thức với VinFast hoặc bất kỳ nhà sản xuất/đơn vị vận hành nào khác; tính năng liên kết tài khoản đối tác (`GREENSM`, `GRAB`, `BE`) chỉ chạy ở chế độ mô phỏng (`is_simulated: true`) nhằm minh họa lộ trình tích hợp B2B.

`FAM_A` (`LFP 48V (Tiêu chuẩn)`) và `FAM_B` (`LFP 72V (Hiệu năng cao)`) là **hai nhóm mô phỏng trong bộ dữ liệu mẫu**, không tương thích với nhau; không phải thông số xe/đầu nối đã được xác minh. Tên trạm đặt theo các quận Hà Nội và tọa độ gần đúng chỉ mang tính minh họa, không phải địa điểm dịch vụ thực đã khảo sát. Hiển thị thông báo **“Dữ liệu mô phỏng — việc đặt pin không có hiệu lực tại các trạm thực tế.”** trong các hộp thoại đặt pin và kết quả đặt pin, nhãn **“Dữ liệu mô phỏng”** trong khung trợ lý AI, và nhãn chế độ mô phỏng trong hộp thoại liên kết đối tác. Trang tìm kiếm và chi tiết trạm không yêu cầu banner hoặc nhãn mô phỏng riêng.

## 2. Tác nhân và ranh giới hệ thống

- **Người dùng / Tài xế:** đăng nhập qua Google OAuth 2.0 hoặc tài khoản demo (`USER-A`/`USER-B`), chọn vị trí/nhóm xe-pin, tìm trạm, liên kết đối tác mô phỏng và quản lý đơn đặt pin của mình.
- **Chức năng định vị của trình duyệt:** cung cấp tọa độ khi được người dùng cho phép; vẫn hỗ trợ chọn vị trí thủ công.
- **MapLibre GL / OpenFreeMap & Google Maps URL:** MapLibre GL hiển thị bản đồ trạm từ style công khai; Google Maps URL mở chỉ đường bên ngoài trong tab mới; không quản lý tồn kho của Vinergy.
- **Google OAuth 2.0 (OIDC / PKCE):** xác thực danh tính tài xế Google ở phía máy chủ để cấp phiên `vinergy_sid` (`DRV-<12 hex>`).
- **Nhà cung cấp LLM:** đề xuất các lệnh gọi công cụ trong phạm vi cho phép; Vinergy kiểm tra và thực thi.
- **Nhóm phát triển/kiểm thử:** duy trì bộ dữ liệu mẫu biệt lập, không thực hiện quy trình vận hành trạm ngoài thực tế. Giảng viên đánh giá bản demo cuối cùng tại W16.

```mermaid
flowchart LR
    Driver[Người dùng demo] --> Search[Tìm trạm]
    Driver --> Reserve[Xác nhận đặt một pin]
    Driver --> Manage[Xem hoặc hủy đơn của mình]
    Driver --> Chat[Hỗ trợ qua hội thoại]
    Chat --> LLM[LLM đề xuất công cụ]
    LLM --> Backend[Vinergy kiểm tra và thực thi]
    Search --> Backend
    Reserve --> Backend
    Manage --> Backend
    Backend --> Data[(Trạm và đơn mẫu)]
    Search --> Maps[Bản đồ và chỉ đường]
```

Đây là sơ đồ ranh giới ở mức khái niệm, chưa phải kiến trúc hoàn chỉnh và không khẳng định tuân thủ một hệ ký pháp cụ thể trong bài giảng.

## 3. Quy tắc nghiệp vụ

| Mã | Quy tắc cơ sở |
| --- | --- |
| BR-01 | Trạm, tồn kho, đơn và liên kết đối tác là dữ liệu mô phỏng. Hai nhóm pin mẫu là `FAM_A` (`LFP 48V`) và `FAM_B` (`LFP 72V`). Hiển thị thông báo đầy đủ trong hộp thoại xác nhận và kết quả đặt pin, nhãn ở đầu khung chat và chỉ báo trong hộp thoại đối tác theo mục 1. Tìm kiếm và xem chi tiết trạm không yêu cầu nhãn riêng. |
| BR-02 | `CHARGING` chỉ phục vụ tìm kiếm. Chỉ `SWAPPING` cho phép giữ pin. Trường `services` của trạm là mảng chứa các giá trị này; `BOTH` không phải giá trị liệt kê riêng. |
| BR-03 | Khả năng tương thích được xác định từ `supported_families`, không phụ thuộc tồn kho có lớn hơn không hay không. Trạm đang mở và tương thích nhưng hết pin vẫn xuất hiện trong kết quả, hiển thị “không còn pin” và không cho đặt. Trạm không hỗ trợ nhóm được chọn bị loại khỏi kết quả tìm kiếm đã lọc. |
| BR-04 | Dùng khoảng cách Haversine với bán kính Trái Đất 6371 km. Sắp xếp tăng dần theo khoảng cách chưa làm tròn, sau đó theo `station_id` khi bằng nhau. Hiển thị km với một chữ số thập phân và nhãn khoảng cách đường thẳng. Hai tọa độ trùng nhau có khoảng cách bằng không. |
| BR-05 | Trường chuẩn cho số lượng đặt pin là `quantity`: bắt buộc là số nguyên đúng bằng `1`. Từ chối giá trị bị thiếu, bằng không, âm, lớn hơn một, số thập phân, chuỗi, giá trị luận lý hoặc mảng. Không dùng lẫn các tên `battery_count`/`battery_quantity`. |
| BR-06 | Bản nháp đặt pin không giữ tồn kho. Phía máy chủ ràng buộc xác nhận với người dùng, trạm, nhóm xe-pin, số lượng và phiên bản/thời hạn hiệu lực của bản nháp. Khi thay đổi phải xác nhận lại. Mỗi bản nháp chỉ được tạo tối đa một đơn, kể cả khi có các xác nhận đồng thời dùng khóa khác nhau; bản nháp đã dùng không được tạo thêm đơn. |
| BR-07 | Với xác nhận mới, kiểm tra lại một cách nguyên tử: bản nháp còn hiệu lực và chưa dùng/người dùng hợp lệ, trạng thái `OPEN`, dịch vụ `SWAPPING`, nhóm tương thích và tồn kho ≥1; đánh dấu bản nháp đã dùng, tạo một đơn và giảm tồn kho khả dụng đúng một lần. Yêu cầu bị từ chối không làm thay đổi tồn kho hoặc đơn. |
| BR-08 | Cơ chế chống xử lý lặp (idempotency) có phạm vi theo người dùng đã xác thực, thao tác và khóa. Cùng khóa/nội dung yêu cầu trả về cùng đơn/trạng thái hiện tại, không giữ thêm pin; thay đổi nội dung dưới cùng khóa gây xung đột. Gửi lại sau khi mất phản hồi phải dùng lại khóa cũ. Sau bước xác thực/phân quyền, xử lý khóa đã tồn tại trước khi kiểm tra hạn bản nháp hoặc điều kiện hiện tại: yêu cầu khớp đã hoàn tất trả lại đơn gốc dù bản nháp đã hết hạn hoặc tồn kho/trạng thái đã thay đổi. Các yêu cầu khớp chạy đồng thời phải quy về cùng đơn; trạng thái đang xử lý không được khởi tạo thêm lần tạo đơn. Nội dung thay đổi gây xung đột. Khóa mới cho bản nháp đã dùng trả lỗi xung đột do bản nháp đã được sử dụng, không tạo đơn khác. Đây không phải giới hạn số đơn đang hoạt động. |
| BR-09 | Đơn mới có trạng thái `ACTIVE`; trạng thái kết thúc là `CANCELLED` hoặc `EXPIRED`. Chỉ chuyển thành công từ ACTIVE mới hoàn lại tồn kho. Hủy và xử lý hết hạn lặp lại/chạy đua chỉ hoàn pin một lần. Khi server_time >= expires_at, lượt giữ pin chưa hủy đã hết hạn. Thao tác đọc/gửi lại/hủy được cấp quyền phải cập nhật đơn ACTIVE quá hạn thành EXPIRED và hoàn pin một lần trước khi trả kết quả; hủy tại hoặc sau thời điểm hết hạn không được gán CANCELLED. Giao dịch hủy đã hoàn tất trước hạn vẫn giữ CANCELLED. Tác vụ nền giải phóng các lượt giữ pin đã hết hạn nhưng chưa được truy cập theo chu kỳ và mục tiêu độ trễ ở mục 8. Khi khởi động lại, tác vụ quét bù các đơn đã quá hạn. |
| BR-10 | Phiên phía máy chủ xác lập danh tính/quyền của người dùng. Mã người dùng do bên gọi/LLM gửi không tự cấp quyền. LLM không được ghi trực tiếp vào kho dữ liệu, bịa dữ liệu hoặc thông báo đặt pin thành công nếu chưa có kết quả thành công từ máy chủ chứa mã đơn. |

### Giá trị tìm kiếm mặc định và cách hiểu “gần nhất”

Bắt buộc tọa độ hữu hạn, `service_type` được chỉ định rõ và `family_code` đã biết. Chatbot hỏi bổ sung thông tin còn thiếu; có thể dùng lại nhóm đã chọn trước đó nếu người dùng nhìn thấy lựa chọn này. Không suy đoán khả năng tương thích thực tế từ tên hãng.

`only_open` mặc định là true. Khi chỉ định false, có thể hiển thị trạm tương thích ở trạng thái CLOSED/MAINTENANCE nhưng vô hiệu hóa đặt pin. Bỏ qua `radius_km` nghĩa là xét toàn bộ trạm mẫu, không dùng bán kính mặc định ẩn; bán kính được cung cấp phải dương và hữu hạn. Dùng khoảng cách chưa làm tròn để xét các điểm nằm trong bán kính đó. Khi tìm đổi pin theo mức pin hiện tại, cự ly xe còn có thể đi được được ánh xạ trực tiếp thành `radius_km` giới hạn; chỉ tìm và hiển thị các trạm nằm trong tầm với này.

Tìm kiếm vẫn bao gồm trạm tương thích nhưng hết pin. Ngược lại, yêu cầu đặt tại trạm **gần nhất** chọn trạm đổi pin OPEN gần nhất đang đủ điều kiện, hỗ trợ đúng nhóm, nằm trong phạm vi di chuyển khả dụng của pin hiện tại và tồn kho ≥1; vẫn kiểm tra lại khi xác nhận. Việc tìm trạm sạc trước đó không cho phép đặt pin tại trạm chỉ có sạc. Nếu không có ứng viên đủ điều kiện trong phạm vi di chuyển còn lại của pin (hoặc phạm vi tìm kiếm được yêu cầu), trả kết quả không khả dụng, không tạo bản nháp/đơn, không tự mở rộng bán kính hoặc đổi nhóm xe-pin.

Từ chối vĩ độ/kinh độ không phải số, không hữu hạn hoặc nằm ngoài −90…90 / −180…180. Tọa độ hợp lệ nằm ngoài vùng dữ liệu mẫu không tự động trở thành dữ liệu sai; tìm kiếm giới hạn bán kính có thể trả kết quả rỗng. Không xem khung tọa độ Hà Nội minh họa là ranh giới hành chính được phê duyệt. `opening_status` là trạng thái mô phỏng tại thời điểm dữ liệu, không phải suy luận về giờ mở cửa thực tế.

### Vòng đời đơn đặt pin

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: đã xác nhận và giữ pin nguyên tử
    ACTIVE --> CANCELLED: hủy được cấp quyền và hoàn pin một lần
    ACTIVE --> EXPIRED: máy chủ xử lý hết hạn và hoàn pin một lần
    CANCELLED --> [*]
    EXPIRED --> [*]
```

Bản nháp là đối tượng riêng trước khi đặt, nằm ngoài sơ đồ này và không giữ pin. Không bao gồm trạng thái bàn giao pin thực tế/sạc pin. Máy chủ tính hạn bản nháp từ lúc tạo nháp và hạn giữ pin từ lúc ghi nhận xác nhận thành công. Mỗi hạn dùng thời lượng cấu hình riêng, có hiệu lực đến ngay trước thời điểm hết hạn. Mục 8 ghi cấu hình demo đã chốt. Gửi lại yêu cầu cho đơn đã hết hạn/đã hủy phải trả trạng thái kết thúc đó, không tạo đơn mới.

## 4. Yêu cầu chức năng

| Mã | Hành vi bắt buộc | Sprint |
| --- | --- | --- |
| FR-01 | Dùng vị trí hiện tại/nhập thủ công; giải thích khi quyền định vị bị từ chối hoặc không khả dụng mà không chặn tìm kiếm thủ công. | 1 |
| FR-02 | Kiểm tra/lọc dịch vụ, nhóm xe-pin, tọa độ và trạng thái theo giá trị mặc định đã mô tả và quy tắc dùng chung phía máy chủ. | 1 |
| FR-03 | Đồng bộ mã kết quả giữa danh sách và bản đồ; thay thế dấu trạm cũ, kể cả khi kết quả hợp lệ nhưng rỗng. | 1 |
| FR-04 | Hiển thị dịch vụ, nhóm hỗ trợ, trạng thái, số lượng tài nguyên mô phỏng và khoảng cách; mở chỉ đường đến đúng tọa độ, không cam kết thời gian di chuyển. | 1 |
| FR-05 | Thử nghiệm kỹ thuật gọi công cụ tìm kiếm bằng LLM trong phạm vi giới hạn, xử lý thiếu đầu vào và lỗi nhà cung cấp; ghi nhận kết quả, không xem đây là chatbot hoàn chỉnh. | 1 |
| FR-06 | Trước khi xác nhận, biểu mẫu hiển thị mã/tên trạm, nhóm pin, số lượng 1, hạn xác nhận nháp và thời lượng sẽ giữ pin. Bản nháp giữ nguyên tồn kho. Sau khi máy chủ xác nhận thành công, hiển thị mã đơn, trạng thái và thời điểm hết giữ thực tế. Áp dụng BR-05…BR-08. | 2 |
| FR-07 | Chỉ xem các đơn thuộc quyền của mình; gửi lại yêu cầu phải giữ nguyên danh tính đơn gốc. | 2 |
| FR-08 | Hủy đơn đang hoạt động thuộc sở hữu của mình và hoàn pin một lần. | 2 |
| FR-09 | Xử lý hết hạn theo thời gian máy chủ, cung cấp trạng thái hiện tại và bảo toàn tồn kho khi hủy/xử lý hết hạn chạy đua. | 2 |
| FR-10 | Tìm trạm qua chatbot phải hỏi thông tin còn thiếu và hiển thị kết quả đã được máy chủ xếp hạng. | 3 |
| FR-11 | Đặt pin qua chatbot dùng cùng dịch vụ bản nháp/xác nhận/đơn với biểu mẫu, gồm tìm trạm đủ điều kiện gần nhất. | 3 |
| FR-12 | Phân biệt trạng thái đang tải, kết quả rỗng, không khả dụng và lỗi dịch vụ. Khi chỉ Maps lỗi nhưng máy chủ còn hoạt động, vẫn giữ danh sách/tìm bằng tọa độ thủ công. LLM lỗi thì cung cấp biểu mẫu thay thế. Thao tác thay đổi dữ liệu chưa nhận được xác nhận có kết quả chưa rõ, không mặc định thành công/thất bại. | 1–3 |
| FR-13 | Nạp/đặt lại bộ dữ liệu mẫu biệt lập có thể lặp lại. Đặt lại có xóa dữ liệu đòi hỏi ngữ cảnh phát triển/kiểm thử được cấp quyền và xác nhận rõ ràng; không cung cấp như thao tác công khai của người dùng, không tác động dữ liệu thật/môi trường vận hành. | 1–3 |
| FR-14 | Đăng nhập/đăng xuất thống nhất qua **Google OAuth 2.0 (Authorization Code + PKCE/OIDC)** tạo tài khoản `DRV-<12 hex>` hoặc qua tài khoản demo (`USER-A`/`USER-B` với nhãn email demo khi `DEMO_LOGIN_ENABLED=true`), dùng chung cookie `vinergy_sid` (`HttpOnly`) và `X-CSRF-Token`. | 3+ (W16) |
| FR-15 | Liên kết và hủy liên kết tài khoản tài xế đối tác mô phỏng (`GREENSM`, `GRAB`, `BE`) thuộc sở hữu của phiên hiện tại (`PARTNER_LINK_DEMO_ENABLED=true`), kiểm tra `link_state` ràng buộc phiên và giới hạn tần suất ghi. | 3+ (W16) |

## 5. Đặc tả ca sử dụng chi tiết

Các đặc tả chín trường sau mô tả hành vi; chưa phải địa chỉ API, mã HTTP hoặc lược đồ cơ sở dữ liệu cuối cùng.

### UC-01 — Tìm trạm phù hợp

1. **Mã:** UC-01.
2. **Mô tả:** Tìm trạm sạc/đổi pin phù hợp vị trí, dịch vụ và nhóm xe-pin giả lập.
3. **Tác nhân** gồm người dùng, dịch vụ định vị trình duyệt, MapLibre GL để hiển thị bản đồ và Google Maps để mở chỉ đường.
4. **Điều kiện trước:** Đã nạp dữ liệu mẫu; có thể chọn dịch vụ/nhóm; máy chủ truy cập được để tìm kiếm thành công.
5. **Luồng cơ bản:** (1) Mở tìm kiếm. (2) Cấp quyền định vị hoặc nhập/chọn tọa độ. (3) Chọn dịch vụ/nhóm và gửi yêu cầu. (4) Máy chủ kiểm tra/áp dụng giá trị mặc định. (5) Lọc và xếp hạng theo khoảng cách Haversine chưa làm tròn. (6) Đồng bộ danh sách với dấu trạm trên bản đồ. Áp dụng BR-01 khi người dùng mở luồng đặt pin. (7) Mở chi tiết/chỉ đường.
6. **Luồng thay thế/ngoại lệ:** Định vị bị từ chối/quá thời gian → chọn thủ công, tiếp tục bước 3. Đầu vào sai/thiếu → giữ trường hợp lệ và hướng dẫn sửa. Không có kết quả khớp → trả kết quả rỗng hợp lệ, xóa dấu trạm cũ. Tương thích nhưng hết pin → hiển thị không còn pin, không ghi là không tương thích. Chỉ Maps lỗi → giữ danh sách/tọa độ thủ công. Máy chủ lỗi → trạng thái lỗi dịch vụ/thử lại, không giả thành kết quả rỗng thành công.
7. **Đầu vào:** Tọa độ, dịch vụ, nhóm, các trường tùy chọn `only_open`/`radius_km` theo mục 6.
8. **Đầu ra:** Mã/chi tiết trạm đã sắp xếp, khoảng cách, trạng thái/khả dụng và đích chỉ đường.
9. **Điều kiện sau:** Không thay đổi tồn kho/đơn. Mã trạm hiện tại trên danh sách/bản đồ khớp nhau khi bản đồ hiển thị thành công.

### UC-02 — Đặt một pin

1. **Mã:** UC-02.
2. **Mô tả:** Chuẩn bị và xác nhận giữ một pin mô phỏng.
3. **Tác nhân:** Người dùng đã đăng nhập và máy chủ; chatbot là giao diện khác dùng cùng dịch vụ.
4. **Điều kiện trước:** Có phiên Google OAuth hoặc phiên demo hợp lệ; đã biết nhóm/vị trí nếu yêu cầu chọn trạm gần nhất.
5. **Luồng cơ bản:** (1) Yêu cầu trạm đổi pin đã chọn/gần nhất đủ điều kiện. (2) Máy chủ tạo bản nháp có ràng buộc, chưa giữ pin. (3) Hiển thị trạm/nhóm/số lượng/thời hạn. (4) Người dùng xác nhận. (5) Máy chủ xác thực/phân quyền và xử lý khóa đã tồn tại theo BR-08. (6) Với yêu cầu mới, kiểm tra nguyên tử bản nháp chưa dùng còn hiệu lực/điều kiện hiện tại, đánh dấu bản nháp đã dùng, tạo đơn ACTIVE và giữ một pin. (7) Hiển thị mã đơn/trạng thái/thời điểm hết hạn từ máy chủ.
6. **Luồng thay thế/ngoại lệ:** Hỏi bổ sung thông tin thiếu trước. Từ chối trạm chỉ sạc, không tương thích, đóng cửa hoặc hết pin. Với yêu cầu chưa hoàn tất giao dịch, bản nháp thay đổi/hết hạn cần đề xuất mới. Bản nháp đã dùng đi kèm khóa mới gây xung đột. Không có ứng viên đủ điều kiện → không khả dụng, không tạo bản nháp. Pin cuối đã bị giữ trước khi xác nhận → không khả dụng, không tạo đơn dở dang. Gửi lại cùng khóa/nội dung với quyền hợp lệ trả đơn gốc ngay cả sau khi bản nháp hết hạn; nội dung thay đổi gây xung đột. Mất phản hồi → đối soát bằng khóa gốc/trạng thái đơn hiện tại.
7. **Đầu vào:** Trạm/nhóm và số nguyên `quantity=1`; xác nhận tham chiếu bản nháp/phiên bản/token phía máy chủ và khóa idempotency. Quyền người dùng lấy từ phiên.
8. **Đầu ra:** Bản nháp hoặc mã đơn/trạng thái/thời điểm hết hạn; nếu không thành công thì trả lỗi kiểm tra dữ liệu, phân quyền, không khả dụng, bản nháp cũ, xung đột hoặc dịch vụ.
9. **Điều kiện sau:** Giữ pin mới thành công giảm tồn kho khả dụng đúng một lần với mức −1; bản nháp/yêu cầu bị từ chối không giữ pin; gửi lại không giữ thêm pin, nhưng đối soát đơn quá hạn có thể hoàn lượt giữ gốc một lần theo BR-09.

### UC-03 — Xem, hủy hoặc xử lý hết hạn đơn của mình

1. **Mã:** UC-03.
2. **Mô tả:** Đọc trạng thái hiện tại được phép truy cập và giải phóng lượt giữ pin khi hủy/hết hạn.
3. **Tác nhân:** Người dùng đã đăng nhập và chức năng xử lý hết hạn phía máy chủ.
4. **Điều kiện trước:** Đơn tồn tại; thao tác người dùng có phiên đáng tin cậy.
5. **Luồng cơ bản:** (1) Truy xuất đơn của mình. (2) Đối soát đơn ACTIVE quá hạn theo BR-09 trước khi trả trạng thái/thời điểm hết hạn từ máy chủ. (3) Người dùng hủy trước hạn hoặc tác vụ nền xử lý hết hạn. (4) Chuyển có điều kiện từ ACTIVE sang CANCELLED/EXPIRED và hoàn pin một lần; kiểm tra thời gian máy chủ tại thời điểm chuyển nguyên tử. (5) Làm mới đơn/tình trạng khả dụng từ máy chủ.
6. **Luồng thay thế/ngoại lệ:** Người khác không được xem/hủy đơn. Mã đơn không tồn tại → không tìm thấy. Lặp lại thao tác trên đơn đã kết thúc không hoàn thêm pin. Hủy/xử lý hết hạn chạy đua chỉ cho phép một lần chuyển trạng thái kết thúc; hủy tại hoặc sau hạn trả EXPIRED trừ khi giao dịch hủy đã hoàn tất trước hạn. Không mặc định thao tác thay đổi chưa nhận được phản hồi là chưa xảy ra.
7. **Đầu vào:** Mã đơn, phiên đáng tin cậy cho thao tác người dùng và thời gian máy chủ để xử lý hết hạn.
8. **Đầu ra:** Trạng thái hiện tại được phép truy cập hoặc lỗi không tìm thấy/phân quyền/dịch vụ.
9. **Điều kiện sau:** Không hoàn pin hai lần; đơn đã kết thúc không tự chuyển lại sang hoạt động.

### UC-04 — Yêu cầu tìm trạm hoặc đặt pin qua hội thoại

1. **Mã:** UC-04.
2. **Mô tả:** Xử lý hai nhóm ý định được hỗ trợ qua công cụ giới hạn phạm vi/dịch vụ dùng chung.
3. **Tác nhân:** Người dùng đã đăng nhập, nhà cung cấp LLM và bộ thực thi công cụ phía máy chủ.
4. **Điều kiện trước:** Đã triển khai chatbot Sprint 3; thực thi thành công cần truy cập nhà cung cấp/máy chủ. Chỉ có thử nghiệm kỹ thuật Sprint 1 chưa đủ đáp ứng ca sử dụng này.
5. **Luồng cơ bản:** (1) Nhận lời nhắn. (2) Xác định ý định tìm kiếm/đặt pin. (3) Hỏi rõ vị trí/nhóm/dịch vụ còn thiếu. (4) Thực hiện tìm kiếm/tìm trạm đủ điều kiện gần nhất qua kiểm tra hợp lệ. (5) Hiển thị kết quả tìm kiếm hoặc bản nháp chưa giữ pin. (6) Với đặt pin, lấy xác nhận và thực hiện UC-02. (7) Hiển thị kết quả thực tế từ máy chủ.
6. **Luồng thay thế/ngoại lệ:** Ý định không hỗ trợ → giải thích các thao tác được hỗ trợ. Tìm trạm sạc rồi yêu cầu đặt pin → tìm trạm đổi pin đủ điều kiện. Nhà cung cấp/công cụ lỗi → thử lại/dùng biểu mẫu thay thế. Nội dung người dùng/công cụ không được ghi đè quy tắc. Kết quả xác nhận chưa rõ được đối soát theo UC-02.
7. **Đầu vào:** Lời nhắn, ngữ cảnh đã chọn và xác nhận đặt pin rõ ràng.
8. **Đầu ra:** Câu hỏi làm rõ, kết quả trạm, đề xuất hoặc kết quả đơn/lỗi từ máy chủ.
9. **Điều kiện sau:** Tìm kiếm không giữ pin; biểu mẫu và chatbot tuân thủ cùng các quy tắc bất biến khi đặt pin.

### UC-05 — Đăng nhập phiên thống nhất và Liên kết đối tác mô phỏng

1. **Mã:** UC-05. Truy vết đăng nhập và đăng xuất qua FR-14 → US-305 → AE-25, liên kết đối tác qua FR-15 → US-306 → AE-26.
2. **Mô tả:** Xác thực người dùng qua Google OAuth 2.0 hoặc tài khoản demo và quản lý liên kết tài xế đối tác mô phỏng.
3. **Tác nhân:** Người dùng, Google OAuth 2.0 (OIDC/PKCE) và máy chủ Vinergy.
4. **Điều kiện trước:** Đã cấu hình PostgreSQL (`003_driver_auth.sql`, `004_auth_rate_limit.sql`); bật ít nhất một trong `GOOGLE_OAUTH_ENABLED` hoặc `DEMO_LOGIN_ENABLED`.
5. **Luồng cơ bản:** (1) Nhấn **Đăng nhập** trên thanh tiêu đề để mở `LoginDialog`. (2) Chọn **Đăng nhập Google** (chuyển hướng PKCE/OIDC, xác thực `id_token`, tạo/cập nhật `auth_identity` và cấp `vinergy_sid`) hoặc chọn tài khoản demo. (3) Lấy hồ sơ và `csrf_token` qua `GET /api/v1/auth/me`. (4) Mở **Đối tác mô phỏng** để khởi tạo (`start`) và hoàn tất (`complete`) liên kết `GREENSM`/`GRAB`/`BE` với mã `link_state` ràng buộc phiên, hoặc hủy liên kết. (5) Đăng xuất qua `DELETE /api/v1/auth/session` kèm `X-CSRF-Token`.
6. **Luồng thay thế/ngoại lệ:** Khi Google OAuth chưa được cấu hình, giao diện ẩn lựa chọn Google. Nếu người dùng từ chối quyền, callback trả về giao diện với `auth_error=access_denied` và không cấp phiên mới. Sai `link_state`, sai định dạng biển số/mã tài xế, hoặc liên kết trùng đối tác đang hoạt động → từ chối `400`/`409` tương ứng.
7. **Đầu vào:** `code`/`state` từ Google callback hoặc `demo_user`; `partner_code`, `link_state`, `external_driver_id`, `vehicle_plate`.
8. **Đầu ra:** Hồ sơ `user` (`user_id`, `auth_provider`, `email`, `display_name`), `csrf_token`, danh sách `partner_links` có `is_simulated: true`.
9. **Điều kiện sau:** Danh tính đặt pin/chat lấy thống nhất từ `user_id` trong phiên; đăng xuất thu hồi phiên trong DB.

## 6. Bản nháp ý nghĩa dữ liệu

M2/M4 rà soát tên trường, cách truyền dữ liệu/mã hóa lỗi và hợp đồng cuối cùng trong 1.1.2/2.1.3. Các trường này giúp tài liệu/ví dụ thống nhất. Hợp đồng HTTP tìm kiếm/chi tiết v1 đã triển khai được ghi tại [hợp đồng API v1](../architecture/api_contracts.md); hợp đồng đặt pin tiếp tục được thiết kế trong 2.1.3.

| Đầu vào/ngữ cảnh | Ý nghĩa |
| --- | --- |
| `lat`, `lng` | Tọa độ hợp lệ, hữu hạn, bắt buộc; lấy vị trí hiện tại hoặc nhập thủ công |
| `service_type` | Giá trị liệt kê bắt buộc khi tìm kiếm: CHARGING/SWAPPING; đặt pin luôn dùng đổi pin |
| `family_code` | Bắt buộc FAM_A/FAM_B |
| `only_open` | Giá trị luận lý tùy chọn, mặc định true |
| `radius_km` | Giá trị dương hữu hạn tùy chọn; bỏ qua nghĩa là xét toàn bộ trạm mẫu |
| `station_id` | Trạm tồn tại được chọn hoặc ứng viên đủ điều kiện gần nhất do máy chủ xác định |
| `quantity` | Số nguyên bắt buộc đúng bằng 1 cho bản nháp/đặt pin |
| `draft_id`, revision/token | Ngữ cảnh xác nhận không để bên gọi tự diễn giải, do máy chủ cấp và ràng buộc theo BR-06 |
| `idempotency_key` | Định danh cho việc gửi lại xác nhận, có phạm vi theo BR-08 |
| Người dùng đáng tin cậy | Phiên phía máy chủ (`USER-A`/`USER-B` hoặc `DRV-<12 hex>` từ Google OAuth); mã người dùng do bên gọi/LLM gửi không tự cấp quyền truy cập |

| Khái niệm đầu ra/dữ liệu | Ý nghĩa |
| --- | --- |
| Trạm | Mã, tên/khu vực giả lập, tọa độ, dịch vụ, `supported_families`, `opening_status`, số lượng mô phỏng |
| Khoảng cách | `distance_km` chưa làm tròn để sắp xếp; hiển thị km với một chữ số thập phân |
| Điều kiện đặt | Đủ/không đủ điều kiện kèm lý do, tách biệt với tương thích/việc xuất hiện trong kết quả tìm kiếm |
| Bản nháp | Ứng viên/số lượng/phiên bản/thời hạn gắn với người dùng; không giữ tồn kho; tối đa một đơn liên kết sau khi sử dụng |
| Đơn đặt pin | `reservation_id`, chủ sở hữu đáng tin cậy, trạm/nhóm, `quantity`, `status`, `created_at`/`expires_at` phía máy chủ và thời điểm hủy nếu có |
| Lỗi | Kiểm tra dữ liệu, phân quyền, không tìm thấy, không khả dụng, xác nhận cũ, xung đột idempotency, xung đột do bản nháp đã dùng hoặc lỗi dịch vụ |

Trong dữ liệu mẫu, `available_batteries_by_family` chỉ áp dụng cho SWAPPING; `available_charging_ports_by_family` chỉ áp dụng cho CHARGING. Khóa vắng mặt do dịch vụ/nhóm không được hỗ trợ khác với tài nguyên được hỗ trợ nhưng có giá trị không. Số lượng là số nguyên không âm. Đặt pin không bao giờ làm giảm số cổng sạc.

## 7. Yêu cầu phi chức năng và kế hoạch kiểm chứng

Bảo mật, quyền riêng tư, thao tác bằng bàn phím, nhãn và thông báo mô phỏng áp dụng ngay từ phần sản phẩm đầu tiên cung cấp tính năng liên quan. Sprint 3 kiểm tra lại trên sản phẩm tích hợp, không phải hạn triển khai đầu tiên của các yêu cầu này. Những quyết định về con số/cấu hình còn mở tuân theo mốc chốt ở mục 8.

| Mã | Yêu cầu / đề xuất kiểm chứng |
| --- | --- |
| NFR-01 | Các quy tắc bất biến về tồn kho/đơn phải được giữ khi xác nhận đồng thời, gửi lại và hủy/xử lý hết hạn chạy đua. Kiểm tra đơn/tồn kho kết quả trong kịch bản tích hợp; tồn kho âm hoặc hoàn pin hai lần là không đạt nghiệm thu. |
| NFR-02 | Chủ động tạo lỗi để kiểm tra việc phân biệt trạng thái rỗng/lỗi, nhập vị trí thủ công thay thế và dùng danh sách khi chỉ bản đồ lỗi. Lỗi trong thao tác không thay đổi dữ liệu không làm thay đổi tồn kho. |
| NFR-03 | Không đưa bí mật máy chủ/nhà cung cấp (`SESSION_SECRET`, `DATABASE_URL`, `LLM_API_KEY`, `GOOGLE_CLIENT_SECRET`) vào gói mã phía trình duyệt, mã nguồn hoặc nhật ký. Style bản đồ MapLibre (`VITE_MAP_STYLE_URL`) chỉ dùng tài nguyên công khai được cấp phép. Kiểm tra đầu vào, thực thi quyền sở hữu, giới hạn tần suất (`AuthRateLimiter` trên DB cho auth và `InMemoryRateLimiter` cho chat), `CORSMiddleware` giới hạn theo `CORS_ORIGINS`, và bảo vệ CSRF HMAC trên các thao tác ghi trong phiên (AE-23f). |
| NFR-04 | Xin quyền định vị và tránh lưu vị trí chính xác/nội dung hội thoại không cần thiết. Che thông tin xác thực/token và thông tin cá nhân/vị trí không cần thiết khỏi nhật ký; rà soát các trường được lưu/quyền truy cập. Chính sách lưu giữ đang chờ thống nhất. |
| NFR-05 | Các điều khiển chính dùng được bằng bàn phím. Nhãn, lỗi và thông báo tại các vị trí quy định trong BR-01 phải đọc được trên thiết bị di động và máy tính theo mục 8 (AE-23d/e). |
| NFR-06 | Đo tìm kiếm phía máy chủ tách biệt với thời gian gọi/nhận phản hồi Maps/LLM trên bộ 18 bản ghi mẫu. Ghi môi trường, cỡ mẫu, trung vị và p95, bao gồm các lần thất bại. Ngưỡng nghiệm thu bằng số đang chờ đo/nhóm rà soát; không áp dụng hoặc xác nhận cam kết 300 ms. |
| NFR-07 | Tài liệu hóa cài đặt từ môi trường sạch, nạp dữ liệu mẫu biệt lập và đặt lại có bảo vệ; tái hiện ví dụ mà không ảnh hưởng dữ liệu thật. |
| NFR-08 | Duy trì liên kết truy vết yêu cầu/câu chuyện người dùng/ví dụ và bằng chứng dự kiến cho kiểm thử đơn vị/tích hợp/toàn trình. Kế hoạch đặt mục tiêu độ bao phủ ≥80%; cần định nghĩa phạm vi/phương pháp đo. Tài liệu này không khẳng định kiểm thử đã đạt hoặc kết quả độ bao phủ đã đo. |

## 8. Truy vết và các quyết định còn mở

[Danh sách yêu cầu sản phẩm](Product_Backlog.md) ánh xạ yêu cầu sang câu chuyện người dùng và WBS chi tiết. [Ví dụ nghiệm thu](Acceptance_Examples_and_Sample_Data.md) ánh xạ kết quả mong đợi sang yêu cầu/dữ liệu mẫu. Điểm ước lượng (Story Points) nằm trong các tệp kế hoạch; các ánh xạ câu chuyện bị chồng lấp không phải ước lượng được cộng thêm.

| Quyết định | Cách xử lý hiện tại | Người phụ trách rà soát | Mốc chốt / WBS |
| --- | --- | --- | --- |
| Số đơn hoạt động của mỗi người | **Đã chốt cho demo Sprint 2 (2.3.3):** Cho phép nhiều đơn `ACTIVE` của một người khi từng bản nháp riêng đều hợp lệ và còn tồn kho; mỗi bản nháp chỉ tạo được một đơn (`DRAFT_ALREADY_USED`). Xem [báo cáo Sprint 2](../plans/2.3.3-sprint-2-review.md). | M1/M2 | Đã triển khai & nghiệm thu tại 2.3.2–2.3.3 |
| Thời gian giữ pin/thời hạn bản nháp | **Đã chốt cho demo Sprint 2 (2.3.3):** giữ pin `15` phút (`RESERVATION_HOLD_MINUTES = 15`) kể từ khi xác nhận thành công; bản nháp hiệu lực `5` phút (`DRAFT_TTL_MINUTES = 5`) từ khi tạo, độc lập ở máy chủ (`AE-09a`, `AE-10b`). | M1/M2/M4 | Đã triển khai & nghiệm thu tại 2.3.2–2.3.3 |
| Lịch xử lý hết hạn và phục hồi | **Đã chốt cho demo Sprint 2 (2.3.3):** `EXPIRY_SWEEP_INTERVAL_SECONDS = 30`, mục tiêu hoàn pin `EXPIRY_MAX_RELEASE_DELAY_SECONDS = 60` (giây sau khi hết hạn, có thể vượt khi gặp sự cố), `EXPIRY_LOCK_TIMEOUT_MS = 5000`; giữ đối soát `BR-09` khi đọc/hủy/replay và phục hồi khi worker lỗi. | M2/M6/M7 | Đã triển khai & nghiệm thu tại 2.2.5, 2.3.2–2.3.3 |
| Nhà cung cấp/mô hình, hạn mức/ngân sách/giới hạn gọi | **Đã chốt & triển khai ở Sprint 3 (`3.2.1`):** `LLM_TIMEOUT_MS = 15000`, `LLM_MAX_TOOL_ROUNDS = 3`, `LLM_MAX_TOOL_CALLS_PER_TURN = 6`, `LLM_RATE_LIMIT_PER_MINUTE = 10`, `LLM_PROVIDER_CALLS_PER_MINUTE` (bắt buộc với Google, tùy chọn với mock). | M2/M6 | Đã nghiệm thu tại `3.1-wave1-review.md` & `3.3.2` |
| Lỗi API/phiên/OAuth | **Đã chốt và nghiệm thu trong [api_contracts.md §3 & §6](../architecture/api_contracts.md):** `SESSION_TTL_MINUTES = 480`, cookie `HttpOnly` + `X-CSRF-Token` HMAC, `IDEMPOTENCY_LOCK_TIMEOUT_MS = 5000`, `409 REQUEST_IN_PROGRESS`, Google OAuth 2.0 PKCE/OIDC + `AuthRateLimiter` (`003`–`004`). | M2/M4 | Đã triển khai & nghiệm thu (`2.3.3` & `PR #11`) |
| Lưu giữ dữ liệu riêng tư | **Đã chốt (Sprint 3):** Không lưu lịch sử hội thoại chat hay tọa độ GPS trong DB/request log; kiểm tra tọa độ thô trong tin nhắn chat trước khi gọi LLM. | M2/M7 | Đã triển khai & kiểm thử (`REG-09`) |
| Kích thước hiển thị máy tính/di động | **Đã chốt & kiểm chứng:** Desktop (`1024px+`) và Mobile (`320px+`), kiểm thử bàn phím và responsive cho tìm kiếm, đặt pin, chat cards. | M3/M5/M7 | Đã nghiệm thu (`1.3.4`, `2.3.3`, `3.3.2`) |
| Mục tiêu độ trễ | **Đã đo (`AE-24`, `3.3.2`):** Lưu môi trường, cỡ mẫu, median/p95 trên PostgreSQL 18 tại `docs/plans/evidence-3.3.2/ae-24-latency.md`. | M2/M7 | Đã ghi nhận (`3.3.2`) |
| Phạm vi và chỉ số độ bao phủ | **Đã chốt & vượt ngưỡng `≥80%`:** Đo line + branch trên `backend/app/` bằng `pytest --cov=app --cov-branch`, đạt **96,53%** (97,65% dòng / 92,84% nhánh) ở `3.3.2`. | M2/M7 | Đạt mục tiêu tại `3.3.2` |
| Bản đồ & Deploy đa origin | **Đã chốt & triển khai:** MapLibre GL + OpenFreeMap (`VITE_MAP_STYLE_URL`), chỉ đường bằng Google Maps URL; bật `CORSMiddleware` qua `CORS_ORIGINS` (`allow_credentials=True`). | M2/M5 | Đã triển khai (`PR #7`, `vercel.json`) |

Bằng chứng nghiệm thu theo từng phiên bản nằm trong các báo cáo `1.3.4`, `2.3.3`, `3.3.2` và [báo cáo đối chiếu ngày 30/12](../../2026-12-30_DRIFT_CLOSURE.md).
