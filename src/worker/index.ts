import { Hono, type Context } from "hono";
import { checkAccess, devNoAuth, SERVICE_PATHS, SERVICE_PREFIX } from "./auth";
import { accepts, bankReturn, entrar, entryMode } from "./entrar";
import { allowedWhilePending, appConfig, changeConfig, checkEb, install, isPending, PENDING_KEY, type InstallChoice } from "./instal";
import { parseConfig } from "../shared/config";
import { checkDevice, clearCookie, cookieOf, deviceName, issueDevice, listDevices, renameDevice, revokeDevice, setCookie } from "./devices";
import { decodeB64, parseApplePay, parseWalletNotice } from "../shared/applepay";
import { allocationStmts, bootState, markDeclinedFromTwin, migrate, replaceAllocations, insertTransaction, loadClassifier, getSetting, setSetting, settingsStmt, MEAL_CARD_SQL, POTS_SQL, REFUNDABLE_SQL, type PotRow, type RefundableRow } from "./db";
import { API_MIN } from "../shared/compat";
import { LIVE_TX } from "./schema";
import { authPending, cancelAuth, finishAuth, importSession, ownerNames, startAuth, syncAll } from "./sync";
import { eb } from "./eb";
import { Avis, importe, langOf, logText, msg, readLog, tr } from "./idioma";
import { backupStatus, backupStatusFrom, runBackup } from "./backup";
import { categoriesByCode, codeOfGroup, codeOfName } from "../shared/codis";
import {
  type AllocInput, type AllocType, type Block, type MonthRow, type ParsedTx,
  allocationsValid, settleResidual, REFUND_DAYS, SMALL_DEBT, centsToEuro, cleanTag, monthOf, monthSummary, totalsFor, normalizeKey, parseEbTransaction, toCsv, toCents,
} from "../shared/logic";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  EB_APP_ID: string;
  EB_PRIVATE_KEY: string;
  EB_REDIRECT_URL?: string;
  EB_API_BASE?: string;
  ACCESS_TEAM?: string;
  ACCESS_AUD?: string;
  /** Clau per entrar quan no hi ha Cloudflare Access (entrar.ts). */
  CLAU_ENTRADA?: string;
  GITHUB_BACKUP_TOKEN?: string;
  BACKUP_REPO?: string;
  DEV_NO_AUTH?: string;
}

const TYPES: AllocType[] = ["despesa", "ingres", "recuperar", "cobrament", "transferencia", "inversio"];

type App = { Bindings: Env; Variables: { device: number | null; tornada?: boolean } };
const app = new Hono<App>().basePath("/api");
const BANK_RETURN = "/api/banc/tornada";

/** Un text per a qui fa la petició, en el seu idioma. */
const T = (c: Context<App>, ca: string, v?: Record<string, string | number>) => tr(langOf(c.req.raw), ca, v);

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: err instanceof Avis ? T(c, err.ca, err.vars) : err.message || T(c, "Error intern") }, 500);
});

app.use("*", async (c, next) => {
  const req = c.req.raw;
  let user: string | null = null;
  let device: number | null = null;
  let cookie: string | null = null;
  // 1) Dispositiu recordat (la galeta pròpia de l'app).
  const token = cookieOf(req);
  if (token) {
    const d = await checkDevice(c.env.DB, token, await accepts(req, c.env));
    if (d) {
      user = d.email; device = d.id;
      if (d.renew) cookie = setCookie(token);
      // Amb galeta, les escriptures només poden venir de la mateixa app (no d'una altra web).
      const origin = req.headers.get("Origin");
      if (req.method !== "GET" && req.method !== "HEAD" && (req.headers.get("Sec-Fetch-Site") === "cross-site" || (origin && origin !== new URL(req.url).origin))) {
        return c.json({ error: T(c, "Origen no permès") }, 403);
      }
    }
  }
  // 2) Login de Cloudflare Access (persona o token de servei de la drecera).
  if (!user) {
    user = await checkAccess(req, c.env);
    // Si una persona ha entrat per Access i aquest dispositiu encara no està recordat, el recordem.
    if (user && !user.startsWith(SERVICE_PREFIX) && !devNoAuth(req, c.env) && c.req.path === "/api/cataleg") {
      const d = await issueDevice(c.env.DB, user, deviceName(req.headers.get("User-Agent") ?? "", req.headers.get("X-Despeses-Mode")));
      device = d.id; cookie = setCookie(d.token);
    }
  }
  // 3) La tornada del banc pot arribar a un altre dispositiu, que no ha entrat. Només per completar una autorització que
  //    ha començat l'app: ni hi queda recordat ni pot veure res.
  if (!user && req.method === "GET" && c.req.path === BANK_RETURN && ["access", "clau"].includes(entryMode(c.env))) {
    if (!(await authPending(c.env.DB, c.req.query("state")))) return bankReturn(langOf(req), false);
    user = BANK_RETURN; c.set("tornada", true);
  }
  if (!user) return c.json({ error: T(c, "No autoritzat. Entra un cop en aquest dispositiu.") }, 401);
  if (user.startsWith(SERVICE_PREFIX) && !SERVICE_PATHS.includes(c.req.path)) return c.json({ error: T(c, "Aquest token només pot afegir pagaments d'Edenred") }, 403);
  c.set("device", device);
  // L'app s'obre des de la còpia del mòbil: uns segons pot ser una versió anterior a l'API.
  const v = req.headers.get("X-Despeses-Api");
  if (v && Number(v) < API_MIN) return c.json({ error: T(c, "S'està actualitzant l'app. Torna-ho a provar d'aquí a un moment.") }, 426);
  if (!booted) {
    // El primer cop que arrenca aquest Worker: normalment n'hi ha prou amb un viatge a D1 per saber que tot és al dia.
    const st = await bootState(c.env.DB, ["parser_version", "suggest_version", PENDING_KEY]);
    if (st) { parserChecked = st.get("parser_version") === PARSER_VERSION; suggestChecked = st.get("suggest_version") === SUGGEST_VERSION; pending = st.get(PENDING_KEY) === "pendent"; }
    else await migrate(c.env.DB);
    await refreshMerchants(c.env.DB);
    await refreshSuggestions(c.env.DB);
    booted = true;
  }
  if (pending) pending = await isPending(c.env.DB);
  if (pending && !allowedWhilePending(req.method, c.req.path)) return c.json({ error: T(c, "Primer cal acabar de preparar l'app"), missatge: T(c, "Primer cal acabar de preparar l'app") }, 409);
  await next();
  if (cookie && !c.res.headers.has("Set-Cookie")) c.res.headers.append("Set-Cookie", cookie);
});

// ---------- Canvis que l'app pot enviar dues vegades ----------
// Cada canvi de la cua del mòbil (web/src/cua.ts) porta un identificador. Es desa a la mateixa transacció que el
// canvi: o hi són tots dos, o no hi és cap. Si torna a arribar, la transacció falla sencera i es respon que ja hi és.

const opOf = (c: Context<App>) => {
  const id = c.req.header("X-Despeses-Op");
  return id && /^[\w-]{16,64}$/.test(id) ? { id, fet: Number(c.req.header("X-Despeses-Fet")) || Date.now(), force: !!c.req.header("X-Despeses-Igualment") } : null;
};
/** La marca d'aquest canvi i dels moviments que toca, per afegir-la al final de la transacció que el desa (buit si no en porta). */
const opStmts = (c: Context<App>, txs: number[] = []): D1PreparedStatement[] => {
  const op = opOf(c);
  return op ? [0, ...txs].map((tx) => c.env.DB.prepare("INSERT INTO ops (id, tx, fet) VALUES (?1, ?2, MAX(?3, COALESCE((SELECT MAX(fet) + 1 FROM ops WHERE tx = ?2 AND tx > 0), 0)))").bind(op.id, tx, op.fet)) : [];
};
/** Marge per si el rellotge del mòbil i el del servidor no van exactament alhora. */
const CLOCK_SLACK = 120_000;

app.use("*", async (c, next) => {
  const op = c.req.method === "GET" ? null : opOf(c);
  if (!op) return next();
  const done = async () => {
    if (!c.req.path.endsWith("/revisar/confirmar")) return c.json({ ok: true, repetit: true });
    // Es torna a dir quins no es van confirmar: la primera resposta es va perdre.
    const { ids } = await c.req.json<{ ids: number[] }>();
    const { results } = await c.env.DB.prepare("SELECT tx FROM ops WHERE id = ?").bind(op.id).all<{ tx: number }>();
    return c.json({ ok: true, repetit: true, saltats: ids.filter((id) => !results.some((r) => r.tx === id)) });
  };
  const id = Number(/\/moviments\/(\d+)$/.exec(c.req.path)?.[1] ?? 0);
  const st = await c.env.DB.prepare(
    `SELECT (SELECT 1 FROM ops WHERE id = ?1 LIMIT 1) AS fet_ja, (SELECT MAX(fet) FROM ops WHERE tx = ?2 AND tx > 0) AS ultim,
       (SELECT CAST(strftime('%s', created_at) AS INTEGER) * 1000 FROM transactions WHERE id = ?2) AS creat`,
  ).bind(op.id, id).first<{ fet_ja: number | null; ultim: number | null; creat: number | null }>();
  if (st?.fet_ja) return done();
  if (st?.ultim && st.ultim > op.fet && !op.force) return c.json({ error: T(c, "Després vas fer un altre canvi en aquest moviment") }, 409);
  // Aquell moviment es va esborrar i ara el seu número és d'un altre.
  if (st?.creat && st.creat > op.fet + CLOCK_SLACK) return c.json({ error: T(c, "Aquest moviment ja no existeix") }, 404);
  await next();
  // El mateix canvi ha arribat dues vegades alhora: l'altra petició ja l'ha desat i aquesta ha fallat sencera.
  if (c.res.status >= 400 && (await c.env.DB.prepare("SELECT 1 FROM ops WHERE id = ? LIMIT 1").bind(op.id).first())) { const r = await done(); c.res = undefined; c.res = r; }
});

