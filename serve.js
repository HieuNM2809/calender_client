// Calendar server: node serve.js  ->  http://localhost:5173
// Serves the app, user accounts and per-user data stored in SQLite (data/calendar.db).
//
// Environment variables (all optional):
//   PORT              port to listen on (default 5173)
//   DATA_DIR          folder for calendar.db (default ./data)
//   GOOGLE_CLIENT_ID  OAuth client ID (Web application) to enable Google Tasks
//   BLOG_DIR          folder with the tech blog issues YYYY-MM-DD.json (default ./blog)
//   HOST              address to listen on (default: all interfaces; use 127.0.0.1 behind a reverse proxy)
//   TRUST_PROXY       "1" when behind a reverse proxy (Caddy/Nginx): trust X-Forwarded-For / X-Forwarded-Proto
//   COOKIE_SECURE     "1" to always mark the session cookie Secure (needed when serving over https)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');

// Read settings from .env next to this file, if present (values already in the environment win).
try { process.loadEnvFile(path.join(__dirname, '.env')); } catch (e) { /* no .env */ }

// node:sqlite needs --experimental-sqlite on Node 22.5–22.12; restart with the flag if needed.
let DatabaseSync;
try { ({ DatabaseSync } = require('node:sqlite')); } catch (e) {
  if (!process.execArgv.includes('--experimental-sqlite')) {
    const { spawn } = require('child_process');
    const child = spawn(process.execPath, ['--experimental-sqlite', '--no-warnings', ...process.execArgv, __filename, ...process.argv.slice(2)], { stdio: 'inherit' });
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
    child.on('exit', code => process.exit(code ?? 0));
    return;
  }
  console.error('Cần Node.js 22.5 trở lên để dùng SQLite (node:sqlite).');
  process.exit(1);
}

const root = __dirname;
const PORT = process.env.PORT || 5173;
const HOST = process.env.HOST || undefined; // e.g. 127.0.0.1 when behind a reverse proxy
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(root, 'data'));
const GOOGLE_CLIENT_ID = (process.env.GOOGLE_CLIENT_ID || '').trim();
const BLOG_DIR = path.resolve(process.env.BLOG_DIR || path.join(root, 'blog'));
const SESSION_DAYS = 30;

/* ------------------------------------------------------------------ database */
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'calendar.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

