// Dispositius recordats: entrar un cop (entrar.ts) en un Mac o iPhone i no
// haver-ho de tornar a fer. Després del primer cop, el Worker dona a aquell dispositiu
// una galeta pròpia de llarga durada (HttpOnly, Secure, SameSite=Lax) amb una clau aleatòria.
// A la base de dades només se'n desa el hash, i es pot donar de baixa des d'Ajustos.

export const COOKIE = "__Host-despeses";
/** 400 dies: el màxim que accepten els navegadors. Es renova sola mentre s'usa l'app. */
const MAX_AGE = 400 * 86400;
/** Cada quant, com a molt, s'apunta l'últim ús i es renova la galeta. */
const TOUCH_EVERY = 6 * 3600_000;

export interface Device { id: number; name: string; email: string; created_at: string; last_seen: string; seen_ago_ms: number }

/** Identitat de qui ha entrat amb la clau: aquest prefix i l'empremta de la clau d'aquell moment. */
export const KEY_PREFIX = "clau:";

let ready = false;
async function ensureTable(db: D1Database): Promise<void> {
  if (ready) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS devices (
    id INTEGER PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen TEXT NOT NULL DEFAULT (datetime('now'))
  )`).run();
  ready = true;
}

function hex(buf: ArrayBuffer): string {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function hash(token: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
}

export function cookieOf(req: Request): string | null {
  const raw = req.headers.get("Cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim() || null;
  }
  return null;
}

export function setCookie(token: string): string {
  return `${COOKIE}=${token}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`;
}
export const clearCookie = `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;

/** Nom llegible del dispositiu a partir del navegador («iPhone · app», «Mac · Chrome»…). */
export function deviceName(ua: string, mode?: string | null): string {
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android"
    : /Macintosh|Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Dispositiu";
  if (mode === "standalone") return `${os} · app`;
  const br = /Edg\//.test(ua) ? "Edge" : /Firefox\/|FxiOS/.test(ua) ? "Firefox" : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "navegador";
  return `${os} · ${br}`;
}

/** Registra un dispositiu nou i en retorna la clau (que només viatja a la galeta). */
export async function issueDevice(db: D1Database, email: string, name: string): Promise<{ id: number; token: string }> {
  await ensureTable(db);
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const r = await db.prepare("INSERT INTO devices (token_hash, name, email) VALUES (?, ?, ?) RETURNING id").bind(await hash(token), name.slice(0, 60), email).first<{ id: number }>();
  return { id: r!.id, token };
}

/**
 * Comprova la galeta del dispositiu. Retorna l'email, l'id del dispositiu i si cal renovar
 * la galeta (es fa com a molt cada unes hores, i alhora s'apunta l'últim ús).
 * `ok`: quines identitats valen ara (`accepts`, a entrar.ts). Un dispositiu que ja no val no s'esborra: si torna la clau, també hi torna.
 */
export async function checkDevice(db: D1Database, token: string, ok: (email: string) => boolean): Promise<{ email: string; id: number; renew: boolean } | null> {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const h = await hash(token);
  const find = () => db.prepare("SELECT id, email, last_seen FROM devices WHERE token_hash = ?").bind(h).first<{ id: number; email: string; last_seen: string }>();
  // La taula gairebé sempre hi és: només es crea si falta, per no gastar un viatge a D1 cada cop que el Worker arrenca.
  const row = await find().catch(async (e) => {
    if (!/no such table/i.test(String(e))) throw e;
    await ensureTable(db);
    return find();
  });
  if (!row || !ok(row.email)) return null;
  const seen = Date.parse(row.last_seen.replace(" ", "T") + "Z");
  const renew = !(seen > Date.now() - TOUCH_EVERY);
  if (renew) await db.prepare("UPDATE devices SET last_seen = datetime('now') WHERE id = ?").bind(row.id).run();
  return { email: row.email, id: row.id, renew };
}

export async function listDevices(db: D1Database, ok: (email: string) => boolean): Promise<Device[]> {
  await ensureTable(db);
  const { results } = await db.prepare("SELECT id, name, email, created_at, last_seen FROM devices ORDER BY last_seen DESC").all<Omit<Device, "seen_ago_ms">>();
  return results.filter((d) => ok(d.email)).map(({ email, ...d }) => ({ ...d, email: email.startsWith(KEY_PREFIX) ? "" : email, seen_ago_ms: Date.now() - Date.parse(d.last_seen.replace(" ", "T") + "Z") }));
}

export async function revokeDevice(db: D1Database, id: number): Promise<void> {
  await ensureTable(db);
  await db.prepare("DELETE FROM devices WHERE id = ?").bind(id).run();
}

export async function renameDevice(db: D1Database, id: number, name: string): Promise<void> {
  await ensureTable(db);
  await db.prepare("UPDATE devices SET name = ? WHERE id = ?").bind(name.trim().slice(0, 60), id).run();
}
