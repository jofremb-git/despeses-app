// Cua de canvis per enviar: el que deses queda escrit al mòbil abans de tancar el full, i s'envia per sota.
//
// La promesa: un cop el full s'ha tancat, el canvi no es pot perdre.
//  1. S'escriu a IndexedDB i s'espera que el disc ho confirmi. Només llavors es tanca el full.
//  2. S'envia, d'un en un i en l'ordre en què els has fet. Si l'app es tanca o no hi ha xarxa, es torna a
//     enviar en obrir-la, en tornar a primer pla i en recuperar la connexió.
//  3. Cada canvi porta un identificador. El servidor el desa a la mateixa transacció que el canvi: si li arriba
//     dues vegades (perquè la resposta es va perdre), no l'aplica dues vegades.
//  4. Només s'esborra de la cua quan el servidor diu que l'ha desat. Si el rebutja, es conserva i s'avisa.
// Un 401 (cal tornar a entrar) o un 426 (versió antiga) aturen la cua, però no l'esborren mai.
// Els canvis poden quedar-se dies al mòbil: l'API ha de seguir entenent el que hi escriuen les versions anteriors.
import { useEffect, useState } from "preact/hooks";
import { api, ApiError } from "./api";
import { applySaved } from "./cache";
import type { Op } from "./cua-vista";
import { msg, t } from "./idioma";

const DB = "despeses-cua", STORE = "ops";
/** Cops i estona que el servidor pot fallar amb un canvi abans de deixar-lo de banda i avisar. */
const MAX_FAILS = 8, MAX_FAILING = 180_000;
/** Si el mòbil no contesta en aquest temps, el canvi s'envia directament i el full espera. */
const LIMIT = 3000;

let ops: Op[] = [];
/** Si s'ha pogut llegir la cua que va quedar l'última vegada: «no llegida» no és «buida». */
let read = false;
let lastAt = 0;
let blocked: "xarxa" | "sessio" | null = null;
/** Per què no ha sortit l'últim enviament: no s'arriba al servidor (encara que hi hagi wifi) o el servidor falla. */
let motiu: "xarxa" | "servidor" | null = null;
export type CuaEvent = { type: "canvi" } | { type: "desat"; op: Op; res: any } | { type: "buida" } | { type: "rebutjat"; op: Op } | { type: "sessio" };
const subs = new Set<(e: CuaEvent) => void>();
const emit = (e: CuaEvent) => subs.forEach((f) => f(e));
export const onCua = (f: (e: CuaEvent) => void) => { subs.add(f); return () => { subs.delete(f); }; };

export const pendents = () => ops.filter((o) => !o.error);
export const rebutjats = () => ops.filter((o) => o.error);

/** Torna a pintar quan la cua canvia. */
export function useCua() {
  const [, set] = useState(0);
  useEffect(() => onCua((e) => { if (e.type === "canvi") set((n) => n + 1); }), []);
  return { pendents: pendents(), rebutjats: rebutjats(), motiu };
}

// ---------- IndexedDB ----------

const limit = <T>(p: Promise<T>, onLate?: () => void) => {
  let timer = 0;
  return Promise.race([p, new Promise<never>((_, ko) => { timer = window.setTimeout(() => { onLate?.(); ko(new Error(t("El mòbil no respon"))); }, LIMIT); })]).finally(() => clearTimeout(timer));
};

let dbp: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  return (dbp ??= new Promise<IDBDatabase>((ok, ko) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "seq", autoIncrement: true });
    r.onsuccess = () => {
      // Si el sistema tanca la base (iOS ho fa en segon pla), el proper cop es torna a obrir.
      r.result.onclose = () => { dbp = null; };
      r.result.onversionchange = () => { r.result.close(); dbp = null; };
      ok(r.result);
    };
    r.onerror = () => ko(r.error);
  }).catch((e) => { dbp = null; throw e; }));
}

/** Fa una operació i espera que quedi escrita al disc (no només acceptada). Si triga massa, s'anul·la: mai «potser». */
async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  let trans: IDBTransaction | null = null, late = false;
  const run = async () => {
    const db = await open();
    if (late) throw new Error(t("Massa tard"));
    trans = db.transaction(STORE, mode, { durability: "strict" });
    const r = f(trans.objectStore(STORE));
    return new Promise<T>((ok, ko) => { trans!.oncomplete = () => ok(r.result); trans!.onabort = () => ko(trans!.error ?? new Error(t("Anul·lat"))); });
  };
  // Una connexió que el sistema ha tancat falla en començar: s'obre de nou i es prova un altre cop.
  const p = run().catch((e) => { if ((e as Error)?.name !== "InvalidStateError" || late) throw e; dbp = null; return run(); });
  try { return await limit(p, () => { late = true; dbp = null; }); }
  catch (e) {
    if (!late || !trans) throw e;
    try { (trans as IDBTransaction).abort(); } catch { return p; } // ja havia acabat: val el que digui
    throw e;
  }
}

