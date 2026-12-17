// Kuittaukset ja LMRA: työntekijä kuittaa oman osuutensa, työnjohtaja koko ryhmän,
// jokainen tekee oman viime hetken vaaranarvionsa (LMRA) ennen työn aloitusta.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tyolupa-acks-'));
const app = require('../server/index.js');
const PF = require('../server/permit-forms');
const { filledForm, lmraForm } = require('./form-helpers');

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
const SIG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

test('LMRA ja kuittaukset: oma osuus, ryhmäkuittaus, sähkötyö ja allekirjoitusasetus', async () => {
  const admin = client(), w1 = client(), w2 = client();
  await admin('POST', '/api/register/customer', { orgName: 'Tehdas', name: 'Admin', email: 'ad@t.fi', password: 'salasana1' });
  const u1 = (await admin('POST', '/api/users', { name: 'Eero Sähkö', email: 'e@t.fi', role: 'operator', password: 'salasana1' })).body;
  const u2 = (await admin('POST', '/api/users', { name: 'Olli Operaattori', email: 'o@t.fi', role: 'operator', password: 'salasana1' })).body;
  assert.equal((await w1('POST', '/api/auth/login', { email: 'e@t.fi', password: 'salasana1' })).status, 200);
  assert.equal((await w2('POST', '/api/auth/login', { email: 'o@t.fi', password: 'salasana1' })).status, 200);

  const p = (await admin('POST', '/api/permits', { type: 'general', title: 'Moottorin vaihto', valid_from: iso(-1), valid_to: iso(8), workers: [u1.id, u2.id], checklist: filledForm([], { 'hr.electrical': true }) })).body;

  // Ennen myöntämistä ei kuitata eikä tehdä LMRA:ta
  assert.equal((await w1('POST', `/api/permits/${p.id}/lmra`, { kind: 'general', form: lmraForm('general') })).status, 400);
  let ap = (await admin('POST', `/api/permits/${p.id}/approve`)).body;
  assert.equal(ap.status, 'approved');
  // LMRA on oletuksena pakollinen: lupa ei ole aktiivinen ennen kuin jokainen tekijä on tehnyt sen
  assert.equal(ap.lmra_required, true);
  assert.equal(ap.active, false);
  assert.deepEqual(ap.lmra_waiting.sort(), ['Eero Sähkö', 'Olli Operaattori']);

  // Keskeneräinen LMRA hylätään ja puutteet kerrotaan
  let r = await w1('POST', `/api/permits/${p.id}/lmra`, { kind: 'general', form: {} });
  assert.equal(r.status, 409);
  assert.ok(r.body.details.some((d) => d.includes('vastaamatta')));

  // LMRA ja oma kuittaus yhdellä kertaa
  r = await w1('POST', `/api/permits/${p.id}/lmra`, { kind: 'general', form: lmraForm('general'), ack: true });
  assert.equal(r.status, 200);
  let me1 = r.body.ack_workers.find((w) => w.id === u1.id);
  assert.equal(me1.ack.scope, 'self');
  assert.equal(me1.lmra_today.length, 1);
  assert.equal(r.body.acked, false); // toinen tekijä puuttuu
  assert.equal(r.body.active, false);
  assert.deepEqual(r.body.lmra_waiting, ['Olli Operaattori']);
  // Listassa sama tila
  assert.equal((await admin('GET', '/api/permits')).body.find((x) => x.id === p.id).active, false);

  // Sähkötyön LMRA vain sähköalan ammattilaiselle
  assert.equal((await w1('POST', `/api/permits/${p.id}/lmra`, { kind: 'electrical', form: lmraForm('electrical') })).status, 403);
  await admin('PUT', `/api/users/${u1.id}`, { electrical_pro: true });
  r = await w1('POST', `/api/permits/${p.id}/lmra`, { kind: 'electrical', form: {} });
  assert.ok(r.body.details.some((d) => d.includes('sähköturvallisuuden valvoja')));
  r = await w1('POST', `/api/permits/${p.id}/lmra`, { kind: 'electrical', form: lmraForm('electrical') });
  assert.deepEqual(r.body.ack_workers.find((w) => w.id === u1.id).lmra_today.map((l) => l.kind), ['general', 'electrical']);

  // Vain luvan tekijä kuittaa omansa; ryhmäkuittaus vain työnjohtajalta
  assert.equal((await admin('POST', `/api/permits/${p.id}/ack`, { scope: 'self' })).status, 403);
  assert.equal((await w2('POST', `/api/permits/${p.id}/ack`, { scope: 'group' })).status, 403);
  r = await admin('POST', `/api/permits/${p.id}/ack`, { scope: 'group' });
  assert.equal(r.body.acked, true);
  assert.equal(r.body.ack_workers.find((w) => w.id === u2.id).ack.scope, 'group');
  assert.equal(r.body.ack_workers.find((w) => w.id === u2.id).ack.by, 'Admin');
  assert.equal(r.body.ack_workers.find((w) => w.id === u1.id).ack.scope, 'self'); // oma kuittaus säilyy

  // Asetus: piirretty allekirjoitus vaaditaan
  await admin('PUT', '/api/org', { settings: { requireSignature: true } });
  r = await w2('POST', `/api/permits/${p.id}/lmra`, { kind: 'general', form: lmraForm('general') });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /allekirjoitus/);
  assert.equal((await w2('POST', `/api/permits/${p.id}/lmra`, { kind: 'general', form: lmraForm('general'), signature: 'data:text/html,<b>' })).status, 400);
  r = await w2('POST', `/api/permits/${p.id}/lmra`, { kind: 'general', form: lmraForm('general'), signature: SIG, ack: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.require_signature, true);
  const me2 = r.body.ack_workers.find((w) => w.id === u2.id);
  assert.equal(me2.ack.scope, 'self');
  assert.equal(me2.ack.signed, true);
  assert.equal(r.body.active, true); // kaikki tekijät ovat tehneet LMRA:n: lupa aktivoituu

  // Asetus "suositus": lupa on aktiivinen ilman LMRA:ta
  await admin('PUT', '/api/org', { settings: { lmraPolicy: 'recommended', requireSignature: false } });
  const p2 = (await admin('POST', '/api/permits', { type: 'general', title: 'Toinen', valid_from: iso(-1), valid_to: iso(8), workers: [u2.id], checklist: filledForm() })).body;
  assert.equal((await admin('POST', `/api/permits/${p2.id}/approve`)).body.active, true);

  // LMRA:n sisältö on luettavissa jälkikäteen
  const lid = r.body.lmras.at(-1).id;
  const l = (await admin('GET', `/api/permits/${p.id}/lmra/${lid}`)).body;
  assert.equal(l.name, 'Olli Operaattori');
  assert.equal(l.form['l_risk.mech'], 'no');
});
