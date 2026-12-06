// Quay video demo ứng dụng bằng Playwright.
// Cài một lần:  npm i --no-save playwright && npx playwright install chromium
// Cần:          cargo build --release  (máy chủ Rust)
// Chạy:         npm run demo:video   (video ra ở docs/demo/demo.webm)
// Dữ liệu demo nằm trong thư mục tạm, không đụng tới data/ của bạn.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const { spawn } = require('child_process');
let pwLib;
try { pwLib = require('playwright'); } catch { console.error('Chưa có Playwright. Chạy: npm i --no-save playwright && npx playwright install chromium'); process.exit(1); }
const { chromium, request } = pwLib;

const proj = path.resolve(__dirname, '..');
const out = path.resolve(process.argv[2] || path.join(proj, 'docs', 'demo'));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lich-demo-'));
fs.mkdirSync(out, { recursive: true });
const PORT = process.env.DEMO_PORT || '5199', B = `http://localhost:${PORT}`;
// The Rust server binary (build it first with: cargo build --release)
const bin = path.join(proj, 'target', 'release', process.platform === 'win32' ? 'lich.exe' : 'lich');
if (!fs.existsSync(bin)) { console.error('Chưa có máy chủ. Chạy trước: cargo build --release'); process.exit(1); }
const srv = spawn(bin, [], { cwd: proj, env: { ...process.env, DATA_DIR: dataDir, PORT, BLOG_DIR: path.join(proj, 'blog') }, stdio: 'ignore' });
const pw = () => 'Demo' + crypto.randomBytes(6).toString('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function caption(page, text) {
  await page.evaluate(t => {
    let el = document.getElementById('__cap');
    if (!el) {
      el = document.createElement('div'); el.id = '__cap';
      el.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:99999;pointer-events:none;' +
        'background:rgba(32,33,36,.88);color:#fff;font:500 20px/1.4 "Google Sans",Roboto,Arial,sans-serif;padding:10px 22px;border-radius:24px;' +
        'box-shadow:0 4px 16px rgba(0,0,0,.3);transition:opacity .3s;max-width:90vw;text-align:center';
      document.body.appendChild(el);
    }
    el.textContent = t; el.style.opacity = t ? '1' : '0';
  }, text);
}
async function type(loc, text) { await loc.click(); await loc.pressSequentially(text, { delay: 55 }); }

async function makePhoto(browser, emoji, text, c1, c2) {
  const p = await browser.newPage({ viewport: { width: 1080, height: 1080 } });
  await p.setContent(`<body style="margin:0;width:1080px;height:1080px;display:grid;place-items:center;background:linear-gradient(135deg,${c1},${c2});font-family:Arial">
    <div style="text-align:center;color:#fff"><div style="font-size:360px">${emoji}</div><div style="font-size:72px;font-weight:bold;text-shadow:0 4px 12px rgba(0,0,0,.3)">${text}</div></div></body>`);
  const buf = await p.screenshot({ type: 'jpeg', quality: 90 });
  await p.close();
  return buf;
}

