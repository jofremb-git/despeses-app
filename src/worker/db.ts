import { BASE, BASE_VERSION, LAST_VERSION, LIVE_TX, MIGRATIONS } from "./schema";
import { Avis } from "./idioma";
import { parseConfig } from "../shared/config";
import { categoriesByCode, parsePrefs } from "../shared/codis";
import {
  type AllocInput, type AllocType, type Block, type ClassifyContext, type HistoryEntry, type ParsedTx, type Refundable, type Rule,
  REFUND_DAYS, brandKey, classify, cleanTag, monthOf, normalizeKey,
} from "../shared/logic";

let migrated = false;
/** Una base nova espera que es faci l'assistent (instal.ts). Va amb la mateixa transacció que la crea. */
const NEW_DB = "INSERT INTO settings (key, value) VALUES ('assistent', 'pendent')";

/**
 * Estat de la base en un sol viatge: si l'esquema és al dia i, d'una lectura, les claus de `settings` que calen
 * per arrencar. Torna null si falta migrar (o la base és nova): llavors es fa el camí llarg.
 */
export async function bootState(db: D1Database, keys: string[]): Promise<Map<string, string> | null> {
  try {
    const [v, st] = await db.batch<{ v: number; key: string; value: string }>([
      db.prepare("SELECT COALESCE(MAX(version), 0) AS v FROM _migrations"),
      settingsStmt(db, keys),
    ]);
    if ((v.results[0]?.v ?? 0) < LAST_VERSION()) return null;
    migrated = true;
    return new Map(st.results.map((r) => [r.key, r.value]));
  } catch (e) {
    if (/no such table/i.test(String(e))) return null;
    throw e;
  }
}

/** Deixa la base al dia: la crea si és nova i hi aplica les migracions que faltin. Es pot cridar tantes vegades com calgui. */
export async function migrate(db: D1Database): Promise<void> {
  if (migrated) return;
  await db.prepare("CREATE TABLE IF NOT EXISTS _migrations (version INTEGER PRIMARY KEY, at TEXT NOT NULL DEFAULT (datetime('now')))").run();
  const version = async () => (await db.prepare("SELECT COALESCE(MAX(version), 0) AS v FROM _migrations").first<{ v: number }>())?.v ?? 0;
  /** Tot o res. En obrir l'app arriben diverses peticions alhora: si una altra ja ho ha fet, aquesta falla sencera i se segueix. */
  const apply = async (to: number, stmts: D1PreparedStatement[]) => {
    await db.batch([...stmts, db.prepare("INSERT INTO _migrations (version) VALUES (?)").bind(to)])
      .catch(async (e) => { if ((await version()) < to) throw e; });
  };
  let v = await version();
  // Una base d'abans que l'app fos pública: s'ha d'haver posat al dia amb aquella versió. Aquí no es toca.
  if (v > 0 && v < BASE_VERSION) throw new Avis("Aquesta base de dades és d'una versió massa antiga ({n}). No s'hi ha tocat res.", { n: v });
  if (v === 0) { await apply(BASE_VERSION, [...BASE, NEW_DB].map((q) => db.prepare(q))); v = await version(); }
  for (; v < LAST_VERSION(); v++) {
    const m = MIGRATIONS[v - BASE_VERSION];
    await apply(v + 1, Array.isArray(m) ? m.map((q) => db.prepare(q)) : await m(db));
  }
  migrated = true;
}

export async function getSetting(db: D1Database, key: string): Promise<string | null> {
  const r = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
  return r?.value ?? null;
}

/** Diverses claus de `settings` en una sola consulta (per posar-la dins d'un batch). */
export function settingsStmt(db: D1Database, keys: string[]): D1PreparedStatement {
  return db.prepare(`SELECT key, value FROM settings WHERE key IN (${keys.map(() => "?").join(",")})`).bind(...keys);
}

export async function setSetting(db: D1Database, key: string, value: string): Promise<void> {
  await db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, value).run();
}

// ---------- Clasificación con datos de la base ----------

/** El compte és la targeta de menjar: ho diu el codi o, si no en té, el nom de sempre. */
const IS_MEAL_CARD = "(COALESCE(code, CASE WHEN lower(name) = 'edenred' THEN 'meal_card' END, '') = 'meal_card')";
export const MEAL_CARD_SQL = `SELECT id FROM accounts WHERE kind = 'manual' AND ${IS_MEAL_CARD} ORDER BY code IS NULL, id LIMIT 1`;

export type Classifier = (tx: ParsedTx, accountId?: number) => Promise<ReturnType<typeof classify>>;

