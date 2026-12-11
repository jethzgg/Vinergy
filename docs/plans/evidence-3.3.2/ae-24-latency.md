# AE-24 / NFR-06 — Độ trễ tìm trạm và chat mock

Đo lúc 21:05 ngày 11/12/2026 (UTC+7) trên checkout QA 3.3.2 dựa trên `271b142d6976fbd6f46db961a044fbde0adeec08`. SHA-256 của `git diff 271b142 -- backend/app db/migrations db/seed.sql` là `30cffe0ac5687e09351cb0f5486a38294c2a456f1e160077b28f2a4a9244e620`, giống nhau trước và sau khi đo.

## Môi trường và phương pháp

- Apple Silicon arm64, macOS 27.2.1, Python 3.14.0, FastAPI 0.165.0, Starlette 1.10.0, HTTPX 0.29.0 và psycopg 3.3.9. PostgreSQL 18.6 aarch64 chạy trong Docker 29.10.1 qua cổng loopback, dùng image `postgres:latest` có ID `sha256:4ef4dbc939d61acea57712655ddb4b4ab27419c913f94cca0cd57cb3ea3c2280`. Hai migration và `db/seed.sql` nạp 18 trạm vào DB riêng. `db/validate_seed.sql` đạt 38/38 phép kiểm tra. Tắt lịch chạy của expiry worker trong lúc đo.
- Mỗi ca chạy tuần tự với 5 lượt làm nóng và 100 lượt đo. Cả ba ca dùng `SWAPPING/FAM_A` và bộ lọc mặc định chỉ lấy trạm mở. LOC-01 dùng bán kính 2 km, kỳ vọng theo thứ tự `ST-01`, `ST-03`, `ST-05`, `ST-06`. LOC-03 dùng bán kính 0,5 km, kỳ vọng danh sách rỗng.
- REST `GET /api/v1/stations` được đo từ lúc ứng dụng nhận yêu cầu ASGI đến lần gửi body cuối. Khoảng đo gồm middleware, kiểm tra đầu vào, truy vấn PostgreSQL và tạo phản hồi. Mỗi lần tìm mở một kết nối PostgreSQL theo repository hiện hành. Việc truyền HTTP giữa trình duyệt và backend nằm ngoài khoảng đo. REST đạt khi trả HTTP 200 và đúng thứ tự mã trạm.
- Ca chat gọi trực tiếp orchestrator dùng prompt Sprint 3 và `MockLLMProvider`, với câu “Tìm trạm đổi pin trong bán kính 2 km” ở LOC-01. `provider_ms` là tổng thời gian các lần gọi mock trong một lượt chat. `tool_ms` là thời gian của `search_stations`, dùng cùng dịch vụ PostgreSQL với REST. `total_ms` là toàn bộ lượt orchestrator, ngoài lớp HTTP và xác thực của `/api/v1/chat`. Ca đạt khi có phản hồi, đúng một lần gọi tool thành công, đúng thứ tự mã trạm và không có fallback.
- Tính trung vị và p95 theo thứ hạng gần nhất `ceil(0,95 × n)` trên các lượt đo có thời gian, kể cả lượt thất bại có số đo. CSV ghi cả lượt làm nóng, lượt lỗi và lượt có thể thiếu số đo. Timeout được đếm từ HTTP 408/504, mã `UPSTREAM_TIMEOUT` hoặc ngoại lệ `TimeoutError`. TestClient phát cảnh báo tương thích Starlette/HTTPX trong môi trường này.

## Kết quả

| Phép đo | Lượt đo | Thất bại (timeout) | Trung vị (ms) | p95 (ms) |
| --- | ---: | ---: | ---: | ---: |
| REST LOC-01 | 100 | 0 (0) | 7,388 | 8,757 |
| REST LOC-03 | 100 | 0 (0) | 7,112 | 8,008 |
| Chat LOC-01, mock provider | 100 | 0 (0) | 0,035 | 0,046 |
| Chat LOC-01, tool tìm trạm qua PostgreSQL | 100 | 0 (0) | 6,335 | 6,899 |
| Chat LOC-01, toàn lượt orchestrator | 100 | 0 (0) | 6,449 | 7,028 |

Ba dòng chat cùng lấy từ một nhóm 100 lượt. Toàn bộ 300 lượt đo và 15 lượt làm nóng đều đạt kiểm tra dữ liệu. [CSV từng lượt](ae-24-latency.csv).

Độ trễ LLM thật và Maps bên ngoài **chưa đo**. Benchmark không gửi yêu cầu ra ngoài đến hai dịch vụ. Ca kiểm thử bản đồ dùng phản hồi giả lập cho OpenFreeMap, tile và liên kết chỉ đường để xác minh hành vi UI. [Ca kiểm thử bản đồ](../../../frontend/tests/stations.spec.js).

**Trạng thái nghiệm thu độ trễ:** đang chờ M2/M7 thống nhất phương pháp và ngưỡng định lượng. Số liệu là baseline local trên seed, với một lượt tại một thời điểm. [AE-24](../../requirements/Acceptance_Examples_and_Sample_Data.md#ae-24--đo-hiệu-năng-không-đưa-ra-cam-kết-thiếu-căn-cứ), [SRS mục 8](../../requirements/SRS.md#8-truy-vết-và-các-quyết-định-còn-mở).

## Tái lập

Chạy từ gốc checkout với Python đã cài `backend/requirements.txt`. Dùng một container và DB mới cho lần đo. Chỉ chạy phần nạp dữ liệu sau khi `pg_isready` báo sẵn sàng.

```sh
qa_postgres_password=$(openssl rand -hex 24)
POSTGRES_PASSWORD="$qa_postgres_password" docker run --rm -d \
  --name vinergy-ae24-latency -e POSTGRES_PASSWORD -e POSTGRES_USER=vinergy \
  -e POSTGRES_DB=vinergy_latency -p 127.0.0.1::5432 postgres:18
docker exec vinergy-ae24-latency pg_isready -U vinergy -d vinergy_latency

cat db/migrations/001_initial_schema.sql db/migrations/002_reservation_stock.sql \
  db/seed.sql db/validate_seed.sql | docker exec -i vinergy-ae24-latency \
  psql -Xq -v ON_ERROR_STOP=1 -U vinergy -d vinergy_latency

qa_postgres_address=$(docker port vinergy-ae24-latency 5432/tcp)
DATABASE_URL="postgresql://vinergy:$qa_postgres_password@$qa_postgres_address/vinergy_latency" \
  SESSION_SECRET="$(openssl rand -hex 32)" PYTHONPATH=backend \
  python scripts/benchmark_qa_latency.py > /tmp/ae-24-latency.csv

docker stop vinergy-ae24-latency
unset qa_postgres_password qa_postgres_address
```

Script in thống kê ra stderr và ghi toàn bộ mẫu vào CSV qua stdout. [Script benchmark](../../../scripts/benchmark_qa_latency.py).
