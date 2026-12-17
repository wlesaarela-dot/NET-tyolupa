// LOCKOUT – palvelin
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { q, DATA_DIR } = require('./db');
const S = require('./services');
const NK = require('./net-kinds');
const PF = require('./permit-forms');
const { nowIso, notify, orgUsers, audit, emit, RuleError } = S;

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use((req, res, next) => { req.body = req.body || {}; next(); });
app.use(express.static(path.join(__dirname, '..', 'public')));
// API-vastauksia ei saa tallentaa välimuisteihin (Firebase Hostingin CDN)
app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'private, no-store'); next(); });

// Firebase Hosting välittää Cloud Runiin vain evästeen nimeltä __session
const COOKIE = process.env.SESSION_COOKIE || '__session';
// Alipolku, jonka alla sovellus toimii (esim. /NET). Tyhjä = juuri.
const BASE_PATH = (process.env.BASE_PATH || '').replace(/\/+$/, '');
const COOKIE_PATH = BASE_PATH || '/';

// Kehitystila (DEV_MODE=1): ei kirjautumisikkunaa, kaikki käyttävät samaa aineistoa ja
// voivat vaihtaa roolia lennosta. Oletuksena pois päältä, jolloin oikea kirjautuminen on käytössä.
// DEV_ACCESS_CODE: valinnainen yhteinen pääsykoodi, joka kysytään kerran ennen sisäänpääsyä.
const DEV_MODE = /^(1|true|yes|on)$/i.test(process.env.DEV_MODE || '');
const DEV_CODE = DEV_MODE ? String(process.env.DEV_ACCESS_CODE || '') : '';
if (DEV_MODE) {
  if (require('./seed')()) console.log('Kehitystila: tyhjään tietokantaan lisättiin esimerkkiaineisto.');
  console.warn(`KEHITYSTILA PÄÄLLÄ: kirjautuminen ohitetaan${DEV_CODE ? ' (yhteinen pääsykoodi käytössä)' : ', KUKA TAHANSA osoitteen tietävä pääsee sisään'}.`);
}
// Oletuskäyttäjä kehitystilassa: ensimmäisen tilaajan (tehtaan) pääkäyttäjä
const devDefaultUser = () => q.get(`SELECT u.* FROM users u JOIN orgs o ON o.id=u.org_id
  WHERE u.active=1 ORDER BY (o.kind='customer') DESC, (u.role='admin') DESC, o.id, u.id LIMIT 1`);

// ======================= Apufunktiot =======================
const hashPw = (pw) => {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
};
const checkPw = (pw, stored) => {
  if (!stored) return false;
  const [salt, hash] = stored.split(':');
  const h = crypto.scryptSync(pw, salt, 64);
  return crypto.timingSafeEqual(h, Buffer.from(hash, 'hex'));
};
const bad = (res, msg, status = 400, details) => res.status(status).json({ error: msg, details });
const wrap = (fn) => (req, res) => {
  try {
    const r = fn(req, res);
    if (r instanceof Promise) r.catch((e) => handleErr(e, res));
  } catch (e) { handleErr(e, res); }
};
function handleErr(e, res) {
  if (e instanceof RuleError || e.status) return bad(res, e.message, e.status || 400, e.details);
  console.error(e);
  bad(res, 'Palvelinvirhe', 500);
}
const fail = (msg, status = 400, details) => { const e = new Error(msg); e.status = status; e.details = details; throw e; };

const CUSTOMER_ROLES = ['admin', 'supervisor', 'engineer', 'operator'];
const isCustomer = (u) => CUSTOMER_ROLES.includes(u.role);
const isManager = (u) => u.role === 'admin' || u.role === 'supervisor';
// NET-lukituslistojen laatijat: pääkäyttäjä, työnjohtaja ja tuotannon insinööri
const isPlanner = (u) => isManager(u) || u.role === 'engineer';
const publicUser = (u) => u && ({ id: u.id, org_id: u.org_id, email: u.email, name: u.name, phone: u.phone, role: u.role, active: u.active, electrical_pro: !!u.electrical_pro, registered: !!u.password_hash });
const userPrefs = (u) => { try { return JSON.parse(u.prefs || '{}') || {}; } catch { return {}; } };
// Osastorajaus: tilaajan käyttäjän valitsemat osastot (tyhjä = kaikki). Urakoitsijat ja työntekijät
// näkevät joka tapauksessa vain omat lupansa, joten rajaus ei koske heitä. ?all=1 ohittaa rajauksen.
function deptFilter(req, col) {
  if (!isCustomer(req.user) || req.query.all === '1') return null;
  const valid = new Set(q.all(`SELECT id FROM departments WHERE org_id=?`, req.user.org_id).map((d) => d.id));
  const ids = (userPrefs(req.user).departments || []).map(Number).filter((id) => valid.has(id));
  if (!ids.length) return null;
  // Osastoon kohdistamattomat näytetään aina, jotta mikään työ ei jää kenenkään näkymän ulkopuolelle
  return `(${col} IS NULL OR ${col} IN (${ids.join(',')}))`;
}
// Laitteen osasto: oma tai lähimmän yläposition
function equipmentDept(eqId) {
  for (let i = 0, id = eqId; id && i < 50; i++) {
    const e = q.get(`SELECT parent_id, department_id FROM equipment WHERE id=?`, id);
    if (!e) return null;
    if (e.department_id) return e.department_id;
    id = e.parent_id;
  }
  return null;
}
const checkDept = (orgId, id) => {
  if (id === undefined) return undefined;
  if (!id) return null;
  if (!q.get(`SELECT id FROM departments WHERE id=? AND org_id=?`, id, orgId)) fail('Osastoa ei löytynyt');
  return Number(id);
};
const linkedCustomerIds = (u) => isCustomer(u) ? [u.org_id]
  : q.all(`SELECT customer_id FROM org_links WHERE contractor_id=?`, u.org_id).map((r) => r.customer_id);

function parseCookies(h = '') {
  // Ensimmäinen samanniminen eväste voittaa: selain lähettää tarkemman polun (esim. /NET) evästeen ensin,
  // joten saman domainin muiden sovellusten __session-eväste ei sotke kirjautumista.
  const out = {};
  for (const part of h.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k && !(k in out)) { try { out[k] = decodeURIComponent(v.join('=')); } catch { out[k] = v.join('='); } }
  }
  return out;
}
function createSession(res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = new Date(Date.now() + 30 * 86400000).toISOString();
  q.run(`INSERT INTO sessions (token,user_id,expires_at) VALUES (?,?,?)`, token, userId, exp);
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=${COOKIE_PATH}; Max-Age=${30 * 86400}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
  return token;
}
function auth(req, res, next) {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[COOKIE] || cookies.sid || (req.headers.authorization || '').replace(/^Bearer /, '');
  const row = token && q.get(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at>? AND u.active=1`, token, nowIso());
  if (!row) {
    // Kehitystila ilman pääsykoodia: kirjataan automaattisesti oletuskäyttäjäksi
    const u = DEV_MODE && !DEV_CODE && devDefaultUser();
    if (!u) return res.status(401).json({ error: 'Kirjaudu sisään', devCode: !!DEV_CODE });
    req.user = u;
    req.token = createSession(res, u.id);
    return next();
  }
  req.user = row;
  req.token = token;
  next();
}
const need = (pred, msg = 'Ei oikeutta') => (req, res, next) => (pred(req.user) ? next() : bad(res, msg, 403));

// ======================= Rekisteröinti ja kirjautuminen =======================
function validateNewUser({ name, email, password }) {
  if (!name || !email || !password) fail('Nimi, sähköposti ja salasana vaaditaan');
  if (password.length < 8) fail('Salasanan on oltava vähintään 8 merkkiä');
  if (q.get(`SELECT id FROM users WHERE email=? AND password_hash IS NOT NULL`, email.toLowerCase())) fail('Sähköposti on jo käytössä');
}

app.post('/api/register/customer', wrap((req, res) => {
  const { orgName, businessId, name, email, password, phone } = req.body;
  if (!orgName) fail('Yrityksen nimi vaaditaan');
  validateNewUser(req.body);
  const user = q.tx(() => {
    const org = q.run(`INSERT INTO orgs (name,kind,business_id,join_code,display_token,settings) VALUES (?,?,?,?,?,?)`,
      orgName, 'customer', businessId || null, S.randomCode(8), crypto.randomBytes(16).toString('hex'), JSON.stringify(S.DEFAULT_SETTINGS));
    const u = q.run(`INSERT INTO users (org_id,email,name,phone,role,password_hash) VALUES (?,?,?,?,?,?)`,
      org.lastInsertRowid, email.toLowerCase(), name, phone || null, 'admin', hashPw(password));
    return q.get(`SELECT * FROM users WHERE id=?`, u.lastInsertRowid);
  });
  createSession(res, user.id);
  res.json({ user: publicUser(user) });
}));

app.post('/api/register/contractor', wrap((req, res) => {
  const { orgName, businessId, name, email, password, phone, customerCode } = req.body;
  if (!orgName) fail('Yrityksen nimi vaaditaan');
  validateNewUser(req.body);
  const customer = customerCode ? q.get(`SELECT id FROM orgs WHERE join_code=? AND kind='customer'`, customerCode.trim().toUpperCase()) : null;
  if (customerCode && !customer) fail('Tilaajan liittymiskoodia ei löytynyt');
  const user = q.tx(() => {
    const org = q.run(`INSERT INTO orgs (name,kind,business_id,join_code) VALUES (?,?,?,?)`, orgName, 'contractor', businessId || null, S.randomCode(8));
    if (customer) q.run(`INSERT INTO org_links (customer_id,contractor_id) VALUES (?,?)`, customer.id, org.lastInsertRowid);
    const u = q.run(`INSERT INTO users (org_id,email,name,phone,role,password_hash) VALUES (?,?,?,?,?,?)`,
      org.lastInsertRowid, email.toLowerCase(), name, phone || null, 'contractor_admin', hashPw(password));
    return q.get(`SELECT * FROM users WHERE id=?`, u.lastInsertRowid);
  });
  createSession(res, user.id);
  res.json({ user: publicUser(user) });
}));

// Työntekijä luo itse tunnuksen, jos hänet on lisätty urakoitsijan henkilöstöön
app.post('/api/register/worker', wrap((req, res) => {
  const { contractorCode, email, password, name, phone } = req.body;
  const org = q.get(`SELECT id FROM orgs WHERE join_code=? AND kind='contractor'`, (contractorCode || '').trim().toUpperCase());
  if (!org) fail('Urakoitsijan koodia ei löytynyt');
  if (!password || password.length < 8) fail('Salasanan on oltava vähintään 8 merkkiä');
  const u = q.get(`SELECT * FROM users WHERE org_id=? AND email=?`, org.id, (email || '').toLowerCase());
  if (!u) fail('Sähköpostia ei löydy urakoitsijan henkilöstöstä. Pyydä työnantajaasi lisäämään sinut ensin.');
  if (u.password_hash) fail('Tunnus on jo luotu. Kirjaudu sisään.');
  q.run(`UPDATE users SET password_hash=?, name=COALESCE(?,name), phone=COALESCE(?,phone) WHERE id=?`, hashPw(password), name || null, phone || null, u.id);
  createSession(res, u.id);
  res.json({ user: publicUser(q.get(`SELECT * FROM users WHERE id=?`, u.id)) });
}));

app.post('/api/auth/login', wrap((req, res) => {
  const u = q.get(`SELECT * FROM users WHERE email=? AND active=1`, (req.body.email || '').toLowerCase());
  if (!u || !checkPw(req.body.password || '', u.password_hash)) fail('Väärä sähköposti tai salasana', 401);
  createSession(res, u.id);
  res.json({ user: publicUser(u) });
}));
app.post('/api/auth/logout', auth, (req, res) => {
  q.run(`DELETE FROM sessions WHERE token=?`, req.token);
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=${COOKIE_PATH}; Max-Age=0`);
  res.json({ ok: true });
});
app.post('/api/auth/password', auth, wrap((req, res) => {
  if (!checkPw(req.body.current || '', req.user.password_hash)) fail('Nykyinen salasana on väärä');
  if (!req.body.password || req.body.password.length < 8) fail('Salasanan on oltava vähintään 8 merkkiä');
  q.run(`UPDATE users SET password_hash=? WHERE id=?`, hashPw(req.body.password), req.user.id);
  res.json({ ok: true });
}));

app.get('/api/me', auth, (req, res) => {
  const org = q.get(`SELECT id,name,kind,business_id,join_code,display_token,settings FROM orgs WHERE id=?`, req.user.org_id);
  org.settings = isCustomer(req.user) ? S.orgSettings(org.id) : {};
  if (!(req.user.role === 'admin' || req.user.role === 'contractor_admin')) { delete org.display_token; }
  if (req.user.role === 'worker') delete org.join_code;
  const unread = q.get(`SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read=0`, req.user.id).n;
  const prefs = userPrefs(req.user);
  const departments = q.all(`SELECT id,name FROM departments WHERE org_id=? ORDER BY name`, isCustomer(req.user) ? org.id : 0);
  res.json({ user: { ...publicUser(req.user), prefs }, org, departments, unread, vapidKey: S.VAPID.publicKey, dev: DEV_MODE, net_kinds: NK.catalog(), permit_forms: PF.catalog() });
});
// Omat näkymäasetukset (osastovalinta)
app.put('/api/me/prefs', auth, (req, res) => {
  const prefs = userPrefs(req.user);
  if (Array.isArray(req.body.departments)) {
    const valid = new Set(q.all(`SELECT id FROM departments WHERE org_id=?`, req.user.org_id).map((d) => d.id));
    prefs.departments = [...new Set(req.body.departments.map(Number))].filter((id) => valid.has(id));
  }
  q.run(`UPDATE users SET prefs=? WHERE id=?`, JSON.stringify(prefs), req.user.id);
  res.json({ prefs });
});

// ======================= Kehitystilan roolinvaihto =======================
if (DEV_MODE) {
  // Yhteinen pääsykoodi (jos asetettu) -> istunto oletuskäyttäjälle
  app.post('/api/dev/enter', wrap((req, res) => {
    const given = String(req.body.code || '').trim();
    if (!DEV_CODE || given.length !== DEV_CODE.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(DEV_CODE)))
      fail('Väärä pääsykoodi', 401);
    const u = devDefaultUser();
    if (!u) fail('Tietokannassa ei ole käyttäjiä', 500);
    createSession(res, u.id);
    res.json({ user: publicUser(u) });
  }));
  // Kaikki käyttäjät roolinvalitsimeen
  app.get('/api/dev/users', auth, (req, res) => {
    res.json(q.all(`SELECT u.id,u.name,u.email,u.role,o.name org_name,o.kind org_kind FROM users u JOIN orgs o ON o.id=u.org_id
      WHERE u.active=1 ORDER BY (o.kind='customer') DESC, o.id, (u.role='worker'), u.id`));
  });
  // Vaihda käyttäjää (roolia) ilman salasanaa
  app.post('/api/dev/switch', auth, wrap((req, res) => {
    const u = q.get(`SELECT * FROM users WHERE id=? AND active=1`, Number(req.body.userId));
    if (!u) fail('Käyttäjää ei löytynyt', 404);
    q.run(`DELETE FROM sessions WHERE token=?`, req.token);
    createSession(res, u.id);
    res.json({ user: publicUser(u) });
  }));
}

// ======================= Kaikki alla vaatii kirjautumisen =======================
const api = express.Router();
api.use(auth);

