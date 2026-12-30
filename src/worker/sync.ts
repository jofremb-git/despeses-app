// Sincronización incremental con Enable Banking.
//
// BBVA permite unas 4 consultas desatendidas al día por permiso, y cada página de
// 30 movimientos cuenta como una. Por eso:
//  - se descarga por ventanas de 14 días (normalmente caben en 1 página);
//  - el cron gasta como mucho 1 página por cuenta y ejecución (2 ejecuciones al día);
//  - si una descarga inicial no cabe, se guarda por dónde iba y sigue en la siguiente;
//  - el botón «Sincronitzar ara» envía los datos del usuario presente (PSD2), que no cuentan para el cupo.
// La app nunca consulta al banco al abrirse: siempre lee de su base de datos.

import { eb, EbError, type EbEnv, type Psu } from "./eb";
import { Avis, logText } from "./idioma";
import { appConfig } from "./instal";
import { getSetting, insertTransaction, loadClassifier, setSetting } from "./db";
import { parseEbTransaction } from "../shared/logic";

const WINDOW_DAYS = 14;
const OVERLAP_DAYS = 4; // el banco contabiliza con 1-3 días de retraso

interface AccountRow {
  id: number;
  name: string;
  eb_uid: string;
  session_id: string;
  sync_from: string | null;
  last_booking_date: string | null;
  sync_cursor: string | null;
  session_status: string;
  valid_until: string;
}

export interface SyncResult { account: string; pages: number; nous: number; status: string; detail?: string }

function addDays(date: string, n: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const today = () => new Date().toISOString().slice(0, 10);

export const ownerNames = (v: string | null): string[] => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);

export async function syncAll(env: EbEnv & { DB: D1Database }, trigger: "cron" | "manual", psu?: Psu): Promise<SyncResult[]> {
  // Permisos sin cuentas (el banco no las dio al conectar): se completan solos.
  const orphan = await env.DB.prepare(
    "SELECT id, aspsp, valid_until FROM bank_sessions s WHERE status = 'activa' AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.session_id = s.id)",
  ).all<{ id: string; aspsp: string; valid_until: string }>();
  const repairErrors: SyncResult[] = [];
  for (const o of orphan.results) {
    try { await registerSession(env, o.id, o.aspsp, o.valid_until, []); }
    catch (e) {
      const detail = e instanceof Error ? e.message.slice(0, 400) : String(e);
      repairErrors.push({ account: o.aspsp, pages: 0, nous: 0, status: "error", detail });
      await env.DB.prepare("INSERT INTO sync_log (trigger, status, detail) VALUES (?, 'error', ?)").bind(trigger, logText(e, o.aspsp)).run();
    }
  }
  const { results } = await env.DB.prepare(
    `SELECT a.id, a.name, a.eb_uid, a.session_id, a.sync_from, a.last_booking_date, a.sync_cursor,
            s.status AS session_status, s.valid_until
     FROM accounts a JOIN bank_sessions s ON s.id = a.session_id
     WHERE a.kind = 'banc' AND a.active = 1`,
  ).all<AccountRow>();
  const classifier = await loadClassifier(env.DB);
  const owners = ownerNames(await getSetting(env.DB, "owner_names")), { moneda } = await appConfig(env.DB);
  const out: SyncResult[] = [...repairErrors];
  for (const acc of results) {
    if (acc.session_status !== "activa" || acc.valid_until < new Date().toISOString()) {
      out.push({ account: acc.name, pages: 0, nous: 0, status: "permis_caducat" });
      continue;
    }
    out.push(await syncAccount(env, acc, trigger === "cron" ? 1 : 8, classifier, owners, moneda, trigger, psu));
  }
  return out;
}

