import { afterEach, describe, expect, it } from "vitest";
import { hasCents, parseEuros, usa } from "../web/src/fmt";

const llegeix = (casos: Record<string, number>) => { for (const [x, v] of Object.entries(casos)) expect(parseEuros(x), x).toBe(v); };
afterEach(() => usa("EUR", "ca-ES"));

describe("imports escrits a mà", () => {
  it("amb coma decimal", () => {
    usa("EUR", "ca-ES");
    llegeix({ "12,30": 1230, "12.30": 1230, "1.234": 123400, "1.234,5": 123450, "1,234.50": 123450, "12,345": 1235, ",5": 50, ",500": 50, "0.500": 50, "12,50.": 1250, "12,": 1200, "1.234.567": 123456700, "-5": -500, "12,5 €": 1250, "1234,56": 123456 });
    expect([parseEuros(""), parseEuros(",")]).toEqual([NaN, NaN]);
  });
  it("amb punt decimal", () => {
    usa("GBP", "en-GB");
    llegeix({ "12.30": 1230, "1,234": 123400, "1,234.5": 123450, "12.345": 1235, "£7": 700, "12,30": 1230 });
  });
  it("una moneda sense cèntims no en desa", () => {
    usa("ISK", "is-IS"); expect(hasCents()).toBe(false);
    llegeix({ "12,5": 1300, "1.250": 125000 });
  });
});
