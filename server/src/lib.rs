mod db;
mod orders;
pub mod print;
mod report;
mod shifts;
mod stock;

use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString, rand_core::OsRng};
use argon2::Argon2;
use axum::extract::{FromRequestParts, Query, State};
use axum::http::{StatusCode, Uri, header, request::Parts};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

pub struct App {
    db: Mutex<Connection>,
    sessions: Mutex<HashMap<String, i64>>,
    fails: Mutex<HashMap<i64, (u32, Instant)>>,
    dir: PathBuf,
}
type S = State<Arc<App>>;
type Res = Result<Json<Value>, Error>;

#[derive(Debug)]
pub struct Error(StatusCode, String);
fn bad(msg: impl Into<String>) -> Error {
    Error(StatusCode::BAD_REQUEST, msg.into())
}
fn conflict(msg: impl Into<String>) -> Error {
    Error(StatusCode::CONFLICT, msg.into())
}
fn forbidden(msg: impl Into<String>) -> Error {
    Error(StatusCode::FORBIDDEN, msg.into())
}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        if e.sqlite_error_code() == Some(rusqlite::ErrorCode::ConstraintViolation) {
            return conflict("Bunday yozuv allaqachon bor yoki bog'liq ma'lumot topilmadi");
        }
        eprintln!("SQLite xatosi: {e}");
        Error(StatusCode::INTERNAL_SERVER_ERROR, format!("Baza xatosi: {e}"))
    }
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error": self.1}))).into_response()
    }
}

impl App {
    fn db(&self) -> MutexGuard<'_, Connection> {
        // Panikadan keyin ham kassa ishlayveradi: tugallanmagan tranzaksiya rollback bo'ladi.
        self.db.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// PIN tekshiruvi; 5 ta xatodan keyin foydalanuvchi 60 soniyaga bloklanadi.
    fn check_pin(&self, uid: i64, pin: &str) -> Result<User, Error> {
        let mut fails = self.fails.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((n, at)) = fails.get(&uid) {
            if at.elapsed() > Duration::from_secs(60) {
                fails.remove(&uid);
            } else if *n >= 5 {
                return Err(Error(StatusCode::TOO_MANY_REQUESTS, "Ko'p xato PIN. 1 daqiqa kuting".into()));
            }
        }
        let found = self
            .db()
            .query_row(
                "SELECT id,name,CASE WHEN kitchen THEN 'kitchen' ELSE role END,pin_hash FROM users WHERE id=? AND active=1",
                [uid],
                |r| Ok((User { id: r.get(0)?, name: r.get(1)?, role: r.get(2)? }, r.get::<_, String>(3)?)),
            )
            .optional()?;
        if let Some((u, hash)) = found {
            let ok = PasswordHash::new(&hash)
                .is_ok_and(|h| Argon2::default().verify_password(pin.as_bytes(), &h).is_ok());
            if ok {
                fails.remove(&uid);
                return Ok(u);
            }
        }
        let e = fails.entry(uid).or_insert((0, Instant::now()));
        *e = (e.0 + 1, Instant::now());
        Err(forbidden("PIN noto'g'ri"))
    }

    fn login(&self, u: &User) -> Value {
        let token = uuid::Uuid::new_v4().to_string();
        self.sessions.lock().unwrap_or_else(|e| e.into_inner()).insert(token.clone(), u.id);
        json!({"token": token, "user": {"id": u.id, "name": u.name, "role": u.role}})
    }

