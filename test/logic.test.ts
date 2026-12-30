import { describe, expect, it } from "vitest";
import {
  brandKey, findPot, findRefund, classify, cleanTag, monthSummary, normalizeKey, parseEbTransaction, splitShared, allocationsValid, settleResidual, toCsv, type ClassifyContext, type HistoryEntry, type MonthRow, type Refundable,
} from "../src/shared/logic";

const cats: Record<string, number> = {
  "despesa|other": 1, "despesa|meals_out": 2, "despesa|travel": 3,
  "despesa|meals_work": 5, "despesa|parking": 6, "despesa|bikeshare": 7, "despesa|car": 8, "despesa|leisure": 9,
  "ingres|salary": 10, "ingres|other": 11, "ingres|bonus": 12,
};
const prefs = { apats_feina: { dies: [1, 2, 3, 4], min: 700, max: 2200 }, comptes_propis: ["bancnou"], pistes: [["zona verda", "parking"]] as [string, string][] };
const ctx = (over: Partial<ClassifyContext> = {}): ClassifyContext => ({
  rules: [],
  history: [],
  categoryId: (b, code) => cats[`${b}|${code}`] ?? null,
  prefs,
  personForName: (n) => (normalizeKey(n).startsWith("marc") ? 7 : null),
  ...over,
});

const h = (o: Partial<HistoryEntry> = {}): HistoryEntry => ({ type: "despesa", category_id: 1, person_id: null, tag: null, was_out: true, date: "2026-10-01", exact: true, ...o });

// Formato de BBVA, con datos inventados.
const card = {
  entry_reference: "ABC1", booking_date: "2026-11-03", value_date: "2026-11-02", status: "BOOK",
  credit_debit_indicator: "DBIT", transaction_amount: { amount: "23.40", currency: "EUR" },
  creditor: { name: "RESTAURANTE CAN PEP S.L." },
  remittance_information: ["Restauración // Pago con tarjeta // RESTAURANTE CAN PEP"],
};
const bizumIn = {
  entry_reference: "ABC2", booking_date: "2026-11-04", status: "BOOK", credit_debit_indicator: "CRDT",
  transaction_amount: { amount: "12.00", currency: "EUR" }, creditor: { name: "ANNA" },
  remittance_information: ["Transferencias // Bizum // Bizum de MARC VIDAL"],
};

describe("parseEbTransaction", () => {
  it("lee un pago con tarjeta de BBVA", () => {
    const t = parseEbTransaction(card);
    expect(t.amount).toBe(-2340);
    expect(t.date).toBe("2026-11-03");
    expect(t.ext_id).toBe("ABC1");
    expect(t.bank_category).toBe("Restauración");
    expect(t.merchant).toBe("Restaurante Can Pep S.l.");
    expect(t.merchant_key).toBe("restaurante can pep");
  });
  it("saca la persona del concepto de un Bizum", () => {
    const t = parseEbTransaction(bizumIn);
    expect(t.amount).toBe(1200);
    expect(t.bizum_name).toBe("Marc Vidal");
    expect(t.merchant_key).toBe("bizum marc vidal");
  });
});

