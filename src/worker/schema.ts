// Estructura de la base de dades. S'aplica sola quan el Worker arrenca (db.ts): no cal executar res a mà.
// Els imports són en cèntims enters i amb signe: negatiu vol dir que surten diners.

/** Condició SQL (sobre l'àlies `t`) d'un moviment que compta: no és anterior a la data de tall, si n'hi ha. */
export const LIVE_TX = "COALESCE(t.historic, t.date <= (SELECT value FROM settings WHERE key = 'tall'), 0) = 0";

/** Una migració: les ordres, o una funció que les prepara mirant què hi ha a la base (no hi escriu res). */
export type Migration = string[] | ((db: D1Database) => Promise<D1PreparedStatement[]>);

/** Versió que deixa BASE. Les anteriors només existien abans que l'app fos pública. */
export const BASE_VERSION = 9;

/** Una base nova, sencera. No es toca mai: hi ha bases que ja la tenen. Els canvis van a MIGRATIONS. */
export const BASE: string[] = [
  `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,

  `CREATE TABLE bank_sessions (
    id TEXT PRIMARY KEY,               -- session_id d'Enable Banking
    aspsp TEXT NOT NULL,               -- nom del banc
    valid_until TEXT NOT NULL,         -- quan caduca el permís (ISO)
    status TEXT NOT NULL DEFAULT 'activa',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`,

  `CREATE TABLE accounts (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('banc','manual')),
    session_id TEXT REFERENCES bank_sessions(id),
    eb_uid TEXT UNIQUE,                -- uid del compte a Enable Banking
    iban TEXT,
    active INTEGER NOT NULL DEFAULT 1,
    sync_from TEXT,                    -- primera data que es baixa
    last_booking_date TEXT,            -- data comptable més recent desada
    sync_cursor TEXT,                  -- data per on seguir si una baixada va quedar a mitges
    last_sync_at TEXT,
    last_sync_status TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    code TEXT                          -- meal_card, investment o cash (shared/codis.ts)
  )`,

  `CREATE TABLE categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    block TEXT NOT NULL CHECK (block IN ('ingres','despesa','inversio')),
    archived INTEGER NOT NULL DEFAULT 0,
    sort INTEGER NOT NULL DEFAULT 0,
    description TEXT,
    tag_label TEXT,                    -- si no és NULL, la categoria demana una etiqueta amb aquest nom
    grp TEXT,                          -- grup on va (dos nivells)
    code TEXT,                         -- codis interns de la categoria i del grup (shared/codis.ts)
    grp_code TEXT,
    UNIQUE (name, block)
  )`,

  `CREATE TABLE people (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    aliases TEXT NOT NULL DEFAULT '',  -- com arriba el seu nom del banc, separats per comes
    pinned INTEGER NOT NULL DEFAULT 0, -- surt sempre a les targetes de Revisar
    color INTEGER                      -- color fix del cercle; NULL = segons l'id
  )`,

  `CREATE TABLE transactions (
    id INTEGER PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts(id),
    ext_id TEXT,                       -- entry_reference del banc; NULL si s'ha entrat a mà
    date TEXT NOT NULL,                -- data real (comptable als bancs)
    value_date TEXT,
    amount INTEGER NOT NULL,           -- cèntims amb signe
    currency TEXT NOT NULL DEFAULT 'EUR',
    merchant TEXT,                     -- comerç o contrapart, net
    merchant_key TEXT,                 -- clau normalitzada per a regles i historial
    description TEXT,                  -- concepte
    bank_category TEXT,                -- categoria que dona el banc, si en dona
    status TEXT NOT NULL DEFAULT 'BOOK',
    reviewed INTEGER NOT NULL DEFAULT 0,
    confidence REAL NOT NULL DEFAULT 0,
    suggested_by TEXT,                 -- regla, historial, banc, tipus, cap
    note TEXT,
    raw TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    historic INTEGER,                  -- NULL = segons la data de tall; 0 = compta sempre; 1 = no compta mai
    rebuig TEXT,                       -- per què sembla que el datàfon el va rebutjar
    rebuig_tx INTEGER,                 -- el pagament que es va fer amb l'altra targeta
    UNIQUE (account_id, ext_id)
  )`,
  `CREATE INDEX tx_date ON transactions(date)`,
  `CREATE INDEX tx_review ON transactions(reviewed)`,
  `CREATE INDEX tx_merchant ON transactions(merchant_key)`,

  // Com es reparteix un moviment. La suma de les seves imputacions és sempre l'import.
  `CREATE TABLE allocations (
    id INTEGER PRIMARY KEY,
    tx_id INTEGER NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('despesa','ingres','recuperar','cobrament','transferencia','inversio')),
    category_id INTEGER REFERENCES categories(id),
    person_id INTEGER REFERENCES people(id),
    amount INTEGER NOT NULL,           -- cèntims, amb el mateix signe que el moviment
    month TEXT NOT NULL,               -- mes on compta (AAAA-MM)
    ref_tx_id INTEGER,                 -- la despesa compartida que salda, o la que et tornen
    tag TEXT
  )`,
  `CREATE INDEX alloc_tx ON allocations(tx_id)`,
  `CREATE INDEX alloc_month ON allocations(month)`,
  `CREATE INDEX alloc_ref ON allocations(ref_tx_id)`,
  `CREATE INDEX alloc_tag ON allocations(category_id, tag)`,

  `CREATE TABLE rules (
    id INTEGER PRIMARY KEY,
    pattern TEXT NOT NULL,             -- text (normalitzat) que ha de tenir el comerç o el concepte
    type TEXT NOT NULL,
    category_id INTEGER REFERENCES categories(id),
    person_id INTEGER REFERENCES people(id),
    source TEXT NOT NULL DEFAULT 'usuari',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    tag TEXT
  )`,

  `CREATE TABLE sync_log (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL DEFAULT (datetime('now')),
    account_id INTEGER,
    trigger TEXT NOT NULL,             -- cron o manual
    pages INTEGER NOT NULL DEFAULT 0,
    new_tx INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    detail TEXT
  )`,

  // Canvis ja aplicats que ha enviat l'app (web/src/cua.ts): si en torna a arribar un, no s'aplica dues vegades, i
  // si n'arriba un de més antic que l'últim del mateix moviment, no el trepitja. Una fila amb tx = 0 per canvi i una
  // per cada moviment que toca; fet = quan es va fer al mòbil (ms).
  // No s'esborren mai: un mòbil que ha estat molt de temps apagat encara podria repetir-ne un.
  `CREATE TABLE ops (id TEXT NOT NULL, tx INTEGER NOT NULL, fet INTEGER NOT NULL, PRIMARY KEY (id, tx)) WITHOUT ROWID`,
  `CREATE INDEX ops_tx ON ops(tx, fet)`,

  `CREATE VIEW live_allocations AS SELECT a.* FROM allocations a JOIN transactions t ON t.id = a.tx_id WHERE ${LIVE_TX}`,
];

/**
 * Canvis a l'estructura des de BASE, en ordre: el primer és la versió 10. Només se n'afegeixen al final; una que ja s'ha
 * publicat no es toca, i el codi d'abans ha de poder treballar amb la base nova.
 */
export const MIGRATIONS: Migration[] = [];
export const LAST_VERSION = () => BASE_VERSION + MIGRATIONS.length;
