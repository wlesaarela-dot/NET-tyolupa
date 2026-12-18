// Hälytä apua: avunpyyntö sovelluksen sisällä valvomoon, vuoromestareille ja muille asiakkaan valitsemille.
//
// Rajat: sovellus EI korvaa hätänumeroon soittamista. Soittopainike näytetään käyttäjälle aina ensin, eikä
// se odota palvelinta. Push-ilmoitus voi myöhästyä tai jäädä tulematta (äänetön puhelin, sovellus kiinni,
// iPhonessa sovellusta ei asennettu kotivalikkoon), joten hälytys näkyy aina myös valvomonäytöllä.
const { q } = require('./db');
const S = require('./services');
const PF = require('./permit-forms');

// Tehdaskartta (server/map.js, oma kehityshaaransa): luvan sijainti tasolla ja lähimmät turvapisteet reittejä pitkin.
// Jos karttaa ei ole, käytetään luvalle käsin kirjoitettuja sijaintitietoja.
let MAP = null;
try { MAP = require('./map'); } catch { /* kartta ei ole käytössä */ }
function mapFor(p) {
  try { return MAP?.nearestForPermit?.(q, p) || null; } catch (e) { console.error(e); return null; }
}
const levelName = (l) => (l && typeof l === 'object' ? l.name : l) || null;

const KINDS = { injury: 'Tapaturma', fire: 'Tulipalo', gas: 'Kaasu- tai kemikaalivuoto', other: 'Muu hätä' };
const clean = (v, max = 120) => { const s = String(v ?? '').trim().slice(0, max); return s || null; };
const parseIds = (s) => { try { return JSON.parse(s || '[]'); } catch { return []; } };

/** Luvan sijainti: käsin kirjoitetut tiedot (Työkohteen tarkenteet), puuttuvat kartalta. withSafety: lähimmät turvapisteet. */
function permitLocation(p, withSafety = false) {
  let f = {};
  try { const c = JSON.parse(p.checklist || '{}'); if (c.v === 2) f = c.f || {}; } catch { /* vanha lupa */ }
  const map = mapFor(p);
  const near = (key) => map?.items?.find((i) => i.key === key);
  const callpoint = f['info.callpoint'] || (near('alarm') ? [near('alarm').label, near('alarm').cell].filter(Boolean).join(', ') : null);
  const out = { level: f['info.level'] || levelName(map?.level), pillar: f['info.pillar'] || map?.cell || null, door: f['info.door'] || null, callpoint };
  if (withSafety) out.safety_points = map?.items || [];
  return out;
}
const locText = (a) => [a.loc_level && `Taso ${a.loc_level}`, a.loc_pillar && `pilari ${a.loc_pillar}`, a.loc_door && `lähin ovi ${a.loc_door}`].filter(Boolean).join(' · ');

/** Tasot korkeusjärjestykseen: numero tekstistä (esim. "+7,5", "kerros 8", "-1"), muut perään alkuperäisessä järjestyksessä. */
function sortLevels(list) {
  const num = (s) => { const m = String(s).replace(',', '.').match(/[-+]?\d+(\.\d+)?/); return m ? Number(m[0]) : null; };
  return list.map((v, i) => ({ v, i, n: num(v) })).sort((a, b) => (a.n === null) - (b.n === null) || (a.n ?? 0) - (b.n ?? 0) || a.i - b.i).map((x) => x.v);
}
/** Pikavalinnat "Olen muualla" -sijainnille: tehdaskartan tasot (jos käytössä) sekä luvilla ja hälytyksissä käytetyt tasot ja pilarit. */
function quickPlaces(orgId) {
  const uniq = (list) => [...new Set(list.map((x) => String(x ?? '').trim()).filter(Boolean))];
  let mapLevels = [];
  try { mapLevels = q.all(`SELECT name FROM map_levels WHERE org_id=? ORDER BY sort, id`, orgId).map((r) => r.name); } catch { /* kartta ei käytössä */ }
  const used = (key, col) => q.all(`SELECT v FROM (SELECT json_extract(checklist, '$.f."info.${key}"') v, id FROM permits WHERE org_id=? AND json_valid(checklist)
      UNION ALL SELECT ${col} v, id FROM alarms WHERE org_id=?) WHERE v IS NOT NULL AND v!='' GROUP BY v ORDER BY COUNT(*) DESC, MAX(id) DESC LIMIT 40`, orgId, orgId).map((r) => r.v);
  // Kartan tasot ovat tehtaan omassa järjestyksessä; muuten järjestetään korkeuden mukaan
  const levels = mapLevels.length ? uniq([...mapLevels, ...sortLevels(uniq(used('level', 'loc_level')))]) : sortLevels(uniq(used('level', 'loc_level')));
  return { levels: levels.slice(0, 40), pillars: uniq(used('pillar', 'loc_pillar')) };
}
/** Lähin ovi tason ja pilarin perusteella tehdaskartasta (server/map.js nearestDoor), jos kartta on käytössä. */
function nearestDoor(orgId, level, pillar) {
  try { return MAP?.nearestDoor?.(q, orgId, level, pillar) || null; } catch (e) { console.error(e); return null; }
}

