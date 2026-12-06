# Deploy lên server miễn phí

Ứng dụng lưu dữ liệu vào một file SQLite (`calendar.db`). Vì vậy server cần có **ổ đĩa giữ lại dữ liệu sau khi khởi động lại**. Các gói miễn phí kiểu "chỉ đẩy code lên" (Render, Koyeb, Vercel…) thường **không có ổ đĩa bền** ở gói free: mỗi lần khởi động lại hoặc deploy lại là mất hết lịch.

Ba cách miễn phí phù hợp:

| Cách | Ưu điểm | Nhược điểm |
|---|---|---|
| **A. Oracle Cloud – Always Free VM** (khuyên dùng) | Máy ảo miễn phí lâu dài, cấu hình khá, ổ đĩa bền | Đăng ký cần thẻ để xác minh (không bị trừ tiền nếu chỉ dùng tài nguyên Always Free) |
| **B. Google Cloud – e2-micro** | Ổn định, quen thuộc | Máy yếu (1 GB RAM), chỉ miễn phí ở vài vùng của Mỹ |
| **C. Máy của bạn + Cloudflare Tunnel** | Không cần thuê máy, có https ngay | Máy phải luôn bật; link miễn phí tạm thời sẽ đổi mỗi lần chạy |

> Điều kiện của các gói miễn phí có thể thay đổi. Hãy xem lại trang giá của nhà cung cấp trước khi đăng ký.

Cách A và B giống nhau sau khi có máy ảo Ubuntu. Bước 1 khác nhau, các bước 2–7 dùng chung.

---

## Bước 1A. Tạo máy ảo trên Oracle Cloud

1. Đăng ký tại <https://www.oracle.com/cloud/free/> và chọn **Home Region** gần bạn (ví dụ Singapore). Sau này không đổi được vùng này.
2. **Compute → Instances → Create instance**:
   - **Image:** Canonical **Ubuntu 24.04**.
   - **Shape:** loại có nhãn *Always Free-eligible*, ví dụ `VM.Standard.A1.Flex` (1 OCPU, 6 GB RAM là đủ) hoặc `VM.Standard.E2.1.Micro`.
   - **SSH keys:** tải khóa của bạn lên, hoặc để Oracle tạo rồi lưu file khóa riêng (private key) về máy.
3. Ghi lại **Public IP** của máy.
4. Mở cổng web: vào **Virtual Cloud Network** của máy → **Security Lists → Default** → **Add Ingress Rules**:
   - Source `0.0.0.0/0`, TCP, cổng `80`.
   - Source `0.0.0.0/0`, TCP, cổng `443`.
5. Ảnh Ubuntu của Oracle có tường lửa riêng. SSH vào máy rồi chạy:

   ```bash
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   ```

## Bước 1B. Tạo máy ảo trên Google Cloud

1. <https://console.cloud.google.com/> → **Compute Engine → VM instances → Create instance**.
2. **Region:** `us-west1`, `us-central1` hoặc `us-east1` (các vùng có gói miễn phí). **Machine type:** `e2-micro`.
3. **Boot disk:** Ubuntu 24.04 LTS, *Standard persistent disk*, tối đa 30 GB.
4. **Firewall:** tích **Allow HTTP traffic** và **Allow HTTPS traffic**.
5. Tạo xong, bấm **SSH** để mở terminal ngay trên trình duyệt.

---

## Bước 2. Tên miền miễn phí

Google Tasks và cookie đăng nhập an toàn đều cần **https**, mà https cần tên miền.

1. Vào <https://www.duckdns.org>, đăng nhập (bằng GitHub, Google…).
2. Tạo một subdomain, ví dụ `lich-cua-toi` → được `lich-cua-toi.duckdns.org`.
3. Ô **current ip**: điền Public IP của máy ảo, bấm **update ip**.

Đã có tên miền riêng thì tạo bản ghi `A` trỏ về IP máy ảo.

## Bước 3. Cài Rust và công cụ build

```bash
sudo apt-get update && sudo apt-get install -y build-essential sqlite3 git curl
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
source "$HOME/.cargo/env"
cargo --version
```

Máy chỉ có 1 GB RAM (Google Cloud e2-micro) dễ hết bộ nhớ khi biên dịch. Tạo thêm 2 GB swap trước khi build:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## Bước 4. Đưa mã nguồn lên máy

