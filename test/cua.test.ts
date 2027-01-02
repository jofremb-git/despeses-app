import { describe, expect, it } from "vitest";
import type { Tx } from "../web/src/api";
import { applyOps, type Op } from "../web/src/cua-vista";

const tx = (id: number, reviewed = 0): Tx => ({
  id, account_id: 1, account: "Banc", account_kind: "banc", date: "2026-01-02", amount: -1000, merchant: `Botiga ${id}`, description: null, bank_category: null,
  status: "BOOK", reviewed, confidence: 1, suggested_by: null, note: null, allocations: [{ type: "despesa", category_id: 1, person_id: null, amount: -1000, month: "2026-01" }],
});
const op = (o: Partial<Op>): Op => ({ id: "x", method: "PUT", path: "/moviments/1", what: "", at: 0, fails: 0, ...o });
const REVISAR = "/moviments?revisar=1", confirma = (...ids: number[]) => op({ method: "POST", path: "/revisar/confirmar", body: { ids } });

describe("canvis que encara s'envien, vistos a les llistes", () => {
  it("sense canvis torna la mateixa resposta", () => { const l = [tx(1)]; expect(applyOps(REVISAR, l, [])).toBe(l); expect(applyOps(REVISAR, l, [confirma(9)])).toBe(l); });
  it("confirmar el treu de Revisar però no de Moviments", () => {
    expect(applyOps(REVISAR, [tx(1), tx(2)], [confirma(1)]).map((t) => t.id)).toEqual([2]);
    expect(applyOps("/moviments?mes=2026-01", [tx(1), tx(2)], [confirma(1)]).map((t) => t.reviewed)).toEqual([1, 0]);
  });
  it("desfer el torna a Revisar, tant si encara hi era com si ja no", () => {
    const desfer = op({ body: { reviewed: false }, tx: tx(1) });
    expect(applyOps(REVISAR, [tx(1)], [confirma(1), desfer]).map((t) => t.id)).toEqual([1]);
    expect(applyOps(REVISAR, [] as Tx[], [desfer]).map((t) => [t.id, t.reviewed])).toEqual([[1, 0]]);
    expect(applyOps(REVISAR, [] as Tx[], [desfer, confirma(1)])).toEqual([]);
  });
  it("l'últim canvi guanya, i aplicar-lo dues vegades dona el mateix", () => {
    const ops = [op({ body: { note: "a" } }), op({ body: { note: "b" } })];
    const r = applyOps("/moviments/1", tx(1), ops);
    expect(r.note).toBe("b"); expect(applyOps("/moviments/1", r, ops)).toEqual(r);
  });
  it("una etiqueta nova surt al catàleg abans d'enviar-se, un sol cop i al davant", () => {
    const cat = { tags: [{ category_id: 7, tag: "Roma" }] }, al = (tag: string) => op({ body: { allocations: [{ category_id: 7, tag }] } });
    expect(applyOps("/cataleg", cat, [al("Oslo"), al(" Oslo "), al("Roma")]).tags.map((x) => x.tag)).toEqual(["Oslo", "Roma"]);
    expect(applyOps("/cataleg", {} as typeof cat, [op({ method: "POST", path: "/moviments", body: { category_id: 7, tag: "Oslo" } })]).tags).toEqual([{ category_id: 7, tag: "Oslo" }]);
    expect(applyOps("/cataleg", cat, [al("Roma"), confirma(1)])).toBe(cat);
  });
  it("esborrar el treu de la llista; les altres respostes no es toquen", () => {
    const del = op({ method: "DELETE" });
    expect(applyOps("/moviments?mes=2026-01", [tx(1), tx(2)], [del]).map((t) => t.id)).toEqual([2]);
    const r = { pending: 3 }; expect(applyOps("/resum?mes=2026-01", r, [del])).toBe(r);
  });
});
