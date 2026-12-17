// Ilmoitukset, push, reaaliaikaiset tapahtumat (SSE) ja liiketoimintasäännöt
const webpush = require('web-push');
const crypto = require('crypto');
const { q } = require('./db');

const nowIso = () => new Date().toISOString();

// ---------- VAPID / push ----------
function vapidKeys() {
  if (process.env.VAPID_PUBLIC && process.env.VAPID_PRIVATE)
    return { publicKey: process.env.VAPID_PUBLIC, privateKey: process.env.VAPID_PRIVATE };
  const row = q.get(`SELECT v FROM kv WHERE k='vapid'`);
  if (row) return JSON.parse(row.v);
  const keys = webpush.generateVAPIDKeys();
  q.run(`INSERT INTO kv (k,v) VALUES ('vapid',?)`, JSON.stringify(keys));
  return keys;
}
const VAPID = vapidKeys();
webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', VAPID.publicKey, VAPID.privateKey);

async function pushTo(userId, payload) {
  const subs = q.all(`SELECT endpoint, data FROM push_subs WHERE user_id=?`, userId);
  for (const s of subs) {
    try { await webpush.sendNotification(JSON.parse(s.data), JSON.stringify(payload)); }
    catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) q.run(`DELETE FROM push_subs WHERE endpoint=?`, s.endpoint);
    }
  }
}

// ---------- SSE ----------
const clients = new Set(); // { res, userId, orgIds:Set, board:boolean }
// Firebase Hostingin kautta yksittäinen pyyntö katkeaa 60 sekunnissa. SSE_MAX_SECONDS
// sulkee virran hallitusti ennen sitä, ja selain yhdistää uudelleen (retry).
const SSE_MAX_MS = Number(process.env.SSE_MAX_SECONDS || 0) * 1000;
function openStream(res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 2000\n: connected\n\n');
  if (SSE_MAX_MS > 0) {
    const t = setTimeout(() => res.end(), SSE_MAX_MS);
    res.on('close', () => clearTimeout(t));
  }
}
function addClient(c) {
  clients.add(c);
  c.res.on('close', () => clients.delete(c));
}
function emit(orgIds, event) {
  const ids = new Set(orgIds.filter(Boolean));
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const c of clients) {
    if ([...c.orgIds].some((o) => ids.has(o))) c.res.write(data);
  }
}
function emitUser(userId, event) {
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const c of clients) if (c.userId === userId) c.res.write(data);
}
setInterval(() => { for (const c of clients) c.res.write(': ping\n\n'); }, Number(process.env.SSE_PING_SECONDS || 25) * 1000).unref();

// ---------- Ilmoitukset ----------
function notify(userIds, { title, body = '', link = '', level = 'info', push = true }) {
  const uniq = [...new Set(userIds.filter(Boolean))];
  for (const uid of uniq) {
    q.run(`INSERT INTO notifications (user_id,title,body,link,level) VALUES (?,?,?,?,?)`, uid, title, body, link, level);
    emitUser(uid, { type: 'notification', title, body, level, link });
    if (push) pushTo(uid, { title, body, link, level }).catch(() => {});
  }
}
const orgUsers = (orgId, roles) =>
  q.all(`SELECT id FROM users WHERE org_id=? AND active=1 AND password_hash IS NOT NULL
         AND role IN (${roles.map(() => '?').join(',')})`, orgId, ...roles).map((r) => r.id);

function audit(user, entity, entityId, action, details) {
  q.run(`INSERT INTO audit_log (org_id,user_id,entity,entity_id,action,details) VALUES (?,?,?,?,?,?)`,
    user?.org_id ?? null, user?.id ?? null, entity, entityId ?? null, action, details ? JSON.stringify(details) : null);
}