// ---------- Organisaatio ja asetukset ----------
api.put('/org', need((u) => u.role === 'admin' || u.role === 'contractor_admin'), wrap((req, res) => {
  const { name, business_id, settings } = req.body;
  const cur = q.get(`SELECT * FROM orgs WHERE id=?`, req.user.org_id);
  const merged = isCustomer(req.user) ? { ...S.orgSettings(cur.id), ...(settings || {}) } : {};
  if (merged.expiryWarnMinutes !== undefined) merged.expiryWarnMinutes = Math.max(5, parseInt(merged.expiryWarnMinutes, 10) || 120);
  q.run(`UPDATE orgs SET name=COALESCE(?,name), business_id=COALESCE(?,business_id), settings=? WHERE id=?`, name || null, business_id || null, JSON.stringify(merged), cur.id);
  audit(req.user, 'org', cur.id, 'update', req.body);
  res.json({ ok: true });
}));
api.post('/org/display-token', need((u) => u.role === 'admin'), (req, res) => {
  const t = crypto.randomBytes(16).toString('hex');
  q.run(`UPDATE orgs SET display_token=? WHERE id=?`, t, req.user.org_id);
  res.json({ display_token: t });
});
api.get('/org/links', (req, res) => {
  const rows = isCustomer(req.user)
    ? q.all(`SELECT o.id,o.name,o.business_id,l.created_at FROM org_links l JOIN orgs o ON o.id=l.contractor_id WHERE l.customer_id=? ORDER BY o.name`, req.user.org_id)
    : q.all(`SELECT o.id,o.name,o.business_id,l.created_at FROM org_links l JOIN orgs o ON o.id=l.customer_id WHERE l.contractor_id=? ORDER BY o.name`, req.user.org_id);
  res.json(rows);
});
api.post('/org/links', need((u) => u.role === 'contractor_admin'), wrap((req, res) => {
  const c = q.get(`SELECT id,name FROM orgs WHERE join_code=? AND kind='customer'`, (req.body.code || '').trim().toUpperCase());
  if (!c) fail('Tilaajan liittymiskoodia ei löytynyt');
  q.run(`INSERT OR IGNORE INTO org_links (customer_id,contractor_id) VALUES (?,?)`, c.id, req.user.org_id);
  notify(orgUsers(c.id, ['admin']), { title: 'Uusi urakoitsija liittyi', body: q.get(`SELECT name FROM orgs WHERE id=?`, req.user.org_id).name, link: '#/settings' });
  res.json({ ok: true, customer: c });
}));

// ---------- Käyttäjät ----------
api.get('/users', (req, res) => {
  res.json(q.all(`SELECT * FROM users WHERE org_id=? ORDER BY name`, req.user.org_id).map(publicUser));
});
api.post('/users', need((u) => u.role === 'admin' || u.role === 'contractor_admin'), wrap((req, res) => {
  const { name, email, phone, role, password } = req.body;
  if (!name || !email) fail('Nimi ja sähköposti vaaditaan');
  const allowed = req.user.role === 'admin' ? CUSTOMER_ROLES : ['contractor_admin', 'worker'];
  if (!allowed.includes(role)) fail('Virheellinen rooli');
  if (q.get(`SELECT id FROM users WHERE email=?`, email.toLowerCase())) fail('Sähköposti on jo käytössä');
  if (password && password.length < 8) fail('Salasanan on oltava vähintään 8 merkkiä');
  // Tilaajan admin antaa alkusalasanan. Urakoitsija lisää työntekijän henkilöstöön, ja työntekijä luo tunnuksen itse.
  const r = q.run(`INSERT INTO users (org_id,email,name,phone,role,password_hash) VALUES (?,?,?,?,?,?)`,
    req.user.org_id, email.toLowerCase(), name, phone || null, role, password ? hashPw(password) : null);
  audit(req.user, 'user', r.lastInsertRowid, 'create', { email, role });
  res.json(publicUser(q.get(`SELECT * FROM users WHERE id=?`, r.lastInsertRowid)));
}));
api.put('/users/:id', need((u) => u.role === 'admin' || u.role === 'contractor_admin'), wrap((req, res) => {
  const u = q.get(`SELECT * FROM users WHERE id=? AND org_id=?`, req.params.id, req.user.org_id);
  if (!u) fail('Käyttäjää ei löytynyt', 404);
  const { name, phone, role, active, password, electrical_pro } = req.body;
  const allowed = req.user.role === 'admin' ? CUSTOMER_ROLES : ['contractor_admin', 'worker'];
  if (role && !allowed.includes(role)) fail('Virheellinen rooli');
  if (u.id === req.user.id && (active === false || active === 0)) fail('Et voi poistaa omaa tunnustasi käytöstä');
  q.run(`UPDATE users SET name=COALESCE(?,name), phone=COALESCE(?,phone), role=COALESCE(?,role), active=COALESCE(?,active) WHERE id=?`,
    name || null, phone ?? null, role || null, active === undefined ? null : (active ? 1 : 0), u.id);
  if (password) { if (password.length < 8) fail('Salasanan on oltava vähintään 8 merkkiä'); q.run(`UPDATE users SET password_hash=? WHERE id=?`, hashPw(password), u.id); }
  if (electrical_pro !== undefined) q.run(`UPDATE users SET electrical_pro=? WHERE id=?`, electrical_pro ? 1 : 0, u.id);
  if (active === false || active === 0) q.run(`DELETE FROM sessions WHERE user_id=?`, u.id);
  audit(req.user, 'user', u.id, 'update', { name, role, active, electrical_pro });
  res.json(publicUser(q.get(`SELECT * FROM users WHERE id=?`, u.id)));
}));

// Työntekijät, jotka voidaan liittää työlupaan (tilaajan omat + liitettyjen urakoitsijoiden työntekijät)
api.get('/workers', need(isCustomer), (req, res) => {
  const from = req.query.from || nowIso(), to = req.query.to || nowIso();
  const settings = S.orgSettings(req.user.org_id);
  const rows = q.all(`SELECT u.id,u.name,u.email,u.phone,u.role,o.id org_id,o.name org_name,o.kind
      FROM users u JOIN orgs o ON o.id=u.org_id
      WHERE u.active=1 AND (u.org_id=? OR u.org_id IN (SELECT contractor_id FROM org_links WHERE customer_id=?))
      ORDER BY o.kind DESC, o.name, u.name`, req.user.org_id, req.user.org_id);
  res.json(rows.map((w) => {
    const sp = w.kind === 'contractor' ? S.validSitePermit(req.user.org_id, w.id, from, to) : null;
    return { ...w, site_permit_ok: w.kind === 'customer' || !settings.requireSitePermit || !!sp, site_permit_valid_to: sp?.valid_to || null };
  }));
});

// ---------- Lukkorekisteri ja NFC-tagit ----------
// Tagin UID normalisoidaan muotoon 04:a2:1b:... (Web NFC antaa sen jo näin, käsin syötetty voi olla ilman erottimia)
const normUid = (v) => {
  const raw = String(v || '').trim().toLowerCase();
  const hex = raw.replace(/[^0-9a-f]/g, '');
  return hex.length >= 8 && hex.length % 2 === 0 && /^[0-9a-f:\-\s]+$/.test(raw) ? hex.match(/../g).join(':') : raw;
};
const normLockNo = (v) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
/** Kohta, jossa lukko on parhaillaan kiinni (lukittu tai varmistettu, ei pohja) */
function lockInUse(orgId, lockNo, exceptPointId = 0) {
  if (!lockNo) return null;
  return q.get(`SELECT np.id, np.point, np.seq, np.lock_no, n.id net_id, n.number, n.title FROM net_points np JOIN net_forms n ON n.id=np.net_id
    WHERE n.org_id=? AND n.status!='template' AND np.status IN ('isolated','verified') AND np.id!=? AND np.lock_no=? COLLATE NOCASE LIMIT 1`,
  orgId, exceptPointId, lockNo);
}
const inUseText = (lockNo, u) => `Lukko ${u.lock_no || lockNo} on jo käytössä: ${u.number || 'NET'} ${u.title}, kohta ${u.point}. Valitse toinen lukko.`;
/**
 * Päättelee lukon numeron: rekisteröity tagi → rekisterin numero; muuten tagiin kirjoitettu tai käsin annettu numero.
 * Palauttaa { lock_no, lock_uid, registered }.
 */
function resolveLock(orgId, { lock_no, lock_uid }) {
  const uid = lock_uid ? normUid(lock_uid) : null;
  const reg = uid ? q.get(`SELECT * FROM lock_tags WHERE org_id=? AND uid=?`, orgId, uid) : null;
  return { lock_no: reg ? reg.lock_no : normLockNo(lock_no) || null, lock_uid: uid, registered: !!reg };
}
api.get('/locks', need(isCustomer), (req, res) => {
  res.json(q.all(`SELECT l.*, u.name created_by_name FROM lock_tags l LEFT JOIN users u ON u.id=l.created_by WHERE l.org_id=? ORDER BY l.lock_no`, req.user.org_id)
    .map((l) => ({ ...l, in_use: lockInUse(req.user.org_id, l.lock_no) })));
});
// Tablettia varten: mikä lukko tagi on ja onko se jo käytössä
api.get('/locks/resolve', need(isCustomer), (req, res) => {
  const r = resolveLock(req.user.org_id, { lock_no: req.query.lock_no, lock_uid: req.query.uid });
  res.json({ ...r, in_use: lockInUse(req.user.org_id, r.lock_no, Number(req.query.point_id) || 0) });
});
api.post('/locks', need(isManager), wrap((req, res) => {
  const uid = normUid(req.body.uid), lockNo = normLockNo(req.body.lock_no);
  if (!uid || !lockNo) fail('Tagin tunniste ja lukon numero vaaditaan');
  const dupUid = q.get(`SELECT lock_no FROM lock_tags WHERE org_id=? AND uid=?`, req.user.org_id, uid);
  if (dupUid) fail(`Tagi on jo rekisteröity lukolle ${dupUid.lock_no}`);
  if (q.get(`SELECT id FROM lock_tags WHERE org_id=? AND lock_no=?`, req.user.org_id, lockNo)) fail(`Lukolle ${lockNo} on jo rekisteröity tagi. Poista vanha ensin.`);
  const r = q.run(`INSERT INTO lock_tags (org_id,uid,lock_no,note,created_by) VALUES (?,?,?,?,?)`, req.user.org_id, uid, lockNo, req.body.note || null, req.user.id);
  audit(req.user, 'lock_tag', r.lastInsertRowid, 'create', { uid, lock_no: lockNo });
  res.json(q.get(`SELECT * FROM lock_tags WHERE id=?`, r.lastInsertRowid));
}));
api.delete('/locks/:id', need(isManager), wrap((req, res) => {
  const l = q.get(`SELECT * FROM lock_tags WHERE id=? AND org_id=?`, req.params.id, req.user.org_id);
  if (!l) fail('Lukkoa ei löytynyt', 404);
  q.run(`DELETE FROM lock_tags WHERE id=?`, l.id);
  audit(req.user, 'lock_tag', l.id, 'delete', { uid: l.uid, lock_no: l.lock_no });
  res.json({ ok: true });
}));

// ---------- Osastot ----------
api.get('/departments', (req, res) => {
  const ids = linkedCustomerIds(req.user);
  if (!ids.length) return res.json([]);
  res.json(q.all(`SELECT d.*, (SELECT COUNT(*) FROM permits p WHERE p.department_id=d.id AND p.status IN ('draft','waiting_net','approved')) open_permits
    FROM departments d WHERE d.org_id IN (${ids.map(() => '?').join(',')}) ORDER BY d.name`, ...ids));
});
api.post('/departments', need((u) => u.role === 'admin'), wrap((req, res) => {
  const name = String(req.body.name || '').trim();
  if (!name) fail('Nimi vaaditaan');
  const r = q.run(`INSERT INTO departments (org_id,name) VALUES (?,?)`, req.user.org_id, name);
  audit(req.user, 'department', r.lastInsertRowid, 'create', { name });
  res.json(q.get(`SELECT * FROM departments WHERE id=?`, r.lastInsertRowid));
}));
api.put('/departments/:id', need((u) => u.role === 'admin'), wrap((req, res) => {
  const d = q.get(`SELECT * FROM departments WHERE id=? AND org_id=?`, req.params.id, req.user.org_id);
  if (!d) fail('Osastoa ei löytynyt', 404);
  const name = String(req.body.name || '').trim();
  if (!name) fail('Nimi vaaditaan');
  q.run(`UPDATE departments SET name=? WHERE id=?`, name, d.id);
  res.json(q.get(`SELECT * FROM departments WHERE id=?`, d.id));
}));
api.delete('/departments/:id', need((u) => u.role === 'admin'), wrap((req, res) => {
  const d = q.get(`SELECT * FROM departments WHERE id=? AND org_id=?`, req.params.id, req.user.org_id);
  if (!d) fail('Osastoa ei löytynyt', 404);
  // Luvat, NET-listat ja laitteet jäävät ilman osastoa (näkyvät kaikille)
  q.tx(() => {
    for (const t of ['equipment', 'permits', 'net_forms']) q.run(`UPDATE ${t} SET department_id=NULL WHERE department_id=?`, d.id);
    q.run(`DELETE FROM departments WHERE id=?`, d.id);
  });
  audit(req.user, 'department', d.id, 'delete', { name: d.name });
  res.json({ ok: true });
}));

