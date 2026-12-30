// Una D1 de mentida sobre el SQLite de Node, per provar migracions i consultes sense engegar el Worker.
// @ts-expect-error: el projecte no porta els tipus de Node.
import { DatabaseSync } from "node:sqlite";

export function d1(): D1Database & { sql(q: string): any[]; exec(q: string): void; copy(): ReturnType<typeof d1> } {
  return wrap(new DatabaseSync(":memory:"));
}
function wrap(raw: any): any {
  const stmt = (sql: string, args: unknown[] = []) => {
    const run = () => {
      const s = raw.prepare(sql);
      if (s.columns().length) return { results: s.all(...args), meta: {}, success: true };
      const r = s.run(...args);
      return { results: [], meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) }, success: true };
    };
    return { bind: (...a: unknown[]) => stmt(sql, a), all: async () => run(), run: async () => run(), first: async () => run().results[0] ?? null, _run: run };
  };
  return {
    prepare: (sql: string) => stmt(sql),
    async batch(list: { _run(): unknown }[]) {
      raw.exec("BEGIN");
      try { const r = list.map((s) => s._run()); raw.exec("COMMIT"); return r; } catch (e) { raw.exec("ROLLBACK"); throw e; }
    },
    sql: (q: string) => raw.prepare(q).all().map((r: object) => ({ ...r })),
    exec: (q: string) => raw.exec(q),
    copy() {
      const f = `${process.env.TMPDIR ?? "/tmp"}/d1-${crypto.randomUUID()}.sqlite`;
      raw.exec(`VACUUM INTO '${f}'`);
      return wrap(new DatabaseSync(f));
    },
  };
}
declare const process: { env: Record<string, string | undefined> };