    fn backup(&self) -> Result<String, Error> {
        let dir = self.dir.join("backups");
        let io = |e: std::io::Error| Error(StatusCode::INTERNAL_SERVER_ERROR, format!("Zaxira xatosi: {e}"));
        std::fs::create_dir_all(&dir).map_err(io)?;
        let name = format!("dandana-{}.db", chrono::Local::now().format("%Y-%m-%d_%H-%M-%S-%3f"));
        let path = dir.join(&name);
        self.db().execute("VACUUM INTO ?", [path.to_string_lossy()])?;
        // Oxirgi 60 ta nusxa saqlanadi.
        let mut old: Vec<_> = std::fs::read_dir(&dir)
            .map_err(io)?
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("dandana-"))
                    && p.extension().is_some_and(|x| x == "db")
            })
            .collect();
        old.sort();
        for p in old.iter().rev().skip(60) {
            let _ = std::fs::remove_file(p);
        }
        Ok(path.to_string_lossy().into_owned())
    }
}

fn hash_pin(pin: &str) -> Result<String, Error> {
    if !(4..=8).contains(&pin.len()) || !pin.bytes().all(|b| b.is_ascii_digit()) {
        return Err(bad("PIN 4-8 ta raqamdan iborat bo'lsin"));
    }
    Argon2::default()
        .hash_password(pin.as_bytes(), &SaltString::generate(&mut OsRng))
        .map(|h| h.to_string())
        .map_err(|e| bad(format!("PIN xatosi: {e}")))
}

fn text(s: &str, what: &str) -> Result<String, Error> {
    let s = s.trim();
    if s.is_empty() || s.chars().count() > 100 {
        return Err(bad(format!("{what}: 1-100 ta belgi kiriting")));
    }
    Ok(s.to_string())
}
fn sum(n: i64, what: &str) -> Result<i64, Error> {
    if !(0..=1_000_000_000).contains(&n) {
        return Err(bad(format!("{what}: summa noto'g'ri")));
    }
    Ok(n)
}

pub struct User {
    id: i64,
    name: String,
    role: String,
}
impl User {
    fn is_admin(&self) -> bool {
        self.role == "admin"
    }
}
fn token(p: &Parts) -> Option<&str> {
    p.headers.get(header::AUTHORIZATION)?.to_str().ok()?.strip_prefix("Bearer ")
}
/// Istalgan xodim, oshpaz ham. `User` esa oshpazni kassaga kiritmaydi.
pub struct Any;
impl FromRequestParts<Arc<App>> for Any {
    type Rejection = Error;
    async fn from_request_parts(p: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        session_user(p, app).map(|_| Any)
    }
}
impl FromRequestParts<Arc<App>> for User {
    type Rejection = Error;
    async fn from_request_parts(p: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        let u = session_user(p, app)?;
        if u.role == "kitchen" { Err(forbidden("Oshpaz uchun faqat oshxona ekrani ochiq")) } else { Ok(u) }
    }
}
fn session_user(p: &Parts, app: &Arc<App>) -> Result<User, Error> {
        let no = || Error(StatusCode::UNAUTHORIZED, "Qaytadan kiring".into());
        let id = {
            let s = app.sessions.lock().unwrap_or_else(|e| e.into_inner());
            *token(p).and_then(|t| s.get(t)).ok_or_else(no)?
        };
        // Rol har so'rovda bazadan olinadi: bloklangan xodim darhol chiqib ketadi.
        app.db()
            .query_row("SELECT id,name,CASE WHEN kitchen THEN 'kitchen' ELSE role END FROM users WHERE id=? AND active=1", [id], |r| {
                Ok(User { id: r.get(0)?, name: r.get(1)?, role: r.get(2)? })
            })
            .optional()?
            .ok_or_else(no)
}
pub struct Admin;
impl FromRequestParts<Arc<App>> for Admin {
    type Rejection = Error;
    async fn from_request_parts(p: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        if User::from_request_parts(p, app).await?.is_admin() {
            Ok(Admin)
        } else {
            Err(forbidden("Faqat administrator uchun"))
        }
    }
}

fn users_json(c: &Connection, all: bool) -> rusqlite::Result<Vec<Value>> {
    c.prepare("SELECT id,name,CASE WHEN kitchen THEN 'kitchen' ELSE role END,active FROM users WHERE active OR ? ORDER BY name")?
        .query_map([all], |r| {
            Ok(json!({"id": r.get::<_,i64>(0)?, "name": r.get::<_,String>(1)?,
                "role": r.get::<_,String>(2)?, "active": r.get::<_,bool>(3)?}))
        })?
        .collect()
}