// ---------- Dispositius recordats ----------

app.get("/dispositius", async (c) => {
  return c.json({ actual: c.get("device"), items: await listDevices(c.env.DB, await accepts(c.req.raw, c.env)) });
});

app.put("/dispositius/:id", async (c) => {
  const { name } = await c.req.json<{ name?: string }>();
  if (!name?.trim()) return c.json({ error: T(c, "Cal un nom") }, 400);
  await renameDevice(c.env.DB, Number(c.req.param("id")), name);
  return c.json({ ok: true });
});

app.delete("/dispositius/:id", async (c) => {
  const id = Number(c.req.param("id"));
  await revokeDevice(c.env.DB, id);
  if (id === c.get("device")) c.header("Set-Cookie", clearCookie);
  return c.json({ ok: true });
});

/** Quan canvia com es llegeix el comerç dels moviments, el recalculem una sola vegada per a tots. */
const PARSER_VERSION = "3";
let booted = false;
let parserChecked = false;
/** Base nova: fins que no s'acaba l'assistent només es pot fer l'assistent. Un cop acabat ja no es torna a mirar. */
let pending = true;
async function refreshMerchants(db: D1Database): Promise<void> {
  if (parserChecked) return;
  if ((await getSetting(db, "parser_version")) !== PARSER_VERSION) {
    const owners = ownerNames(await getSetting(db, "owner_names"));
    const { results } = await db.prepare("SELECT id, raw FROM transactions WHERE raw IS NOT NULL").all<{ id: number; raw: string }>();
    const stmts = results.map((r) => {
      const tx = parseEbTransaction(JSON.parse(r.raw), owners);
      return db.prepare("UPDATE transactions SET merchant = ?, merchant_key = ? WHERE id = ?").bind(tx.merchant, tx.merchant_key, r.id);
    });
    for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
    await reprocess(db);
    await setSetting(db, "parser_version", PARSER_VERSION);
  }
  parserChecked = true;
}

// ---------- Catálogo ----------

app.get("/cataleg", async (c) => {
  const db = c.env.DB;
  const [categories, people, accounts, sessions, tags, settings] = await db.batch<any>([
    db.prepare("SELECT id, name, block, archived, sort, description, tag_label, grp, code, grp_code FROM categories ORDER BY block, archived, sort, name"),
    db.prepare("SELECT id, name, aliases, pinned, color FROM people ORDER BY name"),
    db.prepare(`SELECT a.id, a.name, a.kind, a.code, a.iban, a.active, a.last_sync_at, a.last_sync_status, a.last_booking_date, a.sync_cursor,
                       s.aspsp, s.valid_until, s.status AS session_status
                FROM accounts a LEFT JOIN bank_sessions s ON s.id = a.session_id ORDER BY a.kind, a.name`),
    db.prepare("SELECT id, aspsp, valid_until, status FROM bank_sessions ORDER BY created_at DESC"),
    // Etiquetes ja fetes servir a cada categoria, les més recents primer (per suggerir-les).
    db.prepare(`SELECT category_id, tag FROM allocations WHERE tag IS NOT NULL AND category_id IS NOT NULL
                GROUP BY category_id, tag ORDER BY MAX(month) DESC, COUNT(*) DESC`),
    settingsStmt(db, ["owner_names", "tall", "aspsp_logos", "app"]),
  ]);
  const st = new Map<string, string>(settings.results.map((r: { key: string; value: string }) => [r.key, r.value]));
  const owner_names = st.get("owner_names") ?? "";
  const tall = st.get("tall") ?? null;
  // Logos oficials dels bancs (els dona Enable Banking); es refresquen un cop per setmana.
  let logos: { at: number; map: Record<string, string> } | null = null;
  try { logos = JSON.parse(st.get("aspsp_logos") ?? "null"); } catch { /* buit */ }
  if (pending) logos = { at: Date.now(), map: {} };
  else if (!logos) { try { logos = await refreshLogos(c.env); } catch { /* sense logos */ } }
  else if (Date.now() - logos.at > 7 * 86400e3) c.executionCtx.waitUntil(refreshLogos(c.env).catch(() => null));
  return c.json({ categories: categories.results, people: people.results, accounts: accounts.results, sessions: sessions.results, tags: tags.results, owner_names, tall, logos: logos?.map ?? {}, config: { ...parseConfig(st.get("app")), drecera: entryMode(c.env) === "access" || devNoAuth(c.req.raw, c.env) }, ...(pending ? { pendent: true } : {}) });
});

/** Final de l'assistent del primer cop. */
app.post("/instal", async (c) => {
  // Ja feta (la resposta es va perdre, o s'ha fet des d'un altre dispositiu): no es toca res i l'app segueix.
  if (!pending) return c.json({ ok: true, repetit: true });
  const err = await install(c.env.DB, await c.req.json<InstallChoice>());
  return err ? c.json({ error: T(c, err) }, 400) : c.json({ ok: true });
});

app.put("/config", async (c) => {
  const err = await changeConfig(c.env.DB, await c.req.json());
  return err ? c.json({ error: T(c, err) }, 400) : c.json({ ok: true });
});

app.put("/titular", async (c) => {
  const { owner_names } = await c.req.json<{ owner_names: string }>();
  await setSetting(c.env.DB, "owner_names", owner_names ?? "");
  return c.json({ ok: true, ...(await reprocess(c.env.DB)) });
});

/**
 * Torna a proposar categoria a tot el que queda per revisar (amb el que ja s'ha après fins ara).
 * No toca el que has editat tu sense confirmar (suggested_by = 'manual'). Només escriu el que canvia.
 */
async function reprocess(db: D1Database): Promise<{ reprocessats: number }> {
  const owners = ownerNames(await getSetting(db, "owner_names"));
  const classifier = await loadClassifier(db);
  const { results } = await db.prepare(
    `SELECT t.id, t.account_id, t.raw, t.date, t.amount, t.merchant, t.merchant_key, t.description, t.bank_category, t.status, t.confidence, t.suggested_by,
       (SELECT json_group_array(json_object('type', type, 'category_id', category_id, 'person_id', person_id, 'ref_tx_id', ref_tx_id, 'tag', tag, 'month', month)) FROM allocations WHERE tx_id = t.id) AS allocs
     FROM transactions t WHERE t.reviewed = 0 AND COALESCE(t.suggested_by, '') != 'manual'`,
  ).all<{ id: number; account_id: number; raw: string | null; date: string; amount: number; merchant: string | null; merchant_key: string | null; description: string; bank_category: string | null; status: string; confidence: number; suggested_by: string | null; allocs: string }>();
  const groups: D1PreparedStatement[][] = [];
  let changed = 0;
  // Va en segon pla: mentre es calcula pots haver confirmat o editat el moviment. Només s'escriu si encara és pendent.
  const open = "EXISTS (SELECT 1 FROM transactions WHERE id = ?1 AND reviewed = 0 AND COALESCE(suggested_by, '') != 'manual')";
  for (const r of results) {
    const tx: ParsedTx = r.raw
      ? parseEbTransaction(JSON.parse(r.raw), owners)
      : { ext_id: null, date: r.date, value_date: null, amount: r.amount, currency: "EUR", merchant: r.merchant, merchant_key: r.merchant_key ?? "", description: r.description ?? "", bank_category: r.bank_category, status: r.status, bizum_name: null };
    if (r.raw && (tx.merchant !== r.merchant || tx.merchant_key !== r.merchant_key)) {
      groups.push([db.prepare("UPDATE transactions SET merchant = ?, merchant_key = ? WHERE id = ?").bind(tx.merchant, tx.merchant_key, r.id)]);
    }
    const s = await classifier(tx, r.account_id);
    const cur = JSON.parse(r.allocs || "[]") as { type: string; category_id: number | null; person_id: number | null; ref_tx_id: number | null; tag: string | null; month: string }[];
    const same = cur.length === 1 && cur[0].type === s.type && cur[0].category_id === s.category_id && cur[0].person_id === s.person_id
      && (cur[0].ref_tx_id ?? null) === (s.ref_tx_id ?? null) && (cur[0].tag ?? null) === (s.tag ?? null) && cur[0].month === (s.month ?? monthOf(r.date))
      && r.confidence === s.confidence && r.suggested_by === s.by;
    if (same) continue;
    changed++;
    groups.push([
      db.prepare(`DELETE FROM allocations WHERE tx_id = ?1 AND ${open}`).bind(r.id),
      db.prepare(`INSERT INTO allocations (tx_id, type, category_id, person_id, amount, month, ref_tx_id, tag) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8 WHERE ${open}`)
        .bind(r.id, s.type, s.category_id, s.person_id, r.amount, s.month ?? monthOf(r.date), s.ref_tx_id ?? null, s.tag ?? null),
      db.prepare(`UPDATE transactions SET reviewed = ?2, confidence = ?3, suggested_by = ?4 WHERE id = ?1 AND ${open}`).bind(r.id, s.reviewed ? 1 : 0, s.confidence, s.by),
    ]);
  }
  // Cada moviment, sencer dins d'una mateixa transacció.
  for (let i = 0; i < groups.length; i += 20) await db.batch(groups.slice(i, i + 20).flat());
  return { reprocessats: changed };
}

/** Quan canvia com es proposen les categories, es tornen a proposar una vegada per a tot el pendent. */
const SUGGEST_VERSION = "3"; // 3: reemborsaments
let suggestChecked = false;
async function refreshSuggestions(db: D1Database): Promise<void> {
  if (suggestChecked) return;
  if ((await getSetting(db, "suggest_version")) !== SUGGEST_VERSION) {
    await reprocess(db);
    await setSetting(db, "suggest_version", SUGGEST_VERSION);
  }
  suggestChecked = true;
}

