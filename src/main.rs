//! Máy chủ của ứng dụng Lịch (bản Rust).
//! Chạy:  cargo run --release      ->  http://localhost:5173
//! Trả các file giao diện, tài khoản người dùng và dữ liệu lịch lưu trong SQLite (data/calendar.db).
//! API và cơ sở dữ liệu giống hệt bản Node trước đây, nên dùng tiếp được calendar.db cũ.
//!
//! Biến môi trường (đều không bắt buộc, có thể đặt trong file .env):
//!   PORT              cổng (mặc định 5173)
//!   HOST              địa chỉ lắng nghe (mặc định: mọi địa chỉ; đặt 127.0.0.1 khi chạy sau reverse proxy)
//!   DATA_DIR          thư mục chứa calendar.db và ảnh (mặc định ./data)
//!   BLOG_DIR          thư mục chứa các số blog YYYY-MM-DD.json (mặc định ./blog)
//!   APP_DIR           thư mục chứa index.html, app.js… (mặc định: tự tìm)
//!   GOOGLE_CLIENT_ID  OAuth Client ID (Web application) để bật Google Tasks
//!   TRUST_PROXY       "1" khi chạy sau Caddy/Nginx: tin X-Forwarded-For / X-Forwarded-Proto
//!   COOKIE_SECURE     "1" để luôn gắn cờ Secure cho cookie phiên (khi chạy qua https)
//!   NOTION_API_URL    đổi địa chỉ API Notion (dùng khi kiểm thử)

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::body::{to_bytes, Body};
use axum::extract::ConnectInfo;
use axum::http::{header, HeaderMap, HeaderValue, Method, Request, Response, StatusCode};
use axum::Router;
use base64::engine::general_purpose::{GeneralPurpose, GeneralPurposeConfig, STANDARD, URL_SAFE_NO_PAD};
use base64::engine::DecodePaddingMode;
use base64::Engine;
use rand::RngCore;
use regex::Regex;
use rusqlite::types::Value as SqlValue;
use rusqlite::{params, params_from_iter, Connection, OptionalExtension};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::sync::LazyLock;

#[cfg(test)]
mod tests;

const SESSION_DAYS: i64 = 30;
const NOTION_VERSION: &str = "2022-06-28";
const REACTIONS: [&str; 6] = ["❤️", "😂", "😮", "😢", "🔥", "👍"];
const PUBLIC: [&str; 10] = [
    "/index.html", "/app.js", "/account.js", "/gtasks.js", "/notion.js", "/blog.js", "/moments.js",
    "/styles.css", "/styles-ext.css", "/favicon.svg",
];

macro_rules! re {
    ($name:ident, $pat:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($pat).unwrap());
    };
}
re!(USER_RE, r"^[a-zA-Z0-9._-]{3,32}$");
re!(COOKIE_RE, r"(?:^|;\s*)sid=([^;]+)");
re!(ADMIN_USER_RE, r"^/api/admin/users/(\d+)$");
re!(FRIEND_RE, r"^/api/friends/(\d+)(/accept)?$");
re!(MOMENT_RE, r"^/api/moments/([A-Za-z0-9_-]{16})(/photo|/react)?$");
re!(JPEG_DATA_RE, r"^data:image/jpeg;base64,([A-Za-z0-9+/=]+)$");
re!(ISSUE_RE, r"^(\d{4}-\d{2}-\d{2})\.json$");
re!(BLOG_PATH_RE, r"^/api/blog/(\d{4}-\d{2}-\d{2})$");
re!(DATE_RE, r"^\d{4}-\d{2}-\d{2}$");
re!(ISO_RE, r"^\d{4}-\d{2}-\d{2}(T[\d:.]+([+-]\d{2}:\d{2}|Z))?$");
re!(HEX32_RE, r"(?i)[0-9a-f]{32}$");

/* ------------------------------------------------------------------ errors */

#[derive(Debug)]
struct HttpError {
    status: u16,
    msg: String,
}
fn err(status: u16, msg: impl Into<String>) -> HttpError {
    HttpError { status, msg: msg.into() }
}
impl From<rusqlite::Error> for HttpError {
    fn from(e: rusqlite::Error) -> Self {
        eprintln!("Lỗi cơ sở dữ liệu: {e}");
        err(500, "Lỗi máy chủ")
    }
}
type R<T> = Result<T, HttpError>;

