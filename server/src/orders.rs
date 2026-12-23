use super::*;
use axum::extract::Path as UrlPath;

pub fn discount_cap(c: &Connection) -> i64 {
    db::setting(c, "max_discount_pct").parse().unwrap_or(0)
}

#[derive(Deserialize)]
pub struct Item {
    product_id: i64,
    qty: i64,
    #[serde(default)]
    modifiers: Vec<i64>,
}
#[derive(Deserialize)]
pub struct NewOrder {
    uuid: uuid::Uuid,
    kind: String,
    #[serde(default)]
    note: String,
    items: Vec<Item>,
    discount: i64,
    /// Kassir ekranda ko'rgan summa.
    total: i64,
    card: i64,
    qr: i64,
    cash_given: i64,
    #[serde(default)]
    delivery_fee: i64,
    #[serde(default)]
    courier: String,
    customer: Option<Customer>,
}
#[derive(Deserialize)]
pub struct Customer {
    phone: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    address: String,
}

struct Line {
    product_id: i64,
    name: String,
    mods: Vec<Value>,
    unit: i64,
    qty: i64,
    cost: i64,
    usage: std::collections::BTreeMap<i64, i64>,
}

fn price_item(c: &Connection, rec: &stock::Recipes, it: &Item) -> Result<Line, Error> {
    if !(1..=999).contains(&it.qty) {
        return Err(bad("Miqdor 1-999 oralig'ida bo'lsin"));
    }
    let (name, price): (String, i64) = c
        .query_row(
            "SELECT p.name,p.price FROM products p JOIN categories c ON c.id=p.category_id
             WHERE p.id=? AND p.active AND c.active",
            [it.product_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or_else(|| conflict("Taom menyudan olib tashlangan. Chekdan o'chirib, qayta kiriting"))?;
    let (mut mods, mut unit, mut used) = (Vec::new(), price, 0);
    // Kombo tarkibi chekda va oshxonada ko'rinadi.
    for (_, q, n) in rec.combos.get(&it.product_id).into_iter().flatten() {
        mods.push(json!({"name": format!("{q} x {n}"), "price": 0}));
    }
    let mut gs = c.prepare("SELECT id,name,min_sel,max_sel FROM modifier_groups WHERE product_id=? ORDER BY id")?;
    let mut ms = c.prepare("SELECT id,name,price FROM modifiers WHERE group_id=? ORDER BY id")?;
    let mut groups = gs.query([it.product_id])?;
    while let Some(g) = groups.next()? {
        let (gid, gname, min, max): (i64, String, i64, i64) = (g.get(0)?, g.get(1)?, g.get(2)?, g.get(3)?);
        let mut n = 0;
        let mut rows = ms.query([gid])?;
        while let Some(m) = rows.next()? {
            if it.modifiers.contains(&m.get(0)?) {
                let p: i64 = m.get(2)?;
                unit += p;
                n += 1;
                mods.push(json!({"name": m.get::<_,String>(1)?, "price": p}));
            }
        }
        if n < min || n > max {
            return Err(conflict(format!("{name}: \"{gname}\" bo'yicha {min}-{max} ta tanlov kerak")));
        }
        used += n;
    }
    if used != it.modifiers.len() as i64 {
        return Err(conflict(format!("{name}: variantlar o'zgargan. Taomni qayta kiriting")));
    }
    let usage = rec.usage(it.product_id);
    Ok(Line { product_id: it.product_id, name, mods, unit, qty: it.qty, cost: rec.cost(&usage) * it.qty, usage })
}

pub fn load(c: &Connection, id: i64) -> Result<Value, Error> {
    let items: Vec<Value> = c
        .prepare("SELECT name,mods,unit_price,qty,total FROM order_items WHERE order_id=? ORDER BY id")?
        .query_map([id], |r| {
            Ok(json!({"name": r.get::<_,String>(0)?,
                "mods": serde_json::from_str::<Value>(&r.get::<_,String>(1)?).unwrap_or_default(),
                "unit_price": r.get::<_,i64>(2)?, "qty": r.get::<_,i64>(3)?, "total": r.get::<_,i64>(4)?}))
        })?
        .collect::<Result<_, _>>()?;
    c.query_row(
        "SELECT o.number,o.kind,o.note,o.created_at,o.subtotal,o.discount,o.total,o.cash,o.card,o.qr,o.cash_given,
           o.refunded_at,o.refund_reason,u.name,o.status,o.address,o.courier,o.delivery_fee,c.phone,c.name
           FROM orders o JOIN users u ON u.id=o.cashier_id LEFT JOIN customers c ON c.id=o.customer_id WHERE o.id=?",
        [id],
        |r| {
            let n = |i| r.get::<_, i64>(i);
            Ok(json!({"id": id, "number": n(0)?, "kind": r.get::<_,String>(1)?, "note": r.get::<_,String>(2)?,
                "created_at": r.get::<_,String>(3)?, "subtotal": n(4)?, "discount": n(5)?, "total": n(6)?,
                "cash": n(7)?, "card": n(8)?, "qr": n(9)?, "cash_given": n(10)?,
                "refunded_at": r.get::<_,Option<String>>(11)?, "refund_reason": r.get::<_,Option<String>>(12)?,
                "cashier": r.get::<_,String>(13)?, "status": r.get::<_,String>(14)?, "address": r.get::<_,String>(15)?,
                "courier": r.get::<_,String>(16)?, "delivery_fee": n(17)?, "phone": r.get::<_,Option<String>>(18)?,
                "customer": r.get::<_,Option<String>>(19)?, "items": items}))
        },
    )
    .optional()?
    .ok_or_else(|| Error(StatusCode::NOT_FOUND, "Chek topilmadi".into()))
}

/// Printer xatosi sotuvni bekor qilmaydi: xato matni qaytariladi.
async fn print_order(app: &App, o: &Value, first: bool) -> Vec<String> {
    let (jobs, configured) = {
        let c = app.db();
        let (p, k) = (db::setting(&c, "printer"), db::setting(&c, "kitchen_printer"));
        let mut jobs = Vec::new();
        if !p.is_empty() {
            let drawer = first && o["cash"].as_i64() > Some(0);
            jobs.push((p.clone(), print::receipt(&db::setting(&c, "shop"), &db::setting(&c, "footer"), o, drawer)));
        }
        if first && !k.is_empty() {
            jobs.push((k, print::kitchen(o)));
        }
        (jobs, !p.is_empty())
    };
    if !first && !configured {
        return vec!["Chek printeri sozlanmagan".into()];
    }
    tokio::task::spawn_blocking(move || jobs.iter().filter_map(|(a, d)| print::send(a, d).err()).collect())
        .await
        .unwrap_or_else(|e| vec![e.to_string()])
}

pub async fn create(State(app): S, u: User, Json(b): Json<NewOrder>) -> Res {
    if b.items.is_empty() || b.items.len() > 200 {
        return Err(bad("Chek bo'sh yoki juda uzun"));
    }
    if !["hall", "takeaway", "delivery"].contains(&b.kind.as_str()) {
        return Err(bad("Buyurtma turi noto'g'ri"));
    }
    if b.note.chars().count() > 200 {
        return Err(bad("Izoh juda uzun"));
    }
    let delivery = b.kind == "delivery";
    let fee = if delivery { sum(b.delivery_fee, "Yetkazish narxi")? } else { 0 };
    let courier: String = if delivery { b.courier.trim().chars().take(60).collect() } else { String::new() };
    let customer = match &b.customer {
        Some(c) if !c.phone.trim().is_empty() => Some((stock::phone(&c.phone)?, c)),
        _ if delivery => return Err(bad("Yetkazish uchun mijoz telefonini kiriting")),
        _ => None,
    };
    let clip = |s: &str| s.trim().chars().take(200).collect::<String>();
    let address = customer.as_ref().filter(|_| delivery).map(|(_, c)| clip(&c.address)).unwrap_or_default();
    if delivery && address.is_empty() {
        return Err(bad("Yetkazish manzilini kiriting"));
    }
    sum(b.discount, "Chegirma")?;
    sum(b.card, "Karta")?;
    sum(b.qr, "QR")?;
    sum(b.cash_given, "Naqd")?;
    let mut order = {
        let mut c = app.db();
        // Tarmoq uzilib so'rov takrorlansa, ikkinchi chek yaratilmaydi.
        let old: Option<i64> =
            c.query_row("SELECT id FROM orders WHERE uuid=?", [b.uuid.to_string()], |r| r.get(0)).optional()?;
        if let Some(id) = old {
            let o = load(&c, id)?;
            // Javob kelmay qolgach savat o'zgartirilgan bo'lsa, eski chekni yangisi deb ko'rsatmaymiz.
            let saved: Vec<(i64, i64)> = c
                .prepare("SELECT product_id,qty FROM order_items WHERE order_id=? ORDER BY id")?
                .query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<Result<_, _>>()?;
            if o["total"] != b.total || !saved.iter().copied().eq(b.items.iter().map(|i| (i.product_id, i.qty))) {
                return Err(conflict(format!(
                    "Bu savat № {} chek bilan to'langan. \"Cheklar\" bo'limini tekshiring va savatni tozalang",
                    o["number"]
                )));
            }
            return Ok(Json(o));
        }
        let tx = c.transaction()?;
        let shift = shifts::open_id(&tx)?;
        let rec = stock::Recipes::load(&tx)?;
        let lines = b.items.iter().map(|i| price_item(&tx, &rec, i)).collect::<Result<Vec<_>, _>>()?;
        let food: i64 = lines.iter().map(|l| l.unit * l.qty).sum();
        let subtotal = food + fee;
        if b.discount > food {
            return Err(bad("Chegirma chek summasidan katta"));
        }
        let cap = discount_cap(&tx);
        if !u.is_admin() && b.discount * 100 > food * cap {
            return Err(forbidden(format!("Kassir uchun chegirma {cap}% dan oshmaydi")));
        }
        let total = subtotal - b.discount;
        if total != b.total {
            return Err(conflict(format!("Narxlar o'zgargan: yangi summa {} so'm", print::money(total))));
        }
        let cash = total - b.card - b.qr;
        if cash < 0 {
            return Err(bad("Karta/QR summasi chekdan katta"));
        }
        if b.cash_given < cash {
            return Err(bad(format!("To'lov yetarli emas: yana {} so'm", print::money(cash - b.cash_given))));
        }
        let number: i64 =
            tx.query_row("SELECT COALESCE(MAX(number),0)+1 FROM orders WHERE shift_id=?", [shift], |r| r.get(0))?;
        let customer_id = match &customer {
            None => None,
            Some((phone, c)) => Some(tx.query_row(
                "INSERT INTO customers(phone,name,address) VALUES(?1,?2,?3) ON CONFLICT(phone) DO UPDATE SET
                   name=CASE WHEN ?2='' THEN name ELSE ?2 END, address=CASE WHEN ?3='' THEN address ELSE ?3 END RETURNING id",
                params![phone, clip(&c.name), clip(&c.address)],
                |r| r.get::<_, i64>(0),
            )?),
        };
        let mut usage = std::collections::BTreeMap::new();
        for l in &lines {
            for (i, q) in &l.usage {
                *usage.entry(*i).or_insert(0) += q * l.qty;
            }
        }
        let usage: Vec<(i64, i64)> = usage.into_iter().collect();
        // Qoldiq manfiy bo'lishi mumkin: kirim kech yozilgani uchun savdo to'xtamasin.
        stock::apply(&tx, &usage, -1)?;
        tx.execute(
            "INSERT INTO orders(uuid,shift_id,number,kind,note,cashier_id,created_at,subtotal,discount,total,cash,card,qr,cash_given,
               customer_id,address,courier,delivery_fee,status,cost,usage)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'new',?,?)",
            params![b.uuid.to_string(), shift, number, b.kind, b.note.trim(), u.id, db::now(), subtotal, b.discount,
                total, cash, b.card, b.qr, b.cash_given, customer_id, address, courier, fee,
                lines.iter().map(|l| l.cost).sum::<i64>(), json!(usage).to_string()],
        )?;
        let id = tx.last_insert_rowid();
        for l in &lines {
            tx.execute(
                "INSERT INTO order_items(order_id,product_id,name,mods,unit_price,qty,total,cost) VALUES(?,?,?,?,?,?,?,?)",
                params![id, l.product_id, l.name, json!(l.mods).to_string(), l.unit, l.qty, l.unit * l.qty, l.cost],
            )?;
        }
        let o = load(&tx, id)?;
        tx.commit()?;
        o
    };
    let errs = print_order(&app, &order, true).await;
    order["print_errors"] = json!(errs);
    Ok(Json(order))
}

