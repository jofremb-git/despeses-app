import { afterEach, describe, expect, it, vi } from "vitest";
import { hiHaNova } from "../web/src/novetats";

const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status });
/** `compare` i `main`: el que respon GitHub (null = no ho troba). */
const amb = (versio: unknown, compare: unknown, main: unknown = null) => vi.stubGlobal("fetch", vi.fn(async (u: string) =>
  u === "/versio.json" ? json(versio) : u.includes("/compare/") ? json(compare, compare ? 200 : 404) : json(main, main ? 200 : 404)));
const v = { data: "2027-01-12T00:00:00Z", commit: "abc" }, main = (date: string) => ({ commit: { committer: { date } } });
afterEach(() => vi.unstubAllGlobals());

describe("versió nova", () => {
  it("compta els commits que falten, encara que n'hi hagi de propis més nous", async () => {
    amb(v, { ahead_by: 1 }, main("2027-01-11T00:00:00Z")); expect(await hiHaNova()).toBe(true);
    amb(v, { ahead_by: 0 }); expect(await hiHaNova()).toBe(false);
  });
  it("si GitHub no coneix el commit, mira les dates", async () => {
    amb(v, null, main("2027-01-13T00:00:00Z")); expect(await hiHaNova()).toBe(true);
    amb(v, null, main("2027-01-11T00:00:00Z")); expect(await hiHaNova()).toBe(false);
  });
  it("si no es pot saber, no diu que estiguis al dia", async () => {
    amb(v, null); expect(await hiHaNova()).toBeNull();
    amb({ data: null, commit: null }, { ahead_by: 0 }); expect(await hiHaNova()).toBeNull();
  });
});
