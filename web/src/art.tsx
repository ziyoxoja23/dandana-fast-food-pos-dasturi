// Rasm yuklanmagan taomlar uchun chizmalar: nomi yoki kategoriyasidagi so'zga qarab tanlanadi.
import { ReactNode } from "react";
const bun = "#e9a23b", dark = "#7a3b1d", green = "#5da93c", red = "#d8321f", cream = "#fff3d6", yellow = "#ffc72c";
const art: Record<string, ReactNode> = {
  burger: <><path d="M12 34a28 20 0 0 1 56 0z" fill={bun} /><g fill={cream}><ellipse cx="30" cy="23" rx="2.5" ry="1.5" /><ellipse cx="42" cy="20" rx="2.5" ry="1.5" /><ellipse cx="52" cy="26" rx="2.5" ry="1.5" /></g><path d="M10 36h60q-3 7-8 3t-9 1-9 0-9 0-9-1-8 1-8-4z" fill={green} /><rect x="12" y="42" width="56" height="9" rx="4.5" fill={dark} /><path d="M14 42h52l-10 7-8-5z" fill={yellow} /><path d="M13 54h54v3a9 9 0 0 1-9 9H22a9 9 0 0 1-9-9z" fill={bun} /></>,
  lavash: <><g transform="rotate(35 40 40)"><path d="M26 12q14-8 28 0v20H26z" fill={green} /><circle cx="34" cy="16" r="6" fill={red} /><circle cx="45" cy="14" r="6" fill={dark} /><path d="M24 20q16 8 32 0v44q-16 8-32 0z" fill="#f3d9a4" /><path d="M24 42q16 8 32 0v22q-16 8-32 0z" fill={red} /><g fill="#c98a3a"><circle cx="33" cy="32" r="2" /><circle cx="45" cy="36" r="2.5" /></g></g></>,
  hotdog: <><g transform="rotate(-25 40 40)"><rect x="8" y="26" width="64" height="30" rx="15" fill={bun} /><rect x="4" y="32" width="72" height="16" rx="8" fill="#b5402a" /><path d="M12 40q6-8 12 0t12 0 12 0 12 0 8-2" fill="none" stroke={yellow} strokeWidth="4" strokeLinecap="round" /></g></>,
  fries: <><g fill={yellow} stroke="#e0a010"><rect x="22" y="14" width="7" height="36" /><rect x="30" y="8" width="7" height="40" /><rect x="38" y="12" width="7" height="36" /><rect x="46" y="7" width="7" height="40" /><rect x="53" y="16" width="7" height="34" /></g><path d="M17 34q23 12 46 0l-5 38H22z" fill={red} /></>,
  nuggets: <g fill="#d88a2b" stroke="#a9611a" strokeWidth="2"><path d="M12 48q-2-16 14-14 12 0 10 14t-14 12-10-12z" /><path d="M42 50q-4-14 10-16 16 0 16 14t-14 14-12-12z" /><path d="M27 32q-2-16 14-16 14 2 12 16t-16 10-10-10z" /></g>,
  drink: <><path d="M44 4l12-2" stroke={dark} strokeWidth="4" strokeLinecap="round" /><path d="M44 4l-3 18" stroke={dark} strokeWidth="4" /><path d="M22 24h36l-5 48H27z" fill={red} /><rect x="19" y="18" width="42" height="8" rx="3" fill={cream} /><path d="M24 40q16 8 32 0l-1.500 14q-14 7-29 0z" fill="#fff" /></>,
  water: <><rect x="33" y="6" width="14" height="8" rx="2" fill="#2874b8" /><path d="M33 16h14q0 6 6 12v40q0 5-5 5H32q-5 0-5-5V28q6-6 6-12z" fill="#a9d6f2" /><rect x="27" y="38" width="26" height="16" fill="#2874b8" /></>,
  tea: <><path d="M16 32h40v14a18 18 0 0 1-18 18h-4a18 18 0 0 1-18-18z" fill="#2874b8" /><path d="M56 36h6a7 7 0 0 1 0 16h-7" fill="none" stroke="#2874b8" strokeWidth="5" /><ellipse cx="36" cy="32" rx="20" ry="5" fill="#a8571c" /><path d="M28 22q-5-6 0-12M42 22q-5-6 0-12" fill="none" stroke="#b9aaa0" strokeWidth="3" strokeLinecap="round" /><rect x="12" y="66" width="48" height="5" rx="2.500" fill="#2874b8" /></>,
  pizza: <><path d="M40 72L10 20q30-16 60 0z" fill={yellow} /><path d="M8 22q32-20 64 0l-3 6q-29-16-58 0z" fill={bun} /><g fill={red}><circle cx="32" cy="34" r="6" /><circle cx="48" cy="36" r="6" /><circle cx="40" cy="53" r="5" /></g></>,
  salad: <><path d="M14 38q2-18 16-14 8-12 18-2 16-4 18 16z" fill={green} /><circle cx="30" cy="32" r="6" fill={red} /><circle cx="50" cy="31" r="5" fill={yellow} /><path d="M10 38h60q0 28-22 30H32Q10 66 10 38z" fill="#fff" stroke="#d9cfc6" strokeWidth="2" /></>,
  plate: <><circle cx="40" cy="42" r="28" fill="#fff" stroke="#d9cfc6" strokeWidth="2" /><circle cx="40" cy="42" r="18" fill="#f4e7d3" /><path d="M28 44q6-14 14-8 12-2 10 10-10 10-24-2z" fill="#b5642a" /></>,
};
art.combo = <><g transform="translate(-6 18) scale(.72)">{art.burger}</g><g transform="translate(38 4) scale(.62)">{art.drink}</g></>;
const words: [RegExp, string][] = [[/kombo|combo|set/, "combo"], [/lavash|shaurma|doner|tvister|rol/, "lavash"], [/hot|xot/, "hotdog"], [/burger/, "burger"], [/fri|kartosh/, "fries"],
  [/nagg|strips|tovuq|qanot/, "nuggets"], [/choy|kofe|qahva/, "tea"], [/suv/, "water"], [/cola|kola|pepsi|fanta|sprite|sok|ichim|limonad/, "drink"], [/pit?sa|pizza/, "pizza"], [/sala/, "salad"]];
