import { beforeEach, describe, expect, it, vi } from "vitest";
import { entryMode, MAX_TRIES, MAX_TOTAL, sameKey, whoTries } from "../src/worker/entrar";
import type { Env } from "../src/worker/index";
import { d1 } from "./d1";

const CLAU = "k7wq-9dme-x2ra-tz5h-b8nv-c3pf-0gjs-4ye6", ALTRA = "zz4t-8mxe-q1va-ry6h-n9bw-d2gk-3cjp-57sf";
const B = "https://despeses.example.workers.dev";
let db: ReturnType<typeof d1>, worker: typeof import("../src/worker/index").default;
const env = (e: Partial<Env> = {}) => ({ DB: db, CLAU_ENTRADA: CLAU, ...e }) as Env;
const crida = (p: string, init: RequestInit = {}, e = env()) => worker.fetch(new Request(B + p, { redirect: "manual", ...init }), e, { waitUntil() {}, passThroughOnException() {} } as never);
const entra = (clau: string, h: Record<string, string> = {}, e = env()) => crida("/entrar", { method: "POST", body: new URLSearchParams({ clau, mode: "standalone" }), headers: { "CF-Connecting-IP": "1.2.3.4", Origin: B, "Sec-Fetch-Site": "same-origin", ...h } }, e);
const galeta = (r: Response) => r.headers.get("Set-Cookie")?.split(";")[0] ?? "";
beforeEach(async () => { db = d1(); vi.resetModules(); worker = (await import("../src/worker/index")).default; });

describe("clau d'entrada", () => {
  it("sense clau, o amb una de massa fàcil, tot tancat i no es pot entrar ni encertant-la", async () => {
    for (const k of [undefined, "", "   ", "curta", CLAU.slice(0, 34), "a".repeat(40), Array(8).fill("abab").join("-"), "123456789012345678901234", "abcdefghijklmnopqrstuvwxyz", "contrasenyacontrasenya123", CLAU.toUpperCase()]) {
      const e = env({ CLAU_ENTRADA: k });
      expect(["cap", "feble"]).toContain(entryMode(e));
      expect((await crida("/api/cataleg", {}, e)).status, String(k)).toBe(401);
      expect((await crida("/entrar", {}, e)).status).toBe(401);
      const r = await entra(k ?? "", {}, e);
      expect([r.status, r.headers.get("Set-Cookie")]).toEqual([401, null]);
    }
    expect(db.sql("SELECT name FROM sqlite_master WHERE name IN ('intents','transactions')")).toEqual([]);
  });
  it("amb la clau bona dona la galeta i s'entra; els espais de copiar-la no molesten", async () => {
    expect((await crida("/api/cataleg")).status).toBe(401);
    const r = await entra(` ${CLAU}\n`);
    expect([r.status, r.headers.get("Location")]).toEqual([303, "/"]);
    expect(r.headers.get("Set-Cookie")).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    const h = { Cookie: galeta(r) };
    expect((await crida("/api/cataleg", { headers: h })).status).toBe(200);
    expect((await crida("/entrar", { headers: h })).status).toBe(303);
    const { items } = (await (await crida("/api/dispositius", { headers: { ...h, "User-Agent": "x" } })).json()) as { items: { name: string; email: string }[] };
    expect(items.length).toBe(1); expect(items[0].email).toBe(""); // l'empremta de la clau no surt
    expect(db.sql("SELECT qui FROM intents WHERE qui <> '*'")).toEqual([]);
    const { dumpDatabase } = await import("../src/worker/backup");
    const copia = await dumpDatabase(db);
    expect([copia.tables.intents, copia.tables.devices.rows.map((d) => [d.email, d.token_hash])]).toEqual([undefined, [["clau:", undefined]]]);
    expect(JSON.stringify(db.sql("SELECT * FROM devices"))).not.toContain(CLAU);
  });
  it("una clau dolenta no entra ni es repeteix a la pàgina", async () => {
    for (const k of ["", ALTRA, CLAU.toUpperCase(), CLAU + "x", CLAU.slice(1), '"><script>alert(1)</script>']) {
      const r = await entra(k, { "CF-Connecting-IP": `9.9.9.${k.length}` });
      expect([r.status, r.headers.get("Set-Cookie")], k).toEqual([401, null]);
      const t = await r.text(); if (k) expect(t).not.toContain(k);
    }
    expect((await crida("/entrar?clau=" + CLAU)).headers.get("Set-Cookie")).toBeNull();
    expect(await (await crida("/entrar?mode=%22%3E%3Cscript%3E")).text()).not.toContain('"><script>');
  });
  it("canviar la clau, treure-la o passar a Access fa fora tots els dispositius que hi havien entrat", async () => {
    const h = { Cookie: galeta(await entra(CLAU)) };
    const amb = async (e: Partial<Env>) => (await crida("/api/dispositius", { headers: h }, env(e))).status;
    expect(await amb({})).toBe(200);
    expect(await amb({ CLAU_ENTRADA: ALTRA })).toBe(401);
    expect(await amb({ CLAU_ENTRADA: undefined })).toBe(401);
    expect(await amb({ CLAU_ENTRADA: "curta" })).toBe(401);
    expect(await amb({ ACCESS_TEAM: "t", ACCESS_AUD: "a" })).toBe(401);
    expect(await amb({})).toBe(200);
  });
  it("si es treu Access, els dispositius d'abans no hi entren fins que torna, i amb clau no surten a la llista", async () => {
    const { issueDevice } = await import("../src/worker/devices");
    const h = { Cookie: `__Host-despeses=${(await issueDevice(db, "algu@example.com", "iPhone · app")).token}` };
    const amb = async (e: Partial<Env>) => (await crida("/api/cataleg", { headers: h }, env(e))).status;
    for (const k of [undefined, "curta", CLAU, ALTRA]) {
      expect(await amb({ CLAU_ENTRADA: k }), String(k)).toBe(401);
      expect((await crida("/entrar", { headers: h }, env({ CLAU_ENTRADA: k }))).status).not.toBe(303);
    }
    expect(await amb({ ACCESS_TEAM: "t", ACCESS_AUD: "a" })).toBe(200);
    const nou = { Cookie: galeta(await entra(CLAU)) };
    expect(((await (await crida("/api/dispositius", { headers: nou })).json()) as any).items.length).toBe(1);
  });
  it("amb Access configurat, la clau no serveix i els dispositius d'ara segueixen igual", async () => {
    const e = env({ ACCESS_TEAM: "t", ACCESS_AUD: "a" });
    const r = await entra(CLAU, {}, e); expect([r.status, r.headers.get("Set-Cookie")]).toEqual([401, null]);
    const { issueDevice } = await import("../src/worker/devices");
    const { token } = await issueDevice(db, "algu@example.com", "iPhone · app");
    for (const x of [e, env({ ACCESS_TEAM: "t", ACCESS_AUD: "a", CLAU_ENTRADA: undefined })]) {
      const d = await crida("/api/dispositius", { headers: { Cookie: `__Host-despeses=${token}` } }, x);
      expect(d.status).toBe(200); expect(((await d.json()) as any).items[0].email).toBe("algu@example.com");
    }
  });
  it("un formulari enviat des d'una altra web no compta", async () => {
    for (const h of [{ Origin: "https://altra.example" }, { Origin: "null" }, { "Sec-Fetch-Site": "cross-site" }]) expect((await entra(CLAU, h as never)).status).toBe(403);
  });
});