// ---------- Laitokset ja konekanta ----------
api.get('/plants', (req, res) => {
  const ids = linkedCustomerIds(req.user);
  if (!ids.length) return res.json([]);
  res.json(q.all(`SELECT p.*, (SELECT COUNT(*) FROM equipment e WHERE e.plant_id=p.id) equipment_count
      FROM plants p WHERE p.org_id IN (${ids.map(() => '?').join(',')}) ORDER BY p.name`, ...ids));
});
const ownPlant = (req) => {
  const p = q.get(`SELECT * FROM plants WHERE id=? AND org_id=?`, req.params.id || req.body.plant_id, req.user.org_id);
  if (!p) fail('Laitosta ei löytynyt', 404);
  return p;
};
api.post('/plants', need((u) => u.role === 'admin'), wrap((req, res) => {
  if (!req.body.name) fail('Nimi vaaditaan');
  const r = q.run(`INSERT INTO plants (org_id,name,location,description) VALUES (?,?,?,?)`, req.user.org_id, req.body.name, req.body.location || null, req.body.description || null);
  res.json(q.get(`SELECT * FROM plants WHERE id=?`, r.lastInsertRowid));
}));
api.put('/plants/:id', need((u) => u.role === 'admin'), wrap((req, res) => {
  const p = ownPlant(req);
  q.run(`UPDATE plants SET name=COALESCE(?,name), location=?, description=? WHERE id=?`, req.body.name || null, req.body.location ?? p.location, req.body.description ?? p.description, p.id);
  res.json(q.get(`SELECT * FROM plants WHERE id=?`, p.id));
}));
api.delete('/plants/:id', need((u) => u.role === 'admin'), wrap((req, res) => {
  const p = ownPlant(req);
  if (q.get(`SELECT id FROM permits WHERE plant_id=? LIMIT 1`, p.id) || q.get(`SELECT id FROM net_forms WHERE plant_id=? LIMIT 1`, p.id))
    fail('Laitokseen liittyy työlupia tai NET-kaavakkeita, sitä ei voi poistaa');
  q.run(`DELETE FROM plants WHERE id=?`, p.id);
  res.json({ ok: true });
}));
api.get('/plants/:id/equipment', wrap((req, res) => {
  const p = q.get(`SELECT * FROM plants WHERE id=?`, req.params.id);
  if (!p || !linkedCustomerIds(req.user).includes(p.org_id)) fail('Laitosta ei löytynyt', 404);
  res.json(q.all(`SELECT e.*, (SELECT COUNT(*) FROM files f WHERE f.equipment_id=e.id) file_count FROM equipment e WHERE plant_id=? ORDER BY position`, p.id));
}));
// Yläposition on oltava saman laitoksen laite, eikä laite voi olla oma esivanhempansa
function checkParent(plantId, parentId, selfId = null) {
  if (!parentId) return null;
  const par = q.get(`SELECT id, parent_id, plant_id FROM equipment WHERE id=?`, parentId);
  if (!par || par.plant_id !== plantId) fail('Yläpositiota ei löytynyt tästä laitoksesta');
  for (let c = par, n = 0; c && n < 1000; c = c.parent_id ? q.get(`SELECT id, parent_id FROM equipment WHERE id=?`, c.parent_id) : null, n++)
    if (selfId && c.id === selfId) fail('Laitetta ei voi siirtää oman alalaitteensa alle');
  return par.id;
}
const ownEquipment = (req) => {
  const e = q.get(`SELECT e.* FROM equipment e JOIN plants p ON p.id=e.plant_id WHERE e.id=? AND p.org_id=?`, req.params.id, req.user.org_id);
  if (!e) fail('Laitetta ei löytynyt', 404);
  return e;
};
// Laiterakenne kerralla: rivit [{ position, name, type, energy_sources, parent }], parent = yläposition positiotunnus
api.post('/plants/:id/equipment/import', need(isPlanner), wrap((req, res) => {
  const p = ownPlant(req);
  const rows = Array.isArray(req.body.rows) ? req.body.rows.slice(0, 2000) : [];
  if (!rows.length) fail('Ei tuotavia rivejä');
  const out = q.tx(() => {
    const ids = new Map(q.all(`SELECT id, position FROM equipment WHERE plant_id=?`, p.id).map((e) => [e.position.toLowerCase(), e.id]));
    const skipped = [], seen = new Set();
    let todo = [];
    for (const r of rows) {
      const pos = String(r.position || '').trim(), name = String(r.name || '').trim();
      if (!pos || !name) { skipped.push(`${pos || '(tyhjä)'}: positio ja nimi vaaditaan`); continue; }
      if (ids.has(pos.toLowerCase()) || seen.has(pos.toLowerCase())) { skipped.push(`${pos}: on jo konekannassa`); continue; }
      seen.add(pos.toLowerCase());
      todo.push({ ...r, position: pos, name, parent: String(r.parent || '').trim() });
    }
    let created = 0, progress = true;
    while (todo.length && progress) {
      progress = false;
      const next = [];
      for (const r of todo) {
        if (r.parent && !ids.has(r.parent.toLowerCase())) { next.push(r); continue; }
        const run = q.run(`INSERT INTO equipment (plant_id,parent_id,position,name,type,energy_sources) VALUES (?,?,?,?,?,?)`,
          p.id, r.parent ? ids.get(r.parent.toLowerCase()) : null, r.position, r.name, r.type || null, r.energy_sources || null);
        ids.set(r.position.toLowerCase(), run.lastInsertRowid); created++; progress = true;
      }
      todo = next;
    }
    for (const r of todo) skipped.push(`${r.position}: yläpositiota ${r.parent} ei löytynyt`);
    return { created, skipped };
  });
  audit(req.user, 'plant', p.id, 'equipment_import', { created: out.created });
  res.json(out);
}));
api.post('/equipment', need(isPlanner), wrap((req, res) => {
  const p = ownPlant(req);
  const { position, name, type, energy_sources, notes, parent_id } = req.body;
  if (!position || !name) fail('Positio ja nimi vaaditaan');
  const r = q.run(`INSERT INTO equipment (plant_id,parent_id,position,name,type,energy_sources,notes,department_id) VALUES (?,?,?,?,?,?,?,?)`,
    p.id, checkParent(p.id, parent_id), position, name, type || null, energy_sources || null, notes || null, checkDept(p.org_id, req.body.department_id) ?? null);
  res.json(q.get(`SELECT * FROM equipment WHERE id=?`, r.lastInsertRowid));
}));
// Positiohaku kaikista tilaajan laitoksista (NET-lukituslistan pääpositio)
api.get('/equipment/search', need(isCustomer), (req, res) => {
  const term = `%${String(req.query.q || '').trim()}%`;
  res.json(q.all(`SELECT e.id, e.position, e.name, e.plant_id, p.name plant_name FROM equipment e JOIN plants p ON p.id=e.plant_id
    WHERE p.org_id=? AND (e.position LIKE ? OR e.name LIKE ?) ORDER BY e.position LIMIT 50`, req.user.org_id, term, term));
});
api.get('/equipment/:id', wrap((req, res) => {
  const e = q.get(`SELECT e.*, p.org_id, p.name plant_name FROM equipment e JOIN plants p ON p.id=e.plant_id WHERE e.id=?`, req.params.id);
  if (!e || !linkedCustomerIds(req.user).includes(e.org_id)) fail('Laitetta ei löytynyt', 404);
  e.files = q.all(`SELECT id,original_name,mime,size,folder,created_at FROM files WHERE equipment_id=? ORDER BY created_at DESC`, e.id);
  e.effective_department_id = equipmentDept(e.id);
  res.json(e);
}));
api.put('/equipment/:id', need(isPlanner), wrap((req, res) => {
  const e = ownEquipment(req);
  const b = req.body;
  const parentId = 'parent_id' in b ? checkParent(e.plant_id, b.parent_id, e.id) : e.parent_id;
  const deptId = 'department_id' in b ? checkDept(req.user.org_id, b.department_id) : e.department_id;
  q.run(`UPDATE equipment SET position=?, name=?, type=?, energy_sources=?, notes=?, parent_id=?, department_id=? WHERE id=?`,
    b.position ?? e.position, b.name ?? e.name, b.type ?? e.type, b.energy_sources ?? e.energy_sources, b.notes ?? e.notes, parentId, deptId, e.id);
  res.json(q.get(`SELECT * FROM equipment WHERE id=?`, e.id));
}));
api.delete('/equipment/:id', need((u) => u.role === 'admin'), wrap((req, res) => {
  const e = ownEquipment(req);
  if (q.get(`SELECT id FROM net_points WHERE equipment_id=? LIMIT 1`, e.id) || q.get(`SELECT id FROM permits WHERE equipment_id=? LIMIT 1`, e.id))
    fail('Laite on käytössä NET-kaavakkeissa tai työluvissa, sitä ei voi poistaa');
  for (const f of q.all(`SELECT stored_name FROM files WHERE equipment_id=?`, e.id)) fs.rm(path.join(DATA_DIR, 'uploads', f.stored_name), () => {});
  q.run(`DELETE FROM equipment WHERE id=?`, e.id);
  res.json({ ok: true });
}));

// ---------- Tiedostot (kuvat, PI-kaaviot) ----------
const ALLOWED_MIME = /^(image\/(png|jpe?g|gif|webp|svg\+xml)|application\/pdf|application\/(vnd\.|x-)?(dwg|dxf)|application\/octet-stream)$/;
const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(DATA_DIR, 'uploads'),
    filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + path.extname(file.originalname).toLowerCase().slice(0, 10)),
  }),
  limits: { fileSize: parseInt(process.env.MAX_UPLOAD_MB || '25', 10) * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, ALLOWED_MIME.test(file.mimetype)),
});
api.post('/files', need(isCustomer), upload.array('files', 20), wrap((req, res) => {
  if (!req.files?.length) fail('Ei tiedostoja tai tiedostotyyppi ei ole sallittu (kuvat, PDF, DWG/DXF)');
  let plantId = req.body.plant_id || null, equipmentId = req.body.equipment_id || null;
  if (equipmentId) {
    const e = q.get(`SELECT e.plant_id FROM equipment e JOIN plants p ON p.id=e.plant_id WHERE e.id=? AND p.org_id=?`, equipmentId, req.user.org_id);
    if (!e) fail('Laitetta ei löytynyt', 404);
    plantId = e.plant_id;
  } else if (plantId && !q.get(`SELECT id FROM plants WHERE id=? AND org_id=?`, plantId, req.user.org_id)) fail('Laitosta ei löytynyt', 404);
  const folder = (req.body.folder || (equipmentId ? 'Laitekuvat' : 'Yleiset')).slice(0, 80);
  const out = req.files.map((f) => {
    const r = q.run(`INSERT INTO files (org_id,plant_id,equipment_id,folder,original_name,stored_name,mime,size,uploaded_by) VALUES (?,?,?,?,?,?,?,?,?)`,
      req.user.org_id, plantId, equipmentId, folder, Buffer.from(f.originalname, 'latin1').toString('utf8'), f.filename, f.mimetype, f.size, req.user.id);
    return q.get(`SELECT id,original_name,mime,size,folder,plant_id,equipment_id,created_at FROM files WHERE id=?`, r.lastInsertRowid);
  });
  res.json(out);
}));
api.get('/files', wrap((req, res) => {
  const ids = linkedCustomerIds(req.user);
  if (!isCustomer(req.user)) fail('Ei oikeutta', 403);
  const where = [`f.org_id=?`], p = [ids[0]];
  if (req.query.plant_id) { where.push('f.plant_id=?'); p.push(req.query.plant_id); }
  if (req.query.folder) { where.push('f.folder=?'); p.push(req.query.folder); }
  if (req.query.equipment_id) { where.push('f.equipment_id=?'); p.push(req.query.equipment_id); }
  res.json(q.all(`SELECT f.id,f.original_name,f.mime,f.size,f.folder,f.plant_id,f.equipment_id,f.created_at,u.name uploader
      FROM files f LEFT JOIN users u ON u.id=f.uploaded_by WHERE ${where.join(' AND ')} ORDER BY f.folder, f.original_name`, ...p));
}));
api.get('/files/folders', need(isCustomer), (req, res) => {
  res.json(q.all(`SELECT folder, plant_id, COUNT(*) n FROM files WHERE org_id=? GROUP BY folder, plant_id ORDER BY folder`, req.user.org_id));
});
function canReadFile(user, f) {
  if (f.org_id === user.org_id) return true;
  // Urakoitsija näkee niiden NET-kaavakkeiden liitteet, joihin liittyy sille näkyvä työlupa
  const nets = q.all(`SELECT net_id FROM net_files WHERE file_id=?`, f.id).map((r) => r.net_id);
  return nets.some((n) => canSeeNet(user, q.get(`SELECT * FROM net_forms WHERE id=?`, n)));
}
api.get('/files/:id/raw', wrap((req, res) => {
  const f = q.get(`SELECT * FROM files WHERE id=?`, req.params.id);
  if (!f || !canReadFile(req.user, f)) fail('Tiedostoa ei löytynyt', 404);
  res.setHeader('Content-Type', f.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.original_name)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (f.mime === 'image/svg+xml') res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
  res.sendFile(path.join(DATA_DIR, 'uploads', f.stored_name));
}));
api.delete('/files/:id', need(isManager), wrap((req, res) => {
  const f = q.get(`SELECT * FROM files WHERE id=? AND org_id=?`, req.params.id, req.user.org_id);
  if (!f) fail('Tiedostoa ei löytynyt', 404);
  q.run(`DELETE FROM files WHERE id=?`, f.id);
  fs.rm(path.join(DATA_DIR, 'uploads', f.stored_name), () => {});
  res.json({ ok: true });
}));

