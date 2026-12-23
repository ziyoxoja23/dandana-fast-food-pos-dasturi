use super::*;

pub fn open_id(c: &Connection) -> Result<i64, Error> {
    c.query_row("SELECT id FROM shifts WHERE closed_at IS NULL", [], |r| r.get(0))
        .optional()?
        .ok_or_else(|| conflict("Avval smena oching"))
}

pub fn summary(c: &Connection, id: i64) -> rusqlite::Result<Value> {
    let part = |col: &str| {
        c.query_row(
            &format!(
                "SELECT COUNT(*),COALESCE(SUM(total),0),COALESCE(SUM(cash),0),COALESCE(SUM(card),0),COALESCE(SUM(qr),0)
                 FROM orders WHERE {col}=?"
            ),
            [id],
            |r| Ok([r.get::<_, i64>(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?]),
        )
    };
    let (s, f) = (part("shift_id")?, part("refund_shift_id")?);
    let (cin, cout): (i64, i64) = c.query_row(
        "SELECT COALESCE(SUM(MAX(amount,0)),0),COALESCE(SUM(MIN(amount,0)),0) FROM cash_moves WHERE shift_id=?",
        [id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    c.query_row(
        "SELECT s.opened_at,s.opening_cash,s.closed_at,s.counted_cash,o.name,cl.name
         FROM shifts s JOIN users o ON o.id=s.opened_by LEFT JOIN users cl ON cl.id=s.closed_by WHERE s.id=?",
        [id],
        |r| {
            let opening: i64 = r.get(1)?;
            let counted: Option<i64> = r.get(3)?;
            let expected = opening + s[2] - f[2] + cin + cout;
            let obj = |a: [i64; 5]| json!({"count": a[0], "total": a[1], "cash": a[2], "card": a[3], "qr": a[4]});
            Ok(json!({"id": id, "opened_at": r.get::<_,String>(0)?, "opening_cash": opening,
                "closed_at": r.get::<_,Option<String>>(2)?, "opened_by": r.get::<_,String>(4)?,
                "closed_by": r.get::<_,Option<String>>(5)?, "sales": obj(s), "refunds": obj(f),
                "cash_in": cin, "cash_out": -cout, "expected_cash": expected, "counted_cash": counted,
                "difference": counted.map(|x| x - expected)}))
        },
    )
}

pub async fn current(State(app): S, u: User) -> Res {
    let c = app.db();
    let id: Option<i64> =
        c.query_row("SELECT id FROM shifts WHERE closed_at IS NULL", [], |r| r.get(0)).optional()?;
    let Some(id) = id else { return Ok(Json(Value::Null)) };
    let s = summary(&c, id)?;
    // Kassir kutilgan naqdni sanashdan oldin ko'rmaydi (ko'r-ko'rona sanash).
    Ok(Json(if u.is_admin() {
        s
    } else {
        json!({"id": id, "opened_at": s["opened_at"], "opened_by": s["opened_by"], "opening_cash": s["opening_cash"]})
    }))
}

#[derive(Deserialize)]
pub struct Cash {
    cash: i64,
}
pub async fn open(State(app): S, u: User, Json(b): Json<Cash>) -> Res {
    let cash = sum(b.cash, "Boshlang'ich naqd")?;
    let c = app.db();
    if open_id(&c).is_ok() {
        return Err(conflict("Smena allaqachon ochiq"));
    }
    c.execute("INSERT INTO shifts(opened_by,opened_at,opening_cash) VALUES(?,?,?)", params![u.id, db::now(), cash])?;
    Ok(Json(json!({"id": c.last_insert_rowid()})))
}

pub async fn close(State(app): S, u: User, Json(b): Json<Cash>) -> Res {
    let counted = sum(b.cash, "Sanalgan naqd")?;
    let mut out = {
        let mut c = app.db();
        let tx = c.transaction()?;
        let id = open_id(&tx)?;
        let expected = summary(&tx, id)?["expected_cash"].as_i64().unwrap_or(0);
        tx.execute(
            "UPDATE shifts SET closed_by=?,closed_at=?,expected_cash=?,counted_cash=? WHERE id=?",
            params![u.id, db::now(), expected, counted, id],
        )?;
        let s = summary(&tx, id)?;
        tx.commit()?;
        s
    };
    // Zaxira xatosi smena yopilishini bekor qilmaydi, lekin kassirga ko'rsatiladi.
    if let Err(e) = app.backup() {
        out["warning"] = json!(e.1);
    }
    Ok(Json(out))
}

#[derive(Deserialize)]
pub struct Move {
    amount: i64,
    note: String,
    #[serde(default)]
    category: String,
}
pub async fn cash_move(State(app): S, u: User, Json(b): Json<Move>) -> Res {
    sum(b.amount.saturating_abs(), "Summa")?;
    if b.amount == 0 {
        return Err(bad("Summani kiriting"));
    }
    let note = text(&b.note, "Izoh")?;
    let category = if b.amount > 0 { "" } else { b.category.as_str() };
    if !category.is_empty() && !stock::CATEGORIES.contains(&category) {
        return Err(bad("Xarajat turi noto'g'ri"));
    }
    let c = app.db();
    let id = open_id(&c)?;
    c.execute(
        "INSERT INTO cash_moves(shift_id,user_id,at,amount,note,category) VALUES(?,?,?,?,?,?)",
        params![id, u.id, db::now(), b.amount, note, category],
    )?;
    Ok(Json(json!({})))
}
