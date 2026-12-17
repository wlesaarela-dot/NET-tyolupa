// NET-lomakkeen lukituspisteiden tyypit (Käyttö / Sähkö / Automaatio): npm test
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tyolupa-kinds-'));
delete process.env.DEV_MODE;
const app = require('../server/index.js');
const NK = require('../server/net-kinds');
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

test('tyyppi määrää kentät: käsiventtiili vaatii erotus- ja normaaliasennon, automaatio toimenpiteen', () => {
  assert.throws(() => NK.normalize({ kind: 'kasiventtiili', normal_pos: 'auki' }), /auki vai kiinni/);
  assert.throws(() => NK.normalize({ kind: 'kasiventtiili', setting: 'kiinni' }), /normaaliasento/);
  assert.throws(() => NK.normalize({ kind: 'automaatio', setting: 'kiinni' }), /toimenpide/);
  assert.throws(() => NK.normalize({ kind: 'tuntematon' }), /Tuntematon/);
  assert.equal(NK.normalize({}), null);
  const v = NK.normalize({ kind: 'kasiventtiili', setting: 'kiinni', normal_pos: 'auki', measures: ['liitin'] });
  assert.equal(v.method, 'Käsiventtiili lukitaan KIINNI (normaalisti auki)');
  assert.equal(v.measures, null);
  const a = NK.normalize({ kind: 'automaatio', measures: ['paine', 'liitin', 'x'] });
  assert.equal(a.measures, '["liitin","paine"]');
  assert.equal(a.setting, null);
  assert.equal(NK.normalize({ kind: 'paakytkin', setting: 'auki' }).setting, null);
  assert.equal(NK.normalize({ kind: 'paakytkin' }).energy_type, 'Sähkö');
  assert.deepEqual(NK.fieldChecks({ kind: 'kasiventtiili', setting: 'kiinni' }), ['Venttiili KIINNI-asennossa', 'Lukko kiinni', 'Nollaenergia todettu (testattu)']);
  assert.equal(NK.restoreText({ kind: 'kasiventtiili', normal_pos: 'auki' }), 'Palauta normaaliasentoon: AUKI');
  assert.deepEqual(NK.fieldChecks({ kind: null }), []);
});

test('insinööri lisää tyypitetyt kohdat, operaattori kuittaa toimenpiteet, kopio säilyttää tyypit', async () => {
  const admin = client(), eng = client(), op = client();
  await admin('POST', '/api/register/customer', { orgName: 'Tehdas T', name: 'Admin', email: 'ta@t.fi', password: 'salasana1' });
  await admin('POST', '/api/users', { name: 'Iida Insinööri', email: 'ti@t.fi', role: 'engineer', password: 'salasana1' });
  await admin('POST', '/api/users', { name: 'Olli Operaattori', email: 'to@t.fi', role: 'operator', password: 'salasana1' });
  await eng('POST', '/api/auth/login', { email: 'ti@t.fi', password: 'salasana1' });
  await op('POST', '/api/auth/login', { email: 'to@t.fi', password: 'salasana1' });
  await admin('PUT', '/api/org', { settings: { netPhotoPolicy: 'recommended', lockNoPolicy: 'optional' } });
  assert.ok((await eng('GET', '/api/me')).body.net_kinds.kinds.kasiventtiili);

  let net = (await eng('POST', '/api/nets', { title: 'Pumpun huolto' })).body;
  const add = (b) => eng('POST', `/api/nets/${net.id}/points`, b);
  let r = await add({ kind: 'kasiventtiili', setting: 'kiinni' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /normaaliasento/);
  assert.equal((await add({ kind: 'automaatio', setting: 'kiinni' })).status, 400);
  await add({ kind: 'turvakytkin', point: 'Turvakytkin P-101' });
  await add({ kind: 'kasiventtiili', point: 'V-101', setting: 'kiinni', normal_pos: 'auki' });
  net = (await add({ kind: 'automaatio', point: 'FV-104', measures: ['paine', 'mek'], setting: 'auki' })).body;
  const [ts, kv, av] = net.points;
  assert.equal(ts.group, 'kaytto');
  assert.equal(ts.energy_type, 'Sähkö');
  assert.equal(ts.method, 'Turvakytkin 0 / lukittu');
  assert.equal(kv.manual_valve, 1, 'käsiventtiilistä otetaan kuva oletuksena');
  assert.equal(kv.method, 'Käsiventtiili lukitaan KIINNI (normaalisti auki)');
  assert.deepEqual(av.measures, ['mek', 'paine']);
  assert.equal(av.group, 'automaatio');
  assert.equal(av.restore, 'Palauta: poista mekaaninen lukitus, kytke paine');
  // Nimetön sähkökohta saa nimekseen tyypin
  net = (await add({ kind: 'paakytkin' })).body;
  assert.equal(net.points[3].point, 'Pääkytkin');

  // Muokkaus: asennon vaihto päivittää kuvauksen; virheellinen arvo hylätään
  r = await eng('PUT', `/api/nets/${net.id}/points/${kv.id}`, { setting: 'auki' });
  assert.equal(r.body.points[1].method, 'Käsiventtiili lukitaan AUKI (normaalisti auki)');
  assert.equal((await eng('PUT', `/api/nets/${net.id}/points/${kv.id}`, { setting: 'puoliksi' })).status, 400);
  await eng('PUT', `/api/nets/${net.id}/points/${kv.id}`, { setting: 'kiinni' });

  await eng('POST', `/api/nets/${net.id}/send`);
  // Kuittaus vaatii kaikki tyypin toimenpiteet
  r = await op('POST', `/api/nets/${net.id}/points/${ts.id}/complete`, { checks: ['Turvakytkin 0-asennossa'] });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Lukko kiinni/);
  r = await op('POST', `/api/nets/${net.id}/points/${ts.id}/complete`, { checks: ['Turvakytkin 0-asennossa', 'Lukko kiinni', 'Nollaenergia todettu (testattu)'], lock_no: 'L-7' });
  assert.equal(r.status, 200);
  assert.equal(r.body.points[0].status, 'verified');
  r = await op('POST', `/api/nets/${net.id}/points/${kv.id}/complete`, { checks: r.body.points[1].checks, skip_photo: true });
  assert.equal(r.status, 200);

  // Kopio NET-kirjastosta säilyttää tyypit ja asennot
  const copy = (await eng('POST', '/api/nets', { copy_from: net.id, title: 'Pumpun huolto 2' })).body;
  assert.deepEqual(copy.points.map((p) => [p.kind, p.setting, p.normal_pos, p.measures]),
    [['turvakytkin', null, null, []], ['kasiventtiili', 'kiinni', 'auki', []], ['automaatio', 'auki', null, ['mek', 'paine']], ['paakytkin', null, null, []]]);
});

after(() => server.close());
