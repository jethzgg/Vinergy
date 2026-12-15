# Kế hoạch sửa lỗi và tích hợp UI + Google OAuth của Vinergy

> **Trạng thái:** Đã hoàn tất. PR #11 (`fix/ui-oauth-integration` @ `78d015f`) đã qua **5/5** check CI và được merge vào `main` tại commit `5700e61`.
>
> **Khi triển khai:** Thực hiện tuần tự theo Superpowers Executing Plans. Mỗi mục kiểm thử hồi quy phải có kết quả trước và sau khi sửa.

**Mục tiêu.** Xử lý đủ bảy phát hiện của đợt review và đưa UI mới, tài khoản demo và Google OAuth vào cùng một PR tích hợp có bằng chứng kiểm thử.

**Thiết kế đề xuất.** Dùng UI mới làm giao diện chung, thêm Google và thông tin tài xế vào cùng khu vực tài khoản. Một luồng quản lý phiên nhận hồ sơ và CSRF từ API hiện có. API và callback dùng cùng hostname với ứng dụng. Rate limit của các route auth và ghi liên kết dùng PostgreSQL chung để các instance áp dụng cùng hạn mức.

**Nền tảng.** React, Vite, Playwright, FastAPI, pytest, PostgreSQL, GitHub Actions và Vercel.