// ---------- NET-kaavakkeet ----------
function canSeeNet(user, net) {
  if (!net) return false;
  if (isCustomer(user)) return net.org_id === user.org_id;
  const permits = q.all(`SELECT * FROM permits WHERE net_id=?`, net.id);
  return permits.some((p) => canSeePermit(user, p));
}
function loadNet(req, { write = false } = {}) {
  const n = q.get(`SELECT * FROM net_forms WHERE id=?`, req.params.id);
  if (!n || !canSeeNet(req.user, n)) fail('NET-kaavaketta ei löytynyt', 404);
  if (write && !isCustomer(req.user)) fail('Ei oikeutta', 403);
  return n;
}
function netDetails(n) {
  const users = (id) => id && q.get(`SELECT name FROM users WHERE id=?`, id)?.name;
  const eq = n.equipment_id ? q.get(`SELECT position, name FROM equipment WHERE id=?`, n.equipment_id) : null;
  const points = q.all(`SELECT np.*, e.position eq_position, e.name eq_name,
        ui.name isolated_by_name, uv.name verified_by_name, ur.name removed_by_name
        FROM net_points np LEFT JOIN equipment e ON e.id=np.equipment_id
        LEFT JOIN users ui ON ui.id=np.isolated_by LEFT JOIN users uv ON uv.id=np.verified_by LEFT JOIN users ur ON ur.id=np.removed_by
        WHERE net_id=? ORDER BY seq, np.id`, n.id);
  for (const pt of points) {
    pt.group = NK.KINDS[pt.kind]?.group || 'muu';
    pt.measures = NK.parseMeasures(pt.measures);
    pt.checks = NK.fieldChecks(pt);
    pt.restore = NK.restoreText(pt);
  }
  for (const pt of points)
    pt.photos = q.all(`SELECT f.id, f.original_name, f.mime, f.created_at, u.name uploader FROM net_point_photos pp JOIN files f ON f.id=pp.file_id
      LEFT JOIN users u ON u.id=f.uploaded_by WHERE pp.point_id=? ORDER BY pp.created_at`, pt.id);
  return {
    ...n,
    plant_name: n.plant_id ? q.get(`SELECT name FROM plants WHERE id=?`, n.plant_id)?.name : null,
    department_name: n.department_id ? q.get(`SELECT name FROM departments WHERE id=?`, n.department_id)?.name : null,
    eq_position: eq?.position || null, eq_name: eq?.name || null,
    created_by_name: users(n.created_by), ready_by_name: users(n.ready_by), released_by_name: users(n.released_by),
    release_requested_by_name: users(n.release_requested_by), sent_by_name: users(n.sent_by), scheduled_by_name: users(n.scheduled_by),
    send_time: n.status === 'scheduled' ? S.sendTime(n) : null,
    send_lead_minutes: S.orgSettings(n.org_id).netSendLeadMinutes,
    conflicts: S.scheduleConflicts(n),
    photo_policy: S.orgSettings(n.org_id).netPhotoPolicy,
    lock_policy: S.orgSettings(n.org_id).lockNoPolicy,
    points,
    files: q.all(`SELECT f.id,f.original_name,f.mime,f.folder FROM net_files nf JOIN files f ON f.id=nf.file_id WHERE nf.net_id=?`, n.id),
    permits: q.all(`SELECT id,number,title,type,status,valid_from,valid_to FROM permits WHERE net_id=? AND status!='template'`, n.id),
    release_blockers: S.releaseBlockers(n.id),
  };
}
const netChanged = (n) => {
  const permitOrgs = q.all(`SELECT DISTINCT contractor_id FROM permits WHERE net_id=?`, n.id).map((r) => r.contractor_id);
  emit([n.org_id, ...permitOrgs], { type: 'net', id: n.id });
};
api.get('/nets', wrap((req, res) => {
  const where = [], p = [];
  if (isCustomer(req.user)) { where.push('n.org_id=?'); p.push(req.user.org_id); }
  else {
    const visible = q.all(`SELECT DISTINCT net_id FROM permits WHERE net_id IS NOT NULL`).map((r) => r.net_id)
      .filter((id) => canSeeNet(req.user, { id, org_id: -1 }));
    if (!visible.length) return res.json([]);
    where.push(`n.id IN (${visible.join(',')})`);
  }
  if (req.query.status === 'templates') where.push(`n.status='template'`);
  // Operaattorin kenttälista: kentälle lähetetyt lukittavat ja purettavat
  else if (req.query.status === 'field') where.push(`(n.status='isolating' OR n.status IN ('release_requested','releasing'))`);
  // Tabletin "Tulossa": aikataulutetut listat seuraavan vuorokauden ajalta
  else if (req.query.status === 'upcoming') { where.push(`n.status='scheduled' AND n.planned_start<=?`); p.push(new Date(Date.now() + 24 * 3600000).toISOString()); }
  else if (req.query.status === 'open') where.push(`n.status NOT IN ('released','template')`);
  else if (req.query.status) { where.push('n.status=?'); p.push(req.query.status); }
  else where.push(`n.status!='template'`);
  const df = req.query.status === 'templates' ? null : deptFilter(req, 'n.department_id');
  if (df) where.push(df);
  res.json(q.all(`SELECT n.*, pl.name plant_name, d.name department_name, eq.position eq_position, eq.name eq_name,
      (SELECT COUNT(*) FROM net_points WHERE net_id=n.id) points_total,
      (SELECT COUNT(*) FROM net_points WHERE net_id=n.id AND status='removed') points_removed,
      (SELECT point FROM net_points WHERE net_id=n.id AND status IN ('pending','isolated') ORDER BY seq, id LIMIT 1) next_point,
      (SELECT COUNT(*) FROM net_points WHERE net_id=n.id AND status='verified') points_verified,
      (SELECT COUNT(*) FROM permits WHERE net_id=n.id AND status NOT IN ('completed','cancelled','template')) open_permits
      FROM net_forms n LEFT JOIN plants pl ON pl.id=n.plant_id LEFT JOIN equipment eq ON eq.id=n.equipment_id LEFT JOIN departments d ON d.id=n.department_id
      WHERE ${where.join(' AND ')} ORDER BY ${req.query.status === 'scheduled' || req.query.status === 'upcoming' ? 'n.planned_start' : 'n.created_at DESC'} LIMIT 500`, ...p));
}));
// Kopioi NET-lukituslistan kohtineen (pohjasta, aiemmasta listasta tai pohjaksi). Kohdat alkavat aina tilasta 'odottaa'.
function copyNet(src, user, asTemplate, templateName, over = {}) {
  return q.tx(() => {
    const r = q.run(`INSERT INTO net_forms (org_id,plant_id,equipment_id,department_id,number,title,description,status,template_name,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      user.org_id, over.plant_id || src.plant_id, over.equipment_id || src.equipment_id || null,
      over.department_id !== undefined ? over.department_id : over.equipment_id ? equipmentDept(over.equipment_id) ?? src.department_id ?? null : src.department_id ?? null,
      asTemplate ? null : S.nextNumber('net_forms', user.org_id, 'NET'), over.title || src.title, over.description || src.description,
      asTemplate ? 'template' : 'draft', asTemplate ? templateName : null, user.id);
    const id = r.lastInsertRowid;
    let seq = 0;
    for (const pt of q.all(`SELECT * FROM net_points WHERE net_id=? ORDER BY seq, id`, src.id))
      q.run(`INSERT INTO net_points (net_id,seq,equipment_id,point,energy_type,method,lock_no,manual_valve,note,kind,setting,normal_pos,measures) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        id, ++seq, pt.equipment_id, pt.point, pt.energy_type, pt.method, asTemplate ? pt.lock_no : null, pt.manual_valve, pt.note, pt.kind, pt.setting, pt.normal_pos, pt.measures);
    for (const f of q.all(`SELECT file_id FROM net_files WHERE net_id=?`, src.id)) q.run(`INSERT INTO net_files VALUES (?,?)`, id, f.file_id);
    return id;
  });
}
api.post('/nets', need(isCustomer), wrap((req, res) => {
  let id;
  const b = req.body;
  // Pääpositio: laitos päätellään positiosta
  const eq = b.equipment_id ? q.get(`SELECT e.id, e.plant_id FROM equipment e JOIN plants p ON p.id=e.plant_id WHERE e.id=? AND p.org_id=?`, b.equipment_id, req.user.org_id) : null;
  if (b.equipment_id && !eq) fail('Positiota ei löytynyt', 404);
  const over = { title: b.title, description: b.description, equipment_id: eq?.id, plant_id: eq?.plant_id || b.plant_id,
    department_id: b.department_id ? checkDept(req.user.org_id, b.department_id) : undefined };
  if (b.template_id || b.copy_from) {
    // Pohjasta tai mistä tahansa aiemmasta lukituslistasta (NET-kirjasto)
    const t = b.template_id
      ? q.get(`SELECT * FROM net_forms WHERE id=? AND org_id=? AND status='template'`, b.template_id, req.user.org_id)
      : q.get(`SELECT * FROM net_forms WHERE id=? AND org_id=?`, b.copy_from, req.user.org_id);
    if (!t) fail(b.template_id ? 'Pohjaa ei löytynyt' : 'Lukituslistaa ei löytynyt', 404);
    id = copyNet(t, req.user, false, null, over);
  } else {
    if (!b.title) fail('Otsikko vaaditaan');
    if (b.plant_id && !eq) ownPlant(req);
    id = q.run(`INSERT INTO net_forms (org_id,plant_id,equipment_id,department_id,number,title,description,created_by) VALUES (?,?,?,?,?,?,?,?)`,
      req.user.org_id, over.plant_id || null, eq?.id || null, over.department_id ?? (eq ? equipmentDept(eq.id) : null), S.nextNumber('net_forms', req.user.org_id, 'NET'), b.title, b.description || null, req.user.id).lastInsertRowid;
  }
  audit(req.user, 'net', id, 'create', b.copy_from ? { copy_from: Number(b.copy_from) } : undefined);
  res.json(netDetails(q.get(`SELECT * FROM net_forms WHERE id=?`, id)));
}));
// NET-kirjasto: aiemmat lukituslistat ja pohjat positiolla tai hakusanalla. Positiohaku kattaa
// myös alapositiot (esim. pumppu → moottori ja venttiilit).
api.get('/nets/library', need(isCustomer), wrap((req, res) => {
  const org = req.user.org_id;
  const where = ['n.org_id=?'], p = [org];
  if (req.query.equipment_id) {
    const ids = q.all(`WITH RECURSIVE sub(id) AS (SELECT id FROM equipment WHERE id=?
        UNION SELECT e.id FROM equipment e JOIN sub ON e.parent_id=sub.id) SELECT id FROM sub`, Number(req.query.equipment_id)).map((r) => r.id);
    if (!ids.length) return res.json([]);
    const list = ids.join(',');
    where.push(`(n.equipment_id IN (${list}) OR n.id IN (SELECT net_id FROM net_points WHERE equipment_id IN (${list})))`);
  }
  const term = String(req.query.q || '').trim();
  if (term) {
    const like = `%${term}%`;
    where.push(`(n.title LIKE ? OR n.number LIKE ? OR n.template_name LIKE ? OR eq.position LIKE ?
      OR n.id IN (SELECT np.net_id FROM net_points np LEFT JOIN equipment e2 ON e2.id=np.equipment_id WHERE np.point LIKE ? OR e2.position LIKE ?))`);
    p.push(like, like, like, like, like, like);
  }
  if (req.query.plant_id) { where.push('n.plant_id=?'); p.push(req.query.plant_id); }
  if (req.query.exclude) { where.push('n.id!=?'); p.push(req.query.exclude); }
  const nets = q.all(`SELECT n.id, n.number, n.title, n.template_name, n.status, n.created_at, n.released_at, n.plant_id, n.equipment_id,
      pl.name plant_name, eq.position eq_position, eq.name eq_name, u.name created_by_name
      FROM net_forms n LEFT JOIN plants pl ON pl.id=n.plant_id LEFT JOIN equipment eq ON eq.id=n.equipment_id LEFT JOIN users u ON u.id=n.created_by
      WHERE ${where.join(' AND ')} ORDER BY (n.status='template') DESC, n.created_at DESC LIMIT 100`, ...p);
  for (const n of nets) {
    n.points = q.all(`SELECT np.seq, np.point, np.energy_type, np.method, np.manual_valve, np.kind, e.position eq_position
      FROM net_points np LEFT JOIN equipment e ON e.id=np.equipment_id WHERE np.net_id=? ORDER BY np.seq, np.id`, n.id);
  }
  res.json(nets);
}));
// Aikataulu (päivä/viikko): NET-tilat, joiden suunniteltu tai toteutunut aika osuu väliin [from, to)
api.get('/nets/schedule', need(isCustomer), wrap((req, res) => {
  const from = parseTime(req.query.from, 'Alku') || new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
  const to = parseTime(req.query.to, 'Loppu') || new Date(new Date(from).getTime() + 7 * 86400000).toISOString();
  if (new Date(to) - new Date(from) > 62 * 86400000) fail('Liian pitkä aikaväli');
  const where = [`n.org_id=?`, `n.status NOT IN ('template')`, `COALESCE(n.planned_start, n.sent_at) IS NOT NULL`,
    `COALESCE(n.planned_start, n.sent_at) < ?`, `(COALESCE(n.released_at, n.planned_end) IS NULL OR COALESCE(n.released_at, n.planned_end) >= ?)`,
    // Avoin loppu: purettu lista ilman suunniteltua loppua ei näy enää myöhemmillä päivillä
    `NOT (n.status='released' AND n.released_at < ?)`];
  const p = [req.user.org_id, to, from, from];
  const df = deptFilter(req, 'n.department_id');
  if (df) where.push(df);
  const list = q.all(`SELECT n.*, pl.name plant_name, d.name department_name, eq.position eq_position, eq.name eq_name, us.name scheduled_by_name,
      (SELECT COUNT(*) FROM net_points WHERE net_id=n.id) points_total,
      (SELECT COUNT(*) FROM net_points WHERE net_id=n.id AND status='verified') points_verified
      FROM net_forms n LEFT JOIN plants pl ON pl.id=n.plant_id LEFT JOIN equipment eq ON eq.id=n.equipment_id
      LEFT JOIN departments d ON d.id=n.department_id LEFT JOIN users us ON us.id=n.scheduled_by
      WHERE ${where.join(' AND ')} ORDER BY COALESCE(n.planned_start, n.sent_at) LIMIT 500`, ...p);
  res.json(list.map((n) => ({ ...n, ...S.netWindow(n), send_time: n.status === 'scheduled' ? S.sendTime(n) : null,
    conflicts: S.scheduleConflicts(n).map((c) => ({ id: c.id, number: c.number, same_lock: c.same_lock, reasons: c.reasons })) })));
}));
api.get('/nets/:id', wrap((req, res) => res.json(netDetails(loadNet(req)))));
api.put('/nets/:id', need(isPlanner), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  if (!['draft', 'scheduled', 'isolating', 'template'].includes(n.status)) fail('Valmiiksi merkittyä NET-kaavaketta ei voi muokata');
  const b = req.body;
  let eqId = n.equipment_id, plantId = b.plant_id ?? n.plant_id;
  if ('equipment_id' in b) {
    const eq = b.equipment_id ? q.get(`SELECT e.id, e.plant_id FROM equipment e JOIN plants p ON p.id=e.plant_id WHERE e.id=? AND p.org_id=?`, b.equipment_id, req.user.org_id) : null;
    if (b.equipment_id && !eq) fail('Positiota ei löytynyt', 404);
    eqId = eq?.id || null; if (eq) plantId = eq.plant_id;
  }
  // Osasto: annettu, tai uuden pääposition osasto, tai ennallaan
  let deptId = n.department_id;
  if ('department_id' in b) deptId = checkDept(req.user.org_id, b.department_id);
  else if (eqId && eqId !== n.equipment_id) deptId = equipmentDept(eqId) ?? n.department_id;
  q.run(`UPDATE net_forms SET title=?, description=?, plant_id=?, equipment_id=?, department_id=?, template_name=? WHERE id=?`,
    b.title ?? n.title, b.description ?? n.description, plantId, eqId, deptId, b.template_name ?? n.template_name, n.id);
  netChanged(n);
  res.json(netDetails(q.get(`SELECT * FROM net_forms WHERE id=?`, n.id)));
}));
api.delete('/nets/:id', need(isPlanner), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  if (!['draft', 'scheduled', 'template'].includes(n.status)) fail('Vain luonnoksen, aikataulutetun listan tai pohjan voi poistaa');
  if (q.get(`SELECT id FROM permits WHERE net_id=? AND status!='template'`, n.id)) fail('NET on liitetty työlupaan');
  q.run(`UPDATE permits SET net_id=NULL WHERE net_id=?`, n.id);
  q.run(`DELETE FROM net_forms WHERE id=?`, n.id);
  res.json({ ok: true });
}));
// Erotuskohdat (mitä pitää lukita)
api.post('/nets/:id/points', need(isPlanner), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  if (!['draft', 'scheduled', 'isolating', 'template'].includes(n.status)) fail('Valmiiksi merkittyyn NET-kaavakkeeseen ei voi lisätä kohtia');
  const { lock_no, equipment_id, note } = req.body;
  // Lukituspisteen tyyppi (Käyttö / Sähkö / Automaatio): tyypin omat kentät tarkistetaan, erotustapa muodostetaan niistä
  let typed;
  try { typed = NK.normalize(req.body); } catch (e) { fail(e.message); }
  const { energy_type, method } = typed || req.body;
  if (!energy_type || !method) fail('Energiamuoto ja erotustapa vaaditaan');
  // Käsiventtiilistä otetaan todistuskuva oletuksena
  const manual_valve = req.body.manual_valve ?? (typed && NK.KINDS[typed.kind].photo);
  // Erotuskohdan nimi on valinnainen: tyhjänä käytetään laitetta, muuten erotustapaa
  const eq = equipment_id ? q.get(`SELECT e.position, e.name FROM equipment e JOIN plants p ON p.id=e.plant_id WHERE e.id=? AND p.org_id=?`, equipment_id, req.user.org_id) : null;
  const point = String(req.body.point || '').trim() || (eq ? `${eq.position} ${eq.name}`.trim() : typed && !NK.KINDS[typed.kind].free ? NK.KINDS[typed.kind].label : method);
  const seq = (q.get(`SELECT MAX(seq) m FROM net_points WHERE net_id=?`, n.id).m || 0) + 1;
  q.run(`INSERT INTO net_points (net_id,seq,equipment_id,point,energy_type,method,lock_no,manual_valve,note,kind,setting,normal_pos,measures) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    n.id, seq, equipment_id || null, point, energy_type, method, lock_no || null, manual_valve ? 1 : 0, note || null,
    typed?.kind || null, typed?.setting || null, typed?.normal_pos || null, typed?.measures || null);
  netChanged(n);
  res.json(netDetails(n));
}));
api.put('/nets/:id/points/:pid', need(isCustomer), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  const pt = q.get(`SELECT * FROM net_points WHERE id=? AND net_id=?`, req.params.pid, n.id);
  if (!pt) fail('Kohtaa ei löytynyt', 404);
  const b = req.body;
  // Käsin muutettu lukon numero: sama lukko ei saa olla kiinni kahdessa kohdassa, ja tagitieto nollautuu
  const newLock = b.lock_no === undefined ? undefined : normLockNo(b.lock_no) || null;
  if (newLock !== undefined && (newLock || '').toLowerCase() !== (pt.lock_no || '').toLowerCase()) {
    const u = n.status !== 'template' && ['isolated', 'verified'].includes(pt.status) && lockInUse(n.org_id, newLock, pt.id);
    if (u) fail(inUseText(newLock, u), 409);
    q.run(`UPDATE net_points SET lock_uid=NULL, lock_source=? WHERE id=?`, newLock ? 'manual' : null, pt.id);
  }
  if (newLock !== undefined) b.lock_no = newLock;
  if (['draft', 'scheduled', 'isolating', 'template'].includes(n.status) && isPlanner(req.user)) {
    if (['kind', 'setting', 'normal_pos', 'measures'].some((f) => b[f] !== undefined)) {
      let typed;
      try { typed = NK.normalize(b, { ...pt, measures: NK.parseMeasures(pt.measures) }); } catch (e) { fail(e.message); }
      if (typed) Object.assign(b, typed);
      q.run(`UPDATE net_points SET kind=?, setting=?, normal_pos=?, measures=? WHERE id=?`, typed?.kind || null, typed?.setting || null, typed?.normal_pos || null, typed?.measures || null, pt.id);
    }
    q.run(`UPDATE net_points SET point=?, energy_type=?, method=?, lock_no=?, equipment_id=?, note=?, seq=?, manual_valve=? WHERE id=?`,
      b.point ?? pt.point, b.energy_type ?? pt.energy_type, b.method ?? pt.method, b.lock_no === undefined ? pt.lock_no : b.lock_no, b.equipment_id ?? pt.equipment_id, b.note ?? pt.note, b.seq ?? pt.seq,
      b.manual_valve === undefined ? pt.manual_valve : (b.manual_valve ? 1 : 0), pt.id);
  } else if (b.lock_no !== undefined || b.note !== undefined) {
    q.run(`UPDATE net_points SET lock_no=COALESCE(?,lock_no), note=COALESCE(?,note) WHERE id=?`, b.lock_no ?? null, b.note ?? null, pt.id);
  }
  netChanged(n);
  res.json(netDetails(n));
}));
api.delete('/nets/:id/points/:pid', need(isPlanner), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  if (!['draft', 'scheduled', 'template'].includes(n.status) && q.get(`SELECT status FROM net_points WHERE id=?`, req.params.pid)?.status !== 'pending')
    fail('Lukittua kohtaa ei voi poistaa');
  q.run(`DELETE FROM net_points WHERE id=? AND net_id=?`, req.params.pid, n.id);
  netChanged(n);
  res.json(netDetails(n));
}));
// Lukitusjärjestyksen muutos: kohta ylös (-1) tai alas (+1)
api.post('/nets/:id/points/:pid/move', need(isPlanner), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  if (!['draft', 'scheduled', 'isolating', 'template'].includes(n.status)) fail('Valmiin NET-tilan järjestystä ei voi muuttaa');
  const pts = q.all(`SELECT id, status FROM net_points WHERE net_id=? ORDER BY seq, id`, n.id);
  const i = pts.findIndex((p) => p.id === Number(req.params.pid));
  if (i < 0) fail('Kohtaa ei löytynyt', 404);
  const j = i + (Number(req.body.dir) < 0 ? -1 : 1);
  if (j < 0 || j >= pts.length) return res.json(netDetails(n));
  if (n.status !== 'template' && (pts[i].status !== 'pending' || pts[j].status !== 'pending')) fail('Jo kuitattujen kohtien järjestystä ei voi muuttaa');
  [pts[i], pts[j]] = [pts[j], pts[i]];
  q.tx(() => pts.forEach((p, k) => q.run(`UPDATE net_points SET seq=? WHERE id=?`, k + 1, p.id)));
  netChanged(n);
  res.json(netDetails(n));
}));
// Insinööri lähettää valmiin lukituslistan kentälle: näkyy operaattorien tabletilla
// Aikataulutetun listan voi myös lähettää heti ("Lähetä nyt").
api.post('/nets/:id/send', need(isPlanner), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  if (!['draft', 'scheduled'].includes(n.status)) fail('Vain luonnoksen tai aikataulutetun listan voi lähettää kentälle');
  if (!q.get(`SELECT id FROM net_points WHERE net_id=?`, n.id)) fail('Lukituslistassa ei ole kohtia');
  S.sendNetToField(n, req.user.id);
  res.json(netDetails(q.get(`SELECT * FROM net_forms WHERE id=?`, n.id)));
}));
// Aikataulutus: suunniteltu lukituksen alku ja purku. Luonnos → 'scheduled', joka lähtee kentälle
// automaattisesti netSendLeadMinutes ennen alkua. Käynnissä olevalle NET-tilalle päivitetään vain ajat.
const parseTime = (v, label) => {
  if (v === undefined || v === null || v === '') return null;
  const d = new Date(v);
  if (isNaN(d)) fail(`${label}: virheellinen aika`);
  return d.toISOString();
};
api.post('/nets/:id/schedule', need(isPlanner), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  if (['template', 'released'].includes(n.status)) fail('Pohjaa tai purettua NET-tilaa ei aikatauluteta');
  const before = ['draft', 'scheduled'].includes(n.status);
  const start = parseTime(req.body.planned_start, 'Lukituksen alku') ?? (before ? null : n.planned_start);
  const end = parseTime(req.body.planned_end, 'Suunniteltu purku');
  if (before && !start) fail('Anna lukituksen suunniteltu alkuaika');
  if (start && end && end <= start) fail('Suunnitellun purun on oltava lukituksen alun jälkeen');
  if (before && !q.get(`SELECT id FROM net_points WHERE net_id=?`, n.id)) fail('Lisää lukituslistaan kohdat ennen aikataulutusta');
  if (before) {
    q.run(`UPDATE net_forms SET status='scheduled', planned_start=?, planned_end=?, scheduled_by=?, scheduled_at=?, end_warned=0 WHERE id=?`, start, end, req.user.id, nowIso(), n.id);
    audit(req.user, 'net', n.id, n.status === 'scheduled' ? 'reschedule' : 'schedule', { planned_start: start, planned_end: end });
    // Alku jo lähetysikkunassa: lista lähtee kentälle heti
    S.checkNetSchedules();
  } else {
    q.run(`UPDATE net_forms SET planned_start=?, planned_end=?, end_warned=0 WHERE id=?`, start, end, n.id);
    audit(req.user, 'net', n.id, 'reschedule', { planned_start: start, planned_end: end });
  }
  netChanged(n);
  res.json(netDetails(q.get(`SELECT * FROM net_forms WHERE id=?`, n.id)));
}));
api.post('/nets/:id/unschedule', need(isPlanner), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  if (n.status !== 'scheduled') fail('Lista ei ole aikataulutettu');
  q.run(`UPDATE net_forms SET status='draft', scheduled_by=NULL, scheduled_at=NULL WHERE id=?`, n.id);
  audit(req.user, 'net', n.id, 'unschedule');
  netChanged(n);
  res.json(netDetails(q.get(`SELECT * FROM net_forms WHERE id=?`, n.id)));
}));
// Todistuskuvat (operaattori ottaa tabletin kameralla)
const photoUpload = multer({
  storage: multer.diskStorage({
    destination: path.join(DATA_DIR, 'uploads'),
    filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + (path.extname(file.originalname).toLowerCase().slice(0, 10) || '.jpg')),
  }),
  limits: { fileSize: parseInt(process.env.MAX_UPLOAD_MB || '25', 10) * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(png|jpe?g|webp|heic|heif)$/.test(file.mimetype)),
});
function loadPoint(req, n) {
  const pt = q.get(`SELECT * FROM net_points WHERE id=? AND net_id=?`, req.params.pid, n.id);
  if (!pt) fail('Kohtaa ei löytynyt', 404);
  return pt;
}
api.post('/nets/:id/points/:pid/photos', need(isCustomer), photoUpload.array('photos', 10), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  const pt = loadPoint(req, n);
  if (['template', 'released'].includes(n.status)) fail('Tähän NET-tilaan ei voi lisätä kuvia');
  if (!req.files?.length) fail('Ei kuvaa tai tiedostotyyppi ei ole sallittu (JPEG, PNG, WebP, HEIC)');
  q.tx(() => {
    for (const f of req.files) {
      const fid = q.run(`INSERT INTO files (org_id,plant_id,equipment_id,folder,original_name,stored_name,mime,size,uploaded_by) VALUES (?,?,?,?,?,?,?,?,?)`,
        n.org_id, n.plant_id, pt.equipment_id, 'NET-todistuskuvat', `${n.number || 'NET'} kohta ${pt.seq} ${Buffer.from(f.originalname, 'latin1').toString('utf8')}`.slice(0, 200),
        f.filename, f.mimetype, f.size, req.user.id).lastInsertRowid;
      q.run(`INSERT INTO net_point_photos (point_id,file_id) VALUES (?,?)`, pt.id, fid);
    }
    q.run(`UPDATE net_points SET photo_skipped=0 WHERE id=?`, pt.id);
  });
  audit(req.user, 'net_point', pt.id, 'photo', { net: n.id, count: req.files.length });
  netChanged(n);
  res.json(netDetails(q.get(`SELECT * FROM net_forms WHERE id=?`, n.id)));
}));
api.delete('/nets/:id/points/:pid/photos/:fid', need(isCustomer), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  const pt = loadPoint(req, n);
  const f = q.get(`SELECT f.* FROM net_point_photos pp JOIN files f ON f.id=pp.file_id WHERE pp.point_id=? AND pp.file_id=?`, pt.id, req.params.fid);
  if (!f) fail('Kuvaa ei löytynyt', 404);
  if (pt.status !== 'pending' && !isManager(req.user)) fail('Kuitatun kohdan todistuskuvaa ei voi poistaa');
  if (f.uploaded_by !== req.user.id && !isManager(req.user)) fail('Vain kuvan ottaja voi poistaa kuvan', 403);
  q.run(`DELETE FROM files WHERE id=?`, f.id);
  fs.rm(path.join(DATA_DIR, 'uploads', f.stored_name), () => {});
  netChanged(n);
  res.json(netDetails(q.get(`SELECT * FROM net_forms WHERE id=?`, n.id)));
}));
// Kenttäpäätteen toimenpiteet reaaliajassa: lukitse, varmista nollaenergia, kuittaa valmiiksi (lukittu + varmistettu), poista lukitus
api.post('/nets/:id/points/:pid/:action', need(isCustomer), wrap((req, res) => {
  if (!['isolate', 'verify', 'complete', 'remove', 'undo'].includes(req.params.action)) fail('Tuntematon toimenpide', 404);
  const n = loadNet(req, { write: true });
  if (n.status === 'template') fail('Pohjaan ei tehdä toimenpiteitä');
  if (n.status === 'scheduled') fail(`Lista on aikataulutettu (lukitus alkaa ${S.fmtLocal(n.planned_start)}). Se tulee lukittavaksi automaattisesti, tai insinööri voi lähettää sen heti.`);
  const pt = q.get(`SELECT * FROM net_points WHERE id=? AND net_id=?`, req.params.pid, n.id);
  if (!pt) fail('Kohtaa ei löytynyt', 404);
  const now = nowIso(), uid = req.user.id, a = req.params.action;
  if (req.body.note) q.run(`UPDATE net_points SET note=? WHERE id=?`, req.body.note, pt.id);
  // Lukon numero: luettu NFC-tagista (lock_uid) tai syötetty käsin. Sama lukko ei voi olla kiinni kahdessa kohdassa.
  const setLock = () => {
    const given = req.body.lock_uid || normLockNo(req.body.lock_no);
    const lk = given ? resolveLock(n.org_id, req.body) : { lock_no: pt.lock_no, lock_uid: pt.lock_uid };
    if (!lk.lock_no && S.orgSettings(n.org_id).lockNoPolicy === 'required')
      fail(req.body.lock_uid ? 'Tagia ei ole rekisteröity eikä siihen ole kirjoitettu lukon numeroa. Syötä lukon numero käsin.' : 'Lukon numero vaaditaan: lue lukon avaimen NFC-tagi tai syötä numero käsin');
    const u = lockInUse(n.org_id, lk.lock_no, pt.id);
    if (u) fail(inUseText(lk.lock_no, u), 409);
    const source = !given ? pt.lock_source : req.body.lock_uid || req.body.nfc ? 'nfc' : 'manual';
    q.run(`UPDATE net_points SET lock_no=?, lock_uid=?, lock_source=? WHERE id=?`, lk.lock_no, lk.lock_uid || null, lk.lock_no ? source || 'manual' : null, pt.id);
    return lk;
  };
  // Lukitukset tehdään annetussa järjestyksessä
  const earlierOpen = () => q.get(`SELECT seq, point FROM net_points WHERE net_id=? AND status='pending' AND (seq<? OR (seq=? AND id<?)) ORDER BY seq, id LIMIT 1`,
    n.id, pt.seq, pt.seq, pt.id);
  const checkOrder = () => { const e = earlierOpen(); if (e) fail(`Lukitse ensin aiempi kohta: ${e.point}`); };
  if (a === 'complete') {
    if (!['draft', 'isolating'].includes(n.status)) fail('NET-tila on jo valmis');
    if (!['pending', 'isolated'].includes(pt.status)) fail('Kohta on jo kuitattu');
    checkOrder();
    const photos = q.get(`SELECT COUNT(*) c FROM net_point_photos WHERE point_id=?`, pt.id).c;
    const skipped = pt.manual_valve && !photos;
    if (skipped && S.orgSettings(n.org_id).netPhotoPolicy === 'required') fail('Käsiventtiilistä vaaditaan todistuskuva ennen kuittausta');
    if (skipped && !req.body.skip_photo) fail('Käsiventtiilistä suositellaan vahvasti todistuskuvaa. Ota kuva tai vahvista kuittaus ilman kuvaa.');
    // Tyypitetyn kohdan kuittauslista: jokainen toimenpide rastitetaan (esim. venttiili KIINNI-asennossa, lukko kiinni, nollaenergia todettu)
    const need = NK.fieldChecks(pt);
    if (need.length) {
      const got = new Set(Array.isArray(req.body.checks) ? req.body.checks : []);
      const missing = need.filter((c) => !got.has(c));
      if (missing.length) fail('Kuittaa ensin kaikki toimenpiteet: ' + missing.join(', '));
    }
    setLock();
    q.run(`UPDATE net_points SET status='verified', isolated_by=COALESCE(isolated_by,?), isolated_at=COALESCE(isolated_at,?), verified_by=?, verified_at=?, photo_skipped=? WHERE id=?`,
      uid, now, uid, now, skipped ? 1 : 0, pt.id);
    if (n.status === 'draft') q.run(`UPDATE net_forms SET status='isolating' WHERE id=?`, n.id);
  } else if (a === 'isolate') {
    if (!['draft', 'isolating'].includes(n.status)) fail('NET-tila on jo valmis');
    if (pt.status !== 'pending') fail('Kohta on jo lukittu');
    checkOrder();
    setLock();
    q.run(`UPDATE net_points SET status='isolated', isolated_by=?, isolated_at=? WHERE id=?`, uid, now, pt.id);
    if (n.status === 'draft') q.run(`UPDATE net_forms SET status='isolating' WHERE id=?`, n.id);
  } else if (a === 'verify') {
    if (pt.status !== 'isolated') fail('Kohta on lukittava ennen varmistusta');
    q.run(`UPDATE net_points SET status='verified', verified_by=?, verified_at=? WHERE id=?`, uid, now, pt.id);
  } else if (a === 'undo') {
    if (n.status !== 'isolating') fail('Toimenpidettä ei voi perua tässä tilassa');
    if (pt.status === 'verified') q.run(`UPDATE net_points SET status='isolated', verified_by=NULL, verified_at=NULL, photo_skipped=0 WHERE id=?`, pt.id);
    else if (pt.status === 'isolated') q.run(`UPDATE net_points SET status='pending', isolated_by=NULL, isolated_at=NULL WHERE id=?`, pt.id);
  } else if (a === 'remove') {
    if (!['ready', 'release_requested', 'releasing'].includes(n.status)) fail('Lukituksia voi poistaa vasta purettaessa valmista NET-tilaa');
    const blockers = S.releaseBlockers(n.id);
    if (blockers.length) throw new RuleError('NET-tilaa ei voi purkaa ennen kuin työt on kuitattu valmiiksi', blockers);
    if (pt.status === 'removed') fail('Lukitus on jo poistettu');
    q.run(`UPDATE net_points SET status='removed', removed_by=?, removed_at=? WHERE id=?`, uid, now, pt.id);
    q.run(`UPDATE net_forms SET status='releasing' WHERE id=?`, n.id);
    if (!q.get(`SELECT id FROM net_points WHERE net_id=? AND status!='removed'`, n.id)) {
      q.run(`UPDATE net_forms SET status='released', released_by=?, released_at=? WHERE id=?`, uid, now, n.id);
      notify(orgUsers(n.org_id, ['admin', 'supervisor']), { title: `NET-tila ${n.number} purettu`, body: n.title, link: `#/nets/${n.id}`, push: false });
    }
  }
  const lockInfo = ['complete', 'isolate'].includes(a) ? q.get(`SELECT lock_no, lock_uid, lock_source FROM net_points WHERE id=?`, pt.id) : {};
  audit(req.user, 'net_point', pt.id, a, { net: n.id, ...lockInfo, ...(a === 'complete' && req.body.skip_photo ? { photo_skipped: true } : {}),
    ...(a === 'complete' && NK.fieldChecks(pt).length ? { checks: NK.fieldChecks(pt) } : {}) });
  netChanged(n);
  res.json(netDetails(q.get(`SELECT * FROM net_forms WHERE id=?`, n.id)));
}));
// NET-tila valmis → odottavat työluvat voidaan myöntää
api.post('/nets/:id/ready', need(isCustomer), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  if (!['draft', 'isolating'].includes(n.status)) fail('NET-tila ei ole lukitusvaiheessa');
  const pts = q.all(`SELECT status FROM net_points WHERE net_id=?`, n.id);
  if (!pts.length) fail('NET-kaavakkeessa ei ole erotuskohtia');
  const notDone = pts.filter((p) => p.status !== 'verified').length;
  if (notDone) fail(`${notDone} erotuskohtaa ei ole lukittu ja varmistettu`);
  q.run(`UPDATE net_forms SET status='ready', ready_by=?, ready_at=? WHERE id=?`, req.user.id, nowIso(), n.id);
  const waiting = q.all(`SELECT * FROM permits WHERE net_id=? AND status='waiting_net'`, n.id);
  for (const p of waiting) {
    q.run(`UPDATE permits SET status='draft' WHERE id=?`, p.id);
    notify([p.created_by, ...orgUsers(n.org_id, ['admin', 'supervisor'])], { title: `NET valmis – työlupa ${p.number} voidaan myöntää`, body: p.title, link: `#/permits/${p.id}` });
    emit([p.org_id, p.contractor_id], { type: 'permit', id: p.id });
  }
  audit(req.user, 'net', n.id, 'ready');
  netChanged(n);
  res.json(netDetails(q.get(`SELECT * FROM net_forms WHERE id=?`, n.id)));
}));
// Tilaajan purkupyyntö: push-ilmoitus luvan työntekijöille ja urakoitsijalle
api.post('/nets/:id/release-request', need(isManager), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  if (n.status !== 'ready') fail('Purkupyynnön voi lähettää vain valmiista NET-tilasta');
  const reason = (req.body.reason || '').trim();
  if (!reason) fail('Kerro purun syy');
  q.run(`UPDATE net_forms SET status='release_requested', release_requested_by=?, release_requested_at=?, release_reason=? WHERE id=?`, req.user.id, nowIso(), reason, n.id);
  const permits = q.all(`SELECT * FROM permits WHERE net_id=? AND status IN ('approved','draft','waiting_net')`, n.id);
  const recipients = [];
  for (const p of permits) {
    recipients.push(...q.all(`SELECT user_id FROM permit_workers WHERE permit_id=?`, p.id).map((r) => r.user_id));
    if (p.contractor_id) recipients.push(...orgUsers(p.contractor_id, ['contractor_admin']));
  }
  notify(recipients, { title: `⚠ NET-tila ${n.number} aiotaan purkaa`, body: `${n.title}. Syy: ${reason}. Lopeta työt turvallisesti ja kuittaa työlupa valmiiksi.`, link: `#/nets/${n.id}`, level: 'danger' });
  notify(orgUsers(n.org_id, ['operator', 'supervisor', 'admin']).filter((u) => u !== req.user.id), { title: `NET ${n.number}: purkupyyntö lähetetty`, body: reason, link: `#/nets/${n.id}`, level: 'warning', push: false });
  audit(req.user, 'net', n.id, 'release_request', { reason });
  netChanged(n);
  res.json(netDetails(q.get(`SELECT * FROM net_forms WHERE id=?`, n.id)));
}));
api.post('/nets/:id/release-cancel', need(isManager), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  if (n.status !== 'release_requested') fail('Purkupyyntöä ei ole');
  q.run(`UPDATE net_forms SET status='ready', release_reason=NULL WHERE id=?`, n.id);
  netChanged(n);
  res.json(netDetails(q.get(`SELECT * FROM net_forms WHERE id=?`, n.id)));
}));
api.post('/nets/:id/files', need(isCustomer), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  const f = q.get(`SELECT id FROM files WHERE id=? AND org_id=?`, req.body.file_id, req.user.org_id);
  if (!f) fail('Tiedostoa ei löytynyt', 404);
  q.run(`INSERT OR IGNORE INTO net_files VALUES (?,?)`, n.id, f.id);
  netChanged(n);
  res.json(netDetails(n));
}));
api.delete('/nets/:id/files/:fid', need(isCustomer), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  q.run(`DELETE FROM net_files WHERE net_id=? AND file_id=?`, n.id, req.params.fid);
  res.json(netDetails(n));
}));
api.post('/nets/:id/save-template', need(isPlanner), wrap((req, res) => {
  const n = loadNet(req, { write: true });
  const id = copyNet(n, req.user, true, req.body.name || n.title);
  res.json({ id });
}));

