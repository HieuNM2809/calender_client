# Thư mục blog công nghệ

Mỗi ngày lịch trình **"Blog công nghệ"** trong Claude desktop ghi một file vào đây. Ứng dụng đọc các file này và hiện ở trang **Blog công nghệ**: biểu tượng tờ báo ở thanh bên phải, hoặc menu **Ứng dụng**.

- Tên file: `YYYY-MM-DD.json`, theo ngày giờ Việt Nam. Ví dụ `2026-12-04.json`.
- Mỗi ngày một file. Chạy lại trong ngày thì ghi đè file của ngày đó.
- File không phải JSON hợp lệ sẽ bị bỏ qua, không làm hỏng trang.
- Trang hiện tối đa 120 số gần nhất.
- Muốn đổi thư mục thì đặt biến môi trường `BLOG_DIR`.

## Định dạng

```json
{
  "date": "2026-12-04",
  "title": "Điểm tin công nghệ 4/12: …",
  "intro": "Đoạn mở đầu 2–4 câu tóm tắt bức tranh chung trong ngày.",
  "highlights": ["Ý chính 1", "Ý chính 2", "Ý chính 3"],
  "generatedAt": "2026-12-04T07:05:00+07:00",
  "items": [
    {
      "title": "Tiêu đề tin bằng tiếng Việt",
      "summary": "Tóm tắt 3–5 câu bằng tiếng Việt: chuyện gì xảy ra, vì sao đáng chú ý.",
      "category": "AI",
      "source": "The Verge",
      "url": "https://…",
      "publishedAt": "2026-12-03",
      "tags": ["OpenAI", "mô hình"]
    }
  ]
}
```

| Trường | Bắt buộc | Ghi chú |
|---|---|---|
| `title` | có | Tối đa 200 ký tự |
| `intro` | không | Đoạn mở đầu |
| `highlights` | không | Tối đa 8 ý |
| `generatedAt` | không | Thời điểm tạo, dạng ISO 8601 |
| `items[].title` | có | Tin không có tiêu đề sẽ bị bỏ |
| `items[].summary` | có | Văn bản thuần, không HTML/Markdown; xuống dòng bằng `\n` |
| `items[].category` | có | Một trong: `AI`, `Phần mềm`, `Phần cứng`, `Di động`, `Bảo mật`, `Doanh nghiệp`, `Khoa học`, `Việt Nam` |
| `items[].source` | có | Tên trang nguồn |
| `items[].url` | có | Link bài gốc, chỉ nhận `http`/`https` |
| `items[].publishedAt` | không | Ngày đăng bài gốc |
| `items[].tags` | không | Tối đa 6 thẻ |
