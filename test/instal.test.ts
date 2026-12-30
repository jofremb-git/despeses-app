import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sqlBase } from "../scripts/demo-base.mjs";
import { INITIAL_LANGS } from "../src/shared/idiomes";
import { INITIAL_CATEGORIES } from "../src/shared/inicials";
import type { Env } from "../src/worker/index";
import { d1 } from "./d1";

const TOTES = INITIAL_CATEGORIES.map((c) => `${c.block}|${c.code}`);
const TRIA = { pais: "FR", moneda: "EUR", idioma: "fr", categories: TOTES };
let db: ReturnType<typeof d1>, worker: typeof import("../src/worker/index").default, pem = "";
const arrenca = async () => { vi.resetModules(); vi.stubGlobal("__DEV_LOCAL__", true); worker = (await import("../src/worker/index")).default; };
const env = (e: Partial<Env> = {}) => ({ DB: db, DEV_NO_AUTH: "1", ...e }) as Env;
const crida = async (path: string, method = "GET", body?: unknown, e = env()) => {
  const r = await worker.fetch(new Request("http://127.0.0.1/api" + path, { method, body: body === undefined ? undefined : JSON.stringify(body) }), e, { waitUntil() {}, passThroughOnException() {} } as never);
  return { estat: r.status, cos: (await r.json()) as any };
};
const cron = async (e = env()) => { const w: Promise<unknown>[] = []; await worker.scheduled!({ cron: "0 6 * * *" } as never, e, { waitUntil: (p: Promise<unknown>) => w.push(p) } as never); await Promise.all(w); };
/** Enable Banking de mentida: respon segons el camí i apunta què se li demana. */
const banc = (respon: (path: string, url: URL, body: any) => unknown) => {
  const f = vi.fn(async (u: URL | string, init?: RequestInit) => {
    const url = new URL(String(u)), r = respon(url.pathname, url, init?.body ? JSON.parse(String(init.body)) : null);
    return r instanceof Response ? r : Response.json(r);
  });
  vi.stubGlobal("fetch", f);
  return f;
};
const EB = () => ({ EB_APP_ID: "app-1", EB_PRIVATE_KEY: pem });
beforeEach(async () => {
  db = d1(); await arrenca();
  if (!pem) {
    const k = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array((await crypto.subtle.exportKey("pkcs8", k.privateKey)) as ArrayBuffer)))}\n-----END PRIVATE KEY-----`;
  }
});
afterEach(() => vi.unstubAllGlobals());

describe("el primer cop", () => {
  it("fins que no s'acaba l'assistent no es pot fer res més, ni la sincronització de cada dia", async () => {
    const f = banc(() => ({ aspsps: [] }));
    const c = await crida("/cataleg", "GET", undefined, env(EB()));
    expect([c.estat, c.cos.pendent, c.cos.categories]).toEqual([200, true, []]);
    for (const [p, m, b] of [["/resum", "GET"], ["/moviments", "POST", {}], ["/edenred/pagament", "POST", { comerc: "Bar", import: "10" }], ["/banc/sincronitzar", "POST", {}], ["/banc/bancs", "GET"], ["/banc/connectar", "POST", { aspsp: "X" }], ["/banc/tornada", "GET"], ["/importar", "POST", {}], ["/categories", "POST", {}], ["/copia", "POST", {}], ["/config", "PUT", {}], ["/export.csv", "GET"]] as const)
      expect((await crida(p, m, b, env(EB()))).estat, p).toBe(409);
    db.exec("INSERT INTO bank_sessions (id, aspsp, valid_until) VALUES ('s','Banc','2099-01-01'); INSERT INTO accounts (name, kind, session_id, eb_uid) VALUES ('Banc','banc','s','u')");
    await cron(env(EB()));
    expect(f).not.toHaveBeenCalled();
    expect(db.sql("SELECT * FROM transactions")).toEqual([]);
  });
  it("en acabar ho crea tot en l'idioma triat, amb els codis, i s'obre", async () => {
    expect((await crida("/instal", "POST", { ...TRIA, targeta: true })).estat).toBe(200);
    const c = (await crida("/cataleg")).cos;
    expect([c.pendent, c.config]).toEqual([undefined, { pais: "FR", moneda: "EUR", drecera: true }]);
    expect(c.categories.length).toBe(TOTES.length);
    expect(c.categories.find((x: any) => x.code === "groceries").name).toBe("Courses");
    expect(c.categories.find((x: any) => x.code === "travel").tag_label).toBe("Destination");
    expect(c.accounts.map((a: any) => [a.name, a.code])).toEqual([["Espèces", "cash"], ["Titres-restaurant", "meal_card"]]);
    expect(c.people).toEqual([]);
    expect((await crida("/resum")).estat).toBe(200);
  });
  it("tocar dos cops no crea res dues vegades, i un cop feta no es pot tornar a fer", async () => {
    const r = await Promise.all([crida("/instal", "POST", TRIA), crida("/instal", "POST", TRIA)]);
    expect(r.map((x) => x.estat).sort()).toEqual([200, 200]);
    expect(db.sql("SELECT COUNT(*) n FROM accounts")[0].n).toBe(1);
    await crida("/cataleg");
    // Si la resposta es va perdre, tornar-ho a enviar deixa seguir, sense tocar res.
    expect(await crida("/instal", "POST", { ...TRIA, moneda: "SEK" })).toEqual({ estat: 200, cos: { ok: true, repetit: true } });
    expect((await crida("/cataleg")).cos.config.moneda).toBe("EUR");
    expect(db.sql("SELECT COUNT(*) n FROM accounts")[0].n).toBe(1);
  });
  it("si alguna cosa no és vàlida, segueix pendent i buida", async () => {
    for (const x of [{}, { ...TRIA, pais: "US" }, { ...TRIA, moneda: "XXX" }, { ...TRIA, idioma: "zz" }, { ...TRIA, categories: [] }, { ...TRIA, categories: ["ingres|salary"] }, { ...TRIA, pais: "toString" }])
      expect((await crida("/instal", "POST", x)).estat, JSON.stringify(x)).toBe(400);
    expect((await crida("/cataleg")).cos).toMatchObject({ pendent: true, categories: [], accounts: [] });
  });
  it("una base que ja estava en marxa no veu mai l'assistent, i segueix a Espanya i en euros", async () => {
    await (await import("../src/worker/db")).migrate(db);
    db.exec(sqlBase()); await arrenca();
    const c = (await crida("/cataleg")).cos;
    expect([c.pendent, c.config]).toEqual([undefined, { pais: "ES", moneda: "EUR", drecera: true }]);
    expect((await crida("/instal", "POST", TRIA)).cos.repetit).toBe(true);
    expect(db.sql("SELECT * FROM settings WHERE key IN ('app','assistent')")).toEqual([]);
  });
  it("tots els idiomes tenen un nom per a cada categoria, sense repetir-ne cap dins d'un bloc", () => {
    for (const l of INITIAL_LANGS) for (const b of ["despesa", "ingres", "inversio"]) {
      const noms = INITIAL_CATEGORIES.filter((c) => c.block === b).map((c) => c.name[l]);
      expect(noms.every(Boolean)).toBe(true); expect(new Set(noms).size, `${l} ${b}`).toBe(noms.length);
    }
  });
});

describe("país i moneda", () => {
  it("els bancs i el permís són del país triat, i un compte en una altra moneda no s'afegeix", async () => {
    await crida("/instal", "POST", { ...TRIA, pais: "SE", moneda: "SEK", idioma: "en" });
    const vist: unknown[] = [];
    banc((p, url, body) => {
      if (p === "/aspsps") { vist.push(url.searchParams.get("country")); return { aspsps: [{ name: "Banken", maximum_consent_validity: 7776000 }] }; }
      if (p === "/auth") { vist.push(body.aspsp.country); return { url: "https://banc.example/?state=" + body.state }; }
      return { session_id: "ses", access: { valid_until: "2099-01-01T00:00:00Z" }, accounts: [{ uid: "a", currency: "SEK" }, { uid: "b", currency: "EUR" }, { uid: "c", currency: "XXX", account_id: { iban: "SE0099" } }] };
    });
    const u = new URL((await crida("/banc/connectar", "POST", { aspsp: "Banken" }, env(EB()))).cos.url);
    await crida("/banc/tornada-manual", "POST", { url: `https://x.example/?code=1&state=${u.searchParams.get("state")}` }, env(EB()));
    expect(new Set(vist)).toEqual(new Set(["SE"]));
    expect(db.sql("SELECT eb_uid FROM accounts WHERE kind='banc' ORDER BY 1")).toEqual([{ eb_uid: "a" }, { eb_uid: "c" }]);
    const cash = db.sql("SELECT id FROM accounts WHERE code='cash'")[0].id;
    await crida("/moviments", "POST", { account_id: cash, date: "2026-12-20", amount: "7", description: "Kaffe", type: "despesa" });
    expect(db.sql("SELECT currency FROM transactions")).toEqual([{ currency: "SEK" }]);
    // Amb moviments, la moneda ja no es pot canviar; el país, sí.
    expect((await crida("/config", "PUT", { moneda: "EUR" })).estat).toBe(400);
    expect((await crida("/config", "PUT", { pais: "NO" })).estat).toBe(200);
    banc(() => ({ aspsps: [] }));
    expect((await crida("/cataleg", "GET", undefined, env(EB()))).cos.config).toMatchObject({ pais: "NO", moneda: "SEK" });
  });
  /** Connecta un banc de mentida amb aquests comptes; cada compte té un moviment en la moneda que digui `mov`. */
  const connecta = async (comptes: { uid: string; currency?: string; account_id?: { iban: string } }[], mov: Record<string, string> = {}, extra: object = {}) => {
    const paisos: (string | null)[] = [];
    banc((p, url, body) => {
      if (p === "/aspsps") { paisos.push(url.searchParams.get("country")); return { aspsps: url.searchParams.get("country") === "FR" ? [{ name: "Banque" }] : [{ name: "Altre" }] }; }
      if (p === "/auth") return { url: "https://banc.example/?state=" + body.state };
      if (p === "/sessions") return { session_id: "ses", accounts: comptes };
      if (p === "/sessions/ses") return { accounts: comptes.map((x) => x.uid), accounts_data: comptes.map((x) => ({ uid: x.uid })) };
      const uid = p.split("/")[2];
      return { transactions: [{ entry_reference: uid, transaction_amount: { amount: "100.00", currency: mov[uid] ?? "EUR" }, credit_debit_indicator: "DBIT", booking_date: new Date().toISOString().slice(0, 10), status: "BOOK", remittance_information: ["Botiga"] }] };
    });
    const c = await crida("/banc/connectar", "POST", { aspsp: "Banque", ...extra }, env(EB()));
    if (c.estat !== 200) return { ...c, paisos };
    return { ...(await crida("/banc/tornada-manual", "POST", { url: `https://x.example/?code=1&state=${new URL(c.cos.url).searchParams.get("state")}` }, env(EB()))), paisos };
  };
  const bancs = () => db.sql("SELECT eb_uid FROM accounts WHERE kind='banc' ORDER BY 1").map((x: any) => x.eb_uid);
  it("un compte en una altra moneda tampoc no entra a la sincronització següent, encara que el banc ja no digui la moneda", async () => {
    await crida("/instal", "POST", TRIA);
    expect((await connecta([{ uid: "u", currency: "USD" }], { u: "USD" })).estat).toBe(500);
    await cron(env(EB()));
    expect([bancs(), db.sql("SELECT * FROM transactions")]).toEqual([[], []]);
  });
  it("amb el mateix IBAN en dues monedes, es queda el de l'app i es diu quin no entra", async () => {
    await crida("/instal", "POST", TRIA);
    const iban = { account_id: { iban: "FR0011" } };
    expect((await connecta([{ uid: "e", currency: "EUR", ...iban }, { uid: "u", currency: "USD", ...iban }])).cos).toEqual({ comptes: ["Banque ·0011"], omesos: ["Banque (USD)"] });
    expect(bancs()).toEqual(["e"]);
  });
  it("d'un compte de diverses monedes només se n'agafen els moviments en la de l'app, i queda anotat", async () => {
    await crida("/instal", "POST", TRIA);
    await connecta([{ uid: "a", currency: "XXX" }, { uid: "b" }], { a: "USD" });
    await cron(env(EB()));
    expect(db.sql("SELECT amount, currency FROM transactions")).toEqual([{ amount: -10000, currency: "EUR" }]);
    expect((await crida("/banc/registre")).cos.map((x: any) => x.detail)).toEqual([null, "1 en una altra moneda, no afegits"]);
  });
  it("amb un banc connectat la moneda ja no es pot canviar, i en canviar de país el banc es renova al seu", async () => {
    await crida("/instal", "POST", TRIA);
    await connecta([{ uid: "e", currency: "EUR" }]);
    expect((await crida("/config", "PUT", { moneda: "SEK" })).estat).toBe(400);
    expect((await crida("/config", "PUT", { pais: "DE" })).estat).toBe(200);
    expect(await connecta([{ uid: "e", currency: "EUR" }], {}, { renova: true })).toMatchObject({ estat: 200, paisos: ["FR"] });
    expect((await connecta([], {})).paisos).toEqual(["DE"]);
  });
  it("proposa categories encara que siguin més generals, i entén altres idiomes només fora d'Espanya", async () => {
    const proposa = async (pais: string, merchant: string, amount = -900) => {
      db = d1(); await arrenca(); await crida("/instal", "POST", { ...TRIA, pais, idioma: "en" });
      const s = await (await (await import("../src/worker/db")).loadClassifier(db))({ ext_id: null, date: "2026-12-15", value_date: null, amount, currency: "EUR", merchant, merchant_key: merchant, description: merchant, bank_category: null, status: "BOOK", bizum_name: null }, 1);
      return s.category_id == null ? null : db.sql(`SELECT code FROM categories WHERE id=${s.category_id}`)[0].code;
    };
    expect(await proposa("FR", "carrefour city")).toBe("groceries");
    expect(await proposa("FR", "zara")).toBe("shopping");
    expect(await proposa("IT", "trattoria da gino")).toBe("meals_out");
    expect(await proposa("ES", "trattoria da gino")).toBeNull();
    expect(await proposa("DE", "gehalt dezember", 200000)).toBe("salary");
  });
});