describe("classify", () => {
  it("usa la categoría del banco como pista", () => {
    const s = classify(parseEbTransaction({ ...card, creditor: { name: "CAN PEP" } }), ctx());
    expect(s).toMatchObject({ type: "despesa", category_id: 2, by: "banc", reviewed: false });
  });
  it("una regla tuya gana y da el movimiento por revisado", () => {
    const s = classify(parseEbTransaction(card), ctx({ rules: [{ id: 1, pattern: "can pep", type: "despesa", category_id: 3, person_id: null }] }));
    expect(s).toMatchObject({ category_id: 3, by: "regla", reviewed: true });
  });
  it("copia lo que hiciste la última vez con el comercio", () => {
    const s = classify(parseEbTransaction(card), ctx({ history: [h({ category_id: 4 })] }));
    expect(s).toMatchObject({ category_id: 4, by: "historial" });
    expect(s.confidence).toBeLessThan(0.8); // un sol precedent no es confirma en bloc
  });
  it("amb diversos precedents iguals la proposta és segura", () => {
    const s = classify(parseEbTransaction(card), ctx({ history: [h({ category_id: 4 }), h({ category_id: 4, date: "2026-09-01" })] }));
    expect(s).toMatchObject({ category_id: 4, by: "historial" });
    expect(s.confidence).toBeGreaterThanOrEqual(0.8);
  });
  it("si els precedents estan repartits no en tria cap", () => {
    const t = parseEbTransaction({ ...card, creditor: { name: "AMAZON EU" }, remittance_information: ["Compras // Pago con tarjeta // AMAZON"] });
    const s = classify(t, ctx({ history: [h({ category_id: 4 }), h({ category_id: 3, date: "2026-09-01" }), h({ category_id: 2, date: "2026-08-01" })] }));
    expect(s.by).not.toBe("historial");
  });
  it("un comerç de la mateixa marca només compta si n'hi ha prou i coincideixen", () => {
    const t = parseEbTransaction({ ...card, creditor: { name: "AMAZON EU" }, remittance_information: ["Compras // Pago con tarjeta // AMAZON"] });
    expect(classify(t, ctx({ history: [h({ category_id: 4, exact: false })] })).by).not.toBe("historial");
    expect(classify(t, ctx({ history: [h({ category_id: 4, exact: false }), h({ category_id: 4, exact: false, date: "2026-09-01" })] })))
      .toMatchObject({ category_id: 4, by: "historial" });
  });
  it("no copia d'un moviment de signe contrari", () => {
    const t = parseEbTransaction({ ...card, creditor: { name: "ZZZ" }, remittance_information: ["ZZZ"] });
    expect(classify(t, ctx({ history: [h({ type: "ingres", category_id: 11, was_out: false })] })).by).not.toBe("historial");
    expect(classify(t, ctx({ history: [h({ type: "ingres", category_id: 11, was_out: true })] })))
      .toMatchObject({ type: "ingres", category_id: 11, by: "historial" });
  });
  it("proposa pel nom del comerç: pàrquing, Bicing, restaurant", () => {
    const mk = (name: string, bank = "PAGO CON TARJETA EN SECTOR DEL AUTOMOVIL") => parseEbTransaction({ ...card, creditor: { name }, remittance_information: [`${bank} // ${name}`] });
    expect(classify(mk("ZONA VERDA CENTRE ES"), ctx())).toMatchObject({ category_id: 6 });
    expect(classify(mk("BICING CENTRE ES"), ctx())).toMatchObject({ category_id: 7 });
    expect(classify(mk("EXEMPLE BURGER", "X"), ctx())).toMatchObject({ category_id: 2 });
  });
  it("Edenred: dinar de dilluns a dijous a preu de menú és àpat de feina; la resta, àpats fora", () => {
    const t = { ...parseEbTransaction({ ...card, creditor: { name: "XALOC" } }), date: "2026-12-09", amount: -1480 }; // dimecres
    expect(classify(t, ctx({ mealCard: true }))).toMatchObject({ category_id: 5 });
    expect(classify({ ...t, date: "2026-12-12" }, ctx({ mealCard: true }))).toMatchObject({ category_id: 2 }); // dissabte
    expect(classify({ ...t, amount: -240 }, ctx({ mealCard: true }))).toMatchObject({ category_id: 2 }); // un cafè
    expect(classify(t, ctx({ mealCard: true, prefs: {} }))).toMatchObject({ category_id: 2 }); // sense preferències, tot és àpat fora
  });
  it("«promoción comercial» no és oci", () => {
    const t = parseEbTransaction({ ...card, creditor: { name: "PROMOCION PLAN123" }, remittance_information: ["Retención promoción comercial // PROMOCION PLAN123"] });
    expect(classify(t, ctx()).category_id).toBeNull();
  });
  it("brandKey ignora ciutat, país i passarel·les", () => {
    expect(brandKey("paypal botigaexemple")).toBe("botigaexemple");
    expect(brandKey("www amazon um ly m")).toBe("amazon");
    expect(brandKey("bizum sopar")).toBe("");
    expect(brandKey("riera forn")).toBe("riera");
    expect(brandKey("riera forn", ["riera"])).toBe("forn");
  });
  it("un Bizum recibido de alguien conocido se propone como cobro", () => {
    const s = classify(parseEbTransaction(bizumIn), ctx());
    expect(s).toMatchObject({ type: "cobrament", person_id: 7 });
  });
  it("detecta la nómina y las transferencias a otro banco propio", () => {
    const nomina = parseEbTransaction({ ...bizumIn, remittance_information: ["Nómina // Abono // NOMINA EMPRESA"], transaction_amount: { amount: "2000" } });
    expect(classify(nomina, ctx())).toMatchObject({ type: "ingres", category_id: 10 });
    const mi = parseEbTransaction({ ...card, creditor: { name: "ANNA" }, remittance_information: ["Transferencias // Transferencia // BANCNOU"] });
    expect(classify(mi, ctx()).type).toBe("transferencia");
  });
  it("sense pista queda en blanc amb confiança 0", () => {
    const t = parseEbTransaction({ ...card, creditor: null, remittance_information: ["ALIPAY 12345"] });
    expect(classify(t, ctx())).toMatchObject({ type: "despesa", category_id: null, confidence: 0, by: "cap" });
  });
});

