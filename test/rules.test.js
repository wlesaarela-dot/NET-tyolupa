// Liiketoimintasääntöjen päästä päähän -testit: npm test
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tyolupa-test-'));
const app = require('../server/index.js');

let base;
const server = app.listen(0);
base = `http://127.0.0.1:${server.address().port}`;

function client() {
  let cookie = '';
  return async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json().catch(() => null) };
  };
}
const iso = (h) => new Date(Date.now() + h * 3600000).toISOString();
const { filledForm } = require('./form-helpers');

test('koko työlupa- ja NET-prosessi säännöt mukaan lukien', async () => {
  const cust = client(), cont = client(), worker = client(), op = client();

  // Rekisteröinnit
  let r = await cust('POST', '/api/register/customer', { orgName: 'Tehdas', name: 'Admin', email: 'a@t.fi', password: 'salasana1' });
  assert.equal(r.status, 200);
  const me = (await cust('GET', '/api/me')).body;
  r = await cont('POST', '/api/register/contractor', { orgName: 'Urakka', name: 'UA', email: 'u@u.fi', password: 'salasana1', customerCode: me.org.join_code });
  assert.equal(r.status, 200);
  const contMe = (await cont('GET', '/api/me')).body;

  // Työntekijä ei voi luoda tunnusta ennen kuin on henkilöstössä
  r = await worker('POST', '/api/register/worker', { contractorCode: contMe.org.join_code, email: 'w@u.fi', password: 'salasana1' });
  assert.equal(r.status, 400);
  const w = (await cont('POST', '/api/users', { name: 'Wille', email: 'w@u.fi', role: 'worker' })).body;
  r = await worker('POST', '/api/register/worker', { contractorCode: contMe.org.join_code, email: 'w@u.fi', password: 'salasana1' });
  assert.equal(r.status, 200);

  // Valvomon käyttäjä
  await cust('POST', '/api/users', { name: 'Olli', email: 'o@t.fi', role: 'operator', password: 'salasana1' });
  assert.equal((await op('POST', '/api/auth/login', { email: 'o@t.fi', password: 'salasana1' })).status, 200);

  // Laitos ja konekanta
  const plant = (await cust('POST', '/api/plants', { name: 'Laitos 1' })).body;
  const eq = (await cust('POST', '/api/equipment', { plant_id: plant.id, position: 'P-1', name: 'Pumppu' })).body;
  assert.ok(eq.id);

  // NET ja sen erotuskohdat
  const net = (await cust('POST', '/api/nets', { title: 'Pumpun huolto', plant_id: plant.id })).body;
  await cust('POST', `/api/nets/${net.id}/points`, { point: 'Q1', energy_type: 'Sähkö', method: 'Lukitus', equipment_id: eq.id });
  const n2 = (await cust('POST', `/api/nets/${net.id}/points`, { point: 'V1', energy_type: 'Paine', method: 'Venttiili' })).body;
  assert.equal(n2.points.length, 2);

  // Työlupa, joka vaatii NET-tilan → odottaa
  let permit = (await cust('POST', '/api/permits', {
    type: 'general', title: 'Hitsaus', work_number: 'WO-1', plant_id: plant.id, contractor_id: contMe.org.id,
    valid_from: iso(-1), valid_to: iso(8), requires_net: true, net_id: net.id, workers: [w.id], checklist: filledForm(['hot']),
  })).body;
  assert.equal(permit.status, 'waiting_net');
  assert.match(permit.number, /^TL-/);
  assert.deepEqual(permit.addons, ['hot']);

  // Myöntäminen estyy: NET ei valmis ja työmaalupa puuttuu
  r = await cust('POST', `/api/permits/${permit.id}/approve`);
  assert.equal(r.status, 409);
  assert.ok(r.body.details.some((d) => d.includes('NET')));
  assert.ok(r.body.details.some((d) => d.includes('työmaalupaa')));

  // Työmaalupa: urakoitsija hakee, tilaaja hyväksyy
  await cont('POST', '/api/site-permits', { customer_id: me.org.id, worker_ids: [w.id], valid_from: iso(-48), valid_to: iso(24 * 30) });
  const sp = (await cust('GET', '/api/site-permits')).body[0];
  assert.equal(sp.status, 'pending');
  assert.equal((await cust('POST', `/api/site-permits/${sp.id}/approve`)).status, 200);

  // NET-tilaa ei voi merkitä valmiiksi ennen kuin kaikki kohdat on varmistettu
  assert.equal((await op('POST', `/api/nets/${net.id}/ready`)).status, 400);
  const pts = (await op('GET', `/api/nets/${net.id}`)).body.points;
  // Varmistus ennen lukitusta ei onnistu
  assert.equal((await op('POST', `/api/nets/${net.id}/points/${pts[0].id}/verify`)).status, 400);
  for (const p of pts) {
    assert.equal((await op('POST', `/api/nets/${net.id}/points/${p.id}/isolate`, { lock_no: `L${p.id}` })).status, 200);
    assert.equal((await op('POST', `/api/nets/${net.id}/points/${p.id}/verify`)).status, 200);
  }
  const ready = (await op('POST', `/api/nets/${net.id}/ready`)).body;
  assert.equal(ready.status, 'ready');

  // Lupa vapautui odotuksesta ja voidaan myöntää
  permit = (await cust('GET', `/api/permits/${permit.id}`)).body;
  assert.equal(permit.status, 'draft');
  assert.deepEqual(permit.blockers, []);
  assert.equal((await cust('POST', `/api/permits/${permit.id}/approve`)).body.status, 'approved');

  // Työntekijä näkee luvan ja NET-tilan
  assert.equal((await worker('GET', '/api/permits')).body.length, 1);
  assert.equal((await worker('GET', `/api/nets/${net.id}`)).body.status, 'ready');
  // Työntekijä ei voi tehdä kenttätoimenpiteitä NET-kaavakkeelle
  assert.equal((await worker('POST', `/api/nets/${net.id}/points/${pts[0].id}/remove`)).status, 403);

  // NET-tilaa ei voi purkaa ennen kuin työ on kuitattu
  r = await op('POST', `/api/nets/${net.id}/points/${pts[0].id}/remove`);
  assert.equal(r.status, 409);

  // Purkupyyntö menee työntekijälle
  assert.equal((await cust('POST', `/api/nets/${net.id}/release-request`, { reason: 'Prosessihäiriö' })).status, 200);
  const notes = (await worker('GET', '/api/notifications')).body;
  assert.ok(notes.some((x) => x.title.includes('purkaa') && x.level === 'danger'));

  // Tunnit: luvan aikana ei varoitusta, ennen lupaa varoitus
  r = await worker('POST', '/api/hours', { customer_id: me.org.id, work_number: 'WO-1', start_at: new Date().toISOString(), end_at: iso(0.5) });
  assert.equal(r.body.warning, null);
  r = await worker('POST', '/api/hours', { customer_id: me.org.id, work_number: 'WO-1', start_at: iso(-30), end_at: iso(-28) });
  assert.ok(r.body.warning);
  r = await worker('POST', '/api/hours', { customer_id: me.org.id, work_number: 'WO-999', start_at: iso(0), end_at: iso(1) });
  assert.match(r.body.warning, /ei löydy/);
  const sum = (await cust('GET', '/api/hours/summary')).body;
  assert.equal(sum.find((s) => s.work_number === 'WO-1').warnings, 1);

  // Työ kuitataan valmiiksi → NET voidaan purkaa
  // Työntekijä ilmoittaa työn valmiiksi, luvan sulkee laatija, myöntäjä tai vuoromestari
  assert.equal((await worker('POST', `/api/permits/${permit.id}/complete`)).status, 403);
  assert.equal((await op('POST', `/api/permits/${permit.id}/complete`)).status, 403);
  r = await worker('POST', `/api/permits/${permit.id}/report-done`);
  assert.equal(r.body.done_reported_by_name, 'Wille');
  assert.ok((await cust('GET', '/api/notifications')).body.some((n) => n.title.startsWith('Työ ilmoitettu valmiiksi')));
  assert.equal((await worker('GET', `/api/permits/${permit.id}`)).body.can_close, false);
  assert.equal((await cust('GET', `/api/permits/${permit.id}`)).body.can_close, true);
  assert.equal((await cust('POST', `/api/permits/${permit.id}/complete`)).body.status, 'completed');
  for (const p of pts) assert.equal((await op('POST', `/api/nets/${net.id}/points/${p.id}/remove`)).status, 200);
  assert.equal((await op('GET', `/api/nets/${net.id}`)).body.status, 'released');

  // Pohja ja uusi NET pohjasta
  const tpl = (await cust('POST', `/api/nets/${net.id}/save-template`, { name: 'Pumppu P-1' })).body;
  const fromTpl = (await cust('POST', '/api/nets', { template_id: tpl.id })).body;
  assert.equal(fromTpl.points.length, 2);
  assert.ok(fromTpl.points.every((p) => p.status === 'pending'));

  // Valvomonäyttö
  const board = await fetch(`${base}/api/board/${me.org.display_token}`).then((x) => x.json());
  assert.equal(board.org, 'Tehdas');
  assert.equal((await fetch(`${base}/api/board/vaara`)).status, 404);
});

