// node:sqlite (DatabaseSync) sql.js:n päälle
const store = require('./store');
const norm = (p) => p.map((v) => (v === undefined ? null : v === true ? 1 : v === false ? 0 : v));
class Stmt {
  constructor(db, sql) { this.db = db; this.sql = sql; }
  all(...p) {
    const st = this.db.prepare(this.sql);
    try { st.bind(norm(p)); const out = []; while (st.step()) out.push(st.getAsObject()); return out; } finally { st.free(); }
  }
  get(...p) { return this.all(...p)[0]; }
  run(...p) {
    const st = this.db.prepare(this.sql);
    try { st.bind(norm(p)); while (st.step()); } finally { st.free(); }
    const changes = this.db.getRowsModified();
    const lastInsertRowid = this.db.exec('SELECT last_insert_rowid()')[0].values[0][0];
    store.onWrite();
    return { changes, lastInsertRowid };
  }
}
class DatabaseSync {
  constructor() {
    this.db = new store.SQL.Database(store.bytes || undefined);
    store.db = this.db;
  }
  exec(sql) { this.db.exec(sql); }
  prepare(sql) { return new Stmt(this.db, sql); }
}
module.exports = { DatabaseSync };
