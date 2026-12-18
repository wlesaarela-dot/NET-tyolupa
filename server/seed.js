// Esimerkkiaineisto kokeilua varten: npm run seed
const crypto = require('crypto');
const { q } = require('./db');
const { DEFAULT_SETTINGS } = require('./services');

// Palauttaa true, jos aineisto lisättiin (tyhjään tietokantaan)
function seed() {
if (q.get(`SELECT id FROM orgs LIMIT 1`)) return false;
const hash = (pw) => { const s = crypto.randomBytes(16).toString('hex'); return `${s}:${crypto.scryptSync(pw, s, 64).toString('hex')}`; };
const PW = hash('demo1234');
const iso = (h) => new Date(Date.now() + h * 3600000).toISOString();

// Hälytä apua: tehtaan oma palokunta ensin, sitten 112 (asiakkaan protokolla)
const SETTINGS = { ...DEFAULT_SETTINGS, alarmNumbers: [{ label: 'Tehtaan palokunta (24 h)', number: '020 555 0112' }, { label: 'Yleinen hätänumero', number: '112' }],
  alarmAddress: 'Teollisuustie 1, 00100 Esimerkkilä. Ambulanssi pääportille 1.', alarmSafetyInfo: 'Kokoontumispaikka: pääportin parkkipaikka.\nKaasuhälytyksessä poistu tuulen yläpuolelle.\nValvomo 020 555 0100' };
const cust = q.run(`INSERT INTO orgs (name,kind,business_id,join_code,display_token,settings) VALUES ('Esimerkki Tehdas Oy','customer','1234567-8','TEHDAS01','demo-naytto',?)`, JSON.stringify(SETTINGS)).lastInsertRowid;
const cont = q.run(`INSERT INTO orgs (name,kind,business_id,join_code) VALUES ('Asennus ja Huolto Oy','contractor','8765432-1','ASENNUS1')`).lastInsertRowid;
q.run(`INSERT INTO org_links (customer_id,contractor_id) VALUES (?,?)`, cust, cont);

const user = (org, email, name, role, pw = PW, phone = null) => q.run(`INSERT INTO users (org_id,email,name,role,password_hash,phone) VALUES (?,?,?,?,?,?)`, org, email, name, role, pw, phone).lastInsertRowid;
const admin = user(cust, 'admin@demo.fi', 'Anna Admin', 'admin', PW, '040 100 2000');
const tj = user(cust, 'tj@demo.fi', 'Timo Työnjohtaja', 'supervisor', PW, '040 222 3333');
const op = user(cust, 'valvomo@demo.fi', 'Olli Operaattori', 'operator', PW, '040 444 5555');
const ins = user(cust, 'insinoori@demo.fi', 'Iida Insinööri', 'engineer');
user(cont, 'urakoitsija@demo.fi', 'Ulla Urakoitsija', 'contractor_admin');
const matti = user(cont, 'matti@demo.fi', 'Matti Asentaja', 'worker', PW, '040 123 4567');
const pekka = user(cont, 'pekka@demo.fi', 'Pekka Hitsaaja', 'worker', null); // kutsuttu, ei vielä tunnusta

// Osastot (tuotantolinjat): käyttäjä valitsee asetuksista, mitä osastoja tarkastelee
const dKattila = q.run(`INSERT INTO departments (org_id,name) VALUES (?,?)`, cust, 'Kattilalaitos').lastInsertRowid;
const dApu = q.run(`INSERT INTO departments (org_id,name) VALUES (?,?)`, cust, 'Apujärjestelmät').lastInsertRowid;
const plant = q.run(`INSERT INTO plants (org_id,name,location,description) VALUES (?,?,?,?)`, cust, 'Voimalaitos 1', 'Teollisuustie 1', 'Kattilalaitos ja apujärjestelmät').lastInsertRowid;
q.run(`INSERT INTO plants (org_id,name,location) VALUES (?,?,?)`, cust, 'Vedenkäsittely', 'Teollisuustie 3');
// Laiterakenne puuna: järjestelmä › laite › osalaite
const eq = (pos, name, type, energy, parent = null) => q.run(`INSERT INTO equipment (plant_id,parent_id,position,name,type,energy_sources) VALUES (?,?,?,?,?,?)`, plant, parent, pos, name, type, energy).lastInsertRowid;
const s310 = eq('310', 'Syöttövesijärjestelmä', 'Järjestelmä', null);
const p101 = eq('310-P-101', 'Syöttövesipumppu 1', 'Keskipakopumppu', 'Sähkö 400 V (M1), paine 25 bar, lämpö 140 °C', s310);
eq('310-M-101', 'Pumpun 1 moottori M1', 'Sähkömoottori 90 kW', 'Sähkö 400 V, lähtö MCC-1 / Q1', p101);
eq('310-V-101', 'Imuventtiili', 'Sulkuventtiili', 'Paine 25 bar', p101);
eq('310-V-102', 'Painepuolen venttiili', 'Sulkuventtiili', 'Paine 25 bar', p101);
const p102 = eq('310-P-102', 'Syöttövesipumppu 2', 'Keskipakopumppu', 'Sähkö 400 V (M2), paine 25 bar', s310);
eq('310-M-102', 'Pumpun 2 moottori M2', 'Sähkömoottori 90 kW', 'Sähkö 400 V, lähtö MCC-1 / Q2', p102);
const s320 = eq('320', 'Lauhdejärjestelmä', 'Järjestelmä', null);
const t01 = eq('320-T-001', 'Lauhdesäiliö', 'Säiliö', 'Paine, lämpö, kemikaalit (hydratsiini)', s320);
const s330 = eq('330', 'Paineilmajärjestelmä', 'Järjestelmä', null);
// Osasto järjestelmätasolla, alalaitteet perivät
q.run(`UPDATE equipment SET department_id=? WHERE id IN (?,?)`, dKattila, s310, s320);
q.run(`UPDATE equipment SET department_id=? WHERE id=?`, dApu, s330);
const k001 = eq('330-K-001', 'Ilmakompressori', 'Ruuvikompressori', 'Sähkö 400 V, paineilma 8 bar', s330);

const year = new Date().getFullYear();
// NET-kirjasto: sama pumppu on erotettu aiemmin, lista on purettu ja käytettävissä pohjana
const oldNet = q.run(`INSERT INTO net_forms (org_id,plant_id,equipment_id,number,title,description,status,created_by,sent_by,sent_at,ready_by,ready_at,released_by,released_at,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  cust, plant, p101, `NET-${year}-0001`, 'Syöttövesipumppu 1 tiivisteen vaihto', 'Pumppu erotettu sähköstä ja prosessista.', 'released', ins, ins, iso(-24 * 40), op, iso(-24 * 40), op, iso(-24 * 38), iso(-24 * 41)).lastInsertRowid;
const net = q.run(`INSERT INTO net_forms (org_id,plant_id,equipment_id,number,title,description,status,created_by,sent_by,sent_at) VALUES (?,?,?,?,?,?,?,?,?,?)`,
  cust, plant, p101, `NET-${year}-0002`, 'Syöttövesipumppu 1 laakerinvaihto', 'Pumppu erotetaan sähköstä ja prosessista.', 'isolating', ins, ins, iso(-2)).lastInsertRowid;
// Lukituspisteet NET-lomakkeen ryhmittäin (Käyttö / Sähkö / Automaatio), ks. server/net-kinds.js
const NK = require('./net-kinds');
const POINTS = [
  [p101, 'Turvakytkin 310-P-101 (pumpun vieressä)', { kind: 'turvakytkin' }],
  [p101, 'Moottorilähtö M1, pääkytkin Q1 (MCC-1)', { kind: 'paakytkin' }],
  [p101, 'Imuventtiili 310-V-101', { kind: 'kasiventtiili', setting: 'kiinni', normal_pos: 'auki' }],
  [p101, 'Painepuolen venttiili 310-V-102', { kind: 'kasiventtiili', setting: 'kiinni', normal_pos: 'auki' }],
  [p101, 'Minimivirtausventtiili 310-FV-104', { kind: 'automaatio', measures: ['mek', 'paine'], setting: 'kiinni' }],
  [p101, 'Tyhjennysventtiili 310-V-103', { kind: 'kasiventtiili', setting: 'auki', normal_pos: 'kiinni' }],
].map(([e, point, b]) => [e, point, NK.normalize(b)]);
const insPoint = (netId, i, e, point, t, extra) => q.run(`INSERT INTO net_points (net_id,seq,equipment_id,point,energy_type,method,kind,setting,normal_pos,measures,manual_valve,lock_no,status,isolated_by,isolated_at,verified_by,verified_at,removed_by,removed_at,photo_skipped) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  netId, i + 1, e, point, t.energy_type, t.method, t.kind, t.setting, t.normal_pos, t.measures, NK.KINDS[t.kind].photo ? 1 : 0, ...extra);
POINTS.forEach(([e, point, t], i) => insPoint(oldNet, i, e, point, t, [`L-${100 + i + 1}`, 'removed', op, iso(-24 * 40), op, iso(-24 * 40), op, iso(-24 * 38), 0]));
// Käynnissä oleva lukitus: kolme ensimmäistä kohtaa kuitattu tabletilla
POINTS.forEach(([e, point, t], i) => {
  const done = i < 3;
  insPoint(net, i, e, point, t, [done ? `L-${100 + i + 1}` : null, done ? 'verified' : 'pending', done ? op : null, done ? iso(-1) : null, done ? op : null, done ? iso(-1) : null, null, null, done && NK.KINDS[t.kind].photo ? 1 : 0]);
});
// Lukkorekisteri: lukkojen avainten NFC-tagit L-101…L-110 (esimerkkitunnisteet)
for (let i = 1; i <= 10; i++)
  q.run(`INSERT INTO lock_tags (org_id,uid,lock_no,note,created_by) VALUES (?,?,?,?,?)`, cust, `04:5e:10:${String(i).padStart(2, '0')}:a1:7c:80`, `L-${100 + i}`, i <= 5 ? 'Sähkö, punainen' : 'Prosessi, sininen', op);
// Insinöörin luonnos, ei vielä lähetetty kentälle
const draft = q.run(`INSERT INTO net_forms (org_id,plant_id,equipment_id,number,title,status,created_by) VALUES (?,?,?,?,?,?,?)`,
  cust, plant, t01, `NET-${year}-0003`, 'Lauhdesäiliön tarkastus', 'draft', ins).lastInsertRowid;
insPoint(draft, 0, t01, 'Tuloventtiili 320-V-001', NK.normalize({ kind: 'kasiventtiili', setting: 'kiinni', normal_pos: 'auki' }), [null, 'pending', null, null, null, null, null, null, 0]);
insPoint(draft, 1, t01, 'Lauhdepumpun syöttö, katkaisija F12', NK.normalize({ kind: 'katkaisija' }), [null, 'pending', null, null, null, null, null, null, 0]);
// Aikataulu: käynnissä olevan lukituksen suunniteltu purku ja kaksi aikataulutettua listaa.
// NET-0005 menee päällekkäin NET-0002:n kanssa samassa pumpussa (päällekkäisyysvaroitus).
q.run(`UPDATE net_forms SET planned_start=?, planned_end=? WHERE id=?`, iso(-2), iso(6), net);
const sched = (no, e, title, start, end, pts) => {
  const id = q.run(`INSERT INTO net_forms (org_id,plant_id,equipment_id,number,title,status,created_by,scheduled_by,scheduled_at,planned_start,planned_end) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    cust, plant, e, `NET-${year}-${no}`, title, 'scheduled', ins, ins, iso(-1), iso(start), iso(end)).lastInsertRowid;
  pts.forEach(([pe, point, t], i) => insPoint(id, i, pe, point, NK.normalize(t), [null, 'pending', null, null, null, null, null, null, 0]));
  return id;
};
sched('0004', k001, 'Ilmakompressorin huolto', 22, 30, [
  [k001, 'Kompressorin turvakytkin', { kind: 'turvakytkin' }],
  [k001, 'Paineilman ulostuloventtiili', { kind: 'kasiventtiili', setting: 'kiinni', normal_pos: 'auki' }]]);
sched('0005', p101, 'Syöttövesipumppu 1 kytkimen tarkastus', 4, 7, [[p101, 'Moottorilähtö M1, pääkytkin Q1 (MCC-1)', { kind: 'paakytkin' }]]);

// Työluvan lomake (server/permit-forms.js): A- ja B-riskit vastattu, tulityö lisäosana toisessa luvassa
const PFS = require('./permit-forms');
const allNo = (key) => Object.fromEntries(PFS.BASE.sections.find((x) => x.key === key).items.map(([k]) => [`${key}.${k}`, 'no']));
const baseForm = (extra) => JSON.stringify({ v: 2, f: { ...allNo('a'), ...allNo('b'), 'c.helmet': true, 'c.glasses': true, 'c.ear': true, 'c.gloves': true, 'c.shoes': true,
  'd.firstaid': true, 'd.extinguisher': true, 'd.exit': true, 'd.emergency': true, ...extra } });
const permit = q.run(`INSERT INTO permits (org_id,plant_id,equipment_id,contractor_id,number,type,work_number,title,description,location,valid_from,valid_to,requires_net,net_id,status,created_by,checklist) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  cust, plant, p101, cont, `TL-${new Date().getFullYear()}-0001`, 'general', 'WO-24017', 'Syöttövesipumpun laakerinvaihto', 'Vaihdetaan pumpun NDE- ja DE-laakerit.', 'Pumppuhalli, taso 0',
  iso(0), iso(10), 1, net, 'waiting_net', tj, baseForm({ 'info.level': '0', 'info.pillar': 'L/24', 'info.door': 'O12', 'info.callpoint': 'Pilari L/22, oven O12 vieressä', 'a.elec_start': 'yes', 'a.elec_start.note': 'Pumpun moottori lukitaan NET-tilassa', 'a.mech': 'yes', 'b.lifting': 'yes', 'b.lifting.note': 'Laakerit nostetaan taljalla', 'hr.lift': true, 'hr.lift.detail': 'Ketjutalja 500 kg, nostot Matti Asentaja' })).lastInsertRowid;
q.run(`INSERT INTO permit_workers VALUES (?,?)`, permit, matti);

const hot = q.run(`INSERT INTO permits (org_id,plant_id,equipment_id,contractor_id,number,type,work_number,title,location,valid_from,valid_to,requires_net,status,created_by,approved_by,approved_at,checklist) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  cust, plant, t01, cont, `TL-${new Date().getFullYear()}-0002`, 'general', 'WO-24018', 'Kannakkeen hitsaus lauhdesäiliön viereen', 'Kattilahalli, taso +6',
  iso(-3), iso(1.5), 0, 'approved', tj, tj, iso(-3), baseForm({ 'info.level': '+6', 'info.pillar': 'J/40', 'info.door': '203', 'info.callpoint': 'Pilari J/38', 'b.platform': 'yes', 'b.platform.note': 'Työtaso kaiteellinen', 'hr.hot': true,
    'h_pre.card': true, 'h_pre.alt': true, 'h_pre.inspected': true,
    ...Object.fromEntries(PFS.ADDONS.hot.sections.find((x) => x.key === 'h_haz').items.map(([k]) => [`h_haz.${k}`, 'none'])), 'h_haz.cables': 'need',
    'h_method.arc': true, 'h_safety.clean': true, 'h_safety.clean.by': 'contractor', 'h_safety.cables': true, 'h_safety.cables.by': 'contractor', 'h_safety.blankets': true, 'h_safety.blankets.by': 'contractor',
    'h_ext.base': true, 'h_ext.blanket': true, 'h_watch.during': 'Pekka Hitsaaja 040 765 4321', 'h_watch.after_hours': '1', 'h_watch.after': 'Pekka Hitsaaja 040 765 4321', 'h_watch.supervisor': 'Timo Työnjohtaja' })).lastInsertRowid;
q.run(`INSERT INTO permit_workers VALUES (?,?)`, hot, matti);

q.run(`INSERT INTO site_permits (customer_id,contractor_id,worker_id,valid_from,valid_to,induction_date,card_info,status,applied_by,decided_by,decided_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  cust, cont, matti, iso(-24 * 30), iso(24 * 60), iso(-24 * 30).slice(0, 10), 'Työturvallisuuskortti, tulityökortti', 'approved', matti, admin, iso(-24 * 29));
q.run(`INSERT INTO site_permits (customer_id,contractor_id,worker_id,valid_from,valid_to,card_info,status,applied_by) VALUES (?,?,?,?,?,?,?,?)`,
  cust, cont, pekka, iso(0), iso(24 * 30), 'Työturvallisuuskortti', 'pending', matti);

q.run(`INSERT INTO hour_entries (customer_id,contractor_id,worker_id,work_number,permit_id,start_at,end_at,hours,description,status,entered_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  cust, cont, matti, 'WO-24018', hot, iso(-2.5), iso(-0.5), 2, 'Kannakkeen sovitus ja hitsaus', 'submitted', matti);
q.run(`INSERT INTO hour_entries (customer_id,contractor_id,worker_id,work_number,start_at,end_at,hours,description,warning,status,entered_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  cust, cont, matti, 'WO-24017', iso(-26), iso(-22), 4, 'Valmistelut', 'Tunteja merkitty ajalle, jolloin työlupa ei ollut voimassa', 'submitted', matti);

// Kaikki esimerkkiluvat ja -NET-listat koskevat kattilalaitoksen laitteita
q.run(`UPDATE permits SET department_id=? WHERE org_id=?`, dKattila, cust);
q.run(`UPDATE net_forms SET department_id=? WHERE org_id=?`, dKattila, cust);
q.run(`UPDATE net_forms SET department_id=? WHERE equipment_id=?`, dApu, k001);

return true;
}
module.exports = seed;

if (require.main === module) {
  if (!seed()) { console.log('Tietokannassa on jo dataa, esimerkkiaineistoa ei lisätty.'); process.exit(0); }
  console.log(`Esimerkkiaineisto lisätty. Salasana kaikille: demo1234
  Tilaaja:     admin@demo.fi (pääkäyttäjä), tj@demo.fi (työnjohtaja), insinoori@demo.fi (tuotannon insinööri), valvomo@demo.fi (operaattori)
  Urakoitsija: urakoitsija@demo.fi, työntekijä matti@demo.fi
  Valvomonäyttö: /board.html?t=demo-naytto
  Tilaajan liittymiskoodi TEHDAS01, urakoitsijan koodi ASENNUS1 (pekka@demo.fi voi luoda tunnuksen)`);
}
