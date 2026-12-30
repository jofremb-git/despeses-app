import type { Category } from "./api";
import { codeOfGroup, codeOfName } from "../../src/shared/codis";

// Icones i colors dels grups de categories (del disseny de Claude Design).
// Van pel codi, no pel nom: així es poden reanomenar o tenir en un altre idioma. Traç de 24×24; el fons és el mateix color molt suau, perquè funcioni en clar i en fosc.
const STYLE: Record<string, { c: string; d: string }> = {
  g_food: { c: "#C55A22", d: "M7 3v8M5 3v4a2 2 0 0 0 4 0V3M7 11v10M17 3c-2 1-3 4-3 7h3v11" },
  g_transport: { c: "#2F6FC6", d: "M3 13l2-6h14l2 6v5H3zM7 18v2M17 18v2M3 13h18" },
  g_sport: { c: "#6D4ED6", d: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18" },
  g_leisure: { c: "#1E8A7C", d: "M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" },
  g_shopping: { c: "#B83B6B", d: "M5 8h14l-1 13H6zM9 8V6a3 3 0 0 1 6 0v2" },
  g_care: { c: "#C2477F", d: "M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12" },
  g_subscriptions: { c: "#5B6B7F", d: "M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5" },
  g_travel: { c: "#1C7FB6", d: "M2 16l20-8-6 12-3-5zM13 15l-4 5" },
  g_other: { c: "#A7811A", d: "M4 11h16v10H4zM3 7h18v4H3zM12 7v14M12 7C11 4 7 3 7 6c0 1 2 1 5 1zM12 7c1-3 5-4 5-1 0 1-2 1-5 1" },
  g_funds: { c: "#2E7D4F", d: "M3 17l6-6 4 4 8-8M15 7h6v6" },
  g_alternatives: { c: "#7A5AA8", d: "M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3zM4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" },
  // Ingressos (no tenen grup: cada categoria fa de grup)
  salary: { c: "#2E7D4F", d: "M3 8h18v12H3zM8 8V5h8v3M3 13h18" },
  meal_benefit: { c: "#C55A22", d: "M7 3v8M5 3v4a2 2 0 0 0 4 0V3M7 11v10M17 3c-2 1-3 4-3 7h3v11" },
  bonus: { c: "#A7811A", d: "M20 12v9H4v-9M2 7h20v5H2zM12 21V7M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z" },
  other: { c: "#5B6B7F", d: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12h.01M12 12h.01M16 12h.01" },
  // Categories de les instal·lacions noves, que van soles.
  groceries: { c: "#4F8A3C", d: "M3 4h2l2.4 11h10.2L20 7H6M9 20h.01M17 20h.01" },
  housing: { c: "#8A6A3F", d: "M3 11l9-7 9 7M5 9.5V20h14V9.5M10 20v-6h4v6" },
  utilities: { c: "#C08A12", d: "M13 2L5 13h6l-1 9 8-12h-6z" },
  health: { c: "#C24545", d: "M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.2 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z" },
  none: { c: "#8A8F98", d: "M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.01" },
};
const FALLBACK = { c: "#6B7A8F", d: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 8v8M8 12h8" };

/** Una categoria que va sola fa servir la icona del grup que s'hi assembla. */
const ALONE: Record<string, string> = {
  sport: "g_sport", meals_out: "g_food", transport: "g_transport", fun: "g_leisure", shopping: "g_shopping", care: "g_care",
  subscriptions: "g_subscriptions", travel: "g_travel", gifts: "g_other", funds: "g_funds", stocks: "g_alternatives",
};
/** Codi que decideix la icona i el color d'una categoria: el del seu grup o, si va sola, el seu. */
export function iconOf(c: Category | undefined): string {
  if (!c) return "none";
  // Sense codi desat (categories teves, o una còpia antiga del catàleg al mòbil) es reconeix pel nom.
  const own = (b: Category["block"], n: string) => (/\d/.test(n) ? null : codeOfName(b, n)); // «Sou 2» no és «Sou»
  const named = (n: string) => codeOfGroup(n) ?? own("ingres", n);
  const code = c.grp ? c.grp_code ?? named(c.grp) : c.code ?? own(c.block, c.name) ?? named(c.name);
  return code ? ALONE[code] ?? code : "";
}

/** Color d'un grup (per a barres i detalls). */
export const iconColor = (icon: string) => (STYLE[icon] ?? FALLBACK).c;

export function GroupIcon({ icon, size = 36 }: { icon: string; size?: number }) {
  const s = STYLE[icon] ?? FALLBACK;
  return (
    <span class="gicon" style={{ "--c": s.c, width: `${size}px`, height: `${size}px` }} aria-hidden="true">
      <svg viewBox="0 0 24 24"><path d={s.d} /></svg>
    </span>
  );
}