async fn status(State(app): S) -> Res {
    let c = app.db();
    let users = users_json(&c, false)?;
    Ok(Json(json!({"needs_setup": users.is_empty(), "shop": db::setting(&c, "shop"), "users": users})))
}

#[derive(Deserialize)]
struct Setup {
    shop: String,
    name: String,
    pin: String,
    demo: bool,
}
async fn setup(State(app): S, Json(b): Json<Setup>) -> Res {
    let (shop, name, hash) = (text(&b.shop, "Oshxona nomi")?, text(&b.name, "Ism")?, hash_pin(&b.pin)?);
    let user = {
        let mut c = app.db();
        let tx = c.transaction()?;
        if tx.query_row("SELECT EXISTS(SELECT 1 FROM users)", [], |r| r.get(0))? {
            return Err(conflict("Dastur allaqachon sozlangan"));
        }
        tx.execute("INSERT INTO users(name,role,pin_hash) VALUES(?,'admin',?)", params![name, hash])?;
        let id = tx.last_insert_rowid();
        db::set_setting(&tx, "shop", &shop)?;
        db::set_setting(&tx, "footer", "Yoqimli ishtaha!")?;
        db::set_setting(&tx, "max_discount_pct", "10")?;
        if b.demo {
            db::demo_menu(&tx)?;
        }
        tx.commit()?;
        User { id, name, role: "admin".into() }
    };
    Ok(Json(app.login(&user)))
}

#[derive(Deserialize)]
struct Login {
    user_id: i64,
    pin: String,
}
async fn login(State(app): S, Json(b): Json<Login>) -> Res {
    let u = app.check_pin(b.user_id, &b.pin)?;
    Ok(Json(app.login(&u)))
}
async fn logout(State(app): S, h: axum::http::HeaderMap) -> Res {
    if let Some(t) = h.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")) {
        app.sessions.lock().unwrap_or_else(|e| e.into_inner()).remove(t);
    }
    Ok(Json(json!({})))
}

