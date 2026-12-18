// Hälytä apua: vastaanottajat, sijainti luvalta, uusinta ilman tuplahälytystä, kuittaus, peruutus, valvomonäyttö: npm test
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tyolupa-alarm-'));
delete process.env.DEV_MODE;
const app = require('../server/index.js');
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
const { filledForm } = require('./form-helpers');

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
const notes = async (c) => (await c('GET', '/api/notifications')).body;

test('Hälytä apua: protokolla, hälytys, kuittaus ja peruutus', async () => {
  const admin = client(), tj = client(), op = client(), cont = client(), worker = client(), other = client();
  await admin('POST', '/api/register/customer', { orgName: 'Tehdas H', name: 'Admin', email: 'ha@t.fi', password: 'salasana1' });
  const me = (await admin('GET', '/api/me')).body;
  // Oletusprotokolla: 112, vastaanottajina pääkäyttäjät ja työnjohtajat
  assert.deepEqual(me.org.settings.alarmNumbers, [{ label: 'Yleinen hätänumero', number: '112' }]);
  assert.deepEqual(me.org.settings.alarmRoles, ['admin', 'supervisor']);

  await admin('POST', '/api/users', { name: 'Timo', email: 'ht@t.fi', role: 'supervisor', password: 'salasana1', phone: '040 111 2222' });
  await admin('POST', '/api/users', { name: 'Olli', email: 'ho@t.fi', role: 'operator', password: 'salasana1' });
  await tj('POST', '/api/auth/login', { email: 'ht@t.fi', password: 'salasana1' });
  await op('POST', '/api/auth/login', { email: 'ho@t.fi', password: 'salasana1' });
  await cont('POST', '/api/register/contractor', { orgName: 'Urakka H', name: 'UA', email: 'hu@u.fi', password: 'salasana1', customerCode: me.org.join_code });
  const contMe = (await cont('GET', '/api/me')).body;
  const w = (await cont('POST', '/api/users', { name: 'Wille', email: 'hw@u.fi', role: 'worker' })).body;
  await worker('POST', '/api/register/worker', { contractorCode: contMe.org.join_code, email: 'hw@u.fi', password: 'salasana1', phone: '050 999 8888' });
  // Toinen tehdas: sen käyttäjä ei näe tämän tehtaan hälytyksiä
  await other('POST', '/api/register/customer', { orgName: 'Muu tehdas', name: 'Muu', email: 'hm@t.fi', password: 'salasana1' });

  // Asiakkaan oma protokolla: tehtaan palokunta ensin, sitten 112; operaattorit mukaan vastaanottajiin
  let r = await admin('PUT', '/api/org', { settings: { alarmNumbers: [{ label: 'Tehtaan palokunta', number: '020 555 1234' }, { label: 'Yleinen hätänumero', number: '112' }, { label: 'tyhjä', number: 'abc' }],
    alarmAddress: 'Tehtaantie 1, portti 3', alarmRoles: ['supervisor', 'operator', 'hakkeri'], alarmSafetyInfo: 'Kokoontumispaikka: pääportin parkkipaikka' } });
  assert.equal(r.status, 200);
  const s = (await admin('GET', '/api/me')).body.org.settings;
  assert.deepEqual(s.alarmNumbers.map((n) => n.number), ['020 555 1234', '112']);
  assert.deepEqual(s.alarmRoles, ['supervisor', 'operator']);

  // Myönnetty lupa, jossa sijainti (taso, pilari, ovi, palopainike) ja työntekijä
  await cont('POST', '/api/site-permits', { customer_id: me.org.id, worker_ids: [w.id], valid_from: iso(-48), valid_to: iso(24 * 30) });
  const sp = (await admin('GET', '/api/site-permits')).body[0];
  await admin('POST', `/api/site-permits/${sp.id}/approve`);
  const form = filledForm([], { 'info.level': 'Alakerta', 'info.pillar': 'L/24', 'info.door': '203', 'info.callpoint': 'Pilari L/22' });
  let p = (await admin('POST', '/api/permits', { type: 'general', title: 'Kannakkeen hitsaus', contractor_id: contMe.org.id, valid_from: iso(-1), valid_to: iso(8), workers: [w.id], checklist: form })).body;
  p = (await tj('POST', `/api/permits/${p.id}/approve`)).body;
  assert.equal(p.status, 'approved');
  // Luvalla myöntäjän puhelin ja hätänumerot
  const pw = (await worker('GET', `/api/permits/${p.id}`)).body;
  assert.equal(pw.approved_by_phone, '040 111 2222');
  assert.equal(pw.emergency.numbers[0].number, '020 555 1234');
  assert.equal(pw.emergency.address, 'Tehtaantie 1, portti 3');

  // Työntekijän hälytysnäkymä: tehtaan protokolla ja oma lupa sijainteineen
  const ctx = (await worker('GET', '/api/alarm/context')).body;
  assert.equal(ctx.customers.length, 1);
  assert.equal(ctx.customers[0].numbers[0].label, 'Tehtaan palokunta');
  assert.equal(ctx.customers[0].safety, 'Kokoontumispaikka: pääportin parkkipaikka');
  // Pikavalinnat: luvilla käytetyt tasot ja pilarit
  assert.deepEqual(ctx.customers[0].levels, ['Alakerta']);
  assert.deepEqual(ctx.customers[0].pillars, ['L/24']);
  assert.equal(ctx.permits.length, 1);
  assert.equal(ctx.permits[0].pillar, 'L/24');
  assert.equal(ctx.permits[0].callpoint, 'Pilari L/22');
  assert.equal(ctx.permits[0].approver_phone, '040 111 2222');

  // Hälytys luvalta: vastaanottajat = työnjohtaja (rooli + myöntäjä), operaattori (rooli), luvan laatija (admin), urakoitsijan pääkäyttäjä
  r = await worker('POST', '/api/alarms', { permit_id: p.id, kind: 'injury', client_id: 'abc-1' });
  assert.equal(r.status, 200);
  const a = r.body;
  assert.equal(a.status, 'open');
  assert.equal(a.location, 'Taso Alakerta · pilari L/24 · lähin ovi 203');
  assert.equal(a.kind_label, 'Tapaturma');
  assert.equal(a.recipients.length, 4);
  // Sama lähetys uudelleen (yhteys katkesi): ei toista hälytystä
  r = await worker('POST', '/api/alarms', { permit_id: p.id, kind: 'injury', client_id: 'abc-1' });
  assert.equal(r.body.id, a.id);

  for (const c of [tj, op, admin, cont]) {
    const n = (await notes(c)).find((x) => x.link === `#/alarms/${a.id}`);
    assert.ok(n, 'vastaanottaja sai hälytyksen');
    assert.match(n.title, /APUA PYYDETTY: Tapaturma/);
    assert.match(n.body, /Kannakkeen hitsaus/);
    assert.match(n.body, /pilari L\/24/);
    assert.match(n.body, /050 999 8888/);
  }
  assert.equal((await other('GET', `/api/alarms/${a.id}`)).status, 404);
  assert.equal((await other('GET', '/api/alarms')).body.length, 0);

  // Kuittaamattomat näkyvät vastaanottajalle sovellusta avattaessa
  assert.equal((await op('GET', '/api/alarms?pending=1')).body.length, 1);
  // Nähty, tulossa: pyytäjä saa tiedon
  r = await tj('POST', `/api/alarms/${a.id}/ack`);
  assert.equal(r.body.acks[0].name, 'Timo');
  assert.equal((await tj('GET', '/api/alarms?pending=1')).body.length, 0);
  assert.ok((await notes(worker)).some((x) => /Timo näki hälytyksen/.test(x.title)));
  // Pyytäjä ei voi kuitata omaa hälytystään
  assert.equal((await worker('POST', `/api/alarms/${a.id}/ack`)).status, 403);

  // Valvomonäyttö näyttää avoimen hälytyksen
  const tok = (await admin('POST', '/api/org/display-token')).body.display_token;
  let board = (await fetch(`${base}/api/board/${tok}`).then((x) => x.json()));
  assert.equal(board.alarms.length, 1);
  assert.equal(board.alarms[0].user.name, 'Wille');
  assert.equal(board.permits[0].pillar, 'L/24');

  // Vahinko: pyytäjä perii hälytyksen, vastaanottajat saavat tiedon, lokiin jää syy
  r = await worker('POST', `/api/alarms/${a.id}/cancel`, {});
  assert.equal(r.body.status, 'cancelled');
  assert.equal(r.body.end_reason, 'Lähetetty vahingossa');
  assert.ok((await notes(op)).some((x) => x.title === 'Hälytys peruttu' && /050 999 8888/.test(x.body)));
  assert.equal((await worker('POST', `/api/alarms/${a.id}/cancel`)).status, 400);
  board = (await fetch(`${base}/api/board/${tok}`).then((x) => x.json()));
  assert.equal(board.alarms[0].status, 'cancelled');

  // Olen muualla: sijainti käsin, ilman lupaa; operaattori ei voi perua toisen hälytystä, mutta voi merkitä tilanteen ohi
  r = await worker('POST', '/api/alarms', { customer_id: me.org.id, loc_level: '+7,5', loc_pillar: 'J/40', note: 'Kaatunut portaissa' });
  const b = r.body;
  assert.equal(b.elsewhere, true);
  assert.equal(b.location, 'Taso +7,5 · pilari J/40');
  assert.equal(b.recipients.length, 2);
  // Tasot korkeusjärjestyksessä (numerolliset ensin), lähin ovi tyhjä ilman karttaa
  assert.deepEqual((await worker('GET', '/api/alarm/context')).body.customers[0].levels, ['+7,5', 'Alakerta']);
  assert.deepEqual((await worker('GET', `/api/alarm/nearest?customer_id=${me.org.id}&level=%2B7,5&pillar=J/40`)).body, { door: null }); // ilman lupaa: vain asetusten roolit (työnjohtaja, operaattori)
  assert.equal((await op('POST', `/api/alarms/${b.id}/cancel`)).status, 403);
  assert.equal((await op('POST', `/api/alarms/${b.id}/close`, { reason: 'Ensiapu annettu' })).body.status, 'closed');
  // Tehdas, johon työntekijää ei ole liitetty, ei kelpaa
  const otherOrg = (await other('GET', '/api/me')).body.org.id;
  assert.equal((await worker('POST', '/api/alarms', { customer_id: otherOrg })).status, 400);

  const log = (await admin('GET', '/api/alarms')).body;
  assert.deepEqual(log.map((x) => x.status), ['closed', 'cancelled']);

  // Oma puhelinnumero asetuksista
  await op('PUT', '/api/me/prefs', { phone: '044 333 4444' });
  assert.equal((await op('GET', '/api/me')).body.user.phone, '044 333 4444');
});

after(() => server.close());
