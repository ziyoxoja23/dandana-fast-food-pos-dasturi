import { useEffect, useMemo, useState } from "react";
import { api, ApiError, Customer, Kind, kinds, local, Menu, Mod, money, msg, Order, Product, SITE } from "./api";
import { Err, Modal, MoneyInput, useAction } from "./ui";
import { printReceipt } from "./Receipt";
import { Food } from "./art";
import { uuid } from "./lib";

type Line = { key: string; product_id: number; name: string; mods: Mod[]; unit: number; qty: number };
type Cart = { uuid: string; kind: Kind; note: string; discount: number; lines: Line[]; at?: string; phone: string; name: string; address: string; courier: string; fee: number | null };
const empty = (): Cart => ({ uuid: uuid(), kind: "hall", note: "", discount: 0, lines: [], phone: "", name: "", address: "", courier: "", fee: null });
const stored = <T,>(k: string, d: T): T => {
  try { return JSON.parse(local.get(k) ?? "null") ?? d; } catch { return d; }
};
const subtotal = (c: Cart) => c.lines.reduce((s, l) => s + l.unit * l.qty, 0);

function ModPicker({ p, onAdd, onClose }: { p: Product; onAdd: (m: Mod[]) => void; onClose: () => void }) {
  // Majburiy bitta tanlovda birinchi variant oldindan belgilanadi.
  const [sel, setSel] = useState<number[]>(p.groups.filter((g) => g.min === 1 && g.max === 1).map((g) => g.modifiers[0].id));
  const mods = p.groups.flatMap((g) => g.modifiers).filter((m) => sel.includes(m.id));
  const count = (ids: Mod[]) => ids.filter((m) => sel.includes(m.id)).length;
  const ok = p.groups.every((g) => count(g.modifiers) >= g.min);
  return (
    <Modal title={p.name} onClose={onClose}>
      {p.groups.map((g) => (
        <section key={g.id}>
          <h3>{g.name} <small>{g.min === g.max ? `${g.min} ta tanlang` : g.min ? `${g.min}-${g.max} ta` : `ixtiyoriy, ${g.max} tagacha`}</small></h3>
          <div className="chips">{g.modifiers.map((m) => {
            const on = sel.includes(m.id);
            return <button key={m.id} className={on ? "on" : ""} disabled={!on && g.max > 1 && count(g.modifiers) >= g.max}
              onClick={() => {
                if (g.max === 1) {
                  const rest = sel.filter((i) => !g.modifiers.some((x) => x.id === i));
                  setSel(on && g.min === 0 ? rest : [...rest, m.id]);
                } else setSel(on ? sel.filter((i) => i !== m.id) : [...sel, m.id]);
              }}>{m.name}{m.price ? ` +${money(m.price)}` : ""}</button>;
          })}</div>
        </section>
      ))}
      <button className="primary" disabled={!ok} onClick={() => onAdd(mods)}>
        Qo'shish · {money(p.price + mods.reduce((s, m) => s + m.price, 0))} so'm</button>
    </Modal>
  );
}

function Pay({ cart, total, fee, onDone, onClose, onStale }: { cart: Cart; total: number; fee: number; onDone: (o: Order) => void; onClose: () => void; onStale: () => void }) {
  const [card, setCard] = useState(0);
  const [qr, setQr] = useState(0);
  const [given, setGiven] = useState<number | null>(null);
  const a = useAction();
  const cash = total - card - qr;
  const cashGiven = given ?? Math.max(cash, 0);
  const change = cashGiven - cash;
  const notes = [...new Set([5000, 10000, 50000, 100000, 200000].map((n) => Math.ceil(cash / n) * n))].filter((n) => n > cash).slice(0, 4);
  const send = () => a.run(async () => {
    try {
      onDone(await api<Order>("orders", {
        uuid: cart.uuid, kind: cart.kind, note: cart.note, discount: cart.discount, total, card, qr, cash_given: cashGiven, delivery_fee: fee, courier: cart.courier,
        customer: cart.phone.trim() ? { phone: cart.phone, name: cart.name, address: cart.address } : null,
        items: cart.lines.map((l) => ({ product_id: l.product_id, qty: l.qty, modifiers: l.mods.map((m) => m.id) })),
      }));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) onStale();
      throw e;
    }
  });
  return (
    <Modal title={`To'lov: ${money(total)} so'm`} onClose={() => !a.busy && onClose()}>
      <div className="chips big">
        <button className={!card && !qr ? "on" : ""} onClick={() => { setCard(0); setQr(0); setGiven(null); }}>Naqd</button>
        <button className={total > 0 && card === total ? "on" : ""} onClick={() => { setCard(total); setQr(0); setGiven(null); }}>Karta</button>
        <button className={total > 0 && qr === total ? "on" : ""} onClick={() => { setQr(total); setCard(0); setGiven(null); }}>QR (Click/Payme)</button>
      </div>
      <div className="grid2">
        <MoneyInput label="Karta" value={card} onChange={(n) => { setCard(n); setGiven(null); }} />
        <MoneyInput label="QR" value={qr} onChange={(n) => { setQr(n); setGiven(null); }} />
      </div>
      {cash > 0 && <>
        <MoneyInput label={`Naqd berildi (kerak: ${money(cash)})`} value={cashGiven} onChange={setGiven} autoFocus />
        <div className="chips"><button onClick={() => setGiven(cash)}>Aniq</button>
          {notes.map((n) => <button key={n} onClick={() => setGiven(n)}>{money(n)}</button>)}</div>
      </>}
      <p className={"change" + (change < 0 || cash < 0 ? " neg" : "")}>
        {cash < 0 ? "Karta/QR summasi chekdan katta" : change < 0 ? `Yetmayapti: ${money(-change)}` : `Qaytim: ${money(change)} so'm`}</p>
      <Err text={a.error} />
      <button className="primary" disabled={a.busy || cash < 0 || change < 0} onClick={send}>{a.busy ? "Saqlanmoqda…" : "To'lovni qabul qilish"}</button>
    </Modal>
  );
}

