//! ESC/POS chek printeri (tarmoq orqali, odatda 9100-port).
use serde_json::Value;
use std::io::Write;
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

const W: usize = 48; // 80 mm qog'oz, A shrift

/// CP866: lotin va kirill harflari. O'zbekcha tutuq belgilari oddiy ' ga aylantiriladi.
fn encode(s: &str) -> Vec<u8> {
    let mut out = Vec::new();
    for ch in s.chars() {
        let u = ch as u32;
        out.push(match ch {
            ' '..='~' | '\n' => u as u8,
            'ʻ' | 'ʼ' | '‘' | '’' => b'\'',
            '«' | '»' | '“' | '”' => b'"',
            '—' | '–' => b'-',
            'А'..='Я' => (u - 0x410 + 0x80) as u8,
            'а'..='п' => (u - 0x430 + 0xA0) as u8,
            'р'..='я' => (u - 0x440 + 0xE0) as u8,
            'Ё' => 0xF0,
            'ё' => 0xF1,
            'Ў' => 0xF6,
            'ў' => 0xF7,
            'Қ' => 0x8A,
            'қ' => 0xAA,
            'Ғ' => 0x83,
            'ғ' => 0xA3,
            'Ҳ' => 0x95,
            'ҳ' => 0xE5,
            _ => b'?',
        });
    }
    out
}

pub fn money(n: i64) -> String {
    let d = n.abs().to_string();
    let mut s = String::new();
    for (i, ch) in d.chars().enumerate() {
        if i > 0 && (d.len() - i) % 3 == 0 {
            s.push(' ');
        }
        s.push(ch);
    }
    if n < 0 { format!("-{s}") } else { s }
}

fn row(l: &str, r: &str) -> String {
    let rl = r.chars().count();
    let l: String = l.chars().take(W.saturating_sub(rl + 1)).collect();
    let pad = W.saturating_sub(l.chars().count() + rl);
    format!("{l}{}{r}\n", " ".repeat(pad))
}

pub fn kind_name(k: &str) -> &str {
    match k {
        "hall" => "Zalda",
        "takeaway" => "Olib ketish",
        _ => "Yetkazib berish",
    }
}

pub fn receipt(shop: &str, footer: &str, o: &Value, open_drawer: bool) -> Vec<u8> {
    let n = |k: &str| o[k].as_i64().unwrap_or(0);
    let s = |k: &str| o[k].as_str().unwrap_or("");
    let line = "-".repeat(W) + "\n";
    let mut b = b"\x1b@\x1bt\x11\x1ba\x01".to_vec();
    b.extend(b"\x1d!\x11");
    b.extend(encode(&format!("{shop}\n")));
    b.extend(encode(&format!("No {}\n", n("number"))));
    b.extend(b"\x1d!\x00");
    b.extend(encode(&format!("{}\n", kind_name(s("kind")))));
    if !s("refunded_at").is_empty() {
        b.extend(encode("*** QAYTARILGAN ***\n"));
    }
    b.extend(b"\x1ba\x00");
    b.extend(encode(&row(s("created_at"), s("cashier"))));
    for (k, name) in [("phone", "Tel"), ("customer", "Mijoz"), ("address", "Manzil"), ("courier", "Kuryer")] {
        if !s(k).is_empty() {
            b.extend(encode(&format!("{name}: {}\n", s(k))));
        }
    }
    b.extend(encode(&line));
    for i in o["items"].as_array().into_iter().flatten() {
        let q = i["qty"].as_i64().unwrap_or(0);
        b.extend(encode(&format!("{}\n", i["name"].as_str().unwrap_or(""))));
        for m in i["mods"].as_array().into_iter().flatten() {
            b.extend(encode(&format!("  + {}\n", m["name"].as_str().unwrap_or(""))));
        }
        b.extend(encode(&row(
            &format!("  {q} x {}", money(i["unit_price"].as_i64().unwrap_or(0))),
            &money(i["total"].as_i64().unwrap_or(0)),
        )));
    }
    b.extend(encode(&line));
    if n("delivery_fee") > 0 {
        b.extend(encode(&row("Yetkazish", &money(n("delivery_fee")))));
    }
    if n("discount") > 0 {
        b.extend(encode(&row("Jami", &money(n("subtotal")))));
        b.extend(encode(&row("Chegirma", &money(-n("discount")))));
    }
    b.extend(b"\x1bE\x01");
    b.extend(encode(&row("TO'LOV", &format!("{} so'm", money(n("total"))))));
    b.extend(b"\x1bE\x00");
    for (k, name) in [("cash", "Naqd"), ("card", "Karta"), ("qr", "QR to'lov")] {
        if n(k) > 0 {
            b.extend(encode(&row(name, &money(n(k)))));
        }
    }
    if n("cash_given") > n("cash") {
        b.extend(encode(&row("Berildi", &money(n("cash_given")))));
        b.extend(encode(&row("Qaytim", &money(n("cash_given") - n("cash")))));
    }
    b.extend(b"\x1ba\x01\n");
    b.extend(encode(&format!("{footer}\n")));
    b.extend(b"\n\n\n\x1dV\x42\x00");
    if open_drawer {
        b.extend(b"\x1bp\x00\x19\xfa");
    }
    b
}

pub fn kitchen(o: &Value) -> Vec<u8> {
    let mut b = b"\x1b@\x1bt\x11\x1d!\x11".to_vec();
    b.extend(encode(&format!(
        "No {}\n{}\n",
        o["number"],
        kind_name(o["kind"].as_str().unwrap_or(""))
    )));
    for i in o["items"].as_array().into_iter().flatten() {
        b.extend(b"\x1d!\x11");
        b.extend(encode(&format!("{} x {}\n", i["qty"], i["name"].as_str().unwrap_or(""))));
        b.extend(b"\x1d!\x01");
        for m in i["mods"].as_array().into_iter().flatten() {
            b.extend(encode(&format!("  + {}\n", m["name"].as_str().unwrap_or(""))));
        }
    }
    let note = o["note"].as_str().unwrap_or("");
    if !note.is_empty() {
        b.extend(encode(&format!("Izoh: {note}\n")));
    }
    b.extend(b"\n\n\n\x1dV\x42\x00");
    b
}

pub fn send(addr: &str, data: &[u8]) -> Result<(), String> {
    let full = if addr.contains(':') { addr.to_string() } else { format!("{addr}:9100") };
    let run = || -> std::io::Result<()> {
        let a = full
            .to_socket_addrs()?
            .next()
            .ok_or_else(|| std::io::Error::other("manzil topilmadi"))?;
        let mut s = TcpStream::connect_timeout(&a, Duration::from_secs(3))?;
        s.set_write_timeout(Some(Duration::from_secs(3)))?;
        s.write_all(data)
    };
    run().map_err(|e| format!("Printer {full}: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn formats() {
        assert_eq!(money(1234567), "1 234 567");
        assert_eq!(money(-500), "-500");
        assert_eq!(money(0), "0");
        assert_eq!(encode("oʻАяё"), vec![b'o', b'\'', 0x80, 0xEF, 0xF1]);
        assert_eq!(row("a", "b").len(), W + 1);
    }
}
