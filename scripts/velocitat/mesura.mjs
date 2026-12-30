// Mesura la velocitat de l'app en local, amb dades inventades en quantitat realista (5 anys).
//   node scripts/velocitat/mesura.mjs pes         pes dels fitxers i JS sense usar          (~5 s)
//   node scripts/velocitat/mesura.mjs api         viatges a D1, files, índexs i mida        (~5 s)
//   node scripts/velocitat/mesura.mjs obrir       obrir l'app, a Chromium i a WebKit        (~35 s)
//   node scripts/velocitat/mesura.mjs tocar       tocs, gestos, desar i salts del disseny   (~50 s)
// Opcions: --sense-build (mesura el dist/ que hi hagi), --json <fitxer>, --port 8791, --dades-noves.
// Necessita Playwright (NODE_PATH cap a on el tinguis). Mètode i rangs: docs/velocitat.md.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { CLAU, sqlDades } from "./dades.mjs";

const AQUI = dirname(fileURLToPath(import.meta.url)), ARREL = resolve(AQUI, "../..");
const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1]; };
export const PORT = Number(opt("--port") ?? 8791), BASE = `http://127.0.0.1:${PORT}`;
const DADES = join(ARREL, ".wrangler/velocitat");
const dorm = (ms) => new Promise((r) => setTimeout(r, ms));
const mediana = (a) => { const s = [...a].filter((x) => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const wr = (a) => [join(ARREL, "node_modules/.bin/wrangler"), [...a, "--config", join(AQUI, "wrangler.toml"), "--persist-to", DADES]];

/** Condicions de xarxa: anada i tornada (ms), kbit/s i cost de cada viatge del Worker a D1 (ms, suposat). */
export const XARXES = {
  bona: { rtt: 40, kbps: 20000, d1: 25 },
  "4G lenta": { rtt: 150, kbps: 1600, d1: 25 },
  dolenta: { rtt: 1000, kbps: 1600, d1: 25 },
};

export async function configura(c = {}, qui = "") { await fetch(BASE + "/__mesura/config?qui=" + qui, { method: "POST", body: JSON.stringify(c) }); }
export const registre = async (buida = true, qui = "") => (await fetch(BASE + `/__mesura/registre?qui=${qui}${buida ? "&buida" : ""}`)).json();
export const sql = async (s, a = []) => (await fetch(BASE + "/__mesura/sql", { method: "POST", body: JSON.stringify({ sql: s, args: a }) })).json();
const api = (p, o = {}) => fetch(BASE + "/api" + p, { ...o, headers: { Cookie: `__Host-despeses=${CLAU}`, ...(o.body ? { "Content-Type": "application/json" } : {}) } });

/** Engega el servidor de mesura. Torna una funció per aturar-lo. */
export async function servidor(assets) {
  const [cmd, a] = wr(["dev", "--define", "__DEV_LOCAL__:true", "--port", String(PORT), "--ip", "127.0.0.1", "--inspector-port", "0", "--log-level", "error", "--show-interactive-dev-session=false", ...(assets ? ["--assets", assets] : [])]);
  const p = spawn(cmd, a, { cwd: ARREL, stdio: ["ignore", "pipe", "pipe"], detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
  let log = "";
  p.stdout.on("data", (d) => (log += d)); p.stderr.on("data", (d) => (log += d));
  const atura = async () => { try { process.kill(-p.pid, "SIGTERM"); } catch { /* ja és fora */ } for (let i = 0; i < 40 && (await fetch(BASE + "/__mesura/registre").then(() => true, () => false)); i++) await dorm(100); };
  for (let i = 0; i < 150; i++) {
    if (p.exitCode != null) throw new Error("El servidor no arrenca:\n" + log);
    if (await fetch(BASE + "/__mesura/registre").then((r) => r.ok, () => false)) return atura;
    await dorm(200);
  }
  await atura();
  throw new Error("El servidor no respon:\n" + log);
}

/** Crea la base local de mesura si no hi és. */
export async function preparaDades(nova = false) {
  if (!nova && existsSync(join(DADES, "fet"))) return;
  rmSync(DADES, { recursive: true, force: true });
  const atura = await servidor();
  // Primer es crea la taula de dispositius i s'hi posa el de prova; amb ell, l'API crea la resta de taules.
  try {
    await api("/cataleg").then((r) => r.text());
    await sql("INSERT INTO devices (token_hash, name, email) VALUES (?, 'Mesura', 'mesura@local')", [createHash("sha256").update(CLAU).digest("hex")]);
    const c = await api("/cataleg");
    if (!c.ok) throw new Error("L'API no crea les taules: " + (await c.text()));
  } finally { await atura(); }
  const d = sqlDades();
  mkdirSync(DADES, { recursive: true });
  writeFileSync(join(DADES, "dades.sql"), d.sql);
  const [cmd, a] = wr(["d1", "execute", "mesura", "--local", "--file", join(DADES, "dades.sql"), "--yes"]);
  const r = spawnSync(cmd, a, { cwd: ARREL, encoding: "utf8" });
  if (r.status) throw new Error(r.stdout + r.stderr);
  writeFileSync(join(DADES, "fet"), String(d.moviments));
}

// ---------- pes ----------
async function pes() {
  const dist = join(ARREL, "dist"), out = {};
  for (const f of ["index.html", "sw.js", ...readdirSync(join(dist, "assets")).map((x) => "assets/" + x)]) {
    const b = readFileSync(join(dist, f));
    out[f.replace(/-[\w-]{8}\./, ".")] = { cru: b.length, gzip: gzipSync(b).length, brotli: brotliCompressSync(b).length };
  }
  const { chromium } = playwright();
  const b = await chromium.launch(), page = await (await b.newContext(MOBIL)).newPage();
  await page.coverage.startJSCoverage(); await page.coverage.startCSSCoverage();
  await page.goto(BASE + "/"); await page.waitForSelector(LLEST); await page.waitForTimeout(1500);
  const us = (e) => {
    const n = e.text.length, m = new Uint8Array(n);
    if (e.ranges) for (const r of e.ranges) m.fill(1, r.start, r.end);
    else for (const f of e.functions) for (const r of f.ranges) m.fill(r.count ? 1 : 0, r.startOffset, r.endOffset);
    return { total: n, usat: m.reduce((s, x) => s + x, 0) };
  };
  const js = (await page.coverage.stopJSCoverage()).filter((e) => /assets/.test(e.url)).map((e) => us({ text: e.source, functions: e.functions }));
  const css = (await page.coverage.stopCSSCoverage()).filter((e) => /assets/.test(e.url)).map(us);
  await b.close();
  const pct = (a) => Math.round(100 * (1 - a.reduce((s, x) => s + x.usat, 0) / a.reduce((s, x) => s + x.total, 0)));
  return { fitxers: out, senseUsarInici: { js: pct(js) + " %", css: pct(css) + " %" } };
}

// ---------- api ----------
/** Viatges a D1 que s'esperen un darrere l'altre (els que van alhora compten com un). */
const enSerie = (cs) => {
  const v = new Map(cs.map((c) => [c.viatge, c])); // un batch és un sol viatge
  let n = 0, fi = -1;
  for (const c of [...v.values()].sort((x, y) => x.fi - y.fi)) if (c.ini >= fi) { n++; fi = c.fi; }
  return n;
};
async function mesuraApi() {
  const mes = new Date().toISOString().slice(0, 7), any = mes.slice(0, 4), out = {}, plans = new Map();
  const nota = async (nom, p) => {
    const r = await api(p); const cos = await r.text();
    const [x] = (await registre()).filter((y) => y.cami === "/api" + p);
    if (!r.ok) throw new Error(nom + ": " + cos);
    out[nom] = { "viatges en sèrie": enSerie(x.consultes), "viatges a D1": x.viatges, consultes: x.consultes.length, "files llegides": x.consultes.reduce((s, c) => s + c.files, 0), "kB": +(x.cru / 1000).toFixed(1), "kB gzip": +(x.bytes / 1000).toFixed(1) };
    for (const c of x.consultes) plans.set(c.sql, Math.max(c.files, plans.get(c.sql) ?? 0));
  };
  await configura({ d1: 5 });
  await nota("cataleg (Worker fred)", "/cataleg");
  for (const [n, p] of [["cataleg", "/cataleg"], ["resum", `/resum?mes=${mes}`], ["moviments del mes", `/moviments?mes=${mes}`], ["moviments (300)", "/moviments"], ["per revisar", "/moviments?revisar=1"], ["cerca", "/moviments?q=mercat"], ["persones", "/persones"], ["compartides", "/compartides"], ["any", `/any?any=${any}`]]) await nota(n, p);
  // Un desat: el mateix moviment, tal com ja està (no canvia res).
  const [t] = await (await api(`/moviments?mes=${mes}&limit=1`)).json();
  await registre();
  await (await api(`/moviments/${t.id}`, { method: "PUT", body: JSON.stringify({ allocations: t.allocations, note: t.note ?? "", reviewed: !!t.reviewed }) })).text();
  const x = (await registre()).find((y) => y.metode === "PUT");
  out["desar un moviment"] = { "viatges en sèrie": enSerie(x.consultes), "viatges a D1": x.viatges, consultes: x.consultes.length, "files llegides": x.consultes.reduce((s, c) => s + c.files, 0), kB: 0, "kB gzip": 0 };
  // Consultes que recorren una taula sencera sense índex.
  const scans = [];
  for (const [s, files] of plans) {
    if (!/^\s*select/i.test(s)) continue;
    const n = (s.match(/\?(?!\d)/g) ?? []).length || Math.max(0, ...[...s.matchAll(/\?(\d)/g)].map((m) => +m[1]));
    const p = await sql("EXPLAIN QUERY PLAN " + s, Array(n).fill("0"));
    const f = p.map((r) => r.detail).filter((d) => /^SCAN/.test(d) && !/USING (COVERING )?INDEX/.test(d));
    if (f.length && files > 500) scans.push({ files, taules: f.join(" + "), sql: s.replace(/\s+/g, " ").trim().slice(0, 110) });
  }
  return { api: out, sensIndex: scans.sort((a, b) => b.files - a.files) };
}

// ---------- navegador ----------
export const MOBIL = { viewport: { width: 440, height: 956 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: "ca-ES", timezoneId: "Europe/Madrid", colorScheme: "light" };
export const LLEST = ".inici .spentbig";
export function playwright() {
  const req = createRequire(import.meta.url);
  for (const p of ["playwright", join(process.env.NODE_PATH || "", "playwright")]) try { return req(p); } catch { /* següent */ }
  throw new Error("Falta Playwright: instal·la'l i posa NODE_PATH cap al seu node_modules");
}
/** Obre un navegador amb aquest User-Agent també al service worker (a Chromium, el del context no hi arriba). */
export const llanca = (nav, ua) => playwright()[nav].launch(nav === "chromium" ? { args: [`--user-agent=${ua}`] } : {});
export const SONDA = (sel) => {
  const m = (window.__m = { util: null, cls: 0, llargues: [], ev: [], lcp: null });
  const mira = () => { if (m.util == null && document.querySelector(sel)) requestAnimationFrame(() => { m.util ??= performance.now(); }); };
  new MutationObserver(mira).observe(document, { childList: true, subtree: true });
  const po = (type, f, o = {}) => { try { new PerformanceObserver((l) => l.getEntries().forEach(f)).observe({ type, buffered: true, ...o }); } catch { /* aquest navegador no en té */ } };
  po("layout-shift", (e) => { if (!e.hadRecentInput) m.cls += e.value; });
  po("longtask", (e) => m.llargues.push(Math.round(e.duration)));
  po("largest-contentful-paint", (e) => { m.lcp = e.startTime; });
  po("event", (e) => { if (e.interactionId) m.ev.push({ n: e.name, d: e.duration }); }, { durationThreshold: 16 });
};
const llegeix = (page) => page.evaluate(() => ({ ...window.__m, fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null }));

async function obrir() {
  // Els dos navegadors alhora: cadascun té la seva xarxa simulada, i el temps és gairebé tot espera.
  const un = async (nav) => {
    const out = [];
    const userAgent = `Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) mesura-${nav}`;
    let b;
    try { b = await llanca(nav, userAgent); } catch { return [{ navegador: nav, nota: "no instal·lat" }]; }
    const mobil = { ...MOBIL, userAgent };
    const una = async (ctx, xarxa, cpu) => {
      const page = await ctx.newPage();
      await page.addInitScript(SONDA, LLEST);
      if (cpu && nav === "chromium") await (await ctx.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: cpu });
      await configura(XARXES[xarxa], nav);
      await page.goto(BASE + "/", { waitUntil: "commit" });
      await page.waitForFunction(() => window.__m?.util != null, null, { timeout: 30000 });
      const m = await llegeix(page);
      // Espera que la xarxa quedi quieta, per comptar tot el que demana en obrir-se.
      let n = -1;
      for (let i = 0; i < 20; i++) { await page.waitForTimeout(Math.max(300, XARXES[xarxa].rtt * 1.3)); const k = (await registre(false, nav)).length; if (k === n) break; n = k; }
      const fi = await llegeix(page), r = await registre(true, nav);
      await page.close();
      return { util: m.util, fcp: fi.fcp, cls: fi.cls, llarga: Math.max(0, ...fi.llargues), tbt: fi.llargues.reduce((s, x) => s + Math.max(0, x - 50), 0), n: r.length, kB: r.reduce((s, x) => s + x.bytes, 0) / 1000 };
    };
    const casos = [["primera vegada", "bona", 0, 3], ["primera vegada", "4G lenta", 4, 1], ["ja instal·lada", "bona", 0, 5], ["ja instal·lada", "4G lenta", 4, 3], ["ja instal·lada", "dolenta", 0, 3]];
    let ctx = null;
    for (const [cas, xarxa, cpu, reps] of casos) {
      const ms = [];
      if (cas !== "primera vegada" && !ctx) {
        // Deixa-la com una app que ja s'ha obert: service worker actiu i dades guardades.
        ctx = await b.newContext(mobil);
        for (let i = 0; i < 3; i++) await una(ctx, "bona", 0);
      }
      for (let i = 0; i < reps; i++) {
        const c = cas === "primera vegada" ? await b.newContext(mobil) : ctx;
        ms.push(await una(c, xarxa, cpu));
        if (c !== ctx) await c.close();
      }
      const k = (f) => mediana(ms.map((x) => x[f]));
      out.push({ navegador: nav, cas, xarxa: xarxa + (cpu && nav === "chromium" ? ` + CPU ÷${cpu}` : ""), "primer contingut": Math.round(k("fcp")), utilitzable: Math.round(k("util")), "feina que bloqueja": k("tbt"), CLS: +k("cls").toFixed(3), peticions: k("n"), kB: Math.round(k("kB")) });
    }
    await b.close();
    return out;
  };
  return { obrir: (await Promise.all(["chromium", "webkit"].map(un))).flat() };
}

async function tocar() {
  const { chromium } = playwright(), b = await chromium.launch(), ctx = await b.newContext(MOBIL), out = {};
  let page = await ctx.newPage();
  await configura(XARXES.bona);
  await page.addInitScript(SONDA, LLEST);
  await page.addInitScript(() => localStorage.setItem("analitzar_vista", JSON.stringify("mes")));
  await page.goto(BASE + "/"); await page.waitForSelector(LLEST); await page.waitForTimeout(2500);
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const toc = async (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  const tap = async (loc) => { const q = await loc.boundingBox(); await toc("touchStart", q.x + q.width / 2, q.y + q.height / 2); await toc("touchEnd"); };
  const buida = () => page.evaluate(() => { window.__m.ev = []; window.__m.cls = 0; window.__m.llargues = []; });
  const inp = async (nom, f) => { await buida(); await f(); await page.waitForTimeout(700); const m = await llegeix(page); (out["resposta als tocs (ms, CPU ÷4)"] ??= {})[nom] = Math.max(0, ...m.ev.map((e) => e.d)); (out["salts del disseny (CLS)"] ??= {})[nom] = +m.cls.toFixed(3); };
  for (const [i, n] of ["Inici", "Revisar", "Analitzar", "Deutes"].entries()) if (i) await inp(`anar a ${n}`, () => tap(page.locator(".tabbar a").nth(i)));
  await inp("tornar a Inici", () => tap(page.locator(".tabbar a").nth(0)));
  await inp("canviar de mes", () => tap(page.locator(".mbars button").nth(2)));
  await inp("obrir el +", () => tap(page.locator(".tabadd")));
  await inp("teclat del +", async () => { for (const k of ["1", "2"]) { await tap(page.locator(".afkeys button", { hasText: k }).first()); await page.waitForTimeout(80); } });
  await page.keyboard.press("Escape"); await page.waitForTimeout(500);
  await page.locator(".mbars button").last().click(); await page.waitForTimeout(500);

  // Gest de canviar de pestanya: durada de cada fotograma mentre el dit es mou.
  const fotos = async (nom, x0, dir) => {
    await page.evaluate(() => { window.__f = []; let u = performance.now(); const t = (n) => { window.__f.push(n - u); u = n; window.__r = requestAnimationFrame(t); }; window.__r = requestAnimationFrame(t); });
    await toc("touchStart", x0, 500);
    for (let i = 1; i <= 25; i++) { await toc("touchMove", x0 + dir * i * 12, 500); await page.waitForTimeout(12); }
    await toc("touchEnd"); await page.waitForTimeout(500);
    const f = await page.evaluate(() => { cancelAnimationFrame(window.__r); return window.__f.slice(1); });
    (out["fluïdesa dels gestos (CPU ÷4)"] ??= {})[nom] = `${Math.round((100 * f.filter((x) => x > 25).length) / f.length)} % de fotogrames perduts, el pitjor ${Math.round(Math.max(...f))} ms`;
  };
  await fotos("Inici → Revisar", 400, -1); await fotos("Revisar → Analitzar", 432, -1); await fotos("Analitzar → Revisar", 8, 1);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });

  // Desar: de tocar el botó a tenir el full tancat.
  const desa = async (boto) => {
    const t = page.evaluate(() => new Promise((ok) => { let t0; addEventListener("pointerdown", () => (t0 = performance.now()), { once: true, capture: true }); const id = setInterval(() => { if (t0 && !document.querySelector(".sheet")) { clearInterval(id); ok(Math.round(performance.now() - t0)); } }, 4); }));
    await page.waitForTimeout(50); await tap(boto); return t;
  };
  const tancat = {};
  for (const x of ["bona", "4G lenta", "dolenta"]) {
    await page.goto(BASE + "/"); await page.waitForSelector(LLEST); await page.waitForTimeout(1500);
    await configura(XARXES[x]);
    await tap(page.locator(".tabadd")); await page.waitForTimeout(500);
    for (const k of ["1", "2"]) await page.locator(".afkeys button", { hasText: k }).first().click();
    const afegir = await desa(page.locator(".afadd"));
    await page.waitForTimeout(XARXES[x].rtt * 4 + 800); await configura();
    await page.goto(BASE + "/analitzar"); await page.waitForTimeout(1200);
    await page.locator("button", { hasText: "Moviments" }).first().click(); await page.waitForTimeout(800);
    await page.locator("li.tx .txmain").nth(3).click(); await page.waitForTimeout(500);
    await configura(XARXES[x]);
    const fitxa = await desa(page.locator(".sheet .sheetaction button"));
    await page.waitForTimeout(XARXES[x].rtt * 4 + 800); await configura();
    tancat[x] = { "afegir (ms)": afegir, "fitxa (ms)": fitxa };
  }
  out["desar: del toc al full tancat"] = tancat;

  // Tornar a primer pla: què es torna a demanar.
  await page.goto(BASE + "/"); await page.waitForSelector(LLEST); await page.waitForTimeout(2500);
  await registre();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await page.waitForTimeout(1500);
  const r = await registre();
  out["tornar a primer pla"] = { peticions: r.length, repetides: r.length - new Set(r.map((x) => x.cami.replace(/\?mes=\d{4}-\d\d$/, (m) => (x.cami.startsWith("/api/resum") ? "" : m)))).size, kB: Math.round(r.reduce((s, x) => s + x.bytes, 0) / 1000) };
  out["guardat al mòbil (kB)"] = await page.evaluate(() => Math.round(Object.entries(localStorage).reduce((s, [k, v]) => s + k.length + v.length, 0) / 1000));
  rmSync(join(DADES, "fet")); // aquesta prova desa moviments: la propera mesura torna a començar amb les dades netes
  await b.close();
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const que = { pes, api: mesuraApi, obrir, tocar }[args[0]];
  if (!que) { console.error("Ús: node scripts/velocitat/mesura.mjs pes|api|obrir|tocar"); process.exit(2); }
  const t = Date.now();
  if (!args.includes("--sense-build")) { const r = spawnSync("npm", ["run", "build"], { cwd: ARREL, encoding: "utf8" }); if (r.status) throw new Error(r.stderr); }
  await preparaDades(args.includes("--dades-noves"));
  const atura = await servidor();
  try {
    const r = await que();
    if (opt("--json")) writeFileSync(opt("--json"), JSON.stringify(r, null, 1));
    for (const [k, v] of Object.entries(r)) { console.log("\n" + k); Array.isArray(v) || (v && typeof v === "object" && Object.values(v).every((x) => x && typeof x === "object")) ? console.table(v) : console.dir(v, { depth: 4 }); }
    console.log(`\n${Math.round((Date.now() - t) / 1000)} s`);
  } finally { await atura(); }
}