// ---------- Työluvat ----------
function canSeePermit(user, p) {
  if (!p) return false;
  if (isCustomer(user)) return p.org_id === user.org_id;
  if (user.role === 'contractor_admin') return p.contractor_id === user.org_id;
  return !!q.get(`SELECT 1 FROM permit_workers WHERE permit_id=? AND user_id=?`, p.id, user.id);
}
function loadPermit(req) {
  const p = q.get(`SELECT * FROM permits WHERE id=?`, req.params.id);
  if (!p || !canSeePermit(req.user, p)) fail('Työlupaa ei löytynyt', 404);
  return p;
}
function permitDetails(p) {
  const name = (id) => id && q.get(`SELECT name FROM users WHERE id=?`, id)?.name;
  const net = p.net_id ? q.get(`SELECT id,number,title,status FROM net_forms WHERE id=?`, p.net_id) : null;
  return {
    ...p,
    checklist: JSON.parse(p.checklist || '{}'),
    addons: PF.addonsOf(p.checklist),
    plant_name: p.plant_id ? q.get(`SELECT name FROM plants WHERE id=?`, p.plant_id)?.name : null,
    department_name: p.department_id ? q.get(`SELECT name FROM departments WHERE id=?`, p.department_id)?.name : null,
    equipment: p.equipment_id ? q.get(`SELECT id,position,name FROM equipment WHERE id=?`, p.equipment_id) : null,
    contractor_name: p.contractor_id ? q.get(`SELECT name FROM orgs WHERE id=?`, p.contractor_id)?.name : null,
    customer_name: q.get(`SELECT name FROM orgs WHERE id=?`, p.org_id)?.name,
    created_by_name: name(p.created_by), approved_by_name: name(p.approved_by), completed_by_name: name(p.completed_by),
    net,
    workers: q.all(`SELECT u.id,u.name,u.phone,o.name org_name FROM permit_workers w JOIN users u ON u.id=w.user_id JOIN orgs o ON o.id=u.org_id WHERE w.permit_id=? ORDER BY u.name`, p.id),
    blockers: ['draft', 'waiting_net'].includes(p.status) ? S.approvalBlockers(p) : [],
    ...permitAckState(p),
    require_signature: !!S.orgSettings(p.org_id).requireSignature,
    hours_total: q.get(`SELECT COALESCE(SUM(hours),0) h FROM hour_entries WHERE customer_id=? AND work_number=? AND status!='rejected'`, p.org_id, p.work_number || '')?.h,
  };
}
// ---------- Kuittaukset ja LMRA ----------
// Työntekijä kuittaa oman osuutensa ja vastaa vain itsestään. Työnjohtaja (urakoitsijan pääkäyttäjä,
// omalla henkilöstöllä tilaajan työnjohtaja) voi kuitata koko ryhmän puolesta ja vastaa silloin kaikista.
// LMRA on jokaisen työntekijän oma ja tehdään ennen työn aloitusta joka päivä.
const today = () => new Date().toISOString().slice(0, 10);
function canGroupAck(user, p) {
  if (p.contractor_id) return user.role === 'contractor_admin' && user.org_id === p.contractor_id;
  return isCustomer(user) && user.org_id === p.org_id && ['admin', 'supervisor'].includes(user.role);
}
function permitAckState(p) {
  const acks = q.all(`SELECT a.id,a.user_id,a.scope,a.role,a.at,(a.signature IS NOT NULL) signed,u.name FROM permit_acks a JOIN users u ON u.id=a.user_id WHERE a.permit_id=? ORDER BY a.at`, p.id);
  const lmras = q.all(`SELECT l.id,l.user_id,l.kind,l.at,(l.signature IS NOT NULL) signed,u.name FROM permit_lmras l JOIN users u ON u.id=l.user_id WHERE l.permit_id=? ORDER BY l.at`, p.id);
  const group = acks.filter((a) => a.scope === 'group').at(-1) || null;
  const d = today();
  const workers = q.all(`SELECT u.id,u.name,u.electrical_pro FROM permit_workers w JOIN users u ON u.id=w.user_id WHERE w.permit_id=? ORDER BY u.name`, p.id).map((w) => {
    const own = acks.filter((a) => a.user_id === w.id && a.scope === 'self').at(-1) || null;
    const mine = lmras.filter((l) => l.user_id === w.id);
    const lmraToday = mine.filter((l) => l.at.slice(0, 10) === d);
    return {
      id: w.id, name: w.name, electrical_pro: !!w.electrical_pro,
      ack: own ? { scope: 'self', at: own.at, by: w.name, signed: !!own.signed } : group ? { scope: 'group', at: group.at, by: group.name, signed: !!group.signed } : null,
      lmra_today: lmraToday.map((l) => ({ id: l.id, kind: l.kind, at: l.at })),
      lmra_last: mine.at(-1)?.at || null,
    };
  });
  // Lupa aktivoituu, kun jokainen tekijä on kuitattu ja tehnyt tämän päivän LMRA:n (asetus lmraPolicy).
  // Myöhemmin lisätty tekijä palauttaa luvan odottamaan, kunnes hänenkin LMRA:nsa on tehty.
  const lmraRequired = S.orgSettings(p.org_id).lmraPolicy === 'required';
  const ready = (w) => !!w.ack && w.lmra_today.some((l) => l.kind === 'general');
  const waiting = workers.filter((w) => !ready(w)).map((w) => w.name);
  return {
    acks, lmras, ack_workers: workers.map((w) => ({ ...w, ready: ready(w) })),
    acked: workers.length > 0 && workers.every((w) => w.ack),
    lmra_required: lmraRequired,
    lmra_waiting: waiting,
    active: p.status === 'approved' && (!lmraRequired || (workers.length > 0 && !waiting.length)),
  };
}
function checkSignature(orgId, signature) {
  if (signature && !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signature)) fail('Virheellinen allekirjoitus');
  if (signature && signature.length > 300000) fail('Allekirjoitus on liian suuri');
  if (S.orgSettings(orgId).requireSignature && !signature) fail('Piirrä allekirjoitus');
  return signature || null;
}

