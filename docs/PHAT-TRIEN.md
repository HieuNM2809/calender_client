# Hướng dẫn phát triển

Tài liệu này dành cho người muốn sửa hoặc mở rộng mã nguồn. Muốn dùng ứng dụng thì xem [Hướng dẫn sử dụng](HUONG-DAN-SU-DUNG.md). Muốn đưa lên máy chủ thì xem [Deploy](DEPLOY.md).

## Tổng quan

```
Trình duyệt (index.html + *.js + *.css)
        │  fetch /api/…  (cookie "sid", header X-Requested-With: cal)
        ▼
Máy chủ Rust: src/main.rs (axum)
        ├── SQLite: DATA_DIR/calendar.db
        ├── Ảnh Khoảnh khắc: DATA_DIR/moments/<id>.jpg
        ├── Blog: BLOG_DIR/YYYY-MM-DD.json  (do lịch trình Claude desktop ghi)
        └── Notion API (máy chủ gọi thay trình duyệt, vì Notion không hỗ trợ CORS)
```

- **Giao diện** là JavaScript thuần, không cần build. Máy chủ trả nguyên các file trong danh sách `PUBLIC`.
- **Máy chủ** là một file nhị phân duy nhất (`target/release/lich`). SQLite được biên dịch kèm, nên máy chủ không cần cài thêm gì.
- Google Tasks chạy hoàn toàn trong trình duyệt (`gtasks.js`). Máy chủ chỉ trả `GOOGLE_CLIENT_ID` qua `/api/auth/status`.

## Chuẩn bị

