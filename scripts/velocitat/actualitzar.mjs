// Prova que una versió nova de l'app arriba sola, sense parpelleigs ni quedar-se encallat en una de vella.
//   node scripts/velocitat/actualitzar.mjs [--des-de <dist d'una altra versió>]        (~40 s)
// Construeix dues versions (A i B, que només canvia un text) i les publica l'una rere l'altra al servidor de mesura,
// a Chromium i a WebKit. Amb --des-de prova també el pas des d'aquell dist/ (p. ex. el del service worker antic).
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { BASE, LLEST, MOBIL, configura, llanca, preparaDades, servidor } from "./mesura.mjs";

const ARREL = resolve(dirname(fileURLToPath(import.meta.url)), "../.."), DIR = join(ARREL, ".wrangler/versions");
const i = process.argv.indexOf("--des-de"), VELLA = i > 0 ? resolve(process.argv[i + 1]) : null;
const versio = async (nom) => build({
  configFile: join(ARREL, "vite.config.ts"), root: join(ARREL, "web"), logLevel: "error",
  plugins: [{ name: "prova", enforce: "pre", transform: (c, id) => (id.endsWith("main.tsx")
    // La versió X falla en pintar: ha de poder arribar igualment la que ho arregla.
    ? c.replace('label: msg("Deutes")', `label: "Deutes ${nom}"`).replace("function Root() {", nom === "X" ? 'function Root(): any { throw new Error("versió espatllada");' : "$&") : null) }],
  build: { outDir: join(DIR, nom), emptyOutDir: true },
});

rmSync(DIR, { recursive: true, force: true }); mkdirSync(DIR, { recursive: true });
for (const v of ["A", "B", "X"]) await versio(v);
if (VELLA) cpSync(VELLA, join(DIR, "V"), { recursive: true });
await preparaDades();
const atura = await servidor(DIR), files = [];

