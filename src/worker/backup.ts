// Còpia de seguretat setmanal fora de Cloudflare: cada diumenge el Worker exporta totes
// les taules de D1 a un JSON i el desa en un repositori privat de GitHub
// (copies/AAAA/AAAA-MM-DD.json). L'historial de versions el dona el mateix GitHub.
// Per a errors recents (últims 7 dies) hi ha a més el Time Travel de D1.

import { KEY_PREFIX } from "./devices";

export interface BackupEnv {
  DB: D1Database;
  /** Token fine-grained de GitHub amb només «Contents: read & write» al repositori de còpies. */
  GITHUB_BACKUP_TOKEN?: string;
  /** owner/nom del repositori privat de còpies. */
  BACKUP_REPO?: string;
}

/** Taules que no es copien: internes de SQLite/Cloudflare i els intents d'entrar. `ops` sí que hi va: si es restaurés una còpia sense, un
 * canvi que el mòbil encara tingués a la cua però ja fos a la còpia s'aplicaria dues vegades. */
const SKIP_TABLES = /^(sqlite_|_cf_|d1_|intents$)/;
/** Columnes que no surten de Cloudflare: hashes de les galetes dels dispositius. */
const SKIP_COLUMNS: Record<string, string[]> = { devices: ["token_hash"] };

export interface Dump {
  app: "despeses";
  version: 1;
  created_at: string;
  tables: Record<string, { schema: string; rows: Record<string, unknown>[] }>;
  /** Índexs i vistes: es creen després d'omplir les taules. */
  extres?: string[];
}

export async function dumpDatabase(db: D1Database, now = new Date()): Promise<Dump> {
  const { results } = await db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY name").all<{ name: string; sql: string }>();
  const tables: Dump["tables"] = {};
  for (const t of results) {
    if (SKIP_TABLES.test(t.name)) continue;
    const rows = (await db.prepare(`SELECT * FROM "${t.name.replace(/"/g, '""')}"`).all<Record<string, unknown>>()).results;
    const skip = SKIP_COLUMNS[t.name];
    if (skip) for (const r of rows) for (const col of skip) delete r[col];
    // L'empremta de la clau d'entrada tampoc no surt.
    if (t.name === "devices") for (const r of rows) if (String(r.email).startsWith(KEY_PREFIX)) r.email = KEY_PREFIX;
    tables[t.name] = { schema: t.sql, rows };
  }
  const extres = (await db.prepare("SELECT sql FROM sqlite_master WHERE type IN ('index', 'view') AND sql IS NOT NULL ORDER BY type, name").all<{ sql: string }>()).results.map((x) => x.sql);
  return { app: "despeses", version: 1, created_at: now.toISOString(), tables, extres };
}

export function backupPath(now: Date): string {
  const d = now.toISOString().slice(0, 10);
  return `copies/${d.slice(0, 4)}/${d}.json`;
}

export function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export interface BackupResult { ok: boolean; path?: string; rows?: number; bytes?: number; at: string; error?: string; /** Si ha fallat: quan va anar bé l'última. */ ok_at?: string }

export async function runBackup(env: BackupEnv, now = new Date()): Promise<BackupResult> {
  const at = now.toISOString();
  let result: BackupResult;
  try {
    if (!env.GITHUB_BACKUP_TOKEN || !env.BACKUP_REPO) throw new Error("Falta configurar GITHUB_BACKUP_TOKEN o BACKUP_REPO");
    const dump = await dumpDatabase(env.DB, now);
    const text = JSON.stringify(dump, null, 1);
    const path = backupPath(now);
    const url = `https://api.github.com/repos/${env.BACKUP_REPO}/contents/${path}`;
    const headers = {
      Authorization: `Bearer ${env.GITHUB_BACKUP_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "despeses-backup",
    };
    // Si ja hi ha una còpia d'avui (p. ex. una feta a mà), se substitueix.
    const prev = await fetch(url, { headers });
    const sha = prev.ok ? ((await prev.json()) as { sha?: string }).sha : undefined;
    const rows = Object.values(dump.tables).reduce((n, t) => n + t.rows.length, 0);
    const put = await fetch(url, {
      method: "PUT",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ message: `Còpia ${at.slice(0, 10)} (${rows} files)`, content: toBase64(text), ...(sha ? { sha } : {}) }),
    });
    if (!put.ok) throw new Error(`GitHub ${put.status}: ${(await put.text()).slice(0, 200)}`);
    result = { ok: true, path, rows, bytes: text.length, at };
  } catch (e) {
    result = { ok: false, at, error: (e as Error).message };
  }
  if (!result.ok) {
    // Es recorda quan va anar bé l'última, per poder-ho dir a Ajustos.
    const prev = (await backupStatus(env, now)).last;
    result.ok_at = prev?.ok ? prev.at : prev?.ok_at;
  }
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('backup_last', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(JSON.stringify(result)).run();
  return result;
}

/** Una còpia setmanal que no surt en 8 dies també és un error, encara que ningú n'hagi apuntat cap. */
const STALE_MS = 8 * 86400e3;

export interface BackupStatus { repo: string | null; configured: boolean; last: BackupResult | null; falla: boolean }

/**
 * Estat de les còpies. `falla`: n'hi hauria d'haver i no n'hi ha (l'última ha fallat, fa més de 8 dies o
 * s'ha perdut la configuració). Qui no les ha configurat mai no rep cap avís.
 */
export function backupStatusFrom(env: Omit<BackupEnv, "DB">, saved: string | undefined, now = new Date()): BackupStatus {
  const last = saved ? (JSON.parse(saved) as BackupResult) : null;
  const configured = !!(env.GITHUB_BACKUP_TOKEN && env.BACKUP_REPO);
  const inUse = configured || !!last?.ok || !!last?.ok_at;
  const falla = inUse && !!last && (!last.ok || now.getTime() - Date.parse(last.at) > STALE_MS);
  return { repo: env.BACKUP_REPO ?? null, configured, last, falla: falla || (inUse && !configured) };
}

export async function backupStatus(env: BackupEnv, now = new Date()): Promise<BackupStatus> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'backup_last'").first<{ value: string }>();
  return backupStatusFrom(env, row?.value, now);
}
