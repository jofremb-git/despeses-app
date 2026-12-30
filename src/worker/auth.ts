// Comprobación del login de Cloudflare Access. Access protege todo el dominio en el
// borde; aquí se verifica además el JWT que añade a cada petición de la API, para que
// nadie pueda llamar a la API saltándose Access. Sin configuración, se deniega todo.

interface AuthEnv { ACCESS_TEAM?: string; ACCESS_AUD?: string; DEV_NO_AUTH?: string }

let jwks: { team: string; keys: Map<string, CryptoKey>; at: number } | null = null;

function b64urlDecode(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function keysFor(team: string): Promise<Map<string, CryptoKey>> {
  if (jwks && jwks.team === team && Date.now() - jwks.at < 3600_000) return jwks.keys;
  const r = await fetch(`https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`);
  const { keys } = (await r.json()) as { keys: (JsonWebKey & { kid: string })[] };
  const map = new Map<string, CryptoKey>();
  for (const k of keys) {
    map.set(k.kid, await crypto.subtle.importKey("jwk", k, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]));
  }
  jwks = { team, keys: map, at: Date.now() };
  return map;
}

/** Prefix de l'identitat quan qui crida és un token de servei de Cloudflare Access, no una persona. */
export const SERVICE_PREFIX = "servei:";

/** Rutes que pot cridar un token de servei. La resta de l'API només la pot fer servir una persona. */
export const SERVICE_PATHS = ["/api/edenred/pagament"];

/**
 * Només a l'ordinador: `npm run dev` defineix __DEV_LOCAL__ en compilar (--define). El codi que es publica
 * no el porta, així que DEV_NO_AUTH allà no obre res, digui el que digui la petició. A més, l'adreça ha de ser local.
 */
declare const __DEV_LOCAL__: boolean | undefined;
export function devNoAuth(req: Request, env: { DEV_NO_AUTH?: string }): boolean {
  if (typeof __DEV_LOCAL__ === "undefined" || __DEV_LOCAL__ !== true) return false;
  return env.DEV_NO_AUTH === "1" && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(req.url).hostname);
}

/** Devuelve el email del usuario o null si la petición no viene autenticada por Access. */
export async function checkAccess(req: Request, env: AuthEnv): Promise<string | null> {
  if (devNoAuth(req, env)) return "dev@local";
  if (!env.ACCESS_TEAM || !env.ACCESS_AUD) return null;
  const token = req.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return null;
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(b64urlDecode(h)));
    const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(p)));
    const key = (await keysFor(env.ACCESS_TEAM)).get(header.kid);
    if (!key) return null;
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlDecode(s), new TextEncoder().encode(`${h}.${p}`));
    if (!ok) return null;
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(env.ACCESS_AUD)) return null;
    if (payload.exp && payload.exp * 1000 < Date.now()) return null;
    if (payload.iss !== `https://${env.ACCESS_TEAM}.cloudflareaccess.com`) return null;
    // Els tokens de servei (la drecera de l'iPhone) no porten email sinó common_name.
    if (!payload.email && payload.common_name) return `${SERVICE_PREFIX}${payload.common_name}`;
    return payload.email ?? "usuari";
  } catch {
    return null;
  }
}
