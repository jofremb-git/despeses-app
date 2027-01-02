import { useState } from "preact/hooks";
import { useApp } from "./ctx";
import { GroupIcon } from "./groupicon";
import { monthLabel, months3, monthYear } from "./fmt";
import { t } from "./idioma";

// ---------- Icona del banc ----------
// La icona de l'app del banc (App Store) si la sabem; si no, el logo que en dóna Enable Banking; i si no, un distintiu amb inicials.

// app: qui la serveix és el Worker (/api/icona/<app>) i web/sw.js la guarda al mòbil. Al codi no n'hi ha cap: són marques dels bancs.
const BANKS: { re: RegExp; label: string; bg: string; fg?: string; app?: string }[] = [
  { re: /bbva/i, label: "BBVA", bg: "#004481", app: "bbva" },
  { re: /sabadell/i, label: "BS", bg: "#0099d8", app: "sabadell" },
  { re: /myinvestor/i, label: "MI", bg: "#0f1b3d", fg: "#3ce6c4", app: "myinvestor" },
  { re: /imagin/i, label: "im", bg: "#00c389", app: "imagin" },
  { re: /caixabank|la caixa/i, label: "CB", bg: "#007eae", app: "caixabank" },
  { re: /santander/i, label: "S", bg: "#ec0000", app: "santander" },
  { re: /openbank/i, label: "OB", bg: "#eb0a35", app: "openbank" },
  { re: /\bing\b/i, label: "ING", bg: "#ff6200", app: "ing" },
  { re: /bankinter/i, label: "BK", bg: "#ff7a00", app: "bankinter" },
  { re: /unicaja/i, label: "UN", bg: "#00703c", app: "unicaja" },
  { re: /abanca/i, label: "AB", bg: "#5b87da", app: "abanca" },
  { re: /kutxabank/i, label: "KB", bg: "#d7282f", app: "kutxabank" },
  { re: /\bn26\b/i, label: "N26", bg: "#36a18b", app: "n26" },
  { re: /revolut/i, label: "R", bg: "#191c1f", app: "revolut" },
  { re: /edenred|ticket/i, label: "TR", bg: "#e4002b", app: "edenred" },
  { re: /efectiu|cash/i, label: "€", bg: "#6b7f5a" },
];

/** Quina mena de compte a mà és. Sense codi (un que has creat tu, o una còpia antiga del catàleg al mòbil) es mira el nom. */
export const accKind = (a: { name: string; code?: string | null }): string | null =>
  a.code ?? (/edenred/i.test(a.name) ? "meal_card" : /myinvestor/i.test(a.name) ? "investment" : /efectiu/i.test(a.name) ? "cash" : null);
const CASH = "M3 7h18v10H3zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 10v4M18 10v4";

const nk = (s: string) => s.toLowerCase().normalize("NFD").replace(/[^a-z]/g, "");

/** Logo per al nom d'un banc o compte: coincidència exacta o pel principi del nom. */
export function logoFor(apiLogos: Record<string, string> | undefined, ...names: (string | null | undefined)[]): string | null {
  const logos = apiLogos ?? {};
  for (const n of names) {
    if (!n) continue;
    if (logos[n]) return logos[n];
    const k = nk(n.replace(/·.*$/, ""));
    if (k.length < 3) continue;
    const hit = Object.keys(logos).filter((x) => nk(x).length >= 3 && (k.startsWith(nk(x)) || nk(x).startsWith(k))).sort((a, b) => b.length - a.length)[0];
    if (hit) return logos[hit];
  }
  return null;
}

export function BankIcon({ accountId, size = 30 }: { accountId: number; size?: number }) {
  const { cat } = useApp();
  const acc = cat?.accounts.find((a) => a.id === accountId);
  return <BankBadge name={`${acc?.aspsp ?? ""} ${acc?.name ?? ""}`.trim()} title={acc?.name} kind={acc && accKind(acc)} size={size} logo={logoFor(cat?.logos, acc?.aspsp, acc?.name)} />;
}

/** Logo del banc o, si no n'hi ha, distintiu a partir del nom. */
export function BankBadge({ name, title, size = 30, logo, kind }: { name: string; title?: string; size?: number; logo?: string | null; /** accKind, si és un compte a mà. */ kind?: string | null }) {
  const { cat } = useApp();
  const b = BANKS.find((x) => x.re.test(name));
  const [broken, setBroken] = useState(false);
  const [noApp, setNoApp] = useState(false);
  if (b?.app && !noApp) {
    return (
      <span class="bankicon appicon" title={title ?? name} aria-hidden="true" style={{ width: `${size}px`, height: `${size}px`, background: b.bg }}>
        <img src={`/api/icona/${b.app}`} alt="" loading="lazy" onError={() => setNoApp(true)} />
      </span>
    );
  }
  const src = logo === undefined ? logoFor(cat?.logos, name) : logo;
  if (src && !broken) {
    return (
      <span class="bankicon logo" title={title ?? name} aria-hidden="true" style={{ width: `${size}px`, height: `${size}px` }}>
        <img
          src={src} alt="" loading="lazy" referrerpolicy="no-referrer" onError={() => setBroken(true)}
          // Un logotip molt apaïsat (només lletres) es veuria minúscul: s'hi posa el distintiu.
          onLoad={(e) => { const i = e.currentTarget; if (i.naturalHeight && i.naturalWidth / i.naturalHeight > 1.6) setBroken(true); }}
        />
      </span>
    );
  }
  if (kind === "meal_card" && !b) return <GroupIcon icon="g_food" size={size} />;
  if (kind === "cash" || /efectiu|cash/i.test(name)) {
    return (
      <span class="bankicon cash" title={title ?? name} aria-hidden="true" style={{ width: `${size}px`, height: `${size}px` }}>
        <svg viewBox="0 0 24 24"><path d={CASH} /></svg>
      </span>
    );
  }
  const label = b?.label ?? (name || "?").replace(/^(banco|banca|banc)\s+(de\s+)?/i, "").replace(/[^\p{L}]/gu, "").slice(0, 2).toUpperCase();
  return (
    <span
      class="bankicon"
      title={title ?? name}
      aria-hidden="true"
      style={{ width: `${size}px`, height: `${size}px`, background: b?.bg ?? "var(--line)", color: b?.fg ?? (b ? "#fff" : "var(--ink)"), fontSize: `${size * (label.length >= 4 ? 0.27 : label.length === 3 ? 0.32 : 0.4)}px` }}
    >{label}</span>
  );
}

