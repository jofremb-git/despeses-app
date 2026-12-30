// Categories amb què comença una instal·lació nova. Es creen un sol cop, en l'idioma triat; després són de cadascú i es
// poden canviar o arxivar. El codi (shared/codis.ts) és el que fa servir la classificació: no canvia mai.
import type { Block } from "./logic";
import { TAG_NAMES, type InitialLang } from "./idiomes";

type Names = Record<InitialLang, string>;
const n = (ca: string, es: string, en: string, fr: string, it: string, pt: string, de: string): Names => ({ ca, es, en, fr, it, pt, de });

export interface Initial { code: string; block: Block; name: Names; /** Etiqueta que demana la categoria. */ tag?: Names; /** Només si es té targeta de menjar. */ meal?: boolean }

export const INITIAL_CATEGORIES: Initial[] = [
  { block: "despesa", code: "groceries", name: n("Supermercat", "Supermercado", "Groceries", "Courses", "Spesa", "Supermercado", "Lebensmittel") },
  { block: "despesa", code: "meals_out", name: n("Restaurants i bars", "Restaurantes y bares", "Eating out", "Restaurants et bars", "Ristoranti e bar", "Restaurantes e bares", "Essen gehen") },
  { block: "despesa", code: "housing", name: n("Casa", "Casa", "Home", "Logement", "Casa", "Casa", "Wohnen") },
  { block: "despesa", code: "utilities", name: n("Llum, aigua i internet", "Luz, agua e internet", "Bills and utilities", "Énergie, eau et internet", "Luce, acqua e internet", "Luz, água e internet", "Strom, Wasser und Internet") },
  { block: "despesa", code: "transport", name: n("Transport", "Transporte", "Transport", "Transport", "Trasporti", "Transportes", "Verkehr") },
  { block: "despesa", code: "health", name: n("Salut", "Salud", "Health", "Santé", "Salute", "Saúde", "Gesundheit") },
  { block: "despesa", code: "sport", name: n("Esport", "Deporte", "Sport", "Sport", "Sport", "Desporto", "Sport") },
  { block: "despesa", code: "fun", name: n("Oci", "Ocio", "Leisure", "Loisirs", "Tempo libero", "Lazer", "Freizeit") },
  { block: "despesa", code: "shopping", name: n("Compres", "Compras", "Shopping", "Achats", "Acquisti", "Compras", "Einkäufe") },
  { block: "despesa", code: "care", name: n("Cura personal", "Cuidado personal", "Personal care", "Soins personnels", "Cura personale", "Cuidados pessoais", "Körperpflege") },
  { block: "despesa", code: "subscriptions", name: n("Subscripcions", "Suscripciones", "Subscriptions", "Abonnements", "Abbonamenti", "Subscrições", "Abos"), tag: TAG_NAMES.subscription },
  { block: "despesa", code: "travel", name: n("Viatges", "Viajes", "Travel", "Voyages", "Viaggi", "Viagens", "Reisen"), tag: TAG_NAMES.destination },
  { block: "despesa", code: "gifts", name: n("Regals", "Regalos", "Gifts", "Cadeaux", "Regali", "Presentes", "Geschenke") },
  { block: "despesa", code: "other", name: n("Altres", "Otros", "Other", "Autres", "Altro", "Outros", "Sonstiges") },
  { block: "ingres", code: "salary", name: n("Sou", "Sueldo", "Salary", "Salaire", "Stipendio", "Salário", "Gehalt") },
  { block: "ingres", code: "meal_benefit", meal: true, name: n("Targeta de menjar", "Tarjeta de comida", "Meal card", "Titres-restaurant", "Buoni pasto", "Cartão refeição", "Essenszuschuss") },
  { block: "ingres", code: "bonus", name: n("Promocions", "Promociones", "Rewards", "Primes et promotions", "Premi e promozioni", "Promoções", "Prämien") },
  { block: "ingres", code: "other", name: n("Altres", "Otros", "Other", "Autres", "Altro", "Outros", "Sonstiges") },
  { block: "inversio", code: "funds", name: n("Fons", "Fondos", "Funds", "Fonds", "Fondi", "Fundos", "Fonds") },
  { block: "inversio", code: "stocks", name: n("Accions", "Acciones", "Stocks", "Actions", "Azioni", "Ações", "Aktien") },
];

export const INITIAL_CASH = n("Efectiu", "Efectivo", "Cash", "Espèces", "Contanti", "Dinheiro", "Bargeld");
export const INITIAL_MEAL_CARD = n("Targeta de menjar", "Tarjeta de comida", "Meal card", "Titres-restaurant", "Buoni pasto", "Cartão refeição", "Essenskarte");
