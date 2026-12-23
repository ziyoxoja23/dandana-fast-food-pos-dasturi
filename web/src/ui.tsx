import { ReactNode, useEffect, useRef, useState } from "react";
import { money, msg } from "./api";

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    addEventListener("keydown", f);
    return () => removeEventListener("keydown", f);
  }, []);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={"modal" + (wide ? " wide" : "")} role="dialog" aria-label={title}>
        <header><h2>{title}</h2><button className="ghost" aria-label="Yopish" onClick={onClose}>✕</button></header>
        {children}
      </div>
    </div>
  );
}

/** Butun so'm kiritish maydoni: minglik ajratgich bilan. */
export function MoneyInput({ label, value, onChange, autoFocus }: { label: string; value: number; onChange: (n: number) => void; autoFocus?: boolean }) {
  return (
    <label>{label}
      <input inputMode="numeric" autoFocus={autoFocus} value={value ? money(value) : ""} placeholder="0"
        onChange={(e) => onChange(Number(e.target.value.replace(/\D/g, "").slice(0, 9)))} />
    </label>
  );
}

/** Ikki marta bosishdan himoyalangan amal: xato matnini ko'rsatadi. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const run = async (f: () => Promise<unknown>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try { await f(); } catch (e) { setError(msg(e)); } finally { lock.current = false; setBusy(false); }
  };
  return { busy, error, run, setError };
}
export const Err = ({ text }: { text: string }) => (text ? <p className="error" role="alert">{text}</p> : null);

export function PinPad({ value, onChange }: { value: string; onChange: (s: string) => void }) {
  return (
    <div className="pinpad">
      {["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"].map((k) => (
        <button type="button" key={k} onClick={() =>
          onChange(k === "C" ? "" : k === "⌫" ? value.slice(0, -1) : (value + k).slice(0, 8))}>{k}</button>
      ))}
    </div>
  );
}