/** Torna a llegir la cua del disc: és la que mana (una altra finestra hi pot haver tocat). */
const load = async () => { ops = await tx<Op[]>("readonly", (s) => s.getAll()); read = true; };

/** L'hora d'un canvi: sempre posterior a la de l'anterior, encara que el rellotge del mòbil es mogui. */
const stamp = () => (lastAt = Math.max(Date.now(), lastAt + 1, ...ops.map((o) => o.at + 1)));

// ---------- Desar ----------

export type Canvi = Pick<Op, "method" | "path" | "body" | "what" | "tx">;
let failed: { key: string; id: string } | null = null;

/**
 * Desa un canvi. Quan acaba, ja és segur tancar el full: o és escrit al mòbil o el servidor ja el té.
 * Si el mòbil no el pot escriure (sense espai, navegació privada), s'envia i s'espera, com es feia abans.
 */
export async function desa(c: Canvi): Promise<void> {
  saving++;
  try { await write(c); } finally { saving--; }
}
let saving = 0;
/** S'està escrivint al mòbil: no és moment de canviar de versió. */
export const isSaving = () => saving > 0;

async function write(c: Canvi): Promise<void> {
  const key = JSON.stringify([c.method, c.path, c.body]);
  // Si l'enviament directe va fallar, no se sap si va arribar: en tornar-ho a provar porta el mateix identificador.
  const op: Op = { ...c, id: failed?.key === key ? failed.id : crypto.randomUUID(), at: stamp(), fails: 0 };
  let seq: number | null = null;
  try { seq = (await tx("readwrite", (s) => s.add(op))) as number; } catch { /* no s'ha escrit */ }
  if (seq === null) {
    // Primer els que ja esperaven: l'ordre no es pot girar.
    await envia();
    if (pendents().length) throw new ApiError(0, t(WAITING));
    try { await sendNow(op); failed = null; } catch (e) { failed = { key, id: op.id }; throw e; }
    emit({ type: "canvi" }); emit({ type: "buida" });
    return;
  }
  op.seq = seq; failed = null;
  if (!ops.some((o) => o.id === op.id)) ops = [...ops, op];
  emit({ type: "canvi" });
  void envia();
}

const WAITING = msg("Encara hi ha canvis per enviar. Torna-ho a provar amb connexió.");

/** Espera que no quedi res per enviar. Per a accions que depenen dels canvis anteriors (p. ex. saldar un deute). */
export async function buida(): Promise<void> {
  await envia();
  if (pendents().length || !read) throw new ApiError(0, t(WAITING));
}

async function sendNow(op: Op, signal?: AbortSignal) {
  const res = await api<{ ok?: boolean; saltats?: number[] }>(op.path, { method: op.method, body: op.body, op, signal });
  // Una wifi amb pàgina d'entrada pot respondre 200 amb una altra cosa: això no és «desat».
  if (res?.ok !== true) throw new ApiError(0, t("Sense connexió"));
  const b = op.body as { ids?: number[] } | undefined;
  applySaved(res.saltats?.length && b?.ids ? { ...op, body: { ...b, ids: b.ids.filter((id) => !res.saltats!.includes(id)) } } : op);
  emit({ type: "desat", op, res });
}

// ---------- Enviar ----------

let running: Promise<void> | null = null;
let again = false;
let timer = 0, wait = 0;

/** Envia el que hi hagi a la cua. Si ja s'està enviant, espera que acabi. */
export function envia(): Promise<void> {
  if (running) { again = true; return running; }
  clearTimeout(timer);
  running = (async () => {
    do { again = false; await locked(drain); } while (again && !blocked);
  })().catch(() => {}).finally(() => { running = null; });
  return running;
}

/** Quan s'espera una petició i el torn d'una altra finestra; si ho has demanat tu (`pressa`), menys. */
const ESPERA = 20_000, ESPERA_PRESSA = 10_000, TORN = 25_000, TORN_PRESSA = 1500;
let pressa = false;
/** Talla el que s'està esperant ara: una petició penjada o el torn d'una altra finestra. */
let talla: (() => void) | null = null;

/**
 * «Enviar ara», o ha tornat la connexió: no s'espera cap intent que ja estigués en marxa (amb una xarxa que no respon
 * pot trigar molt), es talla i es comença de nou. Si el que es talla ja havia arribat, el servidor no l'aplica dos cops.
 */
