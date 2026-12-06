# Lịch

**Tiếng Việt** | [English](README.en.md)

Ứng dụng lịch chạy trên trình duyệt, tự host trên máy chủ của bạn. Máy chủ viết bằng **Rust** (axum + SQLite), giao diện bằng JavaScript thuần. Giao diện theo kiểu lịch tuần quen thuộc, có tài khoản cho nhiều người dùng, lưu dữ liệu bằng SQLite, kết nối được với **Google Tasks** và **Notion**, có **Blog công nghệ** do AI viết mỗi sáng và trang **Khoảnh khắc** để chia sẻ ảnh với bạn bè.

## Video demo

[![Xem video demo](docs/demo/demo-week.png)](docs/demo/demo.webm)

Bấm vào ảnh để xem [video demo (41 giây)](docs/demo/demo.webm): tạo tài khoản, tạo sự kiện bằng cách kéo, đổi chế độ xem, Blog công nghệ, kết bạn và đăng ảnh trong Khoảnh khắc.

| Blog công nghệ | Khoảnh khắc |
|---|---|
| ![Blog công nghệ](docs/demo/demo-blog.png) | ![Khoảnh khắc](docs/demo/demo-moments.png) |

Video được quay tự động bằng Playwright từ [scripts/record-demo.js](scripts/record-demo.js). Muốn quay lại sau khi sửa giao diện:

```powershell
cargo build --release
npm i --no-save playwright
npx playwright install chromium
npm run demo:video
```

Script chạy một server riêng với dữ liệu tạm, không đụng tới thư mục `data/` của bạn. Video và ảnh được ghi vào `docs/demo/`.

## Tính năng

- **Các chế độ xem:** Ngày, Tuần, 4 ngày, Tháng, Năm, Lịch biểu; tìm kiếm; lịch nhỏ ở thanh bên.
- **Sự kiện:** kéo để tạo, kéo để dời, kéo mép để đổi giờ; sự kiện cả ngày và nhiều ngày; màu riêng; địa điểm; mô tả.
- **Sự kiện lặp lại:** hằng ngày/tuần/tháng/năm hoặc tùy chỉnh. Khi sửa hoặc xóa, hỏi áp dụng cho "sự kiện này", "sự kiện này và các sự kiện tiếp theo" hay "tất cả".
- **Khách mời và phản hồi** (Có / Không / Có thể), **lời nhắc** (thông báo trong ứng dụng và trên máy tính).
- **Việc cần làm, lịch hẹn, nhiều lịch** (tạo, đổi tên, đổi màu, ẩn/hiện), **ngày lễ Việt Nam** (cả âm lịch).
- **Nhập/xuất tệp .ics**, ghi chú, danh bạ khách, bản đồ địa điểm.
- **Tài khoản:** đăng nhập bắt buộc; người tạo tài khoản đầu tiên là quản trị viên; quản trị viên tạo, khóa, xóa, đổi vai trò, đặt lại mật khẩu cho người dùng; mỗi người có dữ liệu riêng.
- **Google Tasks:** xem, thêm, đánh dấu xong, xóa việc; việc có hạn hiện lên lịch.
- **Notion:** các trang trong một database Notion (có cột Date) hiện lên lịch; chép sự kiện từ lịch sang Notion.
- **Blog công nghệ:** mỗi sáng một lịch trình trong Claude desktop tổng hợp tin công nghệ bằng tiếng Việt, ghi ra file `blog/YYYY-MM-DD.json`; ứng dụng đọc file và hiện thành trang blog. Không cần API key.
- **Khoảnh khắc** (kiểu Locket): chụp ảnh vuông bằng camera hoặc chọn ảnh, thêm chú thích, chia sẻ với bạn bè trên cùng máy chủ, thả cảm xúc.
- Dùng được trên điện thoại.

## Chạy thử trên máy

