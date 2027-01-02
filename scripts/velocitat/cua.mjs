// Prova que cap canvi desat no es perd ni s'aplica dues vegades (web/src/cua.ts), matant el navegador de debò.
//   node scripts/velocitat/cua.mjs [--nomes <text>] [--sense-build]        (~50 s)
// Cada cas té el seu navegador amb un perfil al disc: es mata amb SIGKILL (com quan iOS tanca l'app), es torna a
// obrir i es mira a la base què hi ha. A Chromium i a WebKit.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CLAU } from "./dades.mjs";
import { BASE, LLEST, MOBIL, configura, playwright, preparaDades, registre, servidor, sql } from "./mesura.mjs";

const ARREL = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const NOMES = process.argv.includes("--nomes") ? process.argv[process.argv.indexOf("--nomes") + 1] : "";
if (!process.argv.includes("--sense-build")) execFileSync("npx", ["vite", "build", "--logLevel", "error"], { cwd: ARREL, stdio: "inherit" });
await preparaDades();
const atura = await servidor();
const dorm = (ms) => new Promise((r) => setTimeout(r, ms));
const TANDA = Date.now().toString(36);
const files = [];
const fins = async (f, ms = 9000) => { const t = Date.now(); for (;;) { const v = await f(); if (v || Date.now() - t > ms) return v; await dorm(60); } };
const quants = async (nom) => (await sql("SELECT COUNT(*) AS n FROM transactions t JOIN allocations a ON a.tx_id = t.id WHERE t.description = ?", [nom]))[0].n;

/** Un mòbil de prova: perfil propi, xarxa pròpia i manera de matar-lo. */
async function mobil(nav, qui) {
  const dir = mkdtempSync(join(tmpdir(), "cua-")), userAgent = `Mozilla/5.0 (iPhone) mesura-${qui}`;
  let ctx, p;
  const m = {
    qui, xarxa: (c = {}) => configura({ rtt: 20, ...c }, qui),
    async obre(ini) {
      ctx = await playwright()[nav].launchPersistentContext(dir, { ...MOBIL, userAgent, ...(nav === "chromium" ? { args: [`--user-agent=${userAgent}`] } : {}) });
      if (ini) await ctx.addInitScript(ini);
      p = ctx.pages()[0] ?? (await ctx.newPage()); m.p = p; m.ctx = ctx;
      await p.goto(BASE + "/", { waitUntil: "commit" }); await p.waitForSelector(LLEST, { timeout: 15000 });
      return p;
    },
    async mata() { spawnSync("pkill", ["-9", "-f", dir]); await Promise.race([ctx.close().catch(() => {}), dorm(1500)]); await dorm(150); },
    async acaba() { await m.mata(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); },
    /** Omple el + i toca «Afegir»; torna quan el full s'ha tancat (o fals si no es tanca). */
    async afegeix(nom, espera = 4000) {
      await p.locator(".tabadd").click(); await p.locator(".afkeys button").filter({ hasText: /^7$/ }).click();
      await p.locator(".afdesc").fill(nom); await p.locator(".afadd").click();
      return espera ? p.waitForSelector(".sheet", { state: "detached", timeout: espera }).then(() => true, () => false) : null;
    },
    /** Desa un canvi de nota directament per la fitxa d'un moviment, des de Moviments. */
    async nota(text) {
      await p.locator(".sheet textarea, .sheet .field:has(> span:text-is('Nota')) input").first().fill(text);
      await p.locator(".sheet .sheetaction button").click(); await p.waitForSelector(".sheet", { state: "detached" });
    },
    /** Un moviment ja revisat amb aquest nom, i la llista de Moviments oberta. */
    async moviment(nom) {
      const id = LLIURES.shift(); // cada cas, el seu: les proves van alhora sobre la mateixa base
      await sql("UPDATE transactions SET merchant = ?, date = date('now') WHERE id = ?", [nom, id]);
      await sql("UPDATE allocations SET month = strftime('%Y-%m', 'now') WHERE tx_id = ?", [id]); return id; // del mes que s'obre
    },
    async fitxa(nom) {
      if (!(await p.locator("li.tx").count())) { await p.locator(".tabbar a").nth(2).click(); await p.locator("button", { hasText: "Moviments" }).first().click(); }
      const f = p.locator("li.tx .txmain", { hasText: nom }).first(); await f.waitFor(); await dorm(400);
      await f.click(); await p.waitForSelector(".sheet");
      if (!(await p.locator(".sheet .merchant", { hasText: nom }).count())) throw new Error("s'ha obert una altra fitxa");
    },
    enCua: () => p.evaluate(() => new Promise((ok) => { const r = indexedDB.open("despeses-cua"); r.onsuccess = () => { const t = r.result.transaction("ops").objectStore("ops").getAll(); t.onsuccess = () => { ok(t.result.length); r.result.close(); }; }; })),
  };
  return m;
}