// ---------- Selector de mes ----------

/** Tria un mes (YYYY-MM) amb una graella de 12 mesos. `realMonth` es marca amb un punt. */
export function MonthPicker({ value, onChange, realMonth, placeholder }: { value: string; onChange: (m: string) => void; realMonth?: string; placeholder?: string }) {
  const [open, setOpen] = useState(false);
  const shown = value || realMonth || new Date().toISOString().slice(0, 7);
  const [year, setYear] = useState(Number(shown.slice(0, 4)));
  return (
    <div class="mpick">
      <button type="button" class={`mpick-btn ${value ? "" : "empty"}`} onClick={() => { setYear(Number(shown.slice(0, 4))); setOpen(!open); }} aria-expanded={open}>
        <span>{value ? monthLabel(value) : placeholder ?? t("Tria un mes")}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
      </button>
      {open && (
        <div class="mpick-pop">
          <div class="mpick-year">
            <button type="button" class="icon" aria-label={t("Any anterior")} onClick={() => setYear(year - 1)}>‹</button>
            <b>{year}</b>
            <button type="button" class="icon" aria-label={t("Any següent")} onClick={() => setYear(year + 1)}>›</button>
          </div>
          <div class="mpick-grid">
            {months3().map((name, i) => {
              const m = `${year}-${String(i + 1).padStart(2, "0")}`;
              return (
                <button type="button" class={`${m === value ? "on" : ""} ${m === realMonth ? "real" : ""}`} onClick={() => { onChange(m); setOpen(false); }}>
                  {name}
                </button>
              );
            })}
          </div>
          {realMonth && <p class="muted small">{t("El punt marca el mes de la data del moviment.")}</p>}
        </div>
      )}
    </div>
  );
}

// ---------- Toc ràpid ----------
// A iOS el «click» arriba després del touchend i, si la pàgina està ocupada (obrint l'app,
// animant un full), de vegades es perd. Per a la navegació principal actuem en aixecar el dit.
let tapStart: { x: number; y: number; t: number } | null = null;
export function fastTap(handler: () => void) {
  return {
    onTouchStart: (e: TouchEvent) => { const p = e.touches[0]; tapStart = { x: p.clientX, y: p.clientY, t: Date.now() }; },
    onTouchEnd: (e: TouchEvent) => {
      const s = tapStart; tapStart = null;
      const p = e.changedTouches[0];
      if (!s || !p || Math.hypot(p.clientX - s.x, p.clientY - s.y) > 10 || Date.now() - s.t > 700) return;
      e.preventDefault(); // evita el click sintètic (i el doble acte)
      handler();
    },
    onClick: (e: MouseEvent) => { e.preventDefault(); handler(); },
  };
}

// ---------- Mes en càpsula de vidre ----------
// Toca-la i surt la llista dels últims mesos (sense fletxes ‹ ›). Opcionalment, la despesa de cada mes.

export function MonthCapsule({ month, onChange, spent, label, small, right, count = 12 }: {
  month: string; onChange: (m: string) => void; spent?: Record<string, string>;
  label?: string; small?: boolean; right?: boolean; count?: number;
}) {
  const [open, setOpen] = useState(false);
  const now = new Date().toISOString().slice(0, 7);
  const list: string[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(now + "-01T00:00:00Z");
    d.setUTCMonth(d.getUTCMonth() - i);
    list.push(d.toISOString().slice(0, 7));
  }
  if (!list.includes(month)) list.push(month);
  return (
    <div class={`mcap ${open ? "open" : ""} ${small ? "small" : ""} ${right ? "right" : ""}`}>
      <button type="button" class="glass" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label ?? monthYear(month)}
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (
        <>
          <div class="mcap-shield" onClick={() => setOpen(false)} />
          <div class="mcap-pop glass" role="listbox" aria-label={t("Mes")}>
            {list.map((m) => (
              <button type="button" role="option" aria-selected={m === month} class={m === month ? "on" : ""} onClick={() => { setOpen(false); if (m !== month) onChange(m); }}>
                {monthYear(m)}
                {spent?.[m] && <span>{spent[m]}</span>}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
