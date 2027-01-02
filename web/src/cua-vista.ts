// Com es veu un moviment mentre el canvi que hi has fet encara s'està enviant. Funcions pures (proves a test/).
import type { Allocation, Catalog, Tx } from "./api";
import { cleanTag } from "../../src/shared/logic";

export interface Op {
  seq?: number; id: string; method: "PUT" | "POST" | "DELETE"; path: string; body?: unknown;
  /** Què és, per a la llista de canvis per enviar («Mercat · −12,40 €»). */
  what: string;
  /** El moviment abans del canvi: a Revisar, per tornar-lo a posar a la llista en desfer. */
  tx?: Tx;
  /** Quan l'has fet: el servidor no deixa que un canvi antic en trepitgi un de posterior. */
  at: number;
  /** Cops que el servidor ha fallat amb aquest canvi, i des de quan. */
  fails: number; since?: number;
  /** Per què el servidor no l'ha volgut. Si n'hi ha, el canvi espera que decideixis què fer-ne. */
  error?: string;
  /** El servidor en té un de posterior del mateix moviment. */
  older?: boolean;
  /** L'has volgut desar igualment, per sobre del posterior. */
  force?: boolean;
}

/** Els moviments que toca un canvi i com queden (null: esborrat). */
function effect(op: Op): { ids: number[]; f: (t: Tx) => Tx | null } | null {
  if (op.path === "/revisar/confirmar") return { ids: (op.body as { ids: number[] }).ids, f: (t) => ({ ...t, reviewed: 1 }) };
  const m = /^\/moviments\/(\d+)$/.exec(op.path);
  if (!m) return null;
  const ids = [Number(m[1])];
  if (op.method === "DELETE") return { ids, f: () => null };
  const b = op.body as { allocations?: Allocation[]; note?: string; reviewed?: boolean };
  return {
    ids,
    f: (t) => ({
      ...t,
      allocations: b.allocations ?? t.allocations,
      note: b.note !== undefined ? b.note || null : t.note,
      reviewed: b.reviewed !== undefined ? Number(b.reviewed) : t.reviewed,
    }),
  };
}

/** Les etiquetes noves (p. ex. un viatge) es poden triar en altres moviments des que les deses, al davant de tot. */
function withTags(cat: Catalog, ops: Op[]): Catalog {
  const abans = cat.tags ?? [];
  let tags = abans;
  for (const op of ops) {
    const b = (op.body ?? {}) as { allocations?: Partial<Allocation>[] } & Partial<Allocation>;
    for (const a of b.allocations ?? [b]) {
      const tag = cleanTag(a.tag), category_id = a.category_id;
      if (tag && category_id && !tags.some((x) => x.category_id === category_id && x.tag === tag)) tags = [{ category_id, tag }, ...tags];
    }
  }
  return tags === abans ? cat : { ...cat, tags };
}

/** Aplica els canvis, en ordre, a una resposta de /moviments (una llista o un de sol) o al catàleg. Les altres queden igual. */
export function applyOps<T>(path: string, data: T, ops: Op[]): T {
  if (path === "/cataleg" && data) return withTags(data as unknown as Catalog, ops) as unknown as T;
  if (!path.startsWith("/moviments") || !ops.length || !data) return data;
  const list = Array.isArray(data), revisar = /[?&]revisar=1/.test(path);
  let out = (list ? data : [data]) as Tx[];
  let changed = false;
  for (const op of ops) {
    const e = effect(op);
    if (!e) continue;
    // «Desfer» a Revisar: el moviment ja no era a la llista i hi torna.
    if (revisar && op.tx && !out.some((t) => t.id === op.tx!.id)) out = [...out, { ...op.tx, reviewed: 1 }];
    if (!out.some((t) => e.ids.includes(t.id))) continue;
    changed = true;
    out = out.flatMap((t) => { if (!e.ids.includes(t.id)) return [t]; const n = e.f(t); return n ? [n] : []; });
  }
  if (!changed) return data;
  if (!list) return (out[0] ?? data) as T;
  return (revisar ? out.filter((t) => !t.reviewed) : out) as T;
}
