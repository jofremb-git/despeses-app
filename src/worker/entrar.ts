// Entrar a l'app. Hi ha dues maneres, i cada instal·lació en fa servir una:
//  - Cloudflare Access (ACCESS_TEAM i ACCESS_AUD): protegeix /entrar abans que la petició arribi aquí. Si hi és, mana.
//  - Una clau pròpia (secret CLAU_ENTRADA): es demana un cop a cada dispositiu.
// Sense cap de les dues, o amb una clau massa fàcil, no hi entra ningú. Un cop dins, el dispositiu queda recordat amb
// la seva galeta (devices.ts), que només val mentre la manera d'entrar sigui la mateixa: si es canvia la clau, o es treu
// Access, els dispositius d'abans ja no hi entren.
import { langOf, msg, tr } from "./idioma";
import type { InitialLang } from "../shared/idiomes";
import { checkAccess, devNoAuth, SERVICE_PREFIX } from "./auth";
import { checkDevice, cookieOf, deviceName, issueDevice, KEY_PREFIX, setCookie } from "./devices";

export interface EntryEnv { DB: D1Database; ACCESS_TEAM?: string; ACCESS_AUD?: string; DEV_NO_AUTH?: string; CLAU_ENTRADA?: string }

/** La clau ha de ser com la que proposa /entrar: 32 lletres i números a l'atzar, de quatre en quatre. Una d'inventada es podria endevinar. */
const KEY = /^[a-hjkmnp-tv-z0-9]{4}(-[a-hjkmnp-tv-z0-9]{4}){7}$/;
/** Intents fallits que s'admeten des d'una mateixa adreça i en total, i cada quant es torna a començar. */
export const MAX_TRIES = 10, MAX_TOTAL = 100, WINDOW = 15 * 60_000;
const MAX_BODY = 4096;

/** Quina manera d'entrar té aquesta instal·lació. `feble`: hi ha clau, però no és com les que proposa /entrar. */
export function entryMode(env: Omit<EntryEnv, "DB">): "access" | "clau" | "feble" | "cap" {
  if (env.ACCESS_TEAM && env.ACCESS_AUD) return "access";
  const k = env.CLAU_ENTRADA?.trim();
  if (!k) return "cap";
  return KEY.test(k) && new Set(k).size >= 10 ? "clau" : "feble";
}

const sha = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

/** Compara dues claus sense que el temps que triga digui quant s'assemblen. */
export async function sameKey(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha(a), sha(b)]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

let print: { key: string; value: string } | null = null;
/** Identitat dels dispositius que han entrat amb la clau d'ara, o null si aquesta instal·lació no n'accepta cap. */
export async function keyIdentity(env: Omit<EntryEnv, "DB">): Promise<string | null> {
  if (entryMode(env) !== "clau") return null;
  const key = env.CLAU_ENTRADA!.trim();
  if (print?.key !== key) print = { key, value: KEY_PREFIX + hex(await sha("empremta:" + key)).slice(0, 16) };
  return print.value;
}

/** Quins dispositius recordats valen: només els que van entrar de la mateixa manera que s'hi entra ara. */
export async function accepts(req: Request, env: EntryEnv): Promise<(email: string) => boolean> {
  if (devNoAuth(req, env) || entryMode(env) === "access") return (email) => !email.startsWith(KEY_PREFIX);
  const key = await keyIdentity(env);
  return (email) => key !== null && email === key;
}

// ---------- Límit d'intents ----------

/** Qui ho prova. Amb IPv6 cadascú té milions d'adreces: compta la xarxa (/64). */
export function whoTries(ip: string | null): string {
  if (!ip) return "?";
  if (!ip.includes(":")) return ip;
  const [a, b = ""] = ip.toLowerCase().split("::");
  const head = a.split(":").filter(Boolean), tail = b.split(":").filter(Boolean);
  const all = ip.includes("::") ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  return all.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":");
}

/** Fila que porta el total de tothom i l'hora en què es va començar a comptar. */
const ALL = "*";
/**
 * Apunta un intent abans de mirar la clau (així molts alhora també compten) i diu si es pot provar:
 *  - `no`: massa errors des d'aquesta adreça.
 *  - `ple`: massa errors en total. Es pot provar igualment, perquè ningú de fora no et pugui deixar sense entrar; una clau
 *    com les d'aquí no s'endevina provant.
 * En tots dos casos només es llegeix: insistir no gasta escriptures de la base. La taula només existeix a qui entra amb clau.
 */
