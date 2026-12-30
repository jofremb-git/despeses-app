import { describe, expect, it } from "vitest";
import { decodeB64, parseApplePay, parseWalletNotice, todayMadrid } from "../src/shared/applepay";

const now = new Date("2026-12-12T23:30:00Z"); // ja és dia 13 a Madrid

describe("pagaments d'Edenred amb Apple Pay", () => {
  it("llegeix l'import en els formats de Wallet i el posa en negatiu", () => {
    expect(parseApplePay({ comerc: "Bar Pepe", import: "12,50 €" }, now)).toEqual({ date: "2026-12-13", amount: -1250, merchant: "Bar Pepe" });
    expect(parseApplePay({ comerc: "Bar", import: "€12.50" }, now)).toMatchObject({ amount: -1250 });
    expect(parseApplePay({ comerc: "Bar", import: 9.9 }, now)).toMatchObject({ amount: -990 });
    expect(parseApplePay({ comerc: "Bar", import: "-7,00" }, now)).toMatchObject({ amount: -700 });
  });
  it("fa servir la data de Wallet si n'hi ha", () => {
    expect(parseApplePay({ comerc: "Bar", import: "5", data: "2026-12-01T13:05:00+01:00" }, now)).toMatchObject({ date: "2026-12-01" });
    expect(parseApplePay({ comerc: "Bar", import: "5", data: "01/12/2026, 13:05" }, now)).toMatchObject({ date: "2026-12-01" });
    expect(parseApplePay({ comerc: "Bar", import: "5", data: "ahir" }, now)).toEqual({ error: "Data no vàlida" });
  });
  it("rebutja imports buits o absurds i posa un nom si falta el comerç", () => {
    expect(parseApplePay({ comerc: "Bar", import: "" }, now)).toEqual({ error: "Import no vàlid" });
    expect(parseApplePay({ comerc: "Bar", import: "0" }, now)).toEqual({ error: "Import no vàlid" });
    expect(parseApplePay({ comerc: "Bar", import: "5000" }, now)).toEqual({ error: "Import massa gran per a Edenred" });
    expect(parseApplePay({ import: "3" }, now)).toMatchObject({ merchant: "Edenred" });
  });
  it("conserva l'identificador de la cua de la drecera, net", () => {
    expect(parseApplePay({ comerc: "Bar", import: "5", id: "2026-12-17T13:05:00 <x>" }, now)).toMatchObject({ id: "2026-12-17T13:05:00x" });
    expect(parseApplePay({ comerc: "Bar", import: "5" }, now)).not.toHaveProperty("id");
  });
  it("calcula avui en hora peninsular", () => {
    expect(todayMadrid(new Date("2026-07-01T22:30:00Z"))).toBe("2026-07-02");
  });
});

describe("notificació de Wallet (disparador Notificación)", () => {
  it("treu el comerç i l'import d'un pagament aprovat", () => {
    expect(parseWalletNotice("EDENRED ESPAÑA\nCAN PEP. Barcelona, Barcelona\n14,20 €")).toEqual({ comerc: "CAN PEP", import: "14,20 €" });
    expect(parseWalletNotice("EDENRED ESPAÑA CAN PEP. Barcelona, Barcelona 14,20 €")).toMatchObject({ import: "14,20 €" });
  });
  it("ignora els rebutjats i les d'altres targetes", () => {
    expect(parseWalletNotice("EDENRED ESPAÑA\nBar Nou. Barcelona, Barcelona\nRechazado por el banco • 98,40 €")).toHaveProperty("ignorat");
    expect(parseWalletNotice("BBVA\nBar Nou. Barcelona, Barcelona\n98,40 €")).toHaveProperty("ignorat");
    expect(parseWalletNotice("EDENRED ESPAÑA\nCAN PEP")).toHaveProperty("ignorat");
  });
  it("decodifica el base64 de la drecera en UTF-8", () => {
    const b64 = Buffer.from("EDENRED ESPAÑA\nCAN PEP. Barcelona\n14,20 €", "utf8").toString("base64");
    expect(decodeB64(b64)).toBe("EDENRED ESPAÑA\nCAN PEP. Barcelona\n14,20 €");
  });
});
