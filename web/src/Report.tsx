import { useState } from "react";
import { kinds, Kind, money, NOT_EXPENSE, Report as Rep, Row } from "./api";
import { exportCsv, today, useLoad } from "./lib";
import { ShiftView } from "./ShiftPanel";
import { Err, useAction } from "./ui";

const short = (n: number) => (n >= 1e6 ? `${Number((n / 1e6).toFixed(1))} mln` : n >= 1000 ? `${Math.round(n / 1000)} ming` : String(n));

/** Bitta qatorli ustunli grafik: qiymat ustiga borganda yoki fokusda ko'rinadi, eng kattasi yozib qo'yiladi. */
function Columns({ rows, title, label }: { rows: Row[]; title: string; label: (n: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.total)), top = rows.findIndex((r) => r.total === max), step = Math.ceil(rows.length / 10);
  return <section className="card chart"><h3>{title}</h3><div className="cols-plot">{rows.map((r, i) => (
    <div key={r.name} tabIndex={0} aria-label={`${label(r.name)}: ${money(r.total)} so'm, ${r.count} chek`} className={i > rows.length / 2 ? "right" : ""}>
      <div className="plot">{i === top && <em>{short(r.total)}</em>}<i style={{ height: `${(r.total / max) * 100}%` }} /></div><small>{i % step === 0 ? label(r.name) : "\u00a0"}</small>
      <span className="tip"><b>{money(r.total)} so'm</b>{label(r.name)} · {r.count} chek</span></div>))}</div></section>;
}
function Bars({ rows, title, note }: { rows: { name: string; total: number; sub: string }[]; title: string; note?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.total));
  return <section className="card"><h3>{title} {note && <small>{note}</small>}</h3>{rows.map((r) => <div className="hbar" key={r.name}><span>{r.name}<small>{r.sub}</small></span><b>{money(r.total)}</b><i style={{ width: `${(r.total / max) * 100}%` }} /></div>)}
    {!rows.length && <p className="muted">Ma'lumot yo'q</p>}</section>;
}
const fillDays = (rows: Row[], from: string, to: string) => {
  const out: Row[] = [];
  for (const d = new Date(from + "T12:00:00"); out.length < 401;) {
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (k > to) break;
    out.push(rows.find((r) => r.name === k) ?? { name: k, count: 0, total: 0 });
    d.setDate(d.getDate() + 1);
  }
  return out;
};
const fillHours = (rows: Row[]) => {
  if (!rows.length) return [];
  const h = rows.map((r) => Number(r.name)), a = Math.min(...h, 9), b = Math.max(...h, 22);
  return Array.from({ length: b - a + 1 }, (_, i) => { const n = String(a + i).padStart(2, "0"); return rows.find((r) => r.name === n) ?? { name: n, count: 0, total: 0 }; });
};

export function Report() {
  const [r, setR] = useState({ from: today(), to: today() });
  const { data: d, error } = useLoad<Rep>(`admin/report?from=${r.from}&to=${r.to}`);
  const a = useAction();
  const presets: [string, string, string][] = [["Bugun", today(), today()], ["Kecha", today(-1), today(-1)], ["7 kun", today(-6), today()], ["30 kun", today(-29), today()], ["Shu oy", today().slice(0, 8) + "01", today()]];
  const net = d ? d.sales.total - d.refunds.total : 0, diff = d?.prev ? Math.round(((net - d.prev) / d.prev) * 100) : null;
  const excel = () => exportCsv(`hisobot-${r.from}_${r.to}`, [["Davr", r.from, r.to], ["Sof tushum", net], ["Sotuv", d!.sales.total], ["Qaytarilgan", d!.refunds.total], ["Chegirma", d!.sales.discount ?? 0], ["Naqd", d!.sales.cash - d!.refunds.cash], ["Karta", d!.sales.card - d!.refunds.card], ["QR", d!.sales.qr - d!.refunds.qr],
    ["Tannarx", d!.cost], ["Ombor yo'qotishi", d!.loss], ["Xarajat", d!.spent], ["Foyda", d!.profit], [], ["Taom", "Soni", "Summa", "Tannarx"], ...d!.products.map((p) => [p.name, p.qty, p.total, p.cost]), [], ["Kun", "Cheklar", "Summa"], ...d!.days.map((x) => [x.name, x.count, x.total]),
    [], ["Kassir", "Cheklar", "Summa"], ...d!.cashiers.map((x) => [x.name, x.count, x.total]), [], ["Xarajat turi", "Soni", "Summa"], ...d!.expenses.map((x) => [x.name, x.count, x.total])]);
  return <div className="page"><div className="head"><h1>Hisobot</h1><button disabled={!d || a.busy} onClick={() => a.run(excel)}>Excel</button></div>
    <div className="chips">{presets.map(([n, f, t]) => <button key={n} className={r.from === f && r.to === t ? "on" : ""} onClick={() => setR({ from: f, to: t })}>{n}</button>)}
      <input type="date" aria-label="Dan" value={r.from} max={r.to} onChange={(e) => e.target.value && setR({ ...r, from: e.target.value })} /><input type="date" aria-label="Gacha" value={r.to} min={r.from} onChange={(e) => e.target.value && setR({ ...r, to: e.target.value })} /></div>
    <Err text={error || a.error} />
    {d && <><div className="hero"><div><small>Sof tushum</small><b>{money(net)} so'm</b><span>{diff === null ? "oldingi davrda savdo yo'q" : `oldingi davrga nisbatan ${diff > 0 ? "+" : ""}${diff}%`}</span></div>
      <div><small>Foyda</small><b className={d.profit < 0 ? "neg" : ""}>{money(d.profit)} so'm</b><span>tannarx, yo'qotish va xarajatdan keyin</span></div></div>
      <div className="stats">{([["Cheklar", d.sales.count, `${d.refunds.count} tasi qaytarilgan`], ["O'rtacha chek", d.sales.count ? Math.round(d.sales.total / d.sales.count) : 0, "so'm"], ["Chegirma", d.sales.discount ?? 0, "so'm"], ["Tannarx", d.cost, d.cost ? "retsept bo'yicha" : "retsept kiritilmagan"], ["Xarajat", d.spent, d.loss ? `ombor yo'qotishi ${money(d.loss)}` : "so'm"],
        ["Naqd", d.sales.cash - d.refunds.cash, "so'm"], ["Karta", d.sales.card - d.refunds.card, "so'm"], ["QR", d.sales.qr - d.refunds.qr, "so'm"]] as [string, number, string][]).map(([k, v, s]) => <div key={k}><small>{k}</small><b>{money(v)}</b><small>{s}</small></div>)}</div>
      <div className="cols">{r.from !== r.to && <Columns title="Kunlik savdo" rows={fillDays(d.days, r.from, r.to)} label={(n) => `${n.slice(8)}.${n.slice(5, 7)}`} />}
        {d.hours.length > 0 && <Columns title="Soatlar bo'yicha savdo" rows={fillHours(d.hours)} label={(n) => n + ":00"} />}
        <Bars title="Eng ko'p sotilgan" note="chegirmasiz" rows={d.products.slice(0, 10).map((p) => ({ ...p, sub: `${p.qty} ta${p.cost ? ` · foyda ${money(p.total - p.cost)}` : ""}` }))} />
        <Bars title="Buyurtma turi" rows={d.kinds.map((k) => ({ name: kinds[k.name as Kind], total: k.total, sub: `${k.count} chek` }))} />
        <Bars title="Kassirlar" rows={d.cashiers.map((k) => ({ ...k, sub: `${k.count} chek` }))} />
        <Bars title="Pul chiqimi" note={d.expenses.some((e) => NOT_EXPENSE.includes(e.name)) ? "masalliq va inkassatsiya foydadan ayirilmaydi" : ""} rows={d.expenses.map((k) => ({ ...k, sub: `${k.count} ta` }))} /></div>
      {d.products.length > 10 && <details className="card"><summary>Barcha taomlar ({d.products.length})</summary><table><thead><tr><th>Taom</th><th className="num">Soni</th><th className="num">Summa</th></tr></thead><tbody>{d.products.map((p) => <tr key={p.name}><td>{p.name}</td><td className="num">{p.qty}</td><td className="num">{money(p.total)}</td></tr>)}</tbody></table></details>}
      <h3>Smenalar</h3><div className="cols">{d.shifts.map((s) => <details className="card" key={s.id}><summary><b>№ {s.id} · {s.opened_by}</b> <small>{s.opened_at.slice(0, 16)} — {s.closed_at?.slice(0, 16) ?? "ochiq"}</small></summary><ShiftView s={s} /></details>)}</div></>}
  </div>;
}
