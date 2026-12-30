import { describe, expect, it } from "vitest";
import { detectColumns, importIds, parseAmount, parseCsv, parseDate, toImportRows } from "../src/shared/import";

describe("importació", () => {
  it("llegeix imports en formats habituals", () => {
    expect(parseAmount("-1.234,56 €")).toBe(-123456);
    expect(parseAmount("12,3")).toBe(1230);
    expect(parseAmount("1,234.56")).toBe(123456);
    expect(parseAmount(-7.5)).toBe(-750);
    expect(parseAmount("1.000")).toBe(100000);
    expect(parseAmount("")).toBeNaN();
    for (const [x, v] of [["45,00 kr", 4500], ["-1 234,50 SEK", -123450], ["12,50 zł", 1250], ["CHF 1'234.50", 123450], ["£12.50", 1250], ["-US$3.20", -320], ["1.250 kr.", 125000], ["(12,00 €)", -1200], ["1,234,567", 123456700]] as const)
      expect(parseAmount(x), x).toBe(v);
    for (const x of ["Saldo 100", "Total", "kr"]) expect(parseAmount(x), x).toBeNaN();
  });
  it("llegeix dates", () => {
    expect(parseDate("31/10/2026")).toBe("2026-10-31");
    expect(parseDate("2026-10-31")).toBe("2026-10-31");
    expect(parseDate("01-11-26")).toBe("2026-11-01");
    expect(parseDate(46326)).toBe("2026-10-31");
    expect(parseDate("Saldo")).toBeNull();
  });
  it("detecta les columnes d'un CSV amb capçalera desplaçada", () => {
    const t = parseCsv("Cuenta;ES00 1234\n\nFecha de operación;Fecha valor;Concepto;Importe;Saldo\n31/10/2026;31/10/2026;Compra fondo Exemple;-100,00;900,00\n02/11/2026;02/11/2026;Transferencia recibida;250,00;1150,00\n");
    const m = detectColumns(t)!;
    expect(m).toMatchObject({ header: 2, date: 0, desc: 2, amount: 3 });
    const { rows } = toImportRows(t, m);
    expect(rows).toEqual([
      { date: "2026-10-31", amount: -10000, description: "Compra fondo Exemple" },
      { date: "2026-11-02", amount: 25000, description: "Transferencia recibida" },
    ]);
  });
  it("accepta càrrec i abonament en columnes separades", () => {
    const t = [["Fecha", "Descripción", "Cargo", "Abono"], ["03/11/2026", "Menú oficina", "9,50", ""], ["04/11/2026", "Recarga", "", "160"]];
    const m = detectColumns(t)!;
    expect(toImportRows(t, m).rows.map((r) => r.amount)).toEqual([-950, 16000]);
  });
  it("dona el mateix identificador als moviments repetits entre fitxers", () => {
    const a = [{ date: "2026-11-01", amount: -300, description: "Café" }, { date: "2026-11-01", amount: -300, description: "Café" }];
    const ids = importIds(a);
    expect(ids[0]).not.toBe(ids[1]);
    expect(importIds([a[0]])[0]).toBe(ids[0]);
  });
});
