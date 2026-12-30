// Lógica pura (sin base de datos) compartida y probada con tests:
// normalizar comercios, leer movimientos de Enable Banking, clasificar,
// repartir con personas y calcular las métricas del mes.
import type { Prefs } from "./codis";

export type AllocType = "despesa" | "ingres" | "recuperar" | "cobrament" | "transferencia" | "inversio";
export type Block = "ingres" | "despesa" | "inversio";

export interface ParsedTx {
  ext_id: string | null;
  date: string;
  value_date: string | null;
  amount: number; // céntimos con signo
  currency: string;
  merchant: string | null;
  merchant_key: string;
  description: string;
  bank_category: string | null;
  status: string;
  bizum_name: string | null;
  is_bizum?: boolean;
}

// ---------- Normalización ----------

export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** Clave estable para un comercio: minúsculas, sin acentos, sin números ni signos. */
export function normalizeKey(s: string | null | undefined): string {
  if (!s) return "";
  return stripAccents(s)
    .toLowerCase()
    .replace(/[0-9]+/g, " ")
    .replace(/[^a-z]+/g, " ")
    .replace(/\b(sl|sa|slu|s l|s a)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

export function titleCase(s: string): string {
  return s
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/(^|[\s/(-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase());
}

/** Convierte "12.34" (string o número) a céntimos. */
export function toCents(v: string | number): number {
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(",", "."));
  return Math.round(n * 100);
}

export function monthOf(date: string): string {
  return date.slice(0, 7);
}

export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

// ---------- Enable Banking ----------

const BIZUM_RE = /bizum\s+(?:de|a|from|to|enviado a|recibido de)\s+(.+)/i;

/** ¿Es este nombre el del titular? BBVA pone tu propio nombre como contraparte en Bizum y transferencias. */
export function isOwnName(name: string | null | undefined, ownerNames: string[]): boolean {
  const k = normalizeKey(name);
  if (k.length < 3) return false;
  return ownerNames.some((o) => {
    const ok = normalizeKey(o);
    return ok.length >= 3 && (ok === k || ok.startsWith(k + " ") || k.startsWith(ok + " "));
  });
}

/**
 * Lee un movimiento tal cual lo devuelve Enable Banking (el concepto, con el formato de BBVA).
 * `ownerNames`: nombres del titular, para no tomarlos como comercio.
 */
export function parseEbTransaction(t: any, ownerNames: string[] = []): ParsedTx {
  const amt = toCents(t?.transaction_amount?.amount ?? 0);
  const amount = t?.credit_debit_indicator === "DBIT" ? -Math.abs(amt) : Math.abs(amt);
  const rem: string[] = Array.isArray(t?.remittance_information) ? t.remittance_information : [];
  const description = rem.join(" ").replace(/\s+/g, " ").trim();

  // BBVA: "CATEGORÍA BBVA // TIPO // DETALLE"
  let bank_category: string | null = null;
  let detail = description;
  if (description.includes("//")) {
    const parts = description.split("//").map((p) => p.trim());
    bank_category = parts[0] || null;
    detail = parts[parts.length - 1] || description;
  }

  // Bizum: el que importa és el text que hi escriu qui l'envia ("ENVIADO: Entrades concert").
  const isBizum = /^bizum\b/i.test(description) || bank_category?.toUpperCase() === "BIZUM";
  const concept = isBizum
    ? (description.includes("//") ? detail : description).replace(/^(bizum\s*)?(enviado|recibido|env[ií]o|recepci[oó]n)\s*:?\s*/i, "").trim()
    : "";

  const bizum = description.match(BIZUM_RE) || detail.match(BIZUM_RE);
  const bizum_name = bizum ? titleCase(bizum[1].split("//")[0].replace(/[^\p{L}\s.'-]/gu, " ").trim()) : null;

  let counterpart: string | null =
    amount < 0 ? t?.creditor?.name ?? null : t?.debtor?.name ?? null;
  if (isOwnName(counterpart, ownerNames) || (counterpart && /^[*\s]*$/.test(counterpart))) counterpart = null;

  let merchant: string | null;
  if (bizum_name) merchant = `Bizum: ${bizum_name}`;
  else if (isBizum) merchant = `Bizum: ${concept ? concept.charAt(0).toUpperCase() + concept.slice(1) : "-"}`;
  else if (counterpart) merchant = titleCase(counterpart);
  else merchant = detail ? titleCase(detail.slice(0, 60)) : null;

  const merchant_key = bizum_name
    ? "bizum " + normalizeKey(bizum_name)
    : isBizum ? (concept ? "bizum " + normalizeKey(concept) : "")
    : normalizeKey(counterpart || detail);

  return {
    ext_id: t?.entry_reference || t?.transaction_id || null,
    date: t?.booking_date || t?.value_date || t?.transaction_date,
    value_date: t?.value_date ?? null,
    amount,
    currency: t?.transaction_amount?.currency || "EUR",
    merchant,
    merchant_key,
    description,
    bank_category,
    status: t?.status || "BOOK",
    bizum_name,
    is_bizum: isBizum || !!bizum_name,
  };
}

// ---------- Clasificación ----------

export interface Rule {
  id: number;
  pattern: string; // normalizado
  type: AllocType;
  category_id: number | null;
  person_id: number | null;
  tag?: string | null;
}

export interface Suggestion {
  type: AllocType;
  category_id: number | null;
  person_id: number | null;
  confidence: number; // 0..1
  by: "regla" | "historial" | "tipus" | "banc" | "reemborsament" | "cap";
  reviewed: boolean; // las reglas tuyas se dan por revisadas
  /** Despesa compartida que salda (cobrament sense persona). */
  ref_tx_id?: number | null;
  /** Etiqueta dins la categoria (subscripció, destinació…). */
  tag?: string | null;
  /** Mes on compta, si no és el del moviment (un reemborsament compta al mes de la despesa). */
  month?: string | null;
}

/**
 * Despesa pròpia que te poden tornar (reemborsament). Imports en cèntims positius:
 * `own` és la part teva de la despesa i `returned`, el que ja te n'han tornat (revisat).
 */
export interface Refundable { id: number; date: string; own: number; returned: number; category_id: number | null; tag: string | null; month: string }

/** Fins a quants dies enrere es busca la despesa que et tornen. */
export const REFUND_DAYS = 90;

/**
 * Busca la despesa que probablement et tornen amb un ingrés: la més recent dels últims 90 dies
 * de la qual queda per tornar exactament aquest import (o que costava exactament això).
 * Només amb l'import exacte: un regal es torna pel que va costar; si no quadra, millor no proposar res.
 */
export function findRefund(tx: { date: string; amount: number }, list: Refundable[]): Refundable | null {
  // Per sota de 5 € coincideixen imports per casualitat (interessos, retencions…).
  if (tx.amount < 500) return null;
  const day = 86400e3;
  const t = Date.parse(tx.date);
  return list
    .filter((r) => r.category_id != null && Date.parse(r.date) <= t && t - Date.parse(r.date) <= REFUND_DAYS * day)
    .filter((r) => r.own - r.returned >= tx.amount && (r.own === tx.amount || r.own - r.returned === tx.amount))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)[0] ?? null;
}

/** Despesa compartida amb amics encara oberta. Imports en cèntims positius. */
export interface OpenPot { id: number; date: string; own: number; pending: number }

/** Busca la despesa compartida que probablement salda un Bizum rebut. */
export function findPot(tx: { date: string; amount: number }, pots: OpenPot[]): OpenPot | null {
  const day = 86400e3;
  const t = Date.parse(tx.date);
  const near = (a: number, b: number) => Math.abs(a - b) <= 100;
  return pots
    .filter((p) => p.pending > 0 && Date.parse(p.date) <= t && t - Date.parse(p.date) <= 30 * day)
    .filter((p) => tx.amount <= p.pending + 100 && ((p.own > 0 && near(tx.amount, p.own)) || near(tx.amount, p.pending)))
    .sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
}

/** Una classificació revisada d'abans (la part principal del moviment). */
export interface HistoryEntry {
  type: AllocType;
  category_id: number | null;
  person_id: number | null;
  tag?: string | null;
  /** El moviment era un pagament (import negatiu). */
  was_out: boolean;
  date: string;
  /** true = mateix comerç exacte; false = comerç semblant (mateixa marca, p. ex. «Amazon»). */
  exact: boolean;
}

export interface ClassifyContext {
  rules: Rule[];
  /** Classificacions revisades del mateix comerç (o semblants), de més nova a més antiga. */
  history: HistoryEntry[];
  /** id de categoría por bloque y código interno (shared/codis.ts). */
  categoryId: (block: Block, code: string) => number | null;
  /** Persona cuyo nombre o alias coincide con el nombre del Bizum. */
  personForName: (name: string) => number | null;
  /** Despeses compartides amb amics que encara no s'han cobrat del tot. */
  openPots?: OpenPot[];
  /** El moviment és de la targeta de menjar (p. ex. Ticket Restaurant). */
  mealCard?: boolean;
  /** País dels bancs; si no es diu, Espanya. */
  country?: string;
  /** Preferències de la persona. */
  prefs?: Prefs;
  /** Despeses pròpies recents, per proposar un reemborsament. */
  refundables?: Refundable[];
  /** El que et deu cada persona ara mateix (cèntims positius). */
  owedBy?: (personId: number) => number;
}

// Paraules que no identifiquen el comerç (ciutat, país, passarel·les de pagament, forma jurídica…).
const BRAND_STOP = new Set([
  "es", "esp", "spain", "barcelona", "bcn", "madrid", "alcobendas", "www", "com", "net", "paypal", "pay", "sumup",
  "zettle", "izettle", "the", "de", "del", "la", "el", "els", "les", "los", "las", "i", "y", "c", "s", "l", "d", "e", "sl", "sa", "slu",
  "bizum", "transferencia", "pago", "compra", "tarjeta", "recibo", "cargo",
]);

/** Clau de «marca» per trobar comerços semblants: la primera paraula significativa (4+ lletres). */
export function brandKey(merchantKey: string | null | undefined, stop: string[] = []): string {
  if (!merchantKey || merchantKey.startsWith("bizum ")) return "";
  const w = merchantKey.split(" ").find((x) => x.length >= 4 && !BRAND_STOP.has(x) && !stop.includes(x));
  return w ?? "";
}

// Pistes pel nom del comerç (o el concepte d'un Bizum). Paraules senceres.
const FOOD = /\b(restaurant|restaurante|bar|bars|cafe|cafes|cafeteria|cafeteri|coffee|pizza|pizzeria|burger|burguer|kebab|sushi|ramen|wok|taberna|taverna|bodega|cerveceria|tapas|mcdonalds|mcdonald|telepizza|dominos|glovo|just eat|uber eats|forn|fleca|panaderia|pasteleria|xurreria|granja|braseria|frankfurt|bocateria|sopar|dinar|cena|comida|esmorzar|brunch|vermut|birres|birra|cerveza|comilona|gelateria|heladeria|crep|creperia)\b/;
const MERCHANT_HINTS: [RegExp, string][] = [
  [/\bbicing\b/, "bikeshare"],
  [/\b(parking|parquing|aparcament|aparcamiento|saba|bsm|easypark|telpark|empark|apcoa|interparking|indigo)\b/, "parking"],
  [/\b(repsol|cepsa|galp|petronor|shell|ballenoil|plenoil|petroprix|gasolinera|benzinera|esclatoil|meroil|carburants|itv|lavadero|rentat)\b/, "car"],
  [/\b(vueling|ryanair|iberia|easyjet|renfe|ouigo|iryo|booking|airbnb|hotel|hostal|alsa|blablacar|flights|skyscanner|edreams)\b/, "travel"],
  [/\b(netflix|spotify|hbo|disney|icloud|google one|youtube premium|claude|anthropic|openai|chatgpt|elevenlabs|prime video|dazn|filmin|patreon)\b/, "subscriptions"],
  [/\b(perruqueria|peluqueria|barberia|barber|barbershop)\b/, "hairdresser"],
  [/\b(zara|pull bear|bershka|mango|primark|uniqlo|massimo dutti|springfield|cortefiel|lefties|stradivarius|jack jones|celio|kiabi|scalpers)\b/, "clothes"],
  [/\b(decathlon|gimnas|gimnasio|gym|basic fit|playtomic|padel|anytime fitness)\b/, "sport"],
  [/\b(cinema|cines|yelmo|cinesa|teatre|teatro|ticketmaster|fever|entradas|escape|scaperoom|scape room|bolera)\b/, "leisure"],
  [/\b(mediamarkt|media markt|fnac|pccomponentes|worten|apple store|xiaomi)\b/, "tech"],
  [/\b(tcg|cardmarket|pokemon|magic the gathering|panini|funko|filatelia|numismatica)\b/, "collectibles"],
  [/\b(discoteca|razzmatazz|pub|cocktail|cocteleria|copes|copas)\b/, "nightlife"],
];
/** Per a les categories de les instal·lacions noves. Només compten si cap de les d'abans, ni cap de pròpia, no hi encerta. */
const MORE_HINTS: [RegExp, string][] = [
  [/\b(mercadona|lidl|aldi|carrefour|auchan|alcampo|eroski|consum|caprabo|bonpreu|condis|ahorramas|hipercor|supermercat|supermercado|supermarket|supermarche|supermercato|supermarkt|leclerc|intermarche|monoprix|franprix|conad|esselunga|coop|pingo doce|continente|minipreco|rewe|edeka|kaufland|netto|penny|spar|tesco|sainsbury s|albert heijn|jumbo|delhaize|colruyt|migros|billa|biedronka|willys|rema)\b/, "groceries"],
  [/\b(farmacia|pharmacy|pharmacie|apotheke|apoteket|dentista|dentist|dentiste|zahnarzt|clinica|clinic|clinique|optica|optician|opticien|optiker)\b/, "health"],
  [/\b(endesa|iberdrola|naturgy|holaluz|movistar|vodafone|orange|aigues|enel|edf|engie|eon|vattenfall|telekom|telefonica|fastweb|sfr|bouygues telecom|edp|meo|nos comunicacoes)\b/, "utilities"],
  [/\b(lloguer|alquiler|hipoteca|loyer|affitto|aluguer|miete|ikea|leroy merlin)\b/, "housing"],
  [/\b(uber|bolt|cabify|free now|taxi|metro|tmb|emt|ratp|sncf|trenitalia|italo|atm|deutsche bahn|bvg|carris|total energies|totalenergies|esso|aral|eni|agip|autopista|autoroute|autostrade)\b/, "transport"],
];
// Fora d'Espanya, com es diu el mateix en altres idiomes.
const INTL = {
  food: /\b(ristorante|trattoria|osteria|panetteria|pasticceria|boulangerie|brasserie|bistro|patisserie|bakery|baeckerei|backerei|konditorei|gasthaus|gaststatte|doner|imbiss|lunch|dinner|restauration|restaurante|padaria|pastelaria|tasca|deliveroo|lieferando|just eat|takeaway|wolt|foodora)\b/,
  salary: /\b(payroll|salary|wages|salaire|paie|stipendio|gehalt|lohn|ordenado|vencimento|salario)\b/,
  own: /\b(own account|internal transfer|virement interne|giroconto|entre contas|umbuchung)\b/,
};

// Pistes per la categoria que dona el banc (BBVA). Només les que no són ambigües:
// «sector del automóvil» barreja pàrquing, Bicing i benzina; «supermercados» no té categoria pròpia.
const BANK_HINTS: [RegExp, string][] = [
  [/\b(restauracion|restaurantes|bares|cafeterias?|comida rapida)\b/, "meals_out"],
  [/\b(gasolineras?|combustibles?|carburantes?|talleres?|itv)\b/, "car"],
  [/\b(parkings?|aparcamientos?)\b/, "parking"],
  [/\b(ropa|moda|calzado)\b/, "clothes"],
  [/\b(tecnologia|electronica|informatica)\b/, "tech"],
  [/\b(librerias?|libros)\b/, "books"],
  [/\b(viajes?|hoteles?|alojamientos?|vuelos?|lineas aereas|aerolineas?)\b/, "travel"],
  [/\b(deportes?|gimnasios?)\b/, "sport"],
  [/\b(ocio|cines?|espectaculos?|entretenimiento)\b/, "leisure"],
  [/\b(suscripciones?|streaming)\b/, "subscriptions"],
];

/**
 * Vota entre les classificacions d'abans: només proposa si una opció guanya clarament.
 * Torna null si no n'hi ha o si estan repartides (millor en blanc que equivocada).
 */
export function voteHistory(entries: HistoryEntry[], out: boolean): { pick: HistoryEntry; confidence: number } | null {
  const fits = (h: HistoryEntry) => h.was_out === out && (out ? h.type !== "cobrament" : h.type !== "recuperar");
  const exact = entries.filter((h) => h.exact && fits(h));
  const pool = exact.length ? exact : entries.filter((h) => !h.exact && fits(h));
  if (!pool.length) return null;
  const sorted = [...pool].sort((a, b) => b.date.localeCompare(a.date));
  const votes = new Map<string, { w: number; n: number; pick: HistoryEntry }>();
  let total = 0;
  sorted.forEach((h, i) => {
    const w = 1 / (1 + i * 0.15); // els més recents pesen més (els hàbits canvien)
    const k = `${h.type}|${h.category_id}|${h.person_id}|${h.tag ?? ""}`;
    const v = votes.get(k) ?? { w: 0, n: 0, pick: h };
    v.w += w; v.n++;
    votes.set(k, v);
    total += w;
  });
  const best = [...votes.values()].sort((a, b) => b.w - a.w)[0];
  const share = best.w / total;
  if (exact.length) {
    if (share < 0.6) return null;
    // Un sol precedent: proposta, però no prou segura per confirmar en bloc (≥ 0,8).
    const base = best.n >= 2 ? 0.92 : 0.75;
    return { pick: best.pick, confidence: Math.round(base * share * 100) / 100 };
  }
  // Comerços semblants: més prudència.
  if (share < 0.75 || best.n < 2) return null;
  return { pick: best.pick, confidence: Math.round(0.6 * share * 100) / 100 };
}

function weekday(date: string): number {
  return new Date(date + "T12:00:00Z").getUTCDay(); // 0 = diumenge
}

export function classify(tx: ParsedTx, ctx: ClassifyContext): Suggestion {
  const text = normalizeKey(`${tx.merchant ?? ""} ${tx.description}`);
  const out = tx.amount < 0;

  // 1. Reglas explícitas (gana la más específica).
  const rule = ctx.rules
    .filter((r) => r.pattern && (tx.merchant_key.includes(r.pattern) || text.includes(r.pattern)))
    .sort((a, b) => b.pattern.length - a.pattern.length)[0];
  if (rule) {
    return { type: rule.type, category_id: rule.category_id, person_id: rule.person_id, tag: rule.tag ?? null, confidence: 1, by: "regla", reviewed: true };
  }

  // 1b. Un Bizum rebut després d'una despesa compartida amb amics, d'import semblant a una part.
  if (!out && tx.is_bizum && ctx.openPots?.length && !(tx.bizum_name && ctx.personForName(tx.bizum_name))) {
    const pot = findPot(tx, ctx.openPots);
    if (pot) return { type: "cobrament", category_id: null, person_id: null, ref_tx_id: pot.id, confidence: 0.6, by: "tipus", reviewed: false };
  }

  // 1c. Entren diners de l'import exacte d'una despesa recent teva: probablement te la tornen (un regal…).
  // Si qui envia el Bizum et deu almenys això, és més probable que et torni el deute.
  if (!out && ctx.refundables?.length) {
    const pid = tx.bizum_name ? ctx.personForName(tx.bizum_name) : null;
    const r = findRefund(tx, ctx.refundables);
    if (r && !(pid && (ctx.owedBy?.(pid) ?? 0) >= tx.amount)) {
      return { type: "despesa", category_id: r.category_id, person_id: null, tag: r.tag, ref_tx_id: r.id, month: r.month, confidence: 0.5, by: "reemborsament", reviewed: false };
    }
  }

  // 2. El que vas fer abans amb aquest comerç (o un de la mateixa marca), si hi ha una opció clara.
  if (tx.merchant_key) {
    const v = voteHistory(ctx.history, out);
    if (v) {
      const h = v.pick;
      return { type: h.type, category_id: h.category_id, person_id: h.person_id, tag: h.tag ?? null, confidence: v.confidence, by: "historial", reviewed: false };
    }
  }

  // 3. Tipos especiales detectados por el texto.
  const t = stripAccents(tx.description).toLowerCase(), intl = !!ctx.country && ctx.country !== "ES";
  if (/traspaso|transferencia entre cuentas|cuenta propia/.test(t) || (intl && INTL.own.test(t)) || ctx.prefs?.comptes_propis?.some((x) => t.includes(x))) {
    return { type: "transferencia", category_id: null, person_id: null, confidence: 0.6, by: "tipus", reviewed: false };
  }
  if (!out && (/nomina/.test(t) || (intl && INTL.salary.test(t)))) {
    return { type: "ingres", category_id: ctx.categoryId("ingres", "salary"), person_id: null, confidence: 0.9, by: "tipus", reviewed: false };
  }
  if (!out && /cashback|promocion|bonificacion|reembolso promo|abono promo|recompensa/.test(t)) {
    return { type: "ingres", category_id: ctx.categoryId("ingres", "bonus"), person_id: null, confidence: 0.7, by: "tipus", reviewed: false };
  }
  if (tx.bizum_name && !out) {
    const pid = ctx.personForName(tx.bizum_name);
    if (pid) return { type: "cobrament", category_id: null, person_id: pid, confidence: 0.5, by: "tipus", reviewed: false };
    return { type: "ingres", category_id: null, person_id: null, confidence: 0, by: "cap", reviewed: false };
  }

  if (out) {
    // 4. La targeta de menjar només paga menjar. Si s'ha dit quins dies i a quin preu es dina a la feina,
    // aquests són àpats de feina; la resta (cafès, caps de setmana…), àpats fora.
    const name = normalizeKey(tx.merchant ?? tx.description);
    if (ctx.mealCard) {
      const w = ctx.prefs?.apats_feina;
      const work = !!w && w.dies.includes(weekday(tx.date)) && -tx.amount >= w.min && -tx.amount <= w.max;
      const cid = ctx.categoryId("despesa", work ? "meals_work" : "meals_out") ?? ctx.categoryId("despesa", "meals_out");
      if (cid) return { type: "despesa", category_id: cid, person_id: null, confidence: 0.5, by: "tipus", reviewed: false };
    }
    // 5. Pista pel nom del comerç o el concepte del Bizum.
    if (FOOD.test(name) || (intl && INTL.food.test(name))) {
      const cid = ctx.categoryId("despesa", "meals_out");
      if (cid) return { type: "despesa", category_id: cid, person_id: null, confidence: 0.55, by: "tipus", reviewed: false };
    }
    // Les pistes pròpies de la persona amplien les de la seva categoria; les d'una categoria sense pistes van al final.
    const own = (ctx.prefs?.pistes ?? []).filter(([w]) => ` ${name} `.includes(` ${w} `)).map(([, code]) => code);
    const hint = MERCHANT_HINTS.find(([re, code]) => re.test(name) || own.includes(code))?.[1] ?? own[0] ?? MORE_HINTS.find(([re]) => re.test(name))?.[1];
    const mcid = hint ? ctx.categoryId("despesa", hint) : null;
    if (mcid) return { type: "despesa", category_id: mcid, person_id: null, confidence: 0.55, by: "tipus", reviewed: false };

    // 6. Pista de la categoría del banco.
    if (tx.bank_category) {
      const bc = stripAccents(tx.bank_category).toLowerCase();
      const hit = BANK_HINTS.find(([re]) => re.test(bc));
      const cid = hit ? ctx.categoryId("despesa", hit[1]) : null;
      if (cid) return { type: "despesa", category_id: cid, person_id: null, confidence: 0.45, by: "banc", reviewed: false };
    }
  }

  // 7. Res fiable: en blanc perquè triïs tu (abans anava a «Altres» i semblava una proposta).
  return { type: out ? "despesa" : "ingres", category_id: null, person_id: null, confidence: 0, by: "cap", reviewed: false };
}

// ---------- Compartir ----------

export interface AllocInput {
  type: AllocType;
  category_id: number | null;
  person_id: number | null;
  amount: number;
  month: string;
  ref_tx_id?: number | null;
  tag?: string | null;
}

/** Etiqueta neta: sense espais de més, màxim 40 caràcters; buida = NULL. */
export function cleanTag(t: string | null | undefined): string | null {
  const v = (t ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  return v || null;
}

/**
 * Reparte un gasto: `mine` céntimos (en positivo) son tuyos y el resto se divide a partes iguales
 * entre `people` como «a recuperar». La suma de las imputaciones es siempre el importe.
 */
export function splitShared(
  amount: number,
  mine: number,
  people: number[],
  category_id: number | null,
  month: string,
): AllocInput[] {
  const sign = amount < 0 ? -1 : 1;
  const total = Math.abs(amount);
  const own = Math.max(0, Math.min(total, Math.round(mine)));
  const rest = total - own;
  const out: AllocInput[] = [];
  if (own > 0 || people.length === 0) out.push({ type: "despesa", category_id, person_id: null, amount: sign * (people.length ? own : total), month });
  if (people.length && rest > 0) {
    const base = Math.floor(rest / people.length);
    let extra = rest - base * people.length;
    for (const pid of people) {
      const part = base + (extra > 0 ? 1 : 0);
      if (extra > 0) extra--;
      out.push({ type: "recuperar", category_id, person_id: pid, amount: sign * part, month });
    }
  }
  return out;
}

/** Per sota d'aquest saldo (en cèntims, en valor absolut) un deute es pot saldar d'un toc. */
export const SMALL_DEBT = 100;

/**
 * Salda uns pocs cèntims de deute amb una persona tocant les imputacions d'un sol moviment.
 * `owed` > 0: et deu cèntims → es resten de la imputació «a recuperar» i passen a despesa teva.
 * `owed` < 0: t'ha tornat cèntims de més → es resten del cobrament i passen a ingrés.
 * La suma no canvia; torna null si aquella imputació no ho pot absorbir.
 */
export function settleResidual(
  allocs: AllocInput[],
  index: number,
  owed: number,
  category_id: number | null,
): AllocInput[] | null {
  const a = allocs[index];
  const r = Math.abs(owed);
  if (!a || !owed || r >= SMALL_DEBT || !a.person_id) return null;
  if (owed > 0 && !(a.type === "recuperar" && -a.amount >= r)) return null;
  if (owed < 0 && !(a.type === "cobrament" && a.amount >= r)) return null;
  const out = allocs.map((x) => ({ ...x }));
  const tag = "Arrodoniment deute";
  if (owed > 0) {
    out[index].amount += r;
    out.push({ type: "despesa", category_id: a.category_id ?? category_id, person_id: null, amount: -r, month: a.month, tag });
  } else {
    out[index].amount -= r;
    out.push({ type: "ingres", category_id, person_id: null, amount: r, month: a.month, tag });
  }
  return out.filter((x) => x.amount !== 0);
}

export function allocationsValid(amount: number, allocs: { amount: number }[]): boolean {
  return allocs.length > 0 && allocs.reduce((s, a) => s + a.amount, 0) === amount;
}

// ---------- Métricas del mes ----------

export interface MonthRow {
  month: string;
  type: AllocType;
  category_id: number | null;
  amount: number; // suma con signo
}

export interface MonthTotals {
  ingressos: number;
  despesa: number;
  inversio: number;
  estalvi: number;
  sobrant: number;
  perCategory: Map<number | null, number>; // gasto por categoría (positivo = gasto)
}

export function totalsFor(rows: MonthRow[], month: string): MonthTotals {
  let ingressos = 0, despesa = 0, inversio = 0;
  const perCategory = new Map<number | null, number>();
  for (const r of rows) {
    if (r.month !== month) continue;
    if (r.type === "ingres") ingressos += r.amount;
    else if (r.type === "despesa") {
      despesa += -r.amount; // un gasto es negativo; un reemborsament (positiu) lo reduce
      perCategory.set(r.category_id, (perCategory.get(r.category_id) ?? 0) - r.amount);
    } else if (r.type === "inversio") inversio += -r.amount;
  }
  // Si te'n tornen més del que hi has gastat (reemborsaments), la categoria queda a 0 aquell mes:
  // el sobrant no resta de les altres.
  for (const [k, v] of perCategory) if (v < 0) { despesa -= v; perCategory.set(k, 0); }
  const estalvi = ingressos - despesa;
  return { ingressos, despesa, inversio, estalvi, sobrant: estalvi - inversio, perCategory };
}

export interface Summary {
  month: string;
  totals: Omit<MonthTotals, "perCategory">;
  prev: number;
  lastYear: number;
  varPrev: number | null; // %
  varLastYear: number | null; // %
  pct: { despesa: number; inversio: number; sobrant: number } | null;
  drivers: { category_id: number | null; now: number; before: number; diff: number }[];
}

function pctChange(now: number, before: number): number | null {
  if (!before) return null;
  return Math.round(((now - before) / before) * 1000) / 10;
}

export function monthSummary(rows: MonthRow[], month: string): Summary {
  const cur = totalsFor(rows, month);
  const prev = totalsFor(rows, addMonths(month, -1));
  const ly = totalsFor(rows, addMonths(month, -12));
  const pct = cur.ingressos > 0
    ? {
        despesa: Math.round((cur.despesa / cur.ingressos) * 1000) / 10,
        inversio: Math.round((cur.inversio / cur.ingressos) * 1000) / 10,
        sobrant: Math.round((cur.sobrant / cur.ingressos) * 1000) / 10,
      }
    : null;
  const cats = new Set([...cur.perCategory.keys(), ...prev.perCategory.keys()]);
  const drivers = [...cats]
    .map((c) => {
      const now = cur.perCategory.get(c) ?? 0;
      const before = prev.perCategory.get(c) ?? 0;
      return { category_id: c, now, before, diff: now - before };
    })
    .filter((d) => d.diff !== 0)
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
    .slice(0, 3);
  const { perCategory: _, ...totals } = cur;
  return {
    month,
    totals,
    prev: prev.despesa,
    lastYear: ly.despesa,
    varPrev: pctChange(cur.despesa, prev.despesa),
    varLastYear: pctChange(cur.despesa, ly.despesa),
    pct,
    drivers,
  };
}

// ---------- CSV ----------

export function csvEscape(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][], sep = ";"): string {
  return [header, ...rows].map((r) => r.map(csvEscape).join(sep)).join("\r\n") + "\r\n";
}

export function centsToEuro(c: number): string {
  return (c / 100).toFixed(2).replace(".", ",");
}
