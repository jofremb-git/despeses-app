import { localeTag, msg, t } from "./idioma";
// Imports, dates i mesos com s'escriuen en l'idioma del mòbil i en la moneda de la instal·lació.
// `usa` es crida abans de pintar (main.tsx); fins llavors, euros.

const make = (lang: string, currency: string) => {
  const date = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(lang, { timeZone: "UTC", ...o });
  const money = new Intl.NumberFormat(lang, { style: "currency", currency }), parts = money.formatToParts(1);
  return {
    lang, currency, money,
    money0: new Intl.NumberFormat(lang, { style: "currency", currency, maximumFractionDigits: 0 }),
    decimal: new Intl.NumberFormat(lang).formatToParts(1.5).find((p) => p.type === "decimal")?.value ?? ",",
    /** La moneda té cèntims? */
    cents: money.resolvedOptions().maximumFractionDigits !== 0,
    symbol: parts.find((p) => p.type === "currency")?.value ?? currency,
    before: parts.findIndex((p) => p.type === "currency") < parts.findIndex((p) => p.type === "integer"),
    monthYear: date({ month: "long", year: "numeric" }), monthShort: date({ month: "short", year: "2-digit" }), month: date({ month: "long" }),
    day: date({ day: "numeric", month: "short" }), dayLong: date({ weekday: "long", day: "numeric", month: "long" }),
  };
};
let F = make(localeTag, "EUR");
export function usa(currency: string, lang = F.lang) {
  if (lang !== F.lang || currency !== F.currency) F = make(lang, currency);
}
/** Codi d'idioma per a Intl. */
export const locale = () => F.lang;
/** Símbol de la moneda, i un import escrit a mà amb el símbol on toca («12,5 €», «£12.5»). */
export const symbol = () => F.symbol;
/** Separador de decimals, i un import per posar en un camp de text (sense moneda). */
export const decimal = () => F.decimal;
export const amountText = (cents: number) => (cents ? String(cents / 100) : "0.00").replace(".", F.decimal);
export const hasCents = () => F.cents;
export const withSymbol = (text: string) => (F.before ? `${F.symbol}${text}` : `${text} ${F.symbol}`);

const at = (iso: string) => new Date(iso + "T00:00:00Z");
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const money = (cents: number) => F.money.format(cents / 100);
export const money0 = (cents: number) => F.money0.format(Math.round(cents / 100));
export const monthLabel = (m: string) => cap(F.monthYear.format(at(m + "-01")));
export const monthShort = (m: string) => F.monthShort.format(at(m + "-01"));
/** «Desembre 2026», sense «de» ni «del». */
export const monthYear = (m: string) => `${cap(F.month.format(at(m + "-01")))} ${m.slice(0, 4)}`;
/** Els dotze mesos, en curt. */
export const months3 = () => t("gen feb mar abr mai jun jul ago set oct nov des").split(" ");
/** El mes sol, enmig d'una frase («desembre»; «Dezember» en alemany). */
export const monthName = (m: string) => F.month.format(at(m + "-01"));
/** El mes i l'any enmig d'una frase: sense la majúscula que hi posem al començament. */
export const monthInText = (m: string) => F.monthYear.format(at(m + "-01"));
export const dayLabel = (d: string) => F.day.format(at(d));
export const dayLong = (d: string) => cap(F.dayLong.format(at(d)));
export const thisMonth = () => new Date().toISOString().slice(0, 7);
export const today = () => new Date().toISOString().slice(0, 10);

export function shiftMonth(m: string, delta: number): string {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1 + delta, 1)).toISOString().slice(0, 7);
}

export const TYPE_LABEL: Record<string, string> = {
  despesa: msg("Despesa"),
  ingres: msg("Ingrés"),
  recuperar: msg("A recuperar"),
  cobrament: msg("Cobrament de deute"),
  transferencia: msg("Entre comptes propis"),
  inversio: msg("Inversió"),
};

export const BY_LABEL: Record<string, string> = {
  regla: msg("regla teva"),
  historial: msg("com l'última vegada"),
  tipus: msg("detectat pel concepte"),
  banc: msg("categoria del banc"),
  cap: msg("sense pista"),
  manual: msg("alta manual"),
};

/** Un import escrit a mà («12,30», «12.30», «1.234,5», «1,234.50») → cèntims. NaN si no ho és. */
export function parseEuros(s: string): number {
  let t = s.replace(/[^\d.,-]/g, "").replace(/[.,]+$/, "");
  const seps = t.match(/[.,]/g) ?? [], last = seps.at(-1);
  // Dos separadors diferents: l'últim és el decimal. Un de sol és el decimal, tret que separi milers ben posats
  // («1.234») i no sigui el decimal d'aquest idioma. Repetit («1.234.567»), sempre són milers.
  const thousands = !last || (new Set(seps).size === 1 && (seps.length > 1 || (last !== F.decimal && /^-?[1-9]\d{0,2}[.,]\d{3}$/.test(t))));
  const i = t.lastIndexOf(last ?? "");
  t = thousands ? t.replace(/[.,]/g, "") : t.slice(0, i).replace(/[.,]/g, "") + "." + t.slice(i + 1);
  const n = parseFloat(t);
  // Una moneda sense cèntims (corona islandesa…) no en pot tenir d'amagats.
  return isFinite(n) ? (F.cents ? Math.round(n * 100) : Math.round(n) * 100) : NaN;
}

export const pct = (n: number | null) => (n === null ? "—" : `${n > 0 ? "+" : ""}${n.toLocaleString(F.lang)} %`);
