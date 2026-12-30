// Els textos de l'app. S'escriuen en català allà on surten, amb t("…"), i cada altre idioma és un diccionari a
// web/src/idiomes/ que només es carrega si és el d'aquest mòbil (web/sw.js els guarda tots en segon pla, per obrir sense connexió). test/idiomes.test.ts comprova que no hi falti res.
//  - t("Fins al {data}", { data })   un text, amb el que hi va a dins
//  - tn(n, "1 nou", "{n} nous")      singular o plural
//  - rich("Prem <b>Obrir</b>")       amb negreta, codi o salts de línia
//  - msg("Despesa")                  per a constants: es tradueix en pintar-lo, amb t()
// El primer argument ha de ser sempre el text escrit tal qual, no una variable (tret del que ja ve de msg).
import { h, type ComponentChild } from "preact";
import { INITIAL_LANGS as LANGS, fill, msg, type InitialLang as Lang } from "../../src/shared/idiomes";

export { LANGS, msg, type Lang };
export type Dic = Record<string, string>;
type Vars = Record<string, string | number>;

/** Com es diu cada idioma en el seu propi idioma. */
export const LANG_NAME: Record<Lang, string> = { ca: "Català", es: "Español", en: "English", fr: "Français", it: "Italiano", pt: "Português", de: "Deutsch" };
const REGION: Record<Lang, string> = { ca: "ca-ES", es: "es-ES", en: "en-GB", fr: "fr-FR", it: "it-IT", pt: "pt-PT", de: "de-DE" };
const LOAD: Record<Exclude<Lang, "ca">, () => Promise<{ default: Dic }>> = {
  es: () => import("./idiomes/es"), en: () => import("./idiomes/en"), fr: () => import("./idiomes/fr"),
  it: () => import("./idiomes/it"), pt: () => import("./idiomes/pt"), de: () => import("./idiomes/de"),
};

const KEY = "idioma";
const isLang = (x: string | null | undefined): x is Lang => !!x && (LANGS as readonly string[]).includes(x);
const base = (tag: string) => tag.toLowerCase().split("-")[0];

/** El que s'ha triat a Ajustos en aquest dispositiu; null vol dir «el del mòbil». */
export function chosen(): Lang | null {
  try { const x = localStorage.getItem(KEY); return isLang(x) ? x : null; } catch { return null; }
}
const deviceTags = () => (navigator.languages?.length ? navigator.languages : [navigator.language || "en"]);
/** El primer idioma del mòbil que tenim; si no en tenim cap, anglès. */
export const deviceLang = (): Lang => deviceTags().map(base).find(isLang) ?? "en";

export const lang: Lang = chosen() ?? deviceLang();
/** Codi per a dates i imports: amb la regió del mòbil si és del mateix idioma (en-US, pt-BR…). */
export const localeTag = deviceTags().find((x) => base(x) === lang && x.includes("-")) ?? REGION[lang];
let dic: Dic = {};
const plural = new Intl.PluralRules(lang);

const REINTENTS = "idioma-reintents";
/**
 * Baixa el diccionari abans de pintar res. Just després de publicar una versió, Cloudflare pot trigar uns segons a
 * tenir tots els fitxers: es torna a obrir l'app fins a tres cops (repetir només l'import no serveix: el navegador
 * pot recordar que ha fallat). Si no hi ha manera, l'app surt en català abans que no sortir.
 */
export async function carregaIdioma() {
  document.documentElement.lang = lang;
  if (lang === "ca") return;
  try {
    dic = (await LOAD[lang]()).default;
    try { sessionStorage.removeItem(REINTENTS); } catch { /* sense emmagatzematge */ }
  } catch {
    let n = 3;
    try { n = Number(sessionStorage.getItem(REINTENTS)); if (n < 3) sessionStorage.setItem(REINTENTS, String(n + 1)); } catch { /* sense emmagatzematge no es reintenta */ }
    if (n >= 3 || !navigator.onLine) return;
    await new Promise((ok) => setTimeout(ok, 700 * (n + 1)));
    location.reload();
    await new Promise(() => {});
  }
}

/** Canvia d'idioma i torna a obrir l'app: hi ha textos i dates calculats una sola vegada. */
export function canviaIdioma(x: Lang | null) {
  try { x ? localStorage.setItem(KEY, x) : localStorage.removeItem(KEY); } catch { return; }
  location.reload();
}

export const t = (ca: string, v?: Vars) => fill(dic[ca] ?? ca, v);
export const tn = (n: number, one: string, many: string, v?: Vars) => t(plural.select(n) === "one" ? one : many, { n, ...v });
/** Una paraula enmig d'una frase: en alemany els noms van sempre en majúscula. */
export const lower = (s: string) => (lang === "de" ? s : s.toLowerCase());

export function rich(ca: string, v: Record<string, ComponentChild> = {}): ComponentChild[] {
  const out: ComponentChild[] = [];
  let tag = "", inner: ComponentChild[] = out;
  for (const p of (dic[ca] ?? ca).split(/(<\/?(?:b|code)>|<br>|\{\w+\})/)) {
    if (p === "<br>") inner.push(h("br", null));
    else if (/^<\w/.test(p)) { tag = p.slice(1, -1); inner = []; }
    else if (p.startsWith("</")) { out.push(h(tag, null, inner)); inner = out; }
    else if (/^\{\w+\}$/.test(p) && p.slice(1, -1) in v) inner.push(v[p.slice(1, -1)]);
    else if (p) inner.push(p);
  }
  return out;
}