/* ------------------------------------------------------------------ helpers that mimic the JavaScript semantics of the old server */

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64
}
fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map_or(false, |f| f != 0.0 && !f.is_nan()),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}
/// JavaScript String(v)
fn js_string(v: &Value) -> String {
    match v {
        Value::Null => "null".into(),
        Value::String(s) => s.clone(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 1e21 => format!("{}", f as i64),
            _ => n.to_string(),
        },
        Value::Array(a) => a.iter().map(|x| if x.is_null() { String::new() } else { js_string(x) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}
/// String(b[k] || '')
fn s(b: &Value, k: &str) -> String {
    let v = b.get(k);
    if truthy(v) { js_string(v.unwrap()) } else { String::new() }
}
/// str.slice(0, n) counted in UTF-16 units like JavaScript, without splitting a character.
fn slice16(s: &str, n: usize) -> String {
    let mut used = 0;
    let mut out = String::new();
    for ch in s.chars() {
        used += ch.len_utf16();
        if used > n { break; }
        out.push(ch);
    }
    out
}
fn sha256_hex(s: &str) -> String {
    Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}
fn random_bytes(n: usize) -> Vec<u8> {
    let mut v = vec![0u8; n];
    rand::rngs::OsRng.fill_bytes(&mut v);
    v
}
fn clean_name(v: Option<&Value>) -> String {
    let raw = if truthy(v) { js_string(v.unwrap()) } else { String::new() };
    slice16(raw.trim(), 80)
}
fn check_username(u: &str) -> R<String> {
    if !USER_RE.is_match(u) {
        return Err(err(400, "Tên đăng nhập gồm 3–32 ký tự: chữ, số, dấu chấm, gạch ngang hoặc gạch dưới"));
    }
    Ok(u.to_string())
}
fn check_password(v: Option<&Value>) -> R<String> {
    match v {
        Some(Value::String(p)) if p.encode_utf16().count() >= 8 && p.encode_utf16().count() <= 200 => Ok(p.clone()),
        _ => Err(err(400, "Mật khẩu phải có ít nhất 8 ký tự")),
    }
}

/* ------------------------------------------------------------------ passwords */

fn scrypt_key(pw: &str, salt: &[u8]) -> Vec<u8> {
    let params = scrypt::Params::new(14, 8, 1, 64).unwrap(); // N = 16384, r = 8, p = 1, 64 bytes (same as before)
    let mut out = vec![0u8; 64];
    scrypt::scrypt(pw.as_bytes(), salt, &params, &mut out).unwrap();
    out
}
async fn hash_password(pw: String) -> String {
    tokio::task::spawn_blocking(move || {
        let salt = random_bytes(16);
        let key = scrypt_key(&pw, &salt);
        format!("scrypt${}${}", STANDARD.encode(&salt), STANDARD.encode(key))
    })
    .await
    .unwrap()
}
static LENIENT_B64: GeneralPurpose = GeneralPurpose::new(
    &base64::alphabet::STANDARD,
    GeneralPurposeConfig::new().with_decode_padding_mode(DecodePaddingMode::Indifferent).with_decode_allow_trailing_bits(true),
);
async fn verify_password(pw: String, stored: String) -> bool {
    tokio::task::spawn_blocking(move || {
        let parts: Vec<&str> = stored.split('$').collect();
        if parts.len() < 3 || parts[0] != "scrypt" || parts[1].is_empty() || parts[2].is_empty() {
            return false;
        }
        let (Ok(salt), Ok(want)) = (LENIENT_B64.decode(parts[1]), LENIENT_B64.decode(parts[2])) else { return false };
        let got = scrypt_key(&pw, &salt);
        want.len() == got.len() && subtle::ConstantTimeEq::ct_eq(&want[..], &got[..]).into()
    })
    .await
    .unwrap()
}

/* ------------------------------------------------------------------ app state */

struct Config {
    root: PathBuf,
    data_dir: PathBuf,
    blog_dir: PathBuf,
    moments_dir: PathBuf,
    google_client_id: String,
    trust_proxy: bool,
    cookie_secure: bool,
    notion_api: String,
}

struct App {
    cfg: Config,
    db: Mutex<Connection>,
    failures: Mutex<HashMap<String, (u32, i64)>>,
    blog_cache: Mutex<HashMap<String, (SystemTime, Option<Value>)>>,
    dummy_hash: String,
    http: reqwest::Client,
}
type Ctx = Arc<App>;

#[derive(Clone)]
struct User {
    id: i64,
    username: String,
    name: String,
    role: String,
}
impl User {
    fn json(&self) -> Value {
        json!({ "id": self.id, "username": self.username, "name": self.name, "role": self.role })
    }
}

/// Folder holding index.html: APP_DIR, else the current folder, else next to (or above) the program.
fn find_root() -> PathBuf {
    if let Ok(d) = std::env::var("APP_DIR") {
        return PathBuf::from(d);
    }
    let mut cands = vec![std::env::current_dir().unwrap_or_default()];
    if let Ok(exe) = std::env::current_exe() {
        let mut p = exe.parent().map(Path::to_path_buf);
        for _ in 0..4 {
            if let Some(d) = p {
                cands.push(d.clone());
                p = d.parent().map(Path::to_path_buf);
            }
        }
    }
    cands.iter().find(|d| d.join("index.html").is_file()).cloned().unwrap_or_else(|| cands[0].clone())
}

fn abs(p: PathBuf) -> PathBuf {
    if p.is_absolute() { p } else { std::env::current_dir().unwrap_or_default().join(p) }
}

/* ------------------------------------------------------------------ database */

fn open_db(data_dir: &Path) -> rusqlite::Result<Connection> {
    std::fs::create_dir_all(data_dir).expect("không tạo được thư mục dữ liệu");
    let db = Connection::open(data_dir.join("calendar.db"))?;
    db.busy_timeout(Duration::from_secs(5))?;
    db.execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")?;

    // Data saved by the earliest single-user version is kept aside and handed to the first account.
    let cols = |t: &str| -> rusqlite::Result<Vec<String>> {
        let mut st = db.prepare(&format!("PRAGMA table_info({t})"))?;
        let v = st.query_map([], |r| r.get::<_, String>(1))?.collect();
        v
    };
    let ev = cols("events")?;
    if !ev.is_empty() && !ev.iter().any(|c| c == "user_id") {
        db.execute_batch(
            "ALTER TABLE events RENAME TO legacy_events; ALTER TABLE calendars RENAME TO legacy_calendars; ALTER TABLE kv RENAME TO legacy_kv;
             DROP INDEX IF EXISTS events_start;",
        )?;
    }
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS users (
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
          );",
    )?;
    Ok(db)
}

fn get_setting(db: &Connection, k: &str) -> Option<Value> {
    db.query_row("SELECT value FROM app_settings WHERE key = ?", [k], |r| r.get::<_, String>(0))
        .optional()
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_str(&v).ok())
}
fn allow_signup(db: &Connection) -> bool {
    get_setting(db, "allowSignup").map_or(false, |v| truthy(Some(&v)))
}
fn user_count(db: &Connection) -> rusqlite::Result<i64> {
    db.query_row("SELECT COUNT(*) FROM users", [], |r| r.get(0))
}

fn adopt_legacy_data(db: &mut Connection, uid: i64) -> rusqlite::Result<()> {
    let has: Option<i64> = db
        .query_row("SELECT 1 FROM sqlite_master WHERE type='table' AND name='legacy_events'", [], |r| r.get(0))
        .optional()?;
    if has.is_none() {
        return Ok(());
    }
    let tx = db.transaction()?;
    tx.execute("INSERT INTO calendars (user_id, id, pos, name, color, data) SELECT ?, id, pos, name, color, data FROM legacy_calendars", [uid])?;
    tx.execute("INSERT INTO events (user_id, id, pos, cal_id, type, title, start_at, end_at, all_day, data) SELECT ?, id, pos, cal_id, type, title, start_at, end_at, all_day, data FROM legacy_events", [uid])?;
    tx.execute("INSERT INTO user_kv (user_id, key, value) SELECT ?, key, value FROM legacy_kv", [uid])?;
    tx.execute_batch("DROP TABLE legacy_events; DROP TABLE legacy_calendars; DROP TABLE legacy_kv;")?;
    tx.commit()
}

fn read_data(db: &Connection, uid: i64) -> rusqlite::Result<Value> {
    let parse_all = |sql: &str| -> rusqlite::Result<Vec<Value>> {
        let mut st = db.prepare(sql)?;
        let rows = st.query_map([uid], |r| r.get::<_, String>(0))?;
        let mut out = vec![];
        for r in rows {
            out.push(serde_json::from_str(&r?).unwrap_or(Value::Null));
        }
        Ok(out)
    };
    let cals = parse_all("SELECT data FROM calendars WHERE user_id = ? ORDER BY pos")?;
    if cals.is_empty() {
        return Ok(Value::Null); // nothing saved yet -> client starts from sample data
    }
    let events = parse_all("SELECT data FROM events WHERE user_id = ? ORDER BY pos")?;
    let mut kv: HashMap<String, Value> = HashMap::new();
    let mut st = db.prepare("SELECT key, value FROM user_kv WHERE user_id = ?")?;
    for r in st.query_map([uid], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
        let (k, v) = r?;
        kv.insert(k, serde_json::from_str(&v).unwrap_or(Value::Null));
    }
    let settings = kv.get("settings").filter(|v| truthy(Some(v))).cloned().unwrap_or_else(|| json!({}));
    let notes = kv.get("notes").filter(|v| truthy(Some(v))).cloned().unwrap_or_else(|| json!(""));
    Ok(json!({ "events": events, "cals": cals, "settings": settings, "notes": notes }))
}

fn write_data(db: &mut Connection, uid: i64, d: &Value) -> R<()> {
    let (Some(events), Some(cals)) = (d.get("events").and_then(Value::as_array), d.get("cals").and_then(Value::as_array)) else {
        return Err(err(400, "Dữ liệu không hợp lệ"));
    };
    let opt = |v: Option<&Value>| -> Option<String> {
        match v {
            None | Some(Value::Null) => None,
            Some(x) => Some(js_string(x)),
        }
    };
    let id_of = |v: Option<&Value>| v.map_or_else(|| "undefined".to_string(), js_string);
    let tx = db.transaction()?;
    tx.execute("DELETE FROM calendars WHERE user_id = ?", [uid])?;
    tx.execute("DELETE FROM events WHERE user_id = ?", [uid])?;
    {
        let mut ins_cal = tx.prepare("INSERT OR REPLACE INTO calendars (user_id, id, pos, name, color, data) VALUES (?, ?, ?, ?, ?, ?)")?;
        for (i, c) in cals.iter().enumerate() {
            ins_cal.execute(params![uid, id_of(c.get("id")), i as i64, opt(c.get("name")), opt(c.get("color")), c.to_string()])?;
        }
        let mut ins_ev = tx.prepare(
            "INSERT OR REPLACE INTO events (user_id, id, pos, cal_id, type, title, start_at, end_at, all_day, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )?;
        for (i, e) in events.iter().enumerate() {
            let typ = if truthy(e.get("type")) { js_string(&e["type"]) } else { "event".into() };
            ins_ev.execute(params![
                uid, id_of(e.get("id")), i as i64, opt(e.get("calId")), typ, opt(e.get("title")),
                opt(e.get("start")), opt(e.get("end")), truthy(e.get("allDay")) as i64, e.to_string()
            ])?;
        }
        let mut set_kv = tx.prepare("INSERT OR REPLACE INTO user_kv (user_id, key, value) VALUES (?, ?, ?)")?;
        let settings = if truthy(d.get("settings")) { d["settings"].clone() } else { json!({}) };
        let notes = if truthy(d.get("notes")) { d["notes"].clone() } else { json!("") };
        set_kv.execute(params![uid, "settings", settings.to_string()])?;
        set_kv.execute(params![uid, "notes", notes.to_string()])?;
    }
    tx.commit()?;
    Ok(())
}

fn get_kv(db: &Connection, uid: i64, k: &str) -> Option<Value> {
    db.query_row("SELECT value FROM user_kv WHERE user_id = ? AND key = ?", params![uid, k], |r| r.get::<_, String>(0))
        .optional()
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_str(&v).ok())
        .filter(|v: &Value| !v.is_null())
}
fn set_kv(db: &Connection, uid: i64, k: &str, v: Option<&Value>) -> rusqlite::Result<()> {
    match v {
        None => db.execute("DELETE FROM user_kv WHERE user_id = ? AND key = ?", params![uid, k])?,
        Some(v) => db.execute("INSERT OR REPLACE INTO user_kv (user_id, key, value) VALUES (?, ?, ?)", params![uid, k, v.to_string()])?,
    };
    Ok(())
}

/* ------------------------------------------------------------------ request / response */

struct Req {
    method: Method,
    path: String,
    query: String,
    headers: HeaderMap,
    body: Option<Body>,
    ip: String,
}
impl Req {
    fn header(&self, k: &str) -> Option<&str> {
        self.headers.get(k).and_then(|v| v.to_str().ok())
    }
    fn query_param(&self, k: &str) -> Option<String> {
        url::form_urlencoded::parse(self.query.as_bytes()).find(|(n, _)| n == k).map(|(_, v)| v.into_owned())
    }
    async fn json(&mut self, limit: usize) -> R<Value> {
        let body = self.body.take().unwrap_or_else(Body::empty);
        let bytes = to_bytes(body, limit).await.map_err(|_| err(413, "Dữ liệu quá lớn"))?;
        if bytes.is_empty() {
            return Ok(json!({}));
        }
        serde_json::from_slice(&bytes).map_err(|_| err(400, "JSON không hợp lệ"))
    }
    fn cookie_token(&self) -> Option<String> {
        COOKIE_RE.captures(self.header("cookie").unwrap_or("")).map(|c| c[1].to_string())
    }
}

fn send_json(code: u16, v: Value) -> Response<Body> {
    Response::builder()
        .status(code)
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from(v.to_string()))
        .unwrap()
}
fn ok() -> R<Response<Body>> {
    Ok(send_json(200, json!({ "ok": true })))
}

