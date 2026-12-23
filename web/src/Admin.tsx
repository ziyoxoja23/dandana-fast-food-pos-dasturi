import { useState } from "react";
import { api, Category, Ingredient, Menu, money, Product, SITE, User } from "./api";
import { Food } from "./art";
import { shrinkImage, useLoad } from "./lib";
import { Err, Modal, MoneyInput, useAction } from "./ui";

type EGroup = { name: string; min: number; max: number; modifiers: { name: string; price: number }[] };
type EProduct = Omit<Product, "id" | "groups"> & { id?: number; groups: EGroup[]; image?: string };

function ProductForm({ p, cats, all, ingredients, photo, done, close }: { p: EProduct; cats: Category[]; all: Product[]; ingredients: Ingredient[]; photo?: string; done: () => void; close: () => void }) {
  const [f, set] = useState(p);
  const a = useAction();
  const combo = f.combo ?? [], recipe = f.recipe ?? [], pic = f.image ?? photo;
  const simple = all.filter((x) => x.id !== f.id && !x.combo?.length);
  const ing = (id: number) => ingredients.find((i) => i.id === id);
  // Retsept g, ml yoki donada yoziladi; bazada mingdan bir birlik.
  const small = (u?: string) => (u === "kg" ? "g" : u === "l" ? "ml" : "dona");
  const cost = Math.round(recipe.reduce((s, r) => s + r.qty * (ing(r.ingredient_id)?.cost ?? 0), 0) / 1000) + combo.reduce((s, c) => s + c.qty * (all.find((x) => x.id === c.product_id)?.cost ?? 0), 0);
  const group = (i: number, g: Partial<EGroup>) => set({ ...f, groups: f.groups.map((x, n) => (n === i ? { ...x, ...g } : x)) });
  return (
    <Modal wide title={f.id ? "Taomni tahrirlash" : "Yangi taom"} onClose={close}>
      <form onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api("admin/product", f); done(); }); }}>
        <div className="photo">{pic ? <img src={pic} alt="" /> : <Food name={f.name} />}<div><label className="btn">Rasm tanlash<input type="file" accept="image/*" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; if (file) a.run(async () => { const image = await shrinkImage(file); set((x) => ({ ...x, image })); }); }} /></label>
          {pic && <button type="button" className="ghost" onClick={() => set({ ...f, image: "" })}>Rasmni olib tashlash</button>}</div></div>
        <div className="grid2">
          <label>Nomi<input required autoFocus value={f.name} onChange={(e) => set({ ...f, name: e.target.value })} /></label>
          <MoneyInput label="Narxi (so'm)" value={f.price} onChange={(price) => set({ ...f, price })} />
          <label>Kategoriya<select value={f.category_id} onChange={(e) => set({ ...f, category_id: Number(e.target.value) })}>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label>Tartib raqami<input type="number" value={f.sort} onChange={(e) => set({ ...f, sort: Number(e.target.value) })} /></label>
        </div>
        <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => set({ ...f, active: e.target.checked })} />Sotuvda</label>
        {f.groups.map((g, i) => <fieldset key={i}><legend>Tanlov guruhi</legend>
          <div className="grid3"><label>Nomi<input required value={g.name} onChange={(e) => group(i, { name: e.target.value })} /></label>
            <label>Eng kam<input type="number" min={0} value={g.min} onChange={(e) => group(i, { min: Number(e.target.value) })} /></label>
            <label>Eng ko'p<input type="number" min={1} value={g.max} onChange={(e) => group(i, { max: Number(e.target.value) })} /></label></div>
          {g.modifiers.map((m, j) => {
            const mod = (x: Partial<typeof m>) => group(i, { modifiers: g.modifiers.map((y, n) => (n === j ? { ...y, ...x } : y)) });
            return <div className="modrow" key={j}><label>Variant<input required value={m.name} onChange={(e) => mod({ name: e.target.value })} /></label>
              <MoneyInput label="Qo'shimcha narx" value={m.price} onChange={(price) => mod({ price })} />
              <button type="button" onClick={() => group(i, { modifiers: g.modifiers.filter((_, n) => n !== j) })}>O'chirish</button></div>;
          })}
          <div className="actions"><button type="button" onClick={() => group(i, { modifiers: [...g.modifiers, { name: "", price: 0 }] })}>+ Variant</button>
            <button type="button" onClick={() => set({ ...f, groups: f.groups.filter((_, n) => n !== i) })}>Guruhni o'chirish</button></div>
        </fieldset>)}
        <button type="button" onClick={() => set({ ...f, groups: [...f.groups, { name: "", min: 0, max: 1, modifiers: [{ name: "", price: 0 }] }] })}>+ Tanlov guruhi (o'lcham, qo'shimcha)</button>
        <fieldset><legend>Retsept (1 porsiya)</legend>
          {recipe.map((r, i) => { const x = ing(r.ingredient_id), k = x?.unit === "dona" ? 1000 : 1; const upd = (n: Partial<typeof r>) => set({ ...f, recipe: recipe.map((y, j) => (j === i ? { ...y, ...n } : y)) });
            return <div className="modrow" key={i}><label>Masalliq<select value={r.ingredient_id} onChange={(e) => upd({ ingredient_id: Number(e.target.value), qty: 0 })}>{ingredients.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</select></label>
              <label>Miqdor ({small(x?.unit)})<input type="number" required min={0.001} step="any" value={r.qty ? r.qty / k : ""} onChange={(e) => upd({ qty: Math.round(Number(e.target.value) * k) })} /></label>
              <button type="button" onClick={() => set({ ...f, recipe: recipe.filter((_, j) => j !== i) })}>O'chirish</button></div>; })}
          {ingredients.length ? <button type="button" disabled={recipe.length >= ingredients.length} onClick={() => set({ ...f, recipe: [...recipe, { ingredient_id: ingredients.find((y) => !recipe.some((r) => r.ingredient_id === y.id))!.id, qty: 0 }] })}>+ Masalliq</button> : <p className="muted">Avval Ombor bo'limida masalliq qo'shing.</p>}</fieldset>
        <fieldset><legend>Kombo tarkibi</legend>
          {combo.map((c, i) => { const upd = (n: Partial<typeof c>) => set({ ...f, combo: combo.map((y, j) => (j === i ? { ...y, ...n } : y)) });
            return <div className="modrow" key={i}><label>Taom<select value={c.product_id} onChange={(e) => upd({ product_id: Number(e.target.value) })}>{simple.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}</select></label>
              <label>Soni<input type="number" required min={1} max={99} value={c.qty} onChange={(e) => upd({ qty: Number(e.target.value) })} /></label>
              <button type="button" onClick={() => set({ ...f, combo: combo.filter((_, j) => j !== i) })}>O'chirish</button></div>; })}
          <button type="button" disabled={combo.length >= simple.length} onClick={() => set({ ...f, combo: [...combo, { product_id: simple.find((y) => !combo.some((c) => c.product_id === y.id))!.id, qty: 1 }] })}>+ Taom</button>
          {combo.length > 0 && <p className="muted">Alohida olinsa: {money(combo.reduce((s, c) => s + c.qty * (all.find((x) => x.id === c.product_id)?.price ?? 0), 0))} so'm</p>}</fieldset>
        {cost > 0 && <p><b>Tannarx: {money(cost)} so'm.</b> <span className={f.price < cost ? "neg" : "ok"}>Har sotuvdan {money(f.price - cost)} so'm{f.price > 0 ? ` (${Math.round(((f.price - cost) / f.price) * 100)}%)` : ""}</span></p>}
        <Err text={a.error} /><button className="primary" disabled={a.busy}>Saqlash</button>
      </form>
    </Modal>
  );
}

export function MenuAdmin() {
  const { data, error, load } = useLoad<Menu>("admin/menu");
  const stock = useLoad<{ ingredients: Ingredient[] }>("admin/stock"), pics = useLoad<Record<string, string>>("images");
  const [prod, setProd] = useState<EProduct | null>(null);
  const [cat, setCat] = useState<(Omit<Category, "id"> & { id?: number }) | null>(null);
  const a = useAction();
  if (!data || !stock.data || !pics.data) return <div className="page"><Err text={error || stock.error || pics.error} /></div>;
  return <div className="page"><div className="head"><h1>Menyu</h1><button className="primary" disabled={!data.categories.length}
      onClick={() => setProd({ name: "", price: 0, category_id: data.categories[0].id, sort: 0, active: true, groups: [] })}>+ Taom</button>
      <button onClick={() => setCat({ name: "", sort: data.categories.length, active: true })}>+ Kategoriya</button></div>
    {data.categories.map((c) => <section key={c.id}>
      <h3>{c.name} {!c.active && <span className="tag">Yashirilgan</span>} <button className="ghost" onClick={() => setCat(c)}>Tahrirlash</button></h3>
      <table><tbody>{data.products.filter((p) => p.category_id === c.id).map((p) => (
        <tr key={p.id} className="click" onClick={() => setProd(p)}><td className="pic">{pics.data![p.id] ? <img src={pics.data![p.id]} alt="" /> : <Food name={p.name} category={c.name} />}</td><td><b>{p.name}</b> {!p.active && <span className="tag">Sotuvda emas</span>}</td>
          <td className="muted">{[p.combo?.length ? "kombo" : "", ...p.groups.map((g) => g.name)].filter(Boolean).join(", ")}</td><td className="num muted">{p.cost ? `tannarx ${money(p.cost)}` : ""}</td><td className="num">{money(p.price)}</td></tr>))}</tbody></table></section>)}
    {prod && <ProductForm p={prod} cats={data.categories} all={data.products} ingredients={stock.data.ingredients} photo={prod.id ? pics.data[prod.id] : undefined} close={() => setProd(null)} done={() => { setProd(null); load(); pics.load(); }} />}
    {cat && <Modal title="Kategoriya" onClose={() => setCat(null)}>
      <form onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api("admin/category", cat); setCat(null); await load(); }); }}>
        <label>Nomi<input required autoFocus value={cat.name} onChange={(e) => setCat({ ...cat, name: e.target.value })} /></label>
        <label>Tartib raqami<input type="number" value={cat.sort} onChange={(e) => setCat({ ...cat, sort: Number(e.target.value) })} /></label>
        <label className="check"><input type="checkbox" checked={cat.active} onChange={(e) => setCat({ ...cat, active: e.target.checked })} />Kassada ko'rinsin</label>
        <Err text={a.error} /><button className="primary" disabled={a.busy}>Saqlash</button></form></Modal>}
  </div>;
}

export function Users({ changed }: { changed: () => void }) {
  const { data, error, load } = useLoad<User[]>("admin/users");
  const [u, setU] = useState<{ id?: number; name: string; role: string; pin: string; active: boolean } | null>(null);
  const a = useAction();
  if (!data) return <div className="page"><Err text={error} /></div>;
  return <div className="page"><div className="head"><h1>Xodimlar</h1><button className="primary" onClick={() => setU({ name: "", role: "cashier", pin: "", active: true })}>+ Xodim</button></div>
    <table><tbody>{data.map((x) => <tr key={x.id} className="click" onClick={() => setU({ ...x, active: !!x.active, pin: "" })}>
      <td>{x.name}</td><td>{{ admin: "Administrator", cashier: "Kassir", kitchen: "Oshpaz" }[x.role]}</td><td>{!x.active && <span className="tag">Bloklangan</span>}</td></tr>)}</tbody></table>
    {u && <Modal title={u.id ? "Xodim" : "Yangi xodim"} onClose={() => setU(null)}>
      <form onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api("admin/users", u); setU(null); await load(); changed(); }); }}>
        <label>Ism<input required autoFocus value={u.name} onChange={(e) => setU({ ...u, name: e.target.value })} /></label>
        <label>Rol<select value={u.role} onChange={(e) => setU({ ...u, role: e.target.value })}><option value="cashier">Kassir</option><option value="kitchen">Oshpaz (faqat oshxona ekrani)</option><option value="admin">Administrator</option></select></label>
        <label>{u.id ? "Yangi PIN (o'zgarmasa bo'sh qoldiring)" : "PIN (4-8 raqam)"}<input type="password" inputMode="numeric" required={!u.id} value={u.pin} onChange={(e) => setU({ ...u, pin: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={u.active} onChange={(e) => setU({ ...u, active: e.target.checked })} />Faol</label>
        <Err text={a.error} /><button className="primary" disabled={a.busy}>Saqlash</button></form></Modal>}
  </div>;
}

export function Settings({ changed }: { changed: () => void }) {
  const { data, error } = useLoad<Record<string, string>>("admin/settings");
  const [edit, setEdit] = useState<Record<string, string>>({});
  const [ok, setOk] = useState("");
  const a = useAction();
  if (!data) return <div className="page"><Err text={error} /></div>;
  const f: Record<string, string> = { couriers: "", delivery_fee: "", ...data, ...edit };
  const field = (k: string, label: string, ph = "") => <label>{label}<input value={f[k]} placeholder={ph} onChange={(e) => { setOk(""); setEdit({ ...edit, [k]: e.target.value }); }} /></label>;
  const test = (addr: string) => <button type="button" disabled={!addr || a.busy} onClick={() => a.run(async () => { setOk(""); await api("admin/test-print", { addr }); setOk("Sinov cheki yuborildi"); })}>Sinash</button>;
  return <div className="page"><h1>Sozlamalar</h1><form className="narrow card" onSubmit={(e) => { e.preventDefault(); a.run(async () => { setOk(""); await api("admin/settings", f); setOk("Saqlandi"); changed(); }); }}>
    {field("shop", "Oshxona nomi")}{!SITE && field("footer", "Chek ostidagi matn")}{field("max_discount_pct", "Kassir uchun eng katta chegirma (%)")}
    {field("delivery_fee", "Yetkazish narxi (so'm)", "10000")}{field("couriers", "Kuryerlar (vergul bilan)", "Aziz, Bobur")}
    {!SITE && <>
    <div className="with">{field("printer", "Chek printeri IP manzili (ESC/POS, 80 mm)", "192.168.1.100")}{test(f.printer)}</div>
    <div className="with">{field("kitchen_printer", "Oshxona printeri IP manzili", "192.168.1.101")}{test(f.kitchen_printer)}</div>
    <label className="check"><input type="checkbox" checked={f.lan === "1"} onChange={(e) => { setOk(""); setEdit({ ...edit, lan: e.target.checked ? "1" : "" }); }} />Mahalliy tarmoqdan ochish (oshxona plansheti, ikkinchi kassa)</label>
    {f.lan === "1" && <p className="muted">Saqlab, dasturni qayta oching. Keyin shu Wi-Fi'dagi planshetda: http://{f.ip || "kompyuter-IP"}:{location.port}. Aloqa shifrlanmagan, faqat ishonchli tarmoqda yoqing.</p>}
    </>}
    <Err text={a.error} />{ok && <p className="ok">{ok}</p>}
    <div className="actions left"><button className="primary" disabled={a.busy}>Saqlash</button>
      {!SITE && <button type="button" disabled={a.busy} onClick={() => a.run(async () => { const r = await api<{ path: string }>("admin/backup", {}); setOk("Zaxira: " + r.path); })}>Zaxira nusxa olish</button>}</div>
  </form></div>;
}
