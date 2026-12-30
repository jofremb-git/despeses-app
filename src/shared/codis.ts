// Codis interns de categories i grups. La classificació, les icones i els colors es guien pel codi, no pel nom:
// així cadascú pot canviar el nom d'una categoria, o tenir-la en un altre idioma, sense que deixi de funcionar.
// Una categoria sense codi desat es reconeix pel nom, com sempre.
import { type Block, normalizeKey } from "./logic";

const CATEGORY_NAMES: Record<Block, Record<string, string>> = {
  despesa: {
    "Àpats fora": "meals_out", "Àpats de feina": "meals_work", Cotxe: "car", Parking: "parking", Bicing: "bikeshare",
    Esport: "sport", Oci: "leisure", Festa: "nightlife", "Col·leccions": "collectibles", Roba: "clothes", Tecnologia: "tech",
    Llibres: "books", Perruquer: "hairdresser", Suscripcions: "subscriptions", Viatjar: "travel", Regals: "gifts", Altres: "other",
  },
  ingres: { Sou: "salary", "Ticket Restaurant": "meal_benefit", Bonificacions: "bonus", Altres: "other" },
  inversio: {},
};
const GROUP_NAMES: Record<string, string> = {
  Menjar: "g_food", Transport: "g_transport", Esport: "g_sport", "Oci i aficions": "g_leisure", Compres: "g_shopping",
  "Cura personal": "g_care", Subscripcions: "g_subscriptions", Viatges: "g_travel", "Regals i altres": "g_other",
  "Fons d'inversió": "g_funds", Alternatius: "g_alternatives",
};

const byName = new Map(Object.entries(CATEGORY_NAMES).flatMap(([b, m]) => Object.entries(m).map(([n, code]) => [`${b}|${normalizeKey(n)}`, code] as const)));

/** Codi que correspon a un nom de categoria conegut, o null. No mira accents, majúscules ni números, tret d'«Altres»: «Altres 2» n'és una altra. */
export function codeOfName(block: Block, name: string): string | null {
  const code = byName.get(`${block}|${normalizeKey(name)}`) ?? null;
  return code === "other" && name !== "Altres" ? null : code;
}
/** Codi que correspon a un nom de grup conegut, o null. */
export const codeOfGroup = (grp: string | null): string | null => (grp && GROUP_NAMES[grp]) || null;

/** Les categories d'una instal·lació nova (shared/inicials.ts) són més generals: on va el que no hi té categoria pròpia. */
const BROADER: Record<string, string> = {
  car: "transport", parking: "transport", bikeshare: "transport", leisure: "fun", nightlife: "fun", collectibles: "fun", books: "fun",
  clothes: "shopping", tech: "shopping", hairdresser: "care", meals_work: "meals_out",
};

/** Categoria de cada codi: primer les que el tenen desat; si no n'hi ha cap, la que es digui així. */
export function categoriesByCode(cats: { id: number; name: string; block: Block; code: string | null }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const c of cats) { const code = c.code ? null : codeOfName(c.block, c.name); if (code) m.set(`${c.block}|${code}`, c.id); }
  for (const c of cats) if (c.code) m.set(`${c.block}|${c.code}`, c.id);
  for (const [code, broad] of Object.entries(BROADER)) {
    const id = m.get(`despesa|${broad}`);
    if (id && !m.has(`despesa|${code}`)) m.set(`despesa|${code}`, id);
  }
  return m;
}

/** Preferències de qui fa servir l'app per proposar categories (setting `classificador`). */
export interface Prefs {
  /** Amb la targeta de menjar, quan un àpat és de feina: dies (0 = diumenge) i import en cèntims. */
  apats_feina?: { dies: number[]; min: number; max: number };
  /** Textos del concepte que volen dir «entre comptes meus» (p. ex. el nom d'un altre banc teu). */
  comptes_propis?: string[];
  /** Pistes pròpies: text del comerç → codi de categoria. */
  pistes?: [string, string][];
  /** Paraules que no identifiquen un comerç (p. ex. el teu barri). */
  paraules_buides?: string[];
}

export function parsePrefs(v: string | null | undefined): Prefs {
  try { const p = JSON.parse(v || "{}"); return p && typeof p === "object" ? p : {}; } catch { return {}; }
}