/* ------------------------------------------------------------------ sessions */

impl App {
    fn db(&self) -> std::sync::MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn cookie_header(&self, req: &Req, value: &str, max_age: i64) -> HeaderValue {
        let secure = self.cfg.cookie_secure || (self.cfg.trust_proxy && req.header("x-forwarded-proto") == Some("https"));
        let v = format!("sid={value}; Path=/; HttpOnly; SameSite=Lax; Max-Age={max_age}{}", if secure { "; Secure" } else { "" });
        HeaderValue::from_str(&v).unwrap()
    }

    fn create_session(&self, req: &Req, res: &mut Response<Body>, uid: i64) -> R<()> {
        let token = URL_SAFE_NO_PAD.encode(random_bytes(32));
        {
            let db = self.db();
            db.execute(
                "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
                params![sha256_hex(&token), uid, now_ms() + SESSION_DAYS * 86_400_000],
            )?;
            db.execute("UPDATE users SET last_login = datetime('now') WHERE id = ?", [uid])?;
        }
        res.headers_mut().append(header::SET_COOKIE, self.cookie_header(req, &token, SESSION_DAYS * 86400));
        Ok(())
    }

    fn current_user(&self, req: &Req) -> R<Option<User>> {
        let Some(t) = req.cookie_token() else { return Ok(None) };
        let db = self.db();
        let row = db
            .query_row(
                "SELECT u.id, u.username, u.name, u.role, u.disabled, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
                [sha256_hex(&t)],
                |r| {
                    Ok((
                        User { id: r.get(0)?, username: r.get(1)?, name: r.get(2)?, role: r.get(3)? },
                        r.get::<_, i64>(4)?,
                        r.get::<_, i64>(5)?,
                    ))
                },
            )
            .optional()?;
        Ok(match row {
            Some((u, disabled, exp)) if disabled == 0 && exp >= now_ms() => Some(u),
            _ => None,
        })
    }

    // Login throttling: 10 failed attempts per IP per 15 minutes.
    fn throttled(&self, ip: &str) -> bool {
        let f = self.failures.lock().unwrap();
        f.get(ip).map_or(false, |(n, until)| *until > now_ms() && *n >= 10)
    }
    fn note_failure(&self, ip: &str) {
        let mut f = self.failures.lock().unwrap();
        let e = f.entry(ip.to_string()).or_insert((0, 0));
        if e.1 < now_ms() {
            *e = (1, now_ms() + 15 * 60_000);
        } else {
            e.0 += 1;
        }
    }
}

/* ------------------------------------------------------------------ API */