export function Food({ name, category = "" }: { name: string; category?: string }) {
  const find = (s: string) => words.find(([r]) => r.test(s.toLowerCase()))?.[1];
  return <svg viewBox="0 0 80 80" aria-hidden="true">{art[find(name) ?? find(category) ?? "plate"]}</svg>;
}

const icons: Record<string, string> = {
  pos: "M3 5h18v10H3zM8 19h8M12 15v4", kitchen: "M6 14V20H18V14M6 14A4 4 0 1 1 8 6.500A4.500 4.500 0 0 1 16 6.500A4 4 0 1 1 18 14Z", orders: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  customers: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M16 3.500a4 4 0 0 1 0 7.500M22 21v-2a5 5 0 0 0-4-4.900",
  shift: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2", report: "M4 20V10M10 20V4M16 20v-7M22 20H2", stock: "M3 8l9-5 9 5v9l-9 5-9-5zM3 8l9 5 9-5M12 13v9",
  expenses: "M3 6h18v12H3zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 9v.1M18 15v.1", menu: "M7 3v8M4 3v5a3 3 0 0 0 6 0V3M7 11v10M17 3c-3 1-4 5-4 9h4zM17 3v18",
  users: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0", settings: "M4 7h10M18 7h2M4 17h2M10 17h10M16 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z", exit: "M10 4H4v16h6M9 12h12M17 8l4 4-4 4",
};
export const Icon = ({ n }: { n: string }) => <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={icons[n]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
