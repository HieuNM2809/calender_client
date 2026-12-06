//! Kiểm thử máy chủ: `cargo test`
//! Mỗi bài thử chạy một máy chủ thật trên cổng ngẫu nhiên với thư mục dữ liệu tạm.

use super::*;

/* ------------------------------------------------------------------ small helpers */

#[test]
fn password_hash_from_the_node_version_still_verifies() {
    // Made by the old Node server: crypto.scryptSync('mật-khẩu-thử 123', salt 00..0f, 64, { N: 16384, r: 8, p: 1 })
    let stored = "scrypt$AAECAwQFBgcICQoLDA0ODw==$x3wkkAFM+AIEGjVbtU5pBmJLwvzfWF+80PLXRr5sYLDxVXKS0IlxOw01COgyIqfGlLJ0bs91A91oO8V/afwvOQ==";
    let rt = tokio::runtime::Runtime::new().unwrap();
    assert!(rt.block_on(verify_password("mật-khẩu-thử 123".into(), stored.into())));
    assert!(!rt.block_on(verify_password("sai".into(), stored.into())));
    assert!(!rt.block_on(verify_password("x".into(), "md5$abc$def".into())));
    let h = rt.block_on(hash_password("abcdefgh".into()));
    assert!(h.starts_with("scrypt$"));
    assert!(rt.block_on(verify_password("abcdefgh".into(), h)));
}

#[test]
fn notion_database_id_is_read_from_links() {
    let id = "0123456789abcdef0123456789abcdef";
    let want = "01234567-89ab-cdef-0123-456789abcdef";
    assert_eq!(parse_db_id(&format!("https://www.notion.so/ws/Cong-viec-{id}?v=1")).unwrap(), want);
    assert_eq!(parse_db_id(id).unwrap(), want);
    assert_eq!(parse_db_id(want).unwrap(), want);
    assert!(parse_db_id("https://www.notion.so/ws/Cong-viec").is_err());
}

#[test]
fn javascript_style_helpers() {
    assert_eq!(slice16("Xin chào 👋 bạn", 10), "Xin chào ");
    assert_eq!(js_string(&json!(2)), "2");
    assert_eq!(js_string(&json!(true)), "true");
    assert_eq!(s(&json!({ "a": 0, "b": "x" }), "a"), "");
    assert_eq!(s(&json!({ "a": 0, "b": "x" }), "b"), "x");
    assert!(!truthy(Some(&json!(""))));
    assert!(truthy(Some(&json!([]))));
}

