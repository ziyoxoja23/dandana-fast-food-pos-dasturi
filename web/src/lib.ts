import { useCallback, useEffect, useState } from "react";
import { api, msg, SITE } from "./api";

export function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api<T>(path).then((d) => { setData(d); setError(""); }, (e) => setError(msg(e))), [path]);
  useEffect(() => {
    // Davr tez almashtirilsa, kechikkan eski javob yangisini bosib ketmasin.
    let live = true;
    api<T>(path).then((d) => { if (live) { setData(d); setError(""); } }, (e) => live && setError(msg(e)));
    return () => { live = false; };
  }, [path]);
  return { data, error, load };
}
export const today = (shift = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + shift);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
/** Mingdan bir birlikdagi miqdor: 1500 kg -> "1.5 kg". */
export const qty = (n: number, unit: string) => `${Number((n / 1000).toFixed(3))} ${unit}`;
export const phone = (p: string) => (p.length === 12 && p.startsWith("998") ? `+998 ${p.slice(3, 5)} ${p.slice(5, 8)}-${p.slice(8, 10)}-${p.slice(10)}` : "+" + p);
/** http orqali (oshxona plansheti) randomUUID yo'q. */
export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join("-");
}
/** Excel ochadigan CSV fayl. */
export async function exportCsv(name: string, rows: (string | number)[][]) {
  const cell = (v: string | number) => {
    const s = typeof v === "string" && /^[=+\-@\t]/.test(v) ? "'" + v : String(v); // formula sifatida ishlamasin
    return `"${s.replace(/"/g, '""')}"`;
  };
  const data = "\uFEFF" + rows.map((r) => r.map(cell).join(";")).join("\r\n");
  if (SITE) {
    const d = await (window as any).claude?.use("downloads");
    if (!d) throw new Error("Bu oynada faylni yuklab bo'lmaydi");
    try { await d.save({ filename: name + ".csv", data }); } catch { throw new Error("Fayl saqlanmadi"); }
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: "text/csv" }));
  a.download = name + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
/** Rasmni kassa plitkasi uchun kichraytiradi. */
export async function shrinkImage(f: File): Promise<string> {
  const url = URL.createObjectURL(f);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => { throw new Error("Rasm ochilmadi. JPG yoki PNG tanlang"); });
    const W = 320, H = 220, c = document.createElement("canvas"), k = Math.max(W / img.width, H / img.height);
    c.width = W; c.height = H;
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
    g.drawImage(img, (W - img.width * k) / 2, (H - img.height * k) / 2, img.width * k, img.height * k);
    return c.toDataURL("image/jpeg", 0.8);
  } finally { URL.revokeObjectURL(url); }
}
