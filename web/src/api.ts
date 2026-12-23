export type Mod = { id: number; name: string; price: number };
export type Group = { id: number; name: string; min: number; max: number; modifiers: Mod[] };
export type Product = { id: number; category_id: number; name: string; price: number; sort: number; active: boolean; groups: Group[];
  /** Ombordagi masalliq nechta porsiyaga yetadi; retsept bo'lmasa null. */
  left?: number | null; cost?: number | null; combo?: { product_id: number; qty: number; name?: string }[]; recipe?: { ingredient_id: number; qty: number }[] };
export type Category = { id: number; name: string; sort: number; active: boolean };
export type Menu = { categories: Category[]; products: Product[]; max_discount_pct: number; couriers?: string[]; delivery_fee?: number };
export type User = { id: number; name: string; role: "admin" | "cashier" | "kitchen"; active?: boolean };
export type Status = { needs_setup: boolean; shop: string; users: User[] };
export type Kind = "hall" | "takeaway" | "delivery";
export type Order = {
  id: number; number: number; kind: Kind; note: string; created_at: string; cashier: string;
  subtotal: number; discount: number; total: number; cash: number; card: number; qr: number; cash_given: number;
  refunded_at: string | null; refund_reason: string | null; status?: "new" | "ready" | "done"; delivery_fee?: number; address?: string; courier?: string;
  phone?: string | null; customer?: string | null; print_errors?: string[];
  items: { name: string; mods: { name: string; price: number }[]; unit_price: number; qty: number; total: number }[];
};
export type Totals = { count: number; total: number; cash: number; card: number; qr: number; discount?: number };
export type Shift = {
  id: number; opened_at: string; opened_by: string; opening_cash: number; closed_at?: string | null; closed_by?: string | null;
  sales?: Totals; refunds?: Totals; cash_in?: number; cash_out?: number; expected_cash?: number;
  counted_cash?: number | null; difference?: number | null; warning?: string;
};

export type Ingredient = { id: number; name: string; unit: string; stock: number; min_stock: number; cost: number };
export type StockMove = { at: string; name: string; unit: string; kind: "purchase" | "writeoff" | "count"; qty: number; total: number; note: string; user: string };
export type Customer = { phone: string; name: string; address: string; count: number; total: number; last: string | null };
export type Expense = { id: number; day: string; category: string; amount: number; note: string; user: string; cash: boolean };
export type Ticket = { id: number; number: number; kind: Kind; note: string; status: "new" | "ready"; created_at: string; items: { name: string; qty: number; mods: { name: string }[] }[] };
export type Row = { name: string; count: number; total: number };
export type Report = { sales: Totals; refunds: Totals; products: { name: string; qty: number; total: number; cost: number }[]; shifts: Shift[];
  expenses: Row[]; days: Row[]; hours: Row[]; cashiers: Row[]; kinds: Row[]; cost: number; loss: number; spent: number; profit: number; prev: number };
export const CATEGORIES = ["Ish haqi", "Ijara", "Kommunal", "Transport", "Masalliq", "Boshqa", "Inkassatsiya"];
/** Foydadan ayirilmaydi: masalliq tannarx orqali hisoblanadi, inkassatsiya xarajat emas. */
export const NOT_EXPENSE = ["Masalliq", "Inkassatsiya"];

export class ApiError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}
/** Sayt varianti: server yo'q, printer va fayl zaxirasi ishlamaydi. */
export const SITE = import.meta.env.MODE === "site";
const store = (s: "localStorage" | "sessionStorage") => ({
  get: (k: string) => { try { return window[s].getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { window[s].setItem(k, v); } catch { /* brauzer saqlashga ruxsat bermadi */ } },
});
export const session = store("sessionStorage");
export const local = store("localStorage");
let token = session.get("token") ?? "";
let onLogout = () => {};
export const hasToken = () => !!token;
export const setLogoutHandler = (f: () => void) => { onLogout = f; };
export function setToken(t: string) {
  token = t;
  session.set("token", t);
}

export async function api<T = unknown>(path: string, body?: unknown): Promise<T> {
  if (import.meta.env.MODE === "site") {
    const { handle } = await import("./site");
    try { return (await handle(path, body, token)) as T; } catch (e) {
      if (e instanceof ApiError && e.status === 401) { setToken(""); onLogout(); }
      throw e;
    }
  }
  let r: Response;
  try {
    r = await fetch("/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Server bilan aloqa yo'q. Qayta urinib ko'ring");
  }
  const text = await r.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { /* JSON bo'lmagan xato matni */ }
  if (!r.ok) {
    if (r.status === 401) { setToken(""); onLogout(); }
    throw new ApiError(r.status, data?.error ?? (text || "Noma'lum xato"));
  }
  return data;
}

export const money = (n: number) => String(Math.abs(n)).replace(/\B(?=(\d{3})+$)/g, " ").replace(/^/, n < 0 ? "-" : "");
export const kinds: Record<Kind, string> = { hall: "Zalda", takeaway: "Olib ketish", delivery: "Yetkazish" };
export const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