Cần **Rust** (bản stable mới, cài qua [rustup](https://rustup.rs)) và Git.

```powershell
git clone https://github.com/HieuNM2809/calender_client.git
cd calender_client
cargo run --release
```

Lần build đầu mất vài phút vì phải tải và biên dịch thư viện. Mở <http://localhost:5173>. Lần đầu sẽ hiện màn hình **Tạo tài khoản quản trị**.

Sau khi build, máy chủ là một file duy nhất: `target/release/lich` (Windows: `lich.exe`). Chạy file này từ thư mục dự án để nó tìm thấy `index.html`, hoặc đặt `APP_DIR` trỏ tới thư mục đó.

### Cài Rust trên Windows

SQLite được biên dịch kèm vào máy chủ, nên cần một trình biên dịch C. Chọn một trong hai cách:

- **MSVC (mặc định của rustup):** cài [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/), chọn *Desktop development with C++*, rồi chạy `rustup-init.exe`.
- **GNU, không cần Visual Studio:** cài Rust với `rustup-init.exe --default-host x86_64-pc-windows-gnu`, tải [WinLibs MinGW-w64](https://winlibs.com) (bản UCRT, x86_64), giải nén và thêm thư mục `mingw64\bin` vào `PATH`.

Mạng công ty chặn kiểm tra thu hồi chứng chỉ (lỗi `CRYPT_E_NO_REVOCATION_CHECK` khi `cargo` tải thư viện)? Đặt `CARGO_HTTP_CHECK_REVOKE=false` cho lần tải đó.

### Kiểm thử

```powershell
cargo test
```

Dữ liệu nằm trong thư mục `data/`: `calendar.db` và ảnh Khoảnh khắc trong `data/moments/`. Muốn sao lưu thì chép cả thư mục `data`.

## Tài liệu

| Tài liệu | Nội dung |
|---|---|
| [Hướng dẫn sử dụng](docs/HUONG-DAN-SU-DUNG.md) | Cách dùng từng chức năng, phím tắt, quản lý người dùng |
| [Kết nối Google Tasks và Notion](docs/TICH-HOP.md) | Tạo OAuth Client ID cho Google, tạo tích hợp Notion |
| [Deploy lên server miễn phí](docs/DEPLOY.md) | Oracle Cloud / Google Cloud miễn phí, HTTPS, tên miền, sao lưu |
| [Định dạng file blog](blog/README.md) | Cấu trúc file JSON mà lịch trình Claude ghi ra |
| [Hướng dẫn phát triển](docs/PHAT-TRIEN.md) | Cấu trúc máy chủ Rust, database, thêm API, kiểm thử |
| [Nhật ký thay đổi](CHANGELOG.md) | Các phiên bản và cách nâng cấp |

## Cấu hình

Đặt biến môi trường, hoặc tạo file `.env` trong thư mục dự án (xem [.env.example](.env.example)):

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | `5173` | Cổng chạy server |
| `HOST` | tất cả địa chỉ | Đặt `127.0.0.1` khi chạy sau Caddy/Nginx |
| `DATA_DIR` | `./data` | Thư mục chứa `calendar.db` |
| `TRUST_PROXY` | tắt | Đặt `1` khi chạy sau reverse proxy |
| `COOKIE_SECURE` | tắt | Đặt `1` khi chạy qua https |
| `GOOGLE_CLIENT_ID` | trống | Bật Google Tasks |
| `BLOG_DIR` | `./blog` | Thư mục chứa các số blog `YYYY-MM-DD.json` |
| `APP_DIR` | tự tìm | Thư mục chứa `index.html` và các file giao diện |

Quên mật khẩu quản trị? Chạy `lich reset-password <tên đăng nhập> --admin` (hoặc `cargo run --release -- reset-password <tên đăng nhập> --admin`) trên máy chủ; lệnh in ra mật khẩu mới.

## Cấu trúc mã nguồn

| File | Vai trò |
|---|---|
| `src/main.rs` | Máy chủ Rust: trả file tĩnh, API tài khoản, API dữ liệu, proxy Notion, blog, Khoảnh khắc, SQLite |
| `src/tests.rs` | Kiểm thử API (`cargo test`) |
| `Cargo.toml` | Thư viện Rust dùng cho máy chủ |
| `index.html` | Khung trang |
| `app.js` | Toàn bộ giao diện lịch: các chế độ xem, kéo thả, sự kiện lặp lại, trình sửa, cài đặt, .ics |
| `account.js` | Màn hình đăng nhập, quản lý tài khoản, quản lý người dùng, khởi động ứng dụng |
| `gtasks.js` | Kết nối Google Tasks (chạy trong trình duyệt) |
| `notion.js` | Kết nối Notion (qua máy chủ) |
| `blog.js` | Trang Blog công nghệ |
| `moments.js` | Trang Khoảnh khắc: camera, ảnh, bạn bè, cảm xúc |
| `blog/` | Các số blog do lịch trình Claude ghi ra |
| `scripts/record-demo.js` | Quay video demo bằng Playwright |
| `docs/` | Tài liệu, video và ảnh demo |
| `styles.css`, `styles-ext.css` | Giao diện |

### API

Mọi yêu cầu thay đổi dữ liệu (POST/PUT/PATCH/DELETE) phải gửi header `X-Requested-With: cal` để chống CSRF.

| Phương thức | Đường dẫn | Mô tả |
|---|---|---|
| GET | `/api/auth/status` | Đã có người dùng chưa, có cho tự đăng ký không, người dùng hiện tại |
| POST | `/api/auth/register` | Tạo tài khoản: luôn được phép với tài khoản đầu tiên; sau đó chỉ khi bật tự đăng ký |
| POST | `/api/auth/login`, `/api/auth/logout` | Đăng nhập, đăng xuất (cookie `sid`, HttpOnly) |
| PATCH | `/api/auth/me` | Đổi tên hiển thị |
| POST | `/api/auth/password` | Đổi mật khẩu (đăng xuất các thiết bị khác) |
| GET, PUT | `/api/data` | Đọc / ghi toàn bộ lịch của người dùng |
| GET, POST | `/api/admin/users` | Danh sách / tạo người dùng (quản trị viên) |
| PATCH, DELETE | `/api/admin/users/:id` | Sửa / xóa người dùng (quản trị viên) |
| GET, PUT | `/api/admin/settings` | Bật/tắt tự đăng ký |
| GET, PUT, DELETE | `/api/notion` | Trạng thái / kết nối / ngắt kết nối Notion |
| GET | `/api/notion/events?from=YYYY-MM-DD&to=YYYY-MM-DD` | Trang Notion trong khoảng ngày |
| POST | `/api/notion/pages` | Tạo trang Notion từ một sự kiện |
| GET | `/api/blog`, `/api/blog/YYYY-MM-DD` | Danh sách số blog / nội dung một số |
| GET, POST | `/api/moments` | Ảnh của bạn và bạn bè (60 ảnh mỗi lần, `?before=` để xem thêm) / đăng ảnh (JPEG, base64) |
| GET | `/api/moments/:id/photo` | Ảnh (chỉ chủ ảnh và bạn bè) |
| POST | `/api/moments/:id/react` | Thả hoặc bỏ cảm xúc |
| DELETE | `/api/moments/:id` | Xóa ảnh của mình |
| GET, POST | `/api/friends` | Bạn bè và lời mời / gửi lời mời theo tên đăng nhập |
| POST, DELETE | `/api/friends/:id/accept`, `/api/friends/:id` | Chấp nhận / hủy kết bạn, từ chối hoặc hủy lời mời |

### Bảo mật

- Mật khẩu được băm bằng scrypt, có salt riêng cho từng người.
- Mã phiên được lưu dưới dạng băm SHA-256 và hết hạn sau 30 ngày.
- Sau 10 lần đăng nhập sai, IP đó bị chặn trong 15 phút.
- Server chỉ trả các file của ứng dụng. Database và mã nguồn server không tải được qua trình duyệt.
- Mã tích hợp Notion chỉ lưu trên server. Token Google chỉ nằm trong bộ nhớ trình duyệt, không lưu lại.
- Ảnh Khoảnh khắc chỉ trả về cho chủ ảnh và bạn bè đã chấp nhận, và không được lưu đệm trong trình duyệt. Server chỉ nhận file JPEG, tối đa 4 MB.
- Nội dung blog được làm sạch trước khi hiển thị: chỉ lấy văn bản thuần, link chỉ nhận http/https.