const permitChanged = (p) => emit([p.org_id, p.contractor_id], { type: 'permit', id: p.id });
function syncNetWait(permitId) {
  const p = q.get(`SELECT * FROM permits WHERE id=?`, permitId);
  if (!['draft', 'waiting_net'].includes(p.status)) return;
  const netReady = p.net_id && q.get(`SELECT status FROM net_forms WHERE id=?`, p.net_id)?.status === 'ready';
  const status = p.requires_net && !netReady ? 'waiting_net' : 'draft';
  if (status !== p.status) q.run(`UPDATE permits SET status=? WHERE id=?`, status, p.id);
}
function setWorkers(p, ids) {
  q.run(`DELETE FROM permit_workers WHERE permit_id=?`, p.id);
  const allowedOrgs = [p.org_id, ...q.all(`SELECT contractor_id FROM org_links WHERE customer_id=?`, p.org_id).map((r) => r.contractor_id)];
  for (const uid of [...new Set(ids || [])]) {
    const u = q.get(`SELECT org_id FROM users WHERE id=? AND active=1`, uid);
    if (!u || !allowedOrgs.includes(u.org_id)) fail('Työntekijä ei kuulu tilaajalle tai sen urakoitsijalle');
    q.run(`INSERT INTO permit_workers VALUES (?,?)`, p.id, uid);
  }
}
api.get('/permits', wrap((req, res) => {
  const u = req.user, where = [], p = [];
  if (isCustomer(u)) { where.push('p.org_id=?'); p.push(u.org_id); }
  else if (u.role === 'contractor_admin') { where.push('p.contractor_id=?'); p.push(u.org_id); }
  else { where.push('p.id IN (SELECT permit_id FROM permit_workers WHERE user_id=?)'); p.push(u.id); }
  const st = req.query.status;
  if (st === 'templates') where.push(`p.status='template'`);
  else if (st === 'open') where.push(`p.status IN ('draft','waiting_net','approved')`);
  else if (st) { where.push('p.status=?'); p.push(st); }
  else where.push(`p.status!='template'`);
  // Erikoisluvat ovat työluvan lisäosia: tyyppisuodatin löytää myös työluvat, joihin lisäosa on liitetty
  if (req.query.type) { where.push(`(p.type=? OR p.checklist LIKE ?)`); p.push(req.query.type, `%"hr.${req.query.type}":true%`); }
  if (req.query.q) { where.push('(p.title LIKE ? OR p.number LIKE ? OR p.work_number LIKE ?)'); p.push(...Array(3).fill(`%${req.query.q}%`)); }
  const df = st === 'templates' ? null : deptFilter(req, 'p.department_id');
  if (df) where.push(df);
  const rows = q.all(`SELECT p.*, pl.name plant_name, d.name department_name, o.name contractor_name, n.number net_number, n.status net_status,
      (SELECT GROUP_CONCAT(u.name, ', ') FROM permit_workers w JOIN users u ON u.id=w.user_id WHERE w.permit_id=p.id) worker_names
      FROM permits p LEFT JOIN plants pl ON pl.id=p.plant_id LEFT JOIN orgs o ON o.id=p.contractor_id LEFT JOIN net_forms n ON n.id=p.net_id
      LEFT JOIN departments d ON d.id=p.department_id
      WHERE ${where.join(' AND ')} ORDER BY CASE p.status WHEN 'approved' THEN 0 WHEN 'waiting_net' THEN 1 WHEN 'draft' THEN 2 ELSE 3 END, p.valid_to LIMIT 500`, ...p);
  res.json(rows.map((r) => ({ ...r, addons: PF.addonsOf(r.checklist), active: r.status === 'approved' ? permitAckState(r).active : undefined, checklist: undefined })));
}));
const PERMIT_FIELDS = ['plant_id', 'equipment_id', 'department_id', 'contractor_id', 'type', 'work_number', 'title', 'description', 'location', 'valid_from', 'valid_to', 'requires_net', 'net_id', 'checklist', 'template_name'];
function cleanPermitInput(user, b) {
  const out = {};
  for (const k of PERMIT_FIELDS) if (b[k] !== undefined) out[k] = b[k] === '' ? null : b[k];
  if (out.checklist && typeof out.checklist !== 'string') out.checklist = JSON.stringify(out.checklist);
  if (out.requires_net !== undefined) out.requires_net = out.requires_net ? 1 : 0;
  if (out.type && !S.PERMIT_PREFIX[out.type]) fail('Tuntematon lupatyyppi');
  const orgId = isCustomer(user) ? user.org_id : out._customer;
  if (out.plant_id && !q.get(`SELECT id FROM plants WHERE id=? AND org_id=?`, out.plant_id, orgId)) fail('Laitosta ei löytynyt');
  if (out.net_id && !q.get(`SELECT id FROM net_forms WHERE id=? AND org_id=? AND status!='template'`, out.net_id, orgId)) fail('NET-kaavaketta ei löytynyt');
  if (out.contractor_id && !q.get(`SELECT 1 FROM org_links WHERE customer_id=? AND contractor_id=?`, orgId, out.contractor_id)) fail('Urakoitsija ei ole liitetty');
  if (out.equipment_id && !q.get(`SELECT e.id FROM equipment e JOIN plants p ON p.id=e.plant_id WHERE e.id=? AND p.org_id=?`, out.equipment_id, orgId)) fail('Laitetta ei löytynyt');
  if (out.department_id) checkDept(orgId, out.department_id);
  // Osastoa ei valittu: päätellään laitteesta (urakoitsijan hakemuksissa aina näin)
  if (!out.department_id && out.equipment_id) out.department_id = equipmentDept(out.equipment_id) ?? out.department_id;
  return out;
}
api.post('/permits', need((u) => isCustomer(u) || u.role === 'contractor_admin'), wrap((req, res) => {
  const u = req.user;
  let orgId = u.org_id, data;
  if (req.body.template_id) {
    const t = q.get(`SELECT * FROM permits WHERE id=? AND status='template' AND org_id=?`, req.body.template_id, isCustomer(u) ? u.org_id : req.body.customer_id);
    if (!t) fail('Pohjaa ei löytynyt', 404);
    data = Object.fromEntries(PERMIT_FIELDS.map((k) => [k, t[k]]));
    data.template_name = null; data.valid_from = null; data.valid_to = null; data.net_id = null;
    // Vanha erillinen erikoislupapohja: uusi lupa tehdään työlupana, jossa pohjan erikoistyö on lisäosana
    if (data.type !== 'general') { data.checklist = JSON.stringify({ v: 2, f: { [`hr.${data.type}`]: true } }); data.type = 'general'; }
    if (!isCustomer(u)) data.contractor_id = u.org_id;
    orgId = t.org_id;
  } else {
    if (!isCustomer(u)) {
      orgId = parseInt(req.body.customer_id, 10);
      if (!q.get(`SELECT 1 FROM org_links WHERE customer_id=? AND contractor_id=?`, orgId, u.org_id)) fail('Valitse tilaaja');
      req.body.contractor_id = u.org_id;
    }
    data = cleanPermitInput(isCustomer(u) ? u : { ...u, org_id: orgId, role: 'admin' }, req.body);
    if (!data.title || !data.type) fail('Otsikko ja lupatyyppi vaaditaan');
    // Erikoislupaa (tulityö, säiliö, kaivu) ei tehdä ilman työlupaa: se liitetään työluvan lisäosaksi
    if (data.type !== 'general') fail('Erikoislupa tehdään työluvan lisäosana: valitse työluvalla Korkean riskin työt -kohdasta');
  }
  const asTemplate = !!req.body.as_template;
  const id = q.tx(() => {
    const cols = Object.keys(data).filter((k) => data[k] !== undefined);
    const r = q.run(`INSERT INTO permits (org_id,number,status,created_by,${cols.join(',')}) VALUES (?,?,?,?,${cols.map(() => '?').join(',')})`,
      orgId, asTemplate ? null : S.nextNumber('permits', orgId, S.PERMIT_PREFIX[data.type]), asTemplate ? 'template' : 'draft', u.id, ...cols.map((k) => data[k]));
    const pid = r.lastInsertRowid;
    if (req.body.workers) setWorkers({ id: pid, org_id: orgId }, req.body.workers);
    if (!asTemplate) syncNetWait(pid);
    return pid;
  });
  const p = q.get(`SELECT * FROM permits WHERE id=?`, id);
  if (!isCustomer(u)) notify(orgUsers(orgId, ['admin', 'supervisor']), { title: `Uusi työlupahakemus ${p.number}`, body: `${p.title} (${q.get(`SELECT name FROM orgs WHERE id=?`, u.org_id).name})`, link: `#/permits/${id}` });
  audit(u, 'permit', id, 'create');
  permitChanged(p);
  res.json(permitDetails(p));
}));
api.get('/permits/:id', wrap((req, res) => res.json(permitDetails(loadPermit(req)))));
api.put('/permits/:id', wrap((req, res) => {
  const p = loadPermit(req);
  const u = req.user;
  const editable = ['draft', 'waiting_net', 'template'].includes(p.status);
  if (!(isManager(u) || (u.role === 'contractor_admin' && p.contractor_id === u.org_id && editable))) fail('Ei oikeutta', 403);
  if (!editable) fail('Myönnettyä työlupaa ei voi muokata. Käytä jatkamista tai kuittausta.');
  const data = cleanPermitInput({ ...u, org_id: p.org_id, role: 'admin' }, req.body);
  if (u.role === 'contractor_admin') delete data.contractor_id;
  if (data.type && data.type !== p.type) fail('Lupatyyppiä ei voi vaihtaa. Erikoistyöt lisätään työluvan lisäosina.');
  q.tx(() => {
    const cols = Object.keys(data);
    if (cols.length) q.run(`UPDATE permits SET ${cols.map((c) => `${c}=?`).join(',')} WHERE id=?`, ...cols.map((k) => data[k]), p.id);
    if (req.body.workers) setWorkers(p, req.body.workers);
    syncNetWait(p.id);
  });
  permitChanged(p);
  res.json(permitDetails(q.get(`SELECT * FROM permits WHERE id=?`, p.id)));
}));
// Kuittaus: { scope: 'self' | 'group', signature? }
api.post('/permits/:id/ack', wrap((req, res) => {
  const p = loadPermit(req);
  if (p.status !== 'approved') fail('Kuitata voi vain myönnetyn työluvan');
  const scope = req.body.scope === 'group' ? 'group' : 'self';
  const isWorker = !!q.get(`SELECT 1 FROM permit_workers WHERE permit_id=? AND user_id=?`, p.id, req.user.id);
  if (scope === 'self' && !isWorker) fail('Et ole tämän työluvan tekijä', 403);
  if (scope === 'group' && !canGroupAck(req.user, p)) fail('Vain työnjohtaja voi kuitata koko ryhmän puolesta', 403);
  const signature = checkSignature(p.org_id, req.body.signature);
  q.run(`INSERT INTO permit_acks (permit_id,user_id,scope,role,signature,at) VALUES (?,?,?,?,?,?)`, p.id, req.user.id, scope, req.user.role, signature, nowIso());
  audit(req.user, 'permit', p.id, scope === 'group' ? 'ack_group' : 'ack');
  permitChanged(p);
  res.json(permitDetails(q.get(`SELECT * FROM permits WHERE id=?`, p.id)));
}));
// LMRA: { kind: 'general' | 'electrical', form: { 'osio.rivi': arvo }, signature?, ack? }
// Samalla voi kuitata oman osuutensa (ack: true), jotta työntekijä tekee kaiken yhdellä kertaa.
api.post('/permits/:id/lmra', wrap((req, res) => {
  const p = loadPermit(req);
  if (p.status !== 'approved') fail('LMRA tehdään myönnetylle työluvalle ennen työn aloitusta');
  if (!q.get(`SELECT 1 FROM permit_workers WHERE permit_id=? AND user_id=?`, p.id, req.user.id)) fail('Et ole tämän työluvan tekijä', 403);
  const kind = req.body.kind === 'electrical' ? 'electrical' : 'general';
  if (kind === 'electrical' && !req.user.electrical_pro) fail('Sähkötyön LMRA on vain sähköalan ammattilaisille', 403);
  const form = req.body.form && typeof req.body.form === 'object' ? req.body.form : {};
  const missing = PF.lmraBlockers(kind, form);
  if (missing.length) throw new RuleError('LMRA on kesken', missing);
  const signature = checkSignature(p.org_id, req.body.signature);
  const at = nowIso();
  q.tx(() => {
    q.run(`INSERT INTO permit_lmras (permit_id,user_id,kind,form,signature,at) VALUES (?,?,?,?,?,?)`, p.id, req.user.id, kind, JSON.stringify(form), signature, at);
    if (req.body.ack) q.run(`INSERT INTO permit_acks (permit_id,user_id,scope,role,signature,at) VALUES (?,?,?,?,?,?)`, p.id, req.user.id, 'self', req.user.role, signature, at);
  });
  audit(req.user, 'permit', p.id, `lmra_${kind}`);
  if (req.body.ack) audit(req.user, 'permit', p.id, 'ack');
  permitChanged(p);
  res.json(permitDetails(q.get(`SELECT * FROM permits WHERE id=?`, p.id)));
}));
api.get('/permits/:id/lmra/:lid', wrap((req, res) => {
  const p = loadPermit(req);
  const l = q.get(`SELECT l.*,u.name FROM permit_lmras l JOIN users u ON u.id=l.user_id WHERE l.id=? AND l.permit_id=?`, req.params.lid, p.id);
  if (!l) fail('LMRA:ta ei löytynyt', 404);
  res.json({ ...l, form: JSON.parse(l.form || '{}') });
}));

