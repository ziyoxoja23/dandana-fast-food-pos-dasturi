use rusqlite::{Connection, Result, params};
use std::path::Path;

const MIGRATIONS: &[&str] = &[include_str!("schema.sql"), include_str!("schema2.sql")];

pub fn open(path: &Path) -> Result<Connection> {
    let mut c = Connection::open(path)?;
    c.busy_timeout(std::time::Duration::from_secs(5))?;
    c.pragma_update(None, "journal_mode", "WAL")?;
    // Tok o'chsa ham to'langan chek yo'qolmasligi kerak.
    c.pragma_update(None, "synchronous", "FULL")?;
    c.pragma_update(None, "foreign_keys", true)?;
    let v: usize = c.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? as usize;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(v) {
        let tx = c.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (i + 1) as i64)?;
        tx.commit()?;
    }
    Ok(c)
}

pub fn now() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

pub fn setting(c: &Connection, key: &str) -> String {
    c.query_row("SELECT value FROM settings WHERE key=?", [key], |r| r.get(0))
        .unwrap_or_default()
}

pub fn set_setting(c: &Connection, key: &str, value: &str) -> Result<()> {
    c.execute(
        "INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params![key, value],
    )?;
    Ok(())
}

/// Birinchi ishga tushirishda ixtiyoriy namuna menyu.
pub fn demo_menu(c: &Connection) -> Result<()> {
    let menu: &[(&str, &[(&str, i64)])] = &[
        ("Burgerlar", &[("Gamburger", 28000), ("Chizburger", 32000), ("Dabl burger", 45000)]),
        ("Lavash", &[("Lavash mol go'shti", 34000), ("Lavash tovuq", 30000)]),
        ("Hot-dog", &[("Hot-dog klassik", 15000), ("Hot-dog dabl", 22000)]),
        ("Garnirlar", &[("Kartoshka fri", 14000), ("Naggets 6 dona", 20000)]),
        ("Ichimliklar", &[("Coca-Cola 0.5L", 9000), ("Choy", 5000), ("Suv 0.5L", 4000)]),
    ];
    for (ci, (cat, items)) in menu.iter().enumerate() {
        c.execute("INSERT INTO categories(name,sort) VALUES(?,?)", params![cat, ci as i64])?;
        let cid = c.last_insert_rowid();
        for (pi, (name, price)) in items.iter().enumerate() {
            c.execute(
                "INSERT INTO products(category_id,name,price,sort) VALUES(?,?,?,?)",
                params![cid, name, price, pi as i64],
            )?;
            let pid = c.last_insert_rowid();
            if *cat == "Lavash" {
                group(c, pid, "O'lcham", 1, 1, &[("Standart", 0), ("Katta", 8000)])?;
            }
            if *cat == "Lavash" || *cat == "Burgerlar" {
                group(c, pid, "Qo'shimcha", 0, 3, &[("Pishloq", 5000), ("Xalapeno", 3000), ("Piyozsiz", 0)])?;
            }
        }
    }
    Ok(())
}

pub fn group(c: &Connection, pid: i64, name: &str, min: i64, max: i64, mods: &[(&str, i64)]) -> Result<()> {
    c.execute(
        "INSERT INTO modifier_groups(product_id,name,min_sel,max_sel) VALUES(?,?,?,?)",
        params![pid, name, min, max],
    )?;
    let gid = c.last_insert_rowid();
    for (n, p) in mods {
        c.execute("INSERT INTO modifiers(group_id,name,price) VALUES(?,?,?)", params![gid, n, p])?;
    }
    Ok(())
}
