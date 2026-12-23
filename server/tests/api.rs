use axum::body::Body;
use axum::http::Request;
use axum::Router;
use serde_json::{Value, json};
use std::io::Read;
use tower::ServiceExt;

struct T {
    app: Router,
    dir: std::path::PathBuf,
    token: String,
}
impl T {
    async fn new(name: &str) -> T {
        let dir = std::env::temp_dir().join(format!("dandana-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut t = T { app: dandana_server::router(&dir).unwrap(), dir, token: String::new() };
        let (s, r) = t.post("setup", json!({"shop":"Test","name":"Ali","pin":"1234","demo":true})).await;
        assert_eq!(s, 200, "{r}");
        t.token = r["token"].as_str().unwrap().into();
        t
    }
    async fn call(&self, method: &str, path: &str, body: Value) -> (u16, Value) {
        let r = Request::builder()
            .method(method)
            .uri(format!("/api/{path}"))
            .header("authorization", format!("Bearer {}", self.token))
            .header("content-type", "application/json")
            .body(Body::from(body.to_string()))
            .unwrap();
        let r = self.app.clone().oneshot(r).await.unwrap();
        let s = r.status().as_u16();
        let b = axum::body::to_bytes(r.into_body(), usize::MAX).await.unwrap();
        (s, serde_json::from_slice(&b).unwrap_or(Value::Null))
    }
    async fn post(&self, p: &str, b: Value) -> (u16, Value) {
        self.call("POST", p, b).await
    }
    async fn get(&self, p: &str) -> Value {
        let (s, v) = self.call("GET", p, Value::Null).await;
        assert_eq!(s, 200, "{v}");
        v
    }
    async fn cashier(&mut self) -> String {
        let (s, r) =
            self.post("admin/users", json!({"name":"Vali","role":"cashier","pin":"5678","active":true})).await;
        assert_eq!(s, 200, "{r}");
        let (_, r) = self.post("login", json!({"user_id":2,"pin":"5678"})).await;
        std::mem::replace(&mut self.token, r["token"].as_str().unwrap().into())
    }
}
impl Drop for T {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}
fn order(n: u32, items: Value, discount: i64, total: i64, card: i64, given: i64) -> Value {
    json!({"uuid": format!("00000000-0000-4000-8000-{n:012}"), "kind":"hall", "items":items,
        "discount":discount, "total":total, "card":card, "qr":0, "cash_given":given})
}

#[tokio::test]
async fn full_shift() {
    let t = T::new("shift").await;
    let burger = json!([{"product_id":1,"qty":2}]);
    assert_eq!(t.post("orders", order(1, burger.clone(), 0, 56000, 0, 56000)).await.0, 409, "smena yopiq");
    assert_eq!(t.post("shift/open", json!({"cash":100000})).await.0, 200);
    assert_eq!(t.post("shift/open", json!({"cash":1})).await.0, 409);

    // aralash to'lov: 20 000 karta, qolgani naqd, qaytim bilan
    let (s, o) = t.post("orders", order(1, burger.clone(), 0, 56000, 20000, 50000)).await;
    assert_eq!((s, &o["number"], &o["cash"]), (200, &json!(1), &json!(36000)), "{o}");
    // takroriy so'rov yangi chek yaratmaydi
    let (_, again) = t.post("orders", order(1, burger.clone(), 0, 56000, 20000, 50000)).await;
    assert_eq!(again["id"], o["id"]);
    let changed = json!([{"product_id":1,"qty":3}]);
    assert_eq!(t.post("orders", order(1, changed, 0, 84000, 0, 84000)).await.0, 409, "to'langan savat o'zgargan");
    assert_eq!(t.post("orders", order(2, burger.clone(), 0, 55000, 0, 60000)).await.0, 409, "summa mos emas");
    assert_eq!(t.post("orders", order(2, burger.clone(), 0, 56000, 0, 50000)).await.0, 400, "pul yetmaydi");
    assert_eq!(t.post("orders", order(2, burger.clone(), 0, 56000, 57000, 0)).await.0, 400);
    let (s, o2) = t.post("orders", order(2, burger, 0, 56000, 0, 56000)).await;
    assert_eq!((s, &o2["number"]), (200, &json!(2)));

    assert_eq!(t.post(&format!("orders/{}/refund", o2["id"]), json!({"reason":"xato"})).await.0, 200);
    assert_eq!(t.post(&format!("orders/{}/refund", o2["id"]), json!({"reason":"xato"})).await.0, 409);
    assert_eq!(t.post("shift/cash", json!({"amount":-10000,"note":"non"})).await.0, 200);

    let (s, z) = t.post("shift/close", json!({"cash":125000})).await;
    assert_eq!(s, 200);
    assert_eq!(z["expected_cash"], 126000); // 100000 + 36000 + 56000 - 56000 - 10000
    assert_eq!(z["difference"], -1000);
    assert!(z.get("warning").is_none(), "{z}");
    assert_eq!(std::fs::read_dir(t.dir.join("backups")).unwrap().count(), 1);

    let d = &o["created_at"].as_str().unwrap()[..10];
    let r = t.get(&format!("admin/report?from={d}&to={d}")).await;
    assert_eq!((&r["sales"]["total"], &r["refunds"]["total"]), (&json!(112000), &json!(56000)));
    assert_eq!(r["products"][0]["qty"], 2);
}

#[tokio::test]
async fn modifiers_and_history() {
    let t = T::new("mods").await;
    t.post("shift/open", json!({"cash":0})).await;
    let m = t.get("menu").await;
    let p = m["products"].as_array().unwrap().iter().find(|p| p["name"] == "Lavash tovuq").unwrap().clone();
    let big = &p["groups"][0]["modifiers"][1]["id"];
    let cheese = &p["groups"][1]["modifiers"][0]["id"];
    let item = |mods: Value| json!([{"product_id":p["id"],"qty":1,"modifiers":mods}]);
    assert_eq!(t.post("orders", order(1, item(json!([])), 0, 30000, 0, 30000)).await.0, 409, "o'lcham majburiy");
    assert_eq!(t.post("orders", order(1, item(json!([big, 9999])), 0, 38000, 0, 38000)).await.0, 409);
    let (s, o) = t.post("orders", order(1, item(json!([big, cheese])), 0, 43000, 0, 43000)).await;
    assert_eq!((s, &o["total"]), (200, &json!(43000)), "{o}");
    // menyu o'zgarsa eski chek o'zgarmaydi
    let mut p2 = p.clone();
    p2["price"] = json!(99000);
    p2["groups"] = json!([]);
    assert_eq!(t.post("admin/product", p2).await.0, 200);
    let l = t.get("orders").await;
    assert_eq!((&l[0]["total"], &l[0]["items"][0]["mods"][1]["name"]), (&json!(43000), &json!("Pishloq")));
}

#[tokio::test]
async fn permissions() {
    let mut t = T::new("perm").await;
    t.cashier().await;
    let items = json!([{"product_id":1,"qty":1}]);
    assert_eq!(t.post("shift/open", json!({"cash":500})).await.0, 200);
    assert!(t.get("shift").await.get("expected_cash").is_none());
    assert_eq!(t.call("GET", "admin/users", Value::Null).await.0, 403);
    assert_eq!(t.post("admin/backup", json!({})).await.0, 403);
    assert_eq!(t.post("orders", order(1, items.clone(), 2801, 25199, 0, 28000)).await.0, 403, "10% dan ortiq");
    let (s, o) = t.post("orders", order(1, items, 2800, 25200, 0, 28000)).await;
    assert_eq!(s, 200, "{o}");
    let path = format!("orders/{}/refund", o["id"]);
    assert_eq!(t.post(&path, json!({"reason":"x"})).await.0, 403);
    assert_eq!(t.post(&path, json!({"reason":"x","admin_id":2,"admin_pin":"5678"})).await.0, 403);
    assert_eq!(t.post(&path, json!({"reason":"x","admin_id":1,"admin_pin":"1234"})).await.0, 200);
    for _ in 0..5 {
        assert_eq!(t.post("login", json!({"user_id":1,"pin":"0000"})).await.0, 403);
    }
    assert_eq!(t.post("login", json!({"user_id":1,"pin":"1234"})).await.0, 429);
    t.token.clear();
    assert_eq!(t.call("GET", "menu", Value::Null).await.0, 401);
    assert_eq!(t.post("setup", json!({"shop":"X","name":"X","pin":"1111","demo":false})).await.0, 409);
}

#[tokio::test]
async fn last_admin_stays() {
    let t = T::new("admin").await;
    let b = json!({"id":1,"name":"Ali","role":"cashier","active":true});
    assert_eq!(t.post("admin/users", b).await.0, 400);
    assert_eq!(t.get("admin/users").await[0]["role"], "admin");
}

#[tokio::test]
async fn printing() {
    let t = T::new("print").await;
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = l.local_addr().unwrap().to_string();
    let h = std::thread::spawn(move || {
        let mut b = Vec::new();
        l.accept().unwrap().0.read_to_end(&mut b).unwrap();
        b
    });
    t.post("admin/settings", json!({"printer": addr})).await;
    t.post("shift/open", json!({"cash":0})).await;
    let items = json!([{"product_id":1,"qty":1}]);
    let (_, o) = t.post("orders", order(1, items.clone(), 0, 28000, 0, 30000)).await;
    assert_eq!(o["print_errors"], json!([]));
    let b = h.join().unwrap();
    let s = String::from_utf8_lossy(&b);
    assert!(s.contains("Gamburger") && s.contains("28 000 so'm") && s.contains("Qaytim"), "{s}");
    assert!(b.ends_with(b"\x1bp\x00\x19\xfa"), "pul qutisi ochilishi kerak");
    // printer o'chiq bo'lsa ham sotuv saqlanadi
    let (s, o) = t.post("orders", order(2, items, 0, 28000, 0, 28000)).await;
    assert_eq!((s, o["print_errors"].as_array().unwrap().len()), (200, 1));
}

#[tokio::test]
async fn stock_combo_profit() {
    let t = T::new("stock").await;
    t.post("shift/open", json!({"cash":500000})).await;
    for (n, u) in [("Go'sht", "kg"), ("Bulochka", "dona")] {
        assert_eq!(t.post("admin/ingredient", json!({"name":n,"unit":u,"min_stock":1000})).await.0, 200);
    }
    let mv = |id: i64, kind: &str, qty: i64, total: i64| json!({"ingredient_id":id,"kind":kind,"qty":qty,"total":total,"from_cash":kind=="purchase"});
    assert_eq!(t.post("admin/stock", mv(1, "purchase", 1000, 80000)).await.0, 200);
    assert_eq!(t.post("admin/stock", mv(1, "purchase", 1000, 100000)).await.0, 200);
    assert_eq!(t.post("admin/stock", mv(2, "purchase", 10000, 20000)).await.0, 200);
    let s = t.get("admin/stock").await;
    let find = |s: &Value, n: &str| s["ingredients"].as_array().unwrap().iter().find(|x| x["name"] == n).unwrap().clone();
    assert_eq!((&find(&s, "Go'sht")["cost"], &find(&s, "Bulochka")["cost"]), (&json!(90000), &json!(2000)));
    // gamburger: 100 g go'sht + 1 bulochka = 11 000 tannarx
    let burger = json!({"id":1,"category_id":1,"name":"Gamburger","price":28000,"sort":0,"active":true,"groups":[],
        "recipe":[{"ingredient_id":1,"qty":100},{"ingredient_id":2,"qty":1000}],"image":"data:image/png;base64,AA"});
    let (st, r) = t.post("admin/product", burger).await;
    assert_eq!(st, 200, "{r}");
    let (st, r) = t.post("admin/product", json!({"category_id":1,"name":"Kombo","price":50000,"sort":9,"active":true,"groups":[],
        "combo":[{"product_id":1,"qty":2}]})).await;
    assert_eq!(st, 200, "{r}");
    let kombo = r["id"].as_i64().unwrap();
    let nested = json!({"category_id":1,"name":"X","price":1,"sort":9,"active":true,"groups":[],"combo":[{"product_id":kombo,"qty":1}]});
    assert_eq!(t.post("admin/product", nested).await.0, 400);
    let m = t.get("menu").await;
    let left = |n: &str| m["products"].as_array().unwrap().iter().find(|p| p["name"] == n).unwrap()["left"].clone();
    assert_eq!((left("Gamburger"), left("Kombo"), left("Choy")), (json!(10), json!(5), Value::Null));
    assert_eq!(t.get("images").await["1"], "data:image/png;base64,AA");
    let (_, o) = t.post("orders", order(1, json!([{"product_id":kombo,"qty":1}]), 0, 50000, 0, 50000)).await;
    assert_eq!(o["items"][0]["mods"][0]["name"], "2 x Gamburger");
    let (_, o2) = t.post("orders", order(2, json!([{"product_id":1,"qty":1}]), 0, 28000, 0, 28000)).await;
    let s = t.get("admin/stock").await;
    assert_eq!((&find(&s, "Go'sht")["stock"], &find(&s, "Bulochka")["stock"]), (&json!(1700), &json!(7000)));
    t.post(&format!("orders/{}/refund", o2["id"]), json!({"reason":"x","restock":true})).await;
    assert_eq!(find(&t.get("admin/stock").await, "Go'sht")["stock"], 1800);
    assert_eq!(t.post("admin/stock", mv(1, "count", 1700, 0)).await.0, 200);
    let d = o["created_at"].as_str().unwrap()[..10].to_string();
    assert_eq!(t.post("admin/expenses", json!({"day":d,"category":"Ijara","amount":5000})).await.0, 200);
    t.post("shift/cash", json!({"amount":-1000,"note":"taksi","category":"Transport"})).await;
    let r = t.get(&format!("admin/report?from={d}&to={d}")).await;
    // 50000 - 22000 tannarx - 9000 kamomad - 6000 xarajat; masalliq xaridi alohida
    assert_eq!((&r["cost"], &r["loss"], &r["spent"], &r["profit"]), (&json!(22000), &json!(9000), &json!(6000), &json!(13000)), "{r}");
    assert_eq!(t.get("shift").await["expected_cash"], 500000 - 200000 + 50000 - 1000);
}

#[tokio::test]
async fn delivery_and_kitchen() {
    let mut t = T::new("kds").await;
    t.post("shift/open", json!({"cash":0})).await;
    let mut o = order(1, json!([{"product_id":1,"qty":1}]), 0, 38000, 0, 38000);
    o["kind"] = json!("delivery");
    o["delivery_fee"] = json!(10000);
    assert_eq!(t.post("orders", o.clone()).await.0, 400, "telefon kerak");
    o["customer"] = json!({"phone":"90 123-45-67","name":"Olim","address":"Chilonzor 5"});
    let (s, r) = t.post("orders", o).await;
    assert_eq!((s, &r["phone"], &r["total"], &r["status"]), (200, &json!("998901234567"), &json!(38000), &json!("new")), "{r}");
    let c = t.get("customers?q=olim").await;
    assert_eq!((&c[0]["count"], &c[0]["total"]), (&json!(1), &json!(38000)));
    assert_eq!(t.post("admin/users", json!({"name":"Oshpaz","role":"kitchen","pin":"4321","active":true})).await.0, 200);
    t.token = t.post("login", json!({"user_id":2,"pin":"4321"})).await.1["token"].as_str().unwrap().into();
    let k = t.get("kitchen").await;
    assert!(k[0]["number"] == 1 && k[0].get("total").is_none() && k[0].get("phone").is_none());
    for p in ["orders", "menu", "customers", "shift"] {
        assert_eq!(t.call("GET", p, Value::Null).await.0, 403, "{p}");
    }
    let path = format!("orders/{}/status", r["id"]);
    assert_eq!(t.post(&path, json!({"status":"ready"})).await.0, 200);
    assert_eq!(t.get("kitchen").await[0]["status"], "ready");
    assert_eq!(t.post(&path, json!({"status":"done"})).await.0, 200);
    assert_eq!(t.get("kitchen").await, json!([]));
}
