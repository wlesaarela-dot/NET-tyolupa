// Operaattorin kenttälukitus (tabletti), insinöörin lukituslistat ja NET-kirjasto: npm test
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tyolupa-field-'));
delete process.env.DEV_MODE;
const app = require('../server/index.js');
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    const form = body instanceof FormData;
    const r = await fetch(base + url, {
      method, headers: form ? { cookie } : { 'Content-Type': 'application/json', cookie },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return call;
}
// 1×1 px PNG todistuskuvaksi
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=', 'base64');
const photo = () => { const fd = new FormData(); fd.append('photos', new Blob([PNG], { type: 'image/png' }), 'venttiili.png'); return fd; };

test('insinööri laatii listan, operaattori lukitsee järjestyksessä todistuskuvin, kirjasto löytää aiemmat', async () => {
  const admin = client(), eng = client(), op = client();
  await admin('POST', '/api/register/customer', { orgName: 'Tehdas K', name: 'Admin', email: 'ka@t.fi', password: 'salasana1' });
  await admin('POST', '/api/users', { name: 'Iida', email: 'ki@t.fi', role: 'engineer', password: 'salasana1' });
  await admin('POST', '/api/users', { name: 'Olli', email: 'ko@t.fi', role: 'operator', password: 'salasana1' });
  assert.equal((await eng('POST', '/api/auth/login', { email: 'ki@t.fi', password: 'salasana1' })).status, 200);
  assert.equal((await op('POST', '/api/auth/login', { email: 'ko@t.fi', password: 'salasana1' })).status, 200);
  assert.equal((await eng('GET', '/api/me')).body.org.settings.netPhotoPolicy, 'required');

  // Insinööri ylläpitää positioita ja laatii listan positiolla
  const plant = (await admin('POST', '/api/plants', { name: 'Laitos K' })).body;
  const pump = (await eng('POST', '/api/equipment', { plant_id: plant.id, position: '310-P-101', name: 'Pumppu' })).body;
  const valve = (await eng('POST', '/api/equipment', { plant_id: plant.id, parent_id: pump.id, position: '310-V-101', name: 'Imuventtiili' })).body;
  assert.ok(valve.id);
  const found = (await eng('GET', '/api/equipment/search?q=310-P')).body;
  assert.deepEqual(found.map((e) => e.position), ['310-P-101']);

  let net = (await eng('POST', '/api/nets', { title: 'Laakerinvaihto', equipment_id: pump.id })).body;
  assert.equal(net.plant_id, plant.id);
  assert.equal(net.eq_position, '310-P-101');
  await eng('POST', `/api/nets/${net.id}/points`, { point: 'Q1', energy_type: 'Sähkö', method: 'Lukitus' });
  await eng('POST', `/api/nets/${net.id}/points`, { point: 'V-102', energy_type: 'Paine', method: 'Venttiili', manual_valve: true });
  net = (await eng('POST', `/api/nets/${net.id}/points`, { point: 'V-101', energy_type: 'Paine', method: 'Venttiili', manual_valve: true, equipment_id: valve.id })).body;
  // Järjestyksen muutos: V-101 ennen V-102:ta
  net = (await eng('POST', `/api/nets/${net.id}/points/${net.points[2].id}/move`, { dir: -1 })).body;
  assert.deepEqual(net.points.map((p) => p.point), ['Q1', 'V-101', 'V-102']);
  // Operaattori ei laadi listoja
  assert.equal((await op('POST', `/api/nets/${net.id}/points`, { point: 'X', energy_type: 'Sähkö', method: 'Lukitus' })).status, 403);

  // Luonnos ei näy kenttälistalla ennen lähettämistä
  assert.equal((await op('GET', '/api/nets?status=field')).body.length, 0);
  assert.equal((await op('POST', `/api/nets/${net.id}/send`)).status, 403);
  assert.equal((await eng('POST', `/api/nets/${net.id}/send`)).body.status, 'isolating');
  const field = (await op('GET', '/api/nets?status=field')).body;
  assert.equal(field.length, 1);
  assert.equal(field[0].next_point, 'Q1');
  const notes = (await op('GET', '/api/notifications')).body;
  assert.ok(notes.some((x) => x.title.includes('lukituslista')));

  const [q1, v101, v102] = net.points;
  // Annettu järjestys: V-101 ei käy ennen Q1:tä
  let r = await op('POST', `/api/nets/${net.id}/points/${v101.id}/complete`, {});
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Q1/);
  r = await op('POST', `/api/nets/${net.id}/points/${q1.id}/complete`, { lock_no: 'L-1' });
  assert.equal(r.status, 200);
  assert.equal(r.body.points[0].status, 'verified');
  assert.equal(r.body.points[0].lock_no, 'L-1');

  // Käsiventtiili: kuva pakollinen (oletus)
  r = await op('POST', `/api/nets/${net.id}/points/${v101.id}/complete`, { skip_photo: true });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /todistuskuva/);
  r = await op('POST', `/api/nets/${net.id}/points/${v101.id}/photos`, photo());
  assert.equal(r.status, 200);
  assert.equal(r.body.points[1].photos.length, 1);
  const fileId = r.body.points[1].photos[0].id;
  assert.equal((await fetch(`${base}/api/files/${fileId}/raw`)).status, 401);
  // Katselunäkymän tiedot: nimi, kansio ja laitos; ilman kirjautumista ei mitään
  assert.equal((await fetch(`${base}/api/files/${fileId}`)).status, 401);
  r = await op('GET', `/api/files/${fileId}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.id, fileId);
  assert.ok(r.body.folder && r.body.mime.startsWith('image/'));
  assert.equal(r.body.stored_name, undefined);
  assert.equal((await op('GET', '/api/files/999999')).status, 404);
  assert.equal((await op('POST', `/api/nets/${net.id}/points/${v101.id}/complete`, { lock_no: 'L-2' })).status, 200);

  // Pääkäyttäjä vaihtaa kuvan vahvaksi suositukseksi: ohitus vaatii vahvistuksen ja kirjataan
  await admin('PUT', '/api/org', { settings: { netPhotoPolicy: 'recommended' } });
  r = await op('POST', `/api/nets/${net.id}/points/${v102.id}/complete`, {});
  assert.equal(r.status, 400);
  r = await op('POST', `/api/nets/${net.id}/points/${v102.id}/complete`, { skip_photo: true, lock_no: 'L-3' });
  assert.equal(r.status, 200);
  assert.equal(r.body.points[2].photo_skipped, 1);
  assert.equal(r.body.photo_policy, 'recommended');
  // Peruminen palauttaa kohdan ja nollaa ohitusmerkinnän
  r = await op('POST', `/api/nets/${net.id}/points/${v102.id}/undo`);
  assert.equal(r.body.points[2].photo_skipped, 0);
  await op('POST', `/api/nets/${net.id}/points/${v102.id}/complete`, { skip_photo: true });  // lukko L-3 jäi kohdalle
  assert.equal((await op('POST', `/api/nets/${net.id}/ready`)).body.status, 'ready');

  // NET-kirjasto: aiempi lista löytyy positiolla (myös alaposition kautta) ja kelpaa pohjaksi
  let lib = (await eng('GET', `/api/nets/library?equipment_id=${pump.id}`)).body;
  assert.equal(lib.length, 1);
  assert.equal(lib[0].points.length, 3);
  lib = (await eng('GET', `/api/nets/library?equipment_id=${valve.id}`)).body;
  assert.equal(lib.length, 1);
  lib = (await eng('GET', '/api/nets/library?q=V-101')).body;
  assert.equal(lib.length, 1);
  const copy = (await eng('POST', '/api/nets', { copy_from: net.id, title: 'Laakerinvaihto 2' })).body;
  assert.equal(copy.title, 'Laakerinvaihto 2');
  assert.equal(copy.status, 'draft');
  assert.equal(copy.equipment_id, pump.id);
  assert.deepEqual(copy.points.map((p) => [p.point, p.status, p.manual_valve, p.lock_no, p.photos.length]),
    [['Q1', 'pending', 0, null, 0], ['V-101', 'pending', 1, null, 0], ['V-102', 'pending', 1, null, 0]]);

  // Toisen tilaajan listat eivät näy kirjastossa
  const other = client();
  await other('POST', '/api/register/customer', { orgName: 'Muu', name: 'M', email: 'km@t.fi', password: 'salasana1' });
  assert.equal((await other('GET', '/api/nets/library?q=V-101')).body.length, 0);
  assert.equal((await other('POST', '/api/nets', { copy_from: net.id })).status, 404);
});

after(() => server.close());