// ---------- Numerointi ----------
const PERMIT_PREFIX = { general: 'TL', hot: 'TT', tank: 'SL', excavation: 'KL' };
function nextNumber(table, orgId, prefix) {
  const year = new Date().getFullYear();
  const like = `${prefix}-${year}-%`;
  const row = q.get(`SELECT number FROM ${table} WHERE org_id=? AND number LIKE ? ORDER BY number DESC LIMIT 1`, orgId, like);
  const n = row ? parseInt(row.number.split('-').pop(), 10) + 1 : 1;
  return `${prefix}-${year}-${String(n).padStart(4, '0')}`;
}

// ---------- Asetukset ----------
// netPhotoPolicy: käsiventtiilin todistuskuva 'required' (pakollinen) tai 'recommended' (vahva suositus)
// lockNoPolicy: lukon numero 'required' (pakollinen kuitattaessa) tai 'optional'
const DEFAULT_SETTINGS = { requireSitePermit: true, expiryWarnMinutes: 120, hourWarnings: true, netPhotoPolicy: 'required', lockNoPolicy: 'required' };
function orgSettings(orgId) {
  const row = q.get(`SELECT settings FROM orgs WHERE id=?`, orgId);
  const s = { ...DEFAULT_SETTINGS, ...(row ? JSON.parse(row.settings || '{}') : {}) };
  if (!['required', 'recommended'].includes(s.netPhotoPolicy)) s.netPhotoPolicy = DEFAULT_SETTINGS.netPhotoPolicy;
  if (!['required', 'optional'].includes(s.lockNoPolicy)) s.lockNoPolicy = DEFAULT_SETTINGS.lockNoPolicy;
  return s;
}

// ---------- Säännöt ----------
class RuleError extends Error { constructor(msg, details) { super(msg); this.status = 409; this.details = details; } }

/** Tarkistaa, onko työntekijällä voimassa oleva työmaalupa koko aikavälille. */
function validSitePermit(customerId, workerId, from, to) {
  return q.get(`SELECT * FROM site_permits WHERE customer_id=? AND worker_id=? AND status='approved'
                AND valid_from<=? AND valid_to>=? ORDER BY valid_to DESC LIMIT 1`,
  customerId, workerId, from || nowIso(), to || nowIso());
}

/** Palauttaa listan työntekijöistä, joilta puuttuu voimassa oleva työmaalupa luvan ajalle. */
function workersMissingSitePermit(permit, workerIds) {
  if (!orgSettings(permit.org_id).requireSitePermit) return [];
  const missing = [];
  for (const wid of workerIds) {
    const u = q.get(`SELECT id, name, org_id FROM users WHERE id=?`, wid);
    if (!u) continue;
    if (u.org_id === permit.org_id) continue; // tilaajan omat työntekijät eivät tarvitse työmaalupaa
    if (!validSitePermit(permit.org_id, wid, permit.valid_from, permit.valid_to)) missing.push(u.name);
  }
  return missing;
}

/** Työluvan myöntämisen ehdot: NET valmis, työmaaluvat kunnossa, voimassaoloaika annettu. */
function approvalBlockers(permit) {
  const blockers = [];
  if (!permit.valid_from || !permit.valid_to) blockers.push('Voimassaoloaika puuttuu');
  else if (permit.valid_to <= permit.valid_from) blockers.push('Voimassaolon loppu on ennen alkua');
  if (permit.requires_net) {
    if (!permit.net_id) blockers.push('Työ vaatii NET-tilan, mutta NET-kaavaketta ei ole liitetty');
    else {
      const net = q.get(`SELECT status, number FROM net_forms WHERE id=?`, permit.net_id);
      if (!net || net.status !== 'ready') blockers.push(`NET-tila ${net?.number || ''} ei ole merkitty valmiiksi`);
    }
  }
  const workers = q.all(`SELECT user_id FROM permit_workers WHERE permit_id=?`, permit.id).map((r) => r.user_id);
  if (!workers.length) blockers.push('Luvalle ei ole lisätty työntekijöitä');
  const missing = workersMissingSitePermit(permit, workers);
  if (missing.length) blockers.push(`Ei voimassa olevaa työmaalupaa: ${missing.join(', ')}`);
  return blockers;
}

