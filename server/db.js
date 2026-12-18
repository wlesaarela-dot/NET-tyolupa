// Tietokanta: SQLite (Node.js:n sisäänrakennettu node:sqlite)
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });

const db = new DatabaseSync(process.env.DB_FILE || path.join(DATA_DIR, 'tyolupa.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS orgs (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('customer','contractor')),
  business_id TEXT,
  join_code TEXT UNIQUE NOT NULL,
  display_token TEXT UNIQUE,
  settings TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Tilaajan ja urakoitsijan välinen yhteys
CREATE TABLE IF NOT EXISTS org_links (
  customer_id INTEGER NOT NULL REFERENCES orgs(id),
  contractor_id INTEGER NOT NULL REFERENCES orgs(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (customer_id, contractor_id)
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  role TEXT NOT NULL CHECK (role IN ('admin','supervisor','engineer','operator','contractor_admin','worker')),
  password_hash TEXT,           -- NULL = kutsuttu, ei vielä rekisteröitynyt
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
-- Osastot / tuotantolinjat (tilannekuvan ja listojen rajaus)
CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  name TEXT NOT NULL
);
-- Lukkorekisteri: lukon avaimen NFC-tagin tunniste (UID) → lukon numero
CREATE TABLE IF NOT EXISTS lock_tags (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  uid TEXT NOT NULL,
  lock_no TEXT NOT NULL COLLATE NOCASE,
  note TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (org_id, uid),
  UNIQUE (org_id, lock_no)
);
CREATE TABLE IF NOT EXISTS plants (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  name TEXT NOT NULL,
  location TEXT,
  description TEXT
);
-- Konekanta / laitepositiot (hierarkkinen)
CREATE TABLE IF NOT EXISTS equipment (
  id INTEGER PRIMARY KEY,
  plant_id INTEGER NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES equipment(id) ON DELETE SET NULL,
  position TEXT NOT NULL,       -- laitepositio, esim. 310-P-101
  name TEXT NOT NULL,
  type TEXT,
  energy_sources TEXT,          -- kuvaus energialähteistä
  notes TEXT
);
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  plant_id INTEGER REFERENCES plants(id) ON DELETE CASCADE,
  equipment_id INTEGER REFERENCES equipment(id) ON DELETE CASCADE,
  folder TEXT NOT NULL DEFAULT 'Yleiset',  -- esim. 'PI-kaaviot'
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime TEXT,
  size INTEGER,
  uploaded_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- NET = nollaenergiatila
CREATE TABLE IF NOT EXISTS net_forms (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  plant_id INTEGER REFERENCES plants(id),
  number TEXT,
  equipment_id INTEGER REFERENCES equipment(id) ON DELETE SET NULL, -- pääpositio (NET-kirjasto)
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','scheduled','isolating','ready','release_requested','releasing','released','template')),
  sent_by INTEGER REFERENCES users(id),  -- lähetetty kentälle lukittavaksi
  sent_at TEXT,
  template_name TEXT,
  created_by INTEGER REFERENCES users(id),
  ready_by INTEGER REFERENCES users(id),
  ready_at TEXT,
  release_requested_by INTEGER REFERENCES users(id),
  release_requested_at TEXT,
  release_reason TEXT,
  released_by INTEGER REFERENCES users(id),
  released_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS net_points (
  id INTEGER PRIMARY KEY,
  net_id INTEGER NOT NULL REFERENCES net_forms(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL DEFAULT 0,
  equipment_id INTEGER REFERENCES equipment(id),
  point TEXT NOT NULL,           -- erotuskohta, esim. pääkytkin Q1
  energy_type TEXT NOT NULL,     -- sähkö, paine, hydrauliikka, ...
  method TEXT NOT NULL,          -- lukitus, sokeointi, ...
  lock_no TEXT,
  manual_valve INTEGER NOT NULL DEFAULT 0, -- käsiventtiili: todistuskuva
  photo_skipped INTEGER NOT NULL DEFAULT 0, -- kuitattu ilman suositeltua kuvaa
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','isolated','verified','removed')),
  isolated_by INTEGER REFERENCES users(id), isolated_at TEXT,
  verified_by INTEGER REFERENCES users(id), verified_at TEXT,
  removed_by INTEGER REFERENCES users(id), removed_at TEXT,
  note TEXT
);
-- Todistuskuvat erotuskohdista (operaattori ottaa tabletilla)
CREATE TABLE IF NOT EXISTS net_point_photos (
  point_id INTEGER NOT NULL REFERENCES net_points(id) ON DELETE CASCADE,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (point_id, file_id)
);
CREATE TABLE IF NOT EXISTS net_files (
  net_id INTEGER NOT NULL REFERENCES net_forms(id) ON DELETE CASCADE,
  file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  PRIMARY KEY (net_id, file_id)
);
CREATE TABLE IF NOT EXISTS permits (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES orgs(id),
  plant_id INTEGER REFERENCES plants(id),
  equipment_id INTEGER REFERENCES equipment(id),
  contractor_id INTEGER REFERENCES orgs(id),
  number TEXT,
  type TEXT NOT NULL CHECK (type IN ('general','hot','tank','excavation')),
  work_number TEXT,              -- työnumero (tuntiseuranta)
  title TEXT NOT NULL,
  description TEXT,
  location TEXT,
  valid_from TEXT,
  valid_to TEXT,
  requires_net INTEGER NOT NULL DEFAULT 0,
  net_id INTEGER REFERENCES net_forms(id),
  checklist TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','waiting_net','approved','completed','cancelled','template')),
  template_name TEXT,
  created_by INTEGER REFERENCES users(id),
  approved_by INTEGER REFERENCES users(id), approved_at TEXT,
  completed_by INTEGER REFERENCES users(id), completed_at TEXT,
  warned_expiring INTEGER NOT NULL DEFAULT 0,
  warned_expired INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS permit_workers (
  permit_id INTEGER NOT NULL REFERENCES permits(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  PRIMARY KEY (permit_id, user_id)
);
-- Työmaalupa: urakoitsija hakee tilaajalta työntekijälleen
CREATE TABLE IF NOT EXISTS site_permits (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES orgs(id),
  contractor_id INTEGER NOT NULL REFERENCES orgs(id),
  worker_id INTEGER NOT NULL REFERENCES users(id),
  valid_from TEXT NOT NULL,
  valid_to TEXT NOT NULL,
  induction_date TEXT,           -- perehdytys
  card_info TEXT,                -- esim. työturvallisuus-, tulityökortti
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','revoked')),
  applied_by INTEGER REFERENCES users(id),
  decided_by INTEGER REFERENCES users(id), decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS hour_entries (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES orgs(id),
  contractor_id INTEGER NOT NULL REFERENCES orgs(id),
  worker_id INTEGER NOT NULL REFERENCES users(id),
  work_number TEXT NOT NULL,
  permit_id INTEGER REFERENCES permits(id),
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  hours REAL NOT NULL,
  description TEXT,
  warning TEXT,                  -- esim. 'Ei voimassa olevaa työlupaa'
  status TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','approved','rejected')),
  entered_by INTEGER REFERENCES users(id),
  decided_by INTEGER REFERENCES users(id), decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  level TEXT NOT NULL DEFAULT 'info',
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  org_id INTEGER,
  user_id INTEGER,
  entity TEXT NOT NULL,
  entity_id INTEGER,
  action TEXT NOT NULL,
  details TEXT,
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
-- Hälytä apua: avunpyyntö sovelluksen sisällä. Ei korvaa hätänumeroon soittamista.
CREATE TABLE IF NOT EXISTS alarms (
  id INTEGER PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES orgs(id),          -- tilaaja (tehdas), jonka valvomo hälytyksen saa
  user_id INTEGER NOT NULL REFERENCES users(id),        -- avun pyytäjä
  permit_id INTEGER REFERENCES permits(id) ON DELETE SET NULL,
  kind TEXT,                                            -- injury, fire, gas, other tai NULL
  loc_level TEXT, loc_pillar TEXT, loc_door TEXT,       -- sijainti: taso, pilari, lähin ovi
  elsewhere INTEGER NOT NULL DEFAULT 0,                 -- 1 = pyytäjä ei ole luvan työkohteessa
  note TEXT,
  recipients TEXT NOT NULL DEFAULT '[]',                -- JSON: käyttäjät, joille hälytys lähti
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','cancelled','closed')),
  end_reason TEXT, ended_by INTEGER REFERENCES users(id), ended_at TEXT,
  client_id TEXT,                                       -- selaimen tunniste: uudelleenlähetys ei tee toista hälytystä
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS alarms_org ON alarms(org_id, status);
CREATE TABLE IF NOT EXISTS alarm_acks (
  alarm_id INTEGER NOT NULL REFERENCES alarms(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL,
  PRIMARY KEY (alarm_id, user_id)
);
`);

// ---------- Siirrot olemassa oleviin tietokantoihin ----------
const columns = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
const addColumn = (table, name, def) => { if (!columns(table).includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`); };
addColumn('net_forms', 'equipment_id', 'INTEGER REFERENCES equipment(id) ON DELETE SET NULL');
addColumn('net_forms', 'sent_by', 'INTEGER REFERENCES users(id)');
addColumn('net_forms', 'sent_at', 'TEXT');
addColumn('net_points', 'manual_valve', 'INTEGER NOT NULL DEFAULT 0');
addColumn('net_points', 'photo_skipped', 'INTEGER NOT NULL DEFAULT 0');
// Lukon tunnistus: NFC-tagin UID ja tapa ('nfc' = luettu tagista, 'manual' = syötetty käsin)
addColumn('net_points', 'lock_uid', 'TEXT');
addColumn('net_points', 'lock_source', 'TEXT');
// NET-lomakkeen lukituspisteen tyyppi (server/net-kinds.js): ryhmä Käyttö/Sähkö/Automaatio ja tyypin omat kentät
addColumn('net_points', 'kind', 'TEXT');        // turvakytkin, kasiventtiili, paakytkin, automaatio, muu ... (NULL = vanha kohta)
addColumn('net_points', 'setting', 'TEXT');     // erotusasento: auki / kiinni (venttiilit)
addColumn('net_points', 'normal_pos', 'TEXT');  // käsiventtiilin normaaliasento: auki / kiinni
addColumn('net_points', 'measures', 'TEXT');    // automaatio: JSON ["liitin","mek","paine","pakko"]
// Osastot: laitteelle (periytyy alalaitteille), työluvalle ja NET-listalle; käyttäjän näkymäasetukset
addColumn('equipment', 'department_id', 'INTEGER REFERENCES departments(id) ON DELETE SET NULL');
addColumn('permits', 'department_id', 'INTEGER REFERENCES departments(id) ON DELETE SET NULL');
addColumn('net_forms', 'department_id', 'INTEGER REFERENCES departments(id) ON DELETE SET NULL');
addColumn('users', 'prefs', "TEXT NOT NULL DEFAULT '{}'");
// NET-tilan aikataulu: suunniteltu lukitus (alku) ja purku (loppu). Aikataulutettu lista ('scheduled')
// siirtyy operaattorien tabletille automaattisesti asetetun ajan (netSendLeadMinutes) ennen alkua.
addColumn('net_forms', 'planned_start', 'TEXT');
addColumn('net_forms', 'planned_end', 'TEXT');
addColumn('net_forms', 'scheduled_by', 'INTEGER REFERENCES users(id)');
addColumn('net_forms', 'scheduled_at', 'TEXT');
// Työntekijän tai urakoitsijan ilmoitus "työ valmis": luvan sulkee laatija, myöntäjä tai vuoromestari
addColumn('permits', 'done_reported_by', 'INTEGER REFERENCES users(id)');
addColumn('permits', 'done_reported_at', 'TEXT');
addColumn('net_forms', 'end_warned', 'INTEGER NOT NULL DEFAULT 0'); // muistutus ohitetusta purkuajasta lähetetty
// Uusi rooli 'engineer' (tuotannon insinööri): SQLite ei osaa muuttaa CHECK-ehtoa, joten
// users-taulu rakennetaan uudelleen (SQLiten ohjeen mukainen 12 askeleen menettely).
{
  const sql = db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='users'`).get()?.sql || '';
  if (!sql.includes("'engineer'")) {
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      db.exec('BEGIN');
      db.exec(sql.replace(/CREATE TABLE (IF NOT EXISTS )?"?users"?/, 'CREATE TABLE users_new')
        .replace("CHECK (role IN ('admin','supervisor',", "CHECK (role IN ('admin','supervisor','engineer',"));
      db.exec(`INSERT INTO users_new SELECT * FROM users; DROP TABLE users; ALTER TABLE users_new RENAME TO users;`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec('PRAGMA foreign_keys = ON'); }
  }
}
// Uusi NET-tila 'scheduled' (aikataulutettu): net_forms rakennetaan uudelleen samalla menettelyllä.
// Viittaukset (net_points, net_files, permits) osoittavat nimeen net_forms, joten ne säilyvät.
{
  const sql = db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='net_forms'`).get()?.sql || '';
  if (!sql.includes("'scheduled'")) {
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      db.exec('BEGIN');
      db.exec(sql.replace(/CREATE TABLE (IF NOT EXISTS )?"?net_forms"?/, 'CREATE TABLE net_forms_new')
        .replace("CHECK (status IN ('draft',", "CHECK (status IN ('draft','scheduled',"));
      db.exec(`INSERT INTO net_forms_new SELECT * FROM net_forms; DROP TABLE net_forms; ALTER TABLE net_forms_new RENAME TO net_forms;`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec('PRAGMA foreign_keys = ON'); }
  }
}

// Apufunktiot
const q = {
  all: (sql, ...p) => db.prepare(sql).all(...p),
  get: (sql, ...p) => db.prepare(sql).get(...p),
  run: (sql, ...p) => db.prepare(sql).run(...p),
  tx(fn) {
    db.exec('BEGIN');
    try { const r = fn(); db.exec('COMMIT'); return r; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  },
};

module.exports = { db, q, DATA_DIR };
