// Dades de l'API amb memòria cau, perquè l'app respongui a l'instant com una app nativa:
// - en canviar de pestanya es mostra el que ja hi havia i es refresca per sota;
// - en obrir l'app en fred es pinten les últimes dades guardades al mòbil mentre arriben les noves;
// - en canviar de mes o de filtre es manté la llista anterior (atenuada) en lloc d'un spinner.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { api, type Tx } from "./api";
import { onCua, pendents } from "./cua";
import { applyOps, type Op } from "./cua-vista";

const mem = new Map<string, unknown>();
const KEY = "cau:";
// Només es guarden al mòbil les respostes que pesen poc (les pantalles principals).
const MAX_STORED = 200_000;

export function peek<T>(path: string): T | undefined {
  if (mem.has(path)) return mem.get(path) as T;
  try {
    const s = localStorage.getItem(KEY + path);
    if (s) { const v = JSON.parse(s) as T; mem.set(path, v); return v; }
  } catch { /* sense memòria */ }
  return undefined;
}

export function put(path: string, v: unknown) {
  mem.set(path, v);
  try {
    const s = JSON.stringify(v);
    if (s.length < MAX_STORED) localStorage.setItem(KEY + path, s);
  } catch { /* plena o privada: només memòria */ }
}

export function clearCache() {
  mem.clear();
  try { Object.keys(localStorage).filter((k) => k.startsWith(KEY)).forEach((k) => localStorage.removeItem(k)); } catch { /* res */ }
}

/** Canvis de la cua (cua.ts) que el servidor ja ha desat: una resposta demanada abans encara pot portar el valor antic. */
let saved: { op: Op; at: number }[] = [];
const REVISAR = "/moviments?revisar=1";

/** El servidor ha desat un canvi: el que hi ha guardat al mòbil ja el reflecteix, sense esperar la resposta nova. */
export function applySaved(op: Op) {
  const now = performance.now();
  saved = [...saved.filter((s) => now - s.at < 300_000), { op, at: now }];
  const stored = (() => { try { return Object.keys(localStorage).filter((k) => k.startsWith(KEY)).map((k) => k.slice(KEY.length)); } catch { return []; } })();
  const paths = [...new Set([...mem.keys(), ...stored])];
  const before = peek<Tx[]>(REVISAR)?.length ?? 0;
  for (const p of paths) if (p.startsWith("/moviments") || p === "/cataleg") { const v = peek(p), n = applyOps(p, v, [op]); if (n !== v) put(p, n); }
  const less = before - (peek<Tx[]>(REVISAR)?.length ?? 0);
  if (less) for (const p of paths) if (p.startsWith("/resum")) { const v = peek<{ pending: number }>(p); if (v) put(p, { ...v, pending: Math.max(0, v.pending - less) }); }
}

/** Demana una resposta i hi posa els canvis que s'han desat mentre venia. */
export async function fetchFresh<T>(path: string): Promise<T> {
  const since = performance.now();
  const v = await api<T>(path);
  return applyOps(path, v, saved.filter((s) => s.at > since).map((s) => s.op));
}

const inflight = new Map<string, { p: Promise<unknown>; since: number }>();
export function fetchCached<T>(path: string): Promise<T> {
  const now = inflight.get(path);
  // Si ja s'està demanant, s'aprofita; tret que des de llavors s'hagi desat un canvi: aquella resposta ja és vella.
  if (now && !saved.some((s) => s.at > now.since)) return now.p as Promise<T>;
  const e = { since: performance.now(), p: null as unknown as Promise<T> };
  e.p = fetchFresh<T>(path)
    .then((v) => {
      const last = inflight.get(path);
      // N'hi ha una de més nova en camí, o ja ha arribat: val aquella.
      if (last !== e) return (last?.p ?? peek<T>(path) ?? v) as T | Promise<T>;
      inflight.delete(path);
      // S'ha desat un canvi mentre venia: els totals que porta ja són vells.
      if (saved.some((s) => s.at > e.since)) return fetchCached<T>(path);
      put(path, v);
      return v;
    }, (err) => { if (inflight.get(path) === e) inflight.delete(path); throw err; });
  inflight.set(path, e);
  return e.p;
}

/**
 * Carrega el que encara no tenim al mòbil, quan està desocupat. El que ja hi és no es torna a demanar:
 * en obrir-ho es veu a l'instant i es refresca llavors.
 */
export function prefetch(paths: string[]) {
  const run = () => paths.forEach((p) => { if (peek(p) === undefined) fetchCached(p).catch(() => {}); });
  const ric = (globalThis as any).requestIdleCallback as ((cb: () => void) => void) | undefined;
  ric ? ric(run) : setTimeout(run, 400);
}

/**
 * Dades d'un camí de l'API. `data` és la darrera resposta coneguda (pot ser d'un altre camí
 * mentre carrega el nou: llavors `stale` és cert). `reload` torna a demanar-la.
 */
export function useApiData<T>(path: string, deps: unknown[] = [], delay = 0) {
  const [data, setData] = useState<T | undefined>(() => peek<T>(path));
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cur = useRef(path);
  const load = () => {
    cur.current = path;
    const hit = peek<T>(path);
    if (hit !== undefined) { setData(hit); setStale(false); } else setStale(true);
    return fetchCached<T>(path).then(
      (v) => { if (cur.current === path) { setData(v); setStale(false); setError(null); } },
      (e) => { if (cur.current === path) { setStale(false); setError(e.message); } },
    );
  };
  useEffect(() => {
    if (!delay) { load(); return; }
    const id = setTimeout(load, delay);
    return () => clearTimeout(id);
  }, [path, ...deps]);
  // Quan deses alguna cosa es veu a l'instant: els canvis de la cua van per sobre del que ha dit el servidor.
  const [cua, setCua] = useState(0);
  useEffect(() => onCua((e) => {
    if (e.type !== "canvi") return;
    const v = peek<T>(cur.current);
    if (v !== undefined) setData(v);
    setCua((n) => n + 1);
  }), []);
  // En canviar de camí, si ja el tenim a la memòria es mostra en aquest mateix render: si no,
  // durant un fotograma es veurien barrejades dades del camí anterior i del nou.
  const ahead = cur.current !== path ? peek<T>(path) : undefined;
  const raw = ahead ?? data;
  const shown = useMemo(() => (raw === undefined ? raw : applyOps(path, raw, pendents())), [raw, path, cua]);
  return { data: shown, stale: ahead !== undefined ? false : stale, error, reload: load };
}