describe("límit d'intents", () => {
  it("després de deu errors, ni la clau bona; des d'un altre lloc, sí; i caduca", async () => {
    for (let i = 0; i < MAX_TRIES; i++) expect((await entra(ALTRA)).status).toBe(401);
    expect((await entra(CLAU)).status).toBe(429);
    expect(db.sql("SELECT n FROM intents").map((x) => x.n)).toEqual([MAX_TRIES, MAX_TRIES]); // insistir ja no escriu
    expect((await entra(CLAU, { "CF-Connecting-IP": "5.6.7.8" })).status).toBe(303);
    db.exec("UPDATE intents SET des = des - 16*60000");
    expect((await entra(CLAU)).status).toBe(303);
  });
  it("molts alhora no se salten el límit", async () => {
    const r = await Promise.all(Array.from({ length: 40 }, () => entra(ALTRA)));
    expect(r.filter((x) => x.status === 401).length).toBe(MAX_TRIES);
    expect(r.filter((x) => x.status === 429).length).toBe(30);
  });
  it("des de moltes adreces es deixa d'apuntar, però ningú de fora no et pot deixar sense entrar", async () => {
    for (let i = 0; i < MAX_TOTAL; i++) expect((await entra(ALTRA, { "CF-Connecting-IP": `2001:db8:${i.toString(16)}::1` })).status).toBe(401);
    const abans = db.sql("SELECT * FROM intents");
    expect((await entra(ALTRA, { "CF-Connecting-IP": "2001:db8:ffff::1" })).status).toBe(429);
    expect(db.sql("SELECT * FROM intents")).toEqual(abans);
    expect((await entra(CLAU)).status).toBe(303);
    expect((await entra(CLAU, { "CF-Connecting-IP": "8.8.8.8" })).status).toBe(303);
  });
  it("les adreces d'una mateixa xarxa IPv6 compten juntes", async () => {
    for (let i = 0; i < MAX_TRIES; i++) expect((await entra(ALTRA, { "CF-Connecting-IP": `2001:db8:1:2::${i}` })).status).toBe(401);
    expect((await entra(CLAU, { "CF-Connecting-IP": "2001:db8:1:2:9::9" })).status).toBe(429);
    expect((await entra(CLAU, { "CF-Connecting-IP": "2001:db8:1:3::1" })).status).toBe(303);
  });
  it("un formulari enorme es talla de seguida, encara que no digui què ocupa", async () => {
    let enviat = 0;
    const body = new ReadableStream({ pull(c) { enviat += 1024; if (enviat > 5e6) c.close(); else c.enqueue(new Uint8Array(1024).fill(97)); } });
    const r = await crida("/entrar", { method: "POST", body, duplex: "half", headers: { "CF-Connecting-IP": "7.7.7.7", Origin: B } } as never);
    expect(r.status).toBe(413); expect(enviat).toBeLessThan(20_000);
    expect((await entra("a".repeat(5000), { "CF-Connecting-IP": "7.7.7.8" })).status).toBe(413);
  });
  it("amb IPv6 compta la xarxa, s'escrigui com s'escrigui", () => {
    expect(whoTries("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2");
    expect(whoTries("2001:0DB8:0001:0002:0:0:0:9")).toBe("2001:db8:1:2");
    expect(whoTries("2001:db8::1")).toBe("2001:db8:0:0");
    expect(whoTries("1.2.3.4")).toBe("1.2.3.4");
  });
  it("sameKey", async () => { expect(await sameKey("a", "a")).toBe(true); expect(await sameKey("a", "b")).toBe(false); expect(await sameKey("", "a")).toBe(false); });
});
