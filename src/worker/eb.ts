// Cliente mínimo de Enable Banking (solo lectura). Firma el JWT con la clave
// privada guardada como secreto de Cloudflare (EB_PRIVATE_KEY); la clave nunca
// sale del Worker ni se guarda en la base de datos.

const API = "https://api.enablebanking.com";

import { Avis } from "./idioma";

export interface EbEnv {
  EB_APP_ID: string;
  EB_PRIVATE_KEY: string;
  /** Solo para pruebas locales contra un simulador. */
  EB_API_BASE?: string;
}

export class EbError extends Error {
  constructor(public status: number, public body: string, path: string) {
    super(`Enable Banking ${status} a ${path}: ${body.slice(0, 300)}`);
  }
  /** Cupo diario del banco agotado (BBVA: HUB046) o límite de peticiones. */
  get isQuota(): boolean {
    return this.status === 429 || /HUB046|rate|limit/i.test(this.body);
  }
  get isExpired(): boolean {
    return this.status === 401 || /EXPIRED|REVOKED|invalid session|SESSION/i.test(this.body);
  }
}

function b64url(data: ArrayBuffer | Uint8Array | string): string {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function derLength(n: number): number[] {
  if (n < 0x80) return [n];
  const out: number[] = [];
  while (n > 0) { out.unshift(n & 0xff); n >>= 8; }
  return [0x80 | out.length, ...out];
}

function der(tag: number, content: Uint8Array): Uint8Array<ArrayBuffer> {
  const len = derLength(content.length);
  const out = new Uint8Array(1 + len.length + content.length);
  out[0] = tag; out.set(len, 1); out.set(content, 1 + len.length);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** Acepta PKCS#8 («BEGIN PRIVATE KEY») o PKCS#1 («BEGIN RSA PRIVATE KEY»). */
export function pemToPkcs8(pem: string): Uint8Array<ArrayBuffer> {
  const text = pem.replace(/\\n/g, "\n");
  const isPkcs1 = /BEGIN RSA PRIVATE KEY/.test(text);
  const b64 = text.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  if (!isPkcs1) return raw;
  const version = new Uint8Array([0x02, 0x01, 0x00]);
  const algId = new Uint8Array([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]);
  return der(0x30, concat(version, algId, der(0x04, raw)));
}

let cachedKey: { pem: string; key: CryptoKey } | null = null;
let cachedJwt: { token: string; exp: number } | null = null;

async function signingKey(pem: string): Promise<CryptoKey> {
  if (cachedKey?.pem === pem) return cachedKey.key;
  const key = await crypto.subtle.importKey(
    "pkcs8", pemToPkcs8(pem), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"],
  );
  cachedKey = { pem, key };
  return key;
}

export async function ebToken(env: EbEnv): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedJwt && cachedJwt.exp - 60 > now) return cachedJwt.token;
  const header = { typ: "JWT", alg: "RS256", kid: env.EB_APP_ID };
  const body = { iss: "enablebanking.com", aud: "api.enablebanking.com", iat: now, exp: now + 3600 };
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(body))}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", await signingKey(env.EB_PRIVATE_KEY), new TextEncoder().encode(input));
  const token = `${input}.${b64url(sig)}`;
  cachedJwt = { token, exp: now + 3600 };
  return token;
}

/** Datos del usuario presente: la consulta no cuenta para el cupo de ~4 accesos diarios. */
export interface Psu { ip: string; userAgent: string }

export async function eb<T = any>(env: EbEnv, method: string, path: string, opts: { query?: Record<string, string>; body?: unknown; psu?: Psu } = {}): Promise<T> {
  if (!env.EB_PRIVATE_KEY) throw new Avis("Falta el secret {nom} a Cloudflare", { nom: "EB_PRIVATE_KEY" });
  const url = new URL((env.EB_API_BASE || API) + path);
  for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = { Authorization: `Bearer ${await ebToken(env)}` };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.psu) {
    headers["Psu-Ip-Address"] = opts.psu.ip;
    headers["Psu-User-Agent"] = opts.psu.userAgent;
  }
  const r = await fetch(url, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  const text = await r.text();
  if (!r.ok) throw new EbError(r.status, text, path);
  return text ? JSON.parse(text) : ({} as T);
}
