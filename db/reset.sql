-- Vinergy — xóa toàn bộ dữ liệu để nạp lại bộ dữ liệu mẫu (BẢN NHÁP, chờ M4/M7 rà soát)
--
-- !!! CÓ XÓA DỮ LIỆU. CHỈ chạy trên cơ sở dữ liệu phát triển/kiểm thử biệt lập (FR-13).
-- !!! Không chạy trên dữ liệu dùng chung hoặc dữ liệu thật; không gọi từ giao diện người dùng.
--
-- Công cụ vận hành demo theo AE-22: python scripts/demo_database.py reset --confirm-reset TEN_DB.
-- CLI kiểm tra đích, giữ reset + seed + validate trong một giao dịch và phục hồi 18 trạm.
-- Dùng tệp SQL trực tiếp trong fixture kiểm thử có kết nối biệt lập đã xác minh.
--
-- Thứ tự xóa đi từ bảng con tới bảng cha để không vi phạm khóa ngoại.

BEGIN;

DELETE FROM idempotency_record;
DELETE FROM reservation;
DELETE FROM reservation_draft;
DELETE FROM driver_partner_link;
DELETE FROM auth_identity;
DELETE FROM auth_rate_window;
DELETE FROM user_session;
DELETE FROM station_charging_port;
DELETE FROM station_battery_stock;
DELETE FROM station;
DELETE FROM demo_origin;
DELETE FROM app_user;
DELETE FROM battery_family;

COMMIT;
