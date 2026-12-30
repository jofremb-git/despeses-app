// Embolcall del Worker real, només per mesurar en local. No canvia el codi de l'app: hi posa al davant una
// xarxa simulada (latència i amplada de banda, també per al service worker, on CDP no arriba), compta els
// viatges a D1 i les files llegides, i permet aturar una escriptura abans o després de desar-la.
// Es controla amb POST /__mesura/config i es llegeix amb GET /__mesura/registre.
import app, { type Env } from "../../src/worker/index";

interface Conf { rtt: number; kbps: number; d1: number; abans: number; despres: number; fora: boolean; dist: string; falta: string; respon: number; respostaEscriure: number }
const ZERO: Conf = { rtt: 0, kbps: 0, d1: 0, abans: 0, despres: 0, fora: false, dist: "", falta: "", respon: 0, respostaEscriure: 0 };
// Cada client (el sufix «mesura-…» del seu User-Agent, que també porta el service worker) té la seva xarxa i el
// seu registre: així Chromium i WebKit es mesuren alhora sense barrejar-se.
interface Client { conf: Conf; registre: Peticio[]; lliure: number }
const clients = new Map<string, Client>();
const client = (qui: string): Client => { let c = clients.get(qui); if (!c) clients.set(qui, (c = { conf: { ...ZERO }, registre: [], lliure: 0 })); return c; };
interface Consulta { sql: string; ms: number; files: number; viatge: number; ini: number; fi: number }
interface Peticio { metode: string; cami: string; estat: number; bytes: number; cru: number; viatges: number; consultes: Consulta[]; ms: number; t: number; sw: boolean }

const dorm = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

/** D1 que apunta cada viatge. Un batch és un sol viatge amb diverses consultes. */
function espia(db: D1Database, d1: number, p: { viatges: number; consultes: Consulta[] }): D1Database {
  const sqlDe = new WeakMap<object, string>();
  const viatge = async <T>(sqls: string[], f: () => Promise<T>): Promise<T> => {
    const v = ++p.viatges;
    const ini = Date.now();
    await dorm(d1 || 1); // mai 0: així es veu quins viatges van alhora i quins en sèrie
    const t = performance.now();
    const r = await f();
    const metes = (Array.isArray(r) ? r : [r]) as { meta?: { rows_read?: number; duration?: number } }[];
    sqls.forEach((sql, i) => p.consultes.push({ sql, viatge: v, ini, fi: Date.now(), ms: metes[i]?.meta?.duration ?? performance.now() - t, files: metes[i]?.meta?.rows_read ?? 0 }));
    return r;
  };
  const embolica = (st: D1PreparedStatement, sql: string): D1PreparedStatement => {
    const x = {
      bind: (...a: unknown[]) => embolica(st.bind(...a), sql),
      all: () => viatge([sql], () => st.all()),
      run: () => viatge([sql], () => st.run()),
      raw: (o: never) => viatge([sql], () => st.raw(o)),
      // first() no dona meta: es fa amb all() per saber les files llegides.
      first: async (col?: string) => {
        const r = await viatge([sql], () => st.all<Record<string, unknown>>());
        const f = r.results[0] ?? null;
        return f && col ? f[col] : f;
      },
      real: st,
    };
    sqlDe.set(x, sql);
    return x as unknown as D1PreparedStatement;
  };
  return {
    prepare: (sql: string) => embolica(db.prepare(sql), sql),
    batch: (xs: D1PreparedStatement[]) => viatge(xs.map((x) => sqlDe.get(x)!), () => db.batch(xs.map((x) => (x as unknown as { real: D1PreparedStatement }).real))),
    exec: (s: string) => viatge([s], () => db.exec(s) as never),
  } as unknown as D1Database;
}

