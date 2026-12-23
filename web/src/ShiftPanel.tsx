import { useState } from "react";
import { api, CATEGORIES, money, Shift } from "./api";
import { Err, Modal, MoneyInput, useAction } from "./ui";

export function ShiftView({ s }: { s: Shift }) {
  const rows: [string, number | null | undefined][] = [
    ["Boshlang'ich naqd", s.opening_cash], [`Sotuv (${s.sales?.count} chek)`, s.sales?.total], ["  naqd", s.sales?.cash],
    ["  karta", s.sales?.card], ["  QR", s.sales?.qr], [`Qaytarilgan (${s.refunds?.count})`, s.refunds && -s.refunds.total],
    ["  shundan naqd", s.refunds && -s.refunds.cash], ["Naqd kirim", s.cash_in], ["Naqd chiqim", s.cash_out && -s.cash_out],
    ["Kutilgan naqd", s.expected_cash], ["Sanalgan naqd", s.counted_cash], ["Farq", s.difference]];
  return <>{rows.filter((r) => r[1] != null).map(([k, v]) => (
    <div key={k} className={"sumrow" + (k === "Farq" && v ? " neg" : "")} style={{ paddingLeft: k.startsWith(" ") ? 20 : 0 }}><span>{k}</span><span>{money(v!)}</span></div>))}</>;
}

export function ShiftPanel({ shift, reload }: { shift: Shift; reload: () => Promise<void> }) {
  const [move, setMove] = useState({ amount: 0, note: "", category: "Boshqa" });
  const [ok, setOk] = useState("");
  const [cash, setCash] = useState<number | null>(null);
  const [result, setResult] = useState<Shift | null>(null);
  const m = useAction(), c = useAction();
  const send = (sign: number) => m.run(async () => {
    setOk("");
    await api("shift/cash", { amount: sign * move.amount, note: move.note, category: sign < 0 ? move.category : "" });
    setOk(`${sign > 0 ? "Kirim" : "Chiqim"} yozildi: ${money(move.amount)} so'm`);
    setMove({ ...move, amount: 0, note: "" });
    await reload();
  });
  return (
    <div className="page cols">
      <div className="card"><h2>Smena № {shift.id}</h2><p className="muted">{shift.opened_at} · {shift.opened_by}</p>
        {shift.sales ? <ShiftView s={shift} /> : <><div className="sumrow"><span>Boshlang'ich naqd</span><span>{money(shift.opening_cash)}</span></div>
          <p className="muted">Yakuniy hisob smena yopilgach ko'rinadi.</p></>}</div>
      <div className="card"><h2>Naqd kirim / chiqim</h2>
        <MoneyInput label="Summa" value={move.amount} onChange={(amount) => setMove({ ...move, amount })} />
        <label>Chiqim turi<select value={move.category} onChange={(e) => setMove({ ...move, category: e.target.value })}>{CATEGORIES.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>Izoh<input value={move.note} placeholder="masalan: non uchun" onChange={(e) => setMove({ ...move, note: e.target.value })} /></label>
        <Err text={m.error} />{ok && <p className="ok">{ok}</p>}
        <div className="grid2"><button disabled={m.busy || !move.amount || !move.note.trim()} onClick={() => send(1)}>Kirim</button>
          <button disabled={m.busy || !move.amount || !move.note.trim()} onClick={() => send(-1)}>Chiqim</button></div></div>
      <div className="card"><h2>Smenani yopish</h2><p>Kassadagi naqd pulni sanang va kiriting.</p>
        <MoneyInput label="Sanalgan naqd" value={cash ?? 0} onChange={setCash} />
        <label className="check"><input type="checkbox" checked={cash === 0} onChange={(e) => setCash(e.target.checked ? 0 : null)} />Kassada naqd yo'q</label>
        <Err text={c.error} />
        <button className="danger" disabled={c.busy || cash === null} onClick={() => c.run(async () => setResult(await api<Shift>("shift/close", { cash })))}>Smenani yopish</button></div>
      {result && <Modal title={`Smena № ${result.id} yopildi`} onClose={reload}>
        {result.warning && <Err text={result.warning} />}<ShiftView s={result} /><button className="primary" onClick={reload}>Tayyor</button></Modal>}
    </div>
  );
}
