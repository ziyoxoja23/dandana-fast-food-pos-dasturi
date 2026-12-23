// Sayt varianti: Rust server o'rniga claude.ai sahifasining `db` bazasi ishlaydi.
// Qoidalar server/src bilan bir xil bo'lishi kerak.
//   config/settings, config/users, config/menu
//   shifts/<id>            yopilgan smenada yakuniy hisob (final) ham saqlanadi
//   config/stock, stockmoves/<oy>, expenses/<oy>, customers/<telefon>, images/<taom>
//   orders/s<smena>-<n>    100 tadan chek: { shift, created, last, o: { <raqam>: chek } }
import { ApiError, CATEGORIES, Category, Customer, Expense, Ingredient, kinds, Kind, Menu, money, NOT_EXPENSE, Order, Product, Report, Row, Shift, StockMove, Ticket, Totals, User } from "./api";

type Snap = { id: string; exists: boolean; data(): any };
type Query = { where(f: string, op: string, v: unknown): Query; orderBy(f: string, d?: string): Query; limit(n: number): Query; get(): Promise<{ docs: Snap[] }> };
type Doc = { get(): Promise<Snap>; set(d: object): Promise<void>; update(d: object): Promise<void>; acquire(o: object): Promise<{ acquired: boolean }> };
type DB = { doc(p: string): Doc; collection(p: string): Query };

type DbUser = { id: number; name: string; role: User["role"]; active: boolean; salt: string; hash: string };
type Move = { at: string; user: string; amount: number; note: string; category?: string };
type DbShift = { id: number; opened_at: string; opened_by: string; opening_cash: number; moves: Move[]; closed_at: string | null; closed_by?: string; counted_cash?: number; final?: Shift };
type DbItem = Order["items"][number] & { product_id: number; cost?: number };
type DbOrder = Omit<Order, "items"> & { uuid: string; shift_id: number; refund_shift_id: number | null; refund_by?: string; cost?: number; usage?: [number, number][]; restocked?: boolean; items: DbItem[] };
type Chunk = { shift: number; created: string; last: string; o: Record<string, DbOrder> };
type Settings = { shop: string; footer: string; max_discount_pct: string; couriers?: string; delivery_fee?: string };
type Stock = { next: number; list: Ingredient[] };
type Expenses = { month: string; list: Expense[] };
type DbMenu = { next: number; categories: Category[]; products: Product[] };

const fail = (status: number, m: string) => new ApiError(status, m);
const clean = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

let dbp: Promise<DB> | null = null;
function timeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((ok, no) => {
    const t = setTimeout(() => no(fail(0, "Baza javob bermayapti. Internetni tekshirib, qayta urinib ko'ring")), ms);
    p.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); no(e); });
  });
}
/** Baza chaqiruvi: vaqtinchalik xatoda bir marta takrorlanadi, xato matni o'zbekchaga o'giriladi. */
async function call<T>(f: (db: DB) => Promise<T>): Promise<T> {
  dbp ??= Promise.resolve((window as any).claude?.use("db")).then((d) => {
    if (!d) throw fail(0, "Bazaga ulanib bo'lmadi. claude.ai hisobingizga kirib, sahifani qayta oching");
    return d as DB;
  });
  let db: DB;
  try { db = await timeout(dbp, 20000); } catch (e) { dbp = null; throw e; }
  for (let i = 0; ; i++) {
    try { return await timeout(f(db), 12000); } catch (e: any) {
      if (e instanceof ApiError) throw e;
      if (e?.code === "unavailable" && !i) { await new Promise((r) => setTimeout(r, 400 + Math.random() * 600)); continue; }
      if (e?.code === "quota_exceeded") throw fail(507, "Baza to'lgan: yangi ma'lumot saqlanmadi");
      if (e?.code === "invalid_argument") throw fail(403, "Saqlanmadi: bu sahifada yozish huquqingiz yo'q yoki ma'lumot juda katta");
      throw fail(0, `Baza xatosi (${e?.code ?? "noma'lum"}). Qayta urinib ko'ring`);
    }
  }
}
const read = <T,>(path: string) => call(async (db) => { const s = await db.doc(path).get(); return s.exists ? (clean(s.data()) as T) : null; });
const write = (path: string, d: object) => call((db) => db.doc(path).set(clean(d)));
const query = <T,>(coll: string, f: (q: Query) => Query) => call(async (db) => (await f(db.collection(coll)).get()).docs.map((d) => clean(d.data()) as T));

