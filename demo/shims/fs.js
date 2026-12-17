// Tiedostojärjestelmä: ladatut tiedostot tallennetaan tietokannan demo_blobs-tauluun
const store = require('./store');
const ensure = () => store.db.exec('CREATE TABLE IF NOT EXISTS demo_blobs (name TEXT PRIMARY KEY, data BLOB)');
const key = (p) => String(p).split('/').pop();
function writeBlob(p, bytes) { ensure(); store.db.run('INSERT OR REPLACE INTO demo_blobs (name,data) VALUES (?,?)', [key(p), bytes]); store.onWrite(); }
function readBlob(p) { ensure(); const r = store.db.exec('SELECT data FROM demo_blobs WHERE name=?', [key(p)]); return r[0]?.values[0][0] || null; }
module.exports = {
  mkdirSync() {},
  existsSync() { return true; },
  rm(p, opts, cb) { ensure(); store.db.run('DELETE FROM demo_blobs WHERE name=?', [key(p)]); store.onWrite(); (typeof opts === 'function' ? opts : cb)?.(); },
  writeBlob, readBlob,
};