app.post("/reprocessar", async (c) => c.json(await reprocess(c.env.DB)));

/** Codi del grup on entra una categoria: el de les que ja hi són o, si el grup és nou, el del seu nom (`known`). */
const GRP_CODE = (block: string, grp: string, known: string) =>
  `COALESCE((SELECT o.grp_code FROM categories o WHERE o.block = ${block} AND o.grp = ${grp} AND o.grp_code IS NOT NULL LIMIT 1), ${known})`;

app.post("/categories", async (c) => {
  const { name, block, description, grp } = await c.req.json<{ name: string; block: Block; description?: string; grp?: string | null }>();
  if (!name?.trim() || !["ingres", "despesa", "inversio"].includes(block)) return c.json({ error: T(c, "Dades no vàlides") }, 400);
  const max = await c.env.DB.prepare("SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM categories WHERE block = ?").bind(block).first<{ s: number }>();
  const g = grp?.trim() || null;
  // El codi, només si cap categoria activa no el té ja.
  await c.env.DB.prepare(
    `INSERT INTO categories (name, block, sort, description, grp, grp_code, code) VALUES (?1, ?2, ?3, ?4, ?5, ${GRP_CODE("?2", "?5", "?6")},
       CASE WHEN NOT EXISTS (SELECT 1 FROM categories o WHERE o.block = ?2 AND o.code = ?7 AND o.archived = 0) THEN ?7 END)`,
  ).bind(name.trim(), block, max!.s, description?.trim() || null, g, codeOfGroup(g), codeOfName(block, name.trim())).run();
  return c.json({ ok: true });
});

app.put("/categories/:id", async (c) => {
  const { name, archived, description, tag_label, grp } = await c.req.json<{ name?: string; archived?: boolean; description?: string | null; tag_label?: string | null; grp?: string | null }>();
  const id = Number(c.req.param("id"));
  if (grp !== undefined) {
    const g = grp?.trim() || null;
    await c.env.DB.prepare(`UPDATE categories SET grp_code = ${GRP_CODE("categories.block", "?1", "?3")}, grp = ?1 WHERE id = ?2`).bind(g, id, codeOfGroup(g)).run();
  }
  if (description !== undefined) await c.env.DB.prepare("UPDATE categories SET description = ? WHERE id = ?").bind(description?.trim() || null, id).run();
  if (tag_label !== undefined) await c.env.DB.prepare("UPDATE categories SET tag_label = ? WHERE id = ?").bind(tag_label?.trim() || null, id).run();
  if (name !== undefined) await c.env.DB.prepare("UPDATE categories SET name = ? WHERE id = ?").bind(name.trim(), id).run();
  if (archived !== undefined) await c.env.DB.prepare("UPDATE categories SET archived = ? WHERE id = ?").bind(archived ? 1 : 0, id).run();
  return c.json({ ok: true });
});

app.post("/people", async (c) => {
  const { name, aliases } = await c.req.json<{ name: string; aliases?: string }>();
  if (!name?.trim()) return c.json({ error: T(c, "Falta el nom") }, 400);
  const r = await c.env.DB.prepare("INSERT INTO people (name, aliases) VALUES (?, ?)").bind(name.trim(), aliases ?? "").run();
  return c.json({ ok: true, id: r.meta.last_row_id });
});

app.put("/people/:id", async (c) => {
  const { name, aliases, pinned } = await c.req.json<{ name?: string; aliases?: string; pinned?: boolean }>();
  const id = Number(c.req.param("id"));
  if (pinned !== undefined) await c.env.DB.prepare("UPDATE people SET pinned = ? WHERE id = ?").bind(pinned ? 1 : 0, id).run();
  if (name !== undefined) await c.env.DB.prepare("UPDATE people SET name = ? WHERE id = ?").bind(name.trim(), id).run();
  if (aliases !== undefined) await c.env.DB.prepare("UPDATE people SET aliases = ? WHERE id = ?").bind(aliases, id).run();
  return c.json({ ok: true });
});

app.put("/comptes/:id", async (c) => {
  const { name, active } = await c.req.json<{ name?: string; active?: boolean }>();
  const id = Number(c.req.param("id"));
  if (name !== undefined) await c.env.DB.prepare("UPDATE accounts SET name = ? WHERE id = ?").bind(name.trim(), id).run();
  if (active !== undefined) await c.env.DB.prepare("UPDATE accounts SET active = ? WHERE id = ?").bind(active ? 1 : 0, id).run();
  return c.json({ ok: true });
});

app.post("/comptes", async (c) => {
  const { name } = await c.req.json<{ name: string }>();
  if (!name?.trim()) return c.json({ error: T(c, "Falta el nom") }, 400);
  const r = await c.env.DB.prepare("INSERT INTO accounts (name, kind) VALUES (?, 'manual')").bind(name.trim()).run();
  return c.json({ ok: true, id: r.meta.last_row_id });
});

// ---------- Reglas ----------

app.get("/regles", async (c) => {
  const r = await c.env.DB.prepare(
    `SELECT r.id, r.pattern, r.type, r.category_id, r.person_id, r.tag, r.source, c.name AS category, p.name AS person
     FROM rules r LEFT JOIN categories c ON c.id = r.category_id LEFT JOIN people p ON p.id = r.person_id ORDER BY r.pattern`,
  ).all();
  return c.json(r.results);
});

app.post("/regles", async (c) => {
  const b = await c.req.json<{ pattern: string; type: AllocType; category_id?: number | null; person_id?: number | null; tag?: string | null }>();
  const pattern = normalizeKey(b.pattern);
  if (!pattern || !TYPES.includes(b.type)) return c.json({ error: T(c, "Regla no vàlida") }, 400);
  await c.env.DB.prepare("INSERT INTO rules (pattern, type, category_id, person_id, tag) VALUES (?, ?, ?, ?, ?)")
    .bind(pattern, b.type, b.category_id ?? null, b.person_id ?? null, cleanTag(b.tag)).run();
  return c.json({ ok: true });
});

app.delete("/regles/:id", async (c) => {
  await c.env.DB.prepare("DELETE FROM rules WHERE id = ?").bind(Number(c.req.param("id"))).run();
  return c.json({ ok: true });
});

// ---------- Movimientos ----------

const TX_SELECT = `SELECT t.id, t.account_id, a.name AS account, a.kind AS account_kind, t.date, t.amount, t.merchant, t.merchant_key,
  t.description, t.bank_category, t.status, t.reviewed, t.confidence, t.suggested_by, t.note,
  (t.ext_id LIKE 'ap:%') AS apple_pay, t.rebuig,
  (SELECT COALESCE(SUM(x.amount), 0) FROM allocations x JOIN transactions xr ON xr.id = x.tx_id
    WHERE x.ref_tx_id = t.id AND x.type = 'despesa' AND xr.reviewed = 1) AS retornat
  FROM transactions t JOIN accounts a ON a.id = t.account_id`;

/** Les imputacions dels moviments que dona `ids` (una subconsulta), per llegir-les al mateix viatge que els moviments. */
const allocsOf = (db: D1Database, ids: string, args: unknown[]) => db.prepare(
  `SELECT a.id, a.tx_id, a.type, a.category_id, a.person_id, a.amount, a.month, a.ref_tx_id, a.tag, r.merchant AS ref_merchant, r.date AS ref_date
   FROM allocations a LEFT JOIN transactions r ON r.id = a.ref_tx_id
   WHERE a.tx_id IN (${ids}) ORDER BY a.id`,
).bind(...args);

function withAllocations(txs: any[], allocs: any[]): any[] {
  const by = new Map<number, any[]>();
  for (const a of allocs) by.set(a.tx_id, [...(by.get(a.tx_id) ?? []), a]);
  return txs.map((t) => ({ ...t, allocations: by.get(t.id) ?? [] }));
}

app.get("/moviments", async (c) => {
  const q = c.req.query();
  const where: string[] = [];
  const args: unknown[] = [];
  if (q.mes) { where.push("t.id IN (SELECT tx_id FROM allocations WHERE month = ?)"); args.push(q.mes); }
  if (q.compte) { where.push("t.account_id = ?"); args.push(Number(q.compte)); }
  if (q.categoria && q.etiqueta) { where.push("t.id IN (SELECT tx_id FROM allocations WHERE category_id = ? AND tag = ?)"); args.push(Number(q.categoria), q.etiqueta); }
  else if (q.categoria) { where.push("t.id IN (SELECT tx_id FROM allocations WHERE category_id = ?)"); args.push(Number(q.categoria)); }
  if (q.persona) { where.push("t.id IN (SELECT tx_id FROM allocations WHERE person_id = ?)"); args.push(Number(q.persona)); }
  if (q.tipus) { where.push("t.id IN (SELECT tx_id FROM allocations WHERE type = ?)"); args.push(q.tipus); }
  if (q.revisar === "1") where.push("t.reviewed = 0");
  // Els moviments d'abans del tall amb l'Excel no surten (ja hi són les files de l'Excel), tret que es demanin.
  if (q.historic !== "1") where.push(LIVE_TX);
  if (q.q) { where.push("(t.merchant LIKE ? OR t.description LIKE ? OR t.note LIKE ?)"); args.push(`%${q.q}%`, `%${q.q}%`, `%${q.q}%`); }
  const limit = Math.min(Number(q.limit) || 300, 1000);
  const tail = `${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY t.date DESC, t.id DESC LIMIT ${limit}`;
  // També a Revisar: del més nou al més antic, perquè el que acabes de pagar surti a dalt de tot.
  const [txs, allocs] = await c.env.DB.batch<any>([
    c.env.DB.prepare(`${TX_SELECT} ${tail}`).bind(...args),
    allocsOf(c.env.DB, `SELECT t.id FROM transactions t ${tail}`, args),
  ]);
  return c.json(withAllocations(txs.results, allocs.results));
});