// Data saved by the earlier single-user version is kept aside and handed to the first account.
const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
if (cols('events').length && !cols('events').includes('user_id')) {
  db.exec(`ALTER TABLE events RENAME TO legacy_events; ALTER TABLE calendars RENAME TO legacy_calendars; ALTER TABLE kv RENAME TO legacy_kv;
    DROP INDEX IF EXISTS events_start;`);
}
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL DEFAULT '',
    pass_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin','user')),
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_login TEXT
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS calendars (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL, pos INTEGER NOT NULL, name TEXT, color TEXT, data TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
  );
  CREATE TABLE IF NOT EXISTS events (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL, pos INTEGER NOT NULL, cal_id TEXT, type TEXT, title TEXT,
    start_at TEXT, end_at TEXT, all_day INTEGER, data TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, id)
  );
  CREATE INDEX IF NOT EXISTS events_user_start ON events(user_id, start_at);
  CREATE TABLE IF NOT EXISTS user_kv (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (user_id, key)
  );
  CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS friends (
    from_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    to_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('pending','accepted')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (from_id, to_id)
  );
  CREATE TABLE IF NOT EXISTS moments (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    caption TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS moments_user_time ON moments(user_id, created_at);
  CREATE TABLE IF NOT EXISTS reactions (
    moment_id TEXT NOT NULL REFERENCES moments(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY (moment_id, user_id)
  );
`);

const getSetting = (k, d) => { const r = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(k); return r ? JSON.parse(r.value) : d; };
const setSetting = (k, v) => db.prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run(k, JSON.stringify(v));
const userCount = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;

function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (err) { db.exec('ROLLBACK'); throw err; }
}

function adoptLegacyData(userId) {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='legacy_events'").get()) return;
  tx(() => {
    db.prepare('INSERT INTO calendars (user_id, id, pos, name, color, data) SELECT ?, id, pos, name, color, data FROM legacy_calendars').run(userId);
    db.prepare('INSERT INTO events (user_id, id, pos, cal_id, type, title, start_at, end_at, all_day, data) SELECT ?, id, pos, cal_id, type, title, start_at, end_at, all_day, data FROM legacy_events').run(userId);
    db.prepare('INSERT INTO user_kv (user_id, key, value) SELECT ?, key, value FROM legacy_kv').run(userId);
    db.exec('DROP TABLE legacy_events; DROP TABLE legacy_calendars; DROP TABLE legacy_kv;');
  });
}

function readData(userId) {
  const cals = db.prepare('SELECT data FROM calendars WHERE user_id = ? ORDER BY pos').all(userId).map(r => JSON.parse(r.data));
  if (!cals.length) return null; // nothing saved yet -> client starts from sample data
  const events = db.prepare('SELECT data FROM events WHERE user_id = ? ORDER BY pos').all(userId).map(r => JSON.parse(r.data));
  const kv = Object.fromEntries(db.prepare('SELECT key, value FROM user_kv WHERE user_id = ?').all(userId).map(r => [r.key, JSON.parse(r.value)]));
  return { events, cals, settings: kv.settings || {}, notes: kv.notes || '' };
}

function writeData(userId, d) {
  if (!d || !Array.isArray(d.events) || !Array.isArray(d.cals)) throw httpError(400, 'Dữ liệu không hợp lệ');
  const insCal = db.prepare('INSERT OR REPLACE INTO calendars (user_id, id, pos, name, color, data) VALUES (?, ?, ?, ?, ?, ?)');
  const insEv = db.prepare('INSERT OR REPLACE INTO events (user_id, id, pos, cal_id, type, title, start_at, end_at, all_day, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const setKv = db.prepare('INSERT OR REPLACE INTO user_kv (user_id, key, value) VALUES (?, ?, ?)');
  const str = v => (v == null ? null : String(v));
  tx(() => {
    db.prepare('DELETE FROM calendars WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM events WHERE user_id = ?').run(userId);
    d.cals.forEach((c, i) => insCal.run(userId, String(c.id), i, str(c.name), str(c.color), JSON.stringify(c)));
    d.events.forEach((e, i) => insEv.run(userId, String(e.id), i, str(e.calId), str(e.type || 'event'), str(e.title),
      str(e.start), str(e.end), e.allDay ? 1 : 0, JSON.stringify(e)));
    setKv.run(userId, 'settings', JSON.stringify(d.settings || {}));
    setKv.run(userId, 'notes', JSON.stringify(d.notes || ''));
  });
}

/* ------------------------------------------------------------------ passwords & sessions */
const scrypt = (pw, salt) => new Promise((res, rej) => crypto.scrypt(pw, salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => e ? rej(e) : res(k)));
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${(await scrypt(pw, salt)).toString('base64')}`;
}
async function verifyPassword(pw, stored) {
  const [alg, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64'), got = await scrypt(pw, Buffer.from(salt, 'base64'));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
// Used when the username does not exist, so a failed login takes the same time either way.
let dummyHash = null;
hashPassword(crypto.randomBytes(12).toString('hex')).then(h => { dummyHash = h; });

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
function createSession(res, req, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha256(token), userId, Date.now() + SESSION_DAYS * 864e5);
  db.prepare("UPDATE users SET last_login = datetime('now') WHERE id = ?").run(userId);
  setCookie(res, req, token, SESSION_DAYS * 86400);
}
function setCookie(res, req, value, maxAge) {
  const secure = process.env.COOKIE_SECURE === '1' || (process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-proto'] === 'https') || req.socket.encrypted;
  res.setHeader('Set-Cookie', `sid=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
}
const cookieToken = req => (/(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie || '') || [])[1];
function currentUser(req) {
  const t = cookieToken(req); if (!t) return null;
  const u = db.prepare(`SELECT u.id, u.username, u.name, u.role, u.disabled, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).get(sha256(t));
  if (!u || u.disabled || u.expires_at < Date.now()) return null;
  return { id: u.id, username: u.username, name: u.name, role: u.role };
}
setInterval(() => db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now()), 3600e3).unref();

// Login throttling: 10 failed attempts per IP per 15 minutes.
const failures = new Map();
// Only trust X-Forwarded-For when running behind your own reverse proxy (TRUST_PROXY=1); otherwise anyone could fake it.
const clientIp = req => process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-for'] ? String(req.headers['x-forwarded-for']).split(',').pop().trim() : req.socket.remoteAddress;
function throttled(ip) { const f = failures.get(ip); return f && f.until > Date.now() && f.n >= 10; }
function noteFailure(ip) { const f = failures.get(ip); if (!f || f.until < Date.now()) failures.set(ip, { n: 1, until: Date.now() + 15 * 60e3 }); else f.n++; }

/* ------------------------------------------------------------------ validation */
const USER_RE = /^[a-zA-Z0-9._-]{3,32}$/;
function checkUsername(u) { if (!USER_RE.test(u || '')) throw httpError(400, 'Tên đăng nhập gồm 3–32 ký tự: chữ, số, dấu chấm, gạch ngang hoặc gạch dưới'); return u; }
function checkPassword(p) { if (typeof p !== 'string' || p.length < 8 || p.length > 200) throw httpError(400, 'Mật khẩu phải có ít nhất 8 ký tự'); return p; }
const cleanName = n => String(n || '').trim().slice(0, 80);
const publicUser = u => ({ id: u.id, username: u.username, name: u.name, role: u.role, disabled: !!u.disabled, createdAt: u.created_at, lastLogin: u.last_login });

/* ------------------------------------------------------------------ http helpers */
function httpError(status, message) { const e = new Error(message); e.status = status; return e; }
function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readJson(req, limit = 20e6) {
  return new Promise((resolve, reject) => {
    let body = '', size = 0;
    req.setEncoding('utf8');
    req.on('data', c => { size += Buffer.byteLength(c); if (size > limit) { reject(httpError(413, 'Dữ liệu quá lớn')); req.destroy(); } else body += c; });
    req.on('end', () => { try { resolve(body ? JSON.parse(body) : {}); } catch (e) { reject(httpError(400, 'JSON không hợp lệ')); } });
    req.on('error', reject);
  });
}

/* ------------------------------------------------------------------ API */
async function api(req, res, p) {
  const m = req.method;
  // Every state-changing request must carry this header; browsers cannot add it cross-site without CORS.
  if (m !== 'GET' && req.headers['x-requested-with'] !== 'cal') throw httpError(403, 'Thiếu header X-Requested-With');
  const user = currentUser(req);
  const needUser = () => { if (!user) throw httpError(401, 'Bạn cần đăng nhập'); return user; };
  const needAdmin = () => { if (needUser().role !== 'admin') throw httpError(403, 'Chỉ quản trị viên mới làm được việc này'); return user; };

  if (p === '/api/auth/status' && m === 'GET') {
    const hasUsers = userCount() > 0;
    return sendJson(res, 200, { hasUsers, allowSignup: !hasUsers || getSetting('allowSignup', false), user, googleClientId: GOOGLE_CLIENT_ID || null });
  }

  if (p === '/api/auth/register' && m === 'POST') {
    const b = await readJson(req, 1e4);
    const username = checkUsername(String(b.username || '').trim()); checkPassword(b.password);
    const first = userCount() === 0;
    if (!first && !getSetting('allowSignup', false)) throw httpError(403, 'Chức năng đăng ký đang tắt. Hãy nhờ quản trị viên tạo tài khoản.');
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw httpError(409, 'Tên đăng nhập đã tồn tại');
    const hash = await hashPassword(b.password);
    const { lastInsertRowid: id } = db.prepare('INSERT INTO users (username, name, pass_hash, role) VALUES (?, ?, ?, ?)').run(username, cleanName(b.name) || username, hash, first ? 'admin' : 'user');
    if (first) adoptLegacyData(Number(id));
    createSession(res, req, Number(id));
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/auth/login' && m === 'POST') {
    const ip = clientIp(req);
    if (throttled(ip)) throw httpError(429, 'Bạn đã thử sai quá nhiều lần. Hãy thử lại sau 15 phút.');
    const b = await readJson(req, 1e4);
    const u = db.prepare('SELECT * FROM users WHERE username = ?').get(String(b.username || '').trim());
    const ok = await verifyPassword(String(b.password || ''), u ? u.pass_hash : dummyHash);
    if (!u || !ok) { noteFailure(ip); throw httpError(401, 'Tên đăng nhập hoặc mật khẩu không đúng'); }
    if (u.disabled) throw httpError(403, 'Tài khoản này đã bị khóa');
    failures.delete(ip);
    createSession(res, req, u.id);
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/auth/logout' && m === 'POST') {
    const t = cookieToken(req); if (t) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(t));
    setCookie(res, req, '', 0);
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/auth/me' && m === 'PATCH') {
    const u = needUser(), b = await readJson(req, 1e4);
    const name = cleanName(b.name); if (!name) throw httpError(400, 'Tên hiển thị không được để trống');
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, u.id);
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/auth/password' && m === 'POST') {
    const u = needUser(), b = await readJson(req, 1e4);
    checkPassword(b.next);
    const row = db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(u.id);
    if (!(await verifyPassword(String(b.current || ''), row.pass_hash))) throw httpError(400, 'Mật khẩu hiện tại không đúng');
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(await hashPassword(b.next), u.id);
    // Sign out every other device.
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(u.id, sha256(cookieToken(req)));
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/data') {
    const u = needUser();
    if (m === 'GET') return sendJson(res, 200, { data: readData(u.id) });
    if (m === 'PUT') { writeData(u.id, await readJson(req)); return sendJson(res, 200, { ok: true }); }
  }

  if (p === '/api/admin/users' && m === 'GET') {
    needAdmin();
    return sendJson(res, 200, { users: db.prepare('SELECT * FROM users ORDER BY id').all().map(publicUser) });
  }
  if (p === '/api/admin/users' && m === 'POST') {
    needAdmin();
    const b = await readJson(req, 1e4);
    const username = checkUsername(String(b.username || '').trim()); checkPassword(b.password);
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw httpError(409, 'Tên đăng nhập đã tồn tại');
    const role = b.role === 'admin' ? 'admin' : 'user';
    db.prepare('INSERT INTO users (username, name, pass_hash, role) VALUES (?, ?, ?, ?)').run(username, cleanName(b.name) || username, await hashPassword(b.password), role);
    return sendJson(res, 200, { ok: true });
  }
  const um = /^\/api\/admin\/users\/(\d+)$/.exec(p);
  if (um) {
    const admin = needAdmin(), id = Number(um[1]);
    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!target) throw httpError(404, 'Không tìm thấy người dùng');
    if (m === 'DELETE') {
      if (id === admin.id) throw httpError(400, 'Bạn không thể tự xóa tài khoản của mình');
      const photos = db.prepare('SELECT id FROM moments WHERE user_id = ?').all(id).map(r => r.id);
      db.prepare('DELETE FROM users WHERE id = ?').run(id); // sessions and data go with it (ON DELETE CASCADE)
      removeMomentFiles(photos);
      return sendJson(res, 200, { ok: true });
    }
    if (m === 'PATCH') {
      const b = await readJson(req, 1e4);
      if (id === admin.id && (b.role === 'user' || b.disabled === true)) throw httpError(400, 'Bạn không thể tự hạ quyền hoặc tự khóa tài khoản của mình');
      if (b.name !== undefined) { const n = cleanName(b.name); if (n) db.prepare('UPDATE users SET name = ? WHERE id = ?').run(n, id); }
      if (b.role !== undefined) db.prepare('UPDATE users SET role = ? WHERE id = ?').run(b.role === 'admin' ? 'admin' : 'user', id);
      if (b.disabled !== undefined) {
        db.prepare('UPDATE users SET disabled = ? WHERE id = ?').run(b.disabled ? 1 : 0, id);
        if (b.disabled) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      }
      if (b.password !== undefined) {
        db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(await hashPassword(checkPassword(b.password)), id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      }
      return sendJson(res, 200, { ok: true });
    }
  }

  if (p === '/api/admin/settings') {
    needAdmin();
    if (m === 'GET') return sendJson(res, 200, { allowSignup: getSetting('allowSignup', false) });
    if (m === 'PUT') { const b = await readJson(req, 1e4); setSetting('allowSignup', !!b.allowSignup); return sendJson(res, 200, { ok: true }); }
  }

  if (p.startsWith('/api/notion')) return notionApi(req, res, p, needUser());
  if (p.startsWith('/api/blog') && m === 'GET') { needUser(); return blogApi(res, p); }
  if (p.startsWith('/api/moments') || p.startsWith('/api/friends')) return momentsApi(req, res, p, needUser());

  throw httpError(404, 'Không tìm thấy');
}

