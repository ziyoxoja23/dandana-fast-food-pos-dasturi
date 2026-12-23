//! Ombor, retsept, xarajatlar va mijozlar.
use super::*;
use std::collections::BTreeMap;

pub const CATEGORIES: [&str; 7] =
    ["Ish haqi", "Ijara", "Kommunal", "Transport", "Masalliq", "Boshqa", "Inkassatsiya"];
/// Foydadan ayirilmaydi: masalliq tannarx orqali hisoblanadi, inkassatsiya xarajat emas.
pub const NOT_EXPENSE: [&str; 2] = ["Masalliq", "Inkassatsiya"];

pub struct Recipes {
    own: HashMap<i64, Vec<(i64, i64)>>,
    pub combos: HashMap<i64, Vec<(i64, i64, String)>>,
    cost: HashMap<i64, i64>,
    stock: HashMap<i64, i64>,
}
impl Recipes {
    pub fn load(c: &Connection) -> rusqlite::Result<Self> {
        let mut r = Recipes { own: HashMap::new(), combos: HashMap::new(), cost: HashMap::new(), stock: HashMap::new() };
        let mut st = c.prepare("SELECT product_id,ingredient_id,qty FROM recipes ORDER BY ingredient_id")?;
        let mut q = st.query([])?;
        while let Some(x) = q.next()? {
            r.own.entry(x.get(0)?).or_default().push((x.get(1)?, x.get(2)?));
        }
        let mut st = c.prepare(
            "SELECT c.combo_id,c.product_id,c.qty,p.name FROM combo_items c JOIN products p ON p.id=c.product_id ORDER BY c.rowid",
        )?;
        let mut q = st.query([])?;
        while let Some(x) = q.next()? {
            r.combos.entry(x.get(0)?).or_default().push((x.get(1)?, x.get(2)?, x.get(3)?));
        }
        let mut st = c.prepare("SELECT id,cost,stock FROM ingredients")?;
        let mut q = st.query([])?;
        while let Some(x) = q.next()? {
            r.cost.insert(x.get(0)?, x.get(1)?);
            r.stock.insert(x.get(0)?, x.get(2)?);
        }
        Ok(r)
    }
    pub fn own(&self, pid: i64) -> &[(i64, i64)] {
        self.own.get(&pid).map_or(&[], |v| v)
    }
    /// Bitta porsiya sarfi; kombo tarkibidagi taomlar retsepti ham qo'shiladi.
    pub fn usage(&self, pid: i64) -> BTreeMap<i64, i64> {
        let mut m = BTreeMap::new();
        for (i, q) in self.own(pid) {
            *m.entry(*i).or_insert(0) += q;
        }
        for (p, n, _) in self.combos.get(&pid).into_iter().flatten() {
            for (i, q) in self.own(*p) {
                *m.entry(*i).or_insert(0) += q * n;
            }
        }
        m
    }
    pub fn cost(&self, usage: &BTreeMap<i64, i64>) -> i64 {
        let s: i64 = usage.iter().map(|(i, q)| q * self.cost.get(i).copied().unwrap_or(0)).sum();
        (s + 500) / 1000
    }
    /// Ombordagi masalliq nechta porsiyaga yetadi; retsept bo'lmasa None.
    pub fn left(&self, pid: i64) -> Option<i64> {
        self.usage(pid).iter().map(|(i, q)| (self.stock.get(i).copied().unwrap_or(0) / q).max(0)).min()
    }
}

pub fn apply(c: &Connection, usage: &[(i64, i64)], sign: i64) -> rusqlite::Result<()> {
    let mut st = c.prepare("UPDATE ingredients SET stock=stock+? WHERE id=?")?;
    for (i, q) in usage {
        st.execute([sign * q, *i])?;
    }
    Ok(())
}

