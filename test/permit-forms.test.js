// Työluvan lomake: erikoisluvat ovat työluvan lisäosia, puutteet estävät myöntämisen
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tyolupa-forms-'));
const app = require('../server/index.js');
const PF = require('../server/permit-forms');
const { filledForm } = require('./form-helpers');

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
const iso = (h) => new Date(Date.now() + h * 3600000).toISOString();

test('arkipäivät lasketaan ma–pe', () => {
  assert.equal(PF.workdays('2026-12-14T06:00:00Z', '2026-12-18T15:00:00Z'), 5); // ma–pe
  assert.equal(PF.workdays('2026-12-14T06:00:00Z', '2026-12-22T15:00:00Z'), 7); // ma–seuraava ti
  assert.equal(PF.workdays('2026-12-19T06:00:00Z', '2026-12-20T15:00:00Z'), 0); // la–su
});

test('lisäosat tulevat korkean riskin töiden rasteista', () => {
  assert.deepEqual(PF.addonsOf({ v: 2, f: { 'hr.hot': true, 'hr.lift': true, 'hr.tank': true } }), ['hot', 'tank']);
  assert.deepEqual(PF.addonsOf({ hot_card: true }), []); // vanha tarkistuslista
  assert.deepEqual(PF.addonsOf('{"v":2,"f":{"hr.excavation":true}}'), ['excavation']);
});

test('erikoislupa vain työluvan lisäosana, puutteet estävät myöntämisen', async () => {
  const cust = client();
  await cust('POST', '/api/register/customer', { orgName: 'Tehdas', name: 'Admin', email: 'pf@t.fi', password: 'salasana1' });
  const me = (await cust('GET', '/api/me')).body;
  assert.ok(me.permit_forms.base.sections.length);
  assert.ok(me.permit_forms.addons.hot);
  assert.ok(me.permit_forms.lmra.electrical);
  const w = (await cust('POST', '/api/users', { name: 'Oma Asentaja', email: 'oa@t.fi', role: 'operator' })).body;

  // Erillistä tulityölupaa ei voi enää tehdä
  let r = await cust('POST', '/api/permits', { type: 'hot', title: 'Hitsaus', valid_from: iso(0), valid_to: iso(8) });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /lisäosana/);

  // Työlupa, jossa tulityö lisäosana mutta lomake tyhjä: myöntäminen estyy
  const hot = { v: 2, f: { 'hr.hot': true } };
  const p = (await cust('POST', '/api/permits', { type: 'general', title: 'Kannake', valid_from: iso(0), valid_to: iso(8), workers: [w.id], checklist: hot })).body;
  assert.deepEqual(p.addons, ['hot']);
  assert.ok(p.blockers.some((b) => b.startsWith('A. Vaaralliset') && b.includes('11 kohtaa vastaamatta')));
  assert.ok(p.blockers.some((b) => b.startsWith('B. Työympäristö')));
  assert.ok(p.blockers.some((b) => b.includes('Tulityö – Vaarojen selvitys')));
  assert.ok(p.blockers.some((b) => b.includes('Jälkivartiointi')));
  r = await cust('POST', `/api/permits/${p.id}/approve`);
  assert.equal(r.status, 409);

  // Jälkivartiointi alle tunnin ei kelpaa
  r = await cust('PUT', `/api/permits/${p.id}`, { checklist: filledForm(['hot'], { 'h_watch.after_hours': '0.5' }) });
  assert.deepEqual(r.body.blockers, ['Tulityö – Jälkivartiointi tunteina (vähintään 1): vähintään 1']);

  // Tulityö enintään 7 työpäivää
  r = await cust('PUT', `/api/permits/${p.id}`, { checklist: filledForm(['hot']), valid_to: iso(24 * 14) });
  assert.ok(r.body.blockers.some((b) => b.includes('enintään 7 työpäivää')));

  // Kaikki täytetty: myönnetään
  r = await cust('PUT', `/api/permits/${p.id}`, { checklist: filledForm(['hot']), valid_to: iso(8) });
  assert.deepEqual(r.body.blockers, []);
  assert.equal((await cust('POST', `/api/permits/${p.id}/approve`)).body.status, 'approved');

  // Lupatyyppiä ei voi vaihtaa erikoisluvaksi
  const p2 = (await cust('POST', '/api/permits', { type: 'general', title: 'Toinen', checklist: filledForm() })).body;
  assert.equal((await cust('PUT', `/api/permits/${p2.id}`, { type: 'tank' })).status, 400);

  // Suodatin "tulityö" löytää työluvat, joissa on tulityö lisäosana
  const list = (await cust('GET', '/api/permits?status=&type=hot')).body;
  assert.deepEqual(list.map((x) => x.id), [p.id]);
  assert.deepEqual(list[0].addons, ['hot']);
  assert.equal(list[0].checklist, undefined);
});