async fn api(app: &Ctx, req: &mut Req) -> R<Response<Body>> {
    let m = req.method.clone();
    let p = req.path.clone();
    // Every state-changing request must carry this header; browsers cannot add it cross-site without CORS.
    if m != Method::GET && req.header("x-requested-with") != Some("cal") {
        return Err(err(403, "Thiếu header X-Requested-With"));
    }
    let user = app.current_user(req)?;
    let need_user = || user.clone().ok_or_else(|| err(401, "Bạn cần đăng nhập"));
    let need_admin = || {
        let u = need_user()?;
        if u.role != "admin" {
            return Err(err(403, "Chỉ quản trị viên mới làm được việc này"));
        }
        Ok(u)
    };

    if p == "/api/auth/status" && m == Method::GET {
        let db = app.db();
        let has_users = user_count(&db)? > 0;
        let gid = if app.cfg.google_client_id.is_empty() { Value::Null } else { json!(app.cfg.google_client_id) };
        return Ok(send_json(200, json!({
            "hasUsers": has_users,
            "allowSignup": !has_users || allow_signup(&db),
            "user": user.as_ref().map(User::json),
            "googleClientId": gid
        })));
    }

    if p == "/api/auth/register" && m == Method::POST {
        let b = req.json(10_000).await?;
        let username = check_username(s(&b, "username").trim())?;
        let pw = check_password(b.get("password"))?;
        let first = {
            let db = app.db();
            let first = user_count(&db)? == 0;
            if !first && !allow_signup(&db) {
                return Err(err(403, "Chức năng đăng ký đang tắt. Hãy nhờ quản trị viên tạo tài khoản."));
            }
            if db.query_row("SELECT 1 FROM users WHERE username = ?", [&username], |_| Ok(())).optional()?.is_some() {
                return Err(err(409, "Tên đăng nhập đã tồn tại"));
            }
            first
        };
        let hash = hash_password(pw).await;
        let id = {
            let mut db = app.db();
            let name = clean_name(b.get("name"));
            db.execute(
                "INSERT INTO users (username, name, pass_hash, role) VALUES (?, ?, ?, ?)",
                params![username, if name.is_empty() { username.clone() } else { name }, hash, if first { "admin" } else { "user" }],
            )
            .map_err(|e| if matches!(e, rusqlite::Error::SqliteFailure(..)) { err(409, "Tên đăng nhập đã tồn tại") } else { e.into() })?;
            let id = db.last_insert_rowid();
            if first {
                adopt_legacy_data(&mut db, id)?;
            }
            id
        };
        let mut res = send_json(200, json!({ "ok": true }));
        app.create_session(req, &mut res, id)?;
        return Ok(res);
    }

    if p == "/api/auth/login" && m == Method::POST {
        let ip = req.ip.clone();
        if app.throttled(&ip) {
            return Err(err(429, "Bạn đã thử sai quá nhiều lần. Hãy thử lại sau 15 phút."));
        }
        let b = req.json(10_000).await?;
        let row = app
            .db()
            .query_row(
                "SELECT id, pass_hash, disabled FROM users WHERE username = ?",
                [s(&b, "username").trim()],
                |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)),
            )
            .optional()?;
        let stored = row.as_ref().map_or_else(|| app.dummy_hash.clone(), |r| r.1.clone());
        let good = verify_password(s(&b, "password"), stored).await;
        let Some((uid, _, disabled)) = row.filter(|_| good) else {
            app.note_failure(&ip);
            return Err(err(401, "Tên đăng nhập hoặc mật khẩu không đúng"));
        };
        if disabled != 0 {
            return Err(err(403, "Tài khoản này đã bị khóa"));
        }
        app.failures.lock().unwrap().remove(&ip);
        let mut res = send_json(200, json!({ "ok": true }));
        app.create_session(req, &mut res, uid)?;
        return Ok(res);
    }

    if p == "/api/auth/logout" && m == Method::POST {
        if let Some(t) = req.cookie_token() {
            app.db().execute("DELETE FROM sessions WHERE token_hash = ?", [sha256_hex(&t)])?;
        }
        let mut res = send_json(200, json!({ "ok": true }));
        res.headers_mut().append(header::SET_COOKIE, app.cookie_header(req, "", 0));
        return Ok(res);
    }

    if p == "/api/auth/me" && m == Method::PATCH {
        let u = need_user()?;
        let b = req.json(10_000).await?;
        let name = clean_name(b.get("name"));
        if name.is_empty() {
            return Err(err(400, "Tên hiển thị không được để trống"));
        }
        app.db().execute("UPDATE users SET name = ? WHERE id = ?", params![name, u.id])?;
        return ok();
    }

    if p == "/api/auth/password" && m == Method::POST {
        let u = need_user()?;
        let b = req.json(10_000).await?;
        let next = check_password(b.get("next"))?;
        let stored: String = app.db().query_row("SELECT pass_hash FROM users WHERE id = ?", [u.id], |r| r.get(0))?;
        if !verify_password(s(&b, "current"), stored).await {
            return Err(err(400, "Mật khẩu hiện tại không đúng"));
        }
        let hash = hash_password(next).await;
        let db = app.db();
        db.execute("UPDATE users SET pass_hash = ? WHERE id = ?", params![hash, u.id])?;
        // Sign out every other device.
        let mine = sha256_hex(&req.cookie_token().unwrap_or_default());
        db.execute("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?", params![u.id, mine])?;
        return ok();
    }

    if p == "/api/data" {
        let u = need_user()?;
        if m == Method::GET {
            let data = read_data(&app.db(), u.id)?;
            return Ok(send_json(200, json!({ "data": data })));
        }
        if m == Method::PUT {
            let b = req.json(20_000_000).await?;
            write_data(&mut app.db(), u.id, &b)?;
            return ok();
        }
    }

    if p == "/api/admin/users" && m == Method::GET {
        need_admin()?;
        let db = app.db();
        let mut st = db.prepare("SELECT id, username, name, role, disabled, created_at, last_login FROM users ORDER BY id")?;
        let users = st
            .query_map([], |r| {
                Ok(json!({
                    "id": r.get::<_, i64>(0)?, "username": r.get::<_, String>(1)?, "name": r.get::<_, String>(2)?,
                    "role": r.get::<_, String>(3)?, "disabled": r.get::<_, i64>(4)? != 0,
                    "createdAt": r.get::<_, String>(5)?, "lastLogin": r.get::<_, Option<String>>(6)?
                }))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        return Ok(send_json(200, json!({ "users": users })));
    }
    if p == "/api/admin/users" && m == Method::POST {
        need_admin()?;
        let b = req.json(10_000).await?;
        let username = check_username(s(&b, "username").trim())?;
        let pw = check_password(b.get("password"))?;
        if app.db().query_row("SELECT 1 FROM users WHERE username = ?", [&username], |_| Ok(())).optional()?.is_some() {
            return Err(err(409, "Tên đăng nhập đã tồn tại"));
        }
        let role = if b.get("role") == Some(&json!("admin")) { "admin" } else { "user" };
        let hash = hash_password(pw).await;
        let name = clean_name(b.get("name"));
        app.db()
            .execute(
                "INSERT INTO users (username, name, pass_hash, role) VALUES (?, ?, ?, ?)",
                params![username, if name.is_empty() { username.clone() } else { name }, hash, role],
            )
            .map_err(|_| err(409, "Tên đăng nhập đã tồn tại"))?;
        return ok();
    }
    if let Some(c) = ADMIN_USER_RE.captures(&p) {
        let admin = need_admin()?;
        let id: i64 = c[1].parse().map_err(|_| err(404, "Không tìm thấy người dùng"))?;
        let exists = app.db().query_row("SELECT 1 FROM users WHERE id = ?", [id], |_| Ok(())).optional()?.is_some();
        if !exists {
            return Err(err(404, "Không tìm thấy người dùng"));
        }
        if m == Method::DELETE {
            if id == admin.id {
                return Err(err(400, "Bạn không thể tự xóa tài khoản của mình"));
            }
            let photos: Vec<String> = {
                let db = app.db();
                let mut st = db.prepare("SELECT id FROM moments WHERE user_id = ?")?;
                let v = st.query_map([id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
                drop(st);
                db.execute("DELETE FROM users WHERE id = ?", [id])?; // sessions and data go with it (ON DELETE CASCADE)
                v
            };
            remove_moment_files(app, &photos);
            return ok();
        }
        if m == Method::PATCH {
            let b = req.json(10_000).await?;
            if id == admin.id && (b.get("role") == Some(&json!("user")) || b.get("disabled") == Some(&json!(true))) {
                return Err(err(400, "Bạn không thể tự hạ quyền hoặc tự khóa tài khoản của mình"));
            }
            let new_hash = match b.get("password") {
                Some(_) => Some(hash_password(check_password(b.get("password"))?).await),
                None => None,
            };
            let db = app.db();
            if b.get("name").is_some() {
                let n = clean_name(b.get("name"));
                if !n.is_empty() {
                    db.execute("UPDATE users SET name = ? WHERE id = ?", params![n, id])?;
                }
            }
            if b.get("role").is_some() {
                let role = if b.get("role") == Some(&json!("admin")) { "admin" } else { "user" };
                db.execute("UPDATE users SET role = ? WHERE id = ?", params![role, id])?;
            }
            if b.get("disabled").is_some() {
                let d = truthy(b.get("disabled"));
                db.execute("UPDATE users SET disabled = ? WHERE id = ?", params![d as i64, id])?;
                if d {
                    db.execute("DELETE FROM sessions WHERE user_id = ?", [id])?;
                }
            }
            if let Some(h) = new_hash {
                db.execute("UPDATE users SET pass_hash = ? WHERE id = ?", params![h, id])?;
                db.execute("DELETE FROM sessions WHERE user_id = ?", [id])?;
            }
            return ok();
        }
    }

    if p == "/api/admin/settings" {
        need_admin()?;
        if m == Method::GET {
            return Ok(send_json(200, json!({ "allowSignup": allow_signup(&app.db()) })));
        }
        if m == Method::PUT {
            let b = req.json(10_000).await?;
            app.db().execute(
                "INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)",
                params!["allowSignup", json!(truthy(b.get("allowSignup"))).to_string()],
            )?;
            return ok();
        }
    }

    if p.starts_with("/api/notion") {
        return notion_api(app, req, &p, need_user()?).await;
    }
    if p.starts_with("/api/blog") && m == Method::GET {
        need_user()?;
        return blog_api(app, &p);
    }
    if p.starts_with("/api/moments") || p.starts_with("/api/friends") {
        return moments_api(app, req, &p, need_user()?).await;
    }
    Err(err(404, "Không tìm thấy"))
}

/* ------------------------------------------------------------------ Khoảnh khắc (Locket-style photos shared with friends) */

fn are_friends(db: &Connection, a: i64, b: i64) -> rusqlite::Result<bool> {
    if a == b {
        return Ok(true);
    }
    Ok(db
        .query_row(
            "SELECT 1 FROM friends WHERE status = 'accepted' AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?))",
            params![a, b, b, a],
            |_| Ok(()),
        )
        .optional()?
        .is_some())
}
fn friend_ids(db: &Connection, uid: i64) -> rusqlite::Result<Vec<i64>> {
    let mut st = db.prepare(
        "SELECT CASE WHEN from_id = ? THEN to_id ELSE from_id END AS id FROM friends WHERE status = 'accepted' AND (from_id = ? OR to_id = ?)",
    )?;
    let v = st.query_map(params![uid, uid, uid], |r| r.get(0))?.collect();
    v
}
fn remove_moment_files(app: &Ctx, ids: &[String]) {
    for id in ids {
        let _ = std::fs::remove_file(app.cfg.moments_dir.join(format!("{id}.jpg")));
    }
}

async fn moments_api(app: &Ctx, req: &mut Req, p: &str, user: User) -> R<Response<Body>> {
    let m = req.method.clone();

    if p == "/api/friends" && m == Method::GET {
        let db = app.db();
        let mut st = db.prepare(
            "SELECT f.from_id, f.to_id, f.status, u.id, u.username, u.name FROM friends f
             JOIN users u ON u.id = CASE WHEN f.from_id = ? THEN f.to_id ELSE f.from_id END
             WHERE (f.from_id = ? OR f.to_id = ?) AND u.disabled = 0 ORDER BY u.name",
        )?;
        let rows = st
            .query_map(params![user.id, user.id, user.id], |r| {
                Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?,
                    json!({ "id": r.get::<_, i64>(3)?, "username": r.get::<_, String>(4)?, "name": r.get::<_, String>(5)? })))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let pick = |f: &dyn Fn(&(i64, i64, String, Value)) -> bool| rows.iter().filter(|r| f(r)).map(|r| r.3.clone()).collect::<Vec<_>>();
        return Ok(send_json(200, json!({
            "friends": pick(&|r| r.2 == "accepted"),
            "incoming": pick(&|r| r.2 == "pending" && r.1 == user.id),
            "outgoing": pick(&|r| r.2 == "pending" && r.0 == user.id),
        })));
    }
    if p == "/api/friends" && m == Method::POST {
        let b = req.json(10_000).await?;
        let raw = s(&b, "username");
        let name = raw.trim();
        let name = name.strip_prefix('@').unwrap_or(name);
        let db = app.db();
        let tid: Option<i64> = db
            .query_row("SELECT id FROM users WHERE username = ? AND disabled = 0", [name], |r| r.get(0))
            .optional()?;
        let Some(tid) = tid else { return Err(err(404, "Không tìm thấy người dùng này")) };
        if tid == user.id {
            return Err(err(400, "Đây là tài khoản của bạn"));
        }
        let rev: Option<String> = db
            .query_row("SELECT status FROM friends WHERE from_id = ? AND to_id = ?", params![tid, user.id], |r| r.get(0))
            .optional()?;
        if rev.is_some() {
            // they already asked us: accept
            db.execute("UPDATE friends SET status = 'accepted' WHERE from_id = ? AND to_id = ?", params![tid, user.id])?;
            return Ok(send_json(200, json!({ "status": "accepted" })));
        }
        db.execute("INSERT OR IGNORE INTO friends (from_id, to_id, status) VALUES (?, ?, 'pending')", params![user.id, tid])?;
        let cur: String = db.query_row("SELECT status FROM friends WHERE from_id = ? AND to_id = ?", params![user.id, tid], |r| r.get(0))?;
        return Ok(send_json(200, json!({ "status": cur })));
    }
    if let Some(c) = FRIEND_RE.captures(p) {
        let other: i64 = c[1].parse().unwrap_or(-1);
        let accept = c.get(2).is_some();
        if accept && m == Method::POST {
            let n = app.db().execute(
                "UPDATE friends SET status = 'accepted' WHERE from_id = ? AND to_id = ? AND status = 'pending'",
                params![other, user.id],
            )?;
            if n == 0 {
                return Err(err(404, "Không có lời mời kết bạn này"));
            }
            return ok();
        }
        if !accept && m == Method::DELETE {
            // unfriend, decline or cancel
            app.db().execute(
                "DELETE FROM friends WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)",
                params![user.id, other, other, user.id],
            )?;
            return ok();
        }
    }

    if p == "/api/moments" && m == Method::GET {
        let before = req
            .query_param("before")
            .and_then(|v| v.trim().parse::<f64>().ok())
            .filter(|v| *v != 0.0 && !v.is_nan())
            .unwrap_or((now_ms() + 1) as f64);
        let db = app.db();
        let mut ids = vec![user.id];
        ids.extend(friend_ids(&db, user.id)?);
        let ph = vec!["?"; ids.len()].join(",");
        let mut args: Vec<SqlValue> = ids.iter().map(|i| SqlValue::Integer(*i)).collect();
        args.push(SqlValue::Real(before));
        let mut st = db.prepare(&format!(
            "SELECT m.id, m.user_id, m.caption, m.created_at, u.username, u.name FROM moments m JOIN users u ON u.id = m.user_id
             WHERE m.user_id IN ({ph}) AND m.created_at < ? ORDER BY m.created_at DESC LIMIT 60"
        ))?;
        let rows = st
            .query_map(params_from_iter(args), |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut reacts: Vec<(String, Value)> = vec![];
        if !rows.is_empty() {
            let ph = vec!["?"; rows.len()].join(",");
            let mut st = db.prepare(&format!(
                "SELECT r.moment_id, r.emoji, u.id, u.name FROM reactions r JOIN users u ON u.id = r.user_id
                 WHERE r.moment_id IN ({ph}) ORDER BY r.created_at"
            ))?;
            reacts = st
                .query_map(params_from_iter(rows.iter().map(|r| r.0.clone())), |r| {
                    Ok((r.get::<_, String>(0)?, json!({ "emoji": r.get::<_, String>(1)?, "userId": r.get::<_, i64>(2)?, "name": r.get::<_, String>(3)? })))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
        }
        let moments: Vec<Value> = rows
            .iter()
            .map(|r| {
                json!({
                    "id": r.0, "caption": r.2, "createdAt": r.3, "mine": r.1 == user.id,
                    "user": { "id": r.1, "username": r.4, "name": r.5 },
                    "reactions": reacts.iter().filter(|x| x.0 == r.0).map(|x| x.1.clone()).collect::<Vec<_>>()
                })
            })
            .collect();
        return Ok(send_json(200, json!({ "moments": moments })));
    }
    if p == "/api/moments" && m == Method::POST {
        let b = req.json(6_000_000).await?;
        let image = s(&b, "image");
        let Some(c) = JPEG_DATA_RE.captures(&image) else { return Err(err(400, "Ảnh không hợp lệ")) };
        let buf = LENIENT_B64.decode(c[1].trim_end_matches('=')).unwrap_or_default();
        if buf.len() > 4_000_000 || buf.len() < 100 || buf[0] != 0xff || buf[1] != 0xd8 || buf[2] != 0xff {
            return Err(err(400, "Ảnh không hợp lệ hoặc quá lớn"));
        }
        let id = URL_SAFE_NO_PAD.encode(random_bytes(12));
        std::fs::write(app.cfg.moments_dir.join(format!("{id}.jpg")), &buf).map_err(|e| {
            eprintln!("Không ghi được ảnh: {e}");
            err(500, "Lỗi máy chủ")
        })?;
        let caption = slice16(s(&b, "caption").trim(), 80);
        app.db().execute(
            "INSERT INTO moments (id, user_id, caption, created_at) VALUES (?, ?, ?, ?)",
            params![id, user.id, caption, now_ms()],
        )?;
        return Ok(send_json(200, json!({ "id": id })));
    }
    if let Some(c) = MOMENT_RE.captures(p) {
        let mid = c[1].to_string();
        let sub = c.get(2).map(|x| x.as_str());
        let owner: Option<i64> = {
            let db = app.db();
            let o: Option<i64> = db.query_row("SELECT user_id FROM moments WHERE id = ?", [&mid], |r| r.get(0)).optional()?;
            match o {
                Some(o) if are_friends(&db, user.id, o)? => Some(o),
                _ => None,
            }
        };
        let Some(owner) = owner else { return Err(err(404, "Không tìm thấy khoảnh khắc")) };
        if sub == Some("/photo") && m == Method::GET {
            return match std::fs::read(app.cfg.moments_dir.join(format!("{mid}.jpg"))) {
                Err(_) => Ok(send_json(404, json!({ "error": "Không tìm thấy ảnh" }))),
                // no-store: on a shared browser the next person signed in must not get these photos from the cache
                Ok(data) => Ok(Response::builder()
                    .status(200)
                    .header(header::CONTENT_TYPE, "image/jpeg")
                    .header(header::CACHE_CONTROL, "private, no-store")
                    .body(Body::from(data))
                    .unwrap()),
            };
        }
        if sub == Some("/react") && m == Method::POST {
            let b = req.json(1_000).await?;
            let db = app.db();
            if !truthy(b.get("emoji")) {
                db.execute("DELETE FROM reactions WHERE moment_id = ? AND user_id = ?", params![mid, user.id])?;
            } else {
                let e = b.get("emoji").and_then(Value::as_str).unwrap_or("");
                if !REACTIONS.contains(&e) {
                    return Err(err(400, "Cảm xúc không hợp lệ"));
                }
                db.execute(
                    "INSERT OR REPLACE INTO reactions (moment_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)",
                    params![mid, user.id, e, now_ms()],
                )?;
            }
            return ok();
        }
        if sub.is_none() && m == Method::DELETE {
            if owner != user.id {
                return Err(err(403, "Bạn chỉ xóa được ảnh của mình"));
            }
            app.db().execute("DELETE FROM moments WHERE id = ?", [&mid])?;
            remove_moment_files(app, &[mid]);
            return ok();
        }
    }
    Err(err(404, "Không tìm thấy"))
}

/* ------------------------------------------------------------------ tech blog: issues written as JSON files by a scheduled Claude task
   File name: BLOG_DIR/YYYY-MM-DD.json — format described in blog/README.md. Content is cleaned before it reaches the browser. */

fn txt(v: Option<&Value>, n: usize) -> String {
    match v {
        Some(Value::String(s)) => slice16(s.trim(), n),
        _ => String::new(),
    }
}
fn http_url(v: Option<&Value>) -> String {
    let Some(v) = v else { return String::new() };
    match url::Url::parse(&js_string(v)) {
        Ok(u) if u.scheme() == "http" || u.scheme() == "https" => u.to_string(),
        _ => String::new(),
    }
}
fn arr(v: Option<&Value>) -> &[Value] {
    v.and_then(Value::as_array).map_or(&[], Vec::as_slice)
}
fn clean_issue(id: &str, j: &Value) -> Value {
    let items: Vec<Value> = arr(j.get("items"))
        .iter()
        .take(50)
        .map(|it| {
            let category = txt(it.get("category"), 40);
            json!({
                "title": txt(it.get("title"), 300),
                "summary": txt(it.get("summary"), 3000),
                "category": if category.is_empty() { "Khác".to_string() } else { category },
                "source": txt(it.get("source"), 80),
                "url": http_url(it.get("url")),
                "publishedAt": txt(it.get("publishedAt"), 40),
                "tags": arr(it.get("tags")).iter().take(6).map(|t| txt(Some(t), 30)).filter(|t| !t.is_empty()).collect::<Vec<_>>()
            })
        })
        .filter(|it| it["title"].as_str().map_or(false, |t| !t.is_empty()))
        .collect();
    let title = txt(j.get("title"), 200);
    json!({
        "id": id, "date": id,
        "title": if title.is_empty() { format!("Điểm tin công nghệ {id}") } else { title },
        "intro": txt(j.get("intro"), 3000),
        "highlights": arr(j.get("highlights")).iter().take(8).map(|h| txt(Some(h), 300)).filter(|h| !h.is_empty()).collect::<Vec<_>>(),
        "generatedAt": txt(j.get("generatedAt"), 40),
        "items": items
    })
}
fn read_issue(app: &Ctx, file: &str) -> Option<Value> {
    let full = app.cfg.blog_dir.join(file);
    let mtime = std::fs::metadata(&full).and_then(|m| m.modified()).ok()?;
    let mut cache = app.blog_cache.lock().unwrap();
    if let Some((t, issue)) = cache.get(file) {
        if *t == mtime {
            return issue.clone();
        }
    }
    let id = ISSUE_RE.captures(file).map(|c| c[1].to_string())?;
    // half-written or broken file: skip it
    let issue = std::fs::read_to_string(&full)
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(t.trim_start_matches('\u{feff}')).ok())
        .map(|j| clean_issue(&id, &j));
    cache.insert(file.to_string(), (mtime, issue.clone()));
    issue
}
fn blog_api(app: &Ctx, p: &str) -> R<Response<Body>> {
    let mut files: Vec<String> = std::fs::read_dir(&app.cfg.blog_dir)
        .map(|rd| rd.filter_map(|e| e.ok()?.file_name().into_string().ok()).filter(|f| ISSUE_RE.is_match(f)).collect())
        .unwrap_or_default();
    files.sort();
    files.reverse();
    files.truncate(120);
    if p == "/api/blog" {
        let issues: Vec<Value> = files
            .iter()
            .filter_map(|f| read_issue(app, f))
            .map(|i| json!({ "id": i["id"], "title": i["title"], "count": i["items"].as_array().map_or(0, Vec::len) }))
            .collect();
        return Ok(send_json(200, json!({ "issues": issues })));
    }
    let issue = BLOG_PATH_RE
        .captures(p)
        .map(|c| format!("{}.json", &c[1]))
        .filter(|f| files.contains(f))
        .and_then(|f| read_issue(app, &f));
    match issue {
        Some(i) => Ok(send_json(200, i)),
        None => Err(err(404, "Không tìm thấy bài blog")),
    }
}

/* ------------------------------------------------------------------ Notion (server-side proxy: Notion's API has no CORS) */

async fn notion_call(app: &Ctx, token: &str, method: Method, path: &str, body: Option<Value>) -> R<Value> {
    let mut rb = app
        .http
        .request(method, format!("{}{}", app.cfg.notion_api, path))
        .bearer_auth(token)
        .header("Notion-Version", NOTION_VERSION)
        .header("Content-Type", "application/json")
        .timeout(Duration::from_secs(15));
    if let Some(b) = body {
        rb = rb.body(b.to_string());
    }
    let r = rb.send().await.map_err(|_| err(502, "Không kết nối được tới Notion"))?;
    let status = r.status().as_u16();
    let j: Value = r.json().await.unwrap_or_else(|_| json!({}));
    if !(200..300).contains(&status) {
        let msg = match status {
            401 => "Mã tích hợp Notion không hợp lệ hoặc đã bị thu hồi".to_string(),
            404 => "Không tìm thấy database. Hãy mở database trong Notion → ⋯ → Connections và thêm tích hợp của bạn.".to_string(),
            _ => j.get("message").and_then(Value::as_str).filter(|s| !s.is_empty()).map_or_else(|| format!("Notion trả về lỗi {status}"), String::from),
        };
        return Err(err(if status == 401 || status == 404 { 400 } else { 502 }, msg));
    }
    Ok(j)
}
fn plain(rt: Option<&Value>) -> String {
    arr(rt).iter().map(|t| t.get("plain_text").and_then(Value::as_str).unwrap_or("")).collect()
}
fn parse_db_id(s: &str) -> R<String> {
    // Links look like notion.so/<workspace>/<Title>-<32 hex>?v=…; the ID is at the end of the last path segment.
    let head = s.trim().split(['?', '#']).next().unwrap_or("");
    let seg = head.rsplit('/').next().unwrap_or("").replace('-', "");
    let Some(m) = HEX32_RE.find(&seg) else {
        return Err(err(400, "Không đọc được ID database. Hãy dán đường link của database Notion."));
    };
    let h = m.as_str();
    Ok(format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32]))
}

async fn notion_api(app: &Ctx, req: &mut Req, p: &str, user: User) -> R<Response<Body>> {
    let m = req.method.clone();
    let cfg = get_kv(&app.db(), user.id, "notion");
    let public = |c: &Option<Value>| match c {
        Some(c) => json!({
            "connected": true, "databaseId": c.get("databaseId"), "dbTitle": c.get("dbTitle"), "dbUrl": c.get("dbUrl"),
            "dateProp": c.get("dateProp"), "dateProps": c.get("dateProps")
        }),
        None => json!({ "connected": false }),
    };

    if p == "/api/notion" && m == Method::GET {
        return Ok(send_json(200, public(&cfg)));
    }
    if p == "/api/notion" && m == Method::PUT {
        let b = req.json(10_000).await?;
        let mut token = s(&b, "token").trim().to_string();
        if token.is_empty() {
            token = cfg.as_ref().map(|c| s(c, "token")).unwrap_or_default();
        }
        if token.is_empty() {
            return Err(err(400, "Hãy nhập mã tích hợp Notion (Internal Integration Secret)"));
        }
        let mut dbref = s(&b, "database");
        if dbref.is_empty() {
            dbref = cfg.as_ref().map(|c| s(c, "databaseId")).unwrap_or_default();
        }
        let database_id = parse_db_id(&dbref)?;
        let dbj = notion_call(app, &token, Method::GET, &format!("/databases/{database_id}"), None).await?;
        let empty = Map::new();
        let props = dbj.get("properties").and_then(Value::as_object).unwrap_or(&empty);
        let title_prop = props.iter().find(|(_, v)| v.get("type") == Some(&json!("title"))).map(|(k, _)| k.clone());
        let date_props: Vec<String> = props.iter().filter(|(_, v)| v.get("type") == Some(&json!("date"))).map(|(k, _)| k.clone()).collect();
        if date_props.is_empty() {
            return Err(err(400, "Database này chưa có cột kiểu Date. Hãy thêm một cột ngày trong Notion."));
        }
        let want = b.get("dateProp").and_then(Value::as_str).unwrap_or("");
        let date_prop = if date_props.iter().any(|d| d == want) { want.to_string() } else { date_props[0].clone() };
        let title = plain(dbj.get("title"));
        let next = json!({
            "token": token, "databaseId": database_id, "dbTitle": if title.is_empty() { "Notion".to_string() } else { title },
            "dbUrl": dbj.get("url"), "titleProp": title_prop, "dateProp": date_prop, "dateProps": date_props
        });
        set_kv(&app.db(), user.id, "notion", Some(&next))?;
        return Ok(send_json(200, public(&Some(next))));
    }
    if p == "/api/notion" && m == Method::DELETE {
        set_kv(&app.db(), user.id, "notion", None)?;
        return ok();
    }
    let Some(cfg) = cfg else { return Err(err(400, "Chưa kết nối Notion")) };
    let token = s(&cfg, "token");
    let database_id = s(&cfg, "databaseId");
    let date_prop = s(&cfg, "dateProp");

    if p == "/api/notion/events" && m == Method::GET {
        let from = req.query_param("from").unwrap_or_default();
        let to = req.query_param("to").unwrap_or_default();
        if !DATE_RE.is_match(&from) || !DATE_RE.is_match(&to) {
            return Err(err(400, "Khoảng ngày không hợp lệ"));
        }
        let mut items = vec![];
        let mut cursor: Option<Value> = None;
        for _ in 0..10 {
            let mut body = Map::new();
            body.insert("page_size".into(), json!(100));
            if let Some(c) = &cursor {
                body.insert("start_cursor".into(), c.clone());
            }
            body.insert("filter".into(), json!({ "and": [
                { "property": date_prop, "date": { "on_or_after": from } },
                { "property": date_prop, "date": { "on_or_before": to } }
            ] }));
            let body = Value::Object(body);
            let j = notion_call(app, &token, Method::POST, &format!("/databases/{database_id}/query"), Some(body)).await?;
            for pg in arr(j.get("results")) {
                let Some(d) = pg.get("properties").and_then(|p| p.get(&date_prop)).and_then(|p| p.get("date")) else { continue };
                if !truthy(d.get("start")) {
                    continue;
                }
                let tp = pg
                    .get("properties")
                    .and_then(Value::as_object)
                    .and_then(|o| o.values().find(|v| v.get("type") == Some(&json!("title"))));
                let title = plain(tp.and_then(|t| t.get("title")));
                items.push(json!({
                    "id": pg.get("id"), "title": if title.is_empty() { "(Không có tiêu đề)".to_string() } else { title },
                    "start": d.get("start"), "end": d.get("end"), "url": pg.get("url")
                }));
            }
            if !truthy(j.get("has_more")) {
                break;
            }
            cursor = j.get("next_cursor").cloned();
        }
        return Ok(send_json(200, json!({ "items": items })));
    }
    if p == "/api/notion/pages" && m == Method::POST {
        let b = req.json(100_000).await?;
        let title = slice16(&s(&b, "title"), 2000);
        let start = s(&b, "start");
        let end = s(&b, "end");
        if !ISO_RE.is_match(&start) || (!end.is_empty() && !ISO_RE.is_match(&end)) {
            return Err(err(400, "Ngày giờ không hợp lệ"));
        }
        let mut props = Map::new();
        props.insert(date_prop.clone(), json!({ "date": { "start": start, "end": if end.is_empty() { Value::Null } else { json!(end) } } }));
        let title_prop = s(&cfg, "titleProp");
        if !title_prop.is_empty() {
            props.insert(title_prop, json!({ "title": [{ "text": { "content": title } }] }));
        }
        let mut body = json!({ "parent": { "database_id": database_id }, "properties": props });
        let desc = s(&b, "desc");
        if !desc.is_empty() {
            body["children"] = json!([{ "object": "block", "type": "paragraph",
                "paragraph": { "rich_text": [{ "text": { "content": slice16(&desc, 2000) } }] } }]);
        }
        let pg = notion_call(app, &token, Method::POST, "/pages", Some(body)).await?;
        return Ok(send_json(200, json!({ "id": pg.get("id"), "url": pg.get("url") })));
    }
    Err(err(404, "Không tìm thấy"))
}

/* ------------------------------------------------------------------ HTTP entry point */

fn security_headers(res: &mut Response<Body>) {
    let h = res.headers_mut();
    h.insert("X-Content-Type-Options", HeaderValue::from_static("nosniff"));
    h.insert("X-Frame-Options", HeaderValue::from_static("DENY"));
    h.insert("Referrer-Policy", HeaderValue::from_static("strict-origin-when-cross-origin"));
}

fn text(code: u16, body: &'static str) -> Response<Body> {
    Response::builder().status(code).body(Body::from(body)).unwrap()
}

async fn handle(app: Ctx, req: Request<Body>) -> Response<Body> {
    let mut res = route(app, req).await;
    security_headers(&mut res);
    res
}

async fn route(app: Ctx, req: Request<Body>) -> Response<Body> {
    let raw_path = req.uri().path().to_string();
    let Ok(p) = percent_encoding::percent_decode_str(&raw_path).decode_utf8() else { return text(400, "") };
    let mut p = p.into_owned();

    if p.starts_with("/api/") {
        let peer = req.extensions().get::<ConnectInfo<SocketAddr>>().map(|c| c.0.ip().to_string()).unwrap_or_default();
        let (parts, body) = req.into_parts();
        // Only trust X-Forwarded-For when running behind your own reverse proxy (TRUST_PROXY=1); otherwise anyone could fake it.
        let ip = match parts.headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
            Some(xff) if app.cfg.trust_proxy && !xff.is_empty() => xff.rsplit(',').next().unwrap_or("").trim().to_string(),
            _ => peer,
        };
        let mut r = Req {
            method: parts.method,
            path: p,
            query: parts.uri.query().unwrap_or("").to_string(),
            headers: parts.headers,
            body: Some(body),
            ip,
        };
        return match api(&app, &mut r).await {
            Ok(res) => res,
            Err(e) => {
                let msg = if e.status == 500 { "Lỗi máy chủ".to_string() } else { e.msg };
                send_json(e.status, json!({ "error": msg }))
            }
        };
    }

    if p == "/" {
        p = "/index.html".into();
    }
    if p == "/favicon.ico" {
        p = "/favicon.svg".into();
    }
    if !PUBLIC.contains(&p.as_str()) {
        return text(404, "Not found");
    }
    let Ok(data) = read_file(app.cfg.root.join(&p[1..])).await else { return text(404, "Not found") };
    let ctype = match Path::new(&p).extension().and_then(|e| e.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        _ => "application/octet-stream",
    };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, ctype)
        .header(header::CACHE_CONTROL, "no-cache")
        .body(Body::from(data))
        .unwrap()
}

async fn read_file(p: PathBuf) -> std::io::Result<Vec<u8>> {
    tokio::task::spawn_blocking(move || std::fs::read(p)).await.unwrap()
}

/// Listen on every address (IPv4 and IPv6) unless HOST is set.
fn bind(host: Option<String>, port: u16) -> std::io::Result<std::net::TcpListener> {
    use socket2::{Domain, Socket, Type};
    if let Some(h) = host {
        let l = std::net::TcpListener::bind((h.as_str(), port))?;
        l.set_nonblocking(true)?;
        return Ok(l);
    }
    let dual = || -> std::io::Result<std::net::TcpListener> {
        let s = Socket::new(Domain::IPV6, Type::STREAM, None)?;
        s.set_only_v6(false)?;
        #[cfg(not(windows))]
        s.set_reuse_address(true)?;
        s.bind(&SocketAddr::from((std::net::Ipv6Addr::UNSPECIFIED, port)).into())?;
        s.listen(1024)?;
        s.set_nonblocking(true)?;
        Ok(s.into())
    };
    dual().or_else(|_| {
        let l = std::net::TcpListener::bind(("0.0.0.0", port))?;
        l.set_nonblocking(true)?;
        Ok(l)
    })
}

/* ------------------------------------------------------------------ command line: recover access
   lich reset-password <username> [--admin]
   Sets a new random password, unlocks the account (and makes it an admin with --admin), then exits. */
async fn reset_password(db: Connection, args: &[String]) -> i32 {
    let name = args.get(2).cloned().unwrap_or_default();
    let uid: Option<i64> = if name.is_empty() {
        None
    } else {
        db.query_row("SELECT id FROM users WHERE username = ?", [&name], |r| r.get(0)).optional().unwrap_or(None)
    };
    let Some(uid) = uid else {
        if name.is_empty() {
            eprintln!("Cách dùng: lich reset-password <tên đăng nhập> [--admin]");
        } else {
            eprintln!("Không có người dùng \"{name}\"");
        }
        return 1;
    };
    let pw = URL_SAFE_NO_PAD.encode(random_bytes(9));
    let hash = hash_password(pw.clone()).await;
    db.execute("UPDATE users SET pass_hash = ?, disabled = 0 WHERE id = ?", params![hash, uid]).unwrap();
    if args.iter().any(|a| a == "--admin") {
        db.execute("UPDATE users SET role = 'admin' WHERE id = ?", [uid]).unwrap();
    }
    db.execute("DELETE FROM sessions WHERE user_id = ?", [uid]).unwrap();
    println!("Mật khẩu mới của {name}: {pw}\nHãy đăng nhập rồi đổi mật khẩu trong \"Quản lý tài khoản\".");
    0
}

#[tokio::main]
async fn main() {
    let root = find_root();
    // Read settings from .env next to the app, if present (values already in the environment win).
    let _ = dotenvy::from_path(root.join(".env"));
    let env = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty());

    let data_dir = abs(env("DATA_DIR").map(PathBuf::from).unwrap_or_else(|| root.join("data")));
    let blog_dir = abs(env("BLOG_DIR").map(PathBuf::from).unwrap_or_else(|| root.join("blog")));
    let moments_dir = data_dir.join("moments");
    let db = open_db(&data_dir).unwrap_or_else(|e| {
        eprintln!("Không mở được cơ sở dữ liệu: {e}");
        std::process::exit(1);
    });

    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("reset-password") {
        std::process::exit(reset_password(db, &args).await);
    }

    std::fs::create_dir_all(&moments_dir).expect("không tạo được thư mục ảnh");
    let port: u16 = env("PORT").and_then(|p| p.parse().ok()).unwrap_or(5173);
    let cfg = Config {
        root: root.clone(),
        data_dir: data_dir.clone(),
        blog_dir,
        moments_dir,
        google_client_id: env("GOOGLE_CLIENT_ID").unwrap_or_default(),
        trust_proxy: env("TRUST_PROXY").as_deref() == Some("1"),
        cookie_secure: env("COOKIE_SECURE").as_deref() == Some("1"),
        notion_api: env("NOTION_API_URL").unwrap_or_else(|| "https://api.notion.com/v1".into()),
    };
    // Used when the username does not exist, so a failed login takes the same time either way.
    let dummy_hash = hash_password(URL_SAFE_NO_PAD.encode(random_bytes(12))).await;
    let app: Ctx = Arc::new(App {
        cfg,
        db: Mutex::new(db),
        failures: Mutex::new(HashMap::new()),
        blog_cache: Mutex::new(HashMap::new()),
        dummy_hash,
        http: reqwest::Client::new(),
    });

    // Remove expired sessions every hour.
    {
        let app = app.clone();
        tokio::spawn(async move {
            let mut t = tokio::time::interval(Duration::from_secs(3600));
            loop {
                t.tick().await;
                let _ = app.db().execute("DELETE FROM sessions WHERE expires_at < ?", [now_ms()]);
            }
        });
    }

    let listener = match bind(env("HOST"), port) {
        Ok(l) => tokio::net::TcpListener::from_std(l).unwrap(),
        Err(e) => {
            eprintln!("Không mở được cổng {port}: {e}");
            std::process::exit(1);
        }
    };
    let gid = !app.cfg.google_client_id.is_empty();
    let state = app.clone();
    let router = Router::new().fallback(move |req: Request<Body>| handle(state.clone(), req));

    println!("Calendar running at http://localhost:{port}");
    println!("Database: {}", app.cfg.data_dir.join("calendar.db").display());
    println!("Giao diện: {}", app.cfg.root.display());
    println!("Google Tasks: {}", if gid { "bật" } else { "tắt (chưa đặt GOOGLE_CLIENT_ID)" });

    axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>())
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await
        .unwrap();
}