const NOMES = process.argv.includes("--nomes") ? process.argv[process.argv.indexOf("--nomes") + 1] : "";
async function proves(nav) {
  const b = await llanca(nav, `Mozilla/5.0 (iPhone) mesura-v${nav}`);
  const publica = (dist, o = {}) => configura({ rtt: 30, dist, ...o }, "v" + nav);
  const nou = async () => b.newContext({ ...MOBIL, userAgent: `Mozilla/5.0 (iPhone) mesura-v${nav}` });
  const obre = async (ctx) => {
    const p = await ctx.newPage(); p.navs = 0;
    p.on("framenavigated", (f) => { if (f === p.mainFrame()) p.navs++; });
    p.on("pageerror", (e) => files.push([nav, "error a la pàgina", "FALLA", String(e)]));
    await p.goto(BASE + "/", { waitUntil: "commit" }); await p.waitForSelector(LLEST, { timeout: 8000 });
    return p;
  };
  const quina = (p) => p.locator(".tabbar a").nth(3).innerText().then((t) => t.replace("Deutes", "").trim() || "V").catch(() => "?");
  const espera = async (p, v, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if ((await quina(p)) === v) return true; await p.waitForTimeout(50); } return false; };
  const aPunt = (p) => p.waitForFunction(async () => { const r = await navigator.serviceWorker.getRegistration(); return navigator.serviceWorker.controller && !r.installing && !r.waiting; }, null, { timeout: 8000 });
  const enEspera = (p) => p.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting, null, { timeout: 8000 });
  const amaga = (p, si) => p.evaluate((si) => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (si ? "hidden" : "visible") }); document.dispatchEvent(new Event("visibilitychange")); }, si);
  const toca = (p) => p.locator(".spentbig").first().click();
  const cas = async (nom, f) => {
    if (!nom.includes(NOMES)) return;
    const ctx = await nou();
    try { const r = await f(ctx); files.push([nav, nom, r === true ? "bé" : "FALLA", r === true ? "" : String(r)]); }
    catch (e) { files.push([nav, nom, "FALLA", String(e).split("\n")[0]]); }
    await ctx.close();
  };
  const ambA = async (ctx) => { await publica("A"); const p = await obre(ctx); await aPunt(p); await p.waitForTimeout(700); await p.close(); }; // que acabi de mirar si hi ha versió nova

  if (VELLA) await cas("des de la versió de --des-de", async (ctx) => {
    await publica("V"); let p = await obre(ctx); await p.waitForFunction(() => navigator.serviceWorker.controller); await p.close();
    p = await obre(ctx); if ((await quina(p)) !== "V") return "no arrenca amb la vella"; await p.close();
    await publica("A"); p = await obre(ctx);
    // Amb un service worker que mirava primer la xarxa ja surt la nova; amb un com el d'ara, al cap d'un moment.
    const directa = (await quina(p)) === "A";
    if (!directa && !(await espera(p, "A"))) return "la nova no arriba";
    await aPunt(p); await p.waitForTimeout(500);
    if (directa && p.navs !== 1) return `s'ha recarregat ${p.navs - 1} cops sense caldre`;
    await p.close(); await publica("A", { fora: true }); p = await obre(ctx);
    return (await quina(p)) === "A" || "sense xarxa no obre la nova";
  });
  await cas("sense tocar res: canvia sola i sense parpelleig", async (ctx) => {
    await ambA(ctx); await publica("B", { rtt: 250 });
    const p = await ctx.newPage(); let navs = 0; p.on("framenavigated", () => navs++);
    // Fotogrames de debò (Chromium): cap no pot sortir buit entre la versió vella i la nova.
    const fotos = []; let cdp;
    await p.goto(BASE + "/", { waitUntil: "commit" }); await p.waitForSelector(LLEST);
    const abans = await quina(p);
    if (nav === "chromium") {
      cdp = await ctx.newCDPSession(p);
      cdp.on("Page.screencastFrame", (f) => { fotos.push(f.data.length); cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
      await cdp.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
    }
    if (!(await espera(p, "B"))) return `segueix a ${await quina(p)}`;
    await p.waitForTimeout(600);
    if (abans !== "A") return "la primera imatge no ha sortit de la còpia: " + abans;
    if (navs !== 2) return `${navs} càrregues`;
    if (nav === "chromium" && fotos.length < 2) return "no s'han vist els fotogrames del canvi";
    if (fotos.length && Math.min(...fotos) < Math.max(...fotos) * 0.6) return "fotograma buit: " + fotos.join(",");
    return true;
  });
  await cas("si has tocat: espera, i canvia en passar a segon pla", async (ctx) => {
    await ambA(ctx); await publica("B", { rtt: 300 }); const p = await obre(ctx); await toca(p); await enEspera(p); await p.waitForTimeout(500);
    if ((await quina(p)) !== "A") return "ha canviat mentre es feia servir";
    await amaga(p, true);
    return (await espera(p, "B")) || "no ha canviat en amagar-la";
  });
  await cas("amb un full obert no canvia; en tornar-la a obrir, sí", async (ctx) => {
    await ambA(ctx); await publica("B", { rtt: 300 }); let p = await obre(ctx); await p.locator(".tabadd").click(); await p.waitForSelector(".sheet"); await enEspera(p);
    await amaga(p, true); await p.waitForTimeout(500); await amaga(p, false);
    if (!(await p.locator(".sheet").count()) || p.navs !== 1) return "s'ha recarregat amb el full obert";
    await p.close(); await new Promise((r) => setTimeout(r, 1500)); await publica("B", { fora: true }); p = await obre(ctx);
    if ((await quina(p)) !== "B") return "s'obre amb la vella: " + (await quina(p)) + (await p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return [!!r.waiting, r.active.state, (await caches.keys()).length, document.querySelector('meta[name=versio]').content].join(); }));
    await p.waitForTimeout(500); return (await quina(p)) === "B" && p.navs === 1 || `${p.navs} càrregues`;
  });
  await cas("amb text a mitges no canvia", async (ctx) => {
    await ambA(ctx); await publica("B", { rtt: 300 }); const p = await obre(ctx); await p.locator(".tabbar a").nth(2).click(); await p.locator("button", { hasText: "Moviments" }).first().click();
    await p.locator('input[type="search"]').fill("mer"); await enEspera(p); await amaga(p, true); await p.waitForTimeout(500);
    if ((await quina(p)) !== "A") return "s'ha perdut el text";
    await p.locator('input[type="search"]').fill(""); await amaga(p, true);
    return (await espera(p, "B")) || "no ha canviat després";
  });
  const revisar = async (p) => { await p.locator(".tabbar a").nth(1).click(); await p.locator(".rcard .ravatar").first().waitFor(); await p.waitForTimeout(400); };
  await cas("amb un «Desfer» a la vista no canvia; en una altra pestanya, sí", async (ctx) => {
    await ambA(ctx); await publica("B", { rtt: 300 }); const p = await obre(ctx); await revisar(p);
    await p.locator(".rcard .ravatar").first().click(); await enEspera(p);
    await amaga(p, true); await p.waitForTimeout(500); if ((await quina(p)) !== "A") return "s'ha perdut la persona triada";
    await amaga(p, false); await p.locator(".rcard[data-ocupat] .rprop").first().waitFor();
    const c = await p.locator(".rcard[data-ocupat]").first().boundingBox();
    await p.mouse.move(c.x + 60, c.y + 20); await p.mouse.down(); for (let i = 1; i <= 12; i++) await p.mouse.move(c.x + 60 + i * 20, c.y + 20); await p.mouse.up();
    if (!(await p.locator(".rdone").first().waitFor({ timeout: 3000 }).then(() => true, () => false))) {
      await p.locator(".rcard[data-ocupat] .rprop").first().click(); await p.locator(".sheet .btn.primary, .sheet .link.strong").first().click(); await p.locator(".rdone").first().waitFor({ timeout: 3000 });
    }
    await p.waitForTimeout(800); await amaga(p, true); await p.waitForTimeout(500); if ((await quina(p)) !== "A") return "s'ha perdut el «Desfer»";
    await amaga(p, false); await p.locator(".tabbar a").nth(0).click(); await p.waitForTimeout(500); await amaga(p, true);
    return (await espera(p, "B")) || "no ha canviat des d'una altra pestanya";
  });
  await cas("una versió espatllada troba la que ho arregla", async (ctx) => {
    await publica("X"); let p = await ctx.newPage(); await p.goto(BASE + "/"); await aPunt(p); await p.waitForTimeout(700); await p.close();
    await publica("B"); p = await ctx.newPage(); await p.goto(BASE + "/"); return (await espera(p, "B", 8000)) || "s'ha quedat a l'espatllada";
  });
  await cas("si l'API ja no entén la versió vella (426), en busca la nova", async (ctx) => {
    await ambA(ctx); const p = await obre(ctx); await p.waitForTimeout(700); await toca(p);
    await publica("B", { respon: 426 }); const abans = p.navs; await p.evaluate(() => dispatchEvent(new Event("online"))); await enEspera(p);
    await publica("B"); await amaga(p, true); return ((await espera(p, "B")) && p.navs === abans + 1) || "no l'ha buscat";
  });
  await cas("dues finestres: la vella encara troba els seus fitxers", async (ctx) => {
    await ambA(ctx); const p1 = await obre(ctx); await p1.locator(".tabadd").click(); await p1.waitForSelector(".sheet");
    const xlsx = await p1.evaluate(async () => (await (await caches.open((await caches.keys())[0])).keys()).map((r) => new URL(r.url).pathname).find((x) => /assets\/index.*js/.test(x)));
    await publica("B"); const p2 = await obre(ctx); if (!(await espera(p2, "B"))) return "la segona no canvia";
    const r = await p1.evaluate(async (u) => { const x = await fetch(u); const y = await fetch("/assets/no-hi-es-12345678.js").then((z) => z.status, () => "error"); return [x.headers.get("content-type"), y]; }, xlsx);
    if (!/javascript/.test(r[0])) return "el fitxer vell torna " + r[0];
    if (r[1] !== "error") return "un fitxer que no existeix torna " + r[1];
    return p1.navs === 1 || "la primera s'ha recarregat amb el full obert";
  });
  await cas("desplegament a mitges: es queda a la vella i després s'actualitza", async (ctx) => {
    await ambA(ctx); await publica("B", { falta: "/assets/index" }); let p = await obre(ctx); await p.waitForTimeout(1500);
    if ((await quina(p)) !== "A") return "ha posat una versió incompleta";
    await publica("B"); await amaga(p, true); await amaga(p, false);
    return (await espera(p, "B")) || "no s'ha recuperat";
  });
  await cas("còpia esborrada pel sistema: obre per la xarxa i es refà", async (ctx) => {
    await ambA(ctx); let p = await obre(ctx); await p.evaluate(async () => Promise.all((await caches.keys()).map((k) => caches.delete(k)))); await p.close();
    p = await obre(ctx); await p.waitForTimeout(1500); await p.close(); await publica("A", { fora: true }); p = await obre(ctx);
    return (await quina(p)) === "A" || "no";
  });
  await b.close();
}
try { await Promise.all(["chromium", "webkit"].map(proves)); } finally { await atura(); }
console.table(files.sort().map(([navegador, prova, resultat, detall]) => ({ navegador, prova, resultat, detall })));
process.exitCode = files.some((f) => f[2] !== "bé") ? 1 : 0;