app.get("/moviments/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const [t, allocs] = await c.env.DB.batch<any>([c.env.DB.prepare(`${TX_SELECT} WHERE t.id = ?`).bind(id), allocsOf(c.env.DB, "?", [id])]);
  if (!t.results.length) return c.json({ error: T(c, "No existeix") }, 404);
  return c.json(withAllocations(t.results, allocs.results)[0]);
});

/**
 * Edita un movimiento: imputaciones (categoría, tipo, mes, reparto), nota y revisado.
 * Con `regla: true` crea una regla «fes-ho sempre així» para el comercio y la aplica a los pendientes iguales.
 */
app.put("/moviments/:id", async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param("id"));
  const b = await c.req.json<{ allocations?: AllocInput[]; note?: string; reviewed?: boolean; regla?: boolean; date?: string; amount?: number; description?: string; account_id?: number }>();
  const refIds = (b.allocations ?? []).map((a) => a.ref_tx_id).filter((x): x is number => !!x);
  // Un viatge per llegir tot el que cal i un altre per desar-ho tot de cop: o es desa sencer, o no es desa res.
  const [txR, refsR, pendR] = await db.batch<any>([
    db.prepare("SELECT t.*, a.kind FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.id = ?").bind(id),
    db.prepare("SELECT id, amount FROM transactions WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(refIds)),
    // Els pendents del mateix comerç, per si es demana «fes-ho sempre així».
    db.prepare("SELECT id, amount, date FROM transactions WHERE ? = 1 AND merchant_key = (SELECT merchant_key FROM transactions WHERE id = ?) AND reviewed = 0 AND id != ?").bind(b.regla ? 1 : 0, id, id),
  ]);
  const tx = txR.results[0];
  if (!tx) return c.json({ error: T(c, "No existeix") }, 404);
  const stmts: D1PreparedStatement[] = [];

  // Las altas manuales se pueden corregir del todo.
  if (tx.kind === "manual") {
    if (b.date) stmts.push(db.prepare("UPDATE transactions SET date = ? WHERE id = ?").bind(b.date, id));
    if (b.description !== undefined) stmts.push(db.prepare("UPDATE transactions SET description = ?, merchant = ?, merchant_key = ? WHERE id = ?").bind(b.description, b.description, normalizeKey(b.description), id));
    if (b.account_id) stmts.push(db.prepare("UPDATE transactions SET account_id = ? WHERE id = ?").bind(b.account_id, id));
    if (b.amount !== undefined) { stmts.push(db.prepare("UPDATE transactions SET amount = ? WHERE id = ?").bind(b.amount, id)); tx.amount = b.amount; }
  }

  if (b.allocations) {
    // ref_tx_id: la despesa compartida que salda un cobrament, o la despesa que et tornen (reemborsament).
    const refund = (a: { type: AllocType; amount: number }) => a.type === "despesa" && a.amount > 0;
    const allocs = b.allocations.map((a) => ({ type: a.type, amount: a.amount, month: a.month, category_id: a.category_id ?? null, person_id: a.person_id ?? null, ref_tx_id: a.type === "cobrament" || refund(a) ? a.ref_tx_id ?? null : null, tag: a.category_id ? cleanTag(a.tag) : null }));
    for (const a of allocs) {
      if (!refund(a) || !a.ref_tx_id) continue;
      const r = refsR.results.find((x: { id: number }) => x.id === a.ref_tx_id);
      if (!r || r.amount >= 0 || a.ref_tx_id === id) return c.json({ error: T(c, "Aquesta despesa no existeix") }, 400);
    }
    if (allocs.some((a) => a.type === "cobrament" && !a.person_id && !a.ref_tx_id)) return c.json({ error: T(c, "Tria qui t'ho torna") }, 400);
    if (!allocs.every((a) => TYPES.includes(a.type) && /^\d{4}-\d{2}$/.test(a.month))) return c.json({ error: T(c, "Imputació no vàlida") }, 400);
    if (!allocationsValid(tx.amount, allocs)) return c.json({ error: T(c, "Les parts han de sumar {import}", { import: importe(langOf(c.req.raw), tx.amount) }) }, 400);
    stmts.push(...allocationStmts(db, id, allocs));
  }
  if (b.note !== undefined) stmts.push(db.prepare("UPDATE transactions SET note = ? WHERE id = ?").bind(b.note || null, id));
  if (b.reviewed !== undefined) stmts.push(db.prepare("UPDATE transactions SET reviewed = ? WHERE id = ?").bind(b.reviewed ? 1 : 0, id));
  // Un canvi teu sense confirmar no el sobreescriu cap proposta automàtica.
  if (b.allocations && !b.reviewed && !tx.reviewed) stmts.push(db.prepare("UPDATE transactions SET suggested_by = 'manual' WHERE id = ?").bind(id));

  let aplicats = 0;
  if (b.regla && b.allocations?.length === 1 && tx.merchant_key && !b.allocations[0].ref_tx_id && !(["cobrament", "recuperar"].includes(b.allocations[0].type) && !b.allocations[0].person_id)) {
    const a = b.allocations[0];
    stmts.push(
      db.prepare("DELETE FROM rules WHERE pattern = ?").bind(tx.merchant_key),
      db.prepare("INSERT INTO rules (pattern, type, category_id, person_id, tag) VALUES (?, ?, ?, ?, ?)")
        .bind(tx.merchant_key, a.type, a.category_id ?? null, a.person_id ?? null, cleanTag(a.tag)),
    );
    for (const p of pendR.results as { id: number; amount: number; date: string }[]) {
      stmts.push(
        ...allocationStmts(db, p.id, [{ type: a.type, category_id: a.category_id ?? null, person_id: a.person_id ?? null, amount: p.amount, month: monthOf(p.date), tag: a.tag ?? null }]),
        db.prepare("UPDATE transactions SET reviewed = 1, confidence = 1, suggested_by = 'regla' WHERE id = ?").bind(p.id),
      );
      aplicats++;
    }
  }
  stmts.push(...opStmts(c, [id]));
  if (stmts.length) await db.batch(stmts);
  // El que acabes de confirmar ensenya: es tornen a proposar els pendents (en segon pla).
  if (b.reviewed || (b.allocations && tx.reviewed)) c.executionCtx.waitUntil(reprocess(db).catch((e) => console.error(e)));
  return c.json({ ok: true, aplicats });
});

/** Alta manual (efectivo, Edenred, compras de fondos…). */
app.post("/moviments", async (c) => {
  const db = c.env.DB;
  const b = await c.req.json<{ account_id: number; date: string; amount: string | number; description: string; type: AllocType; category_id?: number | null; person_id?: number | null; month?: string; note?: string; tag?: string | null; reemborsament?: boolean; ref_tx_id?: number | null }>();
  const acc = await db.prepare("SELECT kind FROM accounts WHERE id = ?").bind(b.account_id).first<{ kind: string }>();
  if (!acc) return c.json({ error: T(c, "Compte no vàlid") }, 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date) || !TYPES.includes(b.type)) return c.json({ error: T(c, "Dades no vàlides") }, 400);
  let amount = typeof b.amount === "number" ? b.amount : toCents(b.amount);
  if (!amount) return c.json({ error: T(c, "Falta l'import") }, 400);
  // El formulario pide el importe en positivo; el signo lo pone el tipo.
  // Un reemborsament és una despesa en positiu: et tornen diners d'una compra.
  const refund = b.type === "despesa" && !!b.reemborsament;
  if (refund) amount = Math.abs(amount);
  else if (["despesa", "recuperar", "inversio"].includes(b.type)) amount = -Math.abs(amount);
  else if (["ingres", "cobrament"].includes(b.type)) amount = Math.abs(amount);
  if (b.month && !/^\d{4}-\d{2}$/.test(b.month)) return c.json({ error: T(c, "Dades no vàlides") }, 400);
  if (refund && b.ref_tx_id) {
    const r = await db.prepare("SELECT amount FROM transactions WHERE id = ?").bind(b.ref_tx_id).first<{ amount: number }>();
    if (!r || r.amount >= 0) return c.json({ error: T(c, "Aquesta despesa no existeix") }, 400);
  }
  const desc = (b.description || "").trim();
  // El moviment i la seva imputació, de cop: mai no pot quedar un moviment sense el que has triat.
  const [ins] = await db.batch<{ id: number }>([
    db.prepare(
      `INSERT INTO transactions (account_id, date, amount, currency, merchant, merchant_key, description, status, reviewed, confidence, suggested_by, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'BOOK', 1, 1, 'manual', ?) RETURNING id`,
    ).bind(b.account_id, b.date, amount, (await appConfig(db)).moneda, desc || null, normalizeKey(desc), desc, b.note || null),
    db.prepare("INSERT INTO allocations (tx_id, type, category_id, person_id, amount, month, ref_tx_id, tag) VALUES (last_insert_rowid(), ?, ?, ?, ?, ?, ?, ?)")
      .bind(b.type, b.category_id ?? null, b.person_id ?? null, amount, b.month || monthOf(b.date), refund ? b.ref_tx_id ?? null : null, b.category_id ? cleanTag(b.tag) : null),
    ...opStmts(c),
  ]);
  return c.json({ ok: true, id: ins.results[0].id });
});

/**
 * Despeses que et poden tornar amb un reemborsament de `import` cèntims rebut el dia `data`: primer les que
 * en queda per tornar exactament aquest import, després les més recents. `q` busca pel nom del comerç.
 * `id` és el moviment que s'edita (el seu reemborsament no compta com a ja tornat).
 */