Cách đơn giản nhất là clone từ GitHub:

```bash
sudo git clone https://github.com/HieuNM2809/calender_client.git /opt/lich
```

Nếu dùng bản đã sửa trên máy bạn mà chưa đưa lên Git, hãy nén mã nguồn rồi chép lên bằng `scp`. Không chép thư mục `target/` (bản build trên Windows, rất nặng và không chạy được trên Linux) và `data/` (dữ liệu thử). Chạy trong PowerShell, tại thư mục dự án:

```powershell
git archive --format=tar.gz -o lich.tar.gz HEAD
scp -i C:\duong-dan\ssh-key.key lich.tar.gz ubuntu@<PUBLIC_IP>:/tmp/
```

Lệnh `git archive` chỉ lấy các file đã commit, nên tự bỏ qua `target/`, `data/` và `.env`. Rồi trên máy ảo:

```bash
sudo mkdir -p /opt/lich && sudo tar -xzf /tmp/lich.tar.gz -C /opt/lich
```

Build máy chủ và cài vào `/usr/local/bin`:

```bash
sudo chown -R $USER /opt/lich
cd /opt/lich && cargo build --release
sudo install -m 755 target/release/lich /usr/local/bin/lich
```

Tạo người dùng hệ thống riêng để chạy ứng dụng, và thư mục dữ liệu:

```bash
sudo useradd --system --home /opt/lich --shell /usr/sbin/nologin lich
sudo mkdir -p /var/lib/lich
sudo chown -R lich:lich /opt/lich /var/lib/lich
```

## Bước 5. Cấu hình và chạy như một dịch vụ

Tạo `/opt/lich/.env`:

```bash
sudo tee /opt/lich/.env > /dev/null <<'EOF'
PORT=5173
HOST=127.0.0.1
DATA_DIR=/var/lib/lich
TRUST_PROXY=1
COOKIE_SECURE=1
# GOOGLE_CLIENT_ID=...apps.googleusercontent.com
EOF
sudo chown lich:lich /opt/lich/.env && sudo chmod 600 /opt/lich/.env
```

Tạo dịch vụ systemd `/etc/systemd/system/lich.service`:

```bash
sudo tee /etc/systemd/system/lich.service > /dev/null <<'EOF'
[Unit]
Description=Lich calendar
After=network.target

[Service]
User=lich
WorkingDirectory=/opt/lich
ExecStart=/usr/local/bin/lich
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now lich
sudo systemctl status lich      # phải thấy "active (running)"
```

## Bước 6. HTTPS bằng Caddy

