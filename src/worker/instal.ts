// El primer cop: una base nova queda «pendent» (setting `assistent`) fins que es tria el país, la moneda i les categories.
// Mentre ho està no se sincronitza cap banc ni s'accepta cap moviment. Una base sense aquesta marca ja està en marxa.
import { CURRENCIES, COUNTRIES, parseConfig, type AppConfig } from "../shared/config";
import { INITIAL_CASH, INITIAL_CATEGORIES, INITIAL_MEAL_CARD } from "../shared/inicials";
import { INITIAL_LANGS, msg, type InitialLang } from "../shared/idiomes";
import { getSetting, setSetting } from "./db";
import { BANK_COUNTRIES, bankCountries } from "./sync";
import { eb, EbError, type EbEnv } from "./eb";

export const PENDING_KEY = "assistent";
export const isPending = async (db: D1Database) => (await getSetting(db, PENDING_KEY)) === "pendent";
export const appConfig = async (db: D1Database): Promise<AppConfig> => parseConfig(await getSetting(db, "app"));

/** El que es pot fer abans d'acabar l'assistent. */
export const allowedWhilePending = (method: string, path: string) =>
  path.startsWith("/api/dispositius") || (method === "GET" ? path === "/api/cataleg" : path === "/api/instal");

export interface InstallChoice { pais: string; moneda: string; idioma: string; categories: string[]; targeta?: boolean }

/** Desa el que s'ha triat i ho crea tot de cop. Torna un error si no és vàlid, o null. Repetir-ho no crea res dues vegades. */
export async function install(db: D1Database, b: InstallChoice): Promise<string | null> {
  if (!b || !Object.hasOwn(COUNTRIES, String(b.pais)) || !CURRENCIES.includes(b.moneda) || !INITIAL_LANGS.includes(b.idioma as InitialLang) || !Array.isArray(b.categories)) return msg("Dades no vàlides");
  const lang = b.idioma as InitialLang, want = new Set(b.categories);
  const cats = INITIAL_CATEGORIES.filter((c) => (c.meal ? b.targeta : want.has(`${c.block}|${c.code}`)));
  if (!cats.some((c) => c.block === "despesa")) return msg("Tria almenys una categoria de despesa");
  try {
    await db.batch([
      // Sense ON CONFLICT: si ja s'havia fet, falla tot i no es crea res.
      db.prepare("INSERT INTO settings (key, value) VALUES ('app', ?)").bind(JSON.stringify({ pais: b.pais, moneda: b.moneda } satisfies AppConfig)),
      ...cats.map((c, i) => db.prepare("INSERT INTO categories (name, block, sort, code, tag_label) VALUES (?, ?, ?, ?, ?)").bind(c.name[lang], c.block, i, c.code, c.tag?.[lang] ?? null)),
      db.prepare("INSERT INTO accounts (name, kind, code) VALUES (?, 'manual', 'cash')").bind(INITIAL_CASH[lang]),
      ...(b.targeta ? [db.prepare("INSERT INTO accounts (name, kind, code) VALUES (?, 'manual', 'meal_card')").bind(INITIAL_MEAL_CARD[lang])] : []),
      db.prepare("DELETE FROM settings WHERE key = ?").bind(PENDING_KEY),
    ]);
  } catch (e) {
    if (await isPending(db)) throw e;
  }
  return null;
}

/** Canvia el país o la moneda des d'Ajustos. La moneda, només mentre no hi hagi moviments ni cap banc: els imports no es converteixen. */
export async function changeConfig(db: D1Database, b: Partial<AppConfig>): Promise<string | null> {
  const cur = await appConfig(db), next = { pais: b.pais ?? cur.pais, moneda: b.moneda ?? cur.moneda };
  if (!Object.hasOwn(COUNTRIES, String(next.pais)) || !CURRENCIES.includes(next.moneda)) return msg("Dades no vàlides");
  if (next.moneda !== cur.moneda && (await db.prepare("SELECT 1 AS x FROM transactions UNION ALL SELECT 1 FROM accounts WHERE kind = 'banc' LIMIT 1").first())) return msg("La moneda ja no es pot canviar: hi ha moviments o un banc connectat");
  if (next.pais !== cur.pais) {
    // Els bancs que ja hi ha són del país d'ara: cal saber-ho quan es renovin.
    const { results } = await db.prepare("SELECT DISTINCT aspsp FROM bank_sessions").all<{ aspsp: string }>();
    await setSetting(db, BANK_COUNTRIES, JSON.stringify({ ...Object.fromEntries(results.map((x) => [x.aspsp, cur.pais])), ...(await bankCountries(db)) }));
  }
  await setSetting(db, "app", JSON.stringify(next));
  // Els logos són dels bancs del país: es tornaran a demanar.
  if (next.pais !== cur.pais) await db.prepare("DELETE FROM settings WHERE key = 'aspsp_logos'").run();
  return null;
}

/** Com està la connexió amb Enable Banking. No parla amb cap banc: no gasta quota. */
export type EbState = "ok" | "falta" | "clau" | "proves" | "adreca" | "inactiva" | "error";
export async function checkEb(env: EbEnv, redirect: string): Promise<{ estat: EbState; adreca: string; falten?: string[]; detall?: string }> {
  const falten = (["EB_APP_ID", "EB_PRIVATE_KEY"] as const).filter((k) => !env[k]?.trim());
  if (falten.length) return { estat: "falta", adreca: redirect, falten };
  let a: { active?: boolean; environment?: string; redirect_urls?: string[] };
  try {
    a = await eb(env, "GET", "/application");
  } catch (e) {
    // Una resposta del servei que no és «no autoritzat» és cosa seva; qualsevol altra cosa, abans de sortir, és la clau mal enganxada.
    const auth = e instanceof EbError ? [400, 401, 403, 404, 422].includes(e.status) : !/fetch|network/i.test(String(e));
    return { estat: auth ? "clau" : "error", adreca: redirect, detall: String((e as Error).message ?? e).slice(0, 200) };
  }
  if (a.environment && a.environment !== "PRODUCTION") return { estat: "proves", adreca: redirect };
  if (!a.redirect_urls?.includes(redirect)) return { estat: "adreca", adreca: redirect };
  return { estat: a.active ? "ok" : "inactiva", adreca: redirect };
}