app.get("/reemborsables", async (c) => {
  const q = c.req.query();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(q.data || "") ? q.data! : new Date().toISOString().slice(0, 10);
  const amount = Math.abs(Number(q.import) || 0);
  const id = Number(q.id) || 0;
  const text = (q.q || "").trim();
  const r = await c.env.DB.prepare(
    `${REFUNDABLE_SQL} AND t.date <= ?2 AND t.date >= date(?2, '-${text ? 365 : REFUND_DAYS} day')
       ${text ? "AND (t.merchant LIKE ?3 OR t.description LIKE ?3 OR t.note LIKE ?3)" : ""}
     ORDER BY t.date DESC, t.id DESC LIMIT 300`,
  ).bind(id, date, ...(text ? [`%${text}%`] : [])).all<RefundableRow>();
  const left = (x: RefundableRow) => x.own - x.returned;
  const exact = (x: RefundableRow) => amount > 0 && (x.own === amount || left(x) === amount);
  const list = r.results
    // Sense categoria no se'n pot treure on compta: no surten.
    .filter((x) => x.category_id != null && (left(x) > 0 || q.ref === String(x.id)))
    .sort((a, b) => Number(exact(b)) - Number(exact(a)) || b.date.localeCompare(a.date) || b.id - a.id)
    .slice(0, text ? 30 : 5)
    .map((x) => ({ ...x, exact: exact(x) }));
  return c.json(list);
});

app.delete("/moviments/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const t = await c.env.DB.prepare("SELECT a.kind FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.id = ?").bind(id).first<{ kind: string }>();
  if (!t) return c.json({ error: T(c, "No existeix") }, 404);
  if (t.kind !== "manual") return c.json({ error: T(c, "Només es poden esborrar moviments manuals") }, 400);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM allocations WHERE tx_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM transactions WHERE id = ?").bind(id),
    ...opStmts(c, [id]),
  ]);
  return c.json({ ok: true });
});

/**
 * Confirma de golpe varios movimientos de la bandeja. `vist` és el que es veia a cada targeta en confirmar-la: es desa
 * això, perquè mentre el canvi arribava la proposta pot haver canviat. Els que ja no hi quadren (un altre import, un
 * canvi posterior) no es toquen i es tornen a `saltats`: segueixen a Revisar.
 */
app.post("/revisar/confirmar", async (c) => {
  const { ids, vist } = await c.req.json<{ ids: number[]; vist?: { id: number; allocations: AllocInput[] }[] }>();
  if (!Array.isArray(ids) || !ids.length) return c.json({ ok: true, n: 0 });
  const db = c.env.DB, confirm = (id: number) => db.prepare("UPDATE transactions SET reviewed = 1 WHERE id = ?").bind(id);
  if (vist) {
    const { results } = await db.prepare("SELECT id, amount, (SELECT MAX(fet) FROM ops WHERE tx = transactions.id) AS ultim, CAST(strftime('%s', created_at) AS INTEGER) * 1000 AS creat FROM transactions WHERE id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(ids)).all<{ id: number; amount: number; ultim: number | null; creat: number }>();
    const now = new Map(results.map((r) => [r.id, r])), fet = opOf(c)?.fet ?? Date.now();
    const good = vist.filter((v) => {
      const t = now.get(v.id);
      return t && !(t.ultim && t.ultim > fet) && t.creat <= fet + CLOCK_SLACK && allocationsValid(t.amount, v.allocations) && v.allocations.every((a) => TYPES.includes(a.type) && /^\d{4}-\d{2}$/.test(a.month));
    });
    await db.batch([...good.flatMap((v) => [...allocationStmts(db, v.id, v.allocations), confirm(v.id)]), ...opStmts(c, good.map((v) => v.id))]);
    c.executionCtx.waitUntil(reprocess(db).catch((e) => console.error(e)));
    return c.json({ ok: true, n: good.length, saltats: ids.filter((id) => !good.some((v) => v.id === id)) });
  }
  await db.batch([...ids.map((id) => confirm(Number(id))), ...opStmts(c, ids.map(Number))]);
  c.executionCtx.waitUntil(reprocess(c.env.DB).catch((e) => console.error(e)));
  return c.json({ ok: true, n: ids.length });
});

// ---------- Resumen del mes ----------

app.get("/resum", async (c) => {
  const db = c.env.DB;
  const month = c.req.query("mes") || new Date().toISOString().slice(0, 7);
  const prevMonth = addMonthsSql(month, -1);
  const lyMonth = addMonthsSql(month, -12);
  const nowMonth = new Date().toISOString().slice(0, 7);
  // Tot el que cal en un sol viatge a D1 (un batch): una darrere l'altra, cada consulta hi afegia una anada i tornada.
  const [rowsR, owedR, pendingR, warnings, tagsR, dailyR, spentR, backupR] = await db.batch<any>([
    db.prepare(
      `SELECT month, type, category_id, SUM(amount) AS amount FROM live_allocations
       WHERE month >= ? AND month <= ? GROUP BY month, type, category_id`,
    ).bind(addMonthsSql(month, -12), month),
    db.prepare("SELECT COALESCE(-SUM(amount), 0) AS v FROM live_allocations WHERE type IN ('recuperar','cobrament')"),
    db.prepare(`SELECT COUNT(*) AS n FROM transactions t WHERE reviewed = 0 AND ${LIVE_TX}`),
    // Només els permisos que fan servir comptes actius: una sessió buida o substituïda
    // (p. ex. un intent de connexió fallit) no ha de mostrar cap avís.
    db.prepare(
      `SELECT s.aspsp, s.valid_until, s.status FROM bank_sessions s
       WHERE EXISTS (SELECT 1 FROM accounts a WHERE a.session_id = s.id AND a.kind = 'banc' AND a.active = 1)
         AND (s.status != 'activa' OR s.valid_until < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+7 days'))`,
    ),
    db.prepare(
      `SELECT category_id, tag, -SUM(amount) AS amount FROM live_allocations
       WHERE month = ? AND type = 'despesa' AND tag IS NOT NULL GROUP BY category_id, tag ORDER BY amount DESC`,
    ).bind(month),
    db.prepare(
      `SELECT a.month, CAST(strftime('%d', t.date) AS INTEGER) AS day, (t.ext_id LIKE 'xls:%') AS spread, a.category_id, -SUM(a.amount) AS amount
       FROM live_allocations a JOIN transactions t ON t.id = a.tx_id
       WHERE a.type = 'despesa' AND a.month IN (?, ?, ?) GROUP BY a.month, day, spread, a.category_id`,
    ).bind(month, prevMonth, lyMonth),
    db.prepare(
      `SELECT month, SUM(MAX(0, amount)) AS amount FROM (
         SELECT month, -SUM(amount) AS amount FROM live_allocations WHERE type = 'despesa' AND month > ? AND month <= ? GROUP BY month, category_id)
       GROUP BY month`,
    ).bind(addMonthsSql(nowMonth, -12), nowMonth),
    settingsStmt(db, ["backup_last"]),
  ]);
  const rows = rowsR as D1Result<MonthRow>;
  const owed = owedR.results[0] as { v: number };
  const pending = pendingR.results[0] as { n: number };
  const tags = tagsR as D1Result<{ category_id: number; tag: string; amount: number }>;
  const daily = dailyR as D1Result<{ month: string; day: number; spread: number; category_id: number | null; amount: number }>;
  const spent = spentR as D1Result<{ month: string; amount: number }>;
  const s = monthSummary(rows.results, month);
  const byCat = rows.results
    .filter((r) => r.month === month && r.type === "despesa")
    .map((r) => ({ category_id: r.category_id, amount: -r.amount }))
    // Una categoria on te n'han tornat més del que hi has gastat queda a 0 (no surt).
    .filter((r) => r.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  // Desglossament per etiqueta (subscripció, destinació…) de les despeses del mes.
  const byTag = tags.results.filter((t) => t.amount > 0);
  // Els 6 últims mesos fins al triat: per al gràfic de barres i l'històric de cada categoria.
  const last6 = Array.from({ length: 6 }, (_, i) => addMonthsSql(month, i - 5));
  const months = last6.map((m) => {
    const t = totalsFor(rows.results, m);
    return { month: m, ingressos: t.ingressos, despesa: t.despesa, inversio: t.inversio, sobrant: t.sobrant };
  });
  // Ingressos i inversió del mes, per categoria (imports en positiu), amb el seu historial de 6 mesos.
  const others = (type: "ingres" | "inversio") => rows.results
    .filter((r) => r.month === month && r.type === type)
    .map((r) => ({ category_id: r.category_id, amount: type === "ingres" ? r.amount : -r.amount }))
    .filter((r) => r.amount !== 0)
    .sort((a, b) => b.amount - a.amount);
  const otherHist: Record<string, number[]> = {};
  for (const r of rows.results) {
    if (r.type !== "ingres" && r.type !== "inversio") continue;
    const j = last6.indexOf(r.month);
    if (j < 0) continue;
    (otherHist[`${r.type}:${r.category_id ?? 0}`] ??= [0, 0, 0, 0, 0, 0])[j] += r.type === "ingres" ? r.amount : -r.amount;
  }
  const catHist: Record<string, number[]> = {};
  for (const r of rows.results) {
    if (r.type !== "despesa") continue;
    const j = last6.indexOf(r.month);
    if (j < 0) continue;
    const k = String(r.category_id ?? 0);
    (catHist[k] ??= [0, 0, 0, 0, 0, 0])[j] += -r.amount;
  }
  for (const h of Object.values(catHist)) h.forEach((v, j) => { if (v < 0) h[j] = 0; });
  // Ritme: despesa acumulada per dia del mes triat, de l'anterior i del mateix mes de l'any passat
  // (data del moviment, imputat a cada mes).
  const paceOf = (m: string) => {
    const [y, mo] = m.split("-").map(Number);
    const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    // Per categoria, perquè una categoria on te n'han tornat més del que hi has gastat no baixi de 0 (com al total).
    const perCat = new Map<number | null, number[]>();
    for (const d of daily.results) {
      if (d.month !== m) continue;
      let per = perCat.get(d.category_id);
      if (!per) perCat.set(d.category_id, (per = new Array(days).fill(0)));
      // Un moviment d'un altre mes imputat aquí compta pel dia de la seva data.
      const ix = Math.min(days, Math.max(1, d.day)) - 1;
      if (d.spread) {
        // Les files de l'Excel no tenen dia: es reparteixen per igual fins a la seva data (final de mes o el tall).
        for (let k = 0; k <= ix; k++) per[k] += d.amount / (ix + 1);
      } else per[ix] += d.amount;
    }
    const out = new Array(days).fill(0);
    for (const per of perCat.values()) {
      let acc = 0;
      per.forEach((v, k) => { acc += v; out[k] += Math.max(0, acc); });
    }
    return out;
  };
  // Despesa dels 12 últims mesos fins avui, per al selector de mes (sempre els mateixos, sigui quin sigui el mes triat).
  const spentMonths: Record<string, number> = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [addMonthsSql(nowMonth, -i), 0]));
  for (const r of spent.results) spentMonths[r.month] = r.amount;
  return c.json({
    ...s, owed: owed.v, pending: pending.n, spentMonths, byCategory: byCat, byTag, warnings: warnings.results, copia_falla: backupStatusFrom(c.env, backupR.results[0]?.value).falla,
    months, catHist, pace: { cur: paceOf(month), prev: paceOf(prevMonth), ly: paceOf(lyMonth) },
    byIncome: others("ingres"), byInvest: others("inversio"), otherHist,
  });
});