fn menu_json(c: &Connection, all: bool) -> rusqlite::Result<Value> {
    let mut mods: HashMap<i64, Vec<Value>> = HashMap::new();
    let mut st = c.prepare("SELECT group_id,id,name,price FROM modifiers ORDER BY id")?;
    let mut rows = st.query([])?;
    while let Some(r) = rows.next()? {
        mods.entry(r.get(0)?).or_default().push(
            json!({"id": r.get::<_,i64>(1)?, "name": r.get::<_,String>(2)?, "price": r.get::<_,i64>(3)?}),
        );
    }
    let mut groups: HashMap<i64, Vec<Value>> = HashMap::new();
    let mut st = c.prepare("SELECT product_id,id,name,min_sel,max_sel FROM modifier_groups ORDER BY id")?;
    let mut rows = st.query([])?;
    while let Some(r) = rows.next()? {
        let gid: i64 = r.get(1)?;
        groups.entry(r.get(0)?).or_default().push(json!({
            "id": gid, "name": r.get::<_,String>(2)?, "min": r.get::<_,i64>(3)?, "max": r.get::<_,i64>(4)?,
            "modifiers": mods.remove(&gid).unwrap_or_default()}));
    }
    let rec = stock::Recipes::load(c)?;
    let categories: Vec<Value> = c
        .prepare("SELECT id,name,sort,active FROM categories WHERE active OR ? ORDER BY sort,id")?
        .query_map([all], |r| {
            Ok(json!({"id": r.get::<_,i64>(0)?, "name": r.get::<_,String>(1)?, "sort": r.get::<_,i64>(2)?,
                "active": r.get::<_,bool>(3)?}))
        })?
        .collect::<Result<_, _>>()?;
    let products: Vec<Value> = c
        .prepare(
            "SELECT p.id,p.category_id,p.name,p.price,p.sort,p.active FROM products p
             JOIN categories c ON c.id=p.category_id WHERE (p.active AND c.active) OR ? ORDER BY p.sort,p.id",
        )?
        .query_map([all], |r| {
            let id: i64 = r.get(0)?;
            Ok(json!({"id": id, "category_id": r.get::<_,i64>(1)?, "name": r.get::<_,String>(2)?,
                "price": r.get::<_,i64>(3)?, "sort": r.get::<_,i64>(4)?, "active": r.get::<_,bool>(5)?,
                "groups": groups.remove(&id).unwrap_or_default(), "left": rec.left(id),
                "cost": if all { json!(rec.cost(&rec.usage(id))) } else { Value::Null },
                "combo": rec.combos.get(&id).into_iter().flatten()
                    .map(|(p, q, n)| json!({"product_id": p, "qty": q, "name": n})).collect::<Vec<_>>(),
                "recipe": if all { rec.own(id).iter().map(|(i, q)| json!({"ingredient_id": i, "qty": q})).collect::<Vec<_>>() } else { vec![] }}))
        })?
        .collect::<Result<_, _>>()?;
    Ok(json!({"categories": categories, "products": products}))
}
async fn menu(State(app): S, u: User) -> Res {
    let c = app.db();
    let mut m = menu_json(&c, false)?;
    m["couriers"] = json!(db::setting(&c, "couriers").split(',').map(str::trim).filter(|s| !s.is_empty()).collect::<Vec<_>>());
    m["delivery_fee"] = json!(db::setting(&c, "delivery_fee").parse::<i64>().unwrap_or(0));
    m["max_discount_pct"] = json!(if u.is_admin() { 100 } else { orders::discount_cap(&c) });
    Ok(Json(m))
}
async fn admin_menu(State(app): S, _: Admin) -> Res {
    Ok(Json(menu_json(&app.db(), true)?))
}

#[derive(Deserialize)]
struct Category {
    id: Option<i64>,
    name: String,
    sort: i64,
    active: bool,
}
async fn save_category(State(app): S, _: Admin, Json(b): Json<Category>) -> Res {
    let name = text(&b.name, "Nomi")?;
    let c = app.db();
    match b.id {
        Some(id) => {
            if c.execute("UPDATE categories SET name=?,sort=?,active=? WHERE id=?", params![name, b.sort, b.active, id])? == 0 {
                return Err(bad("Kategoriya topilmadi"));
            }
        }
        None => {
            c.execute("INSERT INTO categories(name,sort,active) VALUES(?,?,?)", params![name, b.sort, b.active])?;
        }
    }
    Ok(Json(json!({})))
}

