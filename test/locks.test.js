// Lukon numero NFC-tagista, lukkorekisteri ja saman lukon kaksoiskäytön esto: npm test
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tyolupa-locks-'));
delete process.env.DEV_MODE;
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

test('lukon numero luetaan NFC-tagista, rekisteri ratkaisee numeron ja samaa lukkoa ei voi käyttää kahdesti', async () => {
  const admin = client(), op = client();
  await admin('POST', '/api/register/customer', { orgName: 'Tehdas L', name: 'Admin', email: 'la@t.fi', password: 'salasana1' });
  await admin('POST', '/api/users', { name: 'Olli', email: 'lo@t.fi', role: 'operator', password: 'salasana1' });
  assert.equal((await op('POST', '/api/auth/login', { email: 'lo@t.fi', password: 'salasana1' })).status, 200);
  assert.equal((await op('GET', '/api/me')).body.org.settings.lockNoPolicy, 'required');

  // Rekisteröinti: vain pääkäyttäjä/työnjohto; UID normalisoidaan
  assert.equal((await op('POST', '/api/locks', { uid: '04:aa:bb:cc', lock_no: 'L-1' })).status, 403);
  let r = await admin('POST', '/api/locks', { uid: '04AABBCCDD', lock_no: ' L-104 ' });
  assert.equal(r.status, 200);
  assert.equal(r.body.uid, '04:aa:bb:cc:dd');
  assert.equal(r.body.lock_no, 'L-104');
  assert.equal((await admin('POST', '/api/locks', { uid: '04:aa:bb:cc:dd', lock_no: 'L-200' })).status, 400);
  assert.equal((await admin('POST', '/api/locks', { uid: '04:11:22:33', lock_no: 'l-104' })).status, 400);
  r = await op('GET', '/api/locks/resolve?uid=04:AA:BB:CC:DD');
  assert.deepEqual([r.body.lock_no, r.body.registered], ['L-104', true]);

  const mk = async (title) => {
    const n = (await admin('POST', '/api/nets', { title })).body;
    await admin('POST', `/api/nets/${n.id}/points`, { point: 'Q1', energy_type: 'Sähkö', method: 'Lukitus' });
    await admin('POST', `/api/nets/${n.id}/points`, { point: 'Q2', energy_type: 'Sähkö', method: 'Lukitus' });
    return (await admin('POST', `/api/nets/${n.id}/send`)).body;
  };
  const a = await mk('Linja A');
  const b = await mk('Linja B');

  // Lukon numero on pakollinen oletuksena
  r = await op('POST', `/api/nets/${a.id}/points/${a.points[0].id}/complete`, {});
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Lukon numero vaaditaan/);
  // Rekisteröity tagi: numero tulee rekisteristä, vaikka tagin tekstissä olisi muuta
  r = await op('POST', `/api/nets/${a.id}/points/${a.points[0].id}/complete`, { lock_uid: '04:aa:bb:cc:dd', lock_no: 'väärä' });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.points[0].lock_no, r.body.points[0].lock_source, r.body.points[0].lock_uid], ['L-104', 'nfc', '04:aa:bb:cc:dd']);
  // Rekisteröimätön tagi ilman numeroa ei kelpaa; tagiin kirjoitettu numero kelpaa
  r = await op('POST', `/api/nets/${a.id}/points/${a.points[1].id}/complete`, { lock_uid: '04:99:99:99' });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /rekisteröity/);

  // Sama lukko ei käy toiseen kohtaan (kirjainkoosta riippumatta, myös toisessa NET-tilassa)
  r = await op('POST', `/api/nets/${a.id}/points/${a.points[1].id}/complete`, { lock_no: 'l-104' });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /L-104 on jo käytössä/);
  r = await op('POST', `/api/nets/${b.id}/points/${b.points[0].id}/complete`, { lock_uid: '04aabbccdd' });
  assert.equal(r.status, 409);
  r = await op('GET', `/api/locks/resolve?uid=04:aa:bb:cc:dd&point_id=${b.points[0].id}`);
  assert.equal(r.body.in_use.point, 'Q1');
  r = await op('POST', `/api/nets/${a.id}/points/${a.points[1].id}/complete`, { lock_uid: '04:99:99:99', lock_no: 'L-7' });
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.points[1].lock_no, r.body.points[1].lock_source], ['L-7', 'nfc']);
  // Käsin muutos ei voi ohittaa estoa
  assert.equal((await op('PUT', `/api/nets/${a.id}/points/${a.points[1].id}`, { lock_no: 'L-104' })).status, 409);
  assert.equal((await op('GET', '/api/locks')).body[0].in_use.point, 'Q1');

  // Peruttu kohta vapauttaa lukon
  await op('POST', `/api/nets/${a.id}/points/${a.points[1].id}/undo`);
  await op('POST', `/api/nets/${a.id}/points/${a.points[1].id}/undo`);
  r = await op('POST', `/api/nets/${b.id}/points/${b.points[0].id}/complete`, { lock_no: 'L-7' });
  assert.equal(r.status, 200);
  assert.equal(r.body.points[0].lock_source, 'manual');

  // Purettu NET vapauttaa lukot
  await op('POST', `/api/nets/${a.id}/points/${a.points[1].id}/complete`, { lock_no: 'L-8' });
  assert.equal((await op('POST', `/api/nets/${a.id}/ready`)).body.status, 'ready');
  for (const p of [...a.points].reverse()) assert.equal((await op('POST', `/api/nets/${a.id}/points/${p.id}/remove`)).status, 200);
  r = await op('POST', `/api/nets/${b.id}/points/${b.points[1].id}/complete`, { lock_uid: '04:aa:bb:cc:dd' });
  assert.equal(r.status, 200);
  assert.equal(r.body.points[1].lock_no, 'L-104');

  // Asetus: lukon numero valinnaiseksi
  await admin('PUT', '/api/org', { settings: { lockNoPolicy: 'optional' } });
  const c = await mk('Linja C');
  assert.equal(c.lock_policy, 'optional');
  assert.equal((await op('POST', `/api/nets/${c.id}/points/${c.points[0].id}/complete`, {})).status, 200);

  // Rekisteristä poisto
  const lockId = (await admin('GET', '/api/locks')).body[0].id;
  assert.equal((await op('DELETE', `/api/locks/${lockId}`)).status, 403);
  assert.equal((await admin('DELETE', `/api/locks/${lockId}`)).status, 200);
  assert.equal((await admin('GET', '/api/locks')).body.length, 0);
});

after(() => server.close());
