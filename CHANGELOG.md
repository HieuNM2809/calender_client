# Nhật ký thay đổi

## 2.0.0 — 2026-12-06

**Máy chủ viết lại bằng Rust.**

- `src/main.rs` (axum + SQLite) thay cho `serve.js` (Node.js).
- Giữ nguyên API và cấu trúc database. Bản mới mở được `calendar.db` của bản cũ; mật khẩu, phiên đăng nhập và ảnh Khoảnh khắc vẫn dùng được.
- Máy chủ là một file chạy duy nhất. Không cần cài Node.js để chạy.
- Thêm kiểm thử: `cargo test`.
- Dockerfile build nhiều bước. Image cuối chỉ chứa máy chủ và các file giao diện, chạy bằng người dùng thường.
- Thêm biến môi trường `APP_DIR` (thư mục chứa giao diện).
- Lệnh khôi phục quyền quản trị đổi thành `lich reset-password <tên đăng nhập> [--admin]`.
- Thêm README tiếng Anh, [hướng dẫn phát triển](docs/PHAT-TRIEN.md) và video demo.

**Nâng cấp từ 1.x:** dừng bản Node, build bản Rust (`cargo build --release`) và chạy với cùng `DATA_DIR`. Không cần chuyển dữ liệu. Trên máy chủ, sửa `ExecStart` của systemd thành `/usr/local/bin/lich` (xem [DEPLOY.md](docs/DEPLOY.md)).

## 1.0.0 — 2026-12-05

Bản đầu tiên, máy chủ Node.js (`serve.js`).

- Lịch theo ngày, tuần, 4 ngày, tháng, năm, lịch biểu; sự kiện lặp lại, khách mời, lời nhắc, việc cần làm, lịch hẹn, ngày lễ Việt Nam, nhập/xuất .ics.
- Tài khoản nhiều người dùng, quản trị viên, dữ liệu lưu trong SQLite.
- Kết nối Google Tasks và Notion.
- Blog công nghệ do lịch trình Claude desktop viết mỗi sáng.
- Khoảnh khắc: chia sẻ ảnh với bạn bè.
- Hướng dẫn sử dụng, hướng dẫn tích hợp và deploy lên server miễn phí.
