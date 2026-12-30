import { describe, expect, it } from "vitest";
import type { Category } from "../web/src/api";
import { iconColor, iconOf } from "../web/src/groupicon";
import { groupsOf } from "../web/src/groups";

let id = 0;
const cat = (name: string, grp: string | null, x: Partial<Category> = {}): Category => ({ id: ++id, name, block: "despesa", archived: 0, sort: 0, description: null, tag_label: null, grp, ...x });

describe("icones i ordre dels grups", () => {
  it("amb codi, un grup manté la icona, el color i el lloc encara que es digui d'una altra manera", () => {
    const vell = groupsOf([cat("Cotxe", "Transport"), cat("Àpats fora", "Menjar"), cat("Zoo", "Animals")], "despesa");
    const nou = groupsOf([cat("Car", "Getting around", { grp_code: "g_transport" }), cat("Eating out", "Zz food", { grp_code: "g_food" }), cat("Zoo", "Animals", { grp_code: null })], "despesa");
    expect(vell.map((g) => [g.name, g.icon])).toEqual([["Menjar", "g_food"], ["Transport", "g_transport"], ["Animals", ""]]);
    expect(nou.map((g) => [g.name, g.icon])).toEqual([["Zz food", "g_food"], ["Getting around", "g_transport"], ["Animals", ""]]);
  });
  it("una categoria sola fa servir el seu codi; sense codi, el nom", () => {
    expect(iconOf(cat("Salary", null, { block: "ingres", code: "salary" }))).toBe("salary");
    expect(iconOf(cat("Sou", null, { block: "ingres" }))).toBe("salary");
    expect(iconOf(cat("Esport", null))).toBe("g_sport");
    expect(iconOf(cat("Coses meves", null))).toBe("");
    expect(iconOf(undefined)).toBe("none");
    expect(iconColor("")).toBe(iconColor("no existeix"));
  });
});

it("una categoria teva que s'assembla a una de coneguda no n'agafa la icona", () => {
  const c = (name: string) => iconOf({ id: 1, name, block: "ingres", archived: 0, sort: 0, description: null, tag_label: null });
  expect([c("Sou"), c("Sou 2")]).toEqual(["salary", ""]);
});