Caddy tự xin và tự gia hạn chứng chỉ https miễn phí (Let's Encrypt).

```bash
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy
```

Sửa `/etc/caddy/Caddyfile`, thay tên miền bằng của bạn:

```
lich-cua-toi.duckdns.org {
    encode gzip
    reverse_proxy 127.0.0.1:5173
}
```

```bash
sudo systemctl reload caddy
```

Mở `https://lich-cua-toi.duckdns.org` và **tạo tài khoản quản trị ngay**. Ai mở trang đầu tiên sẽ trở thành quản trị viên.

## Bước 7. Sao lưu tự động

Mỗi đêm sao lưu database và ảnh Khoảnh khắc, giữ 14 bản gần nhất:

```bash
sudo mkdir -p /var/backups/lich
sudo tee /etc/cron.daily/lich-backup > /dev/null <<'EOF'
#!/bin/sh
sqlite3 /var/lib/lich/calendar.db ".backup /var/backups/lich/calendar-$(date +%F).db"
tar -czf /var/backups/lich/moments-$(date +%F).tar.gz -C /var/lib/lich moments
ls -1t /var/backups/lich/calendar-*.db | tail -n +15 | xargs -r rm --
ls -1t /var/backups/lich/moments-*.tar.gz | tail -n +15 | xargs -r rm --
EOF
sudo chmod +x /etc/cron.daily/lich-backup
```

Nên tải bản sao lưu về máy khác định kỳ, ví dụ dùng `scp`.

Khôi phục: dừng dịch vụ, chép bản sao lưu đè lên `calendar.db`, rồi chạy lại.

```bash
sudo systemctl stop lich
sudo cp /var/backups/lich/calendar-2026-12-01.db /var/lib/lich/calendar.db
sudo rm -f /var/lib/lich/calendar.db-wal /var/lib/lich/calendar.db-shm
sudo chown lich:lich /var/lib/lich/calendar.db
sudo systemctl start lich
```

## Cập nhật phiên bản mới

```bash
cd /opt/lich && sudo git pull      # hoặc chép file mới đè lên
sudo chown -R $USER /opt/lich && cargo build --release
sudo install -m 755 target/release/lich /usr/local/bin/lich
sudo chown -R lich:lich /opt/lich
sudo systemctl restart lich
```

Dữ liệu nằm ở `/var/lib/lich`, không bị ảnh hưởng khi cập nhật mã nguồn.

## Blog công nghệ và Khoảnh khắc trên server

- File blog được Claude desktop tạo trên máy tính của bạn, nên phải được chép lên thư mục `blog/` của server (`/opt/lich/blog`, hoặc `BLOG_DIR` nếu bạn đổi). Xem cách tự động trong [TICH-HOP.md](TICH-HOP.md#blog-công-nghệ-lịch-trình-claude-desktop).
- Ảnh Khoảnh khắc nằm trong `/var/lib/lich/moments`. Khi sao lưu hoặc chuyển máy, chép cả thư mục này cùng `calendar.db`.
- Trang **Khoảnh khắc** cần `https://` mới mở được camera. Nếu bạn làm theo hướng dẫn Caddy ở trên thì đã có https.

## Khôi phục quyền quản trị

Nếu quên mật khẩu quản trị viên, chạy lệnh này trên máy chủ:

```bash
cd /opt/lich && sudo -u lich lich reset-password <tên đăng nhập> --admin
```

Lệnh in ra mật khẩu mới, mở khóa tài khoản và (với `--admin`) cấp quyền quản trị.

## Xem log

```bash
sudo journalctl -u lich -f
```

---

## Cách C. Chạy trên máy của bạn và mở ra Internet bằng Cloudflare Tunnel

Hợp để dùng thử hoặc trình diễn nhanh. Máy phải bật thì người khác mới vào được.

1. Cài `cloudflared`:

   ```powershell
   winget install --id Cloudflare.cloudflared
   ```

2. Tạo file `.env` trong thư mục dự án:

   ```
   TRUST_PROXY=1
   COOKIE_SECURE=1
   ```

3. Chạy ứng dụng:

   ```powershell
   cargo run --release
   ```

4. Mở một cửa sổ PowerShell khác và chạy:

   ```powershell
   cloudflared tunnel --url http://localhost:5173
   ```

5. Cloudflare in ra một địa chỉ `https://….trycloudflare.com`. Gửi địa chỉ đó cho mọi người.

Địa chỉ `trycloudflare.com` đổi mỗi lần chạy. Muốn địa chỉ cố định thì cần một tên miền quản lý trên Cloudflare và tạo *named tunnel* (vẫn miễn phí).

---

## Docker (tùy chọn)

Trên máy đã có Docker:

```bash
docker build -t lich .
docker run -d --name lich --restart unless-stopped \
  -p 127.0.0.1:8080:8080 -v lich-data:/data \
  -e TRUST_PROXY=1 -e COOKIE_SECURE=1 \
  lich
```

Sau đó cho Caddy trỏ `reverse_proxy 127.0.0.1:8080`. Dữ liệu nằm trong volume `lich-data`.

Image được build nhiều bước: bước đầu biên dịch máy chủ Rust, image cuối chỉ chứa file `lich` và các file giao diện (khoảng 130 MB). Không cần cài Rust trên máy chủ khi dùng Docker. Nếu build lỗi chứng chỉ SSL khi tải thư viện (thường gặp sau proxy công ty), hãy build ở mạng khác hoặc trên chính máy chủ.

## Kiểm tra sau khi deploy

- [ ] Mở trang bằng `https://`, tạo tài khoản quản trị.
- [ ] Đăng xuất, đăng nhập lại được.
- [ ] Tạo một sự kiện, khởi động lại dịch vụ (`sudo systemctl restart lich`), sự kiện vẫn còn.
- [ ] Nếu dùng Google Tasks: đã thêm `https://<tên miền>` vào *Authorized JavaScript origins*.
- [ ] Cron sao lưu đã có file trong `/var/backups/lich` (sau một đêm).
