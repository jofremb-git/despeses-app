// Service worker: l'app s'obre des de la còpia desada al mòbil, sense esperar la xarxa.
//
// Cada versió té la seva còpia sencera (l'HTML i tots els seus fitxers): es baixa de cop en segon pla i, si en falta
// un, no s'instal·la i es torna a provar després. Mai no es barregen fitxers de dues versions.
// Quan una versió nova ja és aquí, es queda esperant: qui decideix el moment de canviar és web/src/versio.ts.
// L'API i el login no passen mai per aquí, tret de les icones dels bancs (/api/icona/…). VERSIO i FITXERS els omple vite.config.ts en construir.
const VERSIO = "__VERSIO__";
const FITXERS = ["__FITXERS__"];
const CACHE = "despeses-" + VERSIO;

const esHtml = (r) => (r.headers.get("content-type") || "").includes("text/html");
const ambHash = (u) => u.startsWith("/assets/");

/** Baixa el que falti d'aquesta versió i comprova que és el que toca. */
async function baixa() {
  const c = await caches.open(CACHE);
  await Promise.all(["/", ...FITXERS].map(async (u) => {
    if (await c.match(u)) return;
    // Un fitxer amb hash que no ha canviat ja és a la còpia anterior: no cal tornar-lo a baixar.
    let r = ambHash(u) ? await caches.match(u) : undefined;
    if (!r || esHtml(r)) r = await fetch(u, { cache: ambHash(u) ? "no-cache" : "reload" });
    if (!r.ok || r.redirected) throw new Error("No s'ha pogut baixar " + u);
    // Un fitxer que ja no existeix torna l'HTML de l'app amb un 200: això no és el fitxer.
    if (u === "/" ? !(await r.clone().text()).includes(`content="${VERSIO}"`) : esHtml(r)) throw new Error("No és d'aquesta versió: " + u);
    await c.put(u, r);
  }));
}

self.addEventListener("install", (e) => e.waitUntil(baixa()));

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    // Es conserva la còpia anterior: una finestra que encara la fa servir hi trobarà els seus fitxers.
    // Amb més d'una finestra no se n'esborra cap: podrien ser de versions diferents. Ja es farà el proper cop.
    const finestres = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).length;
    const altres = (await caches.keys()).filter((k) => k.startsWith("despeses-") && k !== CACHE);
    if (finestres < 2) await Promise.all(altres.slice(0, -1).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (e) => {
  if (e.data === "activa") self.skipWaiting();
  if (e.data === "versio") e.ports[0]?.postMessage(VERSIO);
  // Només diu que és a punt si la seva còpia és sencera.
  if (e.data === "a punt") e.waitUntil((async () => {
    const n = (await (await caches.open(CACHE)).keys()).length;
    e.ports[0]?.postMessage(n === FITXERS.length + 1 ? VERSIO : null);
  })());
});

/**
 * Quina còpia s'obre. Si n'hi ha una de nova a punt i cap altra finestra oberta, ja la nova: a WebKit la versió que
 * espera no s'activa sola en tancar l'app (la pàgina, en veure que és la seva, l'activa sense recarregar).
 */
async function quina() {
  // A WebKit, aquí l'estat pot arribar endarrerit (diu «installing» quan ja espera): per això es pregunta a la mateixa versió nova.
  const w = self.registration.waiting || self.registration.installing;
  if (!w || (await self.clients.matchAll({ type: "window" })).length) return CACHE;
  const v = await new Promise((ok) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = (m) => ok(m.data);
    setTimeout(() => ok(null), 250);
    w.postMessage("a punt", [ch.port2]);
  });
  return v ? "despeses-" + v : CACHE;
}

async function obre(e) {
  const hit = (await (await caches.open(await quina())).match("/")) || (await (await caches.open(CACHE)).match("/"));
  if (hit) return hit;
  // El sistema ha buidat la còpia: aquest cop per la xarxa, i es torna a desar.
  e.waitUntil(baixa().catch(() => {}));
  return fetch(e.request).catch(async () => (await caches.match("/")) || Response.error());
}

async function fitxer(req) {
  const o = { ignoreVary: true };
  const hit = (await (await caches.open(CACHE)).match(req, o)) || (await caches.match(req, o));
  if (hit && !(esHtml(hit) && ambHash(new URL(req.url).pathname))) return hit;
  const r = await fetch(req);
  return ambHash(new URL(req.url).pathname) && esHtml(r) ? Response.error() : r;
}

/** Icones dels bancs: un cop baixades queden al mòbil, també sense connexió i entre versions. */
async function icona(req) {
  const p = new URL(req.url).pathname, c = await caches.open("icones");
  const hit = await c.match(p);
  if (hit) return hit;
  // Les versions d'abans les portaven dins de l'app, a /bancs/: qui ja les té no les ha de tornar a baixar.
  const vella = await caches.match(p.replace("/api/icona/", "/bancs/") + ".png");
  const r = vella && !esHtml(vella) ? vella : await fetch(req);
  if (r.ok && (r.headers.get("content-type") || "").startsWith("image/")) await c.put(p, r.clone()).catch(() => {});
  return r;
}

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url), p = url.pathname;
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (p.startsWith("/api/icona/")) { e.respondWith(icona(e.request)); return; }
  if (/^\/(api|cdn-cgi)\//.test(p) || p === "/entrar" || p === "/sw.js") return;
  if (e.request.mode === "navigate") { if (!/\.\w+$/.test(p)) e.respondWith(obre(e)); return; }
  e.respondWith(fitxer(e.request));
});