describe("splitShared (casos de aceptación del plan)", () => {
  it("100 € con un 40 % propio: 40 de gasto y 60 a recuperar", () => {
    const a = splitShared(-10000, 4000, [5], 2, "2026-11");
    expect(a).toEqual([
      { type: "despesa", category_id: 2, person_id: null, amount: -4000, month: "2026-11" },
      { type: "recuperar", category_id: 2, person_id: 5, amount: -6000, month: "2026-11" },
    ]);
    expect(allocationsValid(-10000, a)).toBe(true);
  });
  it("50 € íntegramente para un progenitor: 0 de gasto propio", () => {
    const a = splitShared(-5000, 0, [1], 2, "2026-11");
    expect(a).toEqual([{ type: "recuperar", category_id: 2, person_id: 1, amount: -5000, month: "2026-11" }]);
  });
  it("reparte los céntimos sobrantes sin perder nada", () => {
    const a = splitShared(-1000, 333, [1, 2], 2, "2026-11");
    expect(a.map((x) => x.amount)).toEqual([-333, -334, -333]);
    expect(allocationsValid(-1000, a)).toBe(true);
  });
});

describe("monthSummary", () => {
  const rows: MonthRow[] = [
    { month: "2026-11", type: "ingres", category_id: 10, amount: 200000 },
    { month: "2026-11", type: "despesa", category_id: 2, amount: -50000 },
    { month: "2026-11", type: "despesa", category_id: 3, amount: -30000 },
    { month: "2026-11", type: "recuperar", category_id: 2, amount: -6000 },   // no cuenta como gasto
    { month: "2026-11", type: "cobrament", category_id: null, amount: 6000 }, // ni como ingreso
    { month: "2026-11", type: "transferencia", category_id: null, amount: -100000 },
    { month: "2026-11", type: "inversio", category_id: 20, amount: -40000 },
    { month: "2026-10", type: "despesa", category_id: 2, amount: -40000 },
    { month: "2025-11", type: "despesa", category_id: 2, amount: -100000 },
  ];
  it("calcula gasto, ahorro, sobrante y variaciones", () => {
    const s = monthSummary(rows, "2026-11");
    expect(s.totals).toEqual({ ingressos: 200000, despesa: 80000, inversio: 40000, estalvi: 120000, sobrant: 80000 });
    expect(s.varPrev).toBe(100);
    expect(s.varLastYear).toBe(-20);
    expect(s.pct).toEqual({ despesa: 40, inversio: 20, sobrant: 40 });
    expect(s.drivers[0]).toMatchObject({ category_id: 3, diff: 30000 });
  });
  it("una devolución imputada al mes de la compra reduce el gasto", () => {
    const s = monthSummary([...rows, { month: "2026-11", type: "despesa", category_id: 3, amount: 10000 }], "2026-11");
    expect(s.totals.despesa).toBe(70000);
  });  it("si te'n tornen més del que hi has gastat, la categoria queda a 0 i no resta de les altres", () => {
    const s = monthSummary([...rows, { month: "2026-11", type: "despesa", category_id: 3, amount: 45000 }], "2026-11");
    expect(s.totals.despesa).toBe(50000); // només la categoria 2
    expect(s.drivers.some((d) => d.now < 0)).toBe(false);
  });
});

