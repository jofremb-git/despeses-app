// Pagaments que envia la drecera de l'iPhone (automatització «Transacció» d'Apple Wallet)
// quan es paga amb la targeta Ticket Restaurant d'Edenred.
import { msg } from "./idiomes";
import { parseAmount, parseDate } from "./import";

export interface ApplePayInput {
  /** Comerç tal com el dona Wallet («Merchant»). */
  comerc?: unknown;
  /** Import tal com el dona Wallet («Amount»): «12,50 €», «€12.50», 12.5… Sempre és un pagament. */
  import?: unknown;
  /** Data opcional («Date» de la transacció). Si no hi és, avui (hora peninsular). */
  data?: unknown;
  /** Identificador que posa la drecera (data i hora del pagament): si arriba dues vegades, no es duplica. */
  id?: unknown;
}

export interface ApplePayPayment {
  date: string;
  amount: number; // cèntims, negatiu
  merchant: string;
  /** Identificador net de la drecera, si n'hi ha. */
  id?: string;
}

/** Data d'avui a Espanya peninsular, «2026-12-12». */
export function todayMadrid(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Valida i normalitza el que arriba de la drecera. Torna un missatge d'error en català si no és vàlid. */
export function parseApplePay(b: ApplePayInput, now: Date = new Date()): ApplePayPayment | { error: string } {
  const cents = parseAmount(b?.import);
  if (!Number.isFinite(cents) || cents === 0) return { error: msg("Import no vàlid") };
  if (Math.abs(cents) > 100000) return { error: msg("Import massa gran per a Edenred") };
  const merchant = String(b?.comerc ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || "Edenred";
  let date = todayMadrid(now);
  if (b?.data !== undefined && b?.data !== null && String(b.data).trim() !== "") {
    const s = String(b.data).trim();
    const iso = /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : parseDate(s.split(/[ ,T]/)[0]);
    if (!iso) return { error: msg("Data no vàlida") };
    date = iso;
  }
  const id = String(b?.id ?? "").replace(/[^0-9A-Za-z:_.,+-]/g, "").slice(0, 64);
  return id ? { date, amount: -Math.abs(cents), merchant, id } : { date, amount: -Math.abs(cents), merchant };
}

// ---------- Notificació de Wallet (disparador «Notificación» d'iOS 27) ----------
// Amb aquest disparador la drecera salta quan arriba la notificació de Wallet, és a dir, quan el banc ja ha respost.
// La drecera envia el text de la notificació tal com el rep (en base64, perquè té salts de línia) i aquí se'n treu
// el comerç i l'import. Exemples: «EDENRED ESPAÑA / CAN PEP. Barcelona, Barcelona / 14,20 €» i
// «EDENRED ESPAÑA / Bar Nou. Barcelona, Barcelona / Rechazado por el banco • 98,40 €».

export type WalletNotice = { comerc: string; import: string } | { ignorat: string };

/** Decodifica el base64 de la drecera com a UTF-8. */
export function decodeB64(b64: string): string {
  const bin = atob(String(b64).replace(/\s+/g, ""));
  return new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)));
}

export function parseWalletNotice(text: string): WalletNotice {
  const t = String(text ?? "");
  if (!/edenred|ticket\s*restaurant/i.test(t)) return { ignorat: msg("No és de la Ticket Restaurant") };
  if (/rechaz|denegad|declin|rebutj|rehus/i.test(t)) return { ignorat: msg("Rebutjat al datàfon: no s'ha afegit") };
  const amounts = [...t.matchAll(/(\d{1,4}(?:[.,]\d{1,2})?)\s*€|€\s*(\d{1,4}(?:[.,]\d{1,2})?)/g)];
  const last = amounts.at(-1);
  if (!last) return { ignorat: msg("Sense import a la notificació") };
  const importText = `${last[1] ?? last[2]} €`;
  const lines = t.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean)
    .filter((l) => !/edenred|ticket\s*restaurant/i.test(l) && !/^[-+]?\s*€?\s*[\d.,]+\s*€?$/.test(l));
  // «CAN PEP. Barcelona, Barcelona» → «CAN PEP»
  const comerc = (lines[0] ?? "").split(/\.\s|,\s/)[0].replace(/\.$/, "").trim();
  return { comerc, import: importText };
}
