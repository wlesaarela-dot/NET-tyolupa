// Erotuskohdan nimi on valinnainen: npm test
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lockout-point-'));
delete process.env.DEV_MODE;
const server = require('../server/index.js').listen(0);
after(() => { server.close(); server.closeAllConnections?.(); setTimeout(() => process.exit(), 50).unref(); });

test('tyhjä erotuskohta saa nimen laitteesta tai erotustavasta', async () => {
  let cookie = '';
  const call = async (method, url, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json() };
  };
  await call('POST', '/api/register/customer', { orgName: 'Tehdas P', name: 'Admin', email: 'p@t.fi', password: 'salasana1' });
  const plant = (await call('POST', '/api/plants', { name: 'Laitos' })).body;
  const eq = (await call('POST', '/api/equipment', { plant_id: plant.id, position: 'P-101', name: 'Pumppu' })).body;
  const net = (await call('POST', '/api/nets', { title: 'Huolto', plant_id: plant.id })).body;
  const add = (b) => call('POST', `/api/nets/${net.id}/points`, { energy_type: 'Sähkö', method: 'Turvakytkin', ...b });
  await add({ point: '', equipment_id: eq.id });
  await add({ point: '  ' });
  const last = await add({ point: 'Kytkin Q1', equipment_id: eq.id });
  assert.deepEqual(last.body.points.map((p) => p.point), ['P-101 Pumppu', 'Turvakytkin', 'Kytkin Q1']);
  assert.equal((await call('POST', `/api/nets/${net.id}/points`, { point: 'X' })).status, 400);
});
