// Genera dades de prova (inventades) per a la base local de `wrangler dev`, per fer QA de la interfície.
// Ús: node scripts/demo-seed.mjs > /tmp/seed.sql && npx wrangler d1 execute DB --local --file /tmp/seed.sql
import { sqlBase } from "./demo-base.mjs";

const q = (s) => (s == null ? "NULL" : `'${String(s).replace(/'/g, "''")}'`);
const out = [sqlBase()];
out.push(`INSERT INTO bank_sessions (id, aspsp, valid_until) VALUES ('demo-bbva','BBVA','2027-06-01T00:00:00Z'),('demo-sab','Banco Sabadell','2027-06-15T00:00:00Z');`);
out.push(`INSERT INTO accounts (id, name, kind, session_id, eb_uid, iban, last_sync_at, last_sync_status, last_booking_date) VALUES
 (10,'BBVA','banc','demo-bbva','u1','ES00 0182 0000 0000 0000 1234',datetime('now','-3 hours'),'ok',date('now','-1 day')),
 (11,'Sabadell','banc','demo-sab','u2','ES00 0081 0000 0000 0000 5678',datetime('now','-3 hours'),'ok',date('now','-2 day'));`);
// [compte, dies enrere, import €, comerç, concepte, tipus, categoria, persona, revisat, confiança]
const rows = [
  [10, 1, -12.4, "Mercadona", "COMPRA TARJ. MERCADONA", "despesa", 8, null, 0, 0.55],
  [10, 1, -38.9, "Restaurant La Tasca", "COMPRA TARJ. LA TASCA", "despesa", 8, null, 0, 0.4],
  [10, 2, 25, "Bizum: sopar", "BIZUM DE MARTA", "cobrament", null, null, 0, 0.2],
  [11, 2, -9.99, "Netflix", "NETFLIX.COM", "despesa", 10, null, 1, 0.95],
  [10, 3, -64.3, "Repsol", "COMPRA TARJ. REPSOL", "despesa", 7, null, 0, 0.8],
  [10, 4, -129.0, "Decathlon", "COMPRA TARJ. DECATHLON", "despesa", 16, null, 0, 0.5],
  [10, 5, -2.5, "Bicing", "BICING ABONAMENT", "despesa", 6, null, 1, 0.99],
  [10, 6, -300, "MyInvestor", "TRANSFERENCIA A MYINVESTOR", "inversio", 22, null, 1, 0.9],
  [11, 7, -45.0, "Amazon", "AMAZON EU SARL", "despesa", 12, null, 0, 0.3],
  [10, 8, -18.0, "Cinesa", "COMPRA TARJ. CINESA", "despesa", 15, null, 1, 0.9],
  [10, 9, 2150, "Nòmina", "NOMINA EMPRESA SL", "ingres", 1, null, 1, 1],
  [10, 10, -60, "Bizum: regal Rita", "BIZUM A RITA", "despesa", 19, 2, 1, 0.9],
  [10, 12, -22.8, "Glovo", "GLOVO APP", "despesa", 8, null, 1, 0.8],
  [11, 14, -14.95, "Spotify", "SPOTIFY AB", "despesa", 10, null, 1, 0.99],
  [10, 16, -88.0, "Zara", "COMPRA TARJ. ZARA", "despesa", 11, null, 1, 0.8],
  [10, 20, -35.5, "Botiga Exemple", "BOTIGA EXEMPLE", "despesa", 18, null, 1, 0.9],
  [10, 25, -12.0, "SABA Parking", "SABA APARCAMENT", "despesa", 5, null, 1, 0.9],
  [10, 28, -54.2, "Restaurant Can Exemple", "COMPRA TARJ. CAN EXEMPLE", "despesa", 8, null, 1, 0.8],
  [10, 31, 2150, "Nòmina", "NOMINA EMPRESA SL", "ingres", 1, null, 1, 1],
  [10, 33, -300, "MyInvestor", "TRANSFERENCIA A MYINVESTOR", "inversio", 22, null, 1, 0.9],
  [10, 35, -71.3, "Repsol", "COMPRA TARJ. REPSOL", "despesa", 7, null, 1, 0.9],
  [10, 38, -240.0, "Vueling", "VUELING AIRLINES", "despesa", 17, null, 1, 0.8],
  [10, 40, -19.9, "Mercadona", "COMPRA TARJ. MERCADONA", "despesa", 8, null, 1, 0.9],
  [11, 44, -9.99, "Netflix", "NETFLIX.COM", "despesa", 10, null, 1, 0.95],
  [10, 47, -42.0, "Sala Exemple", "SALA EXEMPLE", "despesa", 14, null, 1, 0.8],
];
let id = 100;
for (const [acc, d, eur, m, desc, type, cat, person, rev, conf] of rows) {
  const cents = Math.round(eur * 100);
  out.push(`INSERT INTO transactions (id, account_id, ext_id, date, amount, merchant, merchant_key, description, reviewed, confidence, suggested_by) VALUES (${id}, ${acc}, 'demo${id}', date('now','-${d} day'), ${cents}, ${q(m)}, ${q(m.toLowerCase())}, ${q(desc)}, ${rev}, ${conf}, 'historial');`);
  out.push(`INSERT INTO allocations (tx_id, type, category_id, person_id, amount, month) VALUES (${id}, '${type}', ${cat ?? "NULL"}, ${person ?? "NULL"}, ${cents}, strftime('%Y-%m', date('now','-${d} day')));`);
  id++;
}
// Una despesa compartida amb la Rita: part a recuperar.
out.push(`INSERT INTO transactions (id, account_id, ext_id, date, amount, merchant, merchant_key, description, reviewed, confidence) VALUES (${id}, 10, 'demo${id}', date('now','-11 day'), -8000, 'El Corte Inglés', 'el corte ingles', 'COMPRA TARJ. EL CORTE INGLES', 1, 1);`);
out.push(`INSERT INTO allocations (tx_id, type, category_id, person_id, amount, month) VALUES (${id}, 'despesa', 19, NULL, -4000, strftime('%Y-%m', date('now','-11 day'))), (${id}, 'recuperar', NULL, 2, -4000, strftime('%Y-%m', date('now','-11 day')));`);
console.log(out.join("\n"));
