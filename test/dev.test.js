// Kehitystilan (DEV_MODE) testit: automaattinen sisäänkirjaus ja roolinvaihto
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tyolupa-dev-'));
process.env.DEV_MODE = '1';
delete process.env.DEV_ACCESS_CODE;
const app = require('../server/index.js');
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

function client() {
  let cookie = '';
  return async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json().catch(() => null) };
  };
}

test('kehitystila: ei kirjautumista, roolinvaihto ja yhteinen aineisto', async () => {
  const a = client(), b = client();
  let r = await a('GET', '/api/me');
  assert.equal(r.status, 200);
  assert.equal(r.body.dev, true);
  assert.equal(r.body.user.role, 'admin'); // oletuksena tehtaan pääkäyttäjä
  assert.equal(r.body.org.kind, 'customer');

  r = await a('GET', '/api/dev/users');
  const worker = r.body.find((u) => u.role === 'worker' && u.org_kind === 'contractor');
  const contractor = r.body.find((u) => u.role === 'contractor_admin');
  assert.ok(worker && contractor);

  r = await a('POST', '/api/dev/switch', { userId: worker.id });
  assert.equal(r.status, 200);
  r = await a('GET', '/api/me');
  assert.equal(r.body.user.id, worker.id);

  // Toinen kehittäjä pysyy omassa roolissaan ja näkee saman aineiston
  r = await b('POST', '/api/dev/switch', { userId: contractor.id });
  assert.equal(r.status, 200);
  const permitsB = (await b('GET', '/api/permits')).body;
  const permitsA = (await a('GET', '/api/permits')).body;
  assert.ok(permitsB.length > 0 && permitsA.length > 0);
  assert.equal((await a('GET', '/api/me')).body.user.id, worker.id);

  assert.equal((await a('POST', '/api/dev/switch', { userId: 99999 })).status, 404);
  server.close();
});