pub async fn ingredients(State(app): S, _: Admin) -> Res {
    let c = app.db();
    let list: Vec<Value> = c
        .prepare("SELECT id,name,unit,stock,min_stock,cost FROM ingredients WHERE active ORDER BY name")?
        .query_map([], |r| {
            Ok(json!({"id": r.get::<_,i64>(0)?, "name": r.get::<_,String>(1)?, "unit": r.get::<_,String>(2)?,
                "stock": r.get::<_,i64>(3)?, "min_stock": r.get::<_,i64>(4)?, "cost": r.get::<_,i64>(5)?}))
        })?
        .collect::<Result<_, _>>()?;
    let moves: Vec<Value> = c
        .prepare(
            "SELECT m.at,i.name,i.unit,m.kind,m.qty,m.total,m.note,u.name FROM stock_moves m
             JOIN ingredients i ON i.id=m.ingredient_id JOIN users u ON u.id=m.user_id ORDER BY m.id DESC LIMIT 100",
        )?
        .query_map([], |r| {
            Ok(json!({"at": r.get::<_,String>(0)?, "name": r.get::<_,String>(1)?, "unit": r.get::<_,String>(2)?,
                "kind": r.get::<_,String>(3)?, "qty": r.get::<_,i64>(4)?, "total": r.get::<_,i64>(5)?,
                "note": r.get::<_,String>(6)?, "user": r.get::<_,String>(7)?}))
        })?
        .collect::<Result<_, _>>()?;
    Ok(Json(json!({"ingredients": list, "moves": moves})))
}

#[derive(Deserialize)]
pub struct Ingredient {
    id: Option<i64>,
    name: String,
    unit: String,
    min_stock: i64,
    #[serde(default = "yes")]
    active: bool,
}
fn yes() -> bool {
    true
}
pub async fn save_ingredient(State(app): S, _: Admin, Json(b): Json<Ingredient>) -> Res {
    let name = text(&b.name, "Nomi")?;
    if !["kg", "l", "dona"].contains(&b.unit.as_str()) {
        return Err(bad("Birlik noto'g'ri"));
    }
    sum(b.min_stock, "Eng kam qoldiq")?;
    let c = app.db();
    match b.id {
        Some(id) => {
            if !b.active && c.query_row("SELECT EXISTS(SELECT 1 FROM recipes WHERE ingredient_id=?)", [id], |r| r.get(0))? {
                return Err(conflict("Bu masalliq retseptda ishlatilmoqda. Avval retseptdan olib tashlang"));
            }
            // O'chirilganda nom bo'shaydi: shu nom bilan yangisini ochish mumkin.
            let name = if b.active { name } else { format!("{name} (o'chirilgan {id})") };
            if c.execute(
                "UPDATE ingredients SET name=?,unit=?,min_stock=?,active=? WHERE id=?",
                params![name, b.unit, b.min_stock, b.active, id],
            )? == 0
            {
                return Err(bad("Masalliq topilmadi"));
            }
        }
        None => {
            c.execute("INSERT INTO ingredients(name,unit,min_stock) VALUES(?,?,?)", params![name, b.unit, b.min_stock])?;
        }
    }
    Ok(Json(json!({})))
}

