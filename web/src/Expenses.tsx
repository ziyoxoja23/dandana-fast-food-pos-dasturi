import { useState } from "react";
import { api, CATEGORIES, Expense, money } from "./api";
import { today, useLoad } from "./lib";
import { Err, MoneyInput, useAction } from "./ui";

export function Expenses() {
  const { data, error, load } = useLoad<Expense[]>("admin/expenses");
  const [f, set] = useState({ day: today(), category: "Ijara", amount: 0, note: "" });
  const [del, setDel] = useState(0);
  const a = useAction();
  return <div className="page"><h1>Xarajatlar</h1><form className="card row" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api("admin/expenses", f); set({ ...f, amount: 0, note: "" }); await load(); }); }}>
    <label>Sana<input type="date" required value={f.day} onChange={(e) => set({ ...f, day: e.target.value })} /></label>
    <label>Turi<select value={f.category} onChange={(e) => set({ ...f, category: e.target.value })}>{CATEGORIES.filter((c) => c !== "Inkassatsiya").map((c) => <option key={c}>{c}</option>)}</select></label>
    <MoneyInput label="Summa (so'm)" value={f.amount} onChange={(amount) => set({ ...f, amount })} />
    <label>Izoh<input value={f.note} maxLength={100} onChange={(e) => set({ ...f, note: e.target.value })} /></label>
    <button className="primary" disabled={a.busy || !f.amount}>Qo'shish</button></form>
    <p className="muted">Bu yerga kassadan tashqari to'lovlarni yozing (bank, karta). Kassadagi naqd chiqim "Smena" bo'limida yoziladi va ro'yxatda o'zi ko'rinadi.</p>
    <Err text={error || a.error} />
    <div className="list">{data?.map((e) => <div key={(e.cash ? "c" : "e") + e.id}><span><b>{e.category || "Boshqa"}</b><small>{e.day} · {e.user}</small></span><span>{e.note}{e.cash && <small>kassadan naqd</small>}</span>
      <span className="num"><b>{money(e.amount)}</b>{!e.cash && (del === e.id ? <button className="danger" disabled={a.busy} onClick={() => a.run(async () => { await api("admin/expense-delete", { id: e.id }); setDel(0); await load(); })}>Tasdiqlash</button> : <button className="ghost" onClick={() => setDel(e.id)}>O'chirish</button>)}</span></div>)}</div>
    {data && !data.length && <p className="empty">Hali xarajat yozilmagan</p>}</div>;
}