describe("reemborsaments", () => {
  const r = (o: Partial<Refundable> = {}): Refundable => ({ id: 50, date: "2026-12-10", own: 4500, returned: 0, category_id: 9, tag: null, month: "2026-12", ...o });
  const gift = { ...bizumIn, entry_reference: "R1", booking_date: "2026-12-27", transaction_amount: { amount: "45.00", currency: "EUR" }, remittance_information: ["Transferencias // Bizum // Bizum de LAIA ROCA"] };
  it("troba la despesa de l'import exacte, la més recent", () => {
    expect(findRefund({ date: "2026-12-27", amount: 4500 }, [r({ id: 1, date: "2026-12-01" }), r({ id: 2 }), r({ id: 3, own: 4600 })])?.id).toBe(2);
  });
  it("no proposa res si l'import no quadra, si és massa antiga o posterior", () => {
    expect(findRefund({ date: "2026-12-27", amount: 4000 }, [r()])).toBeNull();
    expect(findRefund({ date: "2027-04-01", amount: 4500 }, [r()])).toBeNull();
    expect(findRefund({ date: "2026-12-01", amount: 4500 }, [r()])).toBeNull();
    expect(findRefund({ date: "2026-12-27", amount: 300 }, [r({ own: 300 })])).toBeNull(); // massa petit
  });
  it("té en compte el que ja te n'han tornat", () => {
    expect(findRefund({ date: "2026-12-27", amount: 2000 }, [r({ returned: 2500 })])?.id).toBe(50);
    expect(findRefund({ date: "2026-12-27", amount: 4500 }, [r({ returned: 2500 })])).toBeNull();
  });
  it("un Bizum de l'import d'una despesa recent es proposa com a reemborsament, al mes de la despesa", () => {
    const s = classify(parseEbTransaction(gift), ctx({ refundables: [r({ month: "2026-11", tag: "Rita" })] }));
    expect(s).toMatchObject({ type: "despesa", category_id: 9, tag: "Rita", ref_tx_id: 50, month: "2026-11", by: "reemborsament", reviewed: false });
    expect(s.confidence).toBeLessThan(0.8);
  });
  it("si qui l'envia et deu almenys això, és un cobrament de deute", () => {
    const debt = { ...gift, remittance_information: ["Transferencias // Bizum // Bizum de MARC VIDAL"] };
    const s = classify(parseEbTransaction(debt), ctx({ refundables: [r()], owedBy: () => 6000 }));
    expect(s.type).toBe("cobrament");
    const s2 = classify(parseEbTransaction(debt), ctx({ refundables: [r()], owedBy: () => 0 }));
    expect(s2).toMatchObject({ type: "despesa", ref_tx_id: 50 });
  });
  it("una regla teva guanya", () => {
    const s = classify(parseEbTransaction(gift), ctx({ refundables: [r()], rules: [{ id: 1, pattern: "laia", type: "ingres", category_id: 11, person_id: null }] }));
    expect(s).toMatchObject({ type: "ingres", by: "regla" });
  });
  it("un pagament no es proposa mai com a reemborsament", () => {
    const s = classify(parseEbTransaction({ ...card, transaction_amount: { amount: "45.00", currency: "EUR" } }), ctx({ refundables: [r()] }));
    expect(s.type).toBe("despesa");
    expect(s.ref_tx_id ?? null).toBeNull();
  });
});

it("CSV con punto y coma y comillas", () => {
  expect(toCsv(["a", "b"], [["x;y", 'di "hola"']])).toBe('a;b\r\n"x;y";"di ""hola"""\r\n');
});

it("no toma tu propio nombre como comercio (BBVA en Bizum y transferencias)", () => {
  const raw = { entry_reference: "X", booking_date: "2026-10-29", credit_debit_indicator: "DBIT", transaction_amount: { amount: "500" }, creditor: { name: "ANNA" }, remittance_information: ["Transferencias // Transferencia realizada // BANC EXEMPLE"] };
  expect(parseEbTransaction(raw).merchant).toBe("Anna");
  const t = parseEbTransaction(raw, ["ANNA PUJOL"]);
  expect(t.merchant).toBe("Banc Exemple");
  expect(t.merchant_key).toBe("banc exemple");
});

