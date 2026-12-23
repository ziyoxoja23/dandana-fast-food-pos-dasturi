use super::*;
use chrono::{Days, NaiveDate};

#[derive(Deserialize)]
pub struct Range {
    from: String,
    to: String,
}
pub async fn report(State(app): S, _: Admin, Query(q): Query<Range>) -> Res {
    let day = |s: &str| NaiveDate::parse_from_str(s, "%Y-%m-%d").map_err(|_| bad("Sana noto'g'ri"));
    let (f, t) = (day(&q.from)?, day(&q.to)?);
    let len = (t - f).num_days() + 1;
    if !(1..=400).contains(&len) {
        return Err(bad("Davr 1-400 kun bo'lsin"));
    }
    let shift = |d: NaiveDate, n: i64| if n < 0 { d - Days::new(n.unsigned_abs()) } else { d + Days::new(n as u64) };
    let (from, to, before) = (f.to_string(), shift(t, 1).to_string(), shift(f, -len).to_string());
    let c = app.db();
    // Sotuv - sotilgan kuni, qaytarish - qaytarilgan kuni hisoblanadi.
    let part = |col: &str, a: &str, b: &str| {
        c.query_row(
            &format!(
                "SELECT COUNT(*),COALESCE(SUM(total),0),COALESCE(SUM(cash),0),COALESCE(SUM(card),0),COALESCE(SUM(qr),0),
                 COALESCE(SUM(discount),0) FROM orders WHERE {col}>=? AND {col}<?"
            ),
            [a, b],
            |r| {
                let n = |i| r.get::<_, i64>(i);
                Ok(json!({"count": n(0)?, "total": n(1)?, "cash": n(2)?, "card": n(3)?, "qr": n(4)?, "discount": n(5)?}))
            },
        )
    };
    let one = |sql: &str| c.query_row(sql, [&from, &to], |r| r.get::<_, i64>(0));
    let groups = |sql: &str| -> rusqlite::Result<Vec<Value>> {
        c.prepare(sql)?
            .query_map([&from, &to], |r| {
                Ok(json!({"name": r.get::<_,String>(0)?, "count": r.get::<_,i64>(1)?, "total": r.get::<_,i64>(2)?}))
            })?
            .collect()
    };
    let by = |expr: &str| {
        groups(&format!(
            "SELECT {expr},COUNT(*),SUM(o.total) FROM orders o JOIN users u ON u.id=o.cashier_id
             WHERE o.created_at>=? AND o.created_at<? AND o.refunded_at IS NULL GROUP BY 1 ORDER BY 1"
        ))
    };
    let products: Vec<Value> = c
        .prepare(
            "SELECT i.name,SUM(i.qty),SUM(i.total),SUM(i.cost) FROM order_items i JOIN orders o ON o.id=i.order_id
             WHERE o.created_at>=? AND o.created_at<? AND o.refunded_at IS NULL GROUP BY i.name ORDER BY 3 DESC",
        )?
        .query_map([&from, &to], |r| {
            Ok(json!({"name": r.get::<_,String>(0)?, "qty": r.get::<_,i64>(1)?, "total": r.get::<_,i64>(2)?,
                "cost": r.get::<_,i64>(3)?}))
        })?
        .collect::<Result<_, _>>()?;
    let ids: Vec<i64> = c
        .prepare("SELECT id FROM shifts WHERE opened_at<? AND (closed_at IS NULL OR closed_at>=?) ORDER BY id DESC")?
        .query_map([&to, &from], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    let cost = one("SELECT COALESCE(SUM(cost),0) FROM orders WHERE created_at>=? AND created_at<?")?
        - one("SELECT COALESCE(SUM(cost),0) FROM orders WHERE refunded_at>=? AND refunded_at<? AND restocked")?;
    let loss = one(
        "SELECT COALESCE(SUM(CASE kind WHEN 'writeoff' THEN total ELSE -total END),0) FROM stock_moves
         WHERE at>=? AND at<? AND kind<>'purchase'",
    )?;
    let expenses = groups(
        "SELECT category,COUNT(*),SUM(amount) FROM (SELECT day d,category,amount FROM expenses
         UNION ALL SELECT at,CASE category WHEN '' THEN 'Boshqa' ELSE category END,-amount FROM cash_moves WHERE amount<0)
         WHERE d>=? AND d<? GROUP BY 1 ORDER BY 3 DESC",
    )?;
    let n = |v: &Value| v["total"].as_i64().unwrap_or(0);
    let (sales, refunds) = (part("created_at", &from, &to)?, part("refunded_at", &from, &to)?);
    let spent: i64 = expenses
        .iter()
        .filter(|e| !stock::NOT_EXPENSE.contains(&e["name"].as_str().unwrap_or("")))
        .map(n)
        .sum();
    let prev = n(&part("created_at", &before, &from)?) - n(&part("refunded_at", &before, &from)?);
    let profit = n(&sales) - n(&refunds) - cost - loss - spent;
    Ok(Json(json!({"sales": sales, "refunds": refunds, "products": products, "expenses": expenses, "cost": cost,
        "loss": loss, "spent": spent, "profit": profit, "prev": prev, "days": by("substr(o.created_at,1,10)")?,
        "hours": by("substr(o.created_at,12,2)")?, "cashiers": by("u.name")?, "kinds": by("o.kind")?,
        "shifts": ids.iter().map(|i| shifts::summary(&c, *i)).collect::<Result<Vec<_>, _>>()?})))
}