/* ------------------------------------------------------------------ Khoảnh khắc (Locket-style photos shared with friends) */
const MOMENTS_DIR = path.join(DATA_DIR, 'moments');
fs.mkdirSync(MOMENTS_DIR, { recursive: true });
const REACTIONS = ['❤️', '😂', '😮', '😢', '🔥', '👍'];
const areFriends = (a, b) => a === b || !!db.prepare("SELECT 1 FROM friends WHERE status = 'accepted' AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?))").get(a, b, b, a);
const friendIds = uid => db.prepare("SELECT CASE WHEN from_id = ? THEN to_id ELSE from_id END AS id FROM friends WHERE status = 'accepted' AND (from_id = ? OR to_id = ?)").all(uid, uid, uid).map(r => r.id);
const brief = u => ({ id: u.id, username: u.username, name: u.name });
function removeMomentFiles(ids) { for (const id of ids) fs.rm(path.join(MOMENTS_DIR, id + '.jpg'), { force: true }, () => {}); }

async function momentsApi(req, res, p, user) {
  const m = req.method;

  if (p === '/api/friends' && m === 'GET') {
    const rows = db.prepare(`SELECT f.from_id, f.to_id, f.status, u.id, u.username, u.name FROM friends f
      JOIN users u ON u.id = CASE WHEN f.from_id = ? THEN f.to_id ELSE f.from_id END
      WHERE (f.from_id = ? OR f.to_id = ?) AND u.disabled = 0 ORDER BY u.name`).all(user.id, user.id, user.id);
    return sendJson(res, 200, {
      friends: rows.filter(r => r.status === 'accepted').map(brief),
      incoming: rows.filter(r => r.status === 'pending' && r.to_id === user.id).map(brief),
      outgoing: rows.filter(r => r.status === 'pending' && r.from_id === user.id).map(brief)
    });
  }
  if (p === '/api/friends' && m === 'POST') {
    const b = await readJson(req, 1e4);
    const t = db.prepare('SELECT id, username, name FROM users WHERE username = ? AND disabled = 0').get(String(b.username || '').trim().replace(/^@/, ''));
    if (!t) throw httpError(404, 'Không tìm thấy người dùng này');
    if (t.id === user.id) throw httpError(400, 'Đây là tài khoản của bạn');
    const rev = db.prepare('SELECT status FROM friends WHERE from_id = ? AND to_id = ?').get(t.id, user.id);
    if (rev) { // they already asked us: accept
      db.prepare("UPDATE friends SET status = 'accepted' WHERE from_id = ? AND to_id = ?").run(t.id, user.id);
      return sendJson(res, 200, { status: 'accepted' });
    }
    db.prepare("INSERT OR IGNORE INTO friends (from_id, to_id, status) VALUES (?, ?, 'pending')").run(user.id, t.id);
    const cur = db.prepare('SELECT status FROM friends WHERE from_id = ? AND to_id = ?').get(user.id, t.id);
    return sendJson(res, 200, { status: cur.status });
  }
  const fm = /^\/api\/friends\/(\d+)(\/accept)?$/.exec(p);
  if (fm) {
    const other = Number(fm[1]);
    if (fm[2] && m === 'POST') {
      const r = db.prepare("UPDATE friends SET status = 'accepted' WHERE from_id = ? AND to_id = ? AND status = 'pending'").run(other, user.id);
      if (!r.changes) throw httpError(404, 'Không có lời mời kết bạn này');
      return sendJson(res, 200, { ok: true });
    }
    if (!fm[2] && m === 'DELETE') { // unfriend, decline or cancel
      db.prepare('DELETE FROM friends WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)').run(user.id, other, other, user.id);
      return sendJson(res, 200, { ok: true });
    }
  }

  if (p === '/api/moments' && m === 'GET') {
    const q = new URL(req.url, 'http://x').searchParams;
    const before = Number(q.get('before')) || Date.now() + 1;
    const ids = [user.id, ...friendIds(user.id)];
    const ph = ids.map(() => '?').join(',');
    const rows = db.prepare(`SELECT m.id, m.user_id, m.caption, m.created_at, u.username, u.name FROM moments m JOIN users u ON u.id = m.user_id
      WHERE m.user_id IN (${ph}) AND m.created_at < ? ORDER BY m.created_at DESC LIMIT 60`).all(...ids, before);
    const reacts = rows.length ? db.prepare(`SELECT r.moment_id, r.emoji, u.id, u.name FROM reactions r JOIN users u ON u.id = r.user_id
      WHERE r.moment_id IN (${rows.map(() => '?').join(',')}) ORDER BY r.created_at`).all(...rows.map(r => r.id)) : [];
    return sendJson(res, 200, { moments: rows.map(r => ({
      id: r.id, caption: r.caption, createdAt: r.created_at, mine: r.user_id === user.id,
      user: { id: r.user_id, username: r.username, name: r.name },
      reactions: reacts.filter(x => x.moment_id === r.id).map(x => ({ emoji: x.emoji, userId: x.id, name: x.name }))
    })) });
  }
  if (p === '/api/moments' && m === 'POST') {
    const b = await readJson(req, 6e6);
    const mm = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.image || ''));
    if (!mm) throw httpError(400, 'Ảnh không hợp lệ');
    const buf = Buffer.from(mm[1], 'base64');
    if (buf.length > 4e6 || buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) throw httpError(400, 'Ảnh không hợp lệ hoặc quá lớn');
    const id = crypto.randomBytes(12).toString('base64url');
    fs.writeFileSync(path.join(MOMENTS_DIR, id + '.jpg'), buf);
    db.prepare('INSERT INTO moments (id, user_id, caption, created_at) VALUES (?, ?, ?, ?)').run(id, user.id, String(b.caption || '').trim().slice(0, 80), Date.now());
    return sendJson(res, 200, { id });
  }
  const mm = /^\/api\/moments\/([\w-]{16})(\/photo|\/react)?$/.exec(p);
  if (mm) {
    const mo = db.prepare('SELECT id, user_id FROM moments WHERE id = ?').get(mm[1]);
    if (!mo || !areFriends(user.id, mo.user_id)) throw httpError(404, 'Không tìm thấy khoảnh khắc');
    if (mm[2] === '/photo' && m === 'GET') {
      return fs.readFile(path.join(MOMENTS_DIR, mo.id + '.jpg'), (err, data) => {
        if (err) return sendJson(res, 404, { error: 'Không tìm thấy ảnh' });
        // no-store: on a shared browser the next person signed in must not get these photos from the cache
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' });
        res.end(data);
      });
    }
    if (mm[2] === '/react' && m === 'POST') {
      const b = await readJson(req, 1e3);
      if (!b.emoji) db.prepare('DELETE FROM reactions WHERE moment_id = ? AND user_id = ?').run(mo.id, user.id);
      else {
        if (!REACTIONS.includes(b.emoji)) throw httpError(400, 'Cảm xúc không hợp lệ');
        db.prepare('INSERT OR REPLACE INTO reactions (moment_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(mo.id, user.id, b.emoji, Date.now());
      }
      return sendJson(res, 200, { ok: true });
    }
    if (!mm[2] && m === 'DELETE') {
      if (mo.user_id !== user.id) throw httpError(403, 'Bạn chỉ xóa được ảnh của mình');
      db.prepare('DELETE FROM moments WHERE id = ?').run(mo.id);
      removeMomentFiles([mo.id]);
      return sendJson(res, 200, { ok: true });
    }
  }
  throw httpError(404, 'Không tìm thấy');
}

