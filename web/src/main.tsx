import { StrictMode, useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./style.css";
import { api, hasToken, msg, session, setLogoutHandler, setToken, Shift, Status, User } from "./api";
import { Err, MoneyInput, PinPad, useAction } from "./ui";
import { Pos } from "./Pos";
import { Orders } from "./Orders";
import { ShiftPanel } from "./ShiftPanel";
import { MenuAdmin, Settings, Users } from "./Admin";
import { Food, Icon } from "./art";
import { Customers } from "./Customers";
import { Expenses } from "./Expenses";
import { Kitchen } from "./Kitchen";
import { Report } from "./Report";
import { Stock } from "./Stock";

type Auth = { token: string; user: User };
const savedUser = (): User | null => {
  try { return hasToken() ? JSON.parse(session.get("user") ?? "null") : null; } catch { return null; }
};

function Setup({ done }: { done: (a: Auth) => void }) {
  const [f, set] = useState({ shop: "", name: "", pin: "", demo: true });
  const [pin2, setPin2] = useState("");
  const a = useAction();
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); a.run(async () => {
      if (f.pin !== pin2) throw new Error("PIN kodlar bir xil emas");
      done(await api<Auth>("setup", f));
    }); }}>
      <div className="logo"><Food name="burger" /></div><h1>Dandana POS</h1><p>Birinchi sozlash: administrator yarating.</p>
      <label>Oshxona nomi<input required autoFocus value={f.shop} onChange={(e) => set({ ...f, shop: e.target.value })} /></label>
      <label>Ismingiz<input required value={f.name} onChange={(e) => set({ ...f, name: e.target.value })} /></label>
      <label>PIN (4-8 raqam)<input required type="password" inputMode="numeric" value={f.pin} onChange={(e) => set({ ...f, pin: e.target.value })} /></label>
      <label>PIN takror<input required type="password" inputMode="numeric" value={pin2} onChange={(e) => setPin2(e.target.value)} /></label>
      <label className="check"><input type="checkbox" checked={f.demo} onChange={(e) => set({ ...f, demo: e.target.checked })} />Namuna menyuni qo'shish</label>
      <Err text={a.error} /><button className="primary" disabled={a.busy}>Boshlash</button>
    </form>
  );
}

function Login({ status, done }: { status: Status; done: (a: Auth) => void }) {
  const [uid, setUid] = useState(status.users.length === 1 ? status.users[0].id : 0);
  const [pin, setPin] = useState("");
  const a = useAction();
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); a.run(async () => {
      try { done(await api<Auth>("login", { user_id: uid, pin })); } finally { setPin(""); }
    }); }}>
      <div className="logo"><Food name="burger" /></div><h1>{status.shop}</h1>
      <div className="chips">{status.users.map((u) => (
        <button type="button" key={u.id} className={u.id === uid ? "on" : ""} onClick={() => setUid(u.id)}>{u.name}</button>
      ))}</div>
      <input aria-label="PIN" className="pin" type="password" inputMode="numeric" autoFocus value={pin}
        onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))} />
      <PinPad value={pin} onChange={setPin} />
      <Err text={a.error} /><button className="primary" disabled={a.busy || !uid || pin.length < 4}>Kirish</button>
    </form>
  );
}

function OpenShift({ done }: { done: () => Promise<void> }) {
  const [cash, setCash] = useState(0);
  const a = useAction();
  return (
    <form className="card" onSubmit={(e) => { e.preventDefault(); a.run(async () => { await api("shift/open", { cash }); await done(); }); }}>
      <h1>Smena ochish</h1>
      <MoneyInput label="Kassadagi boshlang'ich naqd (so'm)" value={cash} onChange={setCash} autoFocus />
      <Err text={a.error} /><button className="primary" disabled={a.busy}>Smenani ochish</button>
    </form>
  );
}

function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [user, setUser] = useState<User | null>(savedUser);
  const [shift, setShift] = useState<Shift | null | undefined>(undefined);
  const [tab, setTab] = useState("pos");
  const [error, setError] = useState("");

  const loadStatus = useCallback(() => api<Status>("status").then((s) => { setStatus(s); setError(""); }, (e) => setError(msg(e))), []);
  const loadShift = useCallback(async () => {
    try { setShift(await api<Shift | null>("shift")); setError(""); } catch (e) { setError(msg(e)); }
  }, []);
  useEffect(() => { setLogoutHandler(() => { setUser(null); loadStatus(); }); loadStatus(); }, [loadStatus]);
  useEffect(() => { if (user && user.role !== "kitchen") loadShift(); }, [user, loadShift]);

  const auth = (a: Auth) => {
    setToken(a.token);
    session.set("user", JSON.stringify(a.user));
    setShift(undefined);
    setTab("pos");
    setUser(a.user);
    loadStatus();
  };
  if (error && (!status || (user && user.role !== "kitchen" && shift === undefined)))
    return <div className="center"><div className="card"><Err text={error} /><button className="primary" onClick={() => { loadStatus(); if (user) loadShift(); }}>Qayta urinish</button></div></div>;
  const loading = <div className="center"><p className="muted">Yuklanmoqda…</p></div>;
  if (!status) return loading;
  if (status.needs_setup) return <div className="center"><Setup done={auth} /></div>;
  if (!user) return <div className="center"><Login status={status} done={auth} /></div>;
  const quit = () => { api("logout", {}).catch(() => {}); setToken(""); setUser(null); };
  if (user.role === "kitchen") return <div className="app solo"><nav><b>{status.shop}</b><span className="grow" /><button onClick={quit}><Icon n="exit" />Chiqish</button></nav><main><Kitchen /></main></div>;
  if (shift === undefined) return loading;

  const admin = user.role === "admin";
  const tabs = [["pos", "Kassa"], ["kitchen", "Oshxona"], ["orders", "Cheklar"], ["customers", "Mijozlar"], ["shift", "Smena"],
    ...(admin ? [["report", "Hisobot"], ["stock", "Ombor"], ["expenses", "Xarajatlar"], ["menu", "Menyu"], ["users", "Xodimlar"], ["settings", "Sozlamalar"]] : [])];
  const needShift = <div className="center"><OpenShift done={loadShift} /></div>;
  return (
    <div className="app">
      <nav>
        <b>{status.shop}</b>
        {tabs.map(([k, n]) => <button key={k} className={tab === k ? "on" : ""} aria-current={tab === k ? "page" : undefined} onClick={() => { if (k === "shift") loadShift(); setTab(k); }}><Icon n={k} />{n}</button>)}
        <span className="grow" />
        <button onClick={quit}><Icon n="exit" /><span>{user.name}<small>Chiqish</small></span></button>
      </nav>
      <main>
        {tab === "pos" && (shift ? <Pos shop={status.shop} /> : needShift)}
        {tab === "kitchen" && <Kitchen />}
        {tab === "orders" && <Orders shop={status.shop} user={user} users={status.users} />}
        {tab === "customers" && <Customers />}
        {tab === "shift" && (shift ? <ShiftPanel shift={shift} reload={loadShift} /> : needShift)}
        {admin && tab === "report" && <Report />}
        {admin && tab === "stock" && <Stock />}
        {admin && tab === "expenses" && <Expenses />}
        {admin && tab === "menu" && <MenuAdmin />}
        {admin && tab === "users" && <Users changed={loadStatus} />}
        {admin && tab === "settings" && <Settings changed={loadStatus} />}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