// ---------- Despesa de tot un any, per categoria i etiqueta (taula d'Analitzar) ----------

app.get("/any", async (c) => {
  const year = /^\d{4}$/.test(c.req.query("any") || "") ? c.req.query("any")! : new Date().toISOString().slice(0, 4);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
  const rows = await c.env.DB.prepare(
    `SELECT month, type, category_id, tag, SUM(amount) AS amount FROM live_allocations
     WHERE type IN ('despesa', 'ingres', 'inversio') AND month >= ? AND month <= ? GROUP BY month, type, category_id, tag`,
  ).bind(months[0], months[11]).all<{ month: string; type: "despesa" | "ingres" | "inversio"; category_id: number | null; tag: string | null; amount: number }>();
  // Imports en positiu: el que has gastat, cobrat o invertit. Les categories tenen ids únics entre blocs;
  // el que no té categoria va a «0» dins del seu tipus.
  const z = () => new Array(12).fill(0);
  const cats: Record<string, number[]> = {};
  const none: Record<string, number[]> = { despesa: z(), ingres: z(), inversio: z() };
  const tags: Record<string, Record<string, number[]>> = {};
  for (const r of rows.results) {
    const j = months.indexOf(r.month);
    if (j < 0) continue;
    const v = r.type === "ingres" ? r.amount : -r.amount;
    if (r.category_id == null) none[r.type][j] += v;
    else (cats[String(r.category_id)] ??= z())[j] += v;
    if (r.tag && r.type === "despesa") ((tags[String(r.category_id ?? 0)] ??= {})[r.tag] ??= z())[j] += v;
  }
  // Una categoria (o etiqueta) on te n'han tornat més del que hi has gastat queda a 0 aquell mes.
  const floor0 = (a: number[]) => a.forEach((v, j) => { if (v < 0) a[j] = 0; });
  const spendCats = new Set(rows.results.filter((r) => r.type === "despesa").map((r) => String(r.category_id ?? 0)));
  for (const k of spendCats) if (cats[k]) floor0(cats[k]);
  floor0(none.despesa);
  for (const t of Object.values(tags)) for (const a of Object.values(t)) floor0(a);
  return c.json({ year, months, cats, none, tags });
});

function addMonthsSql(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
}

// ---------- Personas ----------

app.get("/persones", async (c) => {
  const db = c.env.DB;
  const [balances, items] = await db.batch([db.prepare(
    `SELECT p.id, p.name, p.aliases, COALESCE(-SUM(a.amount), 0) AS owed
     FROM people p LEFT JOIN live_allocations a ON a.person_id = p.id AND a.type IN ('recuperar','cobrament')
     GROUP BY p.id ORDER BY owed DESC, p.name`,
  ), db.prepare(
    `SELECT a.person_id, a.type, a.amount, a.month, t.id AS tx_id, t.date, t.merchant, t.description, t.note
     FROM live_allocations a JOIN transactions t ON t.id = a.tx_id
     WHERE a.type IN ('recuperar','cobrament') AND a.person_id IS NOT NULL ORDER BY t.date DESC LIMIT 500`,
  )]);
  return c.json({ people: balances.results, items: items.results });
});

/**
 * «Saldar»: quan amb algú queden uns pocs cèntims (menys d'1 €) perquè el Bizum no quadrava,
 * s'absorbeixen al moviment més recent que ho permeti: a despesa teva si te'ls devia, a ingrés si te'n va tornar de més.
 */
app.post("/persones/:id/saldar", async (c) => {
  const db = c.env.DB;
  const pid = Number(c.req.param("id"));
  const row = await db.prepare(
    "SELECT COALESCE(-SUM(amount), 0) AS owed FROM live_allocations WHERE person_id = ? AND type IN ('recuperar','cobrament')",
  ).bind(pid).first<{ owed: number }>();
  const owed = row?.owed ?? 0;
  if (!owed) return c.json({ ok: true, saldat: 0 });
  if (Math.abs(owed) >= SMALL_DEBT) return c.json({ error: T(c, "Només es poden saldar diferències de menys d'1") }, 400);
  const type = owed > 0 ? "recuperar" : "cobrament";
  const cands = await db.prepare(
    `SELECT a.id, a.tx_id, t.amount FROM live_allocations a JOIN transactions t ON t.id = a.tx_id
     WHERE a.person_id = ? AND a.type = ? AND abs(a.amount) >= ? ORDER BY t.date DESC, t.id DESC LIMIT 1`,
  ).bind(pid, type, Math.abs(owed)).first<{ id: number; tx_id: number; amount: number }>();
  if (!cands) return c.json({ error: T(c, "No hi ha cap moviment on saldar-ho") }, 400);
  const block = owed > 0 ? "despesa" : "ingres";
  const live = await db.prepare("SELECT id, name, block, code FROM categories WHERE block = ? AND archived = 0").bind(block).all<{ id: number; name: string; block: Block; code: string | null }>();
  const other = categoriesByCode(live.results).get(`${block}|other`) ?? null;
  const { results } = await db.prepare("SELECT id, type, category_id, person_id, amount, month, ref_tx_id, tag FROM allocations WHERE tx_id = ? ORDER BY id")
    .bind(cands.tx_id).all<AllocInput & { id: number }>();
  const next = settleResidual(results.map(({ id: _, ...a }) => a), results.findIndex((a) => a.id === cands.id), owed, other);
  if (!next || !allocationsValid(cands.amount, next)) return c.json({ error: T(c, "No quadra l'import") }, 400);
  await replaceAllocations(db, cands.tx_id, next);
  return c.json({ ok: true, saldat: owed, tx_id: cands.tx_id });
});

// ---------- Importar extractes (CSV / Excel) ----------

/** Rep files ja llegides al navegador (en blocs petits) i les desa sense duplicar. */
app.post("/importar", async (c) => {
  const db = c.env.DB;
  const b = await c.req.json<{ account_id: number; rows: { date: string; amount: number; description: string; ext_id: string }[] }>();
  const acc = await db.prepare("SELECT id FROM accounts WHERE id = ?").bind(b.account_id).first<{ id: number }>();
  if (!acc) return c.json({ error: T(c, "Tria un compte") }, 400);
  if (!Array.isArray(b.rows) || b.rows.length > 150) return c.json({ error: T(c, "Massa files en un bloc") }, 400);
  const owners = ownerNames(await getSetting(db, "owner_names")), { moneda } = await appConfig(db);
  const classifier = await loadClassifier(db);
  const used = new Set<number>();
  let nous = 0, repetits = 0;
  for (const r of b.rows) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !Number.isInteger(r.amount) || !r.amount || !String(r.ext_id).startsWith("imp:")) continue;
    // Si el compte ja baixa del banc, un moviment igual (mateix import, ±3 dies) ja hi és.
    const twin = await db.prepare(
      `SELECT id FROM transactions WHERE account_id = ? AND amount = ? AND (ext_id IS NULL OR ext_id NOT LIKE 'imp:%') AND raw IS NOT NULL
         AND date BETWEEN date(?, '-3 day') AND date(?, '+3 day') ORDER BY abs(julianday(date) - julianday(?))`,
    ).bind(acc.id, r.amount, r.date, r.date, r.date).all<{ id: number }>();
    const t = twin.results.find((x) => !used.has(x.id));
    if (t) { used.add(t.id); repetits++; continue; }
    const fake = {
      import: true,
      entry_reference: r.ext_id,
      transaction_amount: { amount: (Math.abs(r.amount) / 100).toFixed(2), currency: moneda },
      credit_debit_indicator: r.amount < 0 ? "DBIT" : "CRDT",
      remittance_information: [r.description || "Moviment"],
      booking_date: r.date,
      status: "BOOK",
    };
    const tx = parseEbTransaction(fake, owners);
    if (await insertTransaction(db, acc.id, tx, fake, classifier)) nous++; else repetits++;
  }
  await db.prepare("INSERT INTO sync_log (account_id, trigger, pages, new_tx, status, detail) VALUES (?, 'importacio', 0, ?, 'ok', ?)")
    .bind(acc.id, nous, logText(new Avis("{n} files, {repetits} ja hi eren", { n: b.rows.length, repetits }))).run();
  return c.json({ nous, repetits });
});