/** Asiakkaan hälytysprotokolla, joka näytetään hälytysnäkymässä (myös urakoitsijan työntekijälle). */
function protocol(orgId) {
  const s = S.orgSettings(orgId);
  const org = q.get(`SELECT id,name FROM orgs WHERE id=?`, orgId);
  return { id: org.id, name: org.name, numbers: s.alarmNumbers, address: s.alarmAddress, instructions: s.alarmInstructions, safety: s.alarmSafetyInfo, ...quickPlaces(org.id) };
}

/** Kenelle hälytys lähtee: asetusten roolit ja nimetyt henkilöt, luvan myöntäjä ja laatija, urakoitsijan pääkäyttäjä. */
function recipientsFor(orgId, permit, senderId) {
  const s = S.orgSettings(orgId);
  const ids = [...S.orgUsers(orgId, s.alarmRoles)];
  if (s.alarmUsers.length)
    ids.push(...q.all(`SELECT id FROM users WHERE org_id=? AND active=1 AND id IN (${s.alarmUsers.map(() => '?').join(',')})`, orgId, ...s.alarmUsers).map((r) => r.id));
  if (permit) {
    for (const uid of [permit.approved_by, permit.created_by]) {
      const u = uid && q.get(`SELECT id FROM users WHERE id=? AND active=1 AND org_id=?`, uid, orgId);
      if (u) ids.push(u.id);
    }
    if (s.alarmContractor && permit.contractor_id) ids.push(...S.orgUsers(permit.contractor_id, ['contractor_admin']));
  }
  return [...new Set(ids)].filter((id) => id !== senderId);
}

function alarmDetails(a) {
  const user = q.get(`SELECT u.id,u.name,u.phone,u.role,o.name org_name FROM users u JOIN orgs o ON o.id=u.org_id WHERE u.id=?`, a.user_id);
  const permit = a.permit_id ? q.get(`SELECT p.id,p.number,p.title,pl.name plant_name,e.position eq_position,e.name eq_name FROM permits p
    LEFT JOIN plants pl ON pl.id=p.plant_id LEFT JOIN equipment e ON e.id=p.equipment_id WHERE p.id=?`, a.permit_id) : null;
  return {
    id: a.id, org_id: a.org_id, status: a.status, kind: a.kind, kind_label: KINDS[a.kind] || null,
    loc_level: a.loc_level, loc_pillar: a.loc_pillar, loc_door: a.loc_door, location: locText(a), elsewhere: !!a.elsewhere, note: a.note,
    created_at: a.created_at, end_reason: a.end_reason, ended_at: a.ended_at,
    ended_by_name: a.ended_by ? q.get(`SELECT name FROM users WHERE id=?`, a.ended_by)?.name : null,
    customer_name: q.get(`SELECT name FROM orgs WHERE id=?`, a.org_id)?.name,
    user, permit,
    recipients: parseIds(a.recipients),
    acks: q.all(`SELECT k.user_id,k.at,u.name,u.phone,u.role FROM alarm_acks k JOIN users u ON u.id=k.user_id WHERE k.alarm_id=? ORDER BY k.at`, a.id),
  };
}
/** Otsikko ja runko push-ilmoitukseen: kuka, mistä työstä, missä. */
function alarmText(d) {
  const work = d.permit ? `${d.permit.number || ''} ${d.permit.title}`.trim() : '';
  const where = d.location || (d.elsewhere ? 'sijainti ei tiedossa' : '');
  return {
    title: `🚨 APUA PYYDETTY${d.kind_label ? ': ' + d.kind_label : ''}`,
    body: [work, where, d.note, `${d.user.name}${d.user.phone ? ' ' + d.user.phone : ''} (${d.user.org_name})`].filter(Boolean).join(' · '),
  };
}