function CustomerForm({ cart, fee, couriers, save, close }: { cart: Cart; fee: number; couriers: string[]; save: (c: Partial<Cart>) => void; close: () => void }) {
  const [f, set] = useState({ phone: cart.phone, name: cart.name, address: cart.address, courier: cart.courier, fee });
  const [found, setFound] = useState<Customer[]>([]);
  const digits = f.phone.replace(/\D/g, "");
  useEffect(() => {
    if (digits.length < 4) return setFound([]);
    let live = true;
    const t = setTimeout(() => api<Customer[]>("customers?q=" + digits).then((l) => live && setFound(l.slice(0, 4)), () => {}), 300);
    return () => { live = false; clearTimeout(t); };
  }, [digits]);
  const delivery = cart.kind === "delivery";
  return <Modal title="Mijoz" onClose={close}><form onSubmit={(e) => { e.preventDefault(); save(f); }}>
    <label>Telefon<input required={delivery} autoFocus type="tel" value={f.phone} placeholder="90 123 45 67" onChange={(e) => set({ ...f, phone: e.target.value })} /></label>
    {found.filter((c) => c.phone !== digits).map((c) => <button type="button" className="heldrow" key={c.phone} onClick={() => set({ ...f, phone: c.phone, name: c.name, address: c.address })}><span><b>{c.name || c.phone}</b><small>{c.phone} · {c.address}</small></span><small>{c.count} chek</small></button>)}
    <label>Ism<input value={f.name} maxLength={100} onChange={(e) => set({ ...f, name: e.target.value })} /></label>
    {delivery && <><label>Manzil<input required value={f.address} maxLength={200} onChange={(e) => set({ ...f, address: e.target.value })} /></label>
      <div className="grid2"><MoneyInput label="Yetkazish narxi (so'm)" value={f.fee} onChange={(n) => set({ ...f, fee: n })} />
        <label>Kuryer<input list="couriers" value={f.courier} maxLength={60} onChange={(e) => set({ ...f, courier: e.target.value })} /><datalist id="couriers">{couriers.map((c) => <option key={c} value={c} />)}</datalist></label></div></>}
    <div className="actions">{cart.phone && <button type="button" onClick={() => save({ phone: "", name: "", address: "", courier: "", fee: null })}>Olib tashlash</button>}<button className="primary">Saqlash</button></div></form></Modal>;
}

