import { useEffect, useState } from "react";
import { api, kinds, money, msg, Order, SITE, User } from "./api";
import { Err, Modal, useAction } from "./ui";
import { phone } from "./lib";
import { printReceipt } from "./Receipt";

export function Orders({ shop, user, users }: { shop: string; user: User; users: User[] }) {
  const [list, setList] = useState<Order[]>([]);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Order | null>(null);
  const admins = users.filter((u) => u.role === "admin");
  const [refund, setRefund] = useState<{ reason: string; admin_id: number; admin_pin: string; restock: boolean } | null>(null);
  const a = useAction();
  const [q, setQ] = useState("");
  const shown = list.filter((o) => !q.trim() || [o.number, o.phone, o.customer, o.cashier, ...o.items.map((i) => i.name)].join(" ").toLowerCase().includes(q.trim().toLowerCase()));
  const load = () => api<Order[]>("orders").then((l) => { setList(l); setError(""); }, (e) => setError(msg(e)));
  useEffect(() => { load(); }, []);
  const close = () => { setOpen(null); setRefund(null); a.setError(""); };
  return (
    <div className="page">
      <div className="head"><h1>Cheklar</h1><input type="search" aria-label="Qidirish" placeholder="Raqam, telefon, taom" value={q} onChange={(e) => setQ(e.target.value)} /></div><Err text={error} />
      <div className="scroll"><table><thead><tr><th>№</th><th>Vaqt</th><th>Turi</th><th>Tarkibi</th><th>Kassir</th><th className="num">Summa</th><th /></tr></thead>
        <tbody>{shown.map((o) => (
          <tr key={o.id} className="click" onClick={() => setOpen(o)}>
            <td><b>{o.number}</b></td><td>{o.created_at.slice(5, 16)}</td><td>{kinds[o.kind]}</td>
            <td>{o.items.map((i) => `${i.qty}× ${i.name}`).join(", ")}</td><td>{o.cashier}</td><td className="num">{money(o.total)}</td>
            <td>{o.refunded_at && <span className="tag">Qaytarilgan</span>}</td></tr>))}</tbody></table></div>
      {!shown.length && !error && <p className="muted">{list.length ? "Topilmadi" : "Hali chek yo'q"}</p>}
      {open && <Modal title={`Chek № ${open.number}`} onClose={close}>
        <p className="muted">{open.created_at} · {kinds[open.kind]} · {open.cashier}</p>
        {open.phone && <p>{[open.customer, phone(open.phone), open.address, open.courier && `kuryer: ${open.courier}`].filter(Boolean).join(" · ")}</p>}
        {open.items.map((i, n) => <div className="sumrow" key={n}><span>{i.qty}× {i.name}{i.mods.length ? ` (${i.mods.map((m) => m.name).join(", ")})` : ""}</span><span>{money(i.total)}</span></div>)}
        {!!open.delivery_fee && <div className="sumrow"><span>Yetkazish</span><span>{money(open.delivery_fee)}</span></div>}
        {open.discount > 0 && <div className="sumrow"><span>Chegirma</span><span>-{money(open.discount)}</span></div>}
        <div className="sumrow total"><span>Jami</span><span>{money(open.total)} so'm</span></div>
        <p className="muted">{[["Naqd", open.cash], ["Karta", open.card], ["QR", open.qr]].filter((x) => x[1]).map((x) => `${x[0]}: ${money(x[1] as number)}`).join(" · ")}</p>
        {open.refunded_at && <p className="neg">Qaytarilgan: {open.refunded_at}. Sabab: {open.refund_reason}</p>}
        {refund && <form id="refund" onSubmit={(e) => { e.preventDefault(); a.run(async () => { const r = await api<Order>(`orders/${open.id}/refund`, refund); await load(); close(); setError(r.print_errors?.join(". ") ?? ""); }); }}>
          <label>Qaytarish sababi<input required autoFocus value={refund.reason} onChange={(e) => setRefund({ ...refund, reason: e.target.value })} /></label>
          <label className="check"><input type="checkbox" checked={refund.restock} onChange={(e) => setRefund({ ...refund, restock: e.target.checked })} />Taom tayyorlanmagan, masalliqni omborga qaytarish</label>
          {user.role !== "admin" && <div className="grid2">
            <label>Administrator<select value={refund.admin_id} onChange={(e) => setRefund({ ...refund, admin_id: Number(e.target.value) })}>
              {admins.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
            <label>PIN<input required type="password" inputMode="numeric" value={refund.admin_pin} onChange={(e) => setRefund({ ...refund, admin_pin: e.target.value })} /></label></div>}
        </form>}
        <Err text={a.error} />
        <div className="actions">
          {!SITE && <><button disabled={a.busy} onClick={() => a.run(() => api(`orders/${open.id}/print`, {}))}>Chek printeri</button>
          <button onClick={() => printReceipt(shop, open)}>Oddiy printer</button></>}
          {!open.refunded_at && (refund
            ? <button className="danger" form="refund" disabled={a.busy}>{money(open.total)} qaytarish</button>
            : <button className="danger" onClick={() => setRefund({ reason: "", admin_id: admins[0]?.id ?? 0, admin_pin: "", restock: false })}>Qaytarish</button>)}
        </div>
      </Modal>}
    </div>
  );
}