api.post('/permits/:id/approve', need(isManager), wrap((req, res) => {
  const p = loadPermit(req);
  if (!['draft', 'waiting_net'].includes(p.status)) fail('Lupaa ei voi myöntää tässä tilassa');
  const blockers = S.approvalBlockers(p);
  if (blockers.length) throw new RuleError('Työlupaa ei voi myöntää', blockers);
  q.run(`UPDATE permits SET status='approved', approved_by=?, approved_at=?, warned_expiring=0, warned_expired=0 WHERE id=?`, req.user.id, nowIso(), p.id);
  const workers = q.all(`SELECT user_id FROM permit_workers WHERE permit_id=?`, p.id).map((r) => r.user_id);
  notify([...workers, p.created_by, ...(p.contractor_id ? orgUsers(p.contractor_id, ['contractor_admin']) : [])],
    { title: `Työlupa ${p.number} myönnetty`, body: `${p.title}. Tee LMRA ja kuittaa lupa ennen työn aloitusta.`, link: `#/permits/${p.id}`, level: 'success' });
  audit(req.user, 'permit', p.id, 'approve');
  permitChanged(p);
  res.json(permitDetails(q.get(`SELECT * FROM permits WHERE id=?`, p.id)));
}));
// Työ kuitataan valmiiksi (työntekijä, urakoitsija tai tilaaja)
api.post('/permits/:id/complete', wrap((req, res) => {
  const p = loadPermit(req);
  if (req.user.role === 'worker' && S.orgSettings(p.org_id).lmraPolicy === 'required'
    && !q.get(`SELECT 1 FROM permit_lmras WHERE permit_id=? AND user_id=? AND kind='general'`, p.id, req.user.id)) fail('Tee LMRA ennen kuin kuittaat työn');
  if (p.status !== 'approved') fail('Vain myönnetyn työluvan voi kuitata valmiiksi');
  q.run(`UPDATE permits SET status='completed', completed_by=?, completed_at=? WHERE id=?`, req.user.id, nowIso(), p.id);
  notify([p.created_by, p.approved_by, ...orgUsers(p.org_id, ['supervisor'])].filter((x) => x !== req.user.id),
    { title: `Työlupa ${p.number} kuitattu valmiiksi`, body: `${p.title} – ${req.user.name}`, link: `#/permits/${p.id}`, level: 'success' });
  if (p.net_id && !S.releaseBlockers(p.net_id).length) {
    const n = q.get(`SELECT * FROM net_forms WHERE id=?`, p.net_id);
    if (['ready', 'release_requested'].includes(n.status))
      notify(orgUsers(n.org_id, ['admin', 'supervisor', 'operator']), { title: `NET-tila ${n.number} voidaan purkaa`, body: 'Kaikki liitetyt työt on kuitattu valmiiksi.', link: `#/nets/${n.id}` });
    netChanged(n);
  }
  audit(req.user, 'permit', p.id, 'complete');
  permitChanged(p);
  res.json(permitDetails(q.get(`SELECT * FROM permits WHERE id=?`, p.id)));
}));
api.post('/permits/:id/cancel', wrap((req, res) => {
  const p = loadPermit(req);
  const own = req.user.role === 'contractor_admin' && p.contractor_id === req.user.org_id && p.status !== 'approved';
  if (!isManager(req.user) && !own) fail('Ei oikeutta', 403);
  if (['completed', 'cancelled', 'template'].includes(p.status)) fail('Lupa on jo suljettu');
  q.run(`UPDATE permits SET status='cancelled' WHERE id=?`, p.id);
  audit(req.user, 'permit', p.id, 'cancel');
  permitChanged(p);
  if (p.net_id) netChanged(q.get(`SELECT * FROM net_forms WHERE id=?`, p.net_id));
  res.json(permitDetails(q.get(`SELECT * FROM permits WHERE id=?`, p.id)));
}));
api.post('/permits/:id/extend', need(isManager), wrap((req, res) => {
  const p = loadPermit(req);
  if (p.status !== 'approved') fail('Vain voimassa olevaa lupaa voi jatkaa');
  const to = req.body.valid_to;
  if (!to || to <= p.valid_to) fail('Uuden päättymisajan on oltava nykyistä myöhäisempi');
  const missing = S.workersMissingSitePermit({ ...p, valid_to: to }, q.all(`SELECT user_id FROM permit_workers WHERE permit_id=?`, p.id).map((r) => r.user_id));
  if (missing.length) throw new RuleError('Lupaa ei voi jatkaa', [`Työmaalupa ei kata jatkoaikaa: ${missing.join(', ')}`]);
  q.run(`UPDATE permits SET valid_to=?, warned_expiring=0, warned_expired=0 WHERE id=?`, to, p.id);
  audit(req.user, 'permit', p.id, 'extend', { from: p.valid_to, to });
  permitChanged(p);
  res.json(permitDetails(q.get(`SELECT * FROM permits WHERE id=?`, p.id)));
}));
api.post('/permits/:id/save-template', need(isManager), wrap((req, res) => {
  const p = loadPermit(req);
  const cols = PERMIT_FIELDS.filter((k) => !['valid_from', 'valid_to', 'net_id', 'template_name'].includes(k));
  const r = q.run(`INSERT INTO permits (org_id,status,template_name,created_by,${cols.join(',')}) VALUES (?,?,?,?,${cols.map(() => '?').join(',')})`,
    p.org_id, 'template', req.body.name || p.title, req.user.id, ...cols.map((k) => p[k]));
  res.json({ id: r.lastInsertRowid });
}));
api.delete('/permits/:id', need(isManager), wrap((req, res) => {
  const p = loadPermit(req);
  if (p.status !== 'template') fail('Vain pohjan voi poistaa. Peru työlupa sen sijaan.');
  q.run(`DELETE FROM permits WHERE id=?`, p.id);
  res.json({ ok: true });
}));

