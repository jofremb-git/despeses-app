/** Idiomes de l'app. El primer és el dels textos del codi. */
export const INITIAL_LANGS = ["ca", "es", "en", "fr", "it", "pt", "de"] as const;
export type InitialLang = (typeof INITIAL_LANGS)[number];

/** Marca un text que es traduirà més endavant. */
export const msg = (ca: string) => ca;
export const fill = (s: string, v?: Record<string, string | number>) => (v ? s.replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m)) : s);

/** Noms de les dues etiquetes que proposa l'app. L'etiqueta es desa amb el nom de l'idioma d'aquell moment: per saber quina és, tagOf. */
const names = (...x: string[]) => Object.fromEntries(INITIAL_LANGS.map((l, i) => [l, x[i]])) as Record<InitialLang, string>;
export const TAG_NAMES = {
  subscription: names("Subscripció", "Suscripción", "Subscription", "Abonnement", "Abbonamento", "Subscrição", "Abo"),
  destination: names("Destinació", "Destino", "Destination", "Destination", "Destinazione", "Destino", "Reiseziel"),
};
export const tagOf = (label: string | null | undefined) =>
  (Object.keys(TAG_NAMES) as (keyof typeof TAG_NAMES)[]).find((k) => !!label && Object.values(TAG_NAMES[k]).includes(label)) ?? null;