#[test]
fn blog_issue_is_cleaned() {
    let issue = clean_issue(
        "2026-12-06",
        &json!({
            "title": "  Tin  ",
            "items": [
                { "title": "A", "url": "javascript:alert(1)", "tags": ["x", "", 3] },
                { "title": "", "summary": "bị bỏ vì không có tiêu đề" },
                { "title": "B", "url": "https://example.com/a b", "category": "AI" }
            ]
        }),
    );
    assert_eq!(issue["title"], "Tin");
    let items = issue["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0]["url"], "");
    assert_eq!(items[0]["category"], "Khác");
    assert_eq!(items[0]["tags"], json!(["x"]));
    assert_eq!(items[1]["url"], "https://example.com/a%20b");
}

/* ------------------------------------------------------------------ end-to-end over HTTP */

struct TestServer {
    base: String,
    dir: PathBuf,
}
impl Drop for TestServer {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

async fn start_server() -> TestServer {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let dir = std::env::temp_dir().join(format!("lich-test-{}", URL_SAFE_NO_PAD.encode(random_bytes(6))));
    let data_dir = dir.join("data");
    let moments_dir = data_dir.join("moments");
    let db = open_db(&data_dir).unwrap();
    std::fs::create_dir_all(&moments_dir).unwrap();
    let app: Ctx = Arc::new(App {
        cfg: Config {
            root: root.clone(),
            data_dir,
            blog_dir: root.join("blog"),
            moments_dir,
            google_client_id: String::new(),
            trust_proxy: false,
            cookie_secure: false,
            notion_api: "http://127.0.0.1:9".into(),
        },
        db: Mutex::new(db),
        failures: Mutex::new(HashMap::new()),
        blog_cache: Mutex::new(HashMap::new()),
        dummy_hash: hash_password("dummy-dummy".into()).await,
        http: reqwest::Client::new(),
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let state = app.clone();
    let router = Router::new().fallback(move |req: Request<Body>| handle(state.clone(), req));
    tokio::spawn(async move {
        axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap();
    });
    TestServer { base: format!("http://{addr}"), dir }
}

/// A browser-like client: keeps the session cookie and sends the CSRF header.
struct Client {
    base: String,
    cookie: Mutex<String>,
    http: reqwest::Client,
}
impl Client {
    fn new(base: &str) -> Self {
        Client { base: base.into(), cookie: Mutex::new(String::new()), http: reqwest::Client::new() }
    }
    async fn call(&self, method: &str, path: &str, body: Option<Value>) -> (u16, Value) {
        let mut rb = self
            .http
            .request(method.parse().unwrap(), format!("{}{}", self.base, path))
            .header("X-Requested-With", "cal")
            .header("Cookie", self.cookie.lock().unwrap().clone());
        if let Some(b) = body {
            rb = rb.header("Content-Type", "application/json").body(b.to_string());
        }
        let r = rb.send().await.unwrap();
        if let Some(sc) = r.headers().get("set-cookie") {
            *self.cookie.lock().unwrap() = sc.to_str().unwrap().split(';').next().unwrap().to_string();
        }
        let status = r.status().as_u16();
        (status, r.json().await.unwrap_or(Value::Null))
    }
}

const PW_A: &str = "mat-khau-cua-anna";
const PW_B: &str = "mat-khau-cua-binh";

fn tiny_jpeg() -> String {
    let mut b = vec![0xff, 0xd8, 0xff, 0xe0];
    b.extend(std::iter::repeat(1u8).take(300));
    format!("data:image/jpeg;base64,{}", STANDARD.encode(b))
}

#[tokio::test]
async fn accounts_and_data() {
    let srv = start_server().await;
    let a = Client::new(&srv.base);
    let anon = Client::new(&srv.base);

    let (_, st) = anon.call("GET", "/api/auth/status", None).await;
    assert_eq!(st["hasUsers"], false);
    assert_eq!(st["allowSignup"], true);

    // CSRF header is required for every change
    let r = reqwest::Client::new()
        .post(format!("{}/api/auth/register", srv.base))
        .body(json!({ "username": "anna", "password": PW_A }).to_string())
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 403);

    assert_eq!(a.call("POST", "/api/auth/register", Some(json!({ "username": "a b", "password": PW_A }))).await.0, 400);
    assert_eq!(a.call("POST", "/api/auth/register", Some(json!({ "username": "anna", "password": "short" }))).await.0, 400);
    assert_eq!(a.call("POST", "/api/auth/register", Some(json!({ "username": "anna", "password": PW_A, "name": " Anna " }))).await.0, 200);
    let (_, st) = a.call("GET", "/api/auth/status", None).await;
    assert_eq!(st["user"]["role"], "admin");
    assert_eq!(st["user"]["name"], "Anna");

    // sign-up is closed after the first account
    assert_eq!(anon.call("POST", "/api/auth/register", Some(json!({ "username": "binh", "password": PW_B }))).await.0, 403);

    // data round trip keeps the client's JSON as is
    assert_eq!(a.call("GET", "/api/data", None).await.1, json!({ "data": null }));
    let data = json!({
        "events": [{ "id": "e1", "title": "Họp", "start": "2026-12-06T09:00", "allDay": false, "z": 1, "a": 2 }],
        "cals": [{ "id": "c1", "name": "Cá nhân" }],
        "settings": { "weekStart": 1 },
        "notes": "ghi chú"
    });
    assert_eq!(a.call("PUT", "/api/data", Some(data.clone())).await.0, 200);
    assert_eq!(a.call("GET", "/api/data", None).await.1["data"], data);
    assert_eq!(a.call("PUT", "/api/data", Some(json!({ "events": "x" }))).await.0, 400);
    assert_eq!(anon.call("GET", "/api/data", None).await.0, 401);

    // admin creates a user; that user sees only their own data and no admin pages
    assert_eq!(a.call("POST", "/api/admin/users", Some(json!({ "username": "binh", "password": PW_B }))).await.0, 200);
    assert_eq!(a.call("POST", "/api/admin/users", Some(json!({ "username": "BINH", "password": PW_B }))).await.0, 409);
    let b = Client::new(&srv.base);
    assert_eq!(b.call("POST", "/api/auth/login", Some(json!({ "username": "binh", "password": "wrong-wrong" }))).await.0, 401);
    assert_eq!(b.call("POST", "/api/auth/login", Some(json!({ "username": "binh", "password": PW_B }))).await.0, 200);
    assert_eq!(b.call("GET", "/api/data", None).await.1, json!({ "data": null }));
    assert_eq!(b.call("GET", "/api/admin/users", None).await.0, 403);

    // locking signs the user out
    let (_, users) = a.call("GET", "/api/admin/users", None).await;
    let binh = users["users"].as_array().unwrap().iter().find(|u| u["username"] == "binh").unwrap()["id"].as_i64().unwrap();
    assert_eq!(a.call("PATCH", &format!("/api/admin/users/{binh}"), Some(json!({ "disabled": true }))).await.0, 200);
    assert_eq!(b.call("GET", "/api/data", None).await.0, 401);
    assert_eq!(b.call("POST", "/api/auth/login", Some(json!({ "username": "binh", "password": PW_B }))).await.0, 403);

    // an admin cannot lock or delete themselves
    let me = st["user"]["id"].as_i64().unwrap();
    assert_eq!(a.call("PATCH", &format!("/api/admin/users/{me}"), Some(json!({ "disabled": true }))).await.0, 400);
    assert_eq!(a.call("DELETE", &format!("/api/admin/users/{me}"), None).await.0, 400);

    // password change signs out the other sessions
    let a2 = Client::new(&srv.base);
    assert_eq!(a2.call("POST", "/api/auth/login", Some(json!({ "username": "anna", "password": PW_A }))).await.0, 200);
    assert_eq!(a.call("POST", "/api/auth/password", Some(json!({ "current": PW_A, "next": "mat-khau-moi-1" }))).await.0, 200);
    assert_eq!(a2.call("GET", "/api/data", None).await.0, 401);
    assert_eq!(a.call("GET", "/api/data", None).await.0, 200);

    // logout
    assert_eq!(a.call("POST", "/api/auth/logout", None).await.0, 200);
    assert_eq!(a.call("GET", "/api/data", None).await.0, 401);
}

#[tokio::test]
async fn moments_are_shared_with_friends_only() {
    let srv = start_server().await;
    let a = Client::new(&srv.base);
    a.call("POST", "/api/auth/register", Some(json!({ "username": "anna", "password": PW_A }))).await;
    a.call("POST", "/api/admin/users", Some(json!({ "username": "binh", "password": PW_B, "name": "Bình" }))).await;
    let b = Client::new(&srv.base);
    b.call("POST", "/api/auth/login", Some(json!({ "username": "binh", "password": PW_B }))).await;

    let (st, mo) = a.call("POST", "/api/moments", Some(json!({ "image": tiny_jpeg(), "caption": "  Xin chào  " }))).await;
    assert_eq!(st, 200);
    let id = mo["id"].as_str().unwrap().to_string();
    assert_eq!(id.len(), 16);
    assert_eq!(a.call("POST", "/api/moments", Some(json!({ "image": "data:image/png;base64,AAAA" }))).await.0, 400);

    let photo = format!("/api/moments/{id}/photo");
    let r = reqwest::Client::new().get(format!("{}{photo}", srv.base)).header("Cookie", a.cookie.lock().unwrap().clone()).send().await.unwrap();
    assert_eq!(r.status(), 200);
    assert_eq!(r.headers()["cache-control"], "private, no-store");

    // not friends yet
    assert_eq!(b.call("GET", &photo, None).await.0, 404);
    assert_eq!(b.call("GET", "/api/moments", None).await.1["moments"], json!([]));

    // friend request, then accept
    assert_eq!(a.call("POST", "/api/friends", Some(json!({ "username": "@binh" }))).await.1["status"], "pending");
    let (_, f) = b.call("GET", "/api/friends", None).await;
    let anna_id = f["incoming"][0]["id"].as_i64().unwrap();
    assert_eq!(b.call("GET", &photo, None).await.0, 404);
    assert_eq!(b.call("POST", &format!("/api/friends/{anna_id}/accept"), None).await.0, 200);

    let (_, feed) = b.call("GET", "/api/moments", None).await;
    assert_eq!(feed["moments"][0]["caption"], "Xin chào");
    assert_eq!(feed["moments"][0]["mine"], false);
    assert_eq!(b.call("GET", &photo, None).await.0, 200);
    assert_eq!(b.call("POST", &format!("/api/moments/{id}/react"), Some(json!({ "emoji": "🔥" }))).await.0, 200);
    assert_eq!(b.call("POST", &format!("/api/moments/{id}/react"), Some(json!({ "emoji": "💩" }))).await.0, 400);
    assert_eq!(a.call("GET", "/api/moments", None).await.1["moments"][0]["reactions"][0]["emoji"], "🔥");
    assert_eq!(b.call("DELETE", &format!("/api/moments/{id}"), None).await.0, 403);

    // unfriend: access is gone
    let (_, fa) = a.call("GET", "/api/friends", None).await;
    let binh = fa["friends"][0]["id"].as_i64().unwrap();
    assert_eq!(a.call("DELETE", &format!("/api/friends/{binh}"), None).await.0, 200);
    assert_eq!(b.call("GET", &photo, None).await.0, 404);

    // owner deletes: the file is gone too
    assert_eq!(a.call("DELETE", &format!("/api/moments/{id}"), None).await.0, 200);
    assert_eq!(a.call("GET", &photo, None).await.0, 404);
    assert!(!srv.dir.join("data").join("moments").join(format!("{id}.jpg")).exists());
}

#[tokio::test]
async fn static_files_and_blog() {
    let srv = start_server().await;
    let http = reqwest::Client::new();
    for (path, want) in [
        ("/", 200), ("/index.html", 200), ("/app.js", 200), ("/favicon.ico", 200),
        ("/src/main.rs", 404), ("/Cargo.toml", 404), ("/data/calendar.db", 404), ("/..%2fCargo.toml", 404),
    ] {
        let r = http.get(format!("{}{path}", srv.base)).send().await.unwrap();
        assert_eq!(r.status().as_u16(), want, "{path}");
        assert_eq!(r.headers()["x-content-type-options"], "nosniff");
    }
    let a = Client::new(&srv.base);
    assert_eq!(a.call("GET", "/api/blog", None).await.0, 401);
    a.call("POST", "/api/auth/register", Some(json!({ "username": "anna", "password": PW_A }))).await;
    let (st, list) = a.call("GET", "/api/blog", None).await;
    assert_eq!(st, 200);
    if let Some(first) = list["issues"].as_array().and_then(|v| v.first()) {
        let (st, issue) = a.call("GET", &format!("/api/blog/{}", first["id"].as_str().unwrap()), None).await;
        assert_eq!(st, 200);
        assert!(issue["items"].is_array());
    }
    assert_eq!(a.call("GET", "/api/blog/1999-01-01", None).await.0, 404);
}

#[tokio::test]
async fn login_is_throttled_after_ten_failures() {
    let srv = start_server().await;
    let a = Client::new(&srv.base);
    a.call("POST", "/api/auth/register", Some(json!({ "username": "anna", "password": PW_A }))).await;
    let t = Client::new(&srv.base);
    for i in 0..10 {
        assert_eq!(t.call("POST", "/api/auth/login", Some(json!({ "username": "anna", "password": format!("sai-{i}-sai") }))).await.0, 401);
    }
    assert_eq!(t.call("POST", "/api/auth/login", Some(json!({ "username": "anna", "password": PW_A }))).await.0, 429);
}