/** Història revisada per comerç: es carrega una sola vegada per classificar molts moviments. */
interface HistRow { tx_id: number; date: string; merchant_key: string; tx_amount: number; type: AllocType; category_id: number | null; person_id: number | null; tag: string | null; amount: number }

/** La part que defineix un moviment revisat: si n'hi ha una sola, aquesta; si és repartit, la despesa pròpia. */
function mainPart(parts: HistRow[]): HistRow | null {
  if (parts.length === 1) {
    const a = parts[0];
    // Un reemborsament és cosa d'un cop (et tornen un regal): no ensenya què fer amb els Bizums d'aquesta persona.
    if (a.type === "despesa" && a.tx_amount > 0) return null;
    return ["cobrament", "recuperar"].includes(a.type) && a.person_id == null ? null : a;
  }
  const own = parts.filter((a) => a.type === "despesa" && a.category_id != null).sort((x, y) => Math.abs(y.amount) - Math.abs(x.amount))[0];
  return own ?? null;
}

export async function loadClassifier(db: D1Database): Promise<Classifier> {
  const [rules, cats, people, pots, hist, meal, refunds, owed, settings] = await Promise.all([
    db.prepare("SELECT id, pattern, type, category_id, person_id, tag FROM rules").all<Rule>(),
    db.prepare("SELECT id, name, block, code FROM categories WHERE archived = 0").all<{ id: number; name: string; block: Block; code: string | null }>(),
    db.prepare("SELECT id, name, aliases FROM people").all<{ id: number; name: string; aliases: string }>(),
    db.prepare(POTS_SQL).all<PotRow>(),
    db.prepare(
      `SELECT t.id AS tx_id, t.date, t.merchant_key, t.amount AS tx_amount, a.type, a.category_id, a.person_id, a.tag, a.amount
       FROM transactions t JOIN allocations a ON a.tx_id = t.id
       WHERE t.reviewed = 1 AND t.merchant_key IS NOT NULL AND t.merchant_key != ''`,
    ).all<HistRow>(),
    db.prepare(MEAL_CARD_SQL).first<{ id: number }>(),
    db.prepare(`${REFUNDABLE_SQL} AND t.date >= date('now', '-${REFUND_DAYS * 2} day')`).bind(0).all<RefundableRow>(),
    db.prepare(
      `SELECT person_id, -SUM(amount) AS owed FROM live_allocations
       WHERE type IN ('recuperar','cobrament') AND person_id IS NOT NULL GROUP BY person_id`,
    ).all<{ person_id: number; owed: number }>(),
    settingsStmt(db, ["classificador", "app"]).all<{ key: string; value: string }>(),
  ]);
  const owedMap = new Map(owed.results.map((r) => [r.person_id, r.owed]));
  const catMap = categoriesByCode(cats.results);
  const st = new Map(settings.results.map((r) => [r.key, r.value]));
  const prefs = parsePrefs(st.get("classificador"));
  const liveCats = new Set(cats.results.map((c) => c.id));
  const peopleKeys = people.results.map((p) => ({
    id: p.id,
    keys: [p.name, ...p.aliases.split(",")].map(normalizeKey).filter(Boolean),
  }));

  // Agrupa per moviment, en treu la part principal i l'indexa per comerç i per marca.
  const byTx = new Map<number, HistRow[]>();
  for (const r of hist.results) byTx.set(r.tx_id, [...(byTx.get(r.tx_id) ?? []), r]);
  const byKey = new Map<string, { row: HistRow; entry: Omit<HistoryEntry, "exact"> }[]>();
  const byBrand = new Map<string, { row: HistRow; entry: Omit<HistoryEntry, "exact"> }[]>();
  for (const parts of byTx.values()) {
    const m = mainPart(parts);
    // Les categories arxivades no es proposen.
    if (!m || (m.category_id != null && !liveCats.has(m.category_id))) continue;
    const item = { row: m, entry: { type: m.type, category_id: m.category_id, person_id: m.person_id, tag: m.tag, was_out: m.tx_amount < 0, date: m.date } };
    byKey.set(m.merchant_key, [...(byKey.get(m.merchant_key) ?? []), item]);
    const b = brandKey(m.merchant_key, prefs.paraules_buides);
    if (b) byBrand.set(b, [...(byBrand.get(b) ?? []), item]);
  }

  const base: Omit<ClassifyContext, "history"> = {
    rules: rules.results,
    openPots: pots.results.map((p) => ({ id: p.id, date: p.date, own: p.own, pending: p.to_collect - p.collected })),
    refundables: refunds.results,
    owedBy: (pid) => owedMap.get(pid) ?? 0,
    prefs,
    country: parseConfig(st.get("app")).pais,
    categoryId: (block, code) => catMap.get(`${block}|${code}`) ?? null,
    personForName: (name) => {
      const k = normalizeKey(name);
      return peopleKeys.find((p) => p.keys.some((pk) => k === pk || k.startsWith(pk + " ")))?.id ?? null;
    },
  };
  return async (tx, accountId) => {
    const history: HistoryEntry[] = [];
    if (tx.merchant_key) {
      for (const x of byKey.get(tx.merchant_key) ?? []) history.push({ ...x.entry, exact: true });
      const b = brandKey(tx.merchant_key, prefs.paraules_buides);
      if (b) for (const x of byBrand.get(b) ?? []) if (x.row.merchant_key !== tx.merchant_key) history.push({ ...x.entry, exact: false });
    }
    return classify(tx, { ...base, history, mealCard: meal != null && accountId === meal.id });
  };
}

