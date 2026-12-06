# Kết nối Google Tasks và Notion

## Google Tasks

Google Tasks chạy hoàn toàn trong trình duyệt của người dùng, theo luồng *token* của Google Identity Services:

- Người dùng tự đăng nhập Google và cấp quyền.
- Token truy cập chỉ nằm trong bộ nhớ của trang. Server không lưu token và không đọc được dữ liệu Google.

Quản trị viên chỉ cần tạo **OAuth Client ID** một lần.

### Bước 1. Tạo project và bật API

1. Vào <https://console.cloud.google.com/> → chọn hoặc tạo một project, ví dụ `lich-app`.
2. **APIs & Services → Library**, tìm **Google Tasks API**, bấm **Enable**.

### Bước 2. Màn hình xin quyền (OAuth consent screen)

1. **APIs & Services → OAuth consent screen**. Trên giao diện mới, mục này tên là **Google Auth Platform**.
2. **Branding:** tên ứng dụng (ví dụ "Lịch") và email hỗ trợ.
3. **Audience:** chọn **External**.
   - Khi ứng dụng ở trạng thái **Testing**, chỉ những tài khoản có trong **Test users** mới kết nối được, tối đa 100 người. Thêm Gmail của từng người dùng vào đó.
   - Quyền Google Tasks thuộc nhóm "nhạy cảm". Muốn cho bất kỳ ai dùng (không cần thêm vào Test users) thì phải gửi Google xét duyệt (verification). Với dùng cá nhân hoặc nhóm nhỏ, để chế độ Testing là đủ.
4. **Data access:** thêm phạm vi `https://www.googleapis.com/auth/tasks`.

### Bước 3. Tạo Client ID

1. **APIs & Services → Credentials** (hoặc **Clients**) → **Create credentials → OAuth client ID**.
2. **Application type:** *Web application*.
3. **Authorized JavaScript origins:** thêm mọi địa chỉ mở ứng dụng, đúng cả `http`/`https` và cổng. Ví dụ:
   - `http://localhost:5173` (chạy thử trên máy)
   - `https://lich.duckdns.org` (bản deploy)
4. **Authorized redirect URIs:** để trống, vì luồng này không dùng.
5. Bấm **Create** và sao chép **Client ID**, dạng `…apps.googleusercontent.com`.

### Bước 4. Khai báo cho server

Thêm vào file `.env` trong thư mục dự án:

```
GOOGLE_CLIENT_ID=1234567890-abcdefg.apps.googleusercontent.com
```

Khởi động lại server. Dòng log `Google Tasks: bật` cho biết đã nhận cấu hình.

### Dùng

Mở **Việc cần làm → tab Google Tasks → Kết nối Google Tasks**.

Nếu cửa sổ đăng nhập Google không mở ra, hãy cho phép trang mở cửa sổ bật lên (pop-up) trong trình duyệt.

Lỗi thường gặp:

| Lỗi | Cách xử lý |
|---|---|
| `Error 400: redirect_uri_mismatch` hoặc `origin_mismatch` | Địa chỉ đang mở chưa có trong *Authorized JavaScript origins* |
| `Error 403: access_denied` | Tài khoản Google chưa có trong *Test users* |
| "Bạn chưa cấp quyền truy cập Google Tasks" | Khi Google hỏi, hãy tích vào ô cho phép Google Tasks |

---

## Notion

Notion chặn gọi API trực tiếp từ trình duyệt, nên **server làm trung gian**. Mỗi người dùng tự kết nối Notion của mình. Mã tích hợp được lưu trên server, trong database, gắn với tài khoản, và không bao giờ gửi ngược về trình duyệt.

### Bước 1. Tạo tích hợp

1. Vào <https://www.notion.so/profile/integrations> → **New integration**.
2. Đặt tên (ví dụ "Lịch"), chọn workspace, **Type: Internal**.
3. **Capabilities:** bật **Read content** và **Insert content**.
4. Lưu lại, rồi sao chép **Internal Integration Secret** (bắt đầu bằng `ntn_` hoặc `secret_`).

