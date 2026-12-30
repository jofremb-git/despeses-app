// Categories, comptes i persones inventats per a les bases de prova: una base nova neix sense.
// Els identificadors són fixos: demo-seed.mjs i velocitat/dades.mjs hi compten.
const q = (s) => (s == null ? "NULL" : typeof s === "number" ? String(s) : `'${String(s).replace(/'/g, "''")}'`);
const vals = (rows) => rows.map((r) => `(${r.map(q).join(",")})`).join(",\n ");

// [id, nom, bloc, ordre, grup, codi, codi del grup, etiqueta, descripció]
const CATEGORIES = [
  [1, "Sou", "ingres", 0, null, "salary"], [2, "Targeta de menjar", "ingres", 1, null, "meal_benefit"],
  [3, "Bonificacions", "ingres", 2, null, "bonus"], [4, "Altres", "ingres", 3, null, "other"],
  [8, "Àpats fora", "despesa", 0, "Menjar", "meals_out", "g_food"], [28, "Àpats de feina", "despesa", 1, "Menjar", "meals_work", "g_food"],
  [7, "Cotxe", "despesa", 0, "Transport", "car", "g_transport", null, "Benzina, ITV, neteja i reparacions"],
  [5, "Parking", "despesa", 1, "Transport", "parking", "g_transport"], [6, "Bicing", "despesa", 2, "Transport", "bikeshare", "g_transport"],
  [16, "Esport", "despesa", 0, "Esport", "sport", "g_sport"],
  [15, "Oci", "despesa", 0, "Oci i aficions", "leisure", "g_leisure"], [14, "Festa", "despesa", 1, "Oci i aficions", "nightlife", "g_leisure"],
  [18, "Col·leccions", "despesa", 2, "Oci i aficions", "collectibles", "g_leisure"],
  [11, "Roba", "despesa", 0, "Compres", "clothes", "g_shopping"], [12, "Tecnologia", "despesa", 1, "Compres", "tech", "g_shopping"],
  [13, "Llibres", "despesa", 2, "Compres", "books", "g_shopping"],
  [10, "Serveis en línia", "despesa", 0, "Subscripcions", "subscriptions", "g_subscriptions", "Subscripció", "Cada servei, com a etiqueta"],
  [17, "Viatjar", "despesa", 0, "Viatges", "travel", "g_travel", "Destinació", "Transport, allotjament i despeses de viatge"],
  [19, "Regals", "despesa", 0, "Regals i altres", "gifts", "g_other"], [20, "Altres", "despesa", 1, "Regals i altres", "other", "g_other"],
  [22, "Fons global", "inversio", 0, "Fons d'inversió", null, "g_funds"], [23, "Bons", "inversio", 1, "Fons d'inversió", null, "g_funds"],
  [26, "Or", "inversio", 0, "Alternatius", null, "g_alternatives"],
];

export const sqlBase = () => [
  // Com si ja s'hagués passat l'assistent del primer cop.
  "DELETE FROM settings WHERE key = 'assistent';",
  `INSERT INTO categories (id, name, block, sort, grp, code, grp_code, tag_label, description) VALUES ${vals(CATEGORIES.map((c) => [...c, null, null, null].slice(0, 9)))};`,
  `INSERT INTO accounts (id, name, kind, code) VALUES (1,'Efectiu','manual','cash'),(2,'Targeta de menjar','manual','meal_card');`,
  `INSERT INTO people (id, name, pinned, color) VALUES (1,'Pau',1,0),(2,'Rita',1,1);`,
].join("\n");