/** Guarda un movimiento nuevo con su imputación sugerida. Devuelve false si ya existía. */
export async function insertTransaction(
  db: D1Database,
  accountId: number,
  tx: ParsedTx,
  raw: unknown,
  classifier: Classifier,
): Promise<boolean> {
  if (tx.ext_id) {
    const exists = await db.prepare("SELECT id, status FROM transactions WHERE account_id = ? AND ext_id = ?").bind(accountId, tx.ext_id).first<{ id: number; status: string }>();
    if (exists) {
      // Un pendiente que pasa a contabilizado se actualiza, no se duplica.
      if (exists.status !== tx.status) {
        await db.prepare("UPDATE transactions SET status = ?, date = ?, value_date = ?, amount = ? WHERE id = ?")
          .bind(tx.status, tx.date, tx.value_date, tx.amount, exists.id).run();
      }
      return false;
    }
    // El mateix moviment ja importat d'un extracte (abans de connectar el banc): s'hi enganxa en lloc de duplicar-lo.
    if (!tx.ext_id.startsWith("imp:")) {
      const imp = await db.prepare(
        `SELECT id FROM transactions WHERE account_id = ? AND ext_id LIKE 'imp:%' AND amount = ?
           AND date BETWEEN date(?, '-3 day') AND date(?, '+3 day')
         ORDER BY abs(julianday(date) - julianday(?)) LIMIT 1`,
      ).bind(accountId, tx.amount, tx.date, tx.date, tx.date).first<{ id: number }>();
      if (imp) {
        await db.prepare("UPDATE transactions SET ext_id = ?, status = ?, raw = ? WHERE id = ?")
          .bind(tx.ext_id, tx.status, raw ? JSON.stringify(raw) : null, imp.id).run();
        return false;
      }
    }
  }
  const s = await classifier(tx, accountId);
  const res = await db.prepare(
    `INSERT INTO transactions (account_id, ext_id, date, value_date, amount, currency, merchant, merchant_key, description, bank_category, status, reviewed, confidence, suggested_by, raw)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  ).bind(
    accountId, tx.ext_id, tx.date, tx.value_date, tx.amount, tx.currency, tx.merchant, tx.merchant_key,
    tx.description, tx.bank_category, tx.status, s.reviewed ? 1 : 0, s.confidence, s.by, raw ? JSON.stringify(raw) : null,
  ).first<{ id: number }>();
  await db.prepare("INSERT INTO allocations (tx_id, type, category_id, person_id, amount, month, ref_tx_id, tag) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(res!.id, s.type, s.category_id, s.person_id, tx.amount, s.month ?? monthOf(tx.date), s.ref_tx_id ?? null, s.tag ?? null).run();
  if (tx.amount < 0 && tx.ext_id && !tx.ext_id.startsWith("ap:")) await markDeclinedTwin(db, res!.id, accountId, tx.amount, tx.date);
  return true;
}

/** Les consultes que substitueixen les imputacions d'un moviment (per posar-les dins d'un batch). */
export function allocationStmts(db: D1Database, txId: number, allocs: AllocInput[]): D1PreparedStatement[] {
  return [
    db.prepare("DELETE FROM allocations WHERE tx_id = ?").bind(txId),
    ...allocs.map((a) =>
      db.prepare("INSERT INTO allocations (tx_id, type, category_id, person_id, amount, month, ref_tx_id, tag) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(txId, a.type, a.category_id, a.person_id, a.amount, a.month, a.ref_tx_id ?? null, cleanTag(a.tag))),
  ];
}

export async function replaceAllocations(db: D1Database, txId: number, allocs: AllocInput[]): Promise<void> {
  await db.batch(allocationStmts(db, txId, allocs));
}

// ---------- Reemborsaments ----------

export interface RefundableRow extends Refundable { merchant: string | null; amount: number }

/**
 * Despeses pròpies (amb part «despesa»), amb el que ja te n'han tornat en reemborsaments revisats.
 * La categoria, l'etiqueta i el mes són els de la part pròpia més gran. El paràmetre és el moviment
 * que s'està editant, perquè el seu propi reemborsament no compti com a ja tornat (0 = cap).
 * Les files de l'Excel (un total per mes, no una compra) no hi surten. S'hi afegeixen més condicions amb AND.
 */
export const REFUNDABLE_SQL = `
  SELECT t.id, t.date, t.merchant, t.amount,
    -(SELECT SUM(amount) FROM allocations WHERE tx_id = t.id AND type = 'despesa') AS own,
    (SELECT COALESCE(SUM(a.amount), 0) FROM allocations a JOIN transactions r ON r.id = a.tx_id
      WHERE a.ref_tx_id = t.id AND a.type = 'despesa' AND r.reviewed = 1 AND r.id != ?1) AS returned,
    m.category_id, m.tag, m.month
  FROM transactions t
  JOIN allocations m ON m.id = (SELECT id FROM allocations WHERE tx_id = t.id AND type = 'despesa' ORDER BY amount ASC, id LIMIT 1)
  WHERE t.amount < 0 AND COALESCE(t.ext_id, '') NOT LIKE 'xls:%' AND ${LIVE_TX}`;

// ---------- Despeses compartides amb amics ----------

export interface PotRow { id: number; date: string; merchant: string | null; amount: number; own: number; to_collect: number; collected: number }

/** Despeses amb una part «a recuperar» sense persona: el que falta és to_collect - collected. */
export const POTS_SQL = `
  SELECT t.id, t.date, t.merchant, t.amount,
    -(SELECT COALESCE(SUM(amount), 0) FROM live_allocations WHERE tx_id = t.id AND type = 'despesa') AS own,
    -(SELECT COALESCE(SUM(amount), 0) FROM live_allocations WHERE tx_id = t.id AND type = 'recuperar' AND person_id IS NULL) AS to_collect,
    (SELECT COALESCE(SUM(amount), 0) FROM live_allocations WHERE ref_tx_id = t.id AND type = 'cobrament') AS collected
  FROM transactions t
  WHERE t.id IN (SELECT tx_id FROM live_allocations WHERE type = 'recuperar' AND person_id IS NULL)
  ORDER BY t.date DESC, t.id DESC`;

/**
 * Quan el datàfon rebutja la Ticket Restaurant, es paga amb una altra targeta el mateix import. Si un pagament
 * d'Edenred enviat per la drecera (encara per revisar) té el mateix import i data (±1 dia) que un pagament d'un altre
 * compte, segurament no es va cobrar: es marca perquè a Revisar es vegi i s'esborri d'un toc.
 */
export async function markDeclinedTwin(db: D1Database, txId: number, accountId: number, amount: number, date: string): Promise<void> {
  const acc = await db.prepare(`SELECT name, ${IS_MEAL_CARD} AS meal FROM accounts WHERE id = ?`).bind(accountId).first<{ name: string; meal: number }>();
  if (!acc || acc.meal) return;
  const [, m, d] = date.split("-");
  await db.prepare(
    `UPDATE transactions SET rebuig = ?, rebuig_tx = ? WHERE id = (
       SELECT id FROM transactions WHERE ext_id LIKE 'ap:%' AND reviewed = 0 AND rebuig IS NULL AND amount = ?
         AND account_id != ? AND date BETWEEN date(?, '-1 day') AND date(?, '+1 day')
       ORDER BY abs(julianday(date) - julianday(?)) LIMIT 1)`,
  ).bind(`Pagat amb ${acc.name} el ${d}/${m}`, txId, amount, accountId, date, date, date).run();
}

/** El cas contrari: el pagament de la drecera arriba després que el de l'altra targeta (cua, sense connexió). */
export async function markDeclinedFromTwin(db: D1Database, edenredId: number, extId: string, amount: number, date: string): Promise<void> {
  const twin = await db.prepare(
    `SELECT t.id, t.date, a.name FROM transactions t JOIN accounts a ON a.id = t.account_id
     WHERE t.account_id != ? AND NOT ${IS_MEAL_CARD} AND t.amount = ? AND t.date BETWEEN date(?, '-1 day') AND date(?, '+1 day')
     ORDER BY abs(julianday(t.date) - julianday(?)) LIMIT 1`,
  ).bind(edenredId, amount, date, date, date).first<{ id: number; date: string; name: string }>();
  if (!twin) return;
  const [, m, d] = twin.date.split("-");
  await db.prepare("UPDATE transactions SET rebuig = ?, rebuig_tx = ? WHERE account_id = ? AND ext_id = ?")
    .bind(`Pagat amb ${twin.name} el ${d}/${m}`, twin.id, edenredId, extId).run();
}