### Bước 2. Chuẩn bị database

1. Mở database muốn đưa lên lịch ở dạng trang đầy đủ (full page).
2. Database phải có ít nhất **một cột kiểu Date**.
3. **⋯ → Connections → Connect to** → chọn tích hợp vừa tạo.
4. **⋯ → Copy link** để lấy đường link database.

### Bước 3. Kết nối trong Lịch

**Cài đặt → Tích hợp → Notion → Kết nối**, dán mã tích hợp và link database, bấm **Kết nối**. Nếu database có nhiều cột ngày, mở lại **Cài đặt Notion** để chọn cột muốn dùng.

### Cách hiển thị

- Ngày không có giờ hiện là sự kiện **cả ngày**. Có ngày kết thúc thì kéo dài nhiều ngày.
- Ngày có giờ hiện đúng khung giờ. Không có giờ kết thúc thì mặc định kéo dài 1 giờ.
- Bấm vào sự kiện → **Mở trong Notion**.
- **Chép sự kiện sang Notion:** mở sự kiện → **⋮ → Thêm vào Notion**. Tiêu đề, ngày giờ và mô tả được chép sang.
- Ứng dụng tải các trang trong khoảng khoảng 2 tháng quanh ngày đang xem. Muốn tải lại thì mở thanh bên → **⋮** cạnh tên lịch Notion → **Cài đặt Notion…** → **Đồng bộ lại**.

### Giới hạn

- Hiện chỉ đọc và tạo trang. Đổi giờ hoặc xóa trang Notion thì làm trong Notion.
- Mỗi tài khoản kết nối một database.
- Ứng dụng dùng phiên bản API Notion `2022-06-28`. Với các database kiểu mới có nhiều nguồn dữ liệu (multi-source), Notion có thể từ chối truy vấn qua phiên bản này. Khi đó, hãy dùng database thường có một nguồn.

---

## Blog công nghệ (lịch trình Claude desktop)

Trang Blog không gọi AI trực tiếp, nên không cần API key. Cách hoạt động:

- Claude desktop có một lịch trình tên **"Blog công nghệ (mỗi sáng)"**, chạy lúc 7:00 hằng ngày.
- Mỗi lần chạy, Claude tìm tin trên web, viết tóm tắt tiếng Việt và ghi file `blog/YYYY-MM-DD.json` theo [đặc tả](../blog/README.md).
- Server đọc thư mục `blog/` (đổi được bằng `BLOG_DIR`) rồi trả nội dung cho trang Blog.

Quản lý lịch trình trong Claude desktop ở mục **Scheduled**: chạy ngay (**Run now**), đổi giờ, tạm dừng, xem các lần chạy. Lần chạy đầu tiên có thể hỏi quyền ghi file và tìm kiếm web. Bấm cho phép thì những lần sau không hỏi lại.

**Khi ứng dụng chạy trên server khác** (xem DEPLOY.md), file blog vẫn được tạo trên máy có Claude desktop. Cần đưa file lên thư mục `BLOG_DIR` của server, ví dụ:

- sửa lịch trình để sau khi ghi file thì chạy `scp blog/<ngày>.json user@server:/opt/lich/blog/`; hoặc
- để thư mục `blog/` trong một repo Git, lịch trình tự `git commit` + `git push`, server chạy `git pull` định kỳ bằng cron.

## Locket

Locket không có API công khai cho ứng dụng bên ngoài, nên không kết nối trực tiếp được. Thay vào đó, ứng dụng có trang **Khoảnh khắc** với cách dùng tương tự: chụp ảnh, gửi cho bạn bè, thả cảm xúc. Ảnh chỉ chia sẻ giữa các tài khoản trên cùng máy chủ Lịch. Xem [hướng dẫn sử dụng](HUONG-DAN-SU-DUNG.md#9-khoảnh-khắc).

Muốn kết nối thêm ứng dụng khác thì ứng dụng đó cần có API chính thức hoặc webhook.