async function mayTry(db: D1Database, who: string, now = Date.now()): Promise<"si" | "no" | "ple"> {
  await db.prepare("CREATE TABLE IF NOT EXISTS intents (qui TEXT PRIMARY KEY, n INTEGER NOT NULL, des INTEGER NOT NULL) WITHOUT ROWID").run();
  const { results } = await db.prepare("SELECT qui, n, des FROM intents WHERE qui IN (?1, ?2)").bind(who, ALL).all<{ qui: string; n: number; des: number }>();
  const all = results.find((r) => r.qui === ALL), from = now - WINDOW;
  const old = !!all && all.des <= from;
  if (all && !old) {
    if ((results.find((r) => r.qui === who)?.n ?? 0) >= MAX_TRIES) return "no";
    if (all.n >= MAX_TOTAL) return "ple";
  }
  const up = (k: string) => db.prepare("INSERT INTO intents (qui, n, des) VALUES (?1, 1, ?2) ON CONFLICT(qui) DO UPDATE SET n = n + 1 RETURNING n").bind(k, now);
  const r = await db.batch<{ n: number }>([
    // Si un altre intent acaba de tornar a començar el compte, aquí ja no s'esborra res.
    ...(old ? [db.prepare("DELETE FROM intents WHERE EXISTS (SELECT 1 FROM intents WHERE qui = ?1 AND des <= ?2)").bind(ALL, from)] : []),
    up(ALL), up(who),
  ]);
  return (r.at(-1)!.results[0]?.n ?? Infinity) <= MAX_TRIES ? "si" : "no";
}

/** Llegeix el formulari sense passar de MAX_BODY, digui el que digui la capçalera; null si és massa llarg. */
async function readForm(req: Request): Promise<URLSearchParams | null> {
  if (Number(req.headers.get("Content-Length") ?? 0) > MAX_BODY) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  if (req.body) {
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((size += value.length) > MAX_BODY) { await reader.cancel().catch(() => {}); return null; }
      parts.push(value);
    }
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return new URLSearchParams(new TextDecoder().decode(all));
}

// ---------- Pàgines ----------

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const CSS = `:root{color-scheme:light dark;--bg:#f2f2f7;--card:#fff;--t:#1c1c1e;--m:#6b6b70;--l:#c6c6c8;--a:#0a5fd6;--e:#c02626}
@media(prefers-color-scheme:dark){:root{--bg:#000;--card:#1c1c1e;--t:#f2f2f7;--m:#a0a0a6;--l:#48484a;--a:#2f7df0;--e:#ff7a70}}
*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:calc(24px + env(safe-area-inset-top)) 20px calc(24px + env(safe-area-inset-bottom));background:var(--bg);color:var(--t);font:17px/1.45 -apple-system,system-ui,sans-serif}
main{width:100%;max-width:400px;text-align:center}h1{font-size:26px;margin:0 0 8px}p{margin:0 0 20px;color:var(--m)}
input,.clau{display:block;width:100%;min-height:50px;padding:12px 14px;border:1px solid var(--l);border-radius:12px;background:var(--card);color:var(--t);font:17px ui-monospace,Menlo,monospace}
.clau{user-select:all;-webkit-user-select:all}.clau span{display:inline-block;max-width:20ch}
button{width:100%;min-height:50px;margin-top:12px;border:0;border-radius:12px;background:var(--a);color:#fff;font:600 17px -apple-system,system-ui,sans-serif}
.e{color:var(--e)}ol{text-align:left;padding-left:22px;margin:20px 0 0}li{margin-bottom:12px}code{font:15px ui-monospace,Menlo,monospace;overflow-wrap:anywhere}a{color:var(--a)}`;

function page(lang: InitialLang, body: string, status: number, script = "", extra: Record<string, string> = {}): Response {
  const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
  return new Response(
    `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Despeses</title><style>${CSS}</style><main>${body}</main>` +
    (script ? `<script nonce="${nonce}">${script}</script>` : "") + "</html>",
    { status, headers: {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
      // «same-origin» i no «no-referrer»: amb aquest, el formulari arribaria sense origen i es rebutjaria.
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'${script ? `; script-src 'nonce-${nonce}'` : ""}`,
      ...extra,
    } },
  );
}

const form = (lang: InitialLang, mode: string, status = 200, err = "", extra = {}) => { const t = (x: string) => tr(lang, x); return page(lang,
  `<h1>${t("Entra a Despeses")}</h1><p>${t("Només cal fer-ho un cop en aquest dispositiu. Després quedarà recordat.")}</p>
<form method="post" action="/entrar?idioma=${lang}"><input type="hidden" name="mode" value="${esc(mode)}"><input type="text" name="username" value="Despeses" autocomplete="username" hidden>
<input type="password" name="clau" placeholder="${esc(t("Clau d'entrada"))}" aria-label="${esc(t("Clau d'entrada"))}" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" required autofocus>
${err ? `<p class="e" role="alert" style="margin:12px 0 0">${t(err)}</p>` : ""}<button>${t("Entrar")}</button></form>`, status, "", extra); };

