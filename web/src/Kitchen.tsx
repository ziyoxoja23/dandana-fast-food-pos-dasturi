import { useCallback, useEffect, useRef, useState } from "react";
import { api, kinds, msg, Ticket } from "./api";
import { Err, useAction } from "./ui";

function useTickets() {
  const [list, setList] = useState<Ticket[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<Ticket[]>("kitchen").then((l) => { setList(l); setError(""); }, (e) => setError(msg(e))), []);
  useEffect(() => {
    let live = true, t = 0;
    const tick = async () => { if (!document.hidden) await load(); if (live) t = window.setTimeout(tick, 5000); };
    tick();
    return () => { live = false; clearTimeout(t); };
  }, [load]);
  return { list, error, load };
}

export function Kitchen() {
  const { list, error, load } = useTickets();
  const [now, setNow] = useState(Date.now());
  const [board, setBoard] = useState(false);
  const [sound, setSound] = useState<AudioContext | null>(null);
  const seen = useRef<Set<number> | null>(null);
  const a = useAction();
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!list) return;
    const fresh = seen.current && list.some((t) => !seen.current!.has(t.id));
    seen.current = new Set(list.map((t) => t.id));
    if (fresh && sound) for (const d of [0, 0.25]) {
      const o = sound.createOscillator(), g = sound.createGain();
      o.frequency.value = 880; g.gain.value = 0.2;
      o.connect(g).connect(sound.destination);
      o.start(sound.currentTime + d); o.stop(sound.currentTime + d + 0.15);
    }
  }, [list, sound]);
  const set = (t: Ticket, status: string) => a.run(async () => { await api(`orders/${t.id}/status`, { status }); await load(); });
  const mins = (t: Ticket) => Math.max(0, Math.floor((now - new Date(t.created_at.replace(" ", "T")).getTime()) / 60000));
  if (board) return <Board list={list ?? []} error={error} close={() => setBoard(false)} />;
  const col = (status: "new" | "ready", title: string) => {
    const ts = (list ?? []).filter((t) => t.status === status);
    return <section><h2>{title} <span className="count">{ts.length}</span></h2>
      <div className="tickets">{ts.map((t) => { const m = mins(t); return (
        <article key={t.id} className={status === "ready" ? "ready" : m >= 15 ? "late" : m >= 8 ? "warn" : ""}>
          <header><b>№ {t.number}</b><span>{kinds[t.kind]}</span><time>{m} daq</time></header>
          <ul>{t.items.map((i, n) => <li key={n}><b>{i.qty}×</b> {i.name}{i.mods.map((x, k) => <small key={k}>{x.name}</small>)}</li>)}</ul>
          {t.note && <p className="note">{t.note}</p>}
          {status === "new" ? <button className="primary" disabled={a.busy} onClick={() => set(t, "ready")}>Tayyor</button>
            : <div className="grid2"><button disabled={a.busy} onClick={() => set(t, "new")}>Qaytarish</button><button className="primary" disabled={a.busy} onClick={() => set(t, "done")}>Topshirildi</button></div>}
        </article>); })}
        {list && !ts.length && <p className="muted">{status === "new" ? "Yangi buyurtma yo'q" : "Tayyor buyurtma yo'q"}</p>}</div></section>;
  };
  return <div className="page full"><div className="head"><h1>Oshxona</h1>
    <button className={sound ? "on" : ""} onClick={() => { if (sound) { sound.close(); setSound(null); } else setSound(new AudioContext()); }}>Ovoz: {sound ? "yoqilgan" : "o'chiq"}</button>
    <button onClick={() => setBoard(true)}>Navbat tablosi</button></div>
    <Err text={error || a.error} /><div className="kds">{col("new", "Tayyorlanmoqda")}{col("ready", "Tayyor")}</div></div>;
}

/** Mijozlar uchun ikkinchi ekran: faqat raqamlar. */
function Board({ list, error, close }: { list: Ticket[]; error: string; close: () => void }) {
  const nums = (s: string) => list.filter((t) => t.status === s && t.kind !== "delivery").map((t) => <b key={t.id}>{t.number}</b>);
  return <div className="board"><section><h1>Tayyorlanmoqda</h1><div>{nums("new")}</div></section><section className="go"><h1>Tayyor, olib keting</h1><div>{nums("ready")}</div></section>
    {error && <p>{error}</p>}<button onClick={close}>Yopish</button></div>;
}