const LLIURES = (await sql("SELECT id FROM transactions WHERE reviewed = 1 AND account_id = 10 AND amount < 0 AND id NOT IN (SELECT ref_tx_id FROM allocations WHERE ref_tx_id IS NOT NULL) ORDER BY date DESC, id DESC LIMIT 20")).map((x) => x.id);
let torn = Promise.resolve(); // els casos que canvien quants n'hi ha per revisar van l'un darrere l'altre
const perTorns = (f) => async (...a) => { const abans = torn; let acabat; torn = new Promise((r) => (acabat = r)); await abans; try { return await f(...a); } finally { acabat(); } };
const CASOS = {
  "matar-la just en tancar-se el full, sense xarxa": async (m, nom) => {
    await m.xarxa(); await m.obre(); await m.xarxa({ fora: true });
    if (!(await m.afegeix(nom))) return "el full no s'ha tancat";
    await m.mata(); if (await quants(nom)) return "no hi havia d'arribar"; await m.xarxa(); await m.obre();
    return (await fins(() => quants(nom))) === 1 || "s'ha perdut";
  },
  "matar-la mentre s'envia": async (m, nom) => {
    await m.xarxa(); await m.obre(); await m.xarxa({ abans: 1500 });
    await m.afegeix(nom); await dorm(200); if (await quants(nom)) return "massa d'hora per a la prova"; await m.mata();
    await m.xarxa(); await m.obre(); if (!(await fins(() => quants(nom)))) return "s'ha perdut";
    await dorm(2000); const n = await quants(nom); return n === 1 || `aplicat ${n} cops`;
  },
  "matar-la quan el servidor ja l'ha desat i no ha arribat la resposta": async (m, nom) => {
    await m.xarxa(); await m.obre(); await m.xarxa({ despres: 5000 });
    await m.afegeix(nom); if (!(await fins(() => quants(nom)))) return "no ha arribat";
    if ((await m.enCua()) !== 1) return "la cua s'ha buidat sense resposta"; await m.mata();
    await m.xarxa(); await registre(true, m.qui); await m.obre();
    const post = await fins(async () => (await registre(false, m.qui)).find((x) => x.metode === "POST" && x.estat === 200));
    if (!post) return "no s'ha tornat a enviar";
    const n = await quants(nom); if (n !== 1) return `aplicat ${n} cops`;
    return (await fins(async () => (await m.enCua()) === 0)) || "la cua no s'ha buidat";
  },
  "matar-la en moments a l'atzar": async (m, nom) => {
    await m.xarxa(); await m.obre(); let tancats = 0;
    for (let i = 0; i < 6; i++) {
      await m.xarxa({ rtt: 60, abans: 60, despres: 60 });
      const n = `${nom}-${i}`; let tancat = false;
      m.afegeix(n, 0).then(() => m.p.waitForSelector(".sheet", { state: "detached" })).then(() => { tancat = true; }).catch(() => {});
      await m.p.waitForFunction(() => document.querySelector(".afadd")?.disabled === false && document.querySelector(".afdesc")?.value); await dorm(20 + ((i * 97) % 450));
      const segur = tancat; await m.mata(); await m.xarxa(); await m.obre();
      const c = segur ? await fins(() => quants(n)) : (await dorm(900), await quants(n));
      if (segur) tancats++;
      if (c > 1 || (segur && c !== 1)) return `volta ${i}: full tancat ${segur}, aplicat ${c} cops`;
    }
    return tancats > 0 || "cap volta ha arribat a tancar el full";
  },
  "dos canvis del mateix moviment, en ordre; i surten abans d'enviar-se": async (m, nom) => {
    const id = await m.moviment(nom);
    await m.xarxa(); const p = await m.obre(); await p.locator(".tabbar a").nth(2).click(); await p.locator("button", { hasText: "Moviments" }).first().click();
    const fila = p.locator("li.tx .txmain", { hasText: nom }).first(); await fila.waitFor(); await dorm(500); await m.xarxa({ fora: true });
    await m.fitxa(nom); await m.nota("primera"); await m.fitxa(nom); await m.nota("segona");
    await m.fitxa(nom); const v = await p.locator(".sheet textarea, .sheet .field:has(> span:text-is('Nota')) input").first().inputValue();
    if (v !== "segona") return `en tornar-lo a obrir surt «${v}»`;
    await m.mata(); await m.xarxa(); await m.obre();
    const nota = () => sql("SELECT note FROM transactions WHERE id = ?", [id]).then((r) => r[0].note);
    await fins(async () => (await m.enCua()) === 0); return (await nota()) === "segona" || `ha quedat «${await nota()}»`;
  },
  "Revisar sense xarxa: confirmar, desfer i tornar a confirmar": perTorns(async (m, nom) => {
    const t = await m.moviment(nom); await sql("UPDATE transactions SET reviewed = 0, confidence = 0.5, suggested_by = 'manual', date = date('now', '+1 day') WHERE id = ?", [t]);
    await m.xarxa(); const p = await m.obre(); await p.locator(".tabbar a").nth(1).click(); const c = p.locator(".rcard", { hasText: nom }); await c.waitFor(); await dorm(700);
    const num = async () => Number(await p.locator(".rcount").innerText()), abans = await num(), insignia = async () => Number(await p.locator(".badge").innerText()), ins0 = await insignia();
    await m.xarxa({ fora: true });
    const confirma = async () => { const q = await c.boundingBox(); await p.mouse.move(q.x + 40, q.y + 20); await p.mouse.down(); for (let i = 1; i <= 14; i++) await p.mouse.move(q.x + 40 + i * 20, q.y + 20); await p.mouse.up(); await p.locator(".rdone", { hasText: nom }).waitFor({ timeout: 3000 }); };
    await confirma(); await dorm(100);
    if ((await num()) !== abans - 1 || (await insignia()) !== ins0 - 1) return `el número no baixa: ${await num()} de ${abans}, ${await insignia()} de ${ins0}`;
    // Es toca pel lloc, com un dit: el click() de Playwright desplaça la pantalla per ensenyar el botó.
    await dorm(400); const b = await p.locator(".rdone", { hasText: nom }).locator("button").boundingBox(); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2); await c.waitFor(); await dorm(500); if ((await num()) !== abans) return "en desfer no torna";
    await confirma(); await m.mata();
    // Mentre era a la cua, al servidor la proposta ha canviat: s'ha de desar la que es va confirmar.
    const cat = () => sql("SELECT category_id AS c FROM allocations WHERE tx_id = ?", [t]).then((r) => r[0].c), vista = await cat(); await sql("UPDATE allocations SET category_id = NULL WHERE tx_id = ?", [t]);
    await m.xarxa(); await m.obre(); await fins(async () => (await m.enCua()) === 0);
    if ((await sql("SELECT reviewed FROM transactions WHERE id = ?", [t]))[0].reviewed !== 1) return "no ha quedat revisat";
    return (vista && (await cat()) === vista) || `ha desat una altra categoria: ${await cat()} en lloc de ${vista}`;
  }),
  "el servidor el rebutja: avisa, no es perd i es pot tornar a provar": async (m, nom) => {
    await m.xarxa(); await m.obre(); await m.xarxa({ respostaEscriure: 400 }); await m.afegeix(nom);
    await m.p.locator(".offline", { hasText: "no s'ha desat" }).waitFor({ timeout: 4000 }); await m.mata(); await m.xarxa(); const p = await m.obre();
    await p.locator(".offline", { hasText: "no s'ha desat" }).click(); await p.locator(".cuano", { hasText: nom }).waitFor(); await dorm(400);
    if (await quants(nom)) return "s'ha enviat sol"; await p.locator(".cuano .btn.primary").click();
    if ((await fins(() => quants(nom))) !== 1) return "no s'ha tornat a enviar";
    return p.locator(".offline").waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => "l'avís no marxa");
  },
  "tornar a provar un canvi antic no trepitja el nou sense dir-ho": async (m, nom) => {
    const id = await m.moviment(nom), nota = () => sql("SELECT note FROM transactions WHERE id = ?", [id]).then((r) => r[0].note);
    await m.xarxa(); const p = await m.obre(); await m.xarxa({ respostaEscriure: 400 }); await m.fitxa(nom); await m.nota("vella"); await p.locator(".offline", { hasText: "no s'ha desat" }).waitFor();
    await m.xarxa(); await m.fitxa(nom); await m.nota("nova"); if (!(await fins(async () => (await nota()) === "nova"))) return "la nova no es desa";
    await p.locator("button.offline").click(); await p.locator(".cuano", { hasText: "«vella»" }).waitFor(); await dorm(400); await p.locator(".cuano .btn.primary").click();
    const igual = p.locator(".cuano .btn.primary", { hasText: "Desar-lo igualment" }); await igual.waitFor({ timeout: 4000 }); if ((await nota()) !== "nova") return "l'ha trepitjada";
    await igual.click(); return (await fins(async () => (await nota()) === "vella")) || "no es pot desar igualment";
  },
  "la memòria del mòbil no respon i hi havia un canvi antic: no trepitja el nou": async (m, nom) => {
    const id = await m.moviment(nom), nota = () => sql("SELECT note FROM transactions WHERE id = ?", [id]).then((r) => r[0].note);
    await m.xarxa(); await m.obre(); await m.fitxa(nom); await m.xarxa({ fora: true }); await m.nota("antiga"); await m.mata();
    await m.xarxa(); await m.obre(() => { IDBFactory.prototype.open = () => ({}); }); await m.fitxa(nom); await m.nota("recent"); if ((await nota()) !== "recent") return `la recent no s'ha desat (${id}): ${await nota()} ${JSON.stringify((await registre(false, m.qui)).filter((x) => x.metode !== "GET").map((x) => [x.cami, x.estat]))}`; await m.mata();
    const p = await m.obre(); await p.locator(".offline", { hasText: "no s'ha desat" }).waitFor({ timeout: 6000 }); return (await nota()) === "recent" || "l'antiga l'ha trepitjada";
  },
  "una petició penjada no atura la cua": async (m, nom) => {
    await m.xarxa(); await m.obre(() => { const t = window.setTimeout; window.setTimeout = (f, ms, ...a) => t(f, ms === 20000 ? 1200 : ms, ...a); }); await m.xarxa({ abans: 6000 });
    await m.afegeix(nom); await dorm(300); await m.xarxa(); if (!(await fins(() => quants(nom), 5500))) return "la cua s'ha aturat"; await dorm(3000);
    const n = await quants(nom); return n === 1 || `aplicat ${n} cops`;
  },
  "xarxa encallada: una etiqueta nova ja es pot triar en un altre moviment": async (m, nom) => {
    const [a, b] = [await m.moviment(nom + "a"), await m.moviment(nom + "b")], cat = (await sql("SELECT id FROM categories WHERE tag_label IS NOT NULL AND block = 'despesa' LIMIT 1"))[0].id, tag = "Viatge " + nom;
    await sql("UPDATE allocations SET category_id = ?, type = 'despesa', person_id = NULL, tag = NULL WHERE tx_id IN (?, ?)", [cat, a, b]);
    await m.xarxa(); const p = await m.obre(); await m.fitxa(nom + "a"); await m.xarxa({ abans: 60000 }); await p.locator("#tagfield").fill(tag); await p.locator(".sheet .sheetaction button").click(); await p.waitForSelector(".sheet", { state: "detached" });
    const xip = () => p.locator(".tagchips .pick", { hasText: tag }).waitFor({ timeout: 2000 }).then(() => true, () => false);
    await m.fitxa(nom + "b"); if (!(await xip())) return "no surt mentre s'envia";
    // I no desapareix en cap moment mentre arriba al servidor.
    await p.evaluate((x) => { window.falta = 0; const mira = () => { if (![...document.querySelectorAll(".tagchips .pick")].some((e) => e.textContent === x)) window.falta++; requestAnimationFrame(mira); }; mira(); }, tag);
    await m.xarxa(); await p.evaluate(() => dispatchEvent(new Event("online")));
    if (!(await fins(async () => (await m.enCua()) === 0, 5000))) return "no s'envia"; await dorm(800);
    if (await p.evaluate(() => window.falta)) return "l'etiqueta desapareix un moment";
    await p.locator(".tagchips .pick", { hasText: tag }).click(); await p.locator(".sheet .sheetaction button").click();
    return (await fins(async () => (await sql("SELECT COUNT(*) AS n FROM allocations WHERE tag = ?", [tag]))[0].n === 2)) || "no han quedat tots dos al mateix viatge";
  },
  "xarxa encallada: «Enviar ara» envia de seguida quan torna": async (m, nom) => {
    await m.xarxa(); const p = await m.obre(); await m.xarxa({ abans: 60000 }); await m.afegeix(nom); await p.locator("button.offline").click(); await dorm(400);
    await m.xarxa(); await p.locator(".sheet button", { hasText: "Enviar ara" }).click();
    if (!(await fins(() => quants(nom), 3000))) return "el botó no fa res"; await dorm(500); const n = await quants(nom); return n === 1 || `aplicat ${n} cops`;
  },
  "xarxa encallada: «Enviar ara» diu que ho prova i per què no pot": async (m, nom) => {
    await m.xarxa(); const p = await m.obre(); await m.xarxa({ abans: 60000 }); await m.afegeix(nom); await p.locator("button.offline").click(); await dorm(400);
    await p.locator(".sheet button", { hasText: "Enviar ara" }).click(); const diu = (x, timeout) => p.locator(".sheet", { hasText: x }).waitFor({ timeout }).then(() => true, () => false);
    if (!(await diu("Enviant…", 800))) return "no diu que ho prova"; if (!(await diu("no arriba al servidor", 12000))) return "no diu per què";
    if (process.env.FOTO) await p.screenshot({ path: join(process.env.FOTO, `avis-${m.nav}.png`) });
    return (await m.enCua()) === 1 || "s'ha perdut";
  },
  "una altra finestra adormida no atura «Enviar ara»": async (m, nom) => {
    await m.xarxa(); const p = await m.obre(), p2 = await m.ctx.newPage(); await p2.goto(BASE + "/sw.js"); await p2.evaluate(() => { navigator.locks.request("despeses-cua", () => new Promise(() => {})); });
    await p.bringToFront(); await m.afegeix(nom); await p.locator("button.offline").click(); await dorm(400); await p.locator(".sheet button", { hasText: "Enviar ara" }).click();
    return (await fins(() => quants(nom), 4000)) === 1 || "la cua espera per sempre";
  },
  "confirmar-ne centenars de cop no encalla la cua": perTorns(async (m, nom) => {
    // Prou llarg per passar dels 64 kB que el navegador admet en una petició que sobreviu a la pàgina.
    const { c, n } = (await sql("SELECT (SELECT id FROM accounts WHERE kind = 'banc' LIMIT 1) AS c, (SELECT id FROM categories WHERE block = 'despesa' LIMIT 1) AS n"))[0];
    await sql(`WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < 290) INSERT INTO transactions (account_id, date, amount, merchant, reviewed, confidence, suggested_by) SELECT ?, '2099-01-01', -100 - i, ?, 0, 0.9, 'manual' FROM k`, [c, nom]);
    await sql("INSERT INTO allocations (tx_id, type, category_id, amount, month, tag) SELECT id, 'despesa', ?, amount, '2099-01', 'una etiqueta de quaranta lletres ben bones' FROM transactions WHERE merchant = ?", [n, nom]);
    try {
      await m.xarxa(); const p = await m.obre(); await p.locator(".tabbar a").nth(1).click(); await p.locator("button", { hasText: "Confirmar d'un cop" }).click(); await dorm(300); await m.afegeix(nom + "b");
      const queden = () => sql("SELECT COUNT(*) AS n FROM transactions WHERE merchant = ? AND reviewed = 0", [nom]).then((r) => r[0].n);
      if (!(await fins(async () => (await quants(nom + "b")) === 1))) return "el canvi de darrere no surt"; const q = await queden(); return q === 0 || `${q} sense confirmar`;
    } finally { await sql("DELETE FROM allocations WHERE tx_id IN (SELECT id FROM transactions WHERE merchant = ?)", [nom]); await sql("DELETE FROM transactions WHERE merchant = ?", [nom]); }
  }),
  "la sessió caduca: la cua espera i s'envia en tornar a entrar": async (m, nom) => {
    await m.xarxa(); await m.obre(); await m.xarxa({ respon: 401 }); await m.afegeix(nom, 0);
    await m.p.locator("text=1 canvi per enviar").waitFor({ timeout: 4000 }); if ((await m.enCua()) !== 1) return "s'ha esborrat la cua";
    await m.mata(); await m.xarxa(); await m.obre(); return (await fins(() => quants(nom))) === 1 || "s'ha perdut";
  },
  "servidor caigut o versió antiga: ho torna a provar sol": async (m, nom) => {
    await m.xarxa(); await m.obre(); await m.xarxa({ respostaEscriure: 503 }); await m.afegeix(nom); await m.p.locator(".offline", { hasText: "1 canvi per enviar" }).waitFor({ timeout: 5000 });
    await m.xarxa({ respostaEscriure: 426 }); await dorm(3200); await m.xarxa();
    return (await fins(() => quants(nom), 14000)) === 1 || "no s'ha enviat";
  },
  "dues finestres alhora": async (m, nom) => {
    await m.xarxa(); await m.obre(); await m.xarxa({ fora: true }); for (const i of [1, 2, 3]) await m.afegeix(`${nom}-${i}`);
    await m.xarxa(); const p2 = await m.ctx.newPage(); await Promise.all([p2.goto(BASE + "/"), m.p.reload()]);
    await fins(async () => (await quants(`${nom}-3`)) === 1); await dorm(500);
    const n = await Promise.all([1, 2, 3].map((i) => quants(`${nom}-${i}`))); if (n.join() !== "1,1,1") return "aplicats " + n;
    const ids = await sql("SELECT description AS d FROM transactions WHERE description LIKE ? ORDER BY id", [nom + "-%"]); return ids.map((x) => x.d.slice(-1)).join() === "1,2,3" || "ordre girat";
  },
  "si el mòbil no pot escriure, desa com abans i no enganya": async (m, nom) => {
    await m.xarxa(); const p = await m.obre(() => { IDBFactory.prototype.open = () => { throw new DOMException("ple", "QuotaExceededError"); }; });
    if (!(await m.afegeix(nom)) || (await quants(nom)) !== 1) return "amb xarxa no desa";
    await m.xarxa({ respostaEscriure: 503 }); if (await m.afegeix(nom + "b", 1500)) return "ha tancat el full sense haver desat res";
    await m.xarxa(); await p.locator(".afadd").click(); await p.waitForSelector(".sheet", { state: "detached" }); return (await quants(nom + "b")) === 1 || "no ha desat al segon intent";
  },
};