/** Yozuvlar navbat bilan: bir oynada ketma-ket, qurilmalar orasida qisqa qulf orqali. */
const holder = crypto.randomUUID();
let queue: Promise<unknown> = Promise.resolve();
function locked<T>(f: () => Promise<T>): Promise<T> {
  const run = async () => {
    for (let i = 0; !(await call((db) => db.doc("locks/till").acquire({ holder, ttlMs: 5000 }))).acquired; i++) {
      if (i > 12) throw fail(409, "Boshqa kassa band. Qayta urinib ko'ring");
      await new Promise((r) => setTimeout(r, 600));
    }
    return f();
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

const now = () => {
  const d = new Date(), p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const text = (s: unknown, what: string) => {
  const t = String(s ?? "").trim();
  if (!t || t.length > 100) throw fail(400, `${what}: 1-100 ta belgi kiriting`);
  return t;
};
const sum = (n: unknown, what: string) => {
  if (!Number.isSafeInteger(n) || (n as number) < 0 || (n as number) > 1e9) throw fail(400, `${what}: summa noto'g'ri`);
  return n as number;
};

async function hash(pin: string, salt: string) {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const b = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: 200000 }, k, 256);
  return Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
}
async function newPin(pin: string) {
  if (!/^\d{4,8}$/.test(pin)) throw fail(400, "PIN 4-8 ta raqamdan iborat bo'lsin");
  const salt = crypto.randomUUID();
  return { salt, hash: await hash(pin, salt) };
}
const fails = new Map<number, { n: number; at: number }>();
async function checkPin(users: DbUser[], id: number, pin: string) {
  const f = fails.get(id);
  if (f && f.n >= 5 && Date.now() - f.at < 60000) throw fail(429, "Ko'p xato PIN. 1 daqiqa kuting");
  const u = users.find((x) => x.id === id && x.active);
  if (u && (await hash(pin, u.salt)) === u.hash) { fails.delete(id); return u; }
  fails.set(id, { n: f && Date.now() - f.at < 60000 ? f.n + 1 : 1, at: Date.now() });
  throw fail(403, "PIN noto'g'ri");
}
const pub = (u: DbUser): User => ({ id: u.id, name: u.name, role: u.role, active: u.active });
const getUsers = async () => (await read<{ list: DbUser[] }>("config/users"))?.list ?? [];
const getSettings = async (): Promise<Settings> => (await read<Settings>("config/settings")) ?? { shop: "Dandana POS", footer: "", max_discount_pct: "10" };
const getMenu = async (): Promise<DbMenu> => (await read<DbMenu>("config/menu")) ?? { next: 1, categories: [], products: [] };
const getStock = async (): Promise<Stock> => (await read<Stock>("config/stock")) ?? { next: 1, list: [] };
/** Bitta porsiya sarfi; kombo tarkibidagi taomlar retsepti ham qo'shiladi. */
function usageOf(p: Product, all: Product[]) {
  const m = new Map<number, number>();
  const add = (x: Product | undefined, n: number) => x?.recipe?.forEach((r) => m.set(r.ingredient_id, (m.get(r.ingredient_id) ?? 0) + r.qty * n));
  add(p, 1);
  p.combo?.forEach((c) => add(all.find((x) => x.id === c.product_id), c.qty));
  return m;
}
const costOf = (u: Map<number, number>, s: Stock) => Math.round([...u].reduce((t, [i, q]) => t + q * (s.list.find((x) => x.id === i)?.cost ?? 0), 0) / 1000);
function enrich(p: Product, m: DbMenu, s: Stock, admin: boolean): Product {
  const u = usageOf(p, m.products);
  return { ...p, combo: p.combo?.map((c) => ({ ...c, name: m.products.find((x) => x.id === c.product_id)?.name ?? "?" })) ?? [], recipe: admin ? p.recipe ?? [] : [],
    cost: admin ? costOf(u, s) : null, left: u.size ? Math.min(...[...u].map(([i, q]) => Math.max(0, Math.floor((s.list.find((x) => x.id === i)?.stock ?? 0) / q)))) : null };
}
async function moveStock(usage: [number, number][], sign: number) {
  if (!usage.length) return;
  const s = await getStock();
  for (const [i, q] of usage) { const x = s.list.find((y) => y.id === i); if (x) x.stock += sign * q; }
  await write("config/stock", s);
}
const month = (t: string) => t.slice(0, 7);
async function append(coll: string, m: string, row: object) {
  const d = await read<{ month: string; list: object[] }>(`${coll}/${m}`);
  await write(`${coll}/${m}`, { month: m, list: [...(d?.list ?? []), row] });
}
const phoneOf = (s: string) => {
  let d = String(s ?? "").replace(/\D/g, "");
  if (d.length === 9) d = "998" + d;
  if (d.length < 10 || d.length > 15) throw fail(400, "Telefon raqami noto'g'ri");
  return d;
};
const sorted = <T extends { sort: number; id: number }>(a: T[]) => [...a].sort((x, y) => x.sort - y.sort || x.id - y.id);

const shiftPath = (id: number) => "shifts/" + id;
const lastShift = async () => (await query<DbShift>("shifts", (q) => q.orderBy("id", "desc").limit(1)))[0] ?? null;
async function openShift() {
  const s = await lastShift();
  if (!s || s.closed_at) throw fail(409, "Avval smena oching");
  return s;
}
/** `from` dan keyin o'zgargan (sotilgan yoki qaytarilgan) cheklar. */
const ordersSince = async (from: string, to?: string) =>
  (await query<Chunk>("orders", (q) => { const x = q.where("last", ">=", from); return (to ? x.where("created", "<", to) : x).limit(1000); }))
    .flatMap((c) => Object.values(c.o));
const totals = (os: DbOrder[]): Totals => os.reduce((t, o) => ({ count: t.count + 1, total: t.total + o.total, cash: t.cash + o.cash,
  card: t.card + o.card, qr: t.qr + o.qr, discount: t.discount! + o.discount }), { count: 0, total: 0, cash: 0, card: 0, qr: 0, discount: 0 } as Totals);

async function summary(s: DbShift): Promise<Shift> {
  if (s.final) return s.final;
  const os = await ordersSince(s.opened_at);
  const sales = totals(os.filter((o) => o.shift_id === s.id)), refunds = totals(os.filter((o) => o.refund_shift_id === s.id));
  const cash_in = s.moves.reduce((n, m) => n + Math.max(m.amount, 0), 0), cash_out = -s.moves.reduce((n, m) => n + Math.min(m.amount, 0), 0);
  return { id: s.id, opened_at: s.opened_at, opened_by: s.opened_by, opening_cash: s.opening_cash, closed_at: null, closed_by: null,
    sales, refunds, cash_in, cash_out, expected_cash: s.opening_cash + sales.cash - refunds.cash + cash_in - cash_out };
}

function demoMenu(): DbMenu {
  const m: DbMenu = { next: 1, categories: [], products: [] };
  const id = () => m.next++;
  const list: [string, [string, number][]][] = [
    ["Burgerlar", [["Gamburger", 28000], ["Chizburger", 32000], ["Dabl burger", 45000]]],
    ["Lavash", [["Lavash mol go'shti", 34000], ["Lavash tovuq", 30000]]],
    ["Hot-dog", [["Hot-dog klassik", 15000], ["Hot-dog dabl", 22000]]],
    ["Garnirlar", [["Kartoshka fri", 14000], ["Naggets 6 dona", 20000]]],
    ["Ichimliklar", [["Coca-Cola 0.5L", 9000], ["Choy", 5000], ["Suv 0.5L", 4000]]],
  ];
  list.forEach(([name, items], sort) => {
    const category_id = id();
    m.categories.push({ id: category_id, name, sort, active: true });
    items.forEach(([n, price], i) => {
      const g = (gn: string, min: number, max: number, mods: [string, number][]) => ({ id: id(), name: gn, min, max, modifiers: mods.map(([a, p]) => ({ id: id(), name: a, price: p })) });
      const groups = [];
      if (name === "Lavash") groups.push(g("O'lcham", 1, 1, [["Standart", 0], ["Katta", 8000]]));
      if (name === "Lavash" || name === "Burgerlar") groups.push(g("Qo'shimcha", 0, 3, [["Pishloq", 5000], ["Xalapeno", 3000], ["Piyozsiz", 0]]));
      m.products.push({ id: id(), category_id, name: n, price, sort: i, active: true, groups });
    });
  });
  return m;
}

const forSale = (m: DbMenu) => {
  const categories = sorted(m.categories.filter((c) => c.active));
  return { categories, products: sorted(m.products.filter((p) => p.active && categories.some((c) => c.id === p.category_id))) };
};
const chunkPath = (shift: number, number: number) => `orders/s${shift}-${Math.floor((number - 1) / 100)}`;

async function createOrder(u: DbUser, b: any): Promise<Order> {
  if (!b.items?.length || b.items.length > 200) throw fail(400, "Chek bo'sh yoki juda uzun");
  if (!(b.kind in kinds)) throw fail(400, "Buyurtma turi noto'g'ri");
  sum(b.discount, "Chegirma"); sum(b.card, "Karta"); sum(b.qr, "QR"); sum(b.cash_given, "Naqd");
  const delivery = b.kind === "delivery", clip = (s: unknown, n = 200) => String(s ?? "").trim().slice(0, n);
  const fee = delivery ? sum(b.delivery_fee ?? 0, "Yetkazish narxi") : 0;
  const phone = String(b.customer?.phone ?? "").trim() ? phoneOf(b.customer.phone) : null;
  const address = delivery ? clip(b.customer?.address) : "";
  if (delivery && !phone) throw fail(400, "Yetkazish uchun mijoz telefonini kiriting");
  if (delivery && !address) throw fail(400, "Yetkazish manzilini kiriting");
  const [shift, menu, settings, stock] = await Promise.all([openShift(), getMenu(), getSettings(), getStock()]);
  const usage = new Map<number, number>();
  const saved = (await query<Chunk>("orders", (q) => q.orderBy("created", "desc").limit(3))).flatMap((c) => Object.values(c.o));
  const old = saved.find((o) => o.uuid === b.uuid);
  if (old) {
    // Javob kelmay qolib takrorlangan so'rov ikkinchi chek yaratmaydi.
    const same = old.total === b.total && old.items.length === b.items.length && old.items.every((x, i) => x.product_id === b.items[i].product_id && x.qty === b.items[i].qty);
    if (same) return old;
    throw fail(409, `Bu savat № ${old.number} chek bilan to'langan. "Cheklar" bo'limini tekshiring va savatni tozalang`);
  }
  const live = forSale(menu).products;
  const items = b.items.map((it: { product_id: number; qty: number; modifiers: number[] }) => {
    if (!Number.isInteger(it.qty) || it.qty < 1 || it.qty > 999) throw fail(400, "Miqdor 1-999 oralig'ida bo'lsin");
    const p = live.find((x) => x.id === it.product_id);
    if (!p) throw fail(409, "Taom menyudan olib tashlangan. Chekdan o'chirib, qayta kiriting");
    const mods: { name: string; price: number }[] = [];
    const parts = (p.combo ?? []).map((c) => ({ name: `${c.qty} x ${menu.products.find((x) => x.id === c.product_id)?.name ?? "?"}`, price: 0 }));
    for (const g of p.groups) {
      const sel = g.modifiers.filter((m) => it.modifiers.includes(m.id));
      if (sel.length < g.min || sel.length > g.max) throw fail(409, `${p.name}: "${g.name}" bo'yicha ${g.min}-${g.max} ta tanlov kerak`);
      mods.push(...sel.map(({ name, price }) => ({ name, price })));
    }
    if (mods.length !== it.modifiers.length) throw fail(409, `${p.name}: variantlar o'zgargan. Taomni qayta kiriting`);
    const unit_price = p.price + mods.reduce((s, m) => s + m.price, 0);
    const use = usageOf(p, menu.products);
    use.forEach((q, i) => usage.set(i, (usage.get(i) ?? 0) + q * it.qty));
    return { product_id: p.id, name: p.name, mods: [...parts, ...mods], cost: costOf(use, stock) * it.qty, unit_price, qty: it.qty, total: unit_price * it.qty };
  });
  const food = items.reduce((s: number, i: { total: number }) => s + i.total, 0);
  const subtotal = food + fee;
  if (b.discount > food) throw fail(400, "Chegirma chek summasidan katta");
  const cap = Number(settings.max_discount_pct) || 0;
  if (u.role !== "admin" && b.discount * 100 > food * cap) throw fail(403, `Kassir uchun chegirma ${cap}% dan oshmaydi`);
  const total = subtotal - b.discount, cash = total - b.card - b.qr;
  if (total !== b.total) throw fail(409, `Narxlar o'zgargan: yangi summa ${money(total)} so'm`);
  if (cash < 0) throw fail(400, "Karta/QR summasi chekdan katta");
  if (b.cash_given < cash) throw fail(400, `To'lov yetarli emas: yana ${money(cash - b.cash_given)} so'm`);
  const number = saved.filter((o) => o.shift_id === shift.id).reduce((n, o) => Math.max(n, o.number), 0) + 1;
  const at = now();
  const o: DbOrder = { id: shift.id * 100000 + number, uuid: b.uuid, shift_id: shift.id, number, kind: b.kind as Kind, note: String(b.note ?? "").trim().slice(0, 200),
    created_at: at, cashier: u.name, subtotal, discount: b.discount, total, cash, card: b.card, qr: b.qr, cash_given: b.cash_given,
    refunded_at: null, refund_reason: null, refund_shift_id: null, items,
    status: "new", delivery_fee: fee, address, courier: delivery ? clip(b.courier, 60) : "", phone, customer: clip(b.customer?.name) || null,
    cost: items.reduce((s: number, i: { cost: number }) => s + i.cost, 0), usage: [...usage] };
  const path = chunkPath(shift.id, number);
  if ((number - 1) % 100 === 0) await write(path, { shift: shift.id, created: at, last: at, o: { [number]: o } } satisfies Chunk);
  else await call((db) => db.doc(path).update(clean({ last: at, o: { [number]: o } })));
  // Chek saqlandi: quyidagi xatolar sotuvni bekor qilmaydi, kassirga ko'rsatiladi.
  const print_errors: string[] = [];
  await Promise.all([
    moveStock([...usage], -1).catch(() => print_errors.push("Ombor qoldig'i yangilanmadi")),
    phone && (async () => {
      const c = await read<Customer>("customers/" + phone);
      await write("customers/" + phone, { phone, name: o.customer || c?.name || "", address: clip(b.customer.address) || c?.address || "", count: (c?.count ?? 0) + 1, total: (c?.total ?? 0) + total, last: at } satisfies Customer);
    })().catch(() => print_errors.push("Mijoz ma'lumoti yangilanmadi")),
  ]);
  return { ...o, print_errors };
}

const addDays = (day: string, n: number) => {
  const d = new Date(day + "T12:00:00");
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
async function report(from: string, to: string): Promise<Report> {
  const end = addDays(to, 1), len = Math.round((Date.parse(end) - Date.parse(from)) / 864e5);
  if (!(len >= 1 && len <= 400)) throw fail(400, "Davr 1-400 kun bo'lsin");
  const before = addDays(from, -len);
  const months = (q: Query) => q.where("month", ">=", month(from)).where("month", "<=", month(to));
  const [os, dbShifts, ex, mv] = await Promise.all([ordersSince(before, end), query<DbShift>("shifts", (q) => q.where("opened_at", "<", end).orderBy("opened_at", "desc").limit(1000)),
    query<Expenses>("expenses", months), query<{ list: StockMove[] }>("stockmoves", months)]);
  const shifts = dbShifts.filter((s) => !s.closed_at || s.closed_at >= from);
  const within = (t: string | null | undefined, a = from, b = end) => !!t && t >= a && t < b;
  const sold = os.filter((o) => within(o.created_at)), back = os.filter((o) => within(o.refunded_at)), kept = sold.filter((o) => !o.refunded_at);
  const group = <T,>(list: T[], key: (x: T) => string, val: (x: T) => number): Row[] => {
    const m = new Map<string, Row>();
    for (const x of list) { const k = key(x), r = m.get(k) ?? { name: k, count: 0, total: 0 }; m.set(k, { name: k, count: r.count + 1, total: r.total + val(x) }); }
    return [...m.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
  };
  const by = (key: (o: DbOrder) => string) => group(kept, key, (o) => o.total);
  const products = new Map<string, Report["products"][number]>();
  for (const i of kept.flatMap((o) => o.items)) {
    const p = products.get(i.name) ?? { name: i.name, qty: 0, total: 0, cost: 0 };
    products.set(i.name, { name: i.name, qty: p.qty + i.qty, total: p.total + i.total, cost: p.cost + (i.cost ?? 0) });
  }
  const spentRows = [...ex.flatMap((e) => e.list).filter((e) => within(e.day)).map((e) => ({ category: e.category, amount: e.amount })),
    ...shifts.flatMap((s) => s.moves).filter((m) => m.amount < 0 && within(m.at)).map((m) => ({ category: m.category || "Boshqa", amount: -m.amount }))];
  const expenses = group(spentRows, (e) => e.category, (e) => e.amount).sort((a, b) => b.total - a.total);
  const add = (a: DbOrder[], f: (o: DbOrder) => number) => a.reduce((s, o) => s + f(o), 0);
  const sales = totals(sold), refunds = totals(back);
  const cost = add(sold, (o) => o.cost ?? 0) - add(back.filter((o) => o.restocked), (o) => o.cost ?? 0);
  const loss = mv.flatMap((m) => m.list).filter((m) => within(m.at) && m.kind !== "purchase").reduce((s, m) => s + (m.kind === "writeoff" ? m.total : -m.total), 0);
  const spent = expenses.filter((e) => !NOT_EXPENSE.includes(e.name)).reduce((s, e) => s + e.total, 0);
  return { sales, refunds, expenses, cost, loss, spent, profit: sales.total - refunds.total - cost - loss - spent,
    prev: add(os.filter((o) => within(o.created_at, before, from)), (o) => o.total) - add(os.filter((o) => within(o.refunded_at, before, from)), (o) => o.total),
    products: [...products.values()].sort((a, b) => b.total - a.total),
    days: by((o) => o.created_at.slice(0, 10)), hours: by((o) => o.created_at.slice(11, 13)), cashiers: by((o) => o.cashier), kinds: by((o) => o.kind),
    shifts: await Promise.all(shifts.map(summary)) };
}

export async function handle(path: string, b: any, token: string): Promise<unknown> {
  const [route, qs] = path.split("?");
  if (route === "status") {
    const [users, s] = await Promise.all([getUsers(), getSettings()]);
    return { needs_setup: !users.length, shop: s.shop, users: users.filter((u) => u.active).map(pub).sort((x, y) => x.name.localeCompare(y.name)) };
  }
  if (route === "setup") {
    const shop = text(b.shop, "Oshxona nomi"), name = text(b.name, "Ism"), pin = await newPin(b.pin);
    return locked(async () => {
      if ((await getUsers()).length) throw fail(409, "Dastur allaqachon sozlangan");
      const u: DbUser = { id: 1, name, role: "admin", active: true, ...pin };
      await write("config/settings", { shop, footer: "Yoqimli ishtaha!", max_discount_pct: "10" });
      if (b.demo) await write("config/menu", demoMenu());
      // Foydalanuvchi oxirida: yarim yo'lda uzilsa sozlashni qaytadan boshlash mumkin.
      await write("config/users", { list: [u] });
      return { token: "1", user: pub(u) };
    });
  }
  const users = await getUsers();
  if (route === "login") {
    const u = await checkPin(users, b.user_id, b.pin);
    return { token: String(u.id), user: pub(u) };
  }
  if (route === "logout") return {};
  const u = users.find((x) => String(x.id) === token && x.active);
  if (!u) throw fail(401, "Qaytadan kiring");
  const admin = u.role === "admin";
  if (route.startsWith("admin/") && !admin) throw fail(403, "Faqat administrator uchun");

  const st = route.match(/^orders\/(\d+)\/status$/);
  if (st) {
    if (!["new", "ready", "done"].includes(b.status)) throw fail(400, "Holat noto'g'ri");
    const id = Number(st[1]), number = id % 100000;
    await call((db) => db.doc(chunkPath(Math.floor(id / 100000), number)).update({ last: now(), o: { [number]: { status: b.status } } }));
    return {};
  }
  if (route === "kitchen") {
    const d = new Date(Date.now() - 864e5), since = addDays(now().slice(0, 10), -1) + " " + d.toTimeString().slice(0, 8);
    return (await ordersSince(since)).filter((o) => !o.refunded_at && o.created_at >= since && (o.status === "new" || o.status === "ready")).sort((x, y) => x.id - y.id)
      .map(({ id, number, kind, note, status, created_at, items }) => ({ id, number, kind, note, status, created_at, items: items.map(({ name, qty, mods }) => ({ name, qty, mods })) }) as Ticket);
  }
  if (u.role === "kitchen") throw fail(403, "Oshpaz uchun faqat oshxona ekrani ochiq");

  const refund = route.match(/^orders\/(\d+)\/refund$/);
  if (refund) {
    const reason = text(b.reason, "Sabab"), by = admin ? u : await checkPin(users, b.admin_id, b.admin_pin);
    if (by.role !== "admin") throw fail(403, "Administrator PIN kodi kerak");
    return locked(async () => {
      const id = Number(refund[1]), number = id % 100000, p = chunkPath(Math.floor(id / 100000), number);
      const [s, c] = await Promise.all([openShift(), read<Chunk>(p)]);
      const o = c?.o[number];
      if (!o) throw fail(404, "Chek topilmadi");
      if (o.refunded_at) throw fail(409, "Bu chek allaqachon qaytarilgan");
      const at = now(), patch = { refunded_at: at, refund_reason: reason, refund_shift_id: s.id, refund_by: by.name, restocked: !!b.restock };
      await call((db) => db.doc(p).update({ last: at, o: { [number]: patch } }));
      // Qaytarish yozildi: ombor yoki mijoz hisobidagi xato uni bekor qilmaydi.
      const cust = o.phone ? "customers/" + o.phone : null;
      const res = await Promise.allSettled([b.restock ? moveStock(o.usage ?? [], 1) : null, cust && read<Customer>(cust).then((x) => x && write(cust, { ...x, count: x.count - 1, total: x.total - o.total }))]);
      return { ...o, ...patch, print_errors: res.some((r) => r.status === "rejected") ? ["Ombor yoki mijoz hisobi yangilanmadi"] : [] };
    });
  }
  switch (route + (b === undefined ? "" : "!")) {
    case "menu": {
      const [m, s, k] = await Promise.all([getMenu(), getSettings(), getStock()]), sale = forSale(m);
      return { categories: sale.categories, products: sale.products.map((p) => enrich(p, m, k, false)), delivery_fee: Number(s.delivery_fee) || 0,
        couriers: (s.couriers ?? "").split(",").map((x) => x.trim()).filter(Boolean), max_discount_pct: admin ? 100 : Number(s.max_discount_pct) || 0 } satisfies Menu;
    }
    case "shift": {
      const s = await lastShift();
      if (!s || s.closed_at) return null;
      return admin ? summary(s) : { id: s.id, opened_at: s.opened_at, opened_by: s.opened_by, opening_cash: s.opening_cash };
    }
    case "shift/open!": {
      const cash = sum(b.cash, "Boshlang'ich naqd");
      return locked(async () => {
        const s = await lastShift();
        if (s && !s.closed_at) throw fail(409, "Smena allaqachon ochiq. Sahifani yangilang");
        const id = (s?.id ?? 0) + 1;
        await write(shiftPath(id), { id, opened_at: now(), opened_by: u.name, opening_cash: cash, moves: [], closed_at: null } satisfies DbShift);
        return { id };
      });
    }
    case "shift/close!": {
      const counted = sum(b.cash, "Sanalgan naqd");
      return locked(async () => {
        const s = await openShift(), at = now();
        const final: Shift = { ...(await summary(s)), closed_at: at, closed_by: u.name, counted_cash: counted };
        final.difference = counted - final.expected_cash!;
        await write(shiftPath(s.id), { ...s, closed_at: at, closed_by: u.name, counted_cash: counted, final } satisfies DbShift);
        return final;
      });
    }
    case "shift/cash!": {
      sum(Math.abs(b.amount), "Summa");
      if (!b.amount) throw fail(400, "Summani kiriting");
      const note = text(b.note, "Izoh"), category = b.amount < 0 ? b.category || "" : "";
      if (category && !CATEGORIES.includes(category)) throw fail(400, "Xarajat turi noto'g'ri");
      return locked(async () => {
        const s = await openShift();
        await write(shiftPath(s.id), { ...s, moves: [...s.moves, { at: now(), user: u.name, amount: b.amount, note, category }] });
        return {};
      });
    }
    case "orders":
      return (await query<Chunk>("orders", (q) => q.orderBy("created", "desc").limit(3))).flatMap((c) => Object.values(c.o)).sort((x, y) => y.id - x.id).slice(0, 200);
    case "orders!": return locked(() => createOrder(u, b));
    case "admin/menu": { const [m, k] = await Promise.all([getMenu(), getStock()]); return { categories: sorted(m.categories), products: sorted(m.products).map((p) => enrich(p, m, k, true)), max_discount_pct: 100 } satisfies Menu; }
    case "admin/category!": {
      const name = text(b.name, "Nomi");
      return locked(async () => {
        const m = await getMenu(), c: Category = { id: b.id ?? m.next++, name, sort: Math.trunc(b.sort) || 0, active: !!b.active };
        if (b.id && !m.categories.some((x) => x.id === b.id)) throw fail(400, "Kategoriya topilmadi");
        m.categories = [...m.categories.filter((x) => x.id !== c.id), c];
        await write("config/menu", m);
        return {};
      });
    }
    case "admin/product!": {
      const name = text(b.name, "Nomi"), price = sum(b.price, "Narx");
      return locked(async () => {
        const m = await getMenu();
        if (!m.categories.some((c) => c.id === b.category_id)) throw fail(400, "Kategoriya topilmadi");
        const groups = b.groups.map((g: any) => {
          const gn = text(g.name, "Guruh nomi");
          if (!(g.min >= 0 && g.max >= 1 && g.min <= g.max && g.min <= g.modifiers.length)) throw fail(400, `${gn}: tanlovlar soni noto'g'ri`);
          return { id: m.next++, name: gn, min: g.min, max: g.max, modifiers: g.modifiers.map((x: any) => ({ id: m.next++, name: text(x.name, "Variant nomi"), price: sum(x.price, "Variant narxi") })) };
        });
        const combo = (b.combo ?? []).map((c: any) => ({ product_id: c.product_id, qty: c.qty })), recipe = (b.recipe ?? []).map((r: any) => ({ ingredient_id: r.ingredient_id, qty: r.qty }));
        if (combo.length && b.id && m.products.some((x) => x.combo?.some((c) => c.product_id === b.id))) throw fail(400, "Bu taom boshqa kombo tarkibida: uni komboga aylantirib bo'lmaydi");
        for (const c of combo) {
          const x = m.products.find((y) => y.id === c.product_id);
          if (!x || x.id === b.id || x.combo?.length || !(Number.isInteger(c.qty) && c.qty >= 1 && c.qty <= 99)) throw fail(400, "Kombo tarkibi noto'g'ri: faqat oddiy taomlar, 1-99 tadan");
        }
        for (const list of [combo.map((c: any) => c.product_id), recipe.map((r: any) => r.ingredient_id)]) if (new Set(list).size !== list.length) throw fail(400, "Tarkibda bir xil qator takrorlangan");
        if (recipe.some((r: any) => !(Number.isInteger(r.qty) && r.qty >= 1 && r.qty <= 1e6))) throw fail(400, "Retsept miqdori noto'g'ri");
        if (b.image && (!b.image.startsWith("data:image/") || b.image.length > 150000)) throw fail(400, "Rasm juda katta yoki formati noto'g'ri");
        const p: Product = { combo, recipe, id: b.id ?? m.next++, category_id: b.category_id, name, price, sort: Math.trunc(b.sort) || 0, active: !!b.active, groups };
        m.products = [...m.products.filter((x) => x.id !== p.id), p];
        await write("config/menu", m);
        if (typeof b.image === "string") await write("images/" + p.id, { id: p.id, data: b.image });
        return { id: p.id };
      });
    }
    case "admin/users": return users.map(pub).sort((x, y) => x.name.localeCompare(y.name));
    case "admin/users!": {
      const name = text(b.name, "Ism"), pin = b.id && !b.pin ? null : await newPin(b.pin);
      return locked(async () => {
        const list = await getUsers(), old = list.find((x) => x.id === b.id);
        if (b.id && !old) throw fail(400, "Xodim topilmadi");
        if (list.some((x) => x.name === name && x.id !== b.id)) throw fail(409, "Bunday ismli xodim bor");
        const n = { ...old, ...pin, id: old?.id ?? Math.max(0, ...list.map((x) => x.id)) + 1, name, role: ["admin", "kitchen"].includes(b.role) ? b.role : "cashier", active: !!b.active } as DbUser;
        const next = [...list.filter((x) => x.id !== n.id), n];
        if (!next.some((x) => x.role === "admin" && x.active)) throw fail(400, "Kamida bitta faol administrator qolishi kerak");
        await write("config/users", { list: next });
        return {};
      });
    }
    case "admin/settings": return getSettings();
    case "admin/settings!": {
      const shop = text(b.shop, "Oshxona nomi"), pct = Number(b.max_discount_pct);
      if (!/^\d{1,3}$/.test(b.max_discount_pct) || pct > 100) throw fail(400, "Chegirma cheki 0-100 oralig'ida bo'lsin");
      const delivery_fee = String(sum(Number(b.delivery_fee || 0), "Yetkazish narxi")), couriers = String(b.couriers ?? "").slice(0, 500);
      return locked(async () => { await write("config/settings", { ...(await getSettings()), shop, delivery_fee, couriers, max_discount_pct: String(pct) }); return {}; });
    }
    case "images": return Object.fromEntries((await query<{ id: number; data: string }>("images", (q) => q.limit(1000))).filter((x) => x.data).map((x) => [x.id, x.data]));
    case "customers": {
      const q = (new URLSearchParams(qs).get("q") ?? "").trim().toLowerCase(), d = q.replace(/\D/g, "");
      return (await query<Customer>("customers", (x) => x.orderBy("last", "desc").limit(1000))).filter((c) => !q || (d && c.phone.includes(d)) || c.name.toLowerCase().includes(q)).slice(0, 200);
    }
    case "admin/stock": {
      const [s, m] = await Promise.all([getStock(), query<{ list: StockMove[] }>("stockmoves", (q) => q.orderBy("month", "desc").limit(2))]);
      return { ingredients: s.list.sort((x, y) => x.name.localeCompare(y.name)), moves: m.flatMap((x) => x.list).sort((x, y) => (x.at < y.at ? 1 : -1)).slice(0, 100) };
    }
    case "admin/ingredient!": {
      const name = text(b.name, "Nomi"), min_stock = sum(b.min_stock, "Eng kam qoldiq");
      if (!["kg", "l", "dona"].includes(b.unit)) throw fail(400, "Birlik noto'g'ri");
      return locked(async () => {
        const [s, m] = await Promise.all([getStock(), getMenu()]), old = s.list.find((x) => x.id === b.id);
        if (b.id && !old) throw fail(400, "Masalliq topilmadi");
        if (s.list.some((x) => x.name === name && x.id !== b.id)) throw fail(409, "Bunday masalliq bor");
        if (b.active === false) {
          if (m.products.some((p) => p.recipe?.some((r) => r.ingredient_id === b.id))) throw fail(409, "Bu masalliq retseptda ishlatilmoqda. Avval retseptdan olib tashlang");
          s.list = s.list.filter((x) => x.id !== b.id);
        } else if (old) Object.assign(old, { name, unit: b.unit, min_stock });
        else s.list.push({ id: s.next++, name, unit: b.unit, min_stock, stock: 0, cost: 0 });
        await write("config/stock", s);
        return {};
      });
    }
    case "admin/stock!": {
      const qty = sum(b.qty, "Miqdor"), paid = sum(b.total ?? 0, "Summa");
      if (!["purchase", "writeoff", "count"].includes(b.kind)) throw fail(400, "Amal turi noto'g'ri");
      if (!qty && b.kind !== "count") throw fail(400, "Miqdorni kiriting");
      return locked(async () => {
        const s = await getStock(), x = s.list.find((y) => y.id === b.ingredient_id), at = now();
        if (!x) throw fail(400, "Masalliq topilmadi");
        const cash = b.kind === "purchase" && b.from_cash && paid > 0, shift = cash ? await openShift() : null;
        const delta = b.kind === "purchase" ? qty : b.kind === "writeoff" ? -qty : qty - x.stock;
        const total = b.kind === "purchase" ? paid : Math.trunc(((b.kind === "writeoff" ? qty : delta) * x.cost) / 1000);
        // O'rtacha tortilgan narx; manfiy qoldiq hisobga olinmaydi.
        if (b.kind === "purchase") { const had = Math.max(x.stock, 0); x.cost = Math.floor((had * x.cost + paid * 1000) / (had + qty)); }
        x.stock += delta;
        await write("config/stock", s);
        await append("stockmoves", month(at), { at, name: x.name, unit: x.unit, kind: b.kind, qty: delta, total, note: String(b.note ?? "").trim().slice(0, 100), user: u.name } satisfies StockMove);
        if (shift) await write(shiftPath(shift.id), { ...shift, moves: [...shift.moves, { at, user: u.name, amount: -paid, note: x.name, category: "Masalliq" }] });
        return {};
      });
    }
    case "admin/expenses": {
      const [ex, sh] = await Promise.all([query<Expenses>("expenses", (q) => q.orderBy("month", "desc").limit(3)), query<DbShift>("shifts", (q) => q.orderBy("id", "desc").limit(60))]);
      const cash = sh.flatMap((s) => s.moves.map((m, i) => ({ id: s.id * 1000 + i, day: m.at.slice(0, 10), category: m.category ?? "", amount: -m.amount, note: m.note, user: m.user, cash: true }))).filter((m) => m.amount > 0);
      return [...ex.flatMap((e) => e.list), ...cash].sort((x, y) => (x.day < y.day ? 1 : x.day > y.day ? -1 : y.id - x.id)).slice(0, 200);
    }
    case "admin/expenses!": {
      if (!/^\d{4}-\d\d-\d\d$/.test(b.day)) throw fail(400, "Sana noto'g'ri");
      if (!CATEGORIES.includes(b.category) || b.category === "Inkassatsiya") throw fail(400, "Xarajat turi noto'g'ri");
      if (!sum(b.amount, "Summa")) throw fail(400, "Summani kiriting");
      return locked(async () => {
        await append("expenses", month(b.day), { id: Date.now(), day: b.day, category: b.category, amount: b.amount, note: String(b.note ?? "").trim().slice(0, 100), user: u.name, cash: false } satisfies Expense);
        return {};
      });
    }
    case "admin/expense-delete!": return locked(async () => {
      const d = (await query<Expenses>("expenses", (q) => q.limit(1000))).find((x) => x.list.some((e) => e.id === b.id));
      if (d) await write("expenses/" + d.month, { ...d, list: d.list.filter((e) => e.id !== b.id) });
      return {};
    });
    case "admin/report": { const q = new URLSearchParams(qs); return report(q.get("from")!, q.get("to")!); }
  }
  throw fail(404, "Bu amal sayt variantida yo'q");
}
