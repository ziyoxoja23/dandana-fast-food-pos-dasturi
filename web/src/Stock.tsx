import { useState } from "react";
import { api, Ingredient, money, StockMove } from "./api";
import { exportCsv, qty, useLoad } from "./lib";
import { Err, Modal, MoneyInput, useAction } from "./ui";

const kindName = { purchase: "Kirim", writeoff: "Hisobdan chiqarish", count: "Inventarizatsiya" };
type Form = { i: Ingredient; kind: keyof typeof kindName };

/** Vergul yoki nuqta bilan yozilgan miqdorni mingdan bir birlikka o'tkazadi. */
const milli = (s: string) => Math.round(Number(s.replace(",", ".")) * 1000);

function MoveForm({ f, done, close }: { f: Form; done: () => void; close: () => void }) {
  const [q, setQ] = useState("");
  const [total, setTotal] = useState(0);
  const [note, setNote] = useState("");
  const [from_cash, setCash] = useState(false);
  const a = useAction();
  const n = milli(q);
  return <Modal title={`${kindName[f.kind]}: ${f.i.name}`} onClose={close}><form onSubmit={(e) => { e.preventDefault(); a.run(async () => {
    if (!q.trim() || !Number.isFinite(n) || n < 0) throw new Error("Miqdorni to'g'ri kiriting, masalan 2.5");
    await api("admin/stock", { ingredient_id: f.i.id, kind: f.kind, qty: n, total, note, from_cash }); done(); }); }}>
    <p className="muted">Hozirgi qoldiq: {qty(f.i.stock, f.i.unit)}</p>
    <label>{f.kind === "count" ? "Sanalgan haqiqiy qoldiq" : "Miqdor"} ({f.i.unit})<input required autoFocus inputMode="decimal" value={q} onChange={(e) => setQ(e.target.value)} /></label>
    {f.kind === "purchase" && <><MoneyInput label="Jami to'langan summa (so'm)" value={total} onChange={setTotal} />
      <label className="check"><input type="checkbox" checked={from_cash} onChange={(e) => setCash(e.target.checked)} />Kassadagi naqddan to'landi</label></>}
    {f.kind === "count" && n >= 0 && q && n !== f.i.stock && <p className={n < f.i.stock ? "neg" : "ok"}>Farq: {qty(n - f.i.stock, f.i.unit)}</p>}
    <label>Izoh<input value={note} maxLength={100} onChange={(e) => setNote(e.target.value)} /></label>
    <Err text={a.error} /><button className="primary" disabled={a.busy}>Saqlash</button></form></Modal>;
}

export function Stock() {
  const { data, error, load } = useLoad<{ ingredients: Ingredient[]; moves: StockMove[] }>("admin/stock");
  const [edit, setEdit] = useState<{ id?: number; name: string; unit: string; min: string } | null>(null);
  const [move, setMove] = useState<Form | null>(null);
  const a = useAction();
  const low = data?.ingredients.filter((i) => i.stock <= i.min_stock) ?? [];
  const save = (active: boolean) => a.run(async () => {
    const min_stock = milli(edit!.min || "0");
    if (!Number.isFinite(min_stock)) throw new Error("Eng kam qoldiqni to'g'ri kiriting");
    await api("admin/ingredient", { id: edit!.id, name: edit!.name, unit: edit!.unit, min_stock, active }); setEdit(null); await load();
  });
  return <div className="page"><div className="head"><h1>Ombor</h1>
    <button disabled={!data?.ingredients.length} onClick={() => a.run(() => exportCsv("ombor", [["Masalliq", "Birlik", "Qoldiq", "Eng kam", "Narxi", "Qiymati"], ...data!.ingredients.map((i) => [i.name, i.unit, i.stock / 1000, i.min_stock / 1000, i.cost, Math.round((i.stock * i.cost) / 1000)])]))}>Excel</button>
    <button className="primary" onClick={() => setEdit({ name: "", unit: "kg", min: "" })}>+ Masalliq</button></div>
    <Err text={error || (edit ? "" : a.error)} />
    {data && <><div className="stats"><div><small>Ombor qiymati</small><b>{money(data.ingredients.reduce((s, i) => s + Math.round((Math.max(i.stock, 0) * i.cost) / 1000), 0))}</b><small>so'm</small></div>
      <div className={low.length ? "alert" : ""}><small>Tugayotgan masalliq</small><b>{low.length}</b><small>{low.slice(0, 3).map((i) => i.name).join(", ") || "hammasi yetarli"}</small></div></div>
      <div className="list stock">{data.ingredients.map((i) => <div key={i.id}><button className="ghost name" onClick={() => setEdit({ id: i.id, name: i.name, unit: i.unit, min: String(i.min_stock / 1000) })}>{i.name}</button>
        <span className={i.stock <= i.min_stock ? "neg" : ""}><b>{qty(i.stock, i.unit)}</b><small>{i.stock <= i.min_stock ? "kam qoldi" : `eng kam ${qty(i.min_stock, i.unit)}`}</small></span>
        <span className="num"><b>{money(i.cost)}</b><small>so'm / {i.unit}</small></span>
        <span className="acts"><button onClick={() => setMove({ i, kind: "purchase" })}>Kirim</button><button onClick={() => setMove({ i, kind: "writeoff" })}>Chiqarish</button><button onClick={() => setMove({ i, kind: "count" })}>Sanash</button></span></div>)}</div>
      {!data.ingredients.length && <p className="empty">Masalliq qo'shing (go'sht, bulochka, kartoshka), kirim qiling, so'ng Menyu bo'limida taom retseptini yozing. Shunda har sotuvda ombor o'zi kamayadi.</p>}
      {data.moves.length > 0 && <><h3>Oxirgi harakatlar</h3><div className="list">{data.moves.map((m, n) => <div key={n}><span><b>{m.name}</b><small>{m.at.slice(0, 16)} · {m.user}</small></span><span>{kindName[m.kind]}{m.note && <small>{m.note}</small>}</span>
        <span className="num"><b>{m.qty > 0 ? "+" : ""}{qty(m.qty, m.unit)}</b><small>{money(Math.abs(m.total))} so'm</small></span></div>)}</div></>}</>}
    {move && <MoveForm f={move} close={() => setMove(null)} done={() => { setMove(null); load(); }} />}
    {edit && <Modal title={edit.id ? "Masalliq" : "Yangi masalliq"} onClose={() => setEdit(null)}><form onSubmit={(e) => { e.preventDefault(); save(true); }}>
      <label>Nomi<input required autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
      <div className="grid2"><label>Birligi<select value={edit.unit} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, unit: e.target.value })}><option value="kg">kg</option><option value="l">litr</option><option value="dona">dona</option></select></label>
        <label>Ogohlantirish chegarasi<input inputMode="decimal" value={edit.min} placeholder="0" onChange={(e) => setEdit({ ...edit, min: e.target.value })} /></label></div>
      <Err text={a.error} /><div className="actions">{edit.id && <button type="button" className="danger" disabled={a.busy} onClick={() => save(false)}>O'chirish</button>}<button className="primary" disabled={a.busy}>Saqlash</button></div></form></Modal>}
  </div>;
}