(async () => {
  await sleep(1500);
  const browser = await chromium.launch();
  const photoLan = await makePhoto(browser, '🌅', 'Bình minh Đà Lạt', '#f6a35c', '#7b4397');
  const photoMe = await makePhoto(browser, '☕', 'Cà phê sáng', '#56ab2f', '#1d6fa5');

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, recordVideo: { dir: out, size: { width: 1280, height: 720 } }, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' });
  const page = await ctx.newPage();
  const shot = n => page.screenshot({ path: path.join(out, n + '.png') });

  // 1. First run: create the admin account
  await page.goto(B);
  await page.waitForSelector('#auth input[name="username"]');
  await caption(page, 'Lần chạy đầu tiên: tạo tài khoản quản trị');
  await sleep(1200);
  const pass = pw();
  await type(page.locator('#auth input[name="name"]'), 'Minh Anh');
  await type(page.locator('#auth input[name="username"]'), 'minhanh');
  await page.locator('#auth input[name="password"]').fill(pass);
  await page.locator('#auth input[name="password2"]').fill(pass);
  await sleep(500);
  await page.locator('#auth button[type="submit"]').click();
  await page.waitForSelector('.day-col');
  await caption(page, 'Lịch tuần, giống Google Calendar');
  await sleep(2000);

  // Set up a friend "Lan" through the API (admin creates the account, Lan posts a photo and sends a friend request)
  const lanPass = pw();
  await page.evaluate(async ([p]) => {
    await fetch('/api/admin/users', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'cal' }, body: JSON.stringify({ username: 'lan', name: 'Lan', password: p }) });
  }, [lanPass]);
  const lan = await request.newContext({ baseURL: B, extraHTTPHeaders: { 'X-Requested-With': 'cal' } });
  await lan.post('/api/auth/login', { data: { username: 'lan', password: lanPass } });
  await lan.post('/api/moments', { data: { image: 'data:image/jpeg;base64,' + photoLan.toString('base64'), caption: 'Sáng nay trên đồi chè' } });
  await lan.post('/api/friends', { data: { username: 'minhanh' } });

  // 2. Create an event by dragging on the grid
  await caption(page, 'Kéo trên lưới giờ để tạo sự kiện');
  const col = page.locator('.day-col').nth(3);
  const hour = 48;
  await page.evaluate(() => { document.querySelector('.tg-scroll').scrollTop = 48 * 8; });
  await sleep(400);
  const r2 = await col.boundingBox();
  const y9 = r2.y + hour * 10 + 2, y1030 = r2.y + hour * 11.5 - 2;

  await page.mouse.move(r2.x + r2.width / 2, y9);
  await page.mouse.down();
  await page.mouse.move(r2.x + r2.width / 2, y1030, { steps: 12 });
  await page.mouse.up();
  await page.waitForSelector('.qc-title');
  await sleep(500);
  await page.locator('.qc-title').pressSequentially('Họp nhóm sản phẩm', { delay: 60 });
  await sleep(500);
  await page.locator('[data-act="save"]').click();
  await sleep(1500);

  // second event: click once
  const col2 = page.locator('.day-col').nth(1);
  const r3 = await col2.boundingBox();
  await page.mouse.click(r3.x + r3.width / 2, r3.y + hour * 14 + 4);
  await page.waitForSelector('.qc-title');
  await page.locator('.qc-title').pressSequentially('Gặp khách hàng', { delay: 60 });
  await page.locator('[data-act="save"]').click();
  await sleep(1500);
  await shot('demo-week');

  // 3. Switch to month view
  await caption(page, 'Đổi sang xem theo tháng');
  await page.locator('#viewBtn').click();
  await sleep(700);
  await page.locator('#viewMenu').getByText('Tháng', { exact: false }).first().click();
  await sleep(2200);
  await page.locator('#viewBtn').click();
  await sleep(500);
  await page.locator('#viewMenu').getByText('Tuần', { exact: false }).first().click();
  await sleep(1200);

  // 4. Tech blog
  await caption(page, 'Blog công nghệ: Claude desktop viết tin mỗi sáng');
  await page.locator('#blogBtn').click();
  await sleep(2500);
  await page.mouse.wheel(0, 500);
  await sleep(1500);
  await page.mouse.wheel(0, -500);
  await sleep(800);
  await shot('demo-blog');

  // 5. Moments: accept friend, view Lan's photo, react, post own photo
  await caption(page, 'Khoảnh khắc: chia sẻ ảnh với bạn bè');
  await page.locator('#momentsBtn').click();
  await sleep(1800);
  await page.getByRole('button', { name: /Bạn bè/ }).first().click();
  await sleep(1200);
  await caption(page, 'Chấp nhận lời mời kết bạn của Lan');
  await page.getByRole('button', { name: 'Chấp nhận' }).first().click();
  await sleep(1200);
  await page.keyboard.press('Escape');
  await sleep(1500);
  await caption(page, 'Xem ảnh của bạn bè và thả cảm xúc');
  await page.locator('.mo-feed img, .mo-grid img, .mo-item img').first().click();
  await sleep(1500);
  await page.locator('.mo-viewer button:has-text("❤️"), .mo-viewer [data-emoji="❤️"]').first().click();
  await sleep(1500);
  await page.keyboard.press('Escape');
  await sleep(800);
  await caption(page, 'Đăng ảnh của mình kèm chú thích');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('[data-mo="file"]').click();
  await (await chooser).setFiles({ name: 'cafe.jpg', mimeType: 'image/jpeg', buffer: photoMe });
  await page.waitForSelector('#moCap');
  await sleep(600);
  await page.locator('#moCap').pressSequentially('Bắt đầu ngày mới ☕', { delay: 60 });
  await sleep(500);
  await page.locator('[data-mo="send"]').click();
  await sleep(2500);
  await shot('demo-moments');

  // 6. Back to the calendar
  await caption(page, 'Lịch — mã nguồn mở, tự host miễn phí');
  await page.locator('#todayBtn').click().catch(() => {});
  await sleep(2500);
  await caption(page, '');
  await sleep(500);

  const video = page.video();
  await ctx.close();
  fs.renameSync(await video.path(), path.join(out, 'demo.webm'));
  await lan.dispose();
  await browser.close();
  srv.kill();
  setTimeout(() => fs.rmSync(dataDir, { recursive: true, force: true }), 500);
  console.log('Đã lưu video: ' + path.join(out, 'demo.webm'));
})().catch(e => { console.error(e); srv.kill(); process.exit(1); });