describe("Bizum BBVA", () => {
  const base = (desc: string, dir: "DBIT" | "CRDT") => ({
    transaction_amount: { amount: "13.50", currency: "EUR" }, credit_debit_indicator: dir,
    creditor: { name: dir === "DBIT" ? "*****" : "ANNA;PUJOL;SERRA" }, debtor: { name: dir === "DBIT" ? "ANNA;PUJOL;SERRA" : "*****" },
    remittance_information: [desc], booking_date: "2026-11-09", entry_reference: "x",
  });
  it("usa el concepte com a nom", () => {
    const t = parseEbTransaction(base("BIZUM // OTROS // ENVIADO: Entrades concert", "DBIT"), ["ANNA"]);
    expect(t.merchant).toBe("Bizum: Entrades concert");
    expect(t.merchant_key).toBe("bizum entrades concert");
  });
  it("posa - si no hi ha concepte", () => {
    const t = parseEbTransaction(base("BIZUM // OTROS // RECIBIDO:", "CRDT"), ["ANNA"]);
    expect(t.merchant).toBe("Bizum: -");
    expect(t.merchant_key).toBe("");
  });
  it("manté el nom quan el concepte és 'Bizum de X'", () => {
    const t = parseEbTransaction(base("BIZUM // OTROS // RECIBIDO: Bizum de MARC", "CRDT"), ["ANNA"]);
    expect(t.merchant).toBe("Bizum: Marc");
  });
});

describe("findPot", () => {
  const pots = [
    { id: 1, date: "2026-11-08", own: 3000, pending: 9000 },
    { id: 2, date: "2026-09-01", own: 2000, pending: 2000 },
  ];
  it("troba la despesa recent amb import d'una part", () => {
    expect(findPot({ date: "2026-11-09", amount: 3000 }, pots)?.id).toBe(1);
  });
  it("no proposa despeses massa antigues ni imports estranys", () => {
    expect(findPot({ date: "2026-11-09", amount: 2000 }, pots)).toBeNull();
    expect(findPot({ date: "2026-11-09", amount: 1234 }, pots)).toBeNull();
  });
});

describe("etiquetes", () => {
  const base = { categoryId: () => null, personForName: () => null };
  const tx = { ext_id: "x", date: "2026-12-01", value_date: null, amount: -1234, currency: "EUR", merchant: "Exemplia* Musica Pro", merchant_key: "exemplia musica pro", description: "PAGO CON TARJETA", bank_category: null, status: "BOOK", bizum_name: null } as any;
  it("una regla porta la seva etiqueta", () => {
    const s = classify(tx, { ...base, history: [], rules: [{ id: 1, pattern: "exemplia", type: "despesa", category_id: 10, person_id: null, tag: "Música" }] });
    expect(s).toMatchObject({ category_id: 10, tag: "Música", by: "regla" });
  });
  it("l'historial copia l'etiqueta de l'últim cop", () => {
    const s = classify(tx, { ...base, rules: [], history: [h({ category_id: 10, tag: "Música" })] });
    expect(s).toMatchObject({ category_id: 10, tag: "Música", by: "historial" });
  });
  it("neteja l'etiqueta", () => {
    expect(cleanTag("  Saragossa   nov ")).toBe("Saragossa nov");
    expect(cleanTag("   ")).toBeNull();
    expect(cleanTag(undefined)).toBeNull();
    expect(cleanTag("x".repeat(60))!.length).toBe(40);
  });
});

describe("settleResidual (saldar cèntims)", () => {
  const rec = { type: "recuperar" as const, category_id: null, person_id: 1, amount: -6620, month: "2026-11" };
  const cob = { type: "cobrament" as const, category_id: null, person_id: 1, amount: 19600, month: "2026-12" };
  it("et deu cèntims: passen a despesa teva", () => {
    const out = settleResidual([rec], 0, 35, 20)!;
    expect(out).toEqual([{ ...rec, amount: -6585 }, { type: "despesa", category_id: 20, person_id: null, amount: -35, month: "2026-11", tag: "Arrodoniment deute" }]);
    expect(allocationsValid(-6620, out)).toBe(true);
  });
  it("t'ha tornat cèntims de més: passen a ingrés", () => {
    const out = settleResidual([cob], 0, -45, 4)!;
    expect(out[0].amount).toBe(19555);
    expect(out[1]).toMatchObject({ type: "ingres", category_id: 4, amount: 45 });
    expect(allocationsValid(19600, out)).toBe(true);
  });
  it("no salda 1 € o més, ni amb la imputació equivocada", () => {
    expect(settleResidual([rec], 0, 100, 20)).toBeNull();
    expect(settleResidual([rec], 0, -45, 4)).toBeNull();
    expect(settleResidual([{ ...cob, amount: 30 }], 0, -45, 4)).toBeNull();
  });
});