describe("comprovar Enable Banking", () => {
  const estat = async (app: unknown, e: Partial<Env> = EB()) => { await arrenca(); banc((p) => (p === "/application" ? app : { aspsps: [] })); return (await crida("/banc/comprova", "GET", undefined, env(e))).cos; };
  const bona = { active: true, environment: "PRODUCTION", redirect_urls: ["http://127.0.0.1/api/banc/tornada"] };
  it("diu què falta en cada cas", async () => {
    await crida("/instal", "POST", TRIA);
    expect(await estat(bona)).toEqual({ estat: "ok", adreca: "http://127.0.0.1/api/banc/tornada" });
    expect(await estat(bona, {})).toMatchObject({ estat: "falta", falten: ["EB_APP_ID", "EB_PRIVATE_KEY"] });
    expect(await estat(bona, { ...EB(), EB_APP_ID: " " })).toMatchObject({ estat: "falta", falten: ["EB_APP_ID"] });
    expect(await estat(bona, { ...EB(), EB_PRIVATE_KEY: "mal enganxada" })).toMatchObject({ estat: "clau" });
    expect(await estat(new Response("{}", { status: 401 }))).toMatchObject({ estat: "clau" });
    expect(await estat(new Response("{}", { status: 503 }))).toMatchObject({ estat: "error" });
    expect(await estat({ ...bona, environment: "SANDBOX" })).toMatchObject({ estat: "proves" });
    expect(await estat({ ...bona, redirect_urls: ["https://altra.example"] })).toMatchObject({ estat: "adreca" });
    expect(await estat({ ...bona, active: false })).toMatchObject({ estat: "inactiva" });
  });
  it("si no hi ha connexió amb Enable Banking no culpa la clau", async () => {
    await crida("/instal", "POST", TRIA);
    await arrenca(); vi.stubGlobal("fetch", async () => { throw new TypeError("fetch failed"); });
    expect((await crida("/banc/comprova", "GET", undefined, env(EB()))).cos.estat).toBe("error");
  });
});