pub async fn list(State(app): S, _: User) -> Res {
    let c = app.db();
    // Qaytarish uchun joriy smenadan tashqari oxirgi cheklar ham ko'rinadi.
    let ids: Vec<i64> = c
        .prepare("SELECT id FROM orders ORDER BY id DESC LIMIT 200")?
        .query_map([], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    Ok(Json(json!(ids.iter().map(|i| load(&c, *i)).collect::<Result<Vec<_>, _>>()?)))
}

#[derive(Deserialize)]
pub struct Refund {
    reason: String,
    admin_id: Option<i64>,
    #[serde(default)]
    admin_pin: String,
    /// Taom tayyorlanmagan: masalliq omborga qaytadi.
    #[serde(default)]
    restock: bool,
}
pub async fn refund(State(app): S, u: User, UrlPath(id): UrlPath<i64>, Json(b): Json<Refund>) -> Res {
    let reason = text(&b.reason, "Sabab")?;
    let by = if u.is_admin() {
        u.id
    } else {
        let a = app.check_pin(b.admin_id.ok_or_else(|| forbidden("Administrator PIN kodi kerak"))?, &b.admin_pin)?;
        if !a.is_admin() {
            return Err(forbidden("Administrator PIN kodi kerak"));
        }
        a.id
    };
    let mut c = app.db();
    let tx = c.transaction()?;
    let shift = shifts::open_id(&tx)?;
    load(&tx, id)?;
    if tx.execute(
        "UPDATE orders SET refunded_at=?,refund_shift_id=?,refund_by=?,refund_reason=?,restocked=? WHERE id=? AND refunded_at IS NULL",
        params![db::now(), shift, by, reason, b.restock, id],
    )? == 0
    {
        return Err(conflict("Bu chek allaqachon qaytarilgan"));
    }
    if b.restock {
        let usage: String = tx.query_row("SELECT usage FROM orders WHERE id=?", [id], |r| r.get(0))?;
        stock::apply(&tx, &serde_json::from_str::<Vec<(i64, i64)>>(&usage).unwrap_or_default(), 1)?;
    }
    let o = load(&tx, id)?;
    tx.commit()?;
    Ok(Json(o))
}

pub async fn reprint(State(app): S, _: User, UrlPath(id): UrlPath<i64>) -> Res {
    let o = load(&app.db(), id)?;
    match print_order(&app, &o, false).await.first() {
        Some(e) => Err(bad(e.clone())),
        None => Ok(Json(json!({}))),
    }
}

/// Oshxona ekrani va navbat tablosi: oxirgi sutkadagi topshirilmagan buyurtmalar.
pub async fn kitchen(State(app): S, _: Any) -> Res {
    let since = (chrono::Local::now() - chrono::Duration::hours(24)).format("%Y-%m-%d %H:%M:%S").to_string();
    let c = app.db();
    let ids: Vec<i64> = c
        .prepare("SELECT id FROM orders WHERE status<>'done' AND refunded_at IS NULL AND created_at>=? ORDER BY id LIMIT 100")?
        .query_map([since], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let list = ids.iter().map(|i| {
        // Oshpazga pul va mijoz ma'lumoti yuborilmaydi.
        let o = load(&c, *i)?;
        let items: Vec<Value> = o["items"].as_array().into_iter().flatten()
            .map(|x| json!({"name": x["name"], "qty": x["qty"], "mods": x["mods"]})).collect();
        Ok(json!({"id": i, "number": o["number"], "kind": o["kind"], "note": o["note"], "status": o["status"],
            "created_at": o["created_at"], "items": items}))
    });
    Ok(Json(json!(list.collect::<Result<Vec<_>, Error>>()?)))
}
#[derive(Deserialize)]
pub struct Status {
    status: String,
}
pub async fn set_status(State(app): S, _: Any, UrlPath(id): UrlPath<i64>, Json(b): Json<Status>) -> Res {
    if !["new", "ready", "done"].contains(&b.status.as_str()) {
        return Err(bad("Holat noto'g'ri"));
    }
    let n = app.db().execute(
        "UPDATE orders SET status=?1,ready_at=CASE WHEN ?1='ready' THEN ?2 ELSE ready_at END WHERE id=?3 AND refunded_at IS NULL",
        params![b.status, db::now(), id],
    )?;
    if n == 0 { Err(conflict("Chek topilmadi yoki qaytarilgan")) } else { Ok(Json(json!({}))) }
}