/** El mateix canvi enviat vuit cops alhora, a cada adreça que fa servir la cua. */
async function servidorUnCop() {
  const crida = (metode, cami, cos, op) => fetch(BASE + "/api" + cami, { method: metode, headers: { Cookie: `__Host-despeses=${CLAU}`, "Content-Type": "application/json", "X-Despeses-Op": op, "X-Despeses-Fet": String(Date.now() + (metode === "DELETE" ? 60_000 : 0)) }, body: cos && JSON.stringify(cos) }).then(async (r) => [r.status, await r.json()]);
  const nom = `op-${TANDA}`, op = () => crypto.randomUUID(), vuit = (f) => Promise.all(Array.from({ length: 8 }, f));
  const manual = (await sql("SELECT id FROM accounts WHERE kind = 'manual' LIMIT 1"))[0].id, cat = (await sql("SELECT id FROM categories WHERE block = 'despesa' LIMIT 1"))[0].id;
  const nou = { account_id: manual, date: "2026-01-05", amount: 500, description: nom, type: "despesa", category_id: cat };
  const a = op(), r = await vuit(() => crida("POST", "/moviments", nou, a));
  const prova = (n, ok, d) => files.push(["servidor", n, ok ? "bé" : "FALLA", ok ? "" : JSON.stringify(d)]);
  prova("afegir, 8 cops alhora", r.every((x) => x[0] === 200 && x[1].ok) && (await quants(nom)) === 1, [r, await quants(nom)]);
  const id = (await sql("SELECT id FROM transactions WHERE description = ?", [nom]))[0].id, v = op(), n = op(), e = op(), c = op();
  await crida("PUT", `/moviments/${id}`, { note: "vella" }, v); await crida("PUT", `/moviments/${id}`, { note: "nova" }, n); await crida("PUT", `/moviments/${id}`, { note: "vella" }, v);
  const nota = (await sql("SELECT note FROM transactions WHERE id = ?", [id]))[0].note; prova("un canvi vell repetit no trepitja el nou", nota === "nova", nota);
  await crida("POST", "/revisar/confirmar", { ids: [id] }, c); await sql("UPDATE transactions SET reviewed = 0 WHERE id = ?", [id]); const rc = await crida("POST", "/revisar/confirmar", { ids: [id] }, c);
  prova("confirmar repetit", rc[1].repetit && (await sql("SELECT reviewed FROM transactions WHERE id = ?", [id]))[0].reviewed === 0, rc);
  // Ordre: un canvi fet abans no en trepitja un de fet després, encara que arribi més tard.
  const quan = (metode, cami, cos, fet) => fetch(BASE + "/api" + cami, { method: metode, headers: { Cookie: `__Host-despeses=${CLAU}`, "Content-Type": "application/json", "X-Despeses-Op": op(), "X-Despeses-Fet": String(fet) }, body: JSON.stringify(cos) }).then(async (r) => [r.status, await r.json()]);
  const ara = Date.now() + 1000, al = [{ type: "despesa", category_id: cat, person_id: null, amount: -500, month: "2026-01" }];
  const o = [await quan("PUT", `/moviments/${id}`, { note: "després" }, ara), await quan("PUT", `/moviments/${id}`, { note: "abans" }, ara - 500), await quan("POST", "/revisar/confirmar", { ids: [id], vist: [{ id, allocations: al }] }, ara - 400), await quan("POST", "/revisar/confirmar", { ids: [id], vist: [{ id, allocations: [{ ...al[0], amount: -1 }] }] }, ara + 5), await quan("POST", "/revisar/confirmar", { ids: [id], vist: [{ id, allocations: al }] }, ara + 9)];
  prova("un canvi d'abans que arriba tard no trepitja el de després", o[0][0] === 200 && o[1][0] === 409 && o[2][1].saltats?.[0] === id && o[3][1].saltats?.[0] === id && o[4][1].n === 1, o);
  const [{ creat }] = await sql("INSERT INTO transactions (account_id, date, amount, merchant) VALUES (?, '2026-01-05', -500, 'nou') RETURNING id AS creat", [manual]), reu = await quan("PUT", `/moviments/${creat}`, { note: "d'un altre" }, Date.now() - 3600_000 * 24);
  const cv = op(), dos = () => fetch(BASE + "/api/revisar/confirmar", { method: "POST", headers: { Cookie: `__Host-despeses=${CLAU}`, "Content-Type": "application/json", "X-Despeses-Op": cv, "X-Despeses-Fet": String(Date.now() - 3600_000) }, body: JSON.stringify({ ids: [creat], vist: [{ id: creat, allocations: al }] }) }).then((r) => r.json()), d2 = [await dos(), await dos()];
  prova("confirmar: tampoc, i ho torna a dir si la resposta es perd", d2.every((x) => x.saltats?.[0] === creat) && d2[1].repetit, d2);
  prova("un canvi d'un moviment esborrat no va a parar a un de nou amb el mateix número", reu[0] === 404, reu);
  const rd = [await crida("DELETE", `/moviments/${id}`, null, e), await crida("DELETE", `/moviments/${id}`, null, e), await crida("DELETE", `/moviments/${id}`, null, op())];
  // El servidor recalcula propostes en segon pla: no pot desfer el que confirmes mentrestant.
  const pend = (await sql("SELECT id FROM transactions WHERE reviewed = 0 AND COALESCE(suggested_by, '') != 'manual' ORDER BY id LIMIT 6")).map((x) => x.id); let perduts = 0;
  await configura({ d1: 60 }); // la latència de D1 és la que obre la finestra
  for (let i = 8; i < 22; i++) {
    await sql("UPDATE transactions SET reviewed = 0, confidence = 0.11, suggested_by = 'cap' WHERE id IN (SELECT value FROM json_each(?))", [JSON.stringify(pend)]);
    const re = fetch(BASE + "/api/reprocessar", { method: "POST", headers: { Cookie: `__Host-despeses=${CLAU}` } }); await dorm(i * 15);
    await Promise.all([re, crida("POST", "/revisar/confirmar", { ids: pend }, op())]);
    perduts += (await sql("SELECT COUNT(*) AS n FROM transactions WHERE reviewed = 0 AND id IN (SELECT value FROM json_each(?))", [JSON.stringify(pend)]))[0].n;
  }
  await configura();
  await sql("UPDATE transactions SET reviewed = 0 WHERE id IN (SELECT value FROM json_each(?))", [JSON.stringify(pend)]);
  prova("recalcular propostes no desfà el que confirmes alhora", !perduts, `${perduts} tornats a pendent`);
  prova("esborrar repetit va bé; un altre esborrat, no", rd.map((x) => x[0]).join() === "200,200,404", rd);
  const dol = op(), r1 = await crida("POST", "/moviments", { ...nou, type: "res" }, dol), r2 = await crida("POST", "/moviments", { ...nou, description: nom + "x" }, dol);
  prova("un canvi rebutjat no queda marcat com a fet", r1[0] === 400 && r2[0] === 200 && (await quants(nom + "x")) === 1, [r1, r2]);
  const s = await fetch(BASE + "/api/moviments", { method: "POST", headers: { Cookie: "__Host-despeses=no", "X-Despeses-Op": a, "Content-Type": "application/json" }, body: "{}" }); prova("sense entrar, 401 encara que el canvi ja hi sigui", s.status === 401, s.status);
}

try {
  if (!NOMES) await servidorUnCop();
  const feina = Object.entries(CASOS).filter(([n]) => n.includes(NOMES)).flatMap(([n, f], i) => ["chromium", "webkit"].map((nav) => ({ n, f, nav, qui: `cua${nav[0]}${i}` })));
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let x; (x = feina.shift()); ) {
      const m = await mobil(x.nav, x.qui); m.nav = x.nav; let r;
      try { r = await x.f(m, `${x.qui}-${TANDA}`); } catch (e) { if (process.env.FOTO) await m.p.screenshot({ path: join(process.env.FOTO, x.qui + ".png") }).catch(() => {}); r = String(e).split("\n").slice(0, 3).join(" "); }
      files.push([x.nav, x.n, r === true ? "bé" : "FALLA", r === true ? "" : String(r)]); await m.acaba().catch(() => {});
    }
  }));
} finally { await atura(); }
rmSync(join(ARREL, ".wrangler/velocitat/fet"), { force: true }); // la propera mesura, amb dades noves
console.table(files.sort().map(([on, prova, resultat, detall]) => ({ on, prova, resultat, detall })));
process.exitCode = files.some((f) => f[2] !== "bé") ? 1 : 0;