describe("la tornada del banc des d'un altre dispositiu", () => {
  // Alguns bancs (imagin) fan escanejar un QR i acaben al mòbil, que no ha entrat a l'app.
  const fora = (e: Partial<Env> = {}) => env({ ...EB(), DEV_NO_AUTH: undefined, CLAU_ENTRADA: "a2b3-c4d5-e6f7-g8h9-j0k1-m2n3-p4q5-r6s7", ...e });
  const torna = (q: string, method = "GET", path = "/banc/tornada") => worker.fetch(new Request(`https://app.example/api${path}${q}`, { method, headers: { "Accept-Language": "es" } }), fora(), { waitUntil() {}, passThroughOnException() {} } as never);
  const comenca = async () => {
    await crida("/instal", "POST", { ...TRIA, pais: "ES", idioma: "es" });
    let state = "";
    const f = banc((p, _u, body) => {
      if (p === "/aspsps") return { aspsps: [{ name: "imagin" }] };
      if (p === "/auth") { state = body.state; return { url: "https://banc.example" }; }
      if (p === "/sessions") return { session_id: "s1", accounts: [{ uid: "u1", account_id: { iban: "ES0000000000000000001234" }, currency: "EUR" }] };
      return {};
    });
    expect((await crida("/banc/connectar", "POST", { aspsp: "imagin" }, env(EB()))).estat).toBe(200);
    return { state, f };
  };
  const comptes = () => db.sql("SELECT id FROM accounts WHERE kind = 'banc'").length;

  it("connecta el banc, sense recordar el dispositiu ni ensenyar res dels comptes, i només un cop", async () => {
    const { state } = await comenca(), r = await torna(`?code=c&state=${state}`), html = await r.text();
    expect([r.status, r.headers.get("Set-Cookie"), comptes()]).toEqual([200, null, 1]);
    expect(html).toContain("Banco conectado");
    expect(html).not.toMatch(/imagin|1234/);
    expect((await torna(`?code=c&state=${state}`)).status).toBe(400);
    // La taula dels dispositius ni tan sols s'arriba a crear.
    expect(db.sql("SELECT name FROM sqlite_master WHERE name = 'devices'")).toEqual([]);
  });
  it("sense una autorització començada per l'app no fa res ni parla amb ningú", async () => {
    const { f } = await comenca(); f.mockClear();
    for (const q of ["", "?code=c", "?code=c&state=x", `?code=c&state=${crypto.randomUUID()}`, "?code=c&state=%25"]) expect((await torna(q)).status, q).toBe(400);
    expect(f).not.toHaveBeenCalled();
    expect(comptes()).toBe(0);
  });
  it("passada una hora ja no val", async () => {
    const { state } = await comenca();
    db.exec(`UPDATE settings SET value = json_set(value, '$.at', ${Date.now() - 3601_000}) WHERE key = 'auth_state:${state}'`);
    expect([(await torna(`?code=c&state=${state}`)).status, comptes()]).toEqual([400, 0]);
  });
  it("si es cancel·la al banc, o l'app s'ha quedat sense clau, ja no val", async () => {
    const { state } = await comenca(), r = await worker.fetch(new Request(`https://app.example/api/banc/tornada?code=c&state=${state}`), fora({ CLAU_ENTRADA: undefined }), { waitUntil() {}, passThroughOnException() {} } as never);
    expect([r.status, comptes()]).toEqual([401, 0]);
    expect((await torna(`?error=access_denied&state=${state}`)).status).toBe(400);
    expect([(await torna(`?code=c&state=${state}`)).status, comptes()]).toEqual([400, 0]);
  });
  it("amb un codi bo, la resta de l'app continua tancada", async () => {
    const { state } = await comenca(), q = `?code=c&state=${state}`;
    for (const [p, m] of [["/cataleg", "GET"], ["/moviments", "GET"], ["/banc/bancs", "GET"], ["/banc/tornada", "POST"], ["/banc/tornada/", "GET"], ["/banc/sincronitzar", "POST"]] as const) expect((await torna(q, m, p)).status, p).toBe(401);
    expect(comptes()).toBe(0);
  });
});