/** Quan el banc torna a un dispositiu que no ha entrat a l'app (p. ex. s'ha autoritzat al mòbil amb un QR). No diu res dels comptes. */
export const bankReturn = (lang: InitialLang, ok: boolean) => page(lang, ok
  ? `<h1>${tr(lang, "Banc connectat")}</h1><p>${tr(lang, "Ja pots tancar aquesta pàgina i tornar a l'app allà on has començat. Si no hi surt el banc, torna-la a obrir.")}</p>`
  : `<h1>${tr(lang, "No s'ha pogut connectar el banc")}</h1><p>${tr(lang, "Torna a l'app allà on has començat i prova-ho un altre cop.")}</p>`, ok ? 200 : 400);

/** Sense clau (o massa fàcil): l'app està tancada. Proposa una clau, feta al navegador; el servidor no la veu. */
const setup = (lang: InitialLang, weak: boolean) => { const t = (x: string) => tr(lang, x); return page(lang,
  `<h1>${t("Falta la clau d'entrada")}</h1><p>${weak ? t("La que hi ha no serveix: ha de ser com aquesta, sencera i amb els guions.") : t("Fins que no en posis una, aquí no hi pot entrar ningú.")} ${t("Fes servir aquesta, que és nova i només la veus tu:")}</p>
<div class="clau"><span id="k"></span></div><button id="c">${t("Copiar")}</button>
<ol><li>${t("Desa-la al gestor de contrasenyes: la necessitaràs a cada dispositiu.")}</li><li>${t("A Cloudflare, obre aquest Worker i ves a <b>Settings → Variables and Secrets → Add</b>.")}</li>
<li>${t("Tria el tipus <b>Secret</b>, posa-hi el nom <code>CLAU_ENTRADA</code>, enganxa-hi la clau i prem <b>Deploy</b>.")}</li><li>${t("Torna aquí i <a href=\"/entrar\">entra</a>.")}</li></ol>`, 401,
  // 32 lletres de 32 possibles (160 bits), sense les que es confonen (i, l, o, u).
  `const a="abcdefghjkmnpqrstvwxyz0123456789",k=[...crypto.getRandomValues(new Uint8Array(32))].map(b=>a[b&31]).join("").match(/.{4}/g).join("-"),e=document.getElementById("k"),c=document.getElementById("c");e.textContent=k;
c.onclick=async()=>{try{await navigator.clipboard.writeText(k);c.textContent=${JSON.stringify(t("Copiada"))}}catch{getSelection().selectAllChildren(e)}}`); };

const home = (cookie?: string) => new Response(null, { status: 303, headers: { Location: "/", "Cache-Control": "no-store", ...(cookie ? { "Set-Cookie": cookie } : {}) } });

/** /entrar: comprova qui ets, recorda el dispositiu i torna a l'app. */
export async function entrar(req: Request, env: EntryEnv): Promise<Response> {
  const lang = langOf(req);
  const url = new URL(req.url), ua = req.headers.get("User-Agent") ?? "";
  const mode = entryMode(env);
  const existing = cookieOf(req);
  if (existing && (await checkDevice(env.DB, existing, await accepts(req, env)))) return home();

  if (mode === "clau") {
    if (req.method !== "POST") return form(lang, url.searchParams.get("mode") ?? "");
    const origin = req.headers.get("Origin");
    if (req.headers.get("Sec-Fetch-Site") === "cross-site" || (origin && origin !== url.origin)) return form(lang, "", 403, msg("Torna a escriure la clau aquí mateix."));
    const who = whoTries(req.headers.get("CF-Connecting-IP"));
    const wait = (how: string) => form(lang, how, 429, msg("Massa intents. Torna-ho a provar d'aquí a un quart d'hora."), { "Retry-After": String(WINDOW / 1000) });
    const may = await mayTry(env.DB, who);
    if (may === "no") return wait("");
    const data = await readForm(req);
    if (!data) return form(lang, "", 413, msg("Aquesta clau no és correcta."));
    const given = (data.get("clau") ?? "").trim(), how = (data.get("mode") ?? "").slice(0, 20);
    if (!(await sameKey(given, env.CLAU_ENTRADA!.trim()))) return may === "ple" ? wait(how) : form(lang, how, 401, msg("Aquesta clau no és correcta."));
    await env.DB.prepare("DELETE FROM intents WHERE qui = ?").bind(who).run();
    const d = await issueDevice(env.DB, (await keyIdentity(env))!, deviceName(ua, how));
    return home(setCookie(d.token));
  }

  // Cloudflare Access (o l'ordinador de proves, amb DEV_NO_AUTH).
  const user = await checkAccess(req, env);
  if (user && !user.startsWith(SERVICE_PREFIX)) {
    const d = await issueDevice(env.DB, user, deviceName(ua, url.searchParams.get("mode")));
    return home(setCookie(d.token));
  }
  if (mode !== "access") return setup(lang, mode === "feble");
  return page(lang, `<h1>${tr(lang, "No s'ha pogut entrar")}</h1><p>${tr(lang, "Cloudflare Access no ha confirmat qui ets.")}</p><p><a href="/entrar">${tr(lang, "Tornar-ho a provar")}</a></p>`, 401);
}
