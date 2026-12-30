import { afterEach, describe, expect, it, vi } from "vitest";
import { devNoAuth } from "../src/worker/auth";
import worker, { type Env } from "../src/worker/index";

// Una base que falla si algú la toca: sense entrar no s'ha d'arribar a cap dada.
const DB = { prepare() { throw new Error("S'ha tocat la base sense haver entrat"); } } as unknown as D1Database;
const env = (extra: Partial<Env> = {}) => ({ DB, DEV_NO_AUTH: "1", ...extra }) as Env;
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const call = (url: string, init?: RequestInit, e = env()) => worker.fetch(new Request(url, init), e, ctx);

/** Capçaleres amb què algú de fora podria fer veure que és local. */
const SPOOF = {
  Host: "localhost:8787", "X-Forwarded-Host": "127.0.0.1", "X-Forwarded-For": "127.0.0.1", "CF-Connecting-IP": "127.0.0.1",
  Forwarded: "host=localhost", Origin: "http://localhost:8787", Referer: "http://localhost:8787/",
};
const PATHS = ["/api/cataleg", "/api/resum", "/api/export.csv", "/api/copia", "/api/moviments", "/api/dispositius"];

afterEach(() => vi.unstubAllGlobals());

describe("DEV_NO_AUTH no obre mai l'app publicada", () => {
  it("amb un domini públic, tota l'API respon 401", async () => {
    for (const p of PATHS) {
      expect((await call(`https://despeses.example.workers.dev${p}`)).status, p).toBe(401);
      expect((await call(`https://despeses.example.workers.dev${p}`, { headers: SPOOF })).status, `${p} fent-se passar per local`).toBe(401);
    }
    expect((await call("https://despeses.example.workers.dev/api/moviments", { method: "POST", body: "{}" })).status).toBe(401);
  });
  it("el codi publicat (sense __DEV_LOCAL__) no s'obre ni amb una adreça local", async () => {
    expect((await call("http://127.0.0.1:8787/api/cataleg")).status).toBe(401);
    expect((await call("http://localhost:8787/entrar")).status).toBe(401);
  });
  it("ni compilat per a local s'obre amb un domini públic", async () => {
    vi.stubGlobal("__DEV_LOCAL__", true);
    for (const p of PATHS) expect((await call(`https://despeses.example.workers.dev${p}`, { headers: SPOOF })).status, p).toBe(401);
    expect(devNoAuth(new Request("https://localhost.example.com/"), { DEV_NO_AUTH: "1" })).toBe(false);
  });
  it("en local funciona només amb les tres condicions", () => {
    const req = new Request("http://127.0.0.1:8787/api/cataleg");
    expect(devNoAuth(req, { DEV_NO_AUTH: "1" })).toBe(false);
    vi.stubGlobal("__DEV_LOCAL__", true);
    expect(devNoAuth(req, { DEV_NO_AUTH: "1" })).toBe(true);
    expect(devNoAuth(req, {})).toBe(false);
  });
});

describe("sense configuració, tot tancat", () => {
  it("cap ACCESS_*, o només un, respon 401", async () => {
    for (const e of [{}, { ACCESS_TEAM: "equip" }, { ACCESS_AUD: "aud" }]) {
      const r = await call("https://despeses.example.workers.dev/api/cataleg", { headers: { "Cf-Access-Jwt-Assertion": "a.b.c" } }, env({ DEV_NO_AUTH: undefined, ...e }));
      expect(r.status).toBe(401);
    }
  });
});