/** Valvomonäytölle: avoimet hälytykset ja 30 min sisällä perutut tai päättyneet. */
function boardAlarms(orgId) {
  const since = new Date(Date.now() - 30 * 60000).toISOString();
  return q.all(`SELECT * FROM alarms WHERE org_id=? AND (status='open' OR ended_at>=?) ORDER BY (status='open') DESC, id DESC LIMIT 10`, orgId, since)
    .map(alarmDetails).map((d) => ({ ...d, recipients: undefined, user: { name: d.user.name, phone: d.user.phone, org_name: d.user.org_name } }));
}

module.exports = function mountAlarms(api, { wrap, need, fail, isCustomer, isManager, linkedCustomerIds, canSeePermit }) {
  const canSee = (u, a) => a.user_id === u.id || parseIds(a.recipients).includes(u.id) || (isCustomer(u) && u.org_id === a.org_id);
  const canRespond = (u, a) => a.user_id !== u.id && (parseIds(a.recipients).includes(u.id) || (isCustomer(u) && u.org_id === a.org_id));
  function load(req) {
    const a = q.get(`SELECT * FROM alarms WHERE id=?`, req.params.id);
    if (!a || !canSee(req.user, a)) fail('Hälytystä ei löytynyt', 404);
    return a;
  }
  // Tila kaikille osapuolille: pyytäjä ja vastaanottajat saavat koko tilanteen, valvomo ja listat päivittyvät
  function broadcast(a) {
    const d = alarmDetails(a);
    for (const uid of new Set([a.user_id, ...d.recipients])) S.emitUser(uid, { type: 'alarm_update', alarm: d });
    S.emit([a.org_id], { type: 'alarm', id: a.id });
    return d;
  }

  // Hälytysnäkymän tiedot: asiakkaiden protokollat (numerot, osoite, ohje) ja omat voimassa olevat luvat sijainteineen.
  // Selain tallentaa nämä laitteelle, jotta soittonumerot ja ohjeet näkyvät myös ilman verkkoa.
  api.get('/alarm/context', wrap((req, res) => {
    const u = req.user;
    const scope = isCustomer(u) ? ['(p.org_id=? AND (p.created_by=? OR p.approved_by=? OR p.id IN (SELECT permit_id FROM permit_workers WHERE user_id=?)))', [u.org_id, u.id, u.id, u.id]]
      : u.role === 'contractor_admin' ? ['p.contractor_id=?', [u.org_id]]
        : ['p.id IN (SELECT permit_id FROM permit_workers WHERE user_id=?)', [u.id]];
    const permits = q.all(`SELECT p.*,pl.name plant_name,e.position eq_position,
        a.name approver_name, a.phone approver_phone
        FROM permits p LEFT JOIN plants pl ON pl.id=p.plant_id LEFT JOIN equipment e ON e.id=p.equipment_id LEFT JOIN users a ON a.id=p.approved_by
        WHERE p.status='approved' AND ${scope[0]} ORDER BY p.valid_to LIMIT 30`, ...scope[1])
      .map((p) => ({ id: p.id, org_id: p.org_id, number: p.number, title: p.title, location: p.location, valid_to: p.valid_to, plant_name: p.plant_name,
        eq_position: p.eq_position, approver_name: p.approver_name, approver_phone: p.approver_phone, ...permitLocation(p, true) }));
    const mine = q.all(`SELECT * FROM alarms WHERE user_id=? AND status='open' ORDER BY id DESC LIMIT 5`, u.id).map(alarmDetails);
    res.json({ customers: linkedCustomerIds(u).map(protocol), permits, kinds: KINDS, open: mine, user_id: u.id });
  }));

  // Lähin ovi kartalta (Olen muualla: taso valitaan, pilari kirjoitetaan)
  api.get('/alarm/nearest', wrap((req, res) => {
    const orgId = Number(req.query.customer_id) || linkedCustomerIds(req.user)[0];
    if (!linkedCustomerIds(req.user).includes(orgId)) fail('Tehdasta ei löytynyt', 404);
    const d = nearestDoor(orgId, clean(req.query.level), clean(req.query.pillar));
    res.json(d ? { door: d.label || d.door || null, cell: d.cell || null, meters: d.meters ?? null } : { door: null });
  }));

  api.post('/alarms', wrap((req, res) => {
    const u = req.user, b = req.body;
    const clientId = clean(b.client_id, 64);
    if (clientId) {
      const dup = q.get(`SELECT * FROM alarms WHERE user_id=? AND client_id=?`, u.id, clientId);
      if (dup) return res.json(alarmDetails(dup)); // sama hälytys lähetettiin jo (uusinta katkenneen yhteyden jälkeen)
    }
    let permit = null;
    if (b.permit_id) {
      permit = q.get(`SELECT * FROM permits WHERE id=?`, b.permit_id);
      if (!permit || !canSeePermit(u, permit)) fail('Työlupaa ei löytynyt', 404);
    }
    const customers = linkedCustomerIds(u);
    const orgId = permit ? permit.org_id : Number(b.customer_id) || customers[0];
    if (!orgId || !customers.includes(orgId)) fail('Valitse tehdas, jonne hälytys lähetetään');
    const elsewhere = !permit || !!b.elsewhere;
    const loc = permit && !b.elsewhere ? permitLocation(permit) : {};
    const kind = KINDS[b.kind] ? b.kind : null;
    const recipients = recipientsFor(orgId, permit, u.id);
    // Olen muualla ilman ovea: haetaan lähin ovi kartalta, jos mahdollista
    if (elsewhere && !clean(b.loc_door) && clean(b.loc_level) && clean(b.loc_pillar)) {
      const d = nearestDoor(orgId, clean(b.loc_level), clean(b.loc_pillar));
      if (d) b.loc_door = d.label || d.door;
    }
    const r = q.run(`INSERT INTO alarms (org_id,user_id,permit_id,kind,loc_level,loc_pillar,loc_door,elsewhere,note,recipients,client_id,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      orgId, u.id, permit?.id ?? null, kind, clean(b.loc_level) ?? loc.level ?? null, clean(b.loc_pillar) ?? loc.pillar ?? null, clean(b.loc_door) ?? loc.door ?? null,
      elsewhere ? 1 : 0, clean(b.note, 500), JSON.stringify(recipients), clientId, S.nowIso());
    const a = q.get(`SELECT * FROM alarms WHERE id=?`, r.lastInsertRowid);
    const d = broadcast(a);
    S.notify(recipients, { ...alarmText(d), link: `#/alarms/${a.id}`, level: 'danger' });
    S.audit(u, 'alarm', a.id, 'create', { permit_id: a.permit_id, kind, location: d.location, recipients: recipients.length });
    res.json(d);
  }));

  api.get('/alarms', wrap((req, res) => {
    const u = req.user;
    let rows;
    if (req.query.pending === '1') {
      // Kuittaamattomat avoimet hälytykset, joissa käyttäjä on vastaanottaja (näytetään heti sovellusta avattaessa)
      rows = q.all(`SELECT * FROM alarms a WHERE status='open' AND user_id!=? AND created_at>=?
        AND NOT EXISTS (SELECT 1 FROM alarm_acks k WHERE k.alarm_id=a.id AND k.user_id=?) ORDER BY id DESC LIMIT 20`,
      u.id, new Date(Date.now() - 12 * 3600000).toISOString(), u.id).filter((a) => canRespond(u, a));
    } else if (isCustomer(u)) {
      rows = q.all(`SELECT * FROM alarms WHERE org_id=? OR user_id=? ORDER BY id DESC LIMIT 200`, u.org_id, u.id);
    } else {
      rows = q.all(`SELECT * FROM alarms WHERE user_id=? OR recipients LIKE ? ORDER BY id DESC LIMIT 200`, u.id, `%${u.id}%`).filter((a) => canSee(u, a));
    }
    res.json(rows.map(alarmDetails));
  }));
  api.get('/alarms/:id', wrap((req, res) => res.json(alarmDetails(load(req)))));

  // Nähty, tulossa: pyytäjä näkee, kuka on tulossa
  api.post('/alarms/:id/ack', wrap((req, res) => {
    const a = load(req);
    if (!canRespond(req.user, a)) fail('Ei oikeutta', 403);
    if (a.status !== 'open') fail('Hälytys on jo päättynyt');
    q.run(`INSERT OR IGNORE INTO alarm_acks (alarm_id,user_id,at) VALUES (?,?,?)`, a.id, req.user.id, S.nowIso());
    S.notify([a.user_id], { title: `✔ ${req.user.name} näki hälytyksen ja on tulossa`, body: req.user.phone ? `Puhelin ${req.user.phone}` : '', link: `#/alarms/${a.id}`, level: 'success' });
    S.audit(req.user, 'alarm', a.id, 'ack');
    res.json(broadcast(a));
  }));
  // Peru: vahingossa lähetetty. Pyytäjä itse tai tilaajan työnjohtaja/pääkäyttäjä.
  api.post('/alarms/:id/cancel', wrap((req, res) => {
    const a = load(req);
    if (!(a.user_id === req.user.id || (isManager(req.user) && req.user.org_id === a.org_id))) fail('Ei oikeutta', 403);
    if (a.status !== 'open') fail('Hälytys on jo päättynyt');
    const reason = clean(req.body.reason, 300) || 'Lähetetty vahingossa';
    q.run(`UPDATE alarms SET status='cancelled', end_reason=?, ended_by=?, ended_at=? WHERE id=?`, reason, req.user.id, S.nowIso(), a.id);
    const fresh = q.get(`SELECT * FROM alarms WHERE id=?`, a.id);
    const d = broadcast(fresh);
    S.notify([a.user_id, ...d.recipients].filter((id) => id !== req.user.id),
      { title: 'Hälytys peruttu', body: `${d.user.name}: ${reason}. Varmista tarvittaessa soittamalla${d.user.phone ? ' ' + d.user.phone : ''}.`, link: `#/alarms/${a.id}`, level: 'warning' });
    S.audit(req.user, 'alarm', a.id, 'cancel', { reason });
    res.json(d);
  }));
  // Tilanne ohi: apu on paikalla tai tilanne hoidettu
  api.post('/alarms/:id/close', wrap((req, res) => {
    const a = load(req);
    if (!canRespond(req.user, a)) fail('Ei oikeutta', 403);
    if (a.status !== 'open') fail('Hälytys on jo päättynyt');
    const reason = clean(req.body.reason, 300) || 'Tilanne hoidettu';
    q.run(`UPDATE alarms SET status='closed', end_reason=?, ended_by=?, ended_at=? WHERE id=?`, reason, req.user.id, S.nowIso(), a.id);
    const d = broadcast(q.get(`SELECT * FROM alarms WHERE id=?`, a.id));
    S.notify([a.user_id, ...d.recipients].filter((id) => id !== req.user.id),
      { title: 'Hälytys päättynyt', body: `${req.user.name}: ${reason}`, link: `#/alarms/${a.id}`, level: 'info', push: false });
    S.audit(req.user, 'alarm', a.id, 'close', { reason });
    res.json(d);
  }));
};
module.exports.boardAlarms = boardAlarms;
module.exports.protocol = protocol;
module.exports.permitLocation = permitLocation;
module.exports.KINDS = KINDS;