#[derive(Deserialize)]
struct Modifier {
    name: String,
    price: i64,
}
#[derive(Deserialize)]
struct Group {
    name: String,
    min: i64,
    max: i64,
    modifiers: Vec<Modifier>,
}
#[derive(Deserialize)]
struct Product {
    id: Option<i64>,
    category_id: i64,
    name: String,
    price: i64,
    sort: i64,
    active: bool,
    groups: Vec<Group>,
    #[serde(default)]
    combo: Vec<ComboItem>,
    #[serde(default)]
    recipe: Vec<RecipeItem>,
    /// Yuborilmasa rasm o'zgarmaydi, bo'sh satr o'chiradi.
    image: Option<String>,
}
#[derive(Deserialize)]
struct ComboItem {
    product_id: i64,
    qty: i64,
}
#[derive(Deserialize)]
struct RecipeItem {
    ingredient_id: i64,
    qty: i64,
}
async fn images(State(app): S, _: User) -> Res {
    let c = app.db();
    let m: serde_json::Map<String, Value> = c
        .prepare("SELECT product_id,data FROM product_images")?
        .query_map([], |r| Ok((r.get::<_, i64>(0)?.to_string(), json!(r.get::<_, String>(1)?))))?
        .collect::<Result<_, _>>()?;
    Ok(Json(Value::Object(m)))
}
async fn save_product(State(app): S, _: Admin, Json(b): Json<Product>) -> Res {
    let (name, price) = (text(&b.name, "Nomi")?, sum(b.price, "Narx")?);
    let mut c = app.db();
    let tx = c.transaction()?;
    let id = match b.id {
        Some(id) => {
            if tx.execute(
                "UPDATE products SET category_id=?,name=?,price=?,sort=?,active=? WHERE id=?",
                params![b.category_id, name, price, b.sort, b.active, id],
            )? == 0
            {
                return Err(bad("Taom topilmadi"));
            }
            id
        }
        None => {
            tx.execute(
                "INSERT INTO products(category_id,name,price,sort,active) VALUES(?,?,?,?,?)",
                params![b.category_id, name, price, b.sort, b.active],
            )?;
            tx.last_insert_rowid()
        }
    };
    tx.execute("DELETE FROM modifier_groups WHERE product_id=?", [id])?;
    for g in &b.groups {
        let gname = text(&g.name, "Guruh nomi")?;
        if g.min < 0 || g.max < 1 || g.min > g.max || g.min > g.modifiers.len() as i64 {
            return Err(bad(format!("{gname}: tanlovlar soni (min/max) noto'g'ri")));
        }
        let mut mods = Vec::new();
        for m in &g.modifiers {
            mods.push((text(&m.name, "Variant nomi")?, sum(m.price, "Variant narxi")?));
        }
        let refs: Vec<_> = mods.iter().map(|(n, p)| (n.as_str(), *p)).collect();
        db::group(&tx, id, &gname, g.min, g.max, &refs)?;
    }
    tx.execute("DELETE FROM combo_items WHERE combo_id=?", [id])?;
    tx.execute("DELETE FROM recipes WHERE product_id=?", [id])?;
    if !b.combo.is_empty() && tx.query_row("SELECT EXISTS(SELECT 1 FROM combo_items WHERE product_id=?)", [id], |r| r.get(0))? {
        return Err(bad("Bu taom boshqa kombo tarkibida: uni komboga aylantirib bo'lmaydi"));
    }
    for i in &b.combo {
        let nested = tx.query_row("SELECT EXISTS(SELECT 1 FROM combo_items WHERE combo_id=?)", [i.product_id], |r| r.get::<_, bool>(0))?;
        if i.product_id == id || nested || !(1..=99).contains(&i.qty) {
            return Err(bad("Kombo tarkibi noto'g'ri: faqat oddiy taomlar, 1-99 tadan"));
        }
        tx.execute("INSERT INTO combo_items VALUES(?,?,?)", params![id, i.product_id, i.qty])?;
    }
    for i in &b.recipe {
        if !(1..=1_000_000).contains(&i.qty) {
            return Err(bad("Retsept miqdori noto'g'ri"));
        }
        tx.execute("INSERT INTO recipes VALUES(?,?,?)", params![id, i.ingredient_id, i.qty])?;
    }
    if let Some(img) = &b.image {
        tx.execute("DELETE FROM product_images WHERE product_id=?", [id])?;
        if !img.is_empty() {
            if !img.starts_with("data:image/") || img.len() > 150_000 {
                return Err(bad("Rasm juda katta yoki formati noto'g'ri"));
            }
            tx.execute("INSERT INTO product_images VALUES(?,?)", params![id, img])?;
        }
    }
    tx.commit()?;
    Ok(Json(json!({"id": id})))
}

