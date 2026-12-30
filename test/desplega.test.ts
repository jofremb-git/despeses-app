// @ts-expect-error: el projecte no porta els tipus de Node.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error: és un guió de Node sense tipus.
import { configAmbBase } from "../scripts/desplega.mjs";

const ID = "11111111-2222-3333-4444-555555555555";
const toml = (d1: string) => `name = "x"\n\n[[d1_databases]]\nbinding = "DB"\n${d1}\n[triggers]\ncrons = ["0 6 * * *"]\n`;

describe("publicar contra la base que toca", () => {
  it("hi posa l'identificador i treu el nom, sense tocar la resta", () => {
    for (const d1 of ["", `database_name = "vella"\ndatabase_id = "${ID}"\n`]) {
      expect(configAmbBase(toml(d1), ID)).toBe(`name = "x"\n\n[[d1_databases]]\ndatabase_id = "${ID}"\nbinding = "DB"\n\n[triggers]\ncrons = ["0 6 * * *"]\n`);
    }
  });
  it("no publica si falta, és estrany o contradiu wrangler.toml", () => {
    expect(() => configAmbBase(toml(""), undefined)).toThrow(/Falta D1_DATABASE_ID/);
    expect(() => configAmbBase(toml(""), "  ")).toThrow(/Falta/);
    expect(() => configAmbBase(toml(""), "despeses")).toThrow(/no sembla/);
    expect(() => configAmbBase(toml(`database_id = "${ID.replace("1", "9")}"\n`), ID)).toThrow(/diferents/);
    expect(() => configAmbBase(`name = "x"`, ID)).toThrow(/n'hi ha 0/);
    expect(() => configAmbBase(toml("") + toml(""), ID)).toThrow(/n'hi ha 2/);
  });
  it("funciona amb el wrangler.toml del projecte", () => {
    const real = readFileSync("wrangler.toml", "utf8");
    const id = real.match(/^database_id\s*=\s*"([^"]+)"/m)?.[1] ?? ID;
    const out: string = configAmbBase(real, id);
    expect(out.match(/^database_id/gm)).toHaveLength(1);
    expect(out).toContain(`database_id = "${id}"`);
    expect(real).toMatch(/^keep_vars = true$/m);
  });
  it("wrangler.toml no porta res de cap instal·lació", () => {
    const conf = readFileSync("wrangler.toml", "utf8").replace(/^\s*#.*$/gm, "");
    expect(conf).not.toMatch(/^\s*\[+\s*vars/m);
    expect(conf).not.toMatch(/database_(id|name)|account_id|_AUD|_TEAM|[0-9a-f]{8}-[0-9a-f]{4}/i);
  });
});
