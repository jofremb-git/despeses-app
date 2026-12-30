import { describe, expect, it, vi } from "vitest";
import { sqlBase } from "../scripts/demo-base.mjs";
import { BASE_VERSION, LAST_VERSION, MIGRATIONS } from "../src/worker/schema";
import { d1 } from "./d1";

const load = async () => { vi.resetModules(); return import("../src/worker/db"); };
const versions = (db: ReturnType<typeof d1>) => db.sql("SELECT version FROM _migrations ORDER BY 1").map((r) => r.version);
/** Tot el que hi ha a la base, estructura inclosa. */
const tot = (db: ReturnType<typeof d1>) => ({
  estructura: db.sql("SELECT type, name, sql FROM sqlite_master ORDER BY type, name"),
  files: Object.fromEntries(db.sql("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((t) => [t.name, db.sql(`SELECT * FROM ${t.name}`)])),
});
/** Una base en marxa, amb dades inventades. */
async function plena() {
  const db = d1();
  await (await load()).migrate(db);
  db.exec(`${sqlBase()}
    INSERT INTO accounts (id, name, kind) VALUES (51,'Banc A','banc');
    INSERT INTO transactions (id, account_id, ext_id, date, amount, merchant, merchant_key, rebuig) VALUES (1,51,'a','2026-12-01',-1250,'Forn','forn',NULL),(2,2,'ap:x','2026-12-01',-990,'Bar','bar','Pagat amb Banc A el 01/12');
    INSERT INTO allocations (tx_id, type, category_id, amount, month) VALUES (1,'despesa',8,-1250,'2026-12');`);
  return db;
}

describe("estructura de la base", () => {
  it("una base nova neix a l'última versió i sense dades de ningú", async () => {
    const db = d1();
    await (await load()).migrate(db);
    expect(versions(db).at(-1)).toBe(LAST_VERSION());
    for (const t of ["categories", "people", "accounts", "transactions", "rules"]) expect(db.sql(`SELECT * FROM ${t}`), t).toEqual([]);
  });
  it("una base que ja és al dia queda exactament igual", async () => {
    const db = await plena(), abans = tot(db);
    const m = await load();
    await m.migrate(db); await m.migrate(db); await (await load()).migrate(db);
    expect(tot(db)).toEqual(abans);
  });
  it("una de més antiga que BASE no es toca: s'atura amb un avís", async () => {
    for (const v of [1, 7, 8]) {
      const db = d1();
      db.exec(`CREATE TABLE _migrations (version INTEGER PRIMARY KEY, at TEXT NOT NULL DEFAULT (datetime('now'))); INSERT INTO _migrations (version) VALUES (${v}); CREATE TABLE categories (id INTEGER)`);
      const abans = tot(db);
      await expect((await load()).migrate(db)).rejects.toThrow("massa antiga");
      expect(tot(db)).toEqual(abans);
    }
  });
  it("si hi ha taules però no se sap la versió, no deixa res a mig fer", async () => {
    const db = d1();
    db.exec("CREATE TABLE rules (id INTEGER PRIMARY KEY, x TEXT); INSERT INTO rules VALUES (1, 'meu')");
    await expect((await load()).migrate(db)).rejects.toThrow();
    expect(db.sql("SELECT * FROM rules")).toEqual([{ id: 1, x: "meu" }]);
    expect(db.sql("SELECT name FROM sqlite_master WHERE name = 'settings'")).toEqual([]);
  });
  it("diverses peticions alhora creen la base un sol cop, encara que /entrar ja hagi creat els dispositius", async () => {
    const db = d1();
    await (await import("../src/worker/devices")).issueDevice(db, "algu@example.com", "iPhone");
    const [a, b] = [await load(), await load()];
    await Promise.all([a.migrate(db), a.migrate(db), b.migrate(db)]);
    expect(versions(db)).toEqual([BASE_VERSION, ...MIGRATIONS.map((_, i) => BASE_VERSION + 1 + i)]);
    expect(db.sql("SELECT name FROM devices")).toEqual([{ name: "iPhone" }]);
  });
  it("les migracions que vinguin s'apliquen en ordre des de la 10, i si una falla no deixa res a mitges", async () => {
    const db = await plena(), n = MIGRATIONS.length;
    vi.resetModules();
    const schema = await import("../src/worker/schema");
    schema.MIGRATIONS.push(["ALTER TABLE people ADD COLUMN prova TEXT", "UPDATE people SET prova = 'x'"], ["UPDATE people SET prova = 'y'", "INSERT INTO no_hi_es VALUES (1)"]);
    const { migrate } = await import("../src/worker/db");
    await expect(migrate(db)).rejects.toThrow("no_hi_es");
    expect(versions(db).at(-1)).toBe(BASE_VERSION + n + 1);
    expect(db.sql("SELECT DISTINCT prova FROM people")).toEqual([{ prova: "x" }]);
  });
});

describe("codis i preferències", () => {
  const tx = (merchant: string, amount = -900, date = "2026-12-15") => ({ ext_id: null, date, value_date: null, amount, currency: "EUR", merchant, merchant_key: merchant, description: merchant, bank_category: null, status: "BOOK", bizum_name: null });
  it("les preferències de la base canvien les propostes", async () => {
    const db = await plena();
    db.exec(`INSERT INTO settings VALUES ('classificador', '${JSON.stringify({ apats_feina: { dies: [1, 2, 3, 4], min: 700, max: 2200 }, comptes_propis: ["bancnou"], pistes: [["zona verda", "parking"]], paraules_buides: ["vilanova"] })}');
      INSERT INTO categories (name, block, archived) VALUES ('PARKING','despesa',1),('Altres 2','despesa',0);
      INSERT INTO transactions (id, account_id, ext_id, date, amount, merchant, merchant_key, reviewed) VALUES (9,51,'z','2026-12-02',-500,'Vilanova Zeta','vilanova zeta',1),(10,51,'y','2026-12-03',-500,'Vilanova Zeta','vilanova zeta',1);
      INSERT INTO allocations (tx_id, type, category_id, amount, month) VALUES (9,'despesa',13,-500,'2026-12'),(10,'despesa',13,-500,'2026-12');`);
    const cl = await (await load()).loadClassifier(db);
    const cat = async (m: string, amount?: number, date?: string, acc = 51) => {
      const s = await cl(tx(m, amount, date), acc);
      return s.category_id == null ? s.type : db.sql(`SELECT name FROM categories WHERE id=${s.category_id}`)[0].name;
    };
    expect(await cat("zona verda")).toBe("Parking");
    expect(await cat("zona verda bicing")).toBe("Bicing");
    expect(await cat("zona verda bar")).toBe("Àpats fora");
    expect(await cat("bancnou")).toBe("transferencia");
    expect(await cat("zeta")).toBe("Llibres"); // «vilanova» no compta com a marca
    expect(await cat("zzz", -2200, "2026-12-14", 2)).toBe("Àpats de feina"); // dilluns
    expect(await cat("zzz", -2201, "2026-12-14", 2)).toBe("Àpats fora");
    expect(await cat("zzz", -700, "2026-12-17", 2)).toBe("Àpats de feina"); // dijous
    expect(await cat("zzz", -900, "2026-12-18", 2)).toBe("Àpats fora"); // divendres
  });
  it("sense preferències, cap d'aquestes regles no s'aplica", async () => {
    const db = await plena(), cl = await (await load()).loadClassifier(db);
    expect((await cl(tx("bancnou"), 51)).type).toBe("despesa");
    expect((await cl(tx("zona verda"), 51)).category_id).toBeNull();
    expect((await cl(tx("zzz", -900, "2026-12-14"), 2)).category_id).toBe(8);
  });
  it("canviar el nom d'una categoria o de la targeta no trenca les propostes", async () => {
    const db = await plena();
    db.exec("UPDATE categories SET name='Eating out' WHERE code='meals_out'; UPDATE accounts SET name='Dinars' WHERE code='meal_card'");
    await expect((await (await load()).loadClassifier(db))(tx("zzz"), 2)).resolves.toMatchObject({ category_id: 8 });
  });
});

describe("canvis de la cua del mòbil que el servidor ja havia aplicat", () => {
  const hora = Date.now();
  /** Una base amb un canvi ja aplicat (la resposta es va perdre) i un moviment tocat després. */
  async function prepara() {
    const db = await plena();
    db.exec(`INSERT INTO ops VALUES ('canvi-ja-aplicat-1',0,${hora}),('canvi-ja-aplicat-1',1,${hora});
      UPDATE transactions SET note='desat', created_at='2026-01-01 00:00:00'`);
    vi.resetModules(); vi.stubGlobal("__DEV_LOCAL__", true);
    const w = (await import("../src/worker/index")).default;
    const envia = async (op: string, fet: number, path: string, method: string, body?: unknown) => {
      const r = await w.fetch(new Request("http://127.0.0.1/api" + path, { method, body: body ? JSON.stringify(body) : undefined, headers: { "X-Despeses-Op": op, "X-Despeses-Fet": String(fet) } }),
        { DB: db, DEV_NO_AUTH: "1" } as never, { waitUntil() {}, passThroughOnException() {} } as never);
      return { estat: r.status, cos: (await r.json()) as Record<string, unknown> };
    };
    return { db, envia };
  }
  it("un que ja s'havia aplicat no es repeteix, i un de més antic no en trepitja cap", async () => {
    const { db, envia } = await prepara();
    expect(await envia("canvi-ja-aplicat-1", hora, "/moviments/1", "PUT", { note: "un altre cop" })).toEqual({ estat: 200, cos: { ok: true, repetit: true } });
    expect((await envia("canvi-antic-000001", hora - 5000, "/moviments/1", "PUT", { note: "antic" })).estat).toBe(409);
    expect(db.sql("SELECT note FROM transactions WHERE id=1")[0].note).toBe("desat");
    expect(db.sql("SELECT MAX(version) v FROM _migrations")[0].v).toBe(BASE_VERSION);
  });
  it("un de pendent s'aplica un sol cop, amb la seva marca", async () => {
    const { db, envia } = await prepara();
    const nou = { account_id: 1, date: "2026-12-20", amount: "7", description: "Fet abans", type: "despesa", category_id: 1 };
    const [a, b] = await Promise.all([envia("canvi-pendent-0001", hora + 1, "/moviments", "POST", nou), envia("canvi-pendent-0001", hora + 1, "/moviments", "POST", nou)]);
    expect([a.estat, b.estat]).toEqual([200, 200]);
    expect(db.sql("SELECT COUNT(*) n FROM transactions WHERE description='Fet abans'")[0].n).toBe(1);
    expect(db.sql("SELECT tx FROM ops WHERE id='canvi-pendent-0001'")).toEqual([{ tx: 0 }]);
  });
  it("la còpia setmanal porta els moviments i la marca dels canvis ja aplicats", async () => {
    const { db } = await prepara();
    const { dumpDatabase } = await import("../src/worker/backup");
    const { tables } = await dumpDatabase(db);
    expect(tables.ops.rows).toEqual(db.sql("SELECT * FROM ops"));
    expect(tables.transactions.rows.length).toBe(2);
  });
  it("una còpia restaurada queda igual, amb els índexs i les vistes, i l'app hi funciona", async () => {
    const { db } = await prepara();
    const { dumpDatabase } = await import("../src/worker/backup");
    const { tables, extres } = await dumpDatabase(db), nova = d1();
    nova.exec("PRAGMA foreign_keys = OFF");
    for (const [t, { schema, rows }] of Object.entries(tables)) {
      nova.exec(schema);
      for (const r of rows) await nova.prepare(`INSERT INTO "${t}" (${Object.keys(r).join(",")}) VALUES (${Object.keys(r).map(() => "?").join(",")})`).bind(...(Object.values(r) as never[])).run();
    }
    for (const x of extres!) nova.exec(x);
    const mida = (x: typeof db) => x.sql("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name != 'intents' ORDER BY 1, 2");
    expect(mida(nova)).toEqual(mida(db));
    expect(nova.sql("SELECT * FROM live_allocations")).toEqual(db.sql("SELECT * FROM live_allocations"));
  });
});
