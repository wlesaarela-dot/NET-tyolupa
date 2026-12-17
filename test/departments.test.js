// Osastot: käyttäjä rajaa tilannekuvan ja listat valitsemiinsa osastoihin: npm test
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tyolupa-dept-'));
delete process.env.DEV_MODE;
const app = require('../server/index.js');
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());

function client() {
  let cookie = '';
  return async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json().catch(() => null) };
  };
}

test('osastovalinta suodattaa luvat, NET-listat ja tilannekuvan; laitteen osasto periytyy', async () => {
  const admin = client(), tj = client(), other = client();
  await admin('POST', '/api/register/customer', { orgName: 'Tehdas O', name: 'Admin', email: 'oa@t.fi', password: 'salasana1' });
  await admin('POST', '/api/users', { name: 'Timo', email: 'ot@t.fi', role: 'supervisor', password: 'salasana1' });
  assert.equal((await tj('POST', '/api/auth/login', { email: 'ot@t.fi', password: 'salasana1' })).status, 200);

  // Vain pääkäyttäjä ylläpitää osastoja
  assert.equal((await tj('POST', '/api/departments', { name: 'X' })).status, 403);
  const l1 = (await admin('POST', '/api/departments', { name: 'Linja 1' })).body;
  const l2 = (await admin('POST', '/api/departments', { name: 'Linja 2' })).body;
  assert.deepEqual((await tj('GET', '/api/me')).body.departments.map((d) => d.name), ['Linja 1', 'Linja 2']);

  // Laite: osasto järjestelmätasolla, alalaite perii
  const plant = (await admin('POST', '/api/plants', { name: 'Tehdas' })).body;
  const sys = (await admin('POST', '/api/equipment', { plant_id: plant.id, position: '100', name: 'Linja 1 kuivaus', department_id: l1.id })).body;
  const pump = (await admin('POST', '/api/equipment', { plant_id: plant.id, position: '100-P-1', name: 'Pumppu', parent_id: sys.id })).body;
  assert.equal((await admin('GET', `/api/equipment/${pump.id}`)).body.effective_department_id, l1.id);

  // Luvan ja NET-listan osasto päätellään laitteesta, tai annetaan suoraan
  const p1 = (await tj('POST', '/api/permits', { type: 'general', title: 'Linja 1 työ', plant_id: plant.id, equipment_id: pump.id })).body;
  assert.equal(p1.department_id, l1.id);
  assert.equal(p1.department_name, 'Linja 1');
  const p2 = (await admin('POST', '/api/permits', { type: 'general', title: 'Linja 2 työ', department_id: l2.id })).body;
  const p0 = (await admin('POST', '/api/permits', { type: 'general', title: 'Osastoton työ' })).body;
  assert.equal(p0.department_id, null);
  const n1 = (await tj('POST', '/api/nets', { title: 'NET linja 1', equipment_id: pump.id })).body;
  assert.equal(n1.department_id, l1.id);
  const n2 = (await tj('POST', '/api/nets', { title: 'NET linja 2', department_id: l2.id })).body;
  assert.equal(n2.department_id, l2.id);

  // Ilman valintaa kaikki näkyvät
  const titles = async (c, url) => (await c('GET', url)).body.map((x) => x.title).sort();
  assert.deepEqual(await titles(tj, '/api/permits?status=open'), ['Linja 1 työ', 'Linja 2 työ', 'Osastoton työ']);

  // Työnjohtaja valitsee Linja 1:n: Linja 2 rajautuu pois, osastottomat näkyvät
  assert.deepEqual((await tj('PUT', '/api/me/prefs', { departments: [l1.id, 99999] })).body.prefs.departments, [l1.id]);
  assert.deepEqual((await tj('GET', '/api/me')).body.user.prefs.departments, [l1.id]);
  assert.deepEqual(await titles(tj, '/api/permits?status=open'), ['Linja 1 työ', 'Osastoton työ']);
  assert.deepEqual(await titles(tj, '/api/nets?status=open'), ['NET linja 1']);
  assert.equal((await tj('GET', '/api/permits?status=open&all=1')).body.length, 3);
  assert.equal((await tj('GET', '/api/dashboard')).body.draft, 2);
  // Rajaus koskee vain listoja: yksittäinen lupa aukeaa edelleen
  assert.equal((await tj('GET', `/api/permits/${p2.id}`)).status, 200);
  // Valinta on käyttäjäkohtainen: pääkäyttäjä näkee yhä kaiken
  assert.equal((await admin('GET', '/api/dashboard')).body.draft, 3);

  // Toisen tilaajan osastoa ei voi käyttää
  await other('POST', '/api/register/customer', { orgName: 'Muu Oy', name: 'M', email: 'om@t.fi', password: 'salasana1' });
  assert.equal((await other('POST', '/api/permits', { type: 'general', title: 'x', department_id: l1.id })).status, 400);

  // Osaston poisto: työt jäävät ilman osastoa ja näkyvät kaikille
  assert.equal((await admin('DELETE', `/api/departments/${l2.id}`)).status, 200);
  assert.equal((await tj('GET', `/api/permits/${p2.id}`)).body.department_id, null);
  assert.deepEqual(await titles(tj, '/api/permits?status=open'), ['Linja 1 työ', 'Linja 2 työ', 'Osastoton työ']);
});
