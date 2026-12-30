// Els textos que escriu el servidor, en l'idioma de qui fa la petició: l'app hi posa el seu a Accept-Language i a
// /entrar hi arriba el del navegador. S'escriuen en català on surten i les traduccions són a textos.ts.
import { INITIAL_LANGS, fill, msg, type InitialLang } from "../shared/idiomes";
import { centsToEuro } from "../shared/logic";
import { TEXTOS } from "./textos";

export { msg };
type Vars = Record<string, string | number>;

/** Un error amb un text per a la persona, que es tradueix en respondre. */
export class Avis extends Error {
  constructor(public ca: string, public vars?: Vars) { super(fill(ca, vars)); }
}

export function langOf(req: Request): InitialLang {
  const url = new URL(req.url).searchParams.get("idioma"), tags = (req.headers.get("Accept-Language") ?? "").split(",").map((x) => x.split(";")[0].trim());
  const find = (x: string | null) => INITIAL_LANGS.find((l) => l === x?.toLowerCase().split("-")[0]);
  // Sense capçalera (una versió antiga de la drecera, una prova), en català.
  return find(url) ?? tags.map(find).find(Boolean) ?? (tags[0] && tags[0] !== "*" ? "en" : "ca");
}

const ORDER = INITIAL_LANGS.slice(1);
export const tr = (lang: InitialLang, ca: string, v?: Vars) => fill((lang === "ca" ? null : TEXTOS[ca]?.[ORDER.indexOf(lang)]) ?? ca, v);

/** Un import com s'escriu en cada idioma. */
export const importe = (lang: InitialLang, cents: number) => (lang === "en" ? centsToEuro(cents).replace(",", ".") : centsToEuro(cents));

/** Un error per desar al registre, amb qui l'ha fet i el que s'ha rebut. Els nostres es desen sense omplir, i es tradueixen en llegir-los. */
export const logText = (e: unknown, qui?: string, rebut?: string) => (e instanceof Avis ? JSON.stringify({ ca: e.ca, v: e.vars, qui, rebut }) : `${qui ? qui + ": " : ""}${e instanceof Error ? e.message : String(e)}`.slice(0, 400));
export function readLog(lang: InitialLang, detail: string | null): string | null {
  if (!detail?.startsWith('{"ca":')) return detail;
  try { const x = JSON.parse(detail) as { ca: string; v?: Vars; qui?: string; rebut?: string }; return `${x.qui ? x.qui + ": " : ""}${tr(lang, x.ca, x.v)}${x.rebut ? ` ← ${x.rebut}` : ""}`; } catch { return detail; }
}