#[derive(Deserialize)]
pub struct StockMove {
    ingredient_id: i64,
    kind: String,
    qty: i64,
    #[serde(default)]
    total: i64,
    #[serde(default)]
    note: String,
    #[serde(default)]
    from_cash: bool,
}
pub async fn stock_move(State(app): S, _: Admin, u: User, Json(b): Json<StockMove>) -> Res {
    sum(b.qty, "Miqdor")?;
    sum(b.total, "Summa")?;
    let note: String = b.note.trim().chars().take(100).collect();
    let mut c = app.db();
    let tx = c.transaction()?;
    let (name, stock, cost): (String, i64, i64) = tx
        .query_row("SELECT name,stock,cost FROM ingredients WHERE id=? AND active", [b.ingredient_id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .optional()?
        .ok_or_else(|| bad("Masalliq topilmadi"))?;
    if b.qty == 0 && b.kind != "count" {
        return Err(bad("Miqdorni kiriting"));
    }
    let (delta, total, new_cost) = match b.kind.as_str() {
        "purchase" => {
            // O'rtacha tortilgan narx; manfiy qoldiq hisobga olinmaydi.
            let had = stock.max(0) as i128;
            let value = had * cost as i128 + b.total as i128 * 1000;
            (b.qty, b.total, (value / (had + b.qty as i128)) as i64)
        }
        "writeoff" => (-b.qty, b.qty * cost / 1000, cost),
        "count" => (b.qty - stock, (b.qty - stock) * cost / 1000, cost),
        _ => return Err(bad("Amal turi noto'g'ri")),
    };
    tx.execute("UPDATE ingredients SET stock=stock+?,cost=? WHERE id=?", params![delta, new_cost, b.ingredient_id])?;
    tx.execute(
        "INSERT INTO stock_moves(ingredient_id,user_id,at,kind,qty,total,note) VALUES(?,?,?,?,?,?,?)",
        params![b.ingredient_id, u.id, db::now(), b.kind, delta, total, note],
    )?;
    if b.kind == "purchase" && b.from_cash && b.total > 0 {
        let shift = shifts::open_id(&tx)?;
        tx.execute(
            "INSERT INTO cash_moves(shift_id,user_id,at,amount,note,category) VALUES(?,?,?,?,?,'Masalliq')",
            params![shift, u.id, db::now(), -b.total, name],
        )?;
    }
    tx.commit()?;
    Ok(Json(json!({})))
}

#[derive(Deserialize)]
pub struct Expense {
    day: String,
    category: String,
    amount: i64,
    #[serde(default)]
    note: String,
}
pub async fn add_expense(State(app): S, _: Admin, u: User, Json(b): Json<Expense>) -> Res {
    chrono::NaiveDate::parse_from_str(&b.day, "%Y-%m-%d").map_err(|_| bad("Sana noto'g'ri"))?;
    if !CATEGORIES.contains(&b.category.as_str()) || b.category == "Inkassatsiya" {
        return Err(bad("Xarajat turi noto'g'ri"));
    }
    if sum(b.amount, "Summa")? == 0 {
        return Err(bad("Summani kiriting"));
    }
    let note: String = b.note.trim().chars().take(100).collect();
    app.db().execute(
        "INSERT INTO expenses(day,category,amount,note,user_id) VALUES(?,?,?,?,?)",
        params![b.day, b.category, b.amount, note, u.id],
    )?;
    Ok(Json(json!({})))
}
#[derive(Deserialize)]
pub struct Id {
    id: i64,
}
pub async fn delete_expense(State(app): S, _: Admin, Json(b): Json<Id>) -> Res {
    app.db().execute("DELETE FROM expenses WHERE id=?", [b.id])?;
    Ok(Json(json!({})))
}
pub async fn expenses(State(app): S, _: Admin) -> Res {
    let c = app.db();
    let v: Vec<Value> = c
        .prepare(
            "SELECT e.id,e.day,e.category,e.amount,e.note,u.name,0 FROM expenses e JOIN users u ON u.id=e.user_id
             UNION ALL SELECT m.id,substr(m.at,1,10),m.category,-m.amount,m.note,u.name,1 FROM cash_moves m
             JOIN users u ON u.id=m.user_id WHERE m.amount<0 ORDER BY 2 DESC,1 DESC LIMIT 200",
        )?
        .query_map([], |r| {
            Ok(json!({"id": r.get::<_,i64>(0)?, "day": r.get::<_,String>(1)?, "category": r.get::<_,String>(2)?,
                "amount": r.get::<_,i64>(3)?, "note": r.get::<_,String>(4)?, "user": r.get::<_,String>(5)?,
                "cash": r.get::<_,bool>(6)?}))
        })?
        .collect::<Result<_, _>>()?;
    Ok(Json(json!(v)))
}

pub fn phone(s: &str) -> Result<String, Error> {
    let d: String = s.chars().filter(char::is_ascii_digit).collect();
    let d = if d.len() == 9 { format!("998{d}") } else { d };
    if (10..=15).contains(&d.len()) { Ok(d) } else { Err(bad("Telefon raqami noto'g'ri")) }
}
#[derive(Deserialize)]
pub struct Search {
    #[serde(default)]
    q: String,
}
pub async fn customers(State(app): S, _: User, Query(s): Query<Search>) -> Res {
    let digits: String = s.q.chars().filter(char::is_ascii_digit).collect();
    let q = s.q.trim().to_lowercase();
    let c = app.db();
    let v: Vec<Value> = c
        .prepare(
            "SELECT c.phone,c.name,c.address,COUNT(o.id),COALESCE(SUM(o.total),0),MAX(o.created_at) FROM customers c
             LEFT JOIN orders o ON o.customer_id=c.id AND o.refunded_at IS NULL GROUP BY c.id ORDER BY 6 DESC",
        )?
        .query_map([], |r| {
            Ok(json!({"phone": r.get::<_,String>(0)?, "name": r.get::<_,String>(1)?, "address": r.get::<_,String>(2)?,
                "count": r.get::<_,i64>(3)?, "total": r.get::<_,i64>(4)?, "last": r.get::<_,Option<String>>(5)?}))
        })?
        .collect::<Result<_, _>>()?;
    let hit = |x: &Value| {
        q.is_empty()
            || (!digits.is_empty() && x["phone"].as_str().is_some_and(|p| p.contains(&digits)))
            || x["name"].as_str().is_some_and(|n| n.to_lowercase().contains(&q))
    };
    Ok(Json(json!(v.into_iter().filter(hit).take(200).collect::<Vec<_>>())))
}