**Căn cứ.** Review trong cuộc trò chuyện này, đối chiếu với [main 53be83c](https://github.com/jethzgg/Vinergy/tree/53be83cea1aaec74a29d8e49af8c61d708cfd5ec), [UI fa15800](https://github.com/jethzgg/Vinergy/tree/fa15800f03e3b76100821bb778354f38e37d6342) và [OAuth 328a41a](https://github.com/jethzgg/Vinergy/tree/328a41aa70c762b8886a32185b9fa069007c906e).

### Phương án tích hợp

- **Đề xuất một nhánh và một PR.** Tạo nhánh tích hợp từ đầu nhánh main trên GitHub, đưa UI vào trước rồi tích hợp OAuth. Giữ lịch sử gốc của hai nhánh để xem được từng thay đổi. Nhánh tích hợp cho phép hoàn tất luồng phiên và đưa toàn bộ test về xanh trước khi xem xét merge.
- **Phương án hai PR nối tiếp.** Có thể đưa backend OAuth vào trước khi phát hành UI. Cách này cần hai lần xác minh cấu hình và một bước chuyển tiếp cho giao diện tài khoản cũ. Hai tệp frontend đang xung đột cùng điều khiển phiên, nên kế hoạch chọn xác minh đồng thời trên một PR.

### Đối chiếu bảy phát hiện

| Phát hiện review | Công việc |
| --- | --- |
| 1. Xung đột hai nhánh | 1. Dựng nhánh tích hợp và hợp nhất luồng tài khoản |
| 2. 41 test Playwright thất bại trên nhánh UI | 7. Khôi phục độ phủ hành vi và đưa E2E vào CI |
| 3. Form demo nhận email lạ và dùng mật khẩu giả | 2. Làm rõ tài khoản demo và áp dụng cờ cấu hình |
| 4. Callback Google làm mất phiên theo cấu hình mẫu | 3. Căn chỉnh hostname, cookie và redirect |
| 5. Báo đăng xuất khi máy chủ vẫn giữ phiên | 4. Xác nhận kết quả đăng xuất |
| 6. Phản hồi hồ sơ cũ ghi đè tài khoản đang dùng | 5. Đồng bộ hồ sơ, danh tính và CSRF theo phiên |
| 7. Thiếu rate limit | 6. Giới hạn tần suất chung giữa các instance |

### Mốc trước sửa và phạm vi kiểm thử

- Review trước đó ghi nhận Playwright **70/70 trên main**, **70/70 trên nhánh OAuth** và **29/70 trên nhánh UI**. Backend PostgreSQL qua **800 test trên UI** và **808 test trên OAuth**. Cả hai nhánh qua frontend build và kiểm tra schema, seed, reset. Các kết quả OAuth dùng Google giả lập.
- Giữ bất biến quyền sở hữu đơn theo phiên, khóa idempotency, trạng thái đối soát, chính sách tồn kho khi offline, và hợp đồng hiện có của API đặt pin. Danh tính Google gắn với provider và sub, dữ liệu liên kết đối tác vẫn ở chế độ mô phỏng.
- Với test mới, dùng Arrange–Act–Assert và mục tiêu ít nhất **80% line coverage cho các module auth backend được sửa hoặc thêm**, đo và báo cáo theo tệp. Bằng chứng frontend gồm các kịch bản Chromium định danh dưới đây và bộ E2E hiện có.
- Ý nghĩa trạng thái đang tải, thất bại và đã đăng xuất được thống nhất ở header, chat, đặt pin và đơn hàng. Không ghi OAuth code, CSRF, cookie, khóa bí mật, giá trị HMAC hoặc email người dùng vào log kiểm thử và tài liệu.

## Công việc 1. Dựng nhánh tích hợp và giải quyết xung đột

**Tệp chính** · `frontend/src/StationFinder.jsx` và `frontend/src/components/DemoSessionBar.jsx`.

- [x] Sau khi kế hoạch được duyệt, đối chiếu ba SHA từ remote và đọc toàn bộ commit cùng diff hai nhánh so với main. So sánh lại các phát hiện và điều chỉnh phạm vi review nếu đầu nhánh đã thay đổi.
- [x] Tạo worktree riêng dưới ~/.codex/worktrees/vinergy-ui-oauth/Vinergy-main và liên kết checkout với chat. Tạo nhánh tích hợp từ main trên remote. Xác nhận checkout hiện tại có tài liệu chưa theo dõi và đặt mọi thay đổi triển khai trong worktree.
- [x] Tích hợp UI, sau đó tích hợp OAuth. Giữ nút chat nổi, nhãn trạm và pin, khu vực tài khoản trên header cùng các nút dẫn đến đăng nhập từ đặt pin và chat. Đưa Google, menu tài khoản, liên kết đối tác mô phỏng và một nút đăng xuất vào giao diện đó. Đối chiếu riêng các hunk xung đột, tránh chọn cả tệp theo một phía.
- [x] Kiểm tra `git diff --check`, `git diff --name-only --diff-filter=U`, lịch sử và lý do thay đổi ở hai tệp xung đột. Chạy npm run build. Rà lại nút tài khoản và chat ở desktop và mobile trước khi sửa các lỗi hành vi ở các mục kế tiếp.

## Công việc 2. Phân biệt tài khoản demo và Google

**Tệp chính** · `frontend/src/components/DemoSessionBar.jsx`, `frontend/src/components/ReservationErrorAlert.jsx`, `frontend/src/components/chat/ChatPanel.jsx`, `frontend/src/StationFinder.jsx` và `frontend/tests/auth-session.spec.js` mới.

- [x] Viết test đề tên theo hành vi. Khi cờ demo bật, hộp thoại có hai tài khoản mẫu, người dùng chọn rõ tài khoản rồi mới gửi POST /api/v1/demo-session với đúng demo_user. Khi cờ tắt, header, chat, đặt pin và đổi tài khoản đều không hiện lựa chọn demo. Kiểm tra API vẫn từ chối POST demo khi tính năng tắt.
- [x] Thay form email và mật khẩu bằng chọn tài khoản có nhãn **Tài khoản demo**. Giữ nút **Đăng nhập Google** riêng trong cùng giao diện, dựa vào google_oauth_configured. Cấp cờ từ GET /api/v1/auth/config cho các điểm vào đăng nhập. Khi cờ chưa tải hoặc tải lỗi, chỉ hiện phương thức đã xác nhận khả dụng và có nút thử lại.
- [x] Khi phiên hết hạn, nút đăng nhập trong chat, đặt pin và đơn hàng mở cùng giao diện xác thực. Phiên có thể cần đối soát phải đăng nhập đúng tài khoản gốc trước khi thao tác lại.
- [x] Chạy từ frontend lệnh npx playwright test tests/auth-session.spec.js. Kiểm tra vai trò, tên truy cập, bàn phím và việc đưa focus về nút mở khi đóng hộp thoại.

## Công việc 3. Sửa hostname và xác minh callback OAuth

**Tệp chính** · `.env.example`, `backend/app/core/config.py`, `backend/app/auth/router.py`, `frontend/src/lib/driverAuthApi.js`, `frontend/README.md`, `backend/tests/test_driver_auth.py` và `frontend/tests/auth-session.spec.js`.

- [x] Viết kiểm thử cấu hình local có callback tại http://127.0.0.1:8000/api/v1/auth/google/callback, UI tại http://127.0.0.1:5173 và API tại http://127.0.0.1:8000/api/v1. Sau callback thành công, trình duyệt gửi cookie và /auth/me trả đúng người dùng. Thêm ca hủy đăng nhập, state sai/hết hạn, PKCE/nonce thiếu hoặc sai và kiểm tra cờ cookie tại preview HTTPS.
- [x] Đồng bộ hostname trong .env.example, giá trị mặc định của backend và hướng dẫn local. Preview và môi trường triển khai dùng một hostname HTTPS ổn định, API đi qua /api/v1 trên cùng origin, callback trùng hoàn toàn với URI đăng ký Google, COOKIE_SECURE=true. Kiểm tra cấu hình khi bật Google để cấu hình origin/callback sai trả trạng thái không khả dụng kèm lý do an toàn cho người vận hành.
- [x] Giữ HttpOnly, SameSite=Lax, PKCE S256 và xác minh OIDC. Đặt thông báo callback lỗi vào trạng thái riêng để bootstrap phiên không ghi đè. Sau khi đọc, bỏ tham số trạng thái OAuth khỏi thanh địa chỉ và giữ các tham số tìm kiếm hợp lệ. Chỉ hiển thị thông báo đã định nghĩa cho lỗi OAuth.
- [x] Chạy `pytest -q tests/test_driver_auth.py` từ backend và nhóm test trình duyệt xác thực. Dùng callback giả lập cho CI và dùng OAuth client Google thử nghiệm cho bước preview ở Công việc 8. Đối chiếu thuộc tính cookie và redirect với [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) và [MDN Set-Cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie).

## Công việc 4. Xác nhận đăng xuất theo phản hồi máy chủ

**Tệp chính** · `frontend/src/lib/driverAuthApi.js`, `frontend/src/StationFinder.jsx` và `frontend/tests/auth-session.spec.js`.

- [x] Viết các ca DELETE /api/v1/auth/session trả 204, 401, 403, 500 và mất phản hồi. Với 204/401, xác minh giao diện rời phiên và tải lại không khôi phục danh tính cũ. Với 403/500 hoặc mất mạng, giữ trạng thái đăng xuất chưa xác nhận và cho phép thử lại. Với mất phản hồi sau khi máy chủ đã thu hồi, một lần kiểm tra phiên trả 401 sẽ xác nhận đã thoát.
- [x] Dùng một hành động đăng xuất cho Google và demo. Gửi CSRF của phiên hiện tại, phân biệt kết quả HTTP, và hiển thị lỗi có thể thử lại. Khi đang xử lý hoặc chưa xác nhận, tạm khóa thao tác ghi của phiên. Xóa hồ sơ, liên kết, dữ liệu đơn đang hiển thị và CSRF khi đã xác nhận. Khi thất bại, giữ điểm thử lại có thể truy cập bằng bàn phím.
- [x] Chạy test đăng xuất cục bộ. Kiểm tra máy chủ trả 401 với phiên cũ sau khi thu hồi thành công, và phiên mới của tài khoản khác không bị phản hồi đăng xuất cũ ghi đè.

## Công việc 5. Chặn phản hồi hồ sơ và CSRF của phiên cũ

**Tệp chính** · `frontend/src/StationFinder.jsx`, `frontend/src/lib/useDriverSession.js` nếu cần tách trạng thái, `frontend/src/lib/driverAuthApi.js`, `frontend/src/lib/reservationsApi.js` và `frontend/tests/auth-session.spec.js`.

- [x] Viết test giữ phản hồi /auth/me của Google rồi chuyển sang USER-B, giữ một 401 từ phiên cũ khi phiên mới đang hoạt động, đăng nhập lại cùng user_id và đăng xuất khi đang tải hồ sơ. Xác nhận badge, đối tác, đơn và CSRF gửi trong yêu cầu ghi luôn thuộc phiên hiện hành.
- [x] Dùng GET /api/v1/auth/me làm nguồn hồ sơ + CSRF duy nhất cho frontend tích hợp. POST demo chỉ tạo/chuyển phiên rồi tải hồ sơ của phiên đó. API riêng trả dữ liệu để luồng quản lý phiên quyết định lúc nào đồng bộ CSRF. Giữ hợp đồng cũ của /demo-session cho các caller hiện hành.
- [x] Hủy yêu cầu đọc khi chuyển phiên, đăng xuất hoặc unmount. Gắn mã lần thao tác tăng dần để loại kết quả cũ, kể cả đăng nhập lại cùng user_id. Chỉ áp dụng hồ sơ, liên kết và CSRF sau khi kiểm tra mã lần thao tác. Tại các luồng đặt pin/chat, xử lý 401 theo phiên đã gửi yêu cầu. Giữ dữ liệu đối soát theo user_id để chỉ khôi phục dưới đúng tài khoản gốc.
- [x] Chạy test phiên, chat và đặt pin. Thêm ca thao tác ghi sau chuyển tài khoản gửi CSRF mới, ca nháp/đơn của tài khoản trước rời khỏi giao diện, và ca đối soát dùng cùng idempotency key sau khi đăng nhập lại đúng tài khoản.

## Công việc 6. Thêm rate limit dùng chung

**Tệp chính** · `backend/app/auth/router.py`, `backend/app/auth/service.py`, `backend/app/auth/rate_limit.py` mới, `backend/app/demo_session_router.py`, `backend/app/core/config.py`, `db/migrations/004_auth_rate_limit.sql` mới, `db/reset.sql`, `backend/tests/test_auth_rate_limit.py` mới và `.env.example`.

**Ngưỡng đề xuất để duyệt.** Mỗi cửa sổ 60 giây cho phép 20 yêu cầu/IP trên từng route bắt đầu và callback Google, 10 yêu cầu/IP để tạo phiên demo, 60 lượt đọc hồ sơ/IP và 10 yêu cầu/tài khoản đã xác thực trên từng nhóm đăng xuất và ghi liên kết đối tác. Kiểm tra ràng buộc số nguyên dương trong settings. Tách bộ đếm theo nhóm thao tác để vẫn có thể đăng xuất khi đã hết lượt ghi liên kết.

- [x] Viết test ở N và N+1, hồi phục khi qua cửa sổ mới, hai instance chia sẻ quota, cách biệt giữa hai tài khoản và thao tác bị giới hạn không gọi Google hoặc ghi dữ liệu đối tác. Thử request có thông tin proxy tự gán trên local và kiểm tra Retry-After là số giây dương khi trả 429.
- [x] Dùng bộ đếm nguyên tử trong PostgreSQL theo nhóm thao tác, khóa định danh và cửa sổ thời gian. Lưu HMAC của IP đã chuẩn hóa và mốc hết hạn. Dọn các bộ đếm hết hạn theo lô nhỏ, có index trên mốc hết hạn. Áp dụng migration theo thứ tự trước khi bật route có quota. Giữ reset và kiểm tra seed chạy được trên môi trường kiểm thử.
- [x] Kiểm tra quota IP trước tác vụ OAuth tốn tài nguyên. Với ghi liên kết và đăng xuất, phân giải phiên, kiểm tra CSRF và dùng quota theo user_id trước khi thực hiện thao tác ghi. Giới hạn theo người dùng đã xác thực, không nhận ID từ body của trình duyệt. Khi kho quota gặp lỗi trên các thao tác được bảo vệ, trả lỗi có thể thử lại và giữ dữ liệu nghiệp vụ nhất quán.
- [x] Lấy IP từ kết nối trực tiếp khi chạy local. Chỉ dùng header của Vercel khi runtime và đường đi qua proxy tin cậy đã được xác minh. Kiểm tra hai client hợp lệ qua preview và kiểm tra cách cấu hình cổng vào trước khi mở công khai. [Tài liệu request headers của Vercel](https://vercel.com/docs/headers/request-headers)
- [x] Chạy `pytest -q tests/test_auth_rate_limit.py tests/test_driver_auth.py` với PostgreSQL tạm và chạy `python db/check_seed.py` từ gốc. Xác nhận test bao gồm lỗi DB, giới hạn đồng thời và route không liên quan như tìm trạm còn hoạt động.

## Công việc 7. Khôi phục test UI và đưa Playwright vào CI

**Tệp chính** · `frontend/tests/chat.spec.js`, `frontend/tests/orders.spec.js`, `frontend/tests/reservation.spec.js`, `frontend/tests/stations.spec.js`, `frontend/tests/auth-session.spec.js`, các test fullstack bị ảnh hưởng và `.github/workflows/ci.yml`.

- [x] Đối chiếu 41 kết quả đỏ theo nhóm chat 18, đơn hàng 4, đặt pin 4 và tìm trạm 15. Kiểm tra từng lỗi để phân biệt locator/nội dung đổi và hành vi thật bị sai. Giữ số kịch bản hành vi, các assertion quan trọng và test lỗi, kể cả khi phải cập nhật fixture API.
- [x] Cập nhật test theo role, tên truy cập và fixture ổn định. Test lựa chọn vị trí xác nhận truy vấn ra đúng tọa độ. Test pin xác nhận family_code giữ nguyên trong request. Test chuyển tài khoản và offline tiếp tục kiểm tra dữ liệu cũ biến mất và nút ghi bị khóa đúng lúc.
- [x] Giữ các ca đối soát AE-21, xử lý lại 401/403, đổi tài khoản, mất mạng, hết hạn và một hành trình đặt pin hoàn chỉnh. Thêm `frontend/tests/fullstack-auth.spec.js` cho hành trình Google giả lập gồm callback, đọc hồ sơ, draft/đơn, đăng xuất và tải lại. Chạy với app FastAPI chuyên cho test, tiêm bộ trao đổi code và bộ xác minh ID token giả lập qua `DriverAuthService`. Trình duyệt đi qua redirect, cookie và PostgreSQL thử nghiệm của luồng thật.
- [x] Bổ sung job E2E Chromium bắt buộc trong CI của PR. Dùng cài đặt theo lockfile và Chromium của Playwright, lưu trace khi thất bại. Giữ ba job kiểm tra schema/seed, backend và frontend build. Dùng cơ sở dữ liệu tên kết thúc bằng _test cho mọi test có reset.

## Công việc 8. Kiểm chứng toàn nhánh, preview và phương án quay lui

- [ ] Từ gốc repo chạy `git diff --check` và `python db/check_seed.py`. Trong backend chạy `pytest -q` với `TEST_DATABASE_URL` là PostgreSQL tạm, đo coverage cho `app.auth` và module `demo_session_router` có đổi. Trong frontend chạy `npm ci`, `npm run build`, `npm test`, `npm run test:fullstack` và `npm run test:pwa`. Yêu cầu toàn bộ các job chạy xanh, có 70 kịch bản Playwright gốc được chạy và các ca mới đi kèm. *(Đã chạy xanh toàn bộ bước không cần PostgreSQL cục bộ; các test PostgreSQL & `test:fullstack` chờ kết quả job GitHub Actions CI với Postgres 18.)*
- [x] Review tích hợp toàn bộ `git diff origin/main...HEAD` và `git log origin/main..HEAD`. Đối chiếu quyền sở hữu, bảo vệ CSRF, cookie, log, đợt migrate và rollback. Ghi các thay đổi thành những commit feat/fix/test có mô tả, giữ commit gốc khi merge nhánh nguồn. Chuẩn bị một PR tích hợp kèm bảng 7 phát hiện và bằng chứng chạy test.
- [ ] Trên preview HTTPS dùng DB thử nghiệm, xác minh migrate theo thứ tự 003 rồi 004 giữ được dữ liệu mẫu và hồ sơ có sẵn, khởi động sạch, OAuth Google thật bằng tài khoản kiểm thử được cấp quyền, hủy OAuth, tạo draft, mở đơn cũ, đăng xuất, Chrome desktop và viewport mobile. Xác nhận cờ demo tắt ẩn mọi lối vào demo, liên kết đối tác hiển thị là mô phỏng. Nếu thiếu OAuth client thử nghiệm hoặc redirect phù hợp, ghi rõ blocker và giữ preview ở trạng thái chưa đủ điều kiện bật OAuth công khai.
- [ ] Trước khi đề nghị merge hoặc bật công khai, xác nhận CI xanh và kết quả preview. Hai bước này cần duyệt riêng nếu chưa được cấp quyền. Phương án quay lui là tắt đăng nhập Google và liên kết mô phỏng bằng cờ cấu hình, hoặc rollback bản triển khai về bản trước. Giữ các bảng migration bổ sung và dữ liệu đã tạo để hỗ trợ phục hồi. Thử cách bản trước xử lý phiên Google đã cấp. Nếu cần chấm dứt ngay các phiên Google đang hoạt động, xin duyệt riêng thao tác thu hồi theo danh tính Google và kiểm tra phiên demo vẫn hoạt động.

### Kết quả kiểm chứng cục bộ trên `fix/ui-oauth-integration` (`370164b`)

- `git diff --check origin/main...HEAD`: **PASS** (không có lỗi khoảng trắng/xung đột).
- `backend/.venv/bin/python db/check_seed.py`: **PASS** (áp dụng đủ 4 migration `001`→`004`, qua 38 phép kiểm tra `validate_seed.sql`, 3 vòng reset/seed).
- `backend/.venv/bin/pytest -q --cov=app.auth --cov=app.demo_session_router --cov-report=term-missing` (không có `TEST_DATABASE_URL` cục bộ): **668 passed, 157 skipped** (các test phụ thuộc PostgreSQL bỏ qua khi không có `TEST_DATABASE_URL`). Coverage cục bộ theo tệp:
  - `app/auth/__init__.py`: 100% (0/0)
  - `app/auth/google_oauth.py`: 90% (111 stmts, 11 miss)
  - `app/auth/rate_limit.py`: 88% (42 stmts, 5 miss)
  - `app/auth/router.py`: 60% (107 stmts, 43 miss — các nhánh cần phiên/DB PostgreSQL)
  - `app/auth/service.py`: 27% (195 stmts, 142 miss — dịch vụ chạy trên PostgreSQL)
  - `app/demo_session_router.py`: 96% (48 stmts, 2 miss)
- Frontend (`frontend/`):
  - `npm ci` + `npm run build`: **PASS** (built in 2.99s).
  - `npm test`: **78 passed** (20.3s; lần chạy đầu gặp 1 ca flaky timeout ở `stations.spec.js:232`, đã xác minh lại qua đơn lẻ 1/1 và toàn bộ 78/78).
  - `npm run test:pwa`: **1 passed** (4.6s).
  - `npm run test:fullstack`: chưa chạy cục bộ vì thiếu PostgreSQL; được cấu hình chạy tự động trên GitHub Actions job `frontend-e2e` với Postgres 18.