// ---------- Edenred amb Apple Pay ----------

/**
 * La drecera de l'iPhone (automatització «Transacció» de Wallet amb la targeta Ticket Restaurant)
 * envia cada pagament aquí. Entra al compte Edenred, es classifica com qualsevol altre i queda a Revisar.
 */
app.post("/edenred/pagament", async (c) => {
  const db = c.env.DB;
  let body: unknown;
  // «missatge» també als errors: és el que la drecera mostra a la notificació.
  // Els errors també queden al registre (sync_log) amb el que ha arribat, per poder veure
  // què envia de debò l'automatització de Wallet.
  const logError = (motiu: string, raw: string) =>
    db.prepare("INSERT INTO sync_log (account_id, trigger, pages, new_tx, status, detail) VALUES (NULL, 'apple_pay', 0, 0, 'error', ?)")
      .bind(logText(new Avis(motiu), undefined, raw.slice(0, 500))).run();
  const text = await c.req.text();
  // La cua de la drecera pot enviar línies buides: no són cap pagament.
  if (!text.trim()) return c.json({ ok: true, buit: true, missatge: "" });
  try { body = JSON.parse(text); } catch {
    await logError("Cos no vàlid", text);
    return c.json({ error: T(c, "Cos no vàlid"), missatge: T(c, "Error: la drecera no ha enviat dades") }, 400);
  }
  // Disparador «Notificación»: arriba el text de la notificació de Wallet en base64.
  const b = body as { b64?: unknown; prova?: unknown; id?: unknown; data?: unknown };
  // Text cru de la notificació, per desar-lo també al registre quan el pagament entra bé.
  let avisCru = "";
  if (b && typeof b.b64 === "string") {
    let notice = "";
    try { notice = decodeB64(b.b64); } catch { await logError("Base64 no vàlid", text); return c.json({ error: T(c, "Base64 no vàlid"), missatge: T(c, "Error: la drecera no ha enviat dades") }, 400); }
    const w = parseWalletNotice(notice);
    const res = "ignorat" in w ? T(c, w.ignorat) : `${w.comerc} · ${w.import}`;
    if (b.prova) {
      // Drecera de prova: només desa què arriba i què se n'entén, sense crear cap moviment.
      await db.prepare("INSERT INTO sync_log (account_id, trigger, pages, new_tx, status, detail) VALUES (NULL, 'apple_pay', 0, 0, 'prova', ?)")
        .bind(`${res} ← ${JSON.stringify(notice).slice(0, 600)}`).run();
      return c.json({ ok: true, prova: true, missatge: T(c, "Prova: {text}", { text: res }) });
    }
    if ("ignorat" in w) {
      await db.prepare("INSERT INTO sync_log (account_id, trigger, pages, new_tx, status, detail) VALUES (NULL, 'apple_pay', 0, 0, 'ignorat', ?)")
        .bind(logText(new Avis(w.ignorat), undefined, JSON.stringify(notice).slice(0, 400))).run();
      return c.json({ ok: true, ignorat: true, missatge: T(c, w.ignorat) });
    }
    avisCru = notice;
    body = { id: b.id, data: b.data, comerc: w.comerc, import: w.import };
  }
  const p = parseApplePay(body as any);
  if ("error" in p) {
    await logError(p.error, text);
    return c.json({ error: T(c, p.error), missatge: `Error: ${T(c, p.error)}` }, 400);
  }

  const { moneda } = await appConfig(db), preu = (cents: number) => `${importe(langOf(c.req.raw), -cents)} ${moneda === "EUR" ? "€" : moneda}`;
  let acc = await db.prepare(MEAL_CARD_SQL).first<{ id: number }>();
  if (!acc) acc = await db.prepare("INSERT INTO accounts (name, kind, code) VALUES ('Edenred', 'manual', 'meal_card') RETURNING id").first<{ id: number }>();

  // Si la drecera torna a enviar un pagament de la cua que ja havia arribat, no es duplica.
  if (p.id) {
    const ja = await db.prepare("SELECT id, merchant FROM transactions WHERE account_id = ? AND ext_id = ?")
      .bind(acc!.id, `ap:${p.id}`).first<{ id: number; merchant: string }>();
    if (ja) return c.json({ ok: true, repetit: true, id: ja.id, missatge: T(c, "Ja hi era: {nom} {import}", { nom: ja.merchant, import: preu(p.amount) }) });
  }

  // Wallet de vegades dispara l'automatització dues vegades pel mateix pagament.
  const dup = await db.prepare(
    `SELECT t.id, t.merchant FROM transactions t WHERE t.account_id = ? AND t.amount = ? AND t.date = ? AND t.ext_id LIKE 'ap:%'
       AND t.description = ? AND t.created_at >= datetime('now', '-3 minutes')`,
  ).bind(acc!.id, p.amount, p.date, p.merchant).first<{ id: number; merchant: string }>();
  if (dup) return c.json({ ok: true, repetit: true, id: dup.id, missatge: T(c, "Ja hi era: {nom} {import}", { nom: dup.merchant, import: preu(p.amount) }) });

  const raw = {
    apple_pay: true,
    entry_reference: `ap:${p.id ?? crypto.randomUUID()}`,
    transaction_amount: { amount: (Math.abs(p.amount) / 100).toFixed(2), currency: moneda },
    credit_debit_indicator: "DBIT",
    creditor: { name: p.merchant },
    remittance_information: [p.merchant],
    booking_date: p.date,
    status: "BOOK",
  };
  const tx = parseEbTransaction(raw, []);
  const classifier = await loadClassifier(db);
  await insertTransaction(db, acc!.id, tx, raw, classifier);
  // La drecera salta en apropar el mòbil, abans que el banc respongui: pot ser un pagament rebutjat.
  // Per això sempre queda a Revisar per confirmar-lo, encara que una regla el classifiqui sola.
  await db.prepare("UPDATE transactions SET reviewed = 0 WHERE account_id = ? AND ext_id = ?").bind(acc!.id, raw.entry_reference).run();
  // Si el mateix import ja s'havia pagat amb una altra targeta (p. ex. arriba tard des de la cua), també es marca.
  await markDeclinedFromTwin(db, acc!.id, raw.entry_reference, p.amount, p.date);
  const row = await db.prepare(
    `SELECT t.id, t.merchant, c.name AS category FROM transactions t
       LEFT JOIN allocations a ON a.tx_id = t.id LEFT JOIN categories c ON c.id = a.category_id
     WHERE t.account_id = ? AND t.ext_id = ?`,
  ).bind(acc!.id, raw.entry_reference).first<{ id: number; merchant: string; category: string | null }>();
  await db.prepare("INSERT INTO sync_log (account_id, trigger, pages, new_tx, status, detail) VALUES (?, 'apple_pay', 0, 1, 'ok', ?)")
    .bind(acc!.id, `${p.merchant} ${centsToEuro(p.amount)} ${moneda === "EUR" ? "€" : moneda}${avisCru ? ` ← ${JSON.stringify(avisCru).slice(0, 400)}` : ""}`).run();
  return c.json({
    ok: true,
    id: row?.id,
    missatge: `Edenred: ${row?.merchant ?? p.merchant} ${preu(p.amount)}${row?.category ? ` → ${row.category}` : ""}`,
  });
});

// ---------- Despeses compartides amb amics ----------

app.get("/compartides", async (c) => {
  const db = c.env.DB;
  const [p, i] = await db.batch([db.prepare(POTS_SQL), db.prepare(
    `SELECT a.ref_tx_id, a.amount, t.id AS tx_id, t.date, t.merchant FROM live_allocations a JOIN transactions t ON t.id = a.tx_id
     WHERE a.type = 'cobrament' AND a.ref_tx_id IS NOT NULL ORDER BY t.date, t.id`,
  )]);
  const pots = p.results as unknown as PotRow[];
  const items = i as D1Result<{ ref_tx_id: number; amount: number; tx_id: number; date: string; merchant: string | null }>;
  return c.json(pots.map((p) => ({
    ...p,
    pending: p.to_collect - p.collected,
    items: items.results.filter((i) => i.ref_tx_id === p.id),
  })));
});

/** «Tancar, la resta la pago jo»: el que no s'ha cobrat passa a ser despesa teva. */
app.post("/compartides/:id/tancar", async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param("id"));
  const p = (await db.prepare(`SELECT * FROM (${POTS_SQL}) WHERE id = ?`).bind(id).first<PotRow>());
  if (!p) return c.json({ error: T(c, "No existeix") }, 404);
  const rest = p.to_collect - p.collected;
  if (rest <= 0) return c.json({ ok: true });
  const { results } = await db.prepare("SELECT type, category_id, person_id, amount, month, tag FROM allocations WHERE tx_id = ? ORDER BY id")
    .bind(id).all<{ type: AllocType; category_id: number | null; person_id: number | null; amount: number; month: string; tag: string | null }>();
  const pot = results.find((a) => a.type === "recuperar" && !a.person_id)!;
  const others = results.filter((a) => !(a.type === "recuperar" && !a.person_id) && a.type !== "despesa");
  const own = results.find((a) => a.type === "despesa");
  const allocs = [
    { type: "despesa" as AllocType, category_id: own?.category_id ?? pot.category_id, person_id: null, amount: -(p.own + rest), month: own?.month ?? pot.month, tag: own?.tag ?? pot.tag },
    ...(p.collected > 0 ? [{ ...pot, amount: -p.collected }] : []),
    ...others,
  ];
  if (!allocationsValid(p.amount, allocs)) return c.json({ error: T(c, "No quadra l'import") }, 400);
  await replaceAllocations(db, id, allocs);
  return c.json({ ok: true });
});

