// NET-tilojen aikataulutus: aikataulutettu lista lähtee kentälle ajallaan, päällekkäisyysvaroitus, aikataulunäkymä: npm test
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tyolupa-sched-'));
delete process.env.DEV_MODE;
const app = require('../server/index.js');
const S = require('../server/services.js');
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
const H = 3600000;
const at = (ms) => new Date(Date.now() + ms).toISOString();

test('aikataulutettu NET-lista: kentälle ajallaan, päällekkäisyydet, aikataulunäkymä', async () => {
  const admin = client(), eng = client(), op = client();
  await admin('POST', '/api/register/customer', { orgName: 'Tehdas A', name: 'Admin', email: 'sa@t.fi', password: 'salasana1' });
  await admin('POST', '/api/users', { name: 'Iida', email: 'si@t.fi', role: 'engineer', password: 'salasana1' });
  await admin('POST', '/api/users', { name: 'Olli', email: 'so@t.fi', role: 'operator', password: 'salasana1' });
  await eng('POST', '/api/auth/login', { email: 'si@t.fi', password: 'salasana1' });
  await op('POST', '/api/auth/login', { email: 'so@t.fi', password: 'salasana1' });
  assert.equal((await admin('GET', '/api/me')).body.org.settings.netSendLeadMinutes, 60);

  const plant = (await admin('POST', '/api/plants', { name: 'Laitos A' })).body;
  const pump = (await eng('POST', '/api/equipment', { plant_id: plant.id, position: '410-P-1', name: 'Pumppu' })).body;

  let a = (await eng('POST', '/api/nets', { title: 'Pumpun huolto', equipment_id: pump.id })).body;
  // Tyhjää listaa ei voi aikatauluttaa
  assert.equal((await eng('POST', `/api/nets/${a.id}/schedule`, { planned_start: at(5 * H) })).status, 400);
  await eng('POST', `/api/nets/${a.id}/points`, { point: 'Q1', energy_type: 'Sähkö', method: 'Lukitus', equipment_id: pump.id });
  assert.equal((await eng('POST', `/api/nets/${a.id}/schedule`, {})).status, 400);
  assert.equal((await eng('POST', `/api/nets/${a.id}/schedule`, { planned_start: at(5 * H), planned_end: at(4 * H) })).status, 400);
  assert.equal((await op('POST', `/api/nets/${a.id}/schedule`, { planned_start: at(5 * H) })).status, 403);

  a = (await eng('POST', `/api/nets/${a.id}/schedule`, { planned_start: at(5 * H), planned_end: at(9 * H) })).body;
  assert.equal(a.status, 'scheduled');
  assert.equal(a.scheduled_by_name, 'Iida');
  assert.ok(Math.abs(new Date(a.send_time) - (Date.now() + 4 * H)) < 60000, 'lähtee tuntia ennen alkua');
  // Ei vielä kentällä; operaattori ei voi lukita etukäteen, mutta näkee sen tulevissa
  assert.equal((await op('GET', '/api/nets?status=field')).body.length, 0);
  assert.equal((await op('GET', '/api/nets?status=upcoming')).body.length, 1);
  const early = await op('POST', `/api/nets/${a.id}/points/${a.points[0].id}/complete`, { lock_no: 'L-1' });
  assert.equal(early.status, 400);
  assert.match(early.body.error, /aikataulutettu/);
  // Aikataulutettua listaa voi vielä muokata
  assert.equal((await eng('POST', `/api/nets/${a.id}/points`, { point: 'V1', energy_type: 'Paine', method: 'Venttiili' })).status, 200);

  // Toinen lista samaan positioon päällekkäin → varoitus molempiin suuntiin
  let b = (await eng('POST', '/api/nets', { title: 'Tiivisteen vaihto' })).body;
  await eng('POST', `/api/nets/${b.id}/points`, { point: 'Q1', energy_type: 'Sähkö', method: 'Lukitus', equipment_id: pump.id });
  b = (await eng('POST', `/api/nets/${b.id}/schedule`, { planned_start: at(8 * H), planned_end: at(12 * H) })).body;
  assert.equal(b.conflicts.length, 1);
  assert.equal(b.conflicts[0].id, a.id);
  assert.deepEqual(b.conflicts[0].reasons, ['Positio 410-P-1']);
  assert.equal((await eng('GET', `/api/nets/${a.id}`)).body.conflicts[0].id, b.id);
  // Siirretään myöhemmäksi → ei päällekkäisyyttä
  b = (await eng('POST', `/api/nets/${b.id}/schedule`, { planned_start: at(10 * H), planned_end: at(12 * H) })).body;
  assert.equal(b.conflicts.length, 0);

  // Aikataulunäkymä: vain aikaväliin osuvat
  const day = (await eng('GET', `/api/nets/schedule?from=${encodeURIComponent(at(0))}&to=${encodeURIComponent(at(24 * H))}`)).body;
  assert.deepEqual(day.map((n) => n.id), [a.id, b.id]);
  assert.equal((await eng('GET', `/api/nets/schedule?from=${encodeURIComponent(at(13 * H))}&to=${encodeURIComponent(at(24 * H))}`)).body.length, 0);

  // Aika kuluu: tick lähettää listan A kentälle, B jää odottamaan
  S.checkNetSchedules(new Date(Date.now() + 4 * H + 60000));
  assert.equal((await eng('GET', `/api/nets/${a.id}`)).body.status, 'isolating');
  assert.equal((await eng('GET', `/api/nets/${b.id}`)).body.status, 'scheduled');
  const field = (await op('GET', '/api/nets?status=field')).body;
  assert.deepEqual(field.map((n) => n.id), [a.id]);
  const notes = (await op('GET', '/api/notifications')).body;
  assert.ok(notes.some((x) => x.title.startsWith(`Uusi lukituslista ${a.number} – lukitus alkaa`)), JSON.stringify(notes.map((x) => x.title)));

  // Lähetä nyt / peru aikataulutus
  assert.equal((await eng('POST', `/api/nets/${b.id}/unschedule`)).body.status, 'draft');
  b = (await eng('POST', `/api/nets/${b.id}/schedule`, { planned_start: at(10 * H) })).body;
  assert.equal(b.status, 'scheduled');
  assert.equal((await eng('POST', `/api/nets/${b.id}/send`)).body.status, 'isolating');

  // Alku jo lähetysikkunassa → lähtee heti
  let c = (await eng('POST', '/api/nets', { title: 'Kiireellinen' })).body;
  await eng('POST', `/api/nets/${c.id}/points`, { point: 'Q9', energy_type: 'Sähkö', method: 'Lukitus' });
  c = (await eng('POST', `/api/nets/${c.id}/schedule`, { planned_start: at(30 * 60000) })).body;
  assert.equal(c.status, 'isolating');

  // Asetus: lähetys 15 min ennen
  await admin('PUT', '/api/org', { settings: { netSendLeadMinutes: '15' } });
  assert.equal((await admin('GET', '/api/me')).body.org.settings.netSendLeadMinutes, 15);
});

after(() => server.close());