test('työmaalupavaatimuksen voi kytkeä pois asetuksista', async () => {
  const cust = client(), cont = client();
  await cust('POST', '/api/register/customer', { orgName: 'T2', name: 'A', email: 'a2@t.fi', password: 'salasana1' });
  const me = (await cust('GET', '/api/me')).body;
  await cont('POST', '/api/register/contractor', { orgName: 'U2', name: 'U', email: 'u2@u.fi', password: 'salasana1', customerCode: me.org.join_code });
  const w = (await cont('POST', '/api/users', { name: 'W2', email: 'w2@u.fi', role: 'worker' })).body;
  const p = (await cust('POST', '/api/permits', { type: 'general', title: 'X', valid_from: iso(0), valid_to: iso(2), workers: [w.id] })).body;
  assert.ok(p.blockers.some((b) => b.includes('työmaalupaa')));
  await cust('PUT', '/api/org', { settings: { requireSitePermit: false } });
  assert.equal((await cust('POST', `/api/permits/${p.id}/approve`)).body.status, 'approved');
  // Toinen tilaaja ei näe tätä lupaa
  const other = client();
  await other('POST', '/api/register/customer', { orgName: 'T3', name: 'B', email: 'b@t.fi', password: 'salasana1' });
  assert.equal((await other('GET', `/api/permits/${p.id}`)).status, 404);
});

