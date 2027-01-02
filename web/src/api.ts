// Crides a l'API del Worker. Cada dispositiu entra un cop (/entrar) i
// després queda recordat amb una galeta pròpia; si no ho està, l'API respon 401.

import { API_VERSION } from "../../src/shared/compat";
import { lang, t } from "./idioma";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** «standalone» si és l'app instal·lada (pantalla d'inici), per posar nom al dispositiu. */
export function mode(): string {
  return matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone ? "standalone" : "browser";
}

/** Porta a /entrar, que comprova qui ets i recorda aquest dispositiu. */
export function entrar() {
  location.href = `/entrar?mode=${mode()}&idioma=${lang}`;
}

export interface Device { id: number; name: string; email: string; created_at: string; last_seen: string; seen_ago_ms: number }

/** `op`: identificador d'un canvi de la cua (cua.ts), perquè el servidor no l'apliqui dues vegades. `signal`: per deixar-ho córrer. */
interface Opts { method?: string; body?: unknown; op?: { id: string; at: number; force?: boolean }; signal?: AbortSignal }

/** Escriptures en marxa: mentre n'hi hagi, no es canvia de versió. */
let writing = 0;
export const isWriting = () => writing > 0;

export async function api<T = any>(path: string, opts: Opts = {}): Promise<T> {
  const write = (opts.method ?? (opts.body !== undefined ? "POST" : "GET")) !== "GET";
  if (write) writing++;
  try { return await call<T>(path, opts); } finally { if (write) writing--; }
}

async function call<T>(path: string, opts: Opts): Promise<T> {
  const body = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  let r: Response;
  try {
    r = await fetch("/api" + path, {
      method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
      headers: { "X-Despeses-Mode": mode(), "Accept-Language": lang, "X-Despeses-Api": String(API_VERSION), ...(opts.op ? { "X-Despeses-Op": opts.op.id, "X-Despeses-Fet": String(opts.op.at), ...(opts.op.force ? { "X-Despeses-Igualment": "1" } : {}) } : {}), ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body,
      credentials: "same-origin",
      redirect: "manual",
      // Un canvi de la cua segueix el seu camí encara que tanquis l'app just ara (el navegador no ho
      // accepta amb més de 64 kB: llavors s'enviarà en tornar-la a obrir).
      keepalive: !!opts.op && (body?.length ?? 0) < 20_000,
      // Si una petició es queda penjada, que no aturi la cua per sempre: es torna a enviar i no s'aplica dos cops.
      signal: opts.signal ?? (opts.op ? AbortSignal.timeout(20_000) : undefined),
    });
  } catch {
    throw new ApiError(0, t("Sense connexió"));
  }
  if (r.type === "opaqueredirect" || r.status === 401 || r.status === 403) {
    throw new ApiError(401, t("La sessió ha caducat"));
  }
  // L'API ja no entén aquesta versió de l'app: es busca la nova (vegeu versio.ts).
  if (r.status === 426) dispatchEvent(new Event("versio-antiga"));
  const data = r.headers.get("content-type")?.includes("json") ? await r.json() : await r.text();
  if (!r.ok) throw new ApiError(r.status, (data as any)?.error || `Error ${r.status}`);
  return data as T;
}

export interface Category {
  id: number; name: string; block: "ingres" | "despesa" | "inversio"; archived: number; sort: number;
  /** Explicació opcional del que hi entra. */
  description: string | null;
  /** Si no és null, la categoria demana una etiqueta amb aquest nom (p. ex. «Subscripció», «Destinació»). */
  tag_label: string | null;
  /** Grup on va la categoria (Menjar, Transport…). */
  grp?: string | null;
  /** Codis interns de la categoria i del seu grup (vegeu src/shared/codis.ts); no canvien amb el nom. */
  code?: string | null; grp_code?: string | null;
}
export interface Person { id: number; name: string; aliases: string; pinned?: number; /** Color fix del cercle; si no en té, segons l'id. */ color?: number | null }
export interface Account {
  id: number; name: string; kind: "banc" | "manual"; iban: string | null; active: number;
  last_sync_at: string | null; last_sync_status: string | null; last_booking_date: string | null; sync_cursor: string | null;
  /** meal_card, investment o cash; els comptes corrents no en tenen. */
  code?: string | null;
  aspsp: string | null; valid_until: string | null; session_status: string | null;
}
export interface Catalog { categories: Category[]; people: Person[]; accounts: Account[]; tags?: { category_id: number; tag: string }[]; owner_names: string; tall?: string | null; logos?: Record<string, string>; /** Una còpia antiga del catàleg no el porta. */ config?: { pais: string; moneda: string; /** La drecera d'Apple Pay hi pot enviar pagaments. */ drecera?: boolean }; /** Base nova: encara s'ha de passar l'assistent. */ pendent?: boolean }
export type AllocType = "despesa" | "ingres" | "recuperar" | "cobrament" | "transferencia" | "inversio";
export interface Allocation {
  id?: number; type: AllocType; category_id: number | null; person_id: number | null; amount: number; month: string;
  ref_tx_id?: number | null; ref_merchant?: string | null; ref_date?: string | null; tag?: string | null;
}
/** Despesa compartida amb amics (sense noms). Imports en cèntims. */
export interface Pot {
  id: number; date: string; merchant: string | null; amount: number; own: number; to_collect: number; collected: number; pending: number;
  items: { tx_id: number; date: string; merchant: string | null; amount: number }[];
}
export interface Tx {
  id: number; account_id: number; account: string; account_kind: string; date: string; amount: number;
  merchant: string | null; description: string | null; bank_category: string | null; status: string;
  reviewed: number; confidence: number; suggested_by: string | null; note: string | null; allocations: Allocation[];
  /** Enviat per la drecera d'Apple Pay (Edenred): pot ser un pagament que el datàfon va rebutjar. */
  apple_pay?: number; rebuig?: string | null;
  /** Despesa: el que te n'han tornat amb reemborsaments revisats (cèntims positius). */
  retornat?: number;
}
