// Importació d'extractes (CSV o Excel) quan un banc no es pot connectar.
// Tot és pur: el navegador llegeix el fitxer i el servidor només rep files netes.

import { normalizeKey, stripAccents } from "./logic";

export interface ImportRow { date: string; amount: number; description: string }
export interface ColumnMap { header: number; date: number; desc: number; amount: number; debit: number; credit: number }

const norm = (v: unknown) => stripAccents(String(v ?? "")).toLowerCase().trim();
const DATE_RE = /^(fecha( (de )?(operacion|contable|movimiento))?|data( (d'|de )?operacio)?|f\. ?operacion|date|booking date)$/;
const DATE_LOOSE = /fecha|data|date/;
const VALUE_DATE = /valor/;
const DESC_RE = /concepto|concepte|descripci|detalle|movimiento|moviment|comercio|establecimiento|description|observaciones/;
const AMOUNT_RE = /^(importe|import|amount|cantidad|importe \(eur\)|importe eur|import \(eur\)|euros?)$/;
const AMOUNT_LOOSE = /importe|import|amount|cantidad/;
const DEBIT_RE = /cargo|debe|gasto|debit|reintegro|salida/;
const CREDIT_RE = /abono|haber|ingreso|credit|entrada/;

/** Busca la fila de capçalera i les columnes de data, concepte i import. */
export function detectColumns(rows: unknown[][]): ColumnMap | null {
  for (let h = 0; h < Math.min(rows.length, 25); h++) {
    const cells = (rows[h] ?? []).map(norm);
    const find = (strict: RegExp, loose?: RegExp, not?: RegExp) => {
      let i = cells.findIndex((c) => strict.test(c) && !(not && not.test(c)));
      if (i < 0 && loose) i = cells.findIndex((c) => loose.test(c) && !(not && not.test(c)));
      return i;
    };
    const date = find(DATE_RE, DATE_LOOSE, VALUE_DATE) >= 0 ? find(DATE_RE, DATE_LOOSE, VALUE_DATE) : find(DATE_LOOSE);
    const desc = find(DESC_RE);
    const amount = find(AMOUNT_RE, AMOUNT_LOOSE, /saldo/);
    const debit = amount < 0 ? find(DEBIT_RE) : -1;
    const credit = amount < 0 ? find(CREDIT_RE) : -1;
    if (date >= 0 && desc >= 0 && (amount >= 0 || (debit >= 0 && credit >= 0))) return { header: h, date, desc, amount, debit, credit };
  }
  return null;
}

/** «-1.234,56 €», «1,234.56», «12,3» o un número d'Excel → cèntims. NaN si no és un import. */
export function parseAmount(v: unknown): number {
  if (typeof v === "number") return Math.round(v * 100);
  // Fora espais, apòstrofs de milers i la moneda, davant o darrere («12,50 zł», «CHF 1'234.50», «45 kr.»).
  let s = String(v ?? "").replace(/[\s'’]/g, "").replace(/^([-+(]?)(?:\p{L}{1,3}\.?\p{Sc}?|\p{Sc})/u, "$1").replace(/(?:\p{L}{1,3}\.?|\p{Sc})(\)?-?)$/u, "$1");
  if (!s) return NaN;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.endsWith("-")) { neg = true; s = s.slice(0, -1); }
  const lastComma = s.lastIndexOf(","), lastDot = s.lastIndexOf(".");
  if (/^-?\d{1,3}(,\d{3}){2,}$/.test(s)) s = s.replace(/,/g, "");
  else if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
  else if (lastDot > lastComma && lastComma >= 0) s = s.replace(/,/g, "");
  else if (lastDot >= 0 && /^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, "");
  if (!/^[-+]?\d+(\.\d+)?$/.test(s)) return NaN;
  const n = Math.round(parseFloat(s) * 100);
  return neg ? -Math.abs(n) : n;
}

/** «31/10/2026», «31-10-26», «2026-10-31», Date o número de sèrie d'Excel → «2026-10-31». */
export function parseDate(v: unknown): string | null {
  const iso = (y: number, m: number, d: number) =>
    y > 1990 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null;
  if (v instanceof Date && !isNaN(v.getTime())) return iso(v.getFullYear(), v.getMonth() + 1, v.getDate());
  if (typeof v === "number" && v > 30000 && v < 80000) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400e3);
    return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const s = String(v ?? "").trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  return null;
}

/** Converteix les files del full en moviments. Les files que no són moviments (totals, buides) es descarten. */
export function toImportRows(rows: unknown[][], map: ColumnMap): { rows: ImportRow[]; skipped: number } {
  const out: ImportRow[] = [];
  let skipped = 0;
  for (const r of rows.slice(map.header + 1)) {
    if (!r || r.every((c) => c === null || c === undefined || String(c).trim() === "")) continue;
    const date = parseDate(r[map.date]);
    let amount: number;
    if (map.amount >= 0) amount = parseAmount(r[map.amount]);
    else {
      const d = parseAmount(r[map.debit]), c = parseAmount(r[map.credit]);
      amount = (isNaN(c) ? 0 : Math.abs(c)) - (isNaN(d) ? 0 : Math.abs(d));
      if (isNaN(d) && isNaN(c)) amount = NaN;
    }
    const description = String(r[map.desc] ?? "").replace(/\s+/g, " ").trim();
    if (!date || isNaN(amount) || amount === 0) { skipped++; continue; }
    out.push({ date, amount, description });
  }
  return { rows: out, skipped };
}

/** Separa un CSV (detecta «;», «,» o tabulador i respecta les cometes). */
export function parseCsv(text: string): string[][] {
  text = text.replace(/^﻿/, "");
  const first = text.split(/\r?\n/).slice(0, 5).join("\n");
  const sep = [";", "\t", ","].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/**
 * Identificador estable d'una fila importada: el mateix moviment en dos fitxers que se solapen
 * dona el mateix identificador. `n` distingeix moviments idèntics del mateix dia dins d'un fitxer.
 */
export function importIds(rows: ImportRow[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const base = `${r.date}|${r.amount}|${normalizeKey(r.description).slice(0, 40)}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return `imp:${base}|${n}`;
  });
}