/** NET-tilan purkamisen esteet: kaikki liitetyt työluvat on kuitattava valmiiksi. */
function releaseBlockers(netId) {
  return q.all(`SELECT number, title, status FROM permits WHERE net_id=? AND status NOT IN ('completed','cancelled','template')`, netId)
    .map((p) => `Työlupa ${p.number || ''} "${p.title}" ei ole kuitattu valmiiksi`);
}

/** Tuntikirjauksen varoitus: onko työntekijällä työnumerolle voimassa oleva työlupa koko ajalle. */
function hourWarning(entry) {
  if (!orgSettings(entry.customer_id).hourWarnings) return null;
  const permits = q.all(`SELECT p.* FROM permits p JOIN permit_workers w ON w.permit_id=p.id
      WHERE p.org_id=? AND w.user_id=? AND p.status IN ('approved','completed') AND p.work_number=?`,
  entry.customer_id, entry.worker_id, entry.work_number);
  const covered = permits.some((p) => {
    const start = p.approved_at && p.approved_at > p.valid_from ? p.approved_at : p.valid_from;
    let end = p.valid_to;
    if (p.completed_at && p.completed_at < end) end = p.completed_at;
    return start <= entry.start_at && end >= entry.end_at;
  });
  if (covered) return null;
  return permits.length
    ? 'Tunteja merkitty ajalle, jolloin työlupa ei ollut voimassa'
    : 'Työnumerolle ei löydy työntekijän työlupaa';
}

// ---------- Ajastettu valvonta: vanhenevat työluvat ----------
function checkExpiries() {
  const now = new Date();
  const permits = q.all(`SELECT * FROM permits WHERE status='approved' AND valid_to IS NOT NULL`);
  for (const p of permits) {
    const s = orgSettings(p.org_id);
    const to = new Date(p.valid_to);
    const minutesLeft = (to - now) / 60000;
    const recipients = [
      ...orgUsers(p.org_id, ['admin', 'supervisor']),
      p.created_by,
      ...q.all(`SELECT user_id FROM permit_workers WHERE permit_id=?`, p.id).map((r) => r.user_id),
    ];
    if (minutesLeft <= 0 && !p.warned_expired) {
      q.run(`UPDATE permits SET warned_expired=1, warned_expiring=1 WHERE id=?`, p.id);
      notify(recipients, { title: `Työlupa ${p.number} on vanhentunut`, body: `"${p.title}" ei ole kuitattu valmiiksi. Kuittaa työ tai jatka lupaa.`, link: `#/permits/${p.id}`, level: 'danger' });
      emit([p.org_id, p.contractor_id], { type: 'permit', id: p.id });
    } else if (minutesLeft > 0 && minutesLeft <= s.expiryWarnMinutes && !p.warned_expiring) {
      q.run(`UPDATE permits SET warned_expiring=1 WHERE id=?`, p.id);
      notify(recipients, { title: `Työlupa ${p.number} vanhenee pian`, body: `"${p.title}" vanhenee ${Math.round(minutesLeft)} min kuluttua.`, link: `#/permits/${p.id}`, level: 'warning' });
      emit([p.org_id, p.contractor_id], { type: 'permit', id: p.id });
    }
  }
}

const randomCode = (n = 8) => crypto.randomBytes(n).toString('base64url').replace(/[-_]/g, '').slice(0, n).toUpperCase();

module.exports = {
  nowIso, VAPID, notify, openStream, orgUsers, audit, emit, addClient, nextNumber, PERMIT_PREFIX,
  orgSettings, DEFAULT_SETTINGS, RuleError, approvalBlockers, releaseBlockers, workersMissingSitePermit,
  validSitePermit, hourWarning, checkExpiries, randomCode,
};
