// El que cada instal·lació tria el primer cop (setting `app`): país dels bancs, moneda i idioma de les categories.
// Si no hi és, val el que hi havia sempre: Espanya i euros.

/** Països on Enable Banking té bancs (enablebanking.com/docs/markets), amb la seva moneda. */
export const COUNTRIES: Record<string, string> = {
  AT: "EUR", BE: "EUR", BG: "EUR", CY: "EUR", CZ: "CZK", DE: "EUR", DK: "DKK", EE: "EUR", ES: "EUR", FI: "EUR", FR: "EUR", GR: "EUR",
  HR: "EUR", HU: "HUF", IE: "EUR", IS: "ISK", IT: "EUR", LI: "CHF", LT: "EUR", LU: "EUR", LV: "EUR", MT: "EUR", NL: "EUR", NO: "NOK",
  PL: "PLN", PT: "EUR", RO: "RON", SE: "SEK", SI: "EUR", SK: "EUR",
};
export const CURRENCIES = [...new Set(Object.values(COUNTRIES)), "GBP", "USD"].sort();

export interface AppConfig { pais: string; moneda: string }
export const DEFAULT_CONFIG: AppConfig = { pais: "ES", moneda: "EUR" };

export function parseConfig(v: string | null | undefined): AppConfig {
  let c: Partial<AppConfig> = {};
  try { c = JSON.parse(v || "{}") ?? {}; } catch { /* el de sempre */ }
  return { pais: c.pais && Object.hasOwn(COUNTRIES, c.pais) ? c.pais : DEFAULT_CONFIG.pais, moneda: c.moneda && CURRENCIES.includes(c.moneda) ? c.moneda : DEFAULT_CONFIG.moneda };
}
