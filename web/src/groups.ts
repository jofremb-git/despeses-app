import type { Category } from "./api";
import { iconOf } from "./groupicon";

// Categories en dos nivells: cada categoria pot anar dins d'un grup (Menjar, Transport…).
// Els grups coneguts surten en aquest ordre; els nous, després, per ordre alfabètic.
const ORDER = [
  "groceries", "g_food", "housing", "utilities", "g_transport", "health", "g_sport", "g_leisure", "g_shopping", "g_care", "g_subscriptions", "g_travel", "g_other",
  "g_funds", "g_alternatives",
];

export interface Group { name: string; icon: string; cats: Category[] }

/** Agrupa les categories d'un bloc. Una categoria sense grup fa de grup per si sola. */
export function groupsOf(categories: Category[], block: Category["block"], withArchived = false): Group[] {
  const m = new Map<string, Category[]>();
  for (const c of categories) {
    if (c.block !== block || (!withArchived && c.archived)) continue;
    const g = c.grp || c.name;
    m.set(g, [...(m.get(g) ?? []), c]);
  }
  const rank = (g: Group) => { const i = ORDER.indexOf(g.icon); return i < 0 ? 999 : i; };
  // Un grup amb categories de codis diferents (pot passar en moure'n una) fa servir el primer codi que tingui.
  const icon = (cats: Category[]) => cats.map(iconOf).find(Boolean) ?? "";
  return [...m.entries()]
    .map(([name, cats]) => ({ name, icon: icon(cats), cats: cats.sort((x, y) => x.sort - y.sort || x.name.localeCompare(y.name, "ca")) }))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "ca"));
}

/** «Menjar · Àpats fora»; si el grup i la categoria es diuen igual, només un cop. */
export function catLabel(c: Category | undefined): string {
  if (!c) return "?";
  return c.grp && c.grp !== c.name ? `${c.grp} · ${c.name}` : c.name;
}

/** Noms de grup que ja existeixen en un bloc (per triar-ne un en editar). */
export function groupNames(categories: Category[], block: Category["block"]): string[] {
  return groupsOf(categories, block, true).filter((g) => g.cats.some((c) => c.grp)).map((g) => g.name);
}