1. Cài Rust và trình biên dịch C (xem [README](../README.md#cài-rust-trên-windows)).
2. Build và chạy:

   ```powershell
   cargo run
   ```

   Bản debug vẫn băm mật khẩu nhanh vì `Cargo.toml` bật tối ưu cho các thư viện (`[profile.dev.package."*"]`).
3. Mở <http://localhost:5173>. Sửa file giao diện xong chỉ cần tải lại trang. Sửa `src/main.rs` thì dừng (`Ctrl+C`) rồi chạy lại `cargo run`.

Muốn thử mà không đụng dữ liệu thật thì đổi thư mục dữ liệu và cổng:

```powershell
$env:DATA_DIR = "$env:TEMP\lich-thu"; $env:PORT = "5180"; cargo run
```

## Cấu trúc `src/main.rs`

Các phần theo thứ tự trong file:

| Phần | Nội dung |
|---|---|
| errors | `HttpError` và `err(status, msg)`: mọi lỗi trả về `{ "error": "…" }` với mã HTTP tương ứng. Lỗi SQLite thành 500 "Lỗi máy chủ" và được ghi ra log. |
| helpers | Các hàm bắt chước cách JavaScript xử lý giá trị (`truthy`, `js_string`, `s`, `slice16`), để API trả kết quả giống bản Node trước đây. |
| passwords | Băm mật khẩu bằng scrypt (N=16384, r=8, p=1, 64 byte), dạng `scrypt$<salt base64>$<hash base64>`. Chạy trong `spawn_blocking`. |
| app state | `Config` (đọc từ biến môi trường) và `App` (kết nối SQLite trong `Mutex`, bộ đếm đăng nhập sai, bộ nhớ đệm blog, HTTP client). |
| database | `open_db` tạo bảng; `read_data` / `write_data` cho `/api/data`; `get_kv` / `set_kv` cho dữ liệu riêng của từng người. |
| request / response | `Req` (method, đường dẫn, header, body, IP) và `send_json`. |
| sessions | Tạo phiên, đọc người dùng hiện tại từ cookie, chặn sau 10 lần đăng nhập sai. |
| API | `api()`: tài khoản, dữ liệu, quản trị. Các nhóm còn lại chuyển sang `notion_api`, `blog_api`, `moments_api`. |
| Khoảnh khắc | Bạn bè, ảnh, cảm xúc. Mọi truy cập ảnh đều kiểm tra `are_friends`. |
| tech blog | Đọc và làm sạch file blog (`clean_issue`), lưu đệm theo thời gian sửa file. |
| Notion | `notion_call` gọi API Notion; `notion_api` kết nối, đọc trang, tạo trang. |
| HTTP entry point | `route()`: `/api/…` hoặc file tĩnh; thêm header bảo mật cho mọi phản hồi. |
| command line | `lich reset-password <tên> [--admin]`. |
| main | Đọc `.env`, mở database, mở cổng, chạy máy chủ. |

Định tuyến được viết tay bằng `if` và biểu thức chính quy (không dùng router của axum), theo đúng thứ tự của bản Node cũ. Một đường dẫn đúng nhưng sai phương thức sẽ rơi xuống cuối và trả 404.

## Cơ sở dữ liệu

| Bảng | Nội dung |
|---|---|
| `users` | Tài khoản: `username` (không phân biệt hoa thường), `name`, `pass_hash`, `role` (`admin`/`user`), `disabled` |
| `sessions` | Phiên đăng nhập: `token_hash` = SHA-256 của cookie `sid`, `expires_at` (mili giây) |
| `calendars`, `events` | Lịch và sự kiện của từng người. Cột `data` giữ nguyên JSON do giao diện gửi lên; các cột khác chỉ để tra cứu |
| `user_kv` | Dữ liệu khác của từng người: `settings`, `notes`, `notion` (gồm cả mã tích hợp, không bao giờ trả về trình duyệt) |
| `app_settings` | Cài đặt chung: `allowSignup` |
| `friends` | Lời mời và quan hệ bạn bè: `from_id`, `to_id`, `status` (`pending`/`accepted`) |
| `moments`, `reactions` | Ảnh Khoảnh khắc (file ảnh nằm ngoài database) và cảm xúc |

Xóa một người dùng sẽ xóa dây chuyền (`ON DELETE CASCADE`) toàn bộ dữ liệu của họ. Ảnh của họ được xóa riêng khỏi thư mục `moments`.

Database dùng chế độ WAL. Khi sao lưu bằng cách chép file, hãy dừng máy chủ trước, hoặc dùng `sqlite3 calendar.db ".backup …"` như trong [DEPLOY.md](DEPLOY.md#bước-7-sao-lưu-tự-động).

## Thêm một API mới

Ví dụ thêm `GET /api/hello` trả lời chào người đang đăng nhập:

1. Trong `api()` ở `src/main.rs`, thêm trước dòng `Err(err(404, "Không tìm thấy"))` cuối hàm:

   ```rust
   if p == "/api/hello" && m == Method::GET {
       let u = need_user()?; // 401 nếu chưa đăng nhập
       return Ok(send_json(200, json!({ "message": format!("Xin chào {}", u.name) })));
   }
   ```

2. Nếu API nhận dữ liệu, đọc body bằng `req.json(giới_hạn_byte).await?`. Mọi yêu cầu không phải GET đã được kiểm tra header `X-Requested-With: cal` từ trước, không cần kiểm tra lại.
3. Thêm bài kiểm thử trong `src/tests.rs` (xem bên dưới).
4. Gọi từ giao diện bằng hàm `api()` có sẵn trong `app.js`, ví dụ `await api('GET', '/api/hello')`.

Một số quy tắc:

- Không giữ khóa database (`app.db()`) qua một lệnh `.await`. Lấy dữ liệu cần thiết, thả khóa, rồi mới chờ (băm mật khẩu, gọi Notion…).
- Thông báo lỗi trả cho người dùng viết bằng tiếng Việt.
- Chỉ trả về trình duyệt những gì cần thiết. Ví dụ mã Notion và mật khẩu băm không bao giờ được trả về.
- File giao diện mới phải được thêm vào danh sách `PUBLIC` thì máy chủ mới trả.

## Kiểm thử

```powershell
cargo test
```

`src/tests.rs` gồm:

- kiểm thử nhỏ cho các hàm hỗ trợ (đọc ID Notion, làm sạch blog, băm mật khẩu tương thích bản Node cũ);
- kiểm thử qua HTTP: mỗi bài chạy một máy chủ thật trên cổng ngẫu nhiên với thư mục dữ liệu tạm. Bài thử đăng nhập, gọi API như trình duyệt và kiểm tra mã trả về.

Kiểm tra giao diện bằng cách quay lại video demo (cần `cargo build --release` trước):

```powershell
npm i --no-save playwright
npx playwright install chromium
npm run demo:video
```

Script [scripts/record-demo.js](../scripts/record-demo.js) đi qua các bước chính: tạo tài khoản, kéo tạo sự kiện, đổi chế độ xem, Blog, Khoảnh khắc. Nếu một bước hỏng, script dừng với thông báo lỗi.

## Build bản phát hành

```powershell
cargo build --release
```

Kết quả là `target/release/lich.exe` (Windows) hoặc `target/release/lich` (Linux). Khi chạy, file này cần thấy `index.html` và các file giao diện: đặt nó trong thư mục dự án, hoặc đặt `APP_DIR`.

Build cho Linux bằng Docker: xem phần Docker trong [DEPLOY.md](DEPLOY.md#docker-tùy-chọn).
