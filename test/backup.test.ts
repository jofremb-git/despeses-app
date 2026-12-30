import { afterEach, describe, expect, it, vi } from "vitest";
import { backupPath, backupStatus, runBackup, toBase64 } from "../src/worker/backup";

function fakeDb(tables: Record<string, Record<string, unknown>[]>, saved: string[]) {
  return {
    prepare(sql: string) {
      const stmt = {
        bind(...args: unknown[]) { return { run: async () => { saved.push(String(args[0])); return {}; } }; },
        async first() { return saved.length ? { value: saved.at(-1) } : null; },
        async all() {
          if (sql.includes("'index'")) return { results: [{ sql: "CREATE VIEW v AS SELECT 1" }] };
          if (sql.includes("sqlite_master")) return { results: [...Object.keys(tables), "_cf_KV", "sqlite_sequence"].map((name) => ({ name, sql: `CREATE TABLE ${name} (x)` })) };
          const name = sql.match(/FROM "(.+)"/)![1];
          return { results: tables[name].map((r) => ({ ...r })) };
        },
      };
      return stmt;
    },
  } as unknown as D1Database;
}

afterEach(() => vi.unstubAllGlobals());

describe("còpia de seguretat", () => {
  it("camí per data", () => {
    expect(backupPath(new Date("2026-12-13T03:00:00Z"))).toBe("copies/2026/2026-12-13.json");
  });
  it("base64 amb accents", () => {
    expect(new TextDecoder().decode(Uint8Array.from(atob(toBase64("Còpia €")), (c) => c.charCodeAt(0)))).toBe("Còpia €");
  });
  it("exporta totes les taules (sense internes ni hashes) i les puja a GitHub", async () => {
    const saved: string[] = [];
    const db = fakeDb({ transactions: [{ id: 1, amount: -500 }], devices: [{ id: 1, name: "iPhone", token_hash: "secret" }] }, saved);
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return init?.method === "PUT" ? new Response("{}", { status: 201 }) : new Response("", { status: 404 });
    });
    const r = await runBackup({ DB: db, GITHUB_BACKUP_TOKEN: "t", BACKUP_REPO: "o/r" }, new Date("2026-12-13T03:00:00Z"));
    expect(r.ok).toBe(true);
    expect(r.rows).toBe(2);
    const put = calls.find((c) => c.init?.method === "PUT")!;
    expect(put.url).toBe("https://api.github.com/repos/o/r/contents/copies/2026/2026-12-13.json");
    const body = JSON.parse(put.init!.body as string);
    expect(body.sha).toBeUndefined();
    const dump = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(body.content), (c) => c.charCodeAt(0))));
    expect(Object.keys(dump.tables).sort()).toEqual(["devices", "transactions"]);
    expect(dump.tables.devices.rows[0].token_hash).toBeUndefined();
    expect(JSON.parse(saved[0]).ok).toBe(true);
  });
  it("sense token, desa l'error", async () => {
    const saved: string[] = [];
    const r = await runBackup({ DB: fakeDb({}, saved) });
    expect(r.ok).toBe(false);
    expect(JSON.parse(saved[0]).error).toContain("GITHUB_BACKUP_TOKEN");
  });
  it("avisa quan falla, quan és massa vella o quan es perd la configuració, i recorda l'última bona", async () => {
    const now = new Date("2026-12-20T04:00:00Z");
    const conf = { GITHUB_BACKUP_TOKEN: "t", BACKUP_REPO: "o/r" };
    const ok = (at: string) => [JSON.stringify({ ok: true, at })];
    const falla = async (saved: string[], env = {}) => (await backupStatus({ DB: fakeDb({}, saved), ...env }, now)).falla;
    expect(await falla(ok("2026-12-20T03:00:00Z"), conf)).toBe(false);
    expect(await falla(ok("2026-12-06T03:00:00Z"), conf)).toBe(true);
    expect(await falla(ok("2026-12-20T03:00:00Z"))).toBe(true);
    // Qui no n'ha configurat mai cap no rep avisos, encara que el cron ho provi.
    expect(await falla([])).toBe(false);
    const never: string[] = [];
    await runBackup({ DB: fakeDb({}, never) }, now);
    expect(await falla(never)).toBe(false);
    // Dues fallades seguides no fan oblidar l'última còpia bona.
    const saved = ok("2026-12-13T03:00:00Z");
    vi.stubGlobal("fetch", async () => new Response("no", { status: 401 }));
    await runBackup({ DB: fakeDb({}, saved), ...conf }, now);
    const r = await runBackup({ DB: fakeDb({}, saved), ...conf }, now);
    expect(r).toMatchObject({ ok: false, ok_at: "2026-12-13T03:00:00Z" });
    expect(await falla(saved, conf)).toBe(true);
  });
});