export async function enviaAra(): Promise<void> {
  wait = 0; pressa = true;
  try {
    if (running) { talla?.(); await running; }
    await envia();
  } finally { pressa = false; }
}

/**
 * Amb dues finestres obertes, només una envia: així l'ordre es manté. Però el sistema pot adormir l'altra amb el torn
 * agafat: passada una estona s'envia igualment (el servidor descarta els repetits i els que arriben tard).
 */
async function locked(f: () => Promise<void>): Promise<void> {
  if (!navigator.locks) return f();
  const c = new AbortController(), prou = () => c.abort(), timer = setTimeout(prou, pressa ? TORN_PRESSA : TORN);
  let meu = false;
  talla = prou;
  try {
    await navigator.locks.request("despeses-cua", { signal: c.signal }, () => { meu = true; clearTimeout(timer); talla = null; return f(); });
  } catch (e) {
    if (meu || !c.signal.aborted) throw e;
    talla = null;
    await f();
  } finally { clearTimeout(timer); }
}

/** Envia un canvi, amb un temps màxim i de manera que es pugui tallar. */
async function sendOrCut(op: Op) {
  const c = new AbortController(), prou = () => c.abort(), timer = setTimeout(prou, pressa ? ESPERA_PRESSA : ESPERA);
  talla = prou;
  try { await sendNow(op, c.signal); } finally { clearTimeout(timer); if (talla === prou) talla = null; }
}

/** Es torna a provar, cada cop una mica més tard. */
function retryLater() {
  blocked = "xarxa";
  wait = Math.min(60_000, wait ? wait * 2 : 3000);
  clearTimeout(timer);
  timer = window.setTimeout(envia, wait);
}

async function drain() {
  await load().catch(() => {});
  emit({ type: "canvi" });
  if (!read) { retryLater(); return; }
  blocked = null;
  let sent = false;
  for (let op = pendents()[0]; op; op = pendents()[0]) {
    try {
      await sendOrCut(op);
      sent = true; wait = 0; motiu = null;
      ops = ops.filter((o) => o.id !== op.id);
      // Si l'app es tanca just aquí, es tornarà a enviar i el servidor dirà que ja el té.
      await tx("readwrite", (s) => s.delete(op.seq!)).catch(() => {});
      emit({ type: "canvi" });
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      motiu = status === 0 ? "xarxa" : status === 401 ? null : "servidor";
      if (status === 401) { blocked = "sessio"; emit({ type: "sessio" }); break; }
      // Problemes de pas (xarxa, massa peticions, servidor caigut): s'espera i es torna a provar, cada cop una mica més tard.
      const passing = [0, 408, 426, 429, 502, 503, 504].includes(status) || status >= 520;
      if (status === 500) { op = { ...op, fails: op.fails + 1, since: op.since ?? Date.now() }; await save(op); }
      if (passing || (status === 500 && (op.fails < MAX_FAILS || Date.now() - op.since! < MAX_FAILING))) {
        retryLater();
        break;
      }
      motiu = null;
      op = { ...op, error: (e as Error).message, older: status === 409 };
      await save(op);
      emit({ type: "rebutjat", op });
    }
  }
  emit({ type: "canvi" });
  if (sent) emit({ type: "buida" });
}

const save = async (op: Op) => {
  ops = ops.map((o) => (o.id === op.id ? op : o));
  await tx("readwrite", (s) => s.put(op)).catch(() => {});
};

/**
 * Un canvi rebutjat: es torna a enviar al final de la cua, o es descarta. Conserva l'hora en què el vas fer, perquè no
 * en trepitgi cap de posterior; si és per això que s'havia rebutjat, tornar-lo a enviar ja és voler-lo posar per sobre.
 */
export async function reintenta({ seq, error, older, since, ...op }: Op) {
  await tx("readwrite", (s) => { s.delete(seq!); return s.add({ ...op, fails: 0, ...(older ? { at: stamp(), force: true } : {}) }); });
  await envia();
}
export async function descarta(op: Op) {
  await tx("readwrite", (s) => s.delete(op.seq!));
  await load(); emit({ type: "canvi" });
}

export function vigilaCua() {
  const go = () => { if (document.visibilityState === "visible") { wait = 0; void envia(); } };
  go();
  addEventListener("online", () => void enviaAra());
  document.addEventListener("visibilitychange", go);
  // Demana que el sistema no esborri les dades de l'app per falta d'espai.
  navigator.storage?.persist?.().catch(() => {});
}