// ---------- Exportar ----------

const CSV_COLUMNS = [msg("id_moviment"), msg("data"), msg("compte"), msg("comerç"), msg("concepte"), msg("import_moviment"), msg("estat"), msg("revisat"), msg("nota"), msg("tipus"), msg("categoria"), msg("etiqueta"), msg("bloc"), msg("persona"), msg("import_imputat"), msg("mes_imputacio")];
/** Els tipus i blocs que surten a l'exportació. */
[msg("despesa"), msg("ingres"), msg("recuperar"), msg("cobrament"), msg("transferencia"), msg("inversio")];

app.get("/export.csv", async (c) => {
  const r = await c.env.DB.prepare(
    `SELECT t.id, t.date, a2.name AS account, t.merchant, t.description, t.amount AS tx_amount, t.status, t.reviewed, t.note,
            al.type, c.name AS category, al.tag, c.block, p.name AS person, al.amount, al.month
     FROM transactions t JOIN accounts a2 ON a2.id = t.account_id
     JOIN allocations al ON al.tx_id = t.id
     LEFT JOIN categories c ON c.id = al.category_id LEFT JOIN people p ON p.id = al.person_id
     ORDER BY t.date, t.id, al.id`,
  ).all<any>();
  // Com els espera l'Excel de cada idioma: en anglès, punt decimal i comes; a la resta, coma decimal i punt i coma.
  const lang = langOf(c.req.raw), num = (n: number) => importe(lang, n), w = (x: string | null) => (x ? tr(lang, x) : x);
  const csv = toCsv(
    CSV_COLUMNS.map((x) => tr(lang, x)),
    r.results.map((x) => [x.id, x.date, x.account, x.merchant, x.description, num(x.tx_amount), x.status, x.reviewed ? tr(lang, "sí") : tr(lang, "no"), x.note, w(x.type), x.category, x.tag, w(x.block), x.person, num(x.amount), x.month]),
    lang === "en" ? "," : ";",
  );
  return new Response("﻿" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="despeses-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
});

// ---------- Banco ----------

function redirectUrl(c: { env: Env; req: { url: string } }): string {
  return c.env.EB_REDIRECT_URL || new URL("/api/banc/tornada", c.req.url).toString();
}

app.get("/banc/comprova", async (c) => c.json(await checkEb(c.env, redirectUrl(c))));

app.get("/banc/bancs", async (c) => {
  const r = await eb<{ aspsps: any[] }>(c.env, "GET", "/aspsps", { query: { country: (await appConfig(c.env.DB)).pais } });
  return c.json(r.aspsps.map((a) => ({ name: a.name, logo: a.logo ?? null, dies: Math.floor((Number(a.maximum_consent_validity) || 0) / 86400) })));
});

async function refreshLogos(env: Env): Promise<{ at: number; map: Record<string, string> }> {
  const r = await eb<{ aspsps: { name: string; logo?: string }[] }>(env, "GET", "/aspsps", { query: { country: (await appConfig(env.DB)).pais } });
  const map: Record<string, string> = {};
  for (const a of r.aspsps) if (a.logo && /^https:\/\//.test(a.logo)) map[a.name] = a.logo;
  const v = { at: Date.now(), map };
  await setSetting(env.DB, "aspsp_logos", JSON.stringify(v));
  return v;
}

/** Icona de l'app oficial de cada banc (App Store), servida i desada a la memòria cau del Worker. */
const APP_ICONS: Record<string, number> = {
  bbva: 325813155, sabadell: 347887638, imagin: 1069665204, myinvestor: 1587906669, caixabank: 318806094, santander: 408043474, openbank: 1217874244,
  ing: 774858627, bankinter: 356160865, unicaja: 1467197366, abanca: 1542078962, kutxabank: 820843957, n26: 956857223, revolut: 932493382,
  edenred: 597420333,
};
app.get("/icona/:clau", async (c) => {
  const id = APP_ICONS[c.req.param("clau")];
  if (!id) return c.json({ error: T(c, "Icona desconeguda") }, 404);
  const key = new Request(`https://icones.despeses/${id}-v1.png`);
  const cache = (caches as unknown as { default: Cache }).default;
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=604800" } });
  let img: Response | null = null;
  try {
    const look = await fetch(`https://itunes.apple.com/lookup?id=${id}&country=es`);
    const art = ((await look.json()) as { results?: { artworkUrl512?: string }[] }).results?.[0]?.artworkUrl512;
    if (art) img = await fetch(art.replace(/\/[^/]+$/, "/180x180bb.png"));
  } catch { /* sense xarxa: l'app hi posa el distintiu */ }
  if (!img?.ok) return c.json({ error: T(c, "Sense icona") }, 404);
  const body = await img.arrayBuffer();
  // A la memòria cau del Worker (pública, només hi té accés el Worker); al navegador, privada.
  c.executionCtx.waitUntil(cache.put(key, new Response(body, { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=2592000" } })));
  return new Response(body, { headers: { "Content-Type": "image/png", "Cache-Control": "private, max-age=604800" } });
});

app.post("/banc/connectar", async (c) => {
  const { aspsp, renova } = await c.req.json<{ aspsp: string; renova?: boolean }>();
  const url = await startAuth(c.env, aspsp, redirectUrl(c), !!renova);
  return c.json({ url, redirect: redirectUrl(c) });
});

/** Vuelta del banco (si la URL de la app está registrada en Enable Banking). */
app.get("/banc/tornada", async (c) => {
  const { code, state, error } = c.req.query();
  if (c.get("tornada")) {
    // La pàgina no dona detalls: el que ha fallat, o els comptes que no s'han afegit, queden al registre de l'app.
    const apunta = (status: string, detail: string) => c.env.DB.prepare("INSERT INTO sync_log (trigger, status, detail) VALUES ('manual', ?, ?)").bind(status, detail).run();
    if (error || !code || !state) { if (state) await cancelAuth(c.env.DB, state); return bankReturn(langOf(c.req.raw), false); }
    try {
      const r = await finishAuth(c.env, code, state);
      if (r.omesos.length) await apunta("error", logText(new Avis("Aquests comptes no són en {moneda} i no s'han afegit: {noms}", { moneda: (await appConfig(c.env.DB)).moneda, noms: r.omesos.join(", ") })));
    } catch (e) { await apunta("error", logText(e)); return bankReturn(langOf(c.req.raw), false); }
    return bankReturn(langOf(c.req.raw), true);
  }
  if (error || !code || !state) return c.redirect(`/ajustos?banc=error&msg=${encodeURIComponent(error || T(c, "Sense codi"))}`);
  try {
    const r = await finishAuth(c.env, code, state);
    return c.redirect(`/ajustos?banc=ok&comptes=${encodeURIComponent(r.comptes.join(", "))}${r.omesos.length ? `&omesos=${encodeURIComponent(r.omesos.join(", "))}` : ""}`);
  } catch (e) {
    return c.redirect(`/ajustos?banc=error&msg=${encodeURIComponent(e instanceof Avis ? T(c, e.ca, e.vars) : (e as Error).message)}`);
  }
});

/** Alternativa: pegar la URL a la que volvió el navegador (sirve con https://localhost/callback). */
app.post("/banc/tornada-manual", async (c) => {
  const { url } = await c.req.json<{ url: string }>();
  const u = new URL(url.trim());
  const code = u.searchParams.get("code");
  const state = u.searchParams.get("state");
  if (!code || !state) return c.json({ error: T(c, "L'adreça no conté cap codi") }, 400);
  return c.json(await finishAuth(c.env, code, state));
});

app.post("/banc/importar", async (c) => {
  const { session_id } = await c.req.json<{ session_id: string }>();
  if (!session_id?.trim()) return c.json({ error: T(c, "Falta l'identificador") }, 400);
  return c.json(await importSession(c.env, session_id.trim()));
});

app.post("/banc/sincronitzar", async (c) => {
  const ip = c.req.header("CF-Connecting-IP") || "127.0.0.1";
  const ua = c.req.header("User-Agent") || "gastos";
  return c.json(await syncAll(c.env, "manual", { ip, userAgent: ua }));
});

// Còpia de seguretat a GitHub: estat de l'última i fer-ne una ara.
app.get("/copia", async (c) => {
  return c.json(await backupStatus(c.env));
});
app.post("/copia", async (c) => c.json(await runBackup(c.env)));

app.get("/banc/registre", async (c) => {
  const r = await c.env.DB.prepare(
    "SELECT l.at, a.name AS account, l.trigger, l.pages, l.new_tx, l.status, l.detail FROM sync_log l LEFT JOIN accounts a ON a.id = l.account_id ORDER BY l.id DESC LIMIT 30",
  ).all();
  return c.json(r.results.map((x) => ({ ...x, detail: readLog(langOf(c.req.raw), x.detail as string | null) })));
});

app.all("*", (c) => c.json({ error: T(c, "No trobat") }, 404));

/** Còpia setmanal: diumenge a les 3:00 UTC (4:00 a l'hivern a la península). Ha de coincidir amb wrangler.toml. */
const BACKUP_CRON = "0 3 * * SUN";

export default {
  fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const { pathname } = new URL(req.url);
    if (pathname === "/entrar") return entrar(req, env);
    return app.fetch(req, env, ctx);
  },
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil((async () => {
      await migrate(env.DB);
      if (await isPending(env.DB)) return;
      if (event.cron === BACKUP_CRON) {
        console.log("backup", JSON.stringify(await runBackup(env)));
        return;
      }
      const r = await syncAll(env, "cron");
      console.log("sync", JSON.stringify(r));
    })());
  },
} satisfies ExportedHandler<Env>;