export function Pos({ shop }: { shop: string }) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const [cat, setCat] = useState(0);
  const [q, setQ] = useState("");
  const [cart, setCart] = useState<Cart>(() => ({ ...empty(), ...stored<Partial<Cart>>("cart", {}) }));
  const [held, setHeld] = useState<Cart[]>(() => stored<Cart[]>("held", []).map((h) => ({ ...empty(), ...h })));
  const [pick, setPick] = useState<Product | null>(null);
  const [dlg, setDlg] = useState<"" | "pay" | "discount" | "held" | "customer">("");
  const [done, setDone] = useState<Order | null>(null);
  const [error, setError] = useState("");

  const [pics, setPics] = useState<Record<string, string>>({});
  useEffect(() => { api<Record<string, string>>("images").then(setPics, () => {}); }, []);
  const load = () => api<Menu>("menu").then((m) => { setMenu(m); setError(""); }, (e) => setError(msg(e)));
  useEffect(() => { load(); }, []);
  useEffect(() => local.set("cart", JSON.stringify(cart)), [cart]);
  useEffect(() => local.set("held", JSON.stringify(held)), [held]);

  const sub = subtotal(cart);
  const fee = cart.kind === "delivery" ? cart.fee ?? menu?.delivery_fee ?? 0 : 0;
  const total = Math.max(sub - cart.discount, 0) + fee;
  const needCustomer = cart.kind === "delivery" && (!cart.phone.trim() || !cart.address.trim());
  // Menyu o'zgarganda savatdagi eski narxlar yangilanadi, yo'q taomlar belgilanadi.
  const stale = useMemo(() => {
    const bad = new Set<string>();
    if (menu) for (const l of cart.lines) {
      const p = menu.products.find((x) => x.id === l.product_id);
      const all = p?.groups.flatMap((g) => g.modifiers) ?? [];
      const mods = l.mods.map((m) => all.find((x) => x.id === m.id));
      if (!p || mods.some((m) => !m) || p.price + mods.reduce((s, m) => s + m!.price, 0) !== l.unit) bad.add(l.key);
    }
    return bad;
  }, [menu, cart.lines]);

  const add = (p: Product, mods: Mod[]) => {
    const key = [p.id, ...mods.map((m) => m.id).sort((a, b) => a - b)].join("-");
    const unit = p.price + mods.reduce((s, m) => s + m.price, 0);
    setCart((c) => {
      const same = c.lines.find((l) => l.key === key && l.unit === unit);
      // Savat tarkibi o'zgarsa chegirma qayta kiritiladi.
      return { ...c, discount: 0, lines: same
        ? c.lines.map((l) => (l === same ? { ...l, qty: Math.min(l.qty + 1, 999) } : l))
        : [...c.lines.filter((l) => l.key !== key), { key, product_id: p.id, name: p.name, mods, unit, qty: 1 }] };
    });
    setPick(null);
  };
  const qty = (key: string, d: number) => setCart((c) => ({ ...c, discount: 0,
    lines: c.lines.map((l) => (l.key === key ? { ...l, qty: Math.min(l.qty + d, 999) } : l)).filter((l) => l.qty > 0) }));

  if (!menu) return <Err text={error} />;
  const active = menu.categories.some((c) => c.id === cat) ? cat : menu.categories[0]?.id;
  const s = q.trim().toLowerCase();
  const shown = menu.products.filter((p) => (s ? p.name.toLowerCase().includes(s) : p.category_id === active));
  const cap = Math.floor((sub * menu.max_discount_pct) / 100);

  return (
    <div className="pos">
      <section className="menu">
        <div className="bar">
          <div className="chips">{menu.categories.map((c) => (
            <button key={c.id} className={!s && c.id === active ? "on" : ""} onClick={() => { setCat(c.id); setQ(""); }}>{c.name}</button>))}</div>
          <input type="search" placeholder="Qidirish" aria-label="Qidirish" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="tiles">{shown.map((p) => (
          <button key={p.id} onClick={() => (p.groups.length ? setPick(p) : add(p, []))}>
            <span className="img">{pics[p.id] ? <img src={pics[p.id]} alt="" /> : <Food name={p.combo?.length ? "kombo" : p.name} category={menu.categories.find((c) => c.id === p.category_id)?.name} />}
              {p.left != null && p.left <= 5 && <em>{p.left ? `${p.left} ta qoldi` : "tugagan"}</em>}</span>
            <span className="t">{p.name}{!!p.combo?.length && <small>{p.combo.map((c) => `${c.qty}× ${c.name}`).join(", ")}</small>}</span><b>{money(p.price)}</b></button>))}
          {!shown.length && <p className="muted">{menu.products.length ? "Taom topilmadi" : "Menyu bo'sh. Boshqaruv bo'limida taom qo'shing."}</p>}
        </div>
      </section>
      <aside className="cart">
        <div className="chips seg">{(Object.keys(kinds) as Kind[]).map((k) => (
          <button key={k} className={cart.kind === k ? "on" : ""} onClick={() => setCart({ ...cart, kind: k })}>{kinds[k]}</button>))}</div>
        <button className={"who" + (needCustomer && cart.lines.length ? " need" : "")} onClick={() => setDlg("customer")}>{cart.phone ? <span><b>{cart.name || cart.phone}</b><small>{[cart.name && cart.phone, cart.kind === "delivery" && (cart.address || "manzil kiritilmagan"), cart.courier].filter(Boolean).join(" · ")}</small></span> : cart.kind === "delivery" ? "Mijoz va manzilni kiriting" : "+ Mijoz (ixtiyoriy)"}</button>
        <ul>{cart.lines.map((l) => (
          <li key={l.key} className={stale.has(l.key) ? "stale" : ""}>
            <div><b>{l.name}</b>{l.mods.length > 0 && <small>{l.mods.map((m) => m.name).join(", ")}</small>}
              {stale.has(l.key) && <small className="neg">Menyuda o'zgargan: o'chirib, qayta kiriting</small>}</div>
            <div className="qty"><button aria-label="Kamaytirish" onClick={() => qty(l.key, -1)}>−</button><span>{l.qty}</span>
              <button aria-label="Ko'paytirish" onClick={() => qty(l.key, 1)}>+</button></div>
            <span className="num">{money(l.unit * l.qty)}</span>
          </li>))}
          {!cart.lines.length && <p className="empty">Savat bo'sh. Taomni bosing.</p>}
        </ul>
        <input placeholder="Oshxona uchun izoh" aria-label="Izoh" maxLength={200} value={cart.note} onChange={(e) => setCart({ ...cart, note: e.target.value })} />
        {fee > 0 && <div className="sumrow"><span>Yetkazish</span><span>{money(fee)}</span></div>}
        {cart.discount > 0 && <div className="sumrow"><span>Chegirma</span><span>-{money(cart.discount)}</span></div>}
        <div className="sumrow total"><span>Jami</span><span>{money(total)} so'm</span></div>
        <div className="actions">
          <button disabled={!cart.lines.length} onClick={() => setCart(empty())}>Tozalash</button>
          <button disabled={!cart.lines.length} onClick={() => setDlg("discount")}>Chegirma</button>
          <button disabled={!cart.lines.length && !held.length} onClick={() => {
            if (!cart.lines.length) return setDlg("held");
            setHeld([...held, { ...cart, at: new Date().toTimeString().slice(0, 5) }]);
            setCart(empty());
          }}>{cart.lines.length ? "Kutishga" : `Kutishda (${held.length})`}</button>
        </div>
        <button className="primary pay" disabled={!cart.lines.length || stale.size > 0} onClick={() => setDlg(needCustomer ? "customer" : "pay")}>To'lov</button>
      </aside>

      {pick && <ModPicker p={pick} onAdd={(m) => add(pick, m)} onClose={() => setPick(null)} />}
      {dlg === "pay" && <Pay cart={cart} total={total} fee={fee} onClose={() => setDlg("")} onStale={load}
        onDone={(o) => { setDlg(""); setCart(empty()); setDone(o); load(); }} />}
      {dlg === "customer" && <CustomerForm cart={cart} fee={fee} couriers={menu.couriers ?? []} close={() => setDlg("")} save={(c) => { setCart({ ...cart, ...c }); setDlg(""); }} />}
      {dlg === "discount" && <Modal title="Chegirma" onClose={() => setDlg("")}>
        <p>Ko'pi bilan {money(cap)} so'm ({menu.max_discount_pct}%)</p>
        <div className="chips">{[0, 5, 10, 15, 20].filter((p) => p <= menu.max_discount_pct).map((p) => (
          <button key={p} onClick={() => { setCart({ ...cart, discount: Math.floor((sub * p) / 100) }); setDlg(""); }}>{p}%</button>))}</div>
        <MoneyInput label="Yoki summa (so'm)" value={cart.discount} onChange={(n) => setCart({ ...cart, discount: Math.min(n, cap) })} autoFocus />
        <button className="primary" onClick={() => setDlg("")}>Tayyor</button>
      </Modal>}
      {dlg === "held" && <Modal title="Kutishdagi cheklar" onClose={() => setDlg("")}>
        {held.map((h) => <button className="heldrow" key={h.uuid} onClick={() => { setCart(h); setHeld(held.filter((x) => x !== h)); setDlg(""); }}>
          <span>{h.at} · {kinds[h.kind]} · {h.lines.map((l) => `${l.qty}× ${l.name}`).join(", ")}</span><b>{money(subtotal(h) - h.discount)}</b></button>)}
      </Modal>}
      {done && <Modal title="To'lov qabul qilindi" onClose={() => setDone(null)}>
        <p className="bignum">№ {done.number}</p>
        <p className="change">Qaytim: {money(done.cash_given - done.cash)} so'm</p>
        {done.print_errors?.map((e) => <Err key={e} text={e} />)}
        <div className={SITE ? "" : "grid2"}>{!SITE && <button onClick={() => printReceipt(shop, done)}>Oddiy printerda chiqarish</button>}
          <button className="primary full" autoFocus onClick={() => setDone(null)}>Yangi chek</button></div>
      </Modal>}
    </div>
  );
}