/** Comprimeix com ho faria Cloudflare (aquí gzip; ell fa servir brotli o zstd, que pesen una mica menys). */
async function gzip(b: ArrayBuffer): Promise<ArrayBuffer> {
  return new Response(new Blob([b]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
}

/** Serveix una de les versions preparades per actualitzar.mjs, amb el mateix «si no hi és, l'HTML de l'app» de Cloudflare. */
async function desDe(env: Env, req: Request, dist: string, falta: string): Promise<Response> {
  const { pathname } = new URL(req.url);
  const demana = (p: string) => env.ASSETS.fetch(new Request(`http://x/${dist}${p}`, { headers: req.headers }) as never) as unknown as Promise<Response>;
  const r = falta && pathname.includes(falta) ? null : await demana(pathname);
  return r && r.status !== 404 ? r : demana("/");
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const c = client(url.searchParams.get("qui") ?? /mesura-(\w+)/.exec(req.headers.get("User-Agent") ?? "")?.[1] ?? "");
    if (url.pathname === "/__mesura/config") { Object.assign(c, { conf: { ...ZERO, ...((await req.json()) as Partial<Conf>) }, registre: [], lliure: 0 }); return Response.json(c.conf); }
    if (url.pathname === "/__mesura/registre") { const r = c.registre; if (url.searchParams.has("buida")) c.registre = []; return Response.json(r); }
    if (url.pathname === "/__mesura/sql") {
      const { sql, args } = (await req.json()) as { sql: string; args?: unknown[] };
      return Response.json((await env.DB.prepare(sql).bind(...(args ?? [])).all()).results);
    }
    const { conf } = c, t0 = Date.now();
    const p: Peticio = { metode: req.method, cami: url.pathname + url.search, estat: 0, bytes: 0, cru: 0, viatges: 0, consultes: [], ms: 0, t: t0, sw: !!req.headers.get("Service-Worker") };
    c.registre.push(p);
    await dorm(conf.rtt);
    if (conf.fora) { p.estat = 503; return new Response("fora", { status: 503 }); }
    const api = url.pathname.startsWith("/api/") || url.pathname === "/entrar";
    const escriu = api && req.method !== "GET", forcat = conf.respon || (escriu ? conf.respostaEscriure : 0);
    if (api && forcat) { p.estat = forcat; return Response.json({ error: "Resposta de prova" }, { status: forcat }); }
    if (escriu) await dorm(conf.abans);
    let res: Response;
    const t1 = performance.now();
    if (api) {
      // El dispositiu de prova (dades.mjs) entra amb la seva galeta, com a l'app publicada.
      const h = new Headers(req.headers);
      if (!h.has("Cookie")) h.set("Cookie", "__Host-despeses=mesura-mesura-mesura-mesura-mesura-mesura-0");
      res = await app.fetch(new Request(req, { headers: h }) as never, { ...env, DB: espia(env.DB, conf.d1, p) }, ctx);
    } else if (conf.dist) res = await desDe(env, req, conf.dist, conf.falta);
    else res = await env.ASSETS.fetch(req);
    p.ms = Math.round(performance.now() - t1);
    if (escriu) await dorm(conf.despres);
    p.estat = res.status;
    if (res.status === 304 || res.status === 204 || !res.body) { p.bytes = 200; return res; }
    const cru = await res.arrayBuffer();
    p.cru = cru.byteLength;
    const h = new Headers(res.headers);
    const comprimible = /json|javascript|css|html|svg|manifest|text/.test(h.get("content-type") ?? "") && cru.byteLength > 256;
    const cos = comprimible ? await gzip(cru) : cru;
    if (comprimible) h.set("Content-Encoding", "gzip");
    h.delete("Content-Length");
    p.bytes = cos.byteLength;
    if (conf.kbps) {
      const ara = Date.now();
      c.lliure = Math.max(ara, c.lliure) + (cos.byteLength * 8) / conf.kbps;
      await dorm(c.lliure - ara) // línia compartida entre peticions;
    }
    return new Response(cos, { status: res.status, headers: h, encodeBody: comprimible ? "manual" : "automatic" });
  },
} satisfies ExportedHandler<Env>;