async fn users(State(app): S, _: Admin) -> Res {
    Ok(Json(json!(users_json(&app.db(), true)?)))
}
#[derive(Deserialize)]
struct SaveUser {
    id: Option<i64>,
    name: String,
    role: String,
    #[serde(default)]
    pin: String,
    active: bool,
}
async fn save_user(State(app): S, _: Admin, Json(b): Json<SaveUser>) -> Res {
    let name = text(&b.name, "Ism")?;
    if !["admin", "cashier", "kitchen"].contains(&b.role.as_str()) {
        return Err(bad("Rol noto'g'ri"));
    }
    let kitchen = b.role == "kitchen";
    let role = if kitchen { "cashier" } else { b.role.as_str() };
    let hash = if b.pin.is_empty() && b.id.is_some() { None } else { Some(hash_pin(&b.pin)?) };
    let mut c = app.db();
    let tx = c.transaction()?;
    match b.id {
        Some(id) => {
            if tx.execute(
                "UPDATE users SET name=?,role=?,kitchen=?,active=?,pin_hash=COALESCE(?,pin_hash) WHERE id=?",
                params![name, role, kitchen, b.active, hash, id],
            )? == 0
            {
                return Err(bad("Xodim topilmadi"));
            }
        }
        None => {
            tx.execute(
                "INSERT INTO users(name,role,kitchen,pin_hash,active) VALUES(?,?,?,?,?)",
                params![name, role, kitchen, hash, b.active],
            )?;
        }
    }
    if !tx.query_row("SELECT EXISTS(SELECT 1 FROM users WHERE role='admin' AND active)", [], |r| r.get(0))? {
        return Err(bad("Kamida bitta faol administrator qolishi kerak"));
    }
    tx.commit()?;
    Ok(Json(json!({})))
}

const KEYS: [&str; 8] =
    ["shop", "footer", "printer", "kitchen_printer", "max_discount_pct", "couriers", "delivery_fee", "lan"];
async fn settings(State(app): S, _: Admin) -> Res {
    let c = app.db();
    let mut m: serde_json::Map<_, _> = KEYS.iter().map(|k| (k.to_string(), json!(db::setting(&c, k)))).collect();
    // Yo'nalishni aniqlash uchun; paket yuborilmaydi.
    let ip = std::net::UdpSocket::bind("0.0.0.0:0")
        .and_then(|s| s.connect("10.255.255.255:1").and_then(|_| s.local_addr()))
        .map(|a| a.ip().to_string());
    m.insert("ip".into(), json!(ip.unwrap_or_default()));
    Ok(Json(Value::Object(m)))
}
async fn save_settings(State(app): S, _: Admin, Json(b): Json<HashMap<String, String>>) -> Res {
    if let Some(p) = b.get("max_discount_pct") {
        if !p.parse::<i64>().is_ok_and(|n| (0..=100).contains(&n)) {
            return Err(bad("Chegirma cheki 0-100 oralig'ida bo'lsin"));
        }
    }
    if let Some(p) = b.get("delivery_fee") {
        sum(if p.is_empty() { 0 } else { p.parse().unwrap_or(-1) }, "Yetkazish narxi")?;
    }
    if let Some(s) = b.get("shop") {
        text(s, "Oshxona nomi")?;
    }
    let mut c = app.db();
    let tx = c.transaction()?;
    for k in KEYS {
        if let Some(v) = b.get(k) {
            db::set_setting(&tx, k, v.trim())?;
        }
    }
    tx.commit()?;
    Ok(Json(json!({})))
}
#[derive(Deserialize)]
struct TestPrint {
    addr: String,
}
async fn test_print(_: Admin, Json(b): Json<TestPrint>) -> Res {
    let data = b"\x1b@Dandana POS: printer ishlayapti\n\n\n\n\x1dV\x42\x00";
    tokio::task::spawn_blocking(move || print::send(b.addr.trim(), data))
        .await
        .map_err(|e| bad(e.to_string()))?
        .map_err(bad)?;
    Ok(Json(json!({})))
}
async fn backup(State(app): S, _: Admin) -> Res {
    Ok(Json(json!({"path": app.backup()?})))
}