/* ------------------------------------------------------------------ tech blog: issues written as JSON files by a scheduled Claude task
   File name: BLOG_DIR/YYYY-MM-DD.json — format described in blog/README.md. Content is cleaned before it reaches the browser. */
const ISSUE_RE = /^(\d{4}-\d{2}-\d{2})\.json$/;
const blogCache = new Map(); // file -> { mtimeMs, issue }
const txt = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
const httpUrl = v => { try { const u = new URL(String(v)); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch (e) { return ''; } };
function cleanIssue(id, j) {
  const items = (Array.isArray(j.items) ? j.items : []).slice(0, 50).map(it => ({
    title: txt(it.title, 300), summary: txt(it.summary, 3000), category: txt(it.category, 40) || 'Khác',
    source: txt(it.source, 80), url: httpUrl(it.url), publishedAt: txt(it.publishedAt, 40),
    tags: (Array.isArray(it.tags) ? it.tags : []).slice(0, 6).map(t => txt(t, 30)).filter(Boolean)
  })).filter(it => it.title);
  return { id, date: id, title: txt(j.title, 200) || `Điểm tin công nghệ ${id}`, intro: txt(j.intro, 3000),
    highlights: (Array.isArray(j.highlights) ? j.highlights : []).slice(0, 8).map(h => txt(h, 300)).filter(Boolean),
    generatedAt: txt(j.generatedAt, 40), items };
}
function readIssue(file) {
  const full = path.join(BLOG_DIR, file);
  const st = fs.statSync(full);
  const c = blogCache.get(file);
  if (c && c.mtimeMs === st.mtimeMs) return c.issue;
  let issue;
  try { issue = cleanIssue(ISSUE_RE.exec(file)[1], JSON.parse(fs.readFileSync(full, 'utf8'))); }
  catch (e) { issue = null; } // half-written or broken file: skip it
  blogCache.set(file, { mtimeMs: st.mtimeMs, issue });
  return issue;
}
function blogApi(res, p) {
  let files = [];
  try { files = fs.readdirSync(BLOG_DIR).filter(f => ISSUE_RE.test(f)).sort().reverse().slice(0, 120); } catch (e) { /* no folder yet */ }
  if (p === '/api/blog') {
    const issues = files.map(f => readIssue(f)).filter(Boolean).map(i => ({ id: i.id, title: i.title, count: i.items.length }));
    return sendJson(res, 200, { issues });
  }
  const m = /^\/api\/blog\/(\d{4}-\d{2}-\d{2})$/.exec(p);
  const issue = m && files.includes(m[1] + '.json') && readIssue(m[1] + '.json');
  if (!issue) throw httpError(404, 'Không tìm thấy bài blog');
  return sendJson(res, 200, issue);
}

/* ------------------------------------------------------------------ Notion (server-side proxy: Notion's API has no CORS) */
const NOTION_API = process.env.NOTION_API_URL || 'https://api.notion.com/v1', NOTION_VERSION = '2022-06-28';
const getKv = (uid, k) => { const r = db.prepare('SELECT value FROM user_kv WHERE user_id = ? AND key = ?').get(uid, k); return r ? JSON.parse(r.value) : null; };
const setKv = (uid, k, v) => v == null ? db.prepare('DELETE FROM user_kv WHERE user_id = ? AND key = ?').run(uid, k)
  : db.prepare('INSERT OR REPLACE INTO user_kv (user_id, key, value) VALUES (?, ?, ?)').run(uid, k, JSON.stringify(v));

async function notionCall(token, method, pathname, body) {
  let r;
  try {
    r = await fetch(NOTION_API + pathname, {
      method, headers: { Authorization: `Bearer ${token}`, 'Notion-Version': NOTION_VERSION, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000)
    });
  } catch (e) { throw httpError(502, 'Không kết nối được tới Notion'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = r.status === 401 ? 'Mã tích hợp Notion không hợp lệ hoặc đã bị thu hồi'
      : r.status === 404 ? 'Không tìm thấy database. Hãy mở database trong Notion → ⋯ → Connections và thêm tích hợp của bạn.'
      : j.message || `Notion trả về lỗi ${r.status}`;
    throw httpError(r.status === 401 || r.status === 404 ? 400 : 502, msg);
  }
  return j;
}
const plain = rt => (rt || []).map(t => t.plain_text).join('');
function describeDb(dbj) {
  const props = Object.entries(dbj.properties || {});
  const titleProp = (props.find(([, v]) => v.type === 'title') || [])[0];
  const dateProps = props.filter(([, v]) => v.type === 'date').map(([k]) => k);
  return { title: plain(dbj.title) || 'Notion', titleProp, dateProps, url: dbj.url };
}
function parseDbId(s) {
  // Links look like notion.so/<workspace>/<Title>-<32 hex>?v=…; the ID is at the end of the last path segment.
  const seg = String(s || '').trim().split(/[?#]/)[0].split('/').pop().replace(/-/g, '');
  const m = seg.match(/[0-9a-f]{32}$/i);
  if (!m) throw httpError(400, 'Không đọc được ID database. Hãy dán đường link của database Notion.');
  return m[0].replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, '$1-$2-$3-$4-$5');
}

async function notionApi(req, res, p, user) {
  const m = req.method, cfg = getKv(user.id, 'notion');
  const pub = c => c ? { connected: true, databaseId: c.databaseId, dbTitle: c.dbTitle, dbUrl: c.dbUrl, dateProp: c.dateProp, dateProps: c.dateProps } : { connected: false };

  if (p === '/api/notion' && m === 'GET') return sendJson(res, 200, pub(cfg));
  if (p === '/api/notion' && m === 'PUT') {
    const b = await readJson(req, 1e4);
    const token = String(b.token || '').trim() || cfg?.token;
    if (!token) throw httpError(400, 'Hãy nhập mã tích hợp Notion (Internal Integration Secret)');
    const databaseId = parseDbId(b.database || cfg?.databaseId);
    const info = describeDb(await notionCall(token, 'GET', `/databases/${databaseId}`));
    if (!info.dateProps.length) throw httpError(400, 'Database này chưa có cột kiểu Date. Hãy thêm một cột ngày trong Notion.');
    const dateProp = info.dateProps.includes(b.dateProp) ? b.dateProp : info.dateProps[0];
    const next = { token, databaseId, dbTitle: info.title, dbUrl: info.url, titleProp: info.titleProp, dateProp, dateProps: info.dateProps };
    setKv(user.id, 'notion', next);
    return sendJson(res, 200, pub(next));
  }
  if (p === '/api/notion' && m === 'DELETE') { setKv(user.id, 'notion', null); return sendJson(res, 200, { ok: true }); }
  if (!cfg) throw httpError(400, 'Chưa kết nối Notion');

  if (p === '/api/notion/events' && m === 'GET') {
    const q = new URL(req.url, 'http://x').searchParams;
    const from = q.get('from'), to = q.get('to');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '')) throw httpError(400, 'Khoảng ngày không hợp lệ');
    const items = [];
    let cursor;
    for (let page = 0; page < 10; page++) {
      const j = await notionCall(cfg.token, 'POST', `/databases/${cfg.databaseId}/query`, {
        page_size: 100, start_cursor: cursor,
        filter: { and: [{ property: cfg.dateProp, date: { on_or_after: from } }, { property: cfg.dateProp, date: { on_or_before: to } }] }
      });
      for (const pg of j.results) {
        const d = pg.properties?.[cfg.dateProp]?.date; if (!d?.start) continue;
        const tp = Object.values(pg.properties).find(v => v.type === 'title');
        items.push({ id: pg.id, title: plain(tp?.title) || '(Không có tiêu đề)', start: d.start, end: d.end, url: pg.url });
      }
      if (!j.has_more) break;
      cursor = j.next_cursor;
    }
    return sendJson(res, 200, { items });
  }
  if (p === '/api/notion/pages' && m === 'POST') {
    const b = await readJson(req, 1e5);
    const title = String(b.title || '').slice(0, 2000);
    const iso = /^\d{4}-\d{2}-\d{2}(T[\d:.]+([+-]\d{2}:\d{2}|Z))?$/;
    if (!iso.test(b.start || '') || (b.end && !iso.test(b.end))) throw httpError(400, 'Ngày giờ không hợp lệ');
    const props = { [cfg.dateProp]: { date: { start: b.start, end: b.end || null } } };
    if (cfg.titleProp) props[cfg.titleProp] = { title: [{ text: { content: title } }] };
    const pg = await notionCall(cfg.token, 'POST', '/pages', {
      parent: { database_id: cfg.databaseId }, properties: props,
      children: b.desc ? [{ object: 'block', type: 'paragraph', paragraph: { rich_text: [{ text: { content: String(b.desc).slice(0, 2000) } }] } }] : undefined
    });
    return sendJson(res, 200, { id: pg.id, url: pg.url });
  }
  throw httpError(404, 'Không tìm thấy');
}

/* ------------------------------------------------------------------ command line: recover access
   node serve.js reset-password <username> [--admin]
   Sets a new random password, unlocks the account (and makes it an admin with --admin), then exits. */
if (process.argv[2] === 'reset-password') {
  (async () => {
    const name = process.argv[3], u = name && db.prepare('SELECT id FROM users WHERE username = ?').get(name);
    if (!u) { console.error(name ? `Không có người dùng "${name}"` : 'Cách dùng: node serve.js reset-password <tên đăng nhập> [--admin]'); process.exit(1); }
    const pw = crypto.randomBytes(9).toString('base64url');
    db.prepare('UPDATE users SET pass_hash = ?, disabled = 0 WHERE id = ?').run(await hashPassword(pw), u.id);
    if (process.argv.includes('--admin')) db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    console.log(`Mật khẩu mới của ${name}: ${pw}
Hãy đăng nhập rồi đổi mật khẩu trong "Quản lý tài khoản".`);
    process.exit(0);
  })();
  return;
}

/* ------------------------------------------------------------------ static files */
const PUBLIC = new Set(['/index.html', '/app.js', '/account.js', '/gtasks.js', '/notion.js', '/blog.js', '/moments.js', '/styles.css', '/styles-ext.css', '/favicon.svg']);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  let p;
  try { p = decodeURIComponent(req.url.split('?')[0]); } catch (e) { res.writeHead(400); return res.end(); }
  if (p.startsWith('/api/')) {
    try { await api(req, res, p); }
    catch (err) {
      if (!err.status) console.error(err);
      if (!res.headersSent) sendJson(res, err.status || 500, { error: err.status ? err.message : 'Lỗi máy chủ' });
    }
    return;
  }
  if (p === '/') p = '/index.html';
  if (p === '/favicon.ico') p = '/favicon.svg';
  if (!PUBLIC.has(p)) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(path.join(root, p), (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}).listen(PORT, HOST, () => {
  console.log(`Calendar running at http://localhost:${PORT}`);
  console.log(`Database: ${path.join(DATA_DIR, 'calendar.db')}`);
  console.log(`Google Tasks: ${GOOGLE_CLIENT_ID ? 'bật' : 'tắt (chưa đặt GOOGLE_CLIENT_ID)'}`);
});