async function syncAccount(
  env: EbEnv & { DB: D1Database },
  acc: AccountRow,
  budget: number,
  classifier: Awaited<ReturnType<typeof loadClassifier>>,
  owners: string[],
  moneda: string,
  trigger: string,
  psu?: Psu,
): Promise<SyncResult> {
  const db = env.DB;
  let from = acc.sync_cursor
    ?? (acc.last_booking_date ? addDays(acc.last_booking_date, -OVERLAP_DAYS) : acc.sync_from ?? addDays(today(), -30));
  let pages = 0, nous = 0, altres = 0, status = "ok", detail: string | undefined;
  let lastBooking = acc.last_booking_date;
  let cursor: string | null = acc.sync_cursor;

  try {
    while (pages < budget) {
      const to = addDays(from, WINDOW_DAYS - 1) < today() ? addDays(from, WINDOW_DAYS - 1) : today();
      let cont: string | undefined;
      let windowDone = false;
      while (pages < budget) {
        const query: Record<string, string> = { date_from: from, date_to: to };
        if (cont) query.continuation_key = cont;
        const r = await eb<{ transactions?: any[]; continuation_key?: string }>(env, "GET", `/accounts/${acc.eb_uid}/transactions`, { query, psu });
        pages++;
        for (const raw of r.transactions ?? []) {
          const tx = parseEbTransaction(raw, owners);
          if (!tx.date) continue;
          // Un compte de diverses monedes: el que no és en la de l'app no es pot sumar amb la resta.
          if (tx.currency !== moneda) { altres++; continue; }
          if (await insertTransaction(db, acc.id, tx, raw, classifier)) nous++;
          if (tx.status === "BOOK" && (!lastBooking || tx.date > lastBooking)) lastBooking = tx.date;
        }
        cont = r.continuation_key || undefined;
        if (!cont) { windowDone = true; break; }
      }
      if (!windowDone) {
        // Ventana a medias: se repetirá entera la próxima vez (los duplicados se ignoran).
        cursor = from;
        break;
      }
      if (to >= today()) { cursor = null; break; }
      from = addDays(to, 1);
      cursor = from;
    }
  } catch (e) {
    if (e instanceof EbError && e.isQuota) status = "cupo";
    else if (e instanceof EbError && e.isExpired) {
      status = "permis_caducat";
      await db.prepare("UPDATE bank_sessions SET status = 'caducada' WHERE id = ?").bind(acc.session_id).run();
    } else status = "error";
    detail = logText(e);
    // Si falló a mitad de una descarga inicial, se sigue desde la ventana actual.
    if (acc.sync_cursor || !acc.last_booking_date) cursor = from;
  }

  if (altres && !detail) detail = logText(new Avis("{n} en una altra moneda, no afegits", { n: altres }));

  await db.batch([
    db.prepare("UPDATE accounts SET last_booking_date = ?, sync_cursor = ?, last_sync_at = datetime('now'), last_sync_status = ? WHERE id = ?")
      .bind(lastBooking, cursor, status, acc.id),
    db.prepare("INSERT INTO sync_log (account_id, trigger, pages, new_tx, status, detail) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(acc.id, trigger, pages, nous, status, detail ?? null),
  ]);
  return { account: acc.name, pages, nous, status, detail };
}

// ---------- Conectar un banco ----------

/** Comptes afegits, i els que no perquè són en una altra moneda. */
export interface Connected { comptes: string[]; omesos: string[] }

/** País on es va connectar cada banc: { "BBVA": "ES" }. */
export const BANK_COUNTRIES = "bancs_pais";
export async function bankCountries(db: D1Database): Promise<Record<string, string>> {
  try { return JSON.parse((await getSetting(db, BANK_COUNTRIES)) || "{}"); } catch { return {}; }
}

export async function startAuth(env: EbEnv & { DB: D1Database }, aspspName: string, redirectUrl: string, renova = false): Promise<string> {
  // Un banc que ja tens es renova al país on el vas connectar, encara que després l'hagis canviat.
  const pais = (renova && (await bankCountries(env.DB))[aspspName]) || (await appConfig(env.DB)).pais;
  const list = await eb<{ aspsps: any[] }>(env, "GET", "/aspsps", { query: { country: pais } });
  const aspsp = list.aspsps.find((a) => a.name.toLowerCase() === aspspName.toLowerCase())
    ?? list.aspsps.find((a) => a.name.toLowerCase().includes(aspspName.toLowerCase()));
  if (!aspsp) throw new Avis("No trobo el banc «{banc}»", { banc: aspspName });
  const seconds = Number(aspsp.maximum_consent_validity) || 90 * 86400;
  const validUntil = new Date(Date.now() + (seconds - 3600) * 1000).toISOString();
  const state = crypto.randomUUID();
  // Les que es van deixar a mitges fa més d'un dia no serveixen de res.
  await env.DB.prepare("DELETE FROM settings WHERE key LIKE 'auth_state:%' AND COALESCE(json_extract(value, '$.at'), 0) < ?").bind(Date.now() - 86400e3).run();
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").bind(`auth_state:${state}`, JSON.stringify({ aspsp: aspsp.name, pais, validUntil, at: Date.now() })).run();
  const r = await eb<{ url: string }>(env, "POST", "/auth", {
    body: {
      access: { valid_until: validUntil },
      aspsp: { name: aspsp.name, country: pais },
      state,
      redirect_url: redirectUrl,
      psu_type: "personal",
    },
  });
  return r.url;
}

const TORNADA_MAX = 3600_000;
/**
 * Si aquesta tornada del banc és d'una autorització que l'app ha començat fa menys d'una hora i encara no s'ha fet servir.
 * `state` és un identificador a l'atzar que només tenen qui l'ha començada, Enable Banking i el banc.
 */
export async function authPending(db: D1Database, state: string | undefined): Promise<boolean> {
  if (!state || !/^[0-9a-f-]{36}$/.test(state)) return false;
  try {
    const at = Number(JSON.parse((await getSetting(db, `auth_state:${state}`)) || "{}").at);
    return at > 0 && Date.now() - at < TORNADA_MAX;
  } catch { return false; }
}

/** S'ha dit que no al banc: aquesta autorització ja no val. */
export const cancelAuth = (db: D1Database, state: string) => db.prepare("DELETE FROM settings WHERE key = ?").bind(`auth_state:${state}`).run();

/** Completa la autorización con el `code` que devuelve el banco y da de alta las cuentas. */
export async function finishAuth(env: EbEnv & { DB: D1Database }, code: string, state: string): Promise<Connected> {
  const key = `auth_state:${state}`;
  // Es llegeix i s'esborra alhora: cada autorització només val un cop.
  const saved = await env.DB.prepare("DELETE FROM settings WHERE key = ? RETURNING value").bind(key).first<{ value: string }>();
  if (!saved) throw new Avis("Aquesta autorització no l'ha iniciat l'app o ja s'ha fet servir.");
  const { aspsp, pais, validUntil } = JSON.parse(saved.value);
  const s = await eb<any>(env, "POST", "/sessions", { body: { code } });
  const r = await registerSession(env, s.session_id, aspsp, s.access?.valid_until ?? validUntil, s.accounts ?? []);
  if (pais) await setSetting(env.DB, BANK_COUNTRIES, JSON.stringify({ ...(await bankCountries(env.DB)), [aspsp]: pais }));
  return r;
}

/** Reaprovecha una sesión ya autorizada sin volver a pasar por el banco. */
export async function importSession(env: EbEnv & { DB: D1Database }, sessionId: string): Promise<Connected> {
  const s = await eb<any>(env, "GET", `/sessions/${sessionId}`);
  const aspsp = s.aspsp?.name ?? "Banc";
  const validUntil = s.access?.valid_until ?? new Date(Date.now() + 90 * 86400e3).toISOString();
  const accounts = sessionAccounts(s);
  return registerSession(env, sessionId, aspsp, validUntil, accounts);
}

/** Comptes d'una sessió: `accounts_data` (objectes) o `accounts` (uids), el que no estigui buit. */
function sessionAccounts(s: any): any[] {
  const pick = (x: unknown) => (Array.isArray(x) && x.length ? x : null);
  const list = pick(s.accounts_data) ?? pick(s.accounts) ?? [];
  return list.map((a: any) => (typeof a === "string" ? { uid: a } : a)).filter((a: any) => a?.uid);
}

async function registerSession(env: EbEnv & { DB: D1Database }, sessionId: string, aspsp: string, validUntil: string, accounts: any[]): Promise<Connected> {
  const db = env.DB;
  if (!accounts.length) {
    // Algunos bancos (Sabadell) no devuelven las cuentas al crear la sesión: se piden aparte.
    const s = await eb<any>(env, "GET", `/sessions/${sessionId}`);
    accounts = sessionAccounts(s);
    if (!accounts.length) {
      throw new Avis("{banc} no ha retornat cap compte (estat del permís: {estat}). Torna a connectar-lo i marca els comptes a la pantalla del banc.", { banc: aspsp, estat: s.status ?? "?" });
    }
  }
  await db.prepare(
    "INSERT INTO bank_sessions (id, aspsp, valid_until, status) VALUES (?, ?, ?, 'activa') ON CONFLICT(id) DO UPDATE SET valid_until = excluded.valid_until, status = 'activa'",
  ).bind(sessionId, aspsp, validUntil).run();
  // Primera descarga: desde el día 1 del mes anterior, para poder comparar.
  const now = new Date();
  const syncFrom = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
  const names: string[] = [], foreign: string[] = [], { moneda } = await appConfig(db);
  // El nombre del titular (si el banco lo da) sirve para no confundirlo con un comercio.
  const holders = accounts.map((a) => a.name).filter((n: unknown): n is string => typeof n === "string" && n.length > 2);
  if (holders.length) {
    const cur = ownerNames(await getSetting(db, "owner_names"));
    const merged = [...new Set([...cur, ...holders])];
    await setSetting(db, "owner_names", merged.join(", "));
  }
  for (const a of accounts) {
    // Tot es compta en una sola moneda i sense convertir: un compte en una altra no s'afegeix. «XXX» vol dir que el banc no ho diu.
    // Es mira abans que res: un mateix IBAN pot tenir un compte per a cada moneda.
    if (a.currency && a.currency !== "XXX" && a.currency !== moneda) { foreign.push(`${aspsp} (${a.currency})`); continue; }
    const iban = a.account_id?.iban ?? null;
    let name = `${aspsp}${iban ? " ·" + iban.slice(-4) : ""}`;
    if (names.includes(name)) name += ` ${names.filter((n) => n.startsWith(name)).length + 1}`;
    // Si la cuenta ya existía (reautorización), se mantiene su historial y se cambia de permiso.
    const existing = iban
      ? await db.prepare("SELECT id FROM accounts WHERE iban = ? AND kind = 'banc'").bind(iban).first<{ id: number }>()
      : null;
    // Un compte on fins ara s'importaven extractes (p. ex. «MyInvestor») passa a baixar del banc, sense duplicar.
    const adopted = existing ? null : await db.prepare(
      `SELECT id, (SELECT MAX(date) FROM transactions t WHERE t.account_id = accounts.id) AS last FROM accounts
       WHERE kind = 'manual' AND session_id IS NULL AND length(name) >= 3
         AND (lower(?) LIKE lower(name) || '%' OR lower(name) LIKE lower(?) || '%')
       ORDER BY id LIMIT 1`,
    ).bind(aspsp, aspsp).first<{ id: number; last: string | null }>();
    if (existing) {
      await db.prepare("UPDATE accounts SET session_id = ?, eb_uid = ?, active = 1 WHERE id = ?").bind(sessionId, a.uid, existing.id).run();
    } else if (adopted) {
      const from = adopted.last ? new Date(Date.parse(adopted.last) - 30 * 86400e3).toISOString().slice(0, 10) : syncFrom;
      await db.prepare("UPDATE accounts SET kind = 'banc', session_id = ?, eb_uid = ?, iban = ?, sync_from = ?, active = 1 WHERE id = ?")
        .bind(sessionId, a.uid, iban, from, adopted.id).run();
      name = (await db.prepare("SELECT name FROM accounts WHERE id = ?").bind(adopted.id).first<{ name: string }>())!.name;
    } else {
      await db.prepare(
        "INSERT INTO accounts (name, kind, session_id, eb_uid, iban, sync_from) VALUES (?, 'banc', ?, ?, ?, ?) ON CONFLICT(eb_uid) DO UPDATE SET session_id = excluded.session_id, active = 1",
      ).bind(name, sessionId, a.uid, iban, syncFrom).run();
    }
    names.push(name);
  }
  // Un permís antic que s'ha quedat sense comptes (renovació) es marca com a substituït.
  await db.prepare(
    "UPDATE bank_sessions SET status = 'substituida' WHERE status = 'activa' AND id != ? AND aspsp = ? AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.session_id = bank_sessions.id)",
  ).bind(sessionId, aspsp).run();
  // Sense cap compte, el permís no queda actiu: si no, la propera sincronització el tornaria a mirar.
  if (!names.length && foreign.length) await db.prepare("UPDATE bank_sessions SET status = 'substituida' WHERE id = ?").bind(sessionId).run();
  if (!names.length && foreign.length) throw new Avis("Aquests comptes no són en {moneda} i no s'han afegit: {noms}", { moneda, noms: foreign.join(", ") });
  if (!names.length) throw new Avis("{banc} ha autoritzat el permís però no ha retornat cap compte. Torna-ho a provar i marca els comptes a la pantalla del banc.", { banc: aspsp });
  return { comptes: names, omesos: foreign };
}