#[derive(rust_embed::RustEmbed)]
#[folder = "../web/dist"]
struct Web;
async fn assets(uri: Uri) -> Response {
    let p = uri.path().trim_start_matches('/');
    if p.starts_with("api/") {
        return Error(StatusCode::NOT_FOUND, "Topilmadi".into()).into_response();
    }
    let p = if p.is_empty() { "index.html" } else { p };
    match Web::get(p) {
        Some(f) => {
            let mime = match p.rsplit('.').next().unwrap_or("") {
                "html" => "text/html; charset=utf-8",
                "js" => "text/javascript",
                "css" => "text/css",
                "svg" => "image/svg+xml",
                _ => "application/octet-stream",
            };
            // Yangilanishdan keyin eski index.html keshda qolmasin.
            ([(header::CONTENT_TYPE, mime), (header::CACHE_CONTROL, "no-cache")], f.data).into_response()
        }
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

pub fn router(dir: &Path) -> Result<Router, Box<dyn std::error::Error + Send + Sync>> {
    std::fs::create_dir_all(dir)?;
    let app = Arc::new(App {
        db: Mutex::new(db::open(&dir.join("dandana.db"))?),
        sessions: Default::default(),
        fails: Default::default(),
        dir: dir.to_path_buf(),
    });
    Ok(Router::new()
        .route("/api/status", get(status))
        .route("/api/setup", post(setup))
        .route("/api/login", post(login))
        .route("/api/logout", post(logout))
        .route("/api/menu", get(menu))
        .route("/api/shift", get(shifts::current))
        .route("/api/shift/open", post(shifts::open))
        .route("/api/shift/close", post(shifts::close))
        .route("/api/shift/cash", post(shifts::cash_move))
        .route("/api/orders", get(orders::list).post(orders::create))
        .route("/api/orders/{id}/refund", post(orders::refund))
        .route("/api/orders/{id}/print", post(orders::reprint))
        .route("/api/admin/menu", get(admin_menu))
        .route("/api/admin/category", post(save_category))
        .route("/api/admin/product", post(save_product))
        .route("/api/admin/users", get(users).post(save_user))
        .route("/api/admin/settings", get(settings).post(save_settings))
        .route("/api/admin/test-print", post(test_print))
        .route("/api/admin/backup", post(backup))
        .route("/api/admin/report", get(report::report))
        .route("/api/admin/stock", get(stock::ingredients).post(stock::stock_move))
        .route("/api/admin/ingredient", post(stock::save_ingredient))
        .route("/api/admin/expenses", get(stock::expenses).post(stock::add_expense))
        .route("/api/admin/expense-delete", post(stock::delete_expense))
        .route("/api/customers", get(stock::customers))
        .route("/api/images", get(images))
        .route("/api/kitchen", get(orders::kitchen))
        .route("/api/orders/{id}/status", post(orders::set_status))
        .fallback(assets)
        .with_state(app))
}

pub fn data_dir() -> PathBuf {
    if let Ok(d) = std::env::var("DANDANA_DATA") {
        return d.into();
    }
    let base = std::env::var_os("LOCALAPPDATA")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_default();
    base.join("DandanaPOS3")
}

/// Odatda faqat shu kompyuter; sozlamada yoqilsa mahalliy tarmoq ham (oshxona plansheti uchun).
pub fn listen(dir: &Path, port: u16) -> std::io::Result<std::net::TcpListener> {
    let lan = Connection::open(dir.join("dandana.db")).is_ok_and(|c| db::setting(&c, "lan") == "1");
    let l = std::net::TcpListener::bind((if lan { "0.0.0.0" } else { "127.0.0.1" }, port))?;
    l.set_nonblocking(true)?;
    Ok(l)
}
pub async fn serve(l: std::net::TcpListener, app: Router) -> std::io::Result<()> {
    axum::serve(tokio::net::TcpListener::from_std(l)?, app).await
}
