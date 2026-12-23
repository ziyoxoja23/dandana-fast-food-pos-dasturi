import { useDeferredValue, useState } from "react";
import { Customer, money } from "./api";
import { exportCsv, phone, useLoad } from "./lib";
import { Err, useAction } from "./ui";

export function Customers() {
  const [q, setQ] = useState("");
  const d = useDeferredValue(q);
  const { data, error } = useLoad<Customer[]>("customers?q=" + encodeURIComponent(d));
  const a = useAction();
  return <div className="page"><div className="head"><h1>Mijozlar</h1><input type="search" aria-label="Qidirish" placeholder="Ism yoki telefon" value={q} onChange={(e) => setQ(e.target.value)} />
    <button disabled={!data?.length} onClick={() => a.run(() => exportCsv("mijozlar", [["Telefon", "Ism", "Manzil", "Cheklar", "Jami", "Oxirgi"], ...data!.map((c) => [c.phone, c.name, c.address, c.count, c.total, c.last ?? ""])]))}>Excel</button></div>
    <Err text={error || a.error} />
    <div className="list">{data?.map((c) => <div key={c.phone}><span><b>{c.name || "Ismsiz"}</b><small>{phone(c.phone)}</small></span><span className="muted">{c.address}</span>
      <span className="num"><b>{money(c.total)}</b><small>{c.count} chek · {c.last?.slice(0, 10) ?? "yo'q"}</small></span></div>)}</div>
    {data && !data.length && <p className="empty">{q ? "Mijoz topilmadi" : "Mijozlar yetkazish buyurtmasi yoki kassada telefon kiritilganda qo'shiladi."}</p>}</div>;
}