// ---------- Työmaaluvat ----------
api.get('/site-permits', wrap((req, res) => {
  const u = req.user;
  const where = isCustomer(u) ? 's.customer_id=?' : u.role === 'contractor_admin' ? 's.contractor_id=?' : 's.worker_id=?';
  const rows = q.all(`SELECT s.*, w.name worker_name, w.email worker_email, c.name customer_name, k.name contractor_name, d.name decided_by_name
      FROM site_permits s JOIN users w ON w.id=s.worker_id JOIN orgs c ON c.id=s.customer_id JOIN orgs k ON k.id=s.contractor_id
      LEFT JOIN users d ON d.id=s.decided_by WHERE ${where} ORDER BY CASE s.status WHEN 'pending' THEN 0 ELSE 1 END, s.valid_to DESC`,
  isCustomer(u) ? u.org_id : u.role === 'contractor_admin' ? u.org_id : u.id);
  res.json(rows);
}));
api.post('/site-permits', need((u) => u.role === 'contractor_admin'), wrap((req, res) => {
  const { customer_id, worker_ids, valid_from, valid_to, induction_date, card_info, notes } = req.body;
  if (!q.get(`SELECT 1 FROM org_links WHERE customer_id=? AND contractor_id=?`, customer_id, req.user.org_id)) fail('Valitse tilaaja');
  if (!valid_from || !valid_to || valid_to <= valid_from) fail('Tarkista voimassaoloaika');
  const ids = Array.isArray(worker_ids) ? worker_ids : [worker_ids];
  if (!ids.filter(Boolean).length) fail('Valitse vähintään yksi työntekijä');
  for (const wid of ids) {
    if (!q.get(`SELECT id FROM users WHERE id=? AND org_id=?`, wid, req.user.org_id)) fail('Työntekijä ei kuulu yritykseesi');
    q.run(`INSERT INTO site_permits (customer_id,contractor_id,worker_id,valid_from,valid_to,induction_date,card_info,notes,applied_by) VALUES (?,?,?,?,?,?,?,?,?)`,
      customer_id, req.user.org_id, wid, valid_from, valid_to, induction_date || null, card_info || null, notes || null, req.user.id);
  }
  notify(orgUsers(customer_id, ['admin', 'supervisor']), { title: 'Uusi työmaalupahakemus', body: `${q.get(`SELECT name FROM orgs WHERE id=?`, req.user.org_id).name}: ${ids.length} henkilöä`, link: '#/site-permits' });
  emit([customer_id, req.user.org_id], { type: 'site_permit' });
  res.json({ ok: true });
}));
api.post('/site-permits/:id/:action', need(isManager), wrap((req, res) => {
  if (!['approve', 'reject', 'revoke'].includes(req.params.action)) fail('Tuntematon toimenpide', 404);
  const s = q.get(`SELECT * FROM site_permits WHERE id=? AND customer_id=?`, req.params.id, req.user.org_id);
  if (!s) fail('Hakemusta ei löytynyt', 404);
  const status = { approve: 'approved', reject: 'rejected', revoke: 'revoked' }[req.params.action];
  if (req.params.action !== 'revoke' && s.status !== 'pending') fail('Hakemus on jo käsitelty');
  q.run(`UPDATE site_permits SET status=?, decided_by=?, decided_at=?, notes=COALESCE(?,notes) WHERE id=?`, status, req.user.id, nowIso(), req.body.notes || null, s.id);
  const label = { approved: 'hyväksytty', rejected: 'hylätty', revoked: 'peruttu' }[status];
  notify([s.worker_id, s.applied_by], { title: `Työmaalupa ${label}`, body: q.get(`SELECT name FROM orgs WHERE id=?`, s.customer_id).name, link: '#/site-permits', level: status === 'approved' ? 'success' : 'warning' });
  audit(req.user, 'site_permit', s.id, status);
  emit([s.customer_id, s.contractor_id], { type: 'site_permit' });
  res.json({ ok: true });
}));

// ---------- Työtunnit ----------
api.get('/hours', wrap((req, res) => {
  const u = req.user, where = [], p = [];
  if (isCustomer(u)) { where.push('h.customer_id=?'); p.push(u.org_id); }
  else if (u.role === 'contractor_admin') { where.push('h.contractor_id=?'); p.push(u.org_id); }
  else { where.push('h.worker_id=?'); p.push(u.id); }
  if (req.query.work_number) { where.push('h.work_number=?'); p.push(req.query.work_number); }
  if (req.query.status) { where.push('h.status=?'); p.push(req.query.status); }
  if (req.query.warnings) where.push('h.warning IS NOT NULL');
  res.json(q.all(`SELECT h.*, w.name worker_name, c.name customer_name, k.name contractor_name, pr.number permit_number
      FROM hour_entries h JOIN users w ON w.id=h.worker_id JOIN orgs c ON c.id=h.customer_id JOIN orgs k ON k.id=h.contractor_id
      LEFT JOIN permits pr ON pr.id=h.permit_id WHERE ${where.join(' AND ')} ORDER BY h.start_at DESC LIMIT 1000`, ...p));
}));
api.get('/hours/summary', need(isCustomer), (req, res) => {
  res.json(q.all(`SELECT h.work_number, COUNT(*) entries,
      SUM(CASE WHEN h.status='approved' THEN h.hours ELSE 0 END) approved_hours,
      SUM(CASE WHEN h.status='submitted' THEN h.hours ELSE 0 END) pending_hours,
      SUM(CASE WHEN h.warning IS NOT NULL AND h.status!='rejected' THEN 1 ELSE 0 END) warnings,
      GROUP_CONCAT(DISTINCT k.name) contractors,
      (SELECT title FROM permits WHERE org_id=h.customer_id AND work_number=h.work_number ORDER BY id DESC LIMIT 1) title
      FROM hour_entries h JOIN orgs k ON k.id=h.contractor_id WHERE h.customer_id=? AND h.status!='rejected'
      GROUP BY h.work_number ORDER BY h.work_number`, req.user.org_id));
});
api.post('/hours', need((u) => u.role === 'contractor_admin' || u.role === 'worker'), wrap((req, res) => {
  const u = req.user;
  const { customer_id, work_number, start_at, end_at, description, permit_id } = req.body;
  const worker_id = u.role === 'worker' ? u.id : parseInt(req.body.worker_id, 10);
  if (!q.get(`SELECT 1 FROM org_links WHERE customer_id=? AND contractor_id=?`, customer_id, u.org_id)) fail('Valitse tilaaja');
  if (!q.get(`SELECT id FROM users WHERE id=? AND org_id=?`, worker_id, u.org_id)) fail('Valitse työntekijä');
  if (!work_number) fail('Työnumero vaaditaan');
  if (!start_at || !end_at || end_at <= start_at) fail('Tarkista alku- ja loppuaika');
  const hours = Math.round(((new Date(end_at) - new Date(start_at)) / 3600000) * 100) / 100;
  if (hours > 24) fail('Yksi kirjaus voi olla enintään 24 h');
  const entry = { customer_id, worker_id, work_number: String(work_number).trim(), start_at, end_at };
  const warning = S.hourWarning(entry);
  const r = q.run(`INSERT INTO hour_entries (customer_id,contractor_id,worker_id,work_number,permit_id,start_at,end_at,hours,description,warning,entered_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    customer_id, u.org_id, worker_id, entry.work_number, permit_id || null, start_at, end_at, hours, description || null, warning, u.id);
  if (warning) notify(orgUsers(customer_id, ['admin', 'supervisor']), { title: `Tuntivaroitus: työnumero ${entry.work_number}`, body: `${q.get(`SELECT name FROM users WHERE id=?`, worker_id).name}: ${warning}`, link: '#/hours', level: 'warning', push: false });
  emit([customer_id, u.org_id], { type: 'hours' });
  res.json({ id: r.lastInsertRowid, hours, warning });
}));
api.post('/hours/:id/:action', need(isManager), wrap((req, res) => {
  if (!['approve', 'reject'].includes(req.params.action)) fail('Tuntematon toimenpide', 404);
  const h = q.get(`SELECT * FROM hour_entries WHERE id=? AND customer_id=?`, req.params.id, req.user.org_id);
  if (!h) fail('Kirjausta ei löytynyt', 404);
  const status = req.params.action === 'approve' ? 'approved' : 'rejected';
  q.run(`UPDATE hour_entries SET status=?, decided_by=?, decided_at=? WHERE id=?`, status, req.user.id, nowIso(), h.id);
  emit([h.customer_id, h.contractor_id], { type: 'hours' });
  res.json({ ok: true });
}));
api.delete('/hours/:id', wrap((req, res) => {
  const h = q.get(`SELECT * FROM hour_entries WHERE id=?`, req.params.id);
  const own = h && h.status === 'submitted' && (h.entered_by === req.user.id || (req.user.role === 'contractor_admin' && h.contractor_id === req.user.org_id));
  if (!own) fail('Kirjausta ei voi poistaa', 403);
  q.run(`DELETE FROM hour_entries WHERE id=?`, h.id);
  res.json({ ok: true });
}));

// ---------- Ilmoitukset ja push ----------
api.get('/notifications', (req, res) => {
  res.json(q.all(`SELECT * FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 100`, req.user.id));
});
api.post('/notifications/read', (req, res) => {
  q.run(`UPDATE notifications SET read=1 WHERE user_id=?`, req.user.id);
  res.json({ ok: true });
});
api.post('/push/subscribe', wrap((req, res) => {
  const sub = req.body;
  if (!sub?.endpoint) fail('Virheellinen tilaus');
  q.run(`INSERT INTO push_subs (endpoint,user_id,data) VALUES (?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, data=excluded.data`,
    sub.endpoint, req.user.id, JSON.stringify(sub));
  res.json({ ok: true });
}));
api.post('/push/test', (req, res) => {
  notify([req.user.id], { title: 'Testi-ilmoitus', body: 'Push-ilmoitukset toimivat.', link: '#/' });
  res.json({ ok: true });
});

// ---------- Reaaliaikaiset tapahtumat (SSE) ----------
api.get('/events', (req, res) => {
  S.openStream(res);
  const orgIds = new Set([req.user.org_id, ...linkedCustomerIds(req.user)]);
  S.addClient({ res, userId: req.user.id, orgIds });
});

// ---------- Etusivun yhteenveto ----------
api.get('/dashboard', (req, res) => {
  const u = req.user;
  const permitScope = isCustomer(u) ? ['org_id=?', u.org_id] : u.role === 'contractor_admin' ? ['contractor_id=?', u.org_id]
    : ['id IN (SELECT permit_id FROM permit_workers WHERE user_id=?)', u.id];
  // Tilaajan käyttäjillä tilannekuva rajataan valittuihin osastoihin
  const pdf = deptFilter(req, 'department_id');
  if (pdf) permitScope[0] += ` AND ${pdf}`;
  const c = (status) => q.get(`SELECT COUNT(*) n FROM permits WHERE ${permitScope[0]} AND status=?`, permitScope[1], status).n;
  const soon = new Date(Date.now() + S.orgSettings(isCustomer(u) ? u.org_id : 0).expiryWarnMinutes * 60000).toISOString();
  const out = {
    approved: c('approved'), waiting_net: c('waiting_net'), draft: c('draft'),
    expiring: q.all(`SELECT id,number,title,valid_to FROM permits WHERE ${permitScope[0]} AND status='approved' AND valid_to<=? ORDER BY valid_to`, permitScope[1], soon),
  };
  if (isCustomer(u)) {
    out.nets = q.all(`SELECT status, COUNT(*) n FROM net_forms WHERE org_id=? AND status NOT IN ('template','released') ${pdf ? `AND ${pdf}` : ''} GROUP BY status`, u.org_id);
    out.site_pending = q.get(`SELECT COUNT(*) n FROM site_permits WHERE customer_id=? AND status='pending'`, u.org_id).n;
    out.hours_pending = q.get(`SELECT COUNT(*) n FROM hour_entries WHERE customer_id=? AND status='submitted'`, u.org_id).n;
    out.hour_warnings = q.get(`SELECT COUNT(*) n FROM hour_entries WHERE customer_id=? AND warning IS NOT NULL AND status='submitted'`, u.org_id).n;
  }
  res.json(out);
});

// ======================= Valvomonäyttö (TV / PC) – ei kirjautumista, salainen tunniste =======================
function boardData(org) {
  const s = S.orgSettings(org.id);
  const soon = new Date(Date.now() + s.expiryWarnMinutes * 60000).toISOString();
  const now = nowIso();
  const permits = q.all(`SELECT p.id,p.number,p.type,p.checklist,p.title,p.location,p.valid_from,p.valid_to,p.status,p.requires_net,
      pl.name plant_name, o.name contractor_name, n.number net_number, n.status net_status, e.position eq_position,
      (SELECT GROUP_CONCAT(u.name, ', ') FROM permit_workers w JOIN users u ON u.id=w.user_id WHERE w.permit_id=p.id) workers,
      (SELECT COUNT(*) FROM permit_workers w WHERE w.permit_id=p.id) worker_count,
      (SELECT COUNT(DISTINCT l.user_id) FROM permit_lmras l JOIN permit_workers w ON w.permit_id=l.permit_id AND w.user_id=l.user_id WHERE l.permit_id=p.id AND l.kind='general' AND substr(l.at,1,10)=?) lmra_today
      FROM permits p LEFT JOIN plants pl ON pl.id=p.plant_id LEFT JOIN orgs o ON o.id=p.contractor_id
      LEFT JOIN net_forms n ON n.id=p.net_id LEFT JOIN equipment e ON e.id=p.equipment_id
      WHERE p.org_id=? AND p.status IN ('approved','waiting_net') ORDER BY p.status, p.valid_to`, now.slice(0, 10), org.id)
    .map((p) => ({ ...p, lmra_required: s.lmraPolicy === 'required', checklist: undefined, addons: PF.addonsOf(p.checklist).map((a) => PF.ADDONS[a].icon + ' ' + PF.ADDONS[a].label), expired: p.status === 'approved' && p.valid_to < now, expiring: p.status === 'approved' && p.valid_to >= now && p.valid_to <= soon }));
  const nets = q.all(`SELECT n.id,n.number,n.title,n.status,pl.name plant_name,
      (SELECT COUNT(*) FROM net_points WHERE net_id=n.id) total,
      (SELECT COUNT(*) FROM net_points WHERE net_id=n.id AND status IN ('isolated','verified')) locked
      FROM net_forms n LEFT JOIN plants pl ON pl.id=n.plant_id WHERE n.org_id=? AND n.status IN ('isolating','ready','release_requested','releasing') ORDER BY n.number`, org.id);
  return { org: org.name, generated_at: now, permits, nets };
}
const boardOrg = (token) => token && q.get(`SELECT id,name FROM orgs WHERE display_token=? AND kind='customer'`, token);
app.get('/api/board/:token', (req, res) => {
  const org = boardOrg(req.params.token);
  if (!org) return bad(res, 'Tuntematon näyttö', 404);
  res.json(boardData(org));
});
app.get('/api/board/:token/events', (req, res) => {
  const org = boardOrg(req.params.token);
  if (!org) return bad(res, 'Tuntematon näyttö', 404);
  S.openStream(res);
  S.addClient({ res, userId: null, orgIds: new Set([org.id]) });
});

// Terveystarkistus (Cloud Run / valvonta)
app.get('/api/health', (req, res) => res.json({ ok: true, time: nowIso() }));

// Ajastettu valvonta ulkoisesta ajastimesta (Cloud Scheduler). Cloud Run ei aja
// taustatöitä, kun pyyntöjä ei ole, joten vanhenemisvaroitukset ajetaan tällä.
app.post('/api/cron/tick', (req, res) => {
  const secret = process.env.CRON_SECRET;
  const given = String(req.headers['x-cron-secret'] || '');
  if (!secret || given.length !== secret.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(secret)))
    return bad(res, 'Ei oikeutta', 403);
  try { S.checkExpiries(); res.json({ ok: true }); } catch (e) { handleErr(e, res); }
});

app.use('/api', api);

// Ajastettu valvonta minuutin välein
setInterval(() => { try { S.checkExpiries(); } catch (e) { console.error(e); } }, 60000).unref();
setTimeout(() => S.checkExpiries(), 3000).unref();

if (require.main === module) {
  const port = process.env.PORT || 3000;
  let server = app;
  if (BASE_PATH) {
    server = express();
    server.get('/', (req, res) => res.redirect(BASE_PATH + '/'));
    server.use((req, res, next) => (req.path === BASE_PATH ? res.redirect(301, BASE_PATH + '/') : next()));
    server.use(BASE_PATH, app);
  }
  server.listen(port, () => console.log(`LOCKOUT käynnissä: http://localhost:${port}${BASE_PATH}/`));
}
module.exports = app;
