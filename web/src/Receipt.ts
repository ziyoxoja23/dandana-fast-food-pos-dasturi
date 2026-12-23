import { kinds, money, Order } from "./api";

/** Windows drayveri orqali chop etish (ESC/POS tarmoq printeri bo'lmaganda). */
export function printReceipt(shop: string, o: Order) {
  document.getElementById("receipt")?.remove();
  const root = document.createElement("div");
  root.id = "receipt";
  const row = (l: string, r = "", cls = "") => {
    const d = document.createElement("div");
    d.className = "r " + cls;
    for (const t of [l, r]) d.appendChild(document.createElement("span")).textContent = t;
    root.append(d);
  };
  row(shop, "", "h");
  row(`№ ${o.number}`, "", "h");
  row(kinds[o.kind], o.created_at);
  if (o.refunded_at) row("QAYTARILGAN");
  o.items.forEach((i, n) => {
    row(i.name, "", n ? "" : "line");
    i.mods.forEach((m) => row("  + " + m.name));
    row(`  ${i.qty} × ${money(i.unit_price)}`, money(i.total));
  });
  if (o.phone) for (const t of [o.customer, "+" + o.phone, o.address, o.courier && "Kuryer: " + o.courier]) if (t) row(t);
  if (o.delivery_fee) row("Yetkazish", money(o.delivery_fee));
  if (o.discount) row("Chegirma", money(-o.discount), "line");
  row("TO'LOV", money(o.total) + " so'm", "line t");
  if (o.cash) row("Naqd", money(o.cash));
  if (o.card) row("Karta", money(o.card));
  if (o.qr) row("QR", money(o.qr));
  if (o.cash_given > o.cash) row("Qaytim", money(o.cash_given - o.cash));
  row("Kassir", o.cashier);
  document.body.append(root);
  window.print();
}
