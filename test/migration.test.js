// Tietokannan siirto: vanha tietokanta (ennen insinöörin roolia ja kenttälukitusta) päivittyy käynnistyksessä
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

test('vanha tietokanta: users-taulu saa engineer-roolin, NET-taulut uudet sarakkeet, tiedot säilyvät', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tyolupa-mig-'));
  const file = path.join(dir, 'vanha.db');
  const old = new DatabaseSync(file);
  old.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE orgs (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, join_code TEXT UNIQUE NOT NULL, settings TEXT NOT NULL DEFAULT '{}');
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      org_id INTEGER NOT NULL REFERENCES orgs(id),
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      phone TEXT,
      role TEXT NOT NULL CHECK (role IN ('admin','supervisor','operator','contractor_admin','worker')),
      password_hash TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL);
    CREATE TABLE net_forms (id INTEGER PRIMARY KEY, org_id INTEGER NOT NULL REFERENCES orgs(id), plant_id INTEGER, number TEXT, title TEXT NOT NULL,
      description TEXT, status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft','isolating','ready','release_requested','releasing','released','template')), template_name TEXT, created_by INTEGER REFERENCES users(id));
    CREATE TABLE net_points (id INTEGER PRIMARY KEY, net_id INTEGER NOT NULL REFERENCES net_forms(id) ON DELETE CASCADE, seq INTEGER NOT NULL DEFAULT 0,
      equipment_id INTEGER, point TEXT NOT NULL, energy_type TEXT NOT NULL, method TEXT NOT NULL, lock_no TEXT, status TEXT NOT NULL DEFAULT 'pending');
    INSERT INTO orgs (id,name,kind,join_code) VALUES (1,'Vanha Oy','customer','VANHA1');
    INSERT INTO users (id,org_id,email,name,role) VALUES (1,1,'a@v.fi','Admin','admin');
    INSERT INTO sessions VALUES ('t1',1,'2999-01-01');
    INSERT INTO net_forms (id,org_id,title,created_by) VALUES (1,1,'Vanha NET',1);
    INSERT INTO net_points (net_id,point,energy_type,method) VALUES (1,'Q1','Sähkö','Lukitus');`);
  old.close();

  process.env.DATA_DIR = dir;
  process.env.DB_FILE = file;
  const { q, db } = require('../server/db.js');
  q.run(`INSERT INTO users (org_id,email,name,role) VALUES (1,'i@v.fi','Iida','engineer')`);
  assert.equal(q.get(`SELECT COUNT(*) n FROM users`).n, 2);
  assert.equal(q.get(`SELECT user_id FROM sessions WHERE token='t1'`).user_id, 1);
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const pt = q.get(`SELECT manual_valve, photo_skipped FROM net_points WHERE net_id=1`);
  assert.deepEqual({ ...pt }, { manual_valve: 0, photo_skipped: 0 });
  assert.equal(q.get(`SELECT equipment_id, sent_at FROM net_forms WHERE id=1`).sent_at, null);
  // Uusi tila 'scheduled' (aikataulutettu) kelpaa, kohdat säilyvät
  q.run(`UPDATE net_forms SET status='scheduled', planned_start='2027-01-01T06:00:00.000Z' WHERE id=1`);
  assert.equal(q.get(`SELECT COUNT(*) n FROM net_points WHERE net_id=1`).n, 1);
  assert.throws(() => q.run(`UPDATE net_forms SET status='keksitty' WHERE id=1`));
  // Viiteavaimet toimivat edelleen: käyttäjän poisto poistaa istunnon
  q.run(`DELETE FROM net_forms`);
  q.run(`DELETE FROM users WHERE id=1`);
  assert.equal(q.get(`SELECT COUNT(*) n FROM sessions`).n, 0);
});