test('laiterakenne puuna: tuonti ja silmukan esto', async () => {
  const c = client();
  await c('POST', '/api/register/customer', { orgName: 'Puu Oy', name: 'Admin', email: 'puu@t.fi', password: 'salasana1' });
  const plant = (await c('POST', '/api/plants', { name: 'Laitos P' })).body;
  // Alalaite ennen yläpositiota samassa listassa, yksi tuntematon yläpositio
  let r = await c('POST', `/api/plants/${plant.id}/equipment/import`, { rows: [
    { position: '310-M-1', name: 'Moottori', parent: '310-P-1' },
    { position: '310-P-1', name: 'Pumppu', parent: '310' },
    { position: '310', name: 'Järjestelmä' },
    { position: 'X-1', name: 'Orpo', parent: 'EI-OLE' },
  ] });
  assert.equal(r.status, 200);
  assert.equal(r.body.created, 3);
  assert.equal(r.body.skipped.length, 1);
  const eqs = (await c('GET', `/api/plants/${plant.id}/equipment`)).body;
  const by = Object.fromEntries(eqs.map((e) => [e.position, e]));
  assert.equal(by['310-M-1'].parent_id, by['310-P-1'].id);
  assert.equal(by['310-P-1'].parent_id, by['310'].id);
  // Järjestelmää ei voi siirtää oman alalaitteensa alle
  r = await c('PUT', `/api/equipment/${by['310'].id}`, { parent_id: by['310-M-1'].id });
  assert.equal(r.status, 400);
  // Yläposition poisto siirtää ylimmälle tasolle
  r = await c('PUT', `/api/equipment/${by['310-P-1'].id}`, { parent_id: '' });
  assert.equal(r.body.parent_id, null);
});

after(() => server.close());
