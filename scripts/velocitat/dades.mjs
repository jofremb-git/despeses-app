// Dades inventades en quantitat realista per mesurar: 5 anys i uns 6.500 moviments, sempre els mateixos.
// Les fa servir scripts/velocitat/mesura.mjs, només contra la seva base local.

import { sqlBase } from "../demo-base.mjs";

export const CLAU = "mesura-mesura-mesura-mesura-mesura-mesura-0";
let llavor = 7;
const rnd = () => ((llavor = (llavor * 48271) % 2147483647) / 2147483647);
const tria = (a) => a[Math.floor(rnd() * a.length)];
const q = (s) => (s == null ? "NULL" : typeof s === "number" ? String(s) : `'${String(s).replace(/'/g, "''")}'`);

const COMERC = [
  ["Mercat Central", "Àpats fora", 4, 40], ["Restaurant La Tasca", "Àpats fora", 9, 45], ["Cafeteria del Port", "Àpats fora", 2, 8],
  ["Forn Sant Jordi", "Àpats fora", 2, 9], ["Benzinera Nord", "Cotxe", 30, 80], ["Aparcament Centre", "Parking", 3, 20],
  ["Bicing", "Bicing", 2, 5], ["Gimnàs Olímpic", "Esport", 35, 45], ["Cinema Rex", "Oci", 8, 25], ["Sala Nova", "Festa", 10, 45],
  ["Botiga de Roba", "Roba", 15, 120], ["Electrònica Bit", "Tecnologia", 20, 400], ["Llibreria Pròleg", "Llibres", 8, 40],
  ["Aerolínia Blava", "Viatjar", 40, 300], ["Hotel Mirador", "Viatjar", 60, 350], ["Música en línia", "Serveis en línia", 10, 11],
  ["Vídeo en línia", "Serveis en línia", 9, 14], ["Regals Marta", "Regals", 10, 60], ["Basar Sol", "Altres", 2, 30],
];

export function sqlDades(avui = new Date()) {
  const out = [sqlBase()], tx = [], al = [];
  const dia = (n) => new Date(Date.UTC(avui.getUTCFullYear(), avui.getUTCMonth(), avui.getUTCDate() - n)).toISOString().slice(0, 10);
  const cat = (n, b = "despesa") => `(SELECT id FROM categories WHERE name = ${q(n)} AND block = '${b}')`;
  const caduca = dia(-150) + "T00:00:00Z";
  out.push(`INSERT INTO bank_sessions (id, aspsp, valid_until) VALUES ('m-a','Banc A',${q(caduca)}),('m-b','Banc B',${q(caduca)});`);
  out.push(`INSERT INTO accounts (id, name, kind, session_id, eb_uid, iban, last_sync_at, last_sync_status, last_booking_date) VALUES
    (10,'Banc A','banc','m-a','u1','ES00 0000 0000 0000 0000 1234',datetime('now','-3 hours'),'ok',${q(dia(1))}),
    (11,'Banc B','banc','m-b','u2','ES00 0000 0000 0000 0000 5678',datetime('now','-3 hours'),'ok',${q(dia(2))});`);
  out.push(`INSERT INTO people (id, name) VALUES (20,'Marta'),(21,'Laura'),(22,'Pol'),(23,'Jan');`);
  out.push(`INSERT INTO settings (key, value) VALUES ('aspsp_logos', '{"at":9000000000000,"map":{}}') ON CONFLICT(key) DO UPDATE SET value = excluded.value;`);
  for (const [c] of COMERC.slice(0, 12)) out.push(`INSERT INTO rules (pattern, type, category_id) SELECT ${q(c.toLowerCase())}, 'despesa', ${cat(COMERC.find((x) => x[0] === c)[1])};`);
  let id = 1000;
  const afegeix = (n, compte, euros, nom, parts, rev = 1) => {
    const d = dia(n), a = Math.round(euros * 100), k = nom.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const raw = JSON.stringify({ entry_reference: `m${id}`, transaction_amount: { amount: Math.abs(euros).toFixed(2), currency: "EUR" }, credit_debit_indicator: a < 0 ? "DBIT" : "CRDT", creditor: { name: nom }, remittance_information: [`COMPRA TARJ. 5402XXXXXXXX1234 ${nom.toUpperCase()}-BARCELONA`], booking_date: d, value_date: d, status: "BOOK" });
    tx.push(`(${id},${compte},'m${id}',${q(d)},${a},${q(nom)},${q(k)},${q("COMPRA TARJ. " + nom.toUpperCase())},${rev},${rev ? 1 : 0.6},'historial',${q(raw)})`);
    let resta = a;
    parts.forEach((p, i) => { const im = i === parts.length - 1 ? resta : Math.round(a * p.f); resta -= im; al.push(`(${id},'${p.t}',${p.c ?? "NULL"},${p.p ?? "NULL"},${im},${q(d.slice(0, 7))},${p.r ?? "NULL"},${q(p.tag)})`); });
    return id++;
  };
  for (let n = 5 * 365; n >= 0; n--) {
    const d = Number(dia(n).slice(8));
    if (d === 28) afegeix(n, 10, 2400, "Nòmina", [{ t: "ingres", c: cat("Sou", "ingres") }]);
    if (d === 3) afegeix(n, 10, -400, "Fons indexat", [{ t: "inversio", c: cat("Fons global", "inversio") }]);
    const quants = Math.floor(rnd() * 6) + 1;
    for (let i = 0; i < quants; i++) {
      const [nom, c, lo, hi] = tria(COMERC), e = -(Math.round((lo + rnd() * (hi - lo)) * 100) / 100), r = rnd(), compte = rnd() < 0.75 ? 10 : 11;
      const tag = c === "Viatjar" ? tria(["Lisboa", "Roma", "Berlín", "París"]) : c === "Serveis en línia" ? nom.split(" ")[0] : null;
      const rev = n < 6 && rnd() < 0.8 ? 0 : 1;
      if (r < 0.03) afegeix(n, compte, e, nom, [{ t: "despesa", c: cat(c), f: 0.5, tag }, { t: "recuperar", p: 20 + Math.floor(rnd() * 4) }], rev);
      else if (r < 0.045) { const pot = afegeix(n, compte, e, nom, [{ t: "despesa", c: cat(c), f: 0.25, tag }, { t: "recuperar", c: cat(c) }]); if (n > 5) afegeix(n - 1, 10, -e * 0.75, "Bizum: sopar", [{ t: "cobrament", r: pot }]); }
      else if (r < 0.07) afegeix(n, 10, -e / 2, "Bizum: deute", [{ t: "cobrament", p: 20 + Math.floor(rnd() * 4) }]);
      else afegeix(n, compte, e, nom, [{ t: "despesa", c: cat(c), tag }], rev);
    }
  }
  for (let i = 0; i < tx.length; i += 80) out.push(`INSERT INTO transactions (id,account_id,ext_id,date,amount,merchant,merchant_key,description,reviewed,confidence,suggested_by,raw) VALUES ${tx.slice(i, i + 80).join(",")};`);
  for (let i = 0; i < al.length; i += 80) out.push(`INSERT INTO allocations (tx_id,type,category_id,person_id,amount,month,ref_tx_id,tag) VALUES ${al.slice(i, i + 80).join(",")};`);
  return { sql: out.join("\n"), moviments: tx.length };
}
