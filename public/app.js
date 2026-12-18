/* LOCKOUT – selainsovellus (SPA + PWA) */
'use strict';

// ======================= Apurit =======================
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (iso) => (iso ? new Date(iso).toLocaleString('fi-FI', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('fi-FI') : '–');
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit' }) : '');
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();
/** Suunniteltu aikaväli lyhyesti: "ti 18.12. klo 07.00–15.00" tai yli päivän "18.12. 07.00 – 19.12. 12.00" */
function fmtPlan(start, end) {
  if (!start) return '–';
  const d = (iso) => new Date(iso).toLocaleDateString('fi-FI', { weekday: 'short', day: 'numeric', month: 'numeric' });
  if (!end) return `${d(start)} klo ${fmtTime(start)} →`;
  return sameDay(start, end) ? `${d(start)} klo ${fmtTime(start)}–${fmtTime(end)}` : `${d(start)} ${fmtTime(start)} – ${d(end)} ${fmtTime(end)}`;
}
const toLocalInput = (iso) => { if (!iso) return ''; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const fromLocalInput = (v) => (v ? new Date(v).toISOString() : null);
const sel = (v, cur) => (String(v) === String(cur ?? '') ? 'selected' : '');
const fmtH = (h) => (Math.round((h || 0) * 100) / 100).toLocaleString('fi-FI');
const isoIn = (hours) => new Date(Date.now() + hours * 3600000).toISOString();

class ApiError extends Error { constructor(m, details, status) { super(m); this.details = details; this.status = status; } }
async function api(path, { method = 'GET', body, form } = {}) {
  const opts = { method, headers: {}, credentials: 'same-origin' };
  if (form) opts.body = form;
  else if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  const r = await fetch(path, opts);
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'api/auth/login' && path !== 'api/dev/enter') { ME = null; data.devCode ? renderDevCode() : renderAuth(); const e = new ApiError(data.error || 'Kirjaudu sisään', null, 401); e.silent = true; throw e; }
  if (!r.ok) throw new ApiError(data.error || 'Virhe', data.details, r.status);
  return data;
}
function toast(msg, level = 'info', details) {
  const el = document.createElement('div');
  el.className = `toast ${level}`;
  el.innerHTML = `<div>${esc(msg)}</div>${details?.length ? `<ul>${details.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}`;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), details?.length ? 9000 : 4500);
}
// Istunnon vanhenemisesta ei näytetä virhettä (kirjautumisruutu tulee esiin), mutta väärästä salasanasta näytetään
const showErr = (e) => { if (!e.silent) toast(e.message, 'danger', e.details); };
/** Painikkeen toiminto virheenkäsittelyllä */
async function act(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg, 'success'); return r; } catch (e) { showErr(e); return undefined; }
}
const formData = (form) => {
  const o = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') { if (el.dataset.multi) { (o[el.name] ||= []); if (el.checked) o[el.name].push(el.value); } else o[el.name] = el.checked; }
    else if (el.type === 'datetime-local') o[el.name] = fromLocalInput(el.value);
    else if (el.multiple) o[el.name] = [...el.selectedOptions].map((x) => x.value);
    else if (el.type !== 'file') o[el.name] = el.value;
  }
  return o;
};
const tag = (label, cls) => `<span class="tag ${cls}">${esc(label)}</span>`;

// ======================= Sanastot =======================
const PERMIT_TYPES = { general: 'Työlupa', hot: 'Tulityölupa', tank: 'Säiliötyölupa', excavation: 'Kaivuutyölupa' };
const PERMIT_ICON = { general: '🛠', hot: '🔥', tank: '🛢', excavation: '⛏' };
const PERMIT_STATUS = { draft: ['Odottaa myöntämistä', 'info'], waiting_net: ['Odottaa NET-tilaa', 'violet'], approved: ['Voimassa', 'ok'], completed: ['Kuitattu valmiiksi', 'muted'], cancelled: ['Peruttu', 'muted'], template: ['Pohja', 'muted'] };
const NET_STATUS = { draft: ['Luonnos', 'info'], scheduled: ['Aikataulutettu', 'violet'], isolating: ['Lukitus käynnissä', 'warn'], ready: ['NET-tila valmis', 'ok'], release_requested: ['Purkupyyntö lähetetty', 'danger'], releasing: ['Purku käynnissä', 'danger'], released: ['Purettu', 'muted'], template: ['Pohja', 'muted'] };
const POINT_STATUS = { pending: ['Odottaa lukitusta', 'muted'], isolated: ['Lukittu', 'warn'], verified: ['0-energia varmistettu', 'ok'], removed: ['Lukitus poistettu', 'info'] };
const SITE_STATUS = { pending: ['Odottaa käsittelyä', 'warn'], approved: ['Hyväksytty', 'ok'], rejected: ['Hylätty', 'danger'], revoked: ['Peruttu', 'muted'] };
const HOUR_STATUS = { submitted: ['Odottaa kuittausta', 'warn'], approved: ['Kuitattu', 'ok'], rejected: ['Hylätty', 'danger'] };
const ROLES = { admin: 'Pääkäyttäjä', supervisor: 'Työnjohtaja (vuoromestari)', engineer: 'Tuotannon insinööri', operator: 'Operaattori (kenttälukitsija)', contractor_admin: 'Urakoitsijan pääkäyttäjä', worker: 'Työntekijä' };
const ENERGY = ['Sähkö', 'Paine', 'Hydrauliikka', 'Pneumatiikka', 'Lämpö', 'Kemikaali', 'Mekaaninen / painovoima', 'Säteily', 'Muu'];
const METHODS = ['Lukitus + jännitteettömyyden toteaminen', 'Turvakytkin', 'Venttiilin lukitus kiinni', 'Sokeointi / laipan irrotus', 'Paineen poisto ja toteaminen', 'Tyhjennys ja huuhtelu', 'Mekaaninen tuenta / salpaus', 'Muu'];

// NET-lomakkeen lukituspisteiden tyypit (palvelimen server/net-kinds.js, tulee /api/me:n mukana)
const NK = () => ME?.net_kinds || { groups: [], kinds: {}, measures: {} };
const kindOf = (pt) => NK().kinds[pt.kind] || null;
const groupOf = (pt) => kindOf(pt)?.group || 'muu';
const groupLabel = (g) => NK().groups.find((x) => x.key === g)?.label || 'Muu';
const UP = (s) => String(s || '').toUpperCase();
/** Lukituspisteen tavoitetila lyhyesti: "Lukitaan KIINNI (normaalisti auki)", "0 / lukittu" */
function pointTarget(pt) {
  const k = kindOf(pt);
  if (!k || k.free) return pt.method;
  if (pt.kind === 'kasiventtiili') return `Lukitaan ${UP(pt.setting)}${pt.normal_pos ? ` · normaalisti ${pt.normal_pos}` : ''}`;
  if (pt.kind === 'automaatio') return [...(pt.measures || []).map((m) => NK().measures[m]), pt.setting ? `lukitaan ${UP(pt.setting)}` : ''].filter(Boolean).join(' · ');
  return k.target;
}
const kindTag = (pt) => `<span class="tag grp grp-${groupOf(pt)}">${esc(groupLabel(groupOf(pt)))}${kindOf(pt) && !kindOf(pt).free ? ' · ' + esc(kindOf(pt).short || kindOf(pt).label) : ''}</span>`;
const CHECKLISTS = {
  general: { risk_assessment: 'Riskinarviointi tehty', ppe: 'Suojaimet määritetty', area_marked: 'Työalue eristetty ja merkitty', control_room: 'Valvomolle ilmoitettu', tools_ok: 'Työvälineet tarkastettu' },
  hot: { fire_watch: 'Tulityövartija nimetty', extinguishers: 'Alkusammuttimet paikalla', area_cleared: 'Palava materiaali poistettu tai suojattu', gas_measured: 'Kaasumittaus tehty', fire_alarm: 'Paloilmoitin huomioitu / ohitettu', post_watch: 'Jälkivartiointi (väh. 60 min) sovittu', hot_card: 'Tekijöillä voimassa oleva tulityökortti' },
  tank: { isolated: 'Säiliö erotettu (sokeointi / lukitus)', emptied: 'Säiliö tyhjennetty ja huuhdeltu', gas_measured: 'Happi-, kaasu- ja myrkkymittaus tehty', ventilation: 'Tuuletus järjestetty', guard: 'Vartija säiliön ulkopuolella', rescue: 'Pelastussuunnitelma ja -välineet', lighting: 'Turvajännitteinen valaistus' },
  excavation: { cables: 'Kaapelinäytöt tehty', pipes: 'Putki- ja johtokartat tarkistettu', shoring: 'Kaivannon tuenta / luiskaus suunniteltu', barriers: 'Kaivanto aidattu ja merkitty', traffic: 'Liikennejärjestelyt sovittu', soil: 'Maaperän pilaantuneisuus selvitetty' },
};

// Työluvan lomake (palvelimen server/permit-forms.js, tulee /api/me:n mukana).
// Työlupa on aina pohjana; tulityö, säiliötyö ja kaivuutyö ovat sen lisäosia.
const PF = () => ME?.permit_forms || { base: { sections: [] }, addons: {}, resp: [] };
const isV2 = (p) => p.type === 'general';
const addonDefs = (p) => (p.addons || []).map((a) => PF().addons[a]).filter(Boolean);
const permitIcons = (p) => PERMIT_ICON[p.type] + addonDefs(p).map((a) => a.icon).join('');
const permitTypeLabel = (p) => [PERMIT_TYPES[p.type], ...addonDefs(p).map((a) => a.label)].join(' + ');
const fReq = (s, o) => (o && o.required !== undefined ? o.required : !!s.required);
const fVisible = (s, f) => !s.showIf || f[s.showIf[0]] === s.showIf[1];

/** Lomakkeen osio muokattavana. Kentät tunnistetaan data-f-attribuutista (osio.rivi). */
function formSectionEdit(s, f) {
  const v = (k) => f[`${s.key}.${k}`];
  const hint = s.hint ? `<p class="hint">${esc(s.hint)}</p>` : '';
  const other = s.other ? `<div class="field" style="margin-top:.5rem"><label>${esc(s.other)}</label><input data-f="${s.key}._other" value="${esc(v('_other'))}"></div>` : '';
  let body = '';
  if (s.kind === 'fields') {
    body = `<div class="grid cols-2">${s.items.map(([k, l, o]) => `<div class="field"><label>${esc(l)}${fReq(s, o) ? ' *' : ''}</label>
      <input data-f="${s.key}.${k}" ${o?.type === 'number' ? `type="number" ${o.min !== undefined ? `min="${o.min}"` : ''}` : ''} value="${esc(v(k))}"></div>`).join('')}</div>`;
  } else if (s.kind === 'check') {
    body = `<div class="checks">${s.items.map(([k, l, o]) => `<label class="check"><input type="checkbox" data-f="${s.key}.${k}" ${o?.addon ? `data-addon-toggle="${o.addon}"` : ''} ${o?.detail ? `data-detail-toggle="${s.key}.${k}"` : ''} ${v(k) ? 'checked' : ''}> ${esc(l)}${o?.addon ? '<span class="muted small addon-hint">→ lisäosa</span>' : ''}</label>
      ${o?.detail ? `<input class="fnote" data-f="${s.key}.${k}.detail" data-detail-for="${s.key}.${k}" placeholder="${esc(o.detail)}" value="${esc(v(`${k}.detail`))}" ${v(k) ? '' : 'hidden'}>` : ''}`).join('')}</div>`;
  } else if (s.kind === 'resp') {
    body = `<div class="frows">${s.items.map(([k, l]) => `<div class="frow"><label class="check"><input type="checkbox" data-f="${s.key}.${k}" ${v(k) ? 'checked' : ''}> ${esc(l)}</label>
      <select data-f="${s.key}.${k}.by" style="width:auto"><option value="">Kuka tekee?</option>${PF().resp.map(([rk, rl]) => `<option value="${rk}" ${sel(rk, v(`${k}.by`))}>${esc(rl)}</option>`).join('')}</select></div>`).join('')}</div>`;
  } else if (s.kind === 'choice') {
    body = `<div class="frows">${s.items.map(([k, l]) => {
      const name = `${s.key}.${k}`;
      const note = s.noteOn ? `<input class="fnote" data-f="${name}.note" data-note-for="${name}" data-note-on="${s.noteOn}" placeholder="Lisätietoja riskistä ja siltä suojautumisesta" value="${esc(v(`${k}.note`))}" ${v(k) === s.noteOn ? '' : 'hidden'}>` : '';
      return `<div class="frow"><span class="fl">${esc(l)}</span>
        <span class="seg">${s.choices.map(([ck, cl]) => `<label><input type="radio" name="${name}" data-f="${name}" value="${ck}" ${v(k) === ck ? 'checked' : ''}><span>${esc(cl)}</span></label>`).join('')}</span>${note}</div>`;
    }).join('')}</div>`;
  }
  const quick = s.quick ? `<button type="button" class="btn small ghost" data-quick="${s.key}" data-quick-val="${s.quick}">Merkitse vastaamattomat: ${esc(s.choices.find(([c]) => c === s.quick)?.[1])}</button>` : '';
  const cond = s.showIf ? `data-show-if="${s.showIf[0]}" data-show-val="${s.showIf[1]}" ${fVisible(s, f) ? '' : 'hidden'}` : '';
  return `<div class="fsec-edit" data-section="${s.key}" ${cond}><div class="fhead"><h3>${esc(s.title)}${s.required ? ' <span class="muted small">pakollinen</span>' : ''}</h3>${quick}</div>${hint}${body}${other}</div>`;
}

/** Kerää lomakkeen vastaukset. Piilotettujen lisäosien kentät jätetään pois. */
function collectForm(root) {
  const f = {};
  $$('[data-f]', root).forEach((el) => {
    if (el.closest('[data-addon]')?.hidden || el.closest('[data-section]')?.hidden) return;
    const k = el.dataset.f;
    if (el.type === 'checkbox') { if (el.checked) f[k] = true; }
    else if (el.type === 'radio') { if (el.checked) f[k] = el.value; }
    else if (el.value.trim() && !el.hidden) f[k] = el.value.trim();
  });
  return f;
}

/** Lomakkeen osio luettavana ja tulostettavana. */
function formSectionView(s, f) {
  const v = (k) => f[`${s.key}.${k}`];
  const other = s.other && v('_other') ? `<div class="small"><b>${esc(s.other)}:</b> ${esc(v('_other'))}</div>` : '';
  let body = '';
  if (s.kind === 'fields') {
    const rows = s.items.filter(([k]) => v(k));
    body = rows.length ? `<dl class="kv">${rows.map(([k, l]) => `<dt>${esc(l)}</dt><dd>${linkPhones(esc(v(k)))}</dd>`).join('')}</dl>` : '<p class="muted small">Ei täytetty.</p>';
  } else if (s.kind === 'check') {
    const rows = s.items.filter(([k]) => v(k));
    body = rows.length ? `<ul class="fchecked">${rows.map(([k, l]) => `<li>✔ ${esc(l)}${v(`${k}.detail`) ? `: <span class="muted">${esc(v(`${k}.detail`))}</span>` : ''}</li>`).join('')}</ul>` : (other ? '' : '<p class="muted small">Ei valintoja.</p>');
  } else if (s.kind === 'resp') {
    const rows = s.items.filter(([k]) => v(k));
    const who = (k) => PF().resp.find(([rk]) => rk === v(`${k}.by`))?.[1];
    body = rows.length ? `<table class="ftable"><tbody>${rows.map(([k, l]) => `<tr><td>✔ ${esc(l)}</td><td class="nowrap">${esc(who(k) || '–')}</td></tr>`).join('')}</tbody></table>` : (other ? '' : '<p class="muted small">Ei turvatoimia.</p>');
  } else if (s.kind === 'choice') {
    const label = (ck) => s.choices.find(([c]) => c === ck)?.[1];
    if (!s.items.some(([k]) => v(k))) body = '<p class="muted small">Ei vastattu.</p>';
    else body = `<table class="ftable"><tbody>${s.items.map(([k, l]) => {
      const a = v(k);
      const flagged = s.noteOn && a === s.noteOn;
      return `<tr class="${flagged ? 'risk' : ''}"><td>${esc(l)}${v(`${k}.note`) ? `<div class="small">↳ ${esc(v(`${k}.note`))}</div>` : ''}</td><td class="nowrap">${a ? (flagged ? `<b>${esc(label(a))}</b>` : esc(label(a))) : '<span class="muted">–</span>'}</td></tr>`;
    }).join('')}</tbody></table>`;
  }
  return `<div class="fsec"><h4>${esc(s.title)}</h4>${body}${other}</div>`;
}
/** Tulosteeseen ja näkymään vain osiot, joissa on jotain sanottavaa. */
function formSectionShort(s, f) {
  if (!fVisible(s, f)) return '';
  const v = (k) => f[`${s.key}.${k}`];
  const any = s.items.some(([k]) => v(k)) || v('_other');
  if (!any) return s.required ? formSectionView(s, f) : '';
  const flag = s.noteOn || s.flag;
  if (s.kind === 'choice' && flag) {
    const flagged = s.items.filter(([k]) => v(k) === flag);
    const rest = s.items.filter(([k]) => v(k) && v(k) !== flag).length;
    const open = s.items.filter(([k]) => !v(k)).length;
    const label = (ck) => s.choices.find(([c]) => c === ck)?.[1];
    return `<div class="fsec"><h4>${esc(s.title)}</h4>${flagged.length ? `<table class="ftable"><tbody>${flagged.map(([k, l]) => `<tr class="risk"><td>${esc(l)}${v(`${k}.note`) ? `<div class="small">↳ ${esc(v(`${k}.note`))}</div>` : ''}</td><td class="nowrap"><b>${esc(label(flag))}</b></td></tr>`).join('')}</tbody></table>` : ''}
      <div class="small muted">${flagged.length ? 'Muut' : 'Kaikki'} ${rest} kohtaa: ${esc(label(s.choices.find(([c]) => c !== flag)[0]))}${open ? ` · ${open} vastaamatta` : ''}</div></div>`;
  }
  return formSectionView(s, f);
}

// ======================= Tila =======================
let ME = null;           // { user, org, unread, vapidKey }
let trail = [];          // sovelluksessa kuljettu polku Takaisin-painiketta varten
let currentRoute = null; // { live: [...], id, run }
let es = null;
const role = () => ME?.user.role;
const isCustomer = () => ['admin', 'supervisor', 'engineer', 'operator'].includes(role());
const isManager = () => ['admin', 'supervisor'].includes(role());
// NET-lukituslistojen laatijat (työpöytä) ja kentällä lukitseva operaattori (tabletti)
const isPlanner = () => ['admin', 'supervisor', 'engineer'].includes(role());
const isEngineer = () => role() === 'engineer';
const isOperator = () => role() === 'operator';
const isAdmin = () => role() === 'admin';
const isContractorAdmin = () => role() === 'contractor_admin';

// ======================= Osastot =======================
// Tilaajan käyttäjä valitsee asetuksista, minkä osastojen työt tilannekuvassa ja listoissa näkyvät.
// Työntekijä ja urakoitsija näkevät muutenkin vain omat lupansa, joten valinta ei koske heitä.
const depts = () => (isCustomer() ? ME?.departments || [] : []);
const deptName = (id) => depts().find((d) => d.id === Number(id))?.name || '';
const selectedDepts = () => (ME?.user.prefs?.departments || []).filter((id) => depts().some((d) => d.id === id));
const deptOptions = (cur, empty = '– ei osastoa –') => `<option value="">${esc(empty)}</option>${depts().map((d) => `<option value="${d.id}" ${sel(d.id, cur)}>${esc(d.name)}</option>`).join('')}`;
// Laitteen osasto: oma tai lähimmän yläposition (eqs = laitoksen laitteet)
function eqDept(eqs, id) {
  for (let e = eqs.find((x) => x.id === Number(id)), i = 0; e && i < 50; e = eqs.find((x) => x.id === e.parent_id), i++) if (e.department_id) return e.department_id;
  return null;
}
// Ilmoitus listan yläpuolelle, kun näkymä on rajattu osastoihin
function deptScope() {
  const ids = selectedDepts();
  if (!ids.length) return '';
  return `<div class="dept-scope small">🏷 Näytetään osastot: <b>${ids.map((id) => esc(deptName(id))).join(', ')}</b> sekä osastoon kohdistamattomat. <a href="#/settings">Muuta</a></div>`;
}

// ======================= Teema =======================
const LOGO = '<svg class="lockout" viewBox="0 0 676 150" role="img" aria-label="LOCKOUT"><g fill="none" stroke-width="22"><path d="M11 50V139H66" stroke="currentColor"/><rect x="86" y="67" width="72" height="72" rx="24" stroke="var(--brand)"/><path d="M104.5 64V40a17.5 17.5 0 0 1 35 0V64" stroke="var(--brand)" stroke-width="15"/><path d="M122 91V115" stroke="var(--brand)" stroke-width="14"/><path d="M259 86V85a24 24 0 0 0 -24 -24H217a24 24 0 0 0 -24 24V115a24 24 0 0 0 24 24H235a24 24 0 0 0 24 -24V114" stroke="currentColor"/><path d="M293 50V150" stroke="currentColor"/><path d="M302 100L344 50H372L330 100L374 150H345Z" fill="currentColor" stroke="none"/><rect x="397" y="61" width="66" height="78" rx="24" stroke="var(--brand)"/><path d="M501 50V115a24 24 0 0 0 24 24H543a24 24 0 0 0 24 -24V50" stroke="var(--brand)"/><path d="M590 61H676M633 61V150" stroke="var(--brand)"/></g></svg>';
function setTheme(t) { document.documentElement.dataset.theme = t; localStorage.setItem('theme', t); $('meta[name=theme-color]').content = t === 'dark' ? '#141415' : '#F5F5F5'; }
const themeSwitch = () => `<label class="switch"><input type="checkbox" id="themeToggle" ${document.documentElement.dataset.theme === 'dark' ? 'checked' : ''}><span class="tr"></span><span>Tumma tila</span></label>`;
function bindTheme(root = document) { const t = $('#themeToggle', root); if (t) t.onchange = () => setTheme(t.checked ? 'dark' : 'light'); }

// ======================= Kirjautuminen / rekisteröinti =======================
function renderAuth(mode = 'login') {
  if (es) { es.close(); es = null; }
  const forms = {
    login: `<form id="f"><div class="field"><label>Sähköposti</label><input name="email" type="email" required autocomplete="username"></div>
      <div class="field"><label>Salasana</label><input name="password" type="password" required autocomplete="current-password"></div>
      <button class="btn primary big" style="width:100%">Kirjaudu</button></form>`,
    customer: `<p class="muted small">Tilaaja (laitoksen omistaja) luo yrityksen tilin ja on sen pääkäyttäjä.</p><form id="f">
      <div class="field"><label>Yrityksen nimi</label><input name="orgName" required></div>
      <div class="field"><label>Y-tunnus</label><input name="businessId"></div>
      <div class="field"><label>Oma nimi</label><input name="name" required></div>
      <div class="field"><label>Sähköposti</label><input name="email" type="email" required></div>
      <div class="field"><label>Puhelin</label><input name="phone"></div>
      <div class="field"><label>Salasana (väh. 8 merkkiä)</label><input name="password" type="password" minlength="8" required autocomplete="new-password"></div>
      <button class="btn primary big" style="width:100%">Luo tilaajan tili</button></form>`,
    contractor: `<p class="muted small">Urakoitsija tai toimittaja luo yrityksen tunnukset. Tilaajan liittymiskoodin saat tilaajalta.</p><form id="f">
      <div class="field"><label>Yrityksen nimi</label><input name="orgName" required></div>
      <div class="field"><label>Y-tunnus</label><input name="businessId"></div>
      <div class="field"><label>Tilaajan liittymiskoodi</label><input name="customerCode" placeholder="esim. TEHDAS01"></div>
      <div class="field"><label>Oma nimi</label><input name="name" required></div>
      <div class="field"><label>Sähköposti</label><input name="email" type="email" required></div>
      <div class="field"><label>Puhelin</label><input name="phone"></div>
      <div class="field"><label>Salasana (väh. 8 merkkiä)</label><input name="password" type="password" minlength="8" required autocomplete="new-password"></div>
      <button class="btn primary big" style="width:100%">Luo urakoitsijan tili</button></form>`,
    worker: `<p class="muted small">Työnantajasi on lisännyt sinut henkilöstöönsä. Luo tunnus samalla sähköpostilla ja työnantajasi yrityskoodilla.</p><form id="f">
      <div class="field"><label>Työnantajan yrityskoodi</label><input name="contractorCode" required></div>
      <div class="field"><label>Sähköposti</label><input name="email" type="email" required></div>
      <div class="field"><label>Nimi</label><input name="name"></div>
      <div class="field"><label>Puhelin</label><input name="phone"></div>
      <div class="field"><label>Salasana (väh. 8 merkkiä)</label><input name="password" type="password" minlength="8" required autocomplete="new-password"></div>
      <button class="btn primary big" style="width:100%">Luo tunnus</button></form>`,
  };
  const url = { login: 'api/auth/login', customer: 'api/register/customer', contractor: 'api/register/contractor', worker: 'api/register/worker' };
  $('#app').innerHTML = `<div class="auth-wrap"><div class="auth">
    <div class="brand"><div>${LOGO}<small>Turvallinen työ lähtee nollasta</small></div></div>
    <div class="panel">
      <div class="tabs">${[['login', 'Kirjaudu'], ['customer', 'Uusi tilaaja'], ['contractor', 'Uusi urakoitsija'], ['worker', 'Työntekijä']].map(([k, l]) => `<button data-mode="${k}" class="${k === mode ? 'on' : ''}">${l}</button>`).join('')}</div>
      ${forms[mode]}
    </div>
    <div class="center">${themeSwitch()}</div>
  </div></div>`;
  bindTheme();
  $$('[data-mode]').forEach((b) => (b.onclick = () => renderAuth(b.dataset.mode)));
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const ok = await act(() => api(url[mode], { method: 'POST', body: formData(e.target) }));
    if (ok) boot();
  };
}

// ======================= Kehitystila (DEV_MODE) =======================
// Palvelimen kehitystilassa ei ole kirjautumista: kaikki näkevät saman aineiston ja vaihtavat roolia painikkeesta.
function renderDevCode() {
  if (es) { es.close(); es = null; }
  $('#devSwitch')?.remove();
  $('#app').innerHTML = `<div class="auth-wrap"><div class="auth">
    <div class="brand"><div>${LOGO}<small>Kehitysversio</small></div></div>
    <div class="panel"><form id="f"><div class="field"><label>Kehitystiimin pääsykoodi</label><input name="code" type="password" required autocomplete="current-password"></div>
      <button class="btn primary big" style="width:100%">Jatka</button></form></div>
    <div class="center">${themeSwitch()}</div></div></div>`;
  bindTheme();
  $('#f').onsubmit = async (e) => { e.preventDefault(); if (await act(() => api('api/dev/enter', { method: 'POST', body: formData(e.target) }))) boot(); };
}
const DEV_GROUPS = [
  ['Tehdas', (u) => u.org_kind === 'customer'],
  ['Urakoitsija', (u) => u.org_kind !== 'customer' && u.role !== 'worker'],
  ['Urakoitsijan työntekijä', (u) => u.org_kind !== 'customer' && u.role === 'worker'],
];
const devGroupOf = (u) => (DEV_GROUPS.find(([, f]) => f(u)) || DEV_GROUPS[0])[0];
function renderDevSwitch() {
  $('#devSwitch')?.remove();
  if (!ME?.dev) return;
  const box = document.createElement('div');
  box.id = 'devSwitch';
  box.className = 'dev-switch noprint';
  box.innerHTML = `<div class="dev-menu" hidden></div>
    <button class="btn" id="devBtn" title="Vaihda roolia (kehitystila)">🔁 <b>${esc(devGroupOf({ ...ME.user, org_kind: ME.org.kind }))}</b> · ${esc(ME.user.name)}</button>`;
  document.body.appendChild(box);
  const menu = $('.dev-menu', box);
  $('#devBtn', box).onclick = async () => {
    if (!menu.hidden) { menu.hidden = true; return; }
    const users = await act(() => api('api/dev/users'));
    if (!users) return;
    menu.innerHTML = `<div class="small muted">Kehitystila: vaihda roolia</div>` + DEV_GROUPS.map(([label, f]) => {
      const list = users.filter(f);
      return list.length ? `<div class="dev-group">${esc(label)}</div>` + list.map((u) => `<button class="${u.id === ME.user.id ? 'on' : ''}" data-dev-user="${u.id}">${esc(u.name)}<small>${esc(ROLES[u.role] || u.role)} · ${esc(u.org_name)}</small></button>`).join('') : '';
    }).join('');
    menu.hidden = false;
    $$('[data-dev-user]', menu).forEach((b) => (b.onclick = async () => {
      if (await act(() => api('api/dev/switch', { method: 'POST', body: { userId: Number(b.dataset.devUser) } }))) { location.hash = '#/'; boot(); }
    }));
  };
}

// ======================= Runko =======================
function navItems() {
  const items = [['#/', '🏠', 'Etusivu']];
  if (isOperator()) {
    items[0] = ['#/', '🔒', 'Lukitukset'];
    items.push(['#/schedule', '🗓', 'Aikataulu'], ['#/nets', '📋', 'Kaikki NET-tilat'], ['#/permits', '📄', 'Työluvat'], ['sep']);
  } else if (isEngineer()) {
    items[0] = ['#/', '🔒', 'NET-lukituslistat'];
    items.push(['#/schedule', '🗓', 'Aikataulu'], ['#/net-library', '📚', 'NET-kirjasto'], ['#/templates', '🗂', 'Pohjat'], ['sep'],
      ['#/permits', '📋', 'Työluvat'], ['#/plants', '🏭', 'Laitokset ja konekanta'], ['#/files', '📁', 'Tiedostot ja PI-kaaviot'], ['sep']);
  } else if (isCustomer()) {
    items.push(['#/permits', '📋', 'Työluvat'], ['#/nets', '🔒', 'NET-tilat'], ['#/schedule', '🗓', 'NET-aikataulu'], ['#/net-library', '📚', 'NET-kirjasto'], ['#/field', '📟', 'Kenttänäkymä'], ['#/templates', '🗂', 'Pohjat'], ['sep'],
      ['#/site-permits', '🪪', 'Työmaaluvat'], ['#/hours', '⏱', 'Työtunnit'], ['sep'],
      ['#/plants', '🏭', 'Laitokset ja konekanta'], ['#/files', '📁', 'Tiedostot ja PI-kaaviot'], ['sep']);
    if (isAdmin()) items.push(['#/users', '👥', 'Käyttäjät']);
  } else if (isContractorAdmin()) {
    items.push(['#/permits', '📋', 'Työluvat'], ['#/site-permits', '🪪', 'Työmaaluvat'], ['#/hours', '⏱', 'Työtunnit'], ['sep'], ['#/users', '👥', 'Henkilöstö']);
  } else {
    items.push(['#/permits', '📋', 'Omat työluvat'], ['#/hours', '⏱', 'Omat tunnit'], ['#/site-permits', '🪪', 'Työmaaluvat']);
  }
  items.push(['#/alarms', '🆘', 'Hälytykset'], ['#/notifications', '🔔', 'Ilmoitukset', 'notif'], ['#/settings', '⚙', 'Asetukset']);
  return items;
}
function renderShell() {
  trail = [];
  $('#app').innerHTML = `
  <div class="mobile-bar noprint"><button class="btn small" id="menuBtn">☰</button><span class="title">${LOGO}</span><a href="#/notifications" class="btn small">🔔 <span id="unreadM"></span></a></div>
  <div class="layout">
    <aside class="sidebar" id="sidebar">
      <div class="brand"><div>${LOGO}<small>${esc(ME.org.name)}</small></div></div>
      <nav class="nav">${navItems().map(([h, i, l, k]) => (h === 'sep' ? '<div class="sep"></div>'
        : `<a href="${h}" data-nav="${h}"><span class="ico">${i}</span>${l}${k === 'notif' ? '<span class="badge-dot" id="unread"></span>' : ''}</a>`)).join('')}</nav>
      <div class="foot">${esc(ME.user.name)}<br>${esc(ROLES[ME.user.role])}<br><br>${themeSwitch()}<br><br>${ME.dev ? '<span class="tag warn">Kehitystila</span>' : '<a href="#" id="logout">Kirjaudu ulos</a>'}</div>
    </aside>
    <main class="main" id="main"></main>
  </div>`;
  bindTheme();
  $('#menuBtn').onclick = () => $('#sidebar').classList.toggle('open');
  renderDevSwitch();
  if ($('#logout')) $('#logout').onclick = async (e) => { e.preventDefault(); await api('api/auth/logout', { method: 'POST' }).catch(() => {}); ME = null; localStorage.setItem(SOS_KEY, JSON.stringify({ ...sosCtx(), permits: [], open: [] })); location.hash = '#/'; renderAuth(); };
  setUnread(ME.unread);
}
function setUnread(n) {
  ME.unread = n;
  for (const id of ['unread', 'unreadM']) { const el = $('#' + id); if (el) { el.textContent = n || ''; el.style.display = n ? '' : 'none'; } }
}
const main = (html) => { $('#main').innerHTML = html; window.scrollTo?.(0, 0); };
const keepScroll = (html) => { const y = window.scrollY; $('#main').innerHTML = html; window.scrollTo(0, y); };

// ======================= Reititys =======================
const ROUTES = [
  [/^\/$/, viewDashboard, ['permit', 'net', 'site_permit', 'hours']],
  [/^\/permits$/, viewPermits, ['permit']],
  [/^\/permits\/new$/, viewPermitForm],
  [/^\/permits\/(\d+)\/edit$/, viewPermitForm],
  [/^\/permits\/(\d+)$/, viewPermit, ['permit', 'net']],
  [/^\/nets$/, viewNets, ['net']],
  [/^\/nets\/new$/, viewNetNew],
  [/^\/nets\/(\d+)$/, viewNet, ['net', 'permit']],
  [/^\/nets\/(\d+)\/lomake$/, viewNetSheet, ['net']],
  [/^\/net-library$/, viewNetLibrary],
  [/^\/schedule$/, viewSchedule, ['net']],
  [/^\/field$/, viewField, ['net']],
  [/^\/field\/(\d+)$/, viewFieldNet, ['net']],
  [/^\/templates$/, viewTemplates],
  [/^\/plants$/, viewPlants],
  [/^\/plants\/(\d+)$/, viewPlant],
  [/^\/equipment\/(\d+)$/, viewEquipment],
  [/^\/files$/, viewFiles],
  [/^\/site-permits$/, viewSitePermits, ['site_permit']],
  [/^\/hours$/, viewHours, ['hours']],
  [/^\/users$/, viewUsers],
  [/^\/settings$/, viewSettings],
  [/^\/locks$/, viewLocks],
  [/^\/notifications$/, viewNotifications],
  [/^\/alarms$/, viewAlarms, ['alarm']],
  [/^\/alarms\/(\d+)$/, viewAlarm, ['alarm']],
];
function parseHash() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [p, qs] = h.split('?');
  return { path: p || '/', query: Object.fromEntries(new URLSearchParams(qs || '')) };
}
// Takaisin sinne, mistä tultiin; lomakkeet ohitetaan. Suoraan avattu näkymä palaa luetteloonsa.
function backBtn(fallback) {
  const prev = trail.slice(0, -1).reverse().find((h) => !/\/(new|edit)\b/.test(h) && h !== trail[trail.length - 1]);
  return `<a class="btn back noprint" href="${esc(prev || fallback)}">← Takaisin</a>`;
}
async function route(soft = false) {
  if (!ME) return;
  const { path, query } = parseHash();
  const here = '#' + path + (location.hash.includes('?') ? '?' + location.hash.split('?')[1] : '');
  if (trail[trail.length - 2] === here) trail.pop();
  else if (trail[trail.length - 1] !== here) trail.push(here);
  $('#sidebar')?.classList.remove('open');
  $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === '#' + path || (path !== '/' && ('#' + path).startsWith(a.dataset.nav) && a.dataset.nav !== '#/')));
  for (const [re, fn, live] of ROUTES) {
    const m = path.match(re);
    if (m) {
      currentRoute = { live: live || [], id: m[1] ? Number(m[1]) : null, run: () => fn(m[1] ? Number(m[1]) : null, query, true) };
      try { await fn(m[1] ? Number(m[1]) : null, query, soft); } catch (e) { showErr(e); if (!soft) main(`<div class="alert danger">${esc(e.message)}</div>`); }
      return;
    }
  }
  main('<h1>Sivua ei löytynyt</h1>');
}
window.addEventListener('hashchange', () => route());

// Reaaliaikaiset päivitykset
let refreshTimer = null;
function connectEvents() {
  if (es) es.close();
  es = new EventSource('api/events');
  // Virta katkeaa välillä (Firebase Hostingin 60 s raja). Uudelleenyhdistäessä
  // haetaan näkymä uudelleen, jotta katkon aikana tulleet muutokset eivät jää näkymättä.
  let opened = false;
  es.onopen = () => {
    if (opened && currentRoute && !$('#main [data-dirty]')) { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => currentRoute.run(), 250); }
    opened = true;
  };
  es.onmessage = (ev) => {
    const e = JSON.parse(ev.data);
    if (e.type === 'alarm_update') { onAlarmUpdate(e.alarm); if (currentRoute?.live.includes('alarm') && !$('#main [data-dirty]')) currentRoute.run(); return; }
    if (e.type === 'permit') refreshSosCtx();
    if (e.type === 'notification') {
      if (!(e.level === 'danger' && String(e.link).startsWith('#/alarms/'))) toast(e.title + (e.body ? ` – ${e.body}` : ''), e.level || 'info');
      setUnread((ME.unread || 0) + 1);
      return;
    }
    if (!currentRoute || !currentRoute.live.includes(e.type)) return;
    if ($('#main [data-dirty]')) return; // ei päivitetä kesken lomakkeen täytön
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => currentRoute.run(), 250);
  };
}
// Merkitse lomake muokatuksi, jotta reaaliaikainen päivitys ei pyyhi syötettä
document.addEventListener('input', (e) => { const f = e.target.closest('form'); if (f && !f.hasAttribute('data-nodirty')) f.setAttribute('data-dirty', ''); });

// ======================= Etusivu =======================
async function viewDashboard(_, query, soft) {
  // Operaattorin etusivu on tabletin lukituslista, insinöörin NET-lukituslistat
  if (isOperator()) return viewField(null, query, soft);
  if (isEngineer()) return viewNets(null, { status: 'draft', ...query }, soft);
  const d = await api('api/dashboard');
  const r = soft ? keepScroll : main;
  if (!isCustomer()) {
    const permits = await api('api/permits?status=open');
    return r(`<div class="topbar"><h1>Hei ${esc(ME.user.name.split(' ')[0])}</h1>
        ${isContractorAdmin() ? '<a class="btn primary" href="#/permits/new">+ Uusi työlupahakemus</a>' : ''}
        <a class="btn" href="#/hours">⏱ Kirjaa tunnit</a></div>
      ${pushPrompt()}
      ${d.expiring.length ? `<div class="alert warn"><b>Vanhenevat työluvat</b><ul>${d.expiring.map((p) => `<li><a href="#/permits/${p.id}">${esc(p.number)} ${esc(p.title)}</a> – ${fmt(p.valid_to)}</li>`).join('')}</ul></div>` : ''}
      <h2>${role() === 'worker' ? 'Omat työluvat' : 'Avoimet työluvat'}</h2>
      ${permitCards(permits) || '<p class="muted">Ei avoimia työlupia.</p>'}`);
  }
  const netCount = Object.fromEntries(d.nets.map((n) => [n.status, n.n]));
  const [nets, openPermits, expiringList] = [...await Promise.all([api('api/nets?status=open'), api('api/permits?status=open')]), d.expiring];
  r(`<div class="topbar"><h1>Tilannekuva</h1>
      ${isManager() ? '<a class="btn primary" href="#/permits/new">+ Uusi työlupa</a><a class="btn" href="#/nets/new">+ Uusi NET</a>' : ''}
      ${ME.org.display_token ? `<a class="btn" target="_blank" href="board.html?t=${esc(ME.org.display_token)}">📺 Valvomonäyttö</a>` : ''}</div>
    ${pushPrompt()}
    ${deptScope()}
    <div class="grid cols-4">
      <a class="stat ok" href="#/permits?status=approved"><div class="n">${d.approved}</div><div class="l">Voimassa olevat työluvat</div></a>
      <a class="stat ${d.waiting_net ? 'warn' : ''}" href="#/permits?status=waiting_net"><div class="n">${d.waiting_net}</div><div class="l">Odottaa NET-tilaa</div></a>
      <a class="stat info" href="#/permits?status=draft"><div class="n">${d.draft}</div><div class="l">Odottaa myöntämistä</div></a>
      <a class="stat ${expiringList.length ? 'danger' : ''}" href="#/permits?status=approved"><div class="n">${expiringList.length}</div><div class="l">Vanhenee pian / vanhentunut</div></a>
      <a class="stat ${netCount.isolating ? 'warn' : ''}" href="#/nets"><div class="n">${(netCount.isolating || 0) + (netCount.draft || 0)}</div><div class="l">NET lukitus kesken</div></a>
      <a class="stat ok" href="#/nets"><div class="n">${netCount.ready || 0}</div><div class="l">NET-tiloja voimassa</div></a>
      <a class="stat ${d.site_pending ? 'warn' : ''}" href="#/site-permits"><div class="n">${d.site_pending}</div><div class="l">Työmaalupahakemukset</div></a>
      <a class="stat ${d.hour_warnings ? 'danger' : ''}" href="#/hours"><div class="n">${d.hours_pending}</div><div class="l">Tuntikirjaukset kuitattavana${d.hour_warnings ? ` · ${d.hour_warnings} varoitusta` : ''}</div></a>
    </div>
    ${expiringList.length ? `<div class="alert danger" style="margin-top:1rem"><b>Työluvat, jotka vanhenevat pian tai ovat vanhentuneet ilman kuittausta</b><ul>${expiringList.map((p) => `<li><a href="#/permits/${p.id}">${esc(p.number)} ${esc(p.title)}</a> – voimassa ${fmt(p.valid_to)} asti ${new Date(p.valid_to) < new Date() ? tag('VANHENTUNUT', 'solid danger') : ''}${(p.workers || []).map((w) => ` · ${esc(w.name)} ${callLink(w.name, w.phone)}`).join('')}</li>`).join('')}</ul></div>` : ''}
    <h2>Avoimet työluvat</h2>
    ${permitCards(openPermits) || '<p class="muted">Ei avoimia työlupia.</p>'}
    <h2>Avoimet NET-tilat</h2>
    ${netTable(nets) || '<p class="muted">Ei avoimia NET-tiloja.</p>'}`);
}
function pushPrompt() {
  if (!('Notification' in window) || Notification.permission !== 'default' || localStorage.getItem('pushDismissed')) return '';
  setTimeout(() => {
    $('#pushYes')?.addEventListener('click', enablePush);
    $('#pushNo')?.addEventListener('click', () => { localStorage.setItem('pushDismissed', '1'); $('#pushAlert').remove(); });
  });
  return `<div class="alert info" id="pushAlert">Ota push-ilmoitukset käyttöön, niin saat tiedon NET-tilan purkupyynnöistä ja vanhenevista luvista myös sovelluksen ollessa kiinni.
    <div class="actions" style="margin-top:.5rem"><button class="btn small primary" id="pushYes">Ota käyttöön</button><button class="btn small ghost" id="pushNo">Ei nyt</button></div></div>`;
}

// ======================= Työluvat =======================
function permitStatusTag(p) {
  const [l, c] = PERMIT_STATUS[p.status] || [p.status, 'muted'];
  let extra = '';
  if (p.status === 'approved' && p.valid_to && new Date(p.valid_to) < new Date()) extra = ' ' + tag('Vanhentunut', 'solid danger');
  else if (p.status === 'approved' && p.valid_to && new Date(p.valid_to) - new Date() < (ME.org.settings?.expiryWarnMinutes || 120) * 60000) extra = ' ' + tag('Vanhenee pian', 'warn');
  return tag(l, c) + extra;
}
function permitCards(list) {
  if (!list.length) return '';
  return `<div class="card-list">${list.map((p) => {
    const expired = p.status === 'approved' && p.valid_to && new Date(p.valid_to) < new Date();
    return `<a class="pcard s-${p.status} ${expired ? 'expired' : ''}" href="#/permits/${p.id}">
      <div class="row1"><span>${permitIcons(p)}</span><span class="t">${esc(p.title)}</span>${permitStatusTag(p)}</div>
      <div class="small muted">${esc(p.number || '')} · ${esc(permitTypeLabel(p))}${p.work_number ? ` · työnro ${esc(p.work_number)}` : ''}${p.plant_name ? ` · ${esc(p.plant_name)}` : ''}${p.department_name ? ` · 🏷 ${esc(p.department_name)}` : ''}</div>
      <div class="small">${fmt(p.valid_from)} – ${fmt(p.valid_to)}${p.worker_names ? ` · 👷 ${esc(p.worker_names)}` : ''}</div>
      ${p.requires_net ? `<div class="small" style="margin-top:.3rem">NET: ${p.net_number ? `${esc(p.net_number)} ${tag(NET_STATUS[p.net_status]?.[0] || '', NET_STATUS[p.net_status]?.[1] || 'muted')}` : tag('NET-kaavake puuttuu', 'warn')}</div>` : ''}
    </a>`;
  }).join('')}</div>`;
}
async function viewPermits(_, query, soft) {
  const status = query.status ?? 'open';
  const qs = new URLSearchParams({ ...(status ? { status } : {}), ...(query.type ? { type: query.type } : {}), ...(query.q ? { q: query.q } : {}) });
  const list = await api('api/permits?' + qs);
  (soft ? keepScroll : main)(`<div class="topbar"><h1>${role() === 'worker' ? 'Omat työluvat' : 'Työluvat'}</h1>
      ${isCustomer() || isContractorAdmin() ? `<a class="btn primary" href="#/permits/new">+ ${isCustomer() ? 'Uusi työlupa' : 'Uusi hakemus'}</a>` : ''}</div>
    <form class="actions panel" id="filt" data-nodirty>
      <select name="status" style="width:auto">${[['open', 'Avoimet'], ['approved', 'Voimassa'], ['waiting_net', 'Odottaa NET-tilaa'], ['draft', 'Odottaa myöntämistä'], ['completed', 'Kuitattu valmiiksi'], ['cancelled', 'Perutut'], ['', 'Kaikki']].map(([v, l]) => `<option value="${v}" ${sel(v, status)}>${l}</option>`).join('')}</select>
      <select name="type" style="width:auto"><option value="">Kaikki luvat</option>${Object.entries(PERMIT_TYPES).filter(([k]) => k !== 'general').map(([k, l]) => `<option value="${k}" ${sel(k, query.type)}>${PERMIT_ICON[k]} Sisältää: ${l.replace('lupa', '')}</option>`).join('')}</select>
      <input name="q" placeholder="Hae otsikko, numero, työnumero" value="${esc(query.q || '')}" style="max-width:280px">
      <button class="btn">Hae</button>
    </form>
    ${deptScope()}
    ${permitCards(list) || '<p class="muted">Ei työlupia.</p>'}`);
  $('#filt').onsubmit = (e) => { e.preventDefault(); const f = formData(e.target); location.hash = '#/permits?' + new URLSearchParams(Object.entries(f).filter(([, v]) => v !== undefined)); };
  $$('#filt select').forEach((s) => (s.onchange = () => $('#filt').requestSubmit()));
}

async function viewPermitForm(id, query) {
  const editing = !!id;
  let p = editing ? await api(`api/permits/${id}`) : { type: 'general', checklist: { v: 2, f: PERMIT_ICON[query.type] && query.type !== 'general' ? { [`hr.${query.type}`]: true } : {} }, requires_net: 0, workers: [], valid_from: isoIn(0), valid_to: isoIn(8) };
  const v2 = isV2(p);
  const fv = (v2 && p.checklist?.v === 2 && p.checklist.f) || {};
  const customers = isCustomer() ? [] : await api('api/org/links');
  const [plants, nets, workersAll] = await Promise.all([
    api('api/plants'),
    isCustomer() ? api('api/nets?status=open') : Promise.resolve([]),
    isCustomer() ? api(`api/workers?from=${encodeURIComponent(p.valid_from || isoIn(0))}&to=${encodeURIComponent(p.valid_to || isoIn(8))}`) : api('api/users'),
  ]);
  const contractors = isCustomer() ? await api('api/org/links') : [];
  const workerIds = new Set((p.workers || []).map((w) => w.id));
  const workerList = isCustomer() ? workersAll : workersAll.filter((u) => u.active).map((u) => ({ ...u, org_name: ME.org.name, site_permit_ok: true }));
  if (!isCustomer() && !customers.length) return main(`<h1>Uusi työlupahakemus</h1><div class="alert warn">Yrityksesi ei ole liitetty yhteenkään tilaajaan. Lisää tilaajan liittymiskoodi <a href="#/settings">asetuksissa</a>.</div>`);
  const custId = p.org_id || customers[0]?.id;
  main(`<div class="topbar"><h1>${editing ? `Muokkaa ${p.status === 'template' ? 'pohjaa' : 'työlupaa'} ${esc(p.number || p.template_name || '')}` : isCustomer() ? 'Uusi työlupa' : 'Uusi työlupahakemus'}</h1></div>
  <form id="pf">
    <div class="panel">
      ${!isCustomer() ? `<div class="field"><label>Tilaaja</label><select name="customer_id" ${editing ? 'disabled' : ''}>${customers.map((c) => `<option value="${c.id}" ${sel(c.id, custId)}>${esc(c.name)}</option>`).join('')}</select></div>` : ''}
      <div class="grid cols-3">
        ${v2 ? '<input type="hidden" name="type" value="general"><div class="field"><label>Lupa</label><div class="hint" style="margin-top:.4rem">Työlupa. Erikoisluvat (tulityö, säiliö, sähkötyö…) lisätään alta kohdasta Korkean riskin työt.</div></div>'
          : `<div class="field"><label>Lupatyyppi</label><select name="type" id="ptype" disabled><option value="${p.type}">${PERMIT_ICON[p.type]} ${PERMIT_TYPES[p.type]} (vanha erillinen lupa)</option></select></div>`}
        <div class="field"><label>Työnumero</label><input name="work_number" value="${esc(p.work_number)}" placeholder="esim. WO-24017"><div class="hint">Tunnit kirjataan tälle työnumerolle</div></div>
        ${isCustomer() ? `<div class="field"><label>Työnsuorittaja</label><select name="contractor_id"><option value="">– oma henkilöstö –</option>${contractors.map((c) => `<option value="${c.id}" ${sel(c.id, p.contractor_id)}>${esc(c.name)}</option>`).join('')}</select></div>` : '<div></div>'}
      </div>
      <div class="field"><label>Työn otsikko</label><input name="title" required value="${esc(p.title)}"></div>
      <div class="field"><label>Työn kuvaus ja riskit</label><textarea name="description">${esc(p.description)}</textarea></div>
      <div class="grid cols-3">
        <div class="field"><label>Laitos</label><select name="plant_id" id="pplant"><option value="">–</option>${plants.filter((pl) => !custId || pl.org_id === custId || isCustomer()).map((pl) => `<option value="${pl.id}" ${sel(pl.id, p.plant_id)}>${esc(pl.name)}</option>`).join('')}</select></div>
        <div class="field"><label>Laite / positio</label><select name="equipment_id" id="peq"><option value="">–</option></select></div>
        <div class="field"><label>Työkohde / sijainti</label><input name="location" value="${esc(p.location)}"></div>
      </div>
      ${isCustomer() && depts().length ? `<div class="grid cols-3"><div class="field"><label>Osasto</label><select name="department_id" id="pdept">${deptOptions(p.department_id)}</select><div class="hint">Täyttyy laitteen osastosta</div></div></div>` : ''}
      ${p.status !== 'template' ? `<div class="grid cols-2">
        <div class="field"><label>Voimassa alkaen</label><input type="datetime-local" name="valid_from" id="vfrom" value="${toLocalInput(p.valid_from)}"></div>
        <div class="field"><label>Voimassa asti</label><input type="datetime-local" name="valid_to" id="vto" value="${toLocalInput(p.valid_to)}"></div>
      </div>` : `<div class="field"><label>Pohjan nimi</label><input name="template_name" value="${esc(p.template_name)}"></div>`}
    </div>
    <div class="panel">
      <h3>NET – nollaenergiatila</h3>
      <label class="check"><input type="checkbox" name="requires_net" id="reqnet" ${p.requires_net ? 'checked' : ''}> NET-tila vaaditaan (työlupaa ei voi myöntää ennen kuin NET on merkitty valmiiksi)</label>
      ${isCustomer() && p.status !== 'template' ? `<div class="field" id="netsel" style="margin-top:.5rem"><label>NET-kaavake</label><select name="net_id">
        <option value="">– valitse –</option><option value="new">+ Luo uusi NET-kaavake tälle työlle</option>
        ${nets.map((n) => `<option value="${n.id}" ${sel(n.id, p.net_id)}>${esc(n.number)} ${esc(n.title)} (${NET_STATUS[n.status][0]})</option>`).join('')}</select></div>` : '<p class="hint">Tilaaja liittää NET-kaavakkeen lupaan.</p>'}
    </div>
    ${v2 ? `<div id="pform">
      ${PF().base.sections.map((sec) => `<div class="panel fpanel" id="fs-${sec.key}">${formSectionEdit(sec, fv)}</div>`).join('')}
      ${Object.entries(PF().addons).map(([ak, a]) => `<div class="panel fpanel addon" data-addon="${ak}" ${fv[`hr.${ak}`] ? '' : 'hidden'}>
        <h2>${a.icon} ${esc(a.label)} <span class="muted small">lisäosa, käyttää työluvan tietoja</span></h2>
        ${a.sections.map((sec) => `<div class="fsub">${formSectionEdit(sec, fv)}</div>`).join('')}</div>`).join('')}
    </div>` : `<div class="panel"><h3>Tarkistuslista</h3><div class="checks" id="checklist"></div>
      <div class="field" style="margin-top:.6rem"><label>Lisätiedot / tulityövartija / mittaustulokset</label><input id="clnotes" value="${esc(p.checklist?.notes)}"></div></div>`}
    <div class="panel"><h3>Työntekijät</h3>
      ${ME.org.settings?.requireSitePermit !== false && isCustomer() ? '<p class="hint">Urakoitsijan työntekijällä on oltava voimassa oleva työmaalupa koko luvan ajalle.</p>' : ''}
      <div class="checks">${workerList.map((w) => `<label class="check"><input type="checkbox" data-multi="1" name="workers" value="${w.id}" ${workerIds.has(w.id) ? 'checked' : ''}>
        <span>${esc(w.name)} <span class="muted small">${esc(w.org_name || '')}</span> ${w.site_permit_ok ? '' : tag('ei työmaalupaa', 'danger')}</span></label>`).join('') || '<p class="muted">Ei työntekijöitä.</p>'}</div>
    </div>
    <div class="actions">
      <button class="btn primary big">${editing ? 'Tallenna' : isCustomer() ? 'Luo työlupa' : 'Lähetä hakemus'}</button>
      ${!editing && isCustomer() ? '<button type="button" class="btn big" id="asTpl">Tallenna pohjaksi</button>' : ''}
      <a class="btn big ghost" href="${editing ? `#/permits/${id}` : '#/permits'}">Peruuta</a>
    </div>
  </form>`);
  const renderChecklist = () => {
    if (v2) return;
    const t = $('#ptype').value;
    $('#checklist').innerHTML = Object.entries(CHECKLISTS[t]).map(([k, l]) => `<label class="check"><input type="checkbox" class="cl" value="${k}" ${p.checklist?.[k] ? 'checked' : ''}> ${esc(l)}</label>`).join('');
  };
  let eqs = [];
  const loadEq = async () => {
    const pid = $('#pplant').value;
    eqs = pid ? await api(`api/plants/${pid}/equipment`) : [];
    $('#peq').innerHTML = '<option value="">–</option>' + eqOptions(eqs, p.equipment_id);
  };
  // Laitteen valinta täyttää osaston (jos laitteelle on määritetty osasto)
  $('#peq').onchange = () => { const d = eqDept(eqs, $('#peq').value); if (d && $('#pdept')) $('#pdept').value = d; };
  const toggleNet = () => { const s = $('#netsel'); if (s) s.style.display = $('#reqnet').checked ? '' : 'none'; };
  $('#pplant').onchange = loadEq; $('#reqnet').onchange = toggleNet;
  // Korkean riskin työn rasti avaa lisäosan; riskiksi merkitty rivi avaa lisätietokentän
  $('#pform')?.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.addonToggle) { const box = $(`[data-addon="${t.dataset.addonToggle}"]`); box.hidden = !t.checked; if (t.checked) box.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    if (t.dataset.detailToggle) { const d = $(`[data-detail-for="${t.dataset.detailToggle}"]`); d.hidden = !t.checked; if (t.checked) d.focus(); }
    if (t.type === 'radio') {
      const n = $(`[data-note-for="${t.name}"]`); if (n) n.hidden = t.value !== n.dataset.noteOn;
      $$(`[data-show-if="${t.name}"]`).forEach((sec) => { sec.hidden = t.value !== sec.dataset.showVal; });
    }
  });
  $('#pform')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-quick]');
    if (!b) return;
    const sec = $(`[data-section="${b.dataset.quick}"]`);
    const names = new Set($$('input[type=radio]', sec).map((r) => r.name));
    names.forEach((n) => { if (!$(`input[name="${n}"]:checked`, sec)) { const r = $(`input[name="${n}"][value="${b.dataset.quickVal}"]`, sec); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); } });
  });
  renderChecklist(); loadEq(); toggleNet();
  const collect = async () => {
    const f = formData($('#pf'));
    if (v2) f.checklist = { v: 2, f: collectForm($('#pform')) };
    else { f.checklist = Object.fromEntries($$('.cl').map((c) => [c.value, c.checked])); f.checklist.notes = $('#clnotes').value; delete f.type; }
    f.workers = (f.workers || []).map(Number);
    if (!f.requires_net) f.net_id = '';
    if (f.net_id === 'new') {
      const n = await api('api/nets', { method: 'POST', body: { title: f.title || 'NET', plant_id: f.plant_id || null, equipment_id: f.equipment_id || null, department_id: f.department_id || null, description: f.description } });
      f.net_id = n.id;
      toast(`NET-kaavake ${n.number} luotu. Lisää siihen erotuskohdat.`, 'success');
    }
    return f;
  };
  $('#pf').onsubmit = async (e) => {
    e.preventDefault();
    const r = await act(async () => {
      const f = await collect();
      return editing ? api(`api/permits/${id}`, { method: 'PUT', body: f }) : api('api/permits', { method: 'POST', body: f });
    }, editing ? 'Tallennettu' : 'Työlupa luotu');
    if (r) { $('#pf').removeAttribute('data-dirty'); location.hash = r.status === 'template' ? '#/templates' : `#/permits/${r.id}`; }
  };
  $('#asTpl')?.addEventListener('click', async () => {
    const name = prompt('Pohjan nimi', $('[name=title]').value);
    if (!name) return;
    const r = await act(async () => { const f = await collect(); return api('api/permits', { method: 'POST', body: { ...f, as_template: true, template_name: name, net_id: '' } }); }, 'Pohja tallennettu');
    if (r) location.hash = '#/templates';
  });
}

/** Työluvan lomake ja lisäosat luettavana. Tulostuu samaan A4-tulosteeseen. */
function permitFormView(p, f) {
  return `<div class="panel pform-view"><h2>Työkohteen vaaranarviointi</h2><div class="fgrid">${PF().base.sections.map((sec) => formSectionShort(sec, f)).join('')}</div></div>
    ${addonDefs(p).map((a) => `<div class="panel pform-view addon-view"><h2>${a.icon} ${esc(a.label)}</h2><div class="fgrid">${a.sections.map((sec) => formSectionShort(sec, f)).join('')}</div></div>`).join('')}`;
}
/** Hätätilanteessa: tehtaan numerot, osoite ja luvan sijainti. Näkyy luvalla ja tulosteessa. */
const emergencyLine = (p) => (p.emergency?.numbers || [{ number: '112', label: 'Yleinen hätänumero' }]).map((n) => `${n.label ? n.label + ' ' : ''}${n.number}`).join(', ');
function emergencyPanel(p, fv) {
  const f = fv || {};
  const rows = [['Taso', f['info.level']], ['Pilari', f['info.pillar']], ['Lähin ovi', f['info.door']], ['Lähin palopainike', f['info.callpoint']]].filter(([, v]) => v);
  return `<div class="panel emergency"><h3>🆘 Hätätilanteessa</h3>
    <div class="em-calls">${(p.emergency?.numbers || []).map((n, i) => `<a class="btn ${i ? '' : 'danger solid'} big" href="${telHref(n.number)}">📞 ${esc(n.number)} <span class="small">${esc(n.label || '')}</span></a>`).join(' ')}</div>
    <dl class="kv">${p.emergency?.address ? `<dt>Osoite</dt><dd>${esc(p.emergency.address)}</dd>` : ''}${rows.map(([l, v]) => `<dt>${l}</dt><dd><b>${esc(v)}</b></dd>`).join('')}</dl>
    ${!rows.length ? '<p class="hint">Sijaintia (taso, pilari, lähin ovi) ei ole merkitty luvalle. Lisää se kohtaan Työkohteen tarkenteet.</p>' : ''}
    <button class="btn noprint" id="learnSafety">Tutustu turvallisuustietoihin</button></div>`;
}
/** Tulosteen kuittausrivit paperille (näkyy vain tulosteessa). */
function permitPrintSigns(p) {
  const line = '<span class="signline"></span>';
  return `<div class="panel printonly print-signs"><h3>Kuittaukset</h3><table class="ftable"><tbody>
    <tr><td>Työluvan antaja</td><td>${p.approved_by_name ? `${esc(p.approved_by_name)}, ${fmt(p.approved_at)}` : ''}</td><td>${line}</td></tr>
    ${p.workers.map((w) => `<tr><td>Työn suorittaja: lupa käyty läpi</td><td>${esc(w.name)}</td><td>${line}</td></tr>`).join('')}
    <tr><td>Työ valmis: työkohde siivottu ja testattu</td><td>${p.completed_by_name ? `${esc(p.completed_by_name)}, ${fmt(p.completed_at)}` : 'Pvm ja klo'}</td><td>${line}</td></tr>
  </tbody></table><p class="small">${esc(emergencyLine(p))}. Tulostettu ${fmt(new Date().toISOString())}.</p></div>`;
}

async function viewPermit(id, _, soft) {
  const p = await api(`api/permits/${id}`);
  const editable = ['draft', 'waiting_net', 'template'].includes(p.status) && (isManager() || (isContractorAdmin() && p.contractor_id === ME.org.id));
  const expired = p.status === 'approved' && new Date(p.valid_to) < new Date();
  const cl = CHECKLISTS[p.type];
  const fv = p.checklist?.v === 2 ? p.checklist.f || {} : null;
  (soft ? keepScroll : main)(`${backBtn('#/permits')}<div class="print-head printonly">${LOGO}<span>Työlupa ${esc(p.number || '')}</span></div>
    <div class="topbar"><h1>${permitIcons(p)} ${esc(p.number || p.template_name || '')} ${esc(p.title)}</h1>${permitStatusTag(p)}</div>
    ${expired ? `<div class="alert danger"><b>Työlupa on vanhentunut ${fmt(p.valid_to)} eikä lupaa ole suljettu.</b> ${p.can_close ? "Sulje lupa tai jatka voimassaoloa." : "Ilmoita työ valmiiksi tai pyydä jatkoa."}${p.workers.some((w) => w.phone) ? ` Soita työntekijälle: ${p.workers.filter((w) => w.phone).map((w) => `${esc(w.name)} ${callLink(w.name, w.phone)}`).join(', ')}` : ''}</div>` : ''}
    ${p.net?.status === 'release_requested' ? `<div class="alert danger"><b>⚠ Tilaaja on lähettänyt NET-tilan purkupyynnön.</b> Lopeta työt turvallisesti ja ilmoita työ valmiiksi.</div>` : ''}
    ${p.status === 'approved' && p.done_reported_at && p.can_close ? `<div class="alert info"><b>${esc(p.done_reported_by_name || '')} ilmoitti työn valmiiksi ${fmt(p.done_reported_at)}.</b> Tarkista työkohde ja sulje lupa.</div>` : ''}
    ${p.blockers.length ? `<div class="alert ${p.status === 'waiting_net' ? 'warn' : 'info'}"><b>${p.status === 'waiting_net' ? 'Työlupa odottaa NET-tilaa.' : 'Ennen myöntämistä:'}</b><ul>${p.blockers.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>` : ''}
    <div class="actions" style="margin-bottom:1rem">
      ${isManager() && ['draft', 'waiting_net'].includes(p.status) ? `<button class="btn ok big" id="approve" ${p.blockers.length ? 'disabled' : ''}>✔ Myönnä työlupa</button>` : ''}
      ${p.status === 'approved' && p.can_close ? '<button class="btn primary big" id="complete">✔ Sulje lupa: työ valmis</button>' : ''}
      ${p.status === 'approved' && !p.can_close ? `<button class="btn primary big" id="reportDone">${p.done_reported_at ? '✔ Ilmoitettu valmiiksi, ilmoita uudelleen' : '✔ Ilmoita työ valmiiksi'}</button>` : ''}
      ${isManager() && p.status === 'approved' ? '<button class="btn" id="extend">Jatka voimassaoloa</button>' : ''}
      ${editable ? `<a class="btn" href="#/permits/${id}/edit">Muokkaa</a>` : ''}
      ${isManager() && p.status !== 'template' ? '<button class="btn" id="tpl">Tallenna pohjaksi</button>' : ''}
      <button class="btn" onclick="print()">Tulosta</button>
      ${(isManager() || (editable && p.status !== 'template')) && !['completed', 'cancelled', 'template'].includes(p.status) ? '<button class="btn danger" id="cancel">Peru lupa</button>' : ''}
      ${isManager() && p.status === 'template' ? '<button class="btn danger" id="delTpl">Poista pohja</button>' : ''}
    </div>
    <div class="grid cols-2">
      <div class="panel"><h3>Tiedot</h3><dl class="kv">
        <dt>Lupa</dt><dd>${esc(permitTypeLabel(p))}</dd>
        <dt>Tilaaja</dt><dd>${esc(p.customer_name)}</dd>
        <dt>Työnsuorittaja</dt><dd>${esc(p.contractor_name || 'Oma henkilöstö')}</dd>
        <dt>Työnumero</dt><dd>${esc(p.work_number || '–')}${p.work_number && (isCustomer() || isContractorAdmin()) ? ` <span class="muted small">(${fmtH(p.hours_total)} h kirjattu)</span>` : ''}</dd>
        <dt>Laitos</dt><dd>${esc(p.plant_name || '–')}</dd>${p.department_name ? `<dt>Osasto</dt><dd>${esc(p.department_name)}</dd>` : ''}
        <dt>Laite</dt><dd>${p.equipment ? `<a href="#/equipment/${p.equipment.id}">${esc(p.equipment.position)} ${esc(p.equipment.name)}</a>` : '–'}</dd>
        <dt>Sijainti</dt><dd>${esc(p.location || '–')}</dd>
        <dt>Voimassa</dt><dd>${fmt(p.valid_from)} – ${fmt(p.valid_to)}</dd>
        <dt>Laatija</dt><dd>${esc(p.created_by_name || '–')} ${callLink(p.created_by_name, p.created_by_phone)}</dd>
        <dt>Myöntäjä</dt><dd>${p.approved_by_name ? `${esc(p.approved_by_name)}, ${fmt(p.approved_at)} ${callLink(p.approved_by_name, p.approved_by_phone)}` : '–'}</dd>
        ${p.done_reported_at && p.status === 'approved' ? `<dt>Ilmoitettu valmiiksi</dt><dd>${esc(p.done_reported_by_name || '')}, ${fmt(p.done_reported_at)}</dd>` : ''}
        <dt>Kuitattu valmiiksi</dt><dd>${p.completed_by_name ? `${esc(p.completed_by_name)}, ${fmt(p.completed_at)}` : '–'}</dd>
      </dl>${p.description ? `<h3>Kuvaus</h3><p style="white-space:pre-wrap">${esc(p.description)}</p>` : ''}</div>
      <div>
        ${p.status !== 'template' ? emergencyPanel(p, fv) : ''}
        <div class="panel"><h3>NET-tila</h3>${p.requires_net
    ? (p.net ? `<div class="net-banner ${p.net.status}">🔒 ${esc(NET_STATUS[p.net.status][0])}</div><a href="#/nets/${p.net.id}">${esc(p.net.number)} ${esc(p.net.title)}</a>` : '<div class="alert warn">NET vaaditaan, mutta kaavaketta ei ole vielä liitetty.</div>')
    : '<p class="muted">Työ ei vaadi NET-tilaa.</p>'}</div>
        <div class="panel"><h3>Työntekijät</h3>${p.workers.length ? `<ul>${p.workers.map((w) => `<li>${esc(w.name)} <span class="muted small">${esc(w.org_name)}</span> ${callLink(w.name, w.phone)}</li>`).join('')}</ul>` : '<p class="muted">Ei työntekijöitä.</p>'}</div>
        ${fv ? '' : `<div class="panel"><h3>Tarkistuslista</h3>${Object.entries(cl).map(([k, l]) => `<div>${p.checklist[k] ? '✅' : '⬜'} ${esc(l)}</div>`).join('')}${p.checklist.notes ? `<p class="small">${esc(p.checklist.notes)}</p>` : ''}</div>`}
      </div>
    </div>
    ${fv ? permitFormView(p, fv) : ''}
    ${permitPrintSigns(p)}`);
  const reload = () => viewPermit(id, {}, true);
  $('#approve')?.addEventListener('click', async () => { if (await act(() => api(`api/permits/${id}/approve`, { method: 'POST' }), 'Työlupa myönnetty')) reload(); });
  $('#reportDone')?.addEventListener('click', async () => { if (await confirm('Ilmoitetaanko työ valmiiksi? Luvan laatija, myöntäjä ja vuoromestari saavat ilmoituksen ja sulkevat luvan.') && await act(() => api(`api/permits/${id}/report-done`, { method: 'POST' }), 'Työ ilmoitettu valmiiksi')) reload(); });
  $('#complete')?.addEventListener('click', async () => { if (confirm('Kuitataanko työ valmiiksi? Työalue on siivottu ja työ on päättynyt.') && await act(() => api(`api/permits/${id}/complete`, { method: 'POST' }), 'Työ kuitattu valmiiksi')) reload(); });
  $('#cancel')?.addEventListener('click', async () => { if (confirm('Perutaanko työlupa?') && await act(() => api(`api/permits/${id}/cancel`, { method: 'POST' }), 'Työlupa peruttu')) reload(); });
  $('#delTpl')?.addEventListener('click', async () => { if (confirm('Poistetaanko pohja?') && await act(() => api(`api/permits/${id}`, { method: 'DELETE' }), 'Pohja poistettu')) location.hash = '#/templates'; });
  $('#learnSafety')?.addEventListener('click', () => openSos({ permitId: p.id, learn: true }));
  $('#tpl')?.addEventListener('click', async () => { const name = prompt('Pohjan nimi', p.title); if (name) await act(() => api(`api/permits/${id}/save-template`, { method: 'POST', body: { name } }), 'Pohja tallennettu'); });
  $('#extend')?.addEventListener('click', async () => {
    const h = prompt('Jatketaan voimassaoloa tunteina nykyisestä päättymisajasta', '4');
    if (!h || isNaN(h)) return;
    const to = new Date(new Date(p.valid_to).getTime() + Number(h) * 3600000).toISOString();
    if (await act(() => api(`api/permits/${id}/extend`, { method: 'POST', body: { valid_to: to } }), 'Voimassaoloa jatkettu')) reload();
  });
}

// ======================= NET =======================
function netTable(list) {
  if (!list.length) return '';
  return `<div class="panel table-wrap"><table><thead><tr><th>Numero</th><th>Otsikko</th><th>Positio</th><th>Laitos</th><th>Tila</th><th>Varmistettu</th><th>Avoimet luvat</th></tr></thead><tbody>
    ${list.map((n) => `<tr class="click" data-href="#/nets/${n.id}"><td class="nowrap">${esc(n.number || '')}</td><td>${esc(n.title)}</td><td class="nowrap mono">${esc(n.eq_position || '–')}</td><td>${esc(n.plant_name || '–')}</td>
      <td>${tag(...NET_STATUS[n.status])}${n.planned_start ? `<div class="small muted nowrap">🗓 ${esc(fmtPlan(n.planned_start, n.planned_end))}</div>` : ''}</td><td>${n.points_verified}/${n.points_total}</td><td>${n.open_permits}</td></tr>`).join('')}</tbody></table></div>`;
}
document.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-href]'); if (tr && !e.target.closest('a,button,input,select')) location.hash = tr.dataset.href; });

async function viewNets(_, query, soft) {
  const status = query.status ?? 'open';
  const list = await api('api/nets?status=' + encodeURIComponent(status));
  (soft ? keepScroll : main)(`<div class="topbar"><h1>${isPlanner() ? 'NET-lukituslistat' : 'NET-tilat'}</h1>
      ${isPlanner() ? '<a class="btn" href="#/net-library">📚 NET-kirjasto</a><a class="btn primary" href="#/nets/new">+ Uusi NET-lukituslista</a>' : ''}</div>
    <div class="tabs" style="max-width:760px">${[...(isPlanner() ? [['draft', 'Luonnokset']] : []), ['scheduled', 'Aikataulutetut'], ['open', 'Avoimet'], ['ready', 'Valmiit'], ['released', 'Puretut'], ['', 'Kaikki']].map(([v, l]) => `<a href="#/nets?status=${v}" class="${v === status ? 'on' : ''}">${l}</a>`).join('')}</div>
    ${status === 'draft' ? '<p class="muted small">Luonnokset eivät näy operaattorien tabletilla ennen kuin ne lähetetään kentälle tai aikataulutetaan.</p>' : ''}
    ${status === 'scheduled' ? '<p class="muted small">Aikataulutetut listat siirtyvät operaattorien tabletille automaattisesti ennen suunniteltua lukitusta. <a href="#/schedule">🗓 Avaa aikataulu</a></p>' : ''}
    ${deptScope()}
    ${netTable(list) || '<p class="muted">Ei NET-kaavakkeita.</p>'}`);
}
// ======================= NET-aikataulu =======================
// Päällekkäiset varaukset (palvelin: scheduleConflicts). Sama lukko = hälytys, sama positio/kohta = huomautus.
function conflictAlert(list) {
  if (!list?.length) return '';
  const hard = list.some((c) => c.same_lock);
  return `<div class="alert ${hard ? 'danger' : 'info'}"><b>⚠ Päällekkäinen varaus${list.length > 1 ? ` (${list.length})` : ''}</b>
    <ul>${list.map((c) => `<li><a href="#/nets/${c.id}">${esc(c.number || '')} ${esc(c.title || '')}</a> ${c.status ? tag(...NET_STATUS[c.status]) : ''}
      ${c.start ? `<span class="small">${esc(fmtPlan(c.start, c.end))}</span>` : ''}<br><span class="small">Sama: ${esc(c.reasons.join(', '))}</span></li>`).join('')}</ul>
    <div class="small">${hard ? 'Sama lukko ei voi olla kahdessa kohdassa yhtä aikaa: vaihda lukko tai aikataulu.' : 'Sama kohta voi olla lukittuna kahdessa NET-tilassa, mutta sovi lukitus- ja purkujärjestys.'}</div></div>`;
}
// Oletusalku: seuraava arkiaamu klo 7
function nextMorning() {
  const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(7, 0, 0, 0);
  while ([0, 6].includes(d.getDay())) d.setDate(d.getDate() + 1);
  return d.toISOString();
}
function schedulePanel(n, total) {
  if (!isPlanner() || ['template', 'released'].includes(n.status)) return '';
  const before = ['draft', 'scheduled'].includes(n.status);
  const start = n.planned_start || (before ? nextMorning() : null);
  const end = n.planned_end || (before && !n.planned_start ? new Date(new Date(start).getTime() + 8 * 3600000).toISOString() : null);
  return `<form class="panel sched-panel" id="schedf" data-nodirty><h3>🗓 Aikataulu</h3>
    ${before ? `<div class="field"><label>Lukitus alkaa</label><input type="datetime-local" name="planned_start" value="${toLocalInput(start)}" required></div>` : ''}
    <div class="field"><label>Suunniteltu purku${before ? ' (valinnainen)' : ''}</label><input type="datetime-local" name="planned_end" value="${toLocalInput(end)}"></div>
    <div class="hint">${before ? `Lista siirtyy operaattorien tabletille ${n.send_lead_minutes ? `${n.send_lead_minutes} min ennen alkua` : 'alkuhetkellä'}, ja operaattorit saavat ilmoituksen.` : 'Purkuajasta muistutetaan, jos NET-tila on vielä voimassa.'}</div>
    <div class="actions" style="margin-top:.6rem">
      ${n.status === 'draft' ? `<button class="btn primary" ${total ? '' : 'disabled title="Lisää ensin kohdat"'}>🗓 Aikatauluta</button>` : '<button class="btn primary">Tallenna aika</button>'}
      ${n.status === 'scheduled' ? '<button type="button" class="btn ghost" id="unsched">Peru aikataulutus</button>' : ''}</div></form>`;
}
function bindSchedulePanel(n, reload) {
  const f = $('#schedf');
  if (!f) return;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const r = await act(() => api(`api/nets/${n.id}/schedule`, { method: 'POST', body: formData(f) }));
    if (!r) return;
    toast(r.status === 'isolating' && n.status !== 'isolating' ? 'Alku on lähellä: lista lähetettiin kentälle heti' : r.status === 'scheduled' ? `Aikataulutettu: lähtee tabletille ${fmt(r.send_time)}` : 'Aika tallennettu', 'success');
    if (r.conflicts?.length) toast(`Huomaa päällekkäinen varaus: ${r.conflicts.map((c) => c.number).join(', ')}`, 'warning');
    reload();
  };
  $('#unsched')?.addEventListener('click', async () => {
    if (confirm('Perutaanko aikataulutus? Lista palaa luonnokseksi eikä lähde kentälle automaattisesti.') && await act(() => api(`api/nets/${n.id}/unschedule`, { method: 'POST' }), 'Aikataulutus peruttu')) reload();
  });
}
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, k) => { const x = new Date(d); x.setDate(x.getDate() + k); return x; };
async function viewSchedule(_, query, soft) {
  const mode = query.view || (isOperator() ? 'day' : 'week');
  const base = query.date ? new Date(query.date + 'T00:00') : new Date(new Date().setHours(0, 0, 0, 0));
  const from = mode === 'week' ? addDays(base, -((base.getDay() + 6) % 7)) : base; // viikko alkaa maanantaista
  const days = mode === 'week' ? 7 : 1;
  const to = addDays(from, days);
  const list = await api(`api/nets/schedule?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`);
  const now = new Date();
  const href = (o) => `#/schedule?${new URLSearchParams({ view: mode, date: ymd(base), ...o })}`;
  // Ilman suunniteltua purkua voimassa oleva NET näkyy tähän päivään asti, aikataulutettu vain alkupäivänään
  const effEnd = (n) => (n.end ? new Date(n.end) : n.status === 'scheduled' ? new Date(n.start) : new Date(Math.max(now, new Date(n.start))));
  const row = (n, day) => {
    const s = new Date(n.start), e = effEnd(n), dayEnd = addDays(day, 1);
    const cont = s < day, goesOn = n.end ? new Date(n.end) >= dayEnd : false;
    const time = `${cont ? '<span class="muted">jatkuu</span>' : fmtTime(n.start)}–${n.end ? (goesOn ? '<span class="muted">jatkuu</span>' : fmtTime(n.end)) : ''}`;
    return `<a class="sched-item st-${n.status}" href="#/nets/${n.id}">
      <div class="sched-time">${time}</div>
      <div class="sched-body"><div><b class="mono">${esc(n.number || '')}</b> ${esc(n.title)} ${tag(...NET_STATUS[n.status])}
        ${n.conflicts.length ? tag(`⚠ Päällekkäin: ${n.conflicts.map((c) => c.number).join(', ')}`, n.conflicts.some((c) => c.same_lock) ? 'danger' : 'info') : ''}</div>
        <div class="small muted">${n.eq_position ? `<span class="mono">${esc(n.eq_position)}</span> ${esc(n.eq_name || '')} · ` : ''}${esc(n.plant_name || '')}${n.department_name ? ` · ${esc(n.department_name)}` : ''} · ${n.points_verified}/${n.points_total} kohtaa
          ${n.status === 'scheduled' && n.send_time ? ` · 📟 tabletille ${sameDay(n.send_time, n.start) ? 'klo ' + fmtTime(n.send_time) : fmt(n.send_time)}` : ''}${!n.end && n.status !== 'scheduled' ? ' · ei suunniteltua purkua' : ''}</div></div></a>`;
  };
  const dayHtml = [...Array(days)].map((_, i) => {
    const day = addDays(from, i), dayEnd = addDays(day, 1);
    const items = list.filter((n) => new Date(n.start) < dayEnd && effEnd(n) >= day);
    const today = sameDay(day, now);
    return `<section class="sched-day ${today ? 'today' : ''}"><h3>${esc(day.toLocaleDateString('fi-FI', { weekday: 'long', day: 'numeric', month: 'numeric' }))} ${today ? tag('Tänään', 'info') : ''}
        <span class="muted small">${items.length ? `${items.length} NET` : ''}</span></h3>
      ${items.map((n) => row(n, day)).join('') || '<p class="muted small">Ei lukituksia.</p>'}</section>`;
  }).join('');
  const title = mode === 'week' ? `Viikko ${isoWeek(from)} · ${from.toLocaleDateString('fi-FI')} – ${addDays(to, -1).toLocaleDateString('fi-FI')}`
    : base.toLocaleDateString('fi-FI', { weekday: 'long', day: 'numeric', month: 'numeric', year: 'numeric' });
  (soft ? keepScroll : main)(`<div class="topbar"><h1>🗓 NET-aikataulu</h1>${isPlanner() ? '<a class="btn" href="#/nets?status=draft">Luonnokset</a><a class="btn primary" href="#/nets/new">+ Uusi NET-lukituslista</a>' : ''}</div>
    <div class="sched-bar">
      <div class="tabs" style="margin:0"><a href="${href({ view: 'day' })}" class="${mode === 'day' ? 'on' : ''}">Päivä</a><a href="${href({ view: 'week' })}" class="${mode === 'week' ? 'on' : ''}">Viikko</a></div>
      <div class="actions"><a class="btn" href="${href({ date: ymd(addDays(base, -days)) })}" title="Edellinen">←</a><a class="btn" href="${href({ date: ymd(new Date()) })}">Tänään</a>
        <a class="btn" href="${href({ date: ymd(addDays(base, days)) })}" title="Seuraava">→</a><input type="date" id="schedDate" value="${ymd(base)}" style="width:auto"></div>
      <b>${esc(title)}</b></div>
    ${deptScope()}
    <p class="muted small">Aikataulutetut ${tag('Aikataulutettu', 'violet')} listat siirtyvät operaattorien tabletille automaattisesti ennen alkua. Mukana myös kentällä olevat ja voimassa olevat NET-tilat.</p>
    <div class="sched ${mode}">${dayHtml}</div>`);
  $('#schedDate').onchange = (e) => { if (e.target.value) location.hash = href({ date: e.target.value }); };
}
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - new Date(Date.UTC(t.getUTCFullYear(), 0, 1))) / 86400000 + 1) / 7);
}
// NET-kirjaston kortti: aiempi lukituslista tai pohja kohtineen, uudelleenkäyttö yhdellä painalluksella
function libCard(n, open = false) {
  return `<details class="panel libcard" ${open ? 'open' : ''}><summary>
      <b>${esc(n.status === 'template' ? '🗂 Pohja' : n.number || '')}</b> ${esc(n.template_name || n.title)} ${tag(...NET_STATUS[n.status])}
      <div class="muted small">${n.eq_position ? `<span class="mono">${esc(n.eq_position)}</span> ${esc(n.eq_name || '')} · ` : ''}${esc(n.plant_name || '')}${n.plant_name ? ' · ' : ''}${n.points.length} kohtaa · ${esc(n.created_by_name || '')} ${fmtDate(n.created_at)}</div></summary>
    <ol class="libpoints">${n.points.map((p) => `<li>${esc(p.point)} <span class="muted small">${p.eq_position ? `${esc(p.eq_position)} · ` : ''}${esc(p.energy_type)} · ${esc(p.method)}</span>${p.manual_valve ? ' ' + tag('🖐 Käsiventtiili', 'info') : ''}</li>`).join('') || '<li class="muted">Ei kohtia</li>'}</ol>
    <div class="actions">${isPlanner() ? `<button class="btn primary small" data-reuse="${n.id}">♻ Käytä pohjana</button>` : ''}<a class="btn small" href="#/nets/${n.id}">Avaa</a></div></details>`;
}
// Positiokenttä: haku kaikista laitoksista, valinta asettaa equipment_id:n
function bindPositionSearch(input, onPick) {
  let timer, results = [];
  const list = document.getElementById(input.getAttribute('list'));
  const pick = () => {
    const v = input.value.trim().toLowerCase();
    onPick(results.find((e) => e.position.toLowerCase() === v) || null);
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      results = await api('api/equipment/search?q=' + encodeURIComponent(input.value.trim())).catch(() => []);
      list.innerHTML = results.map((e) => `<option value="${esc(e.position)}">${esc(e.name)} · ${esc(e.plant_name)}</option>`).join('');
      pick();
    }, 200);
  });
  input.addEventListener('change', pick);
}
function bindReuse(root, extra = () => ({})) {
  $$('[data-reuse]', root).forEach((b) => (b.onclick = async () => {
    const n = await act(() => api('api/nets', { method: 'POST', body: { ...extra(), copy_from: b.dataset.reuse } }), 'Uusi lukituslista luotu pohjasta – tarkista kohdat');
    if (n) { $('#main [data-dirty]')?.removeAttribute('data-dirty'); location.hash = `#/nets/${n.id}`; }
  }));
}
async function viewNetNew(_, query) {
  const [plants, templates] = await Promise.all([api('api/plants'), api('api/nets?status=templates')]);
  main(`<h1>Uusi NET-lukituslista</h1>
    <div class="grid cols-2">
      <div>
        <form class="panel" id="nf"><h3>1. Kohde</h3>
          <div class="field"><label>Positio (pääkohde)</label><input id="posq" list="poslist" autocomplete="off" placeholder="Kirjoita positionumero, esim. 310-P-101" value="${esc(query.position || '')}">
            <datalist id="poslist"></datalist><input type="hidden" name="equipment_id" id="poseq"><div class="hint" id="poshint">Positiolla näet, mitä lukituksia kohteeseen on tehty aiemmin.</div></div>
          <div class="field"><label>Otsikko</label><input name="title" required placeholder="esim. Syöttövesipumppu 1 laakerinvaihto"></div>
          <div class="field"><label>Laitos</label><select name="plant_id" id="plantSel"><option value="">–</option>${plants.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
          ${depts().length ? `<div class="field"><label>Osasto</label><select name="department_id" id="deptSel">${deptOptions('', '– laitteen mukaan / ei osastoa –')}</select></div>` : ''}
          <div class="field"><label>Kuvaus</label><textarea name="description"></textarea></div>
          <button class="btn primary">Luo tyhjä lista ja lisää kohdat</button></form>
        ${templates.length ? `<div class="panel"><h3>Toistuva työ? Käytä tallennettua pohjaa</h3><div class="actions">${templates.map((t) => `<button class="btn" data-tpl="${t.id}">🗂 ${esc(t.template_name || t.title)}</button>`).join('')}</div></div>` : ''}
      </div>
      <div id="hist"><div class="panel"><h3>2. Aiemmat lukitukset tälle positiolle</h3><p class="muted">Valitse positio, niin aiemmin tehdyt lukituslistat näkyvät tässä. Hyvän listan voi ottaa pohjaksi, eikä samaa työtä tarvitse tehdä uudelleen.</p></div></div>
    </div>`);
  const form = $('#nf');
  const body = (extra = {}) => { const b = formData(form); if (!b.equipment_id) delete b.equipment_id; if (!b.department_id) delete b.department_id; return { ...b, ...extra }; };
  const showHistory = async (eq) => {
    $('#poseq').value = eq ? eq.id : '';
    $('#poshint').textContent = eq ? `${eq.name} · ${eq.plant_name}` : 'Positiolla näet, mitä lukituksia kohteeseen on tehty aiemmin.';
    if (!eq) return;
    $('#plantSel').value = eq.plant_id;
    const nets = await api(`api/nets/library?equipment_id=${eq.id}`);
    $('#hist').innerHTML = `<div class="panel" style="margin-bottom:.6rem"><h3 style="margin:0">2. Aiemmat lukitukset: <span class="mono">${esc(eq.position)}</span> ${esc(eq.name)}</h3>
      <p class="muted small" style="margin:.3rem 0 0">${nets.length ? `${nets.length} lukituslistaa tälle positiolle tai sen alapositioille. <b>Käytä pohjana</b> kopioi kohdat järjestyksineen uuteen listaan (otsikko ja kuvaus lomakkeelta, jos täytetty).` : 'Tälle positiolle ei ole aiempia lukituslistoja.'}</p></div>
      ${nets.map((n, i) => libCard(n, i === 0)).join('')}`;
    bindReuse($('#hist'), () => body());
  };
  bindPositionSearch($('#posq'), showHistory);
  if (query.position) $('#posq').dispatchEvent(new Event('input'));
  form.onsubmit = async (e) => { e.preventDefault(); const n = await act(() => api('api/nets', { method: 'POST', body: body() })); if (n) { form.removeAttribute('data-dirty'); location.hash = `#/nets/${n.id}`; } };
  $$('[data-tpl]').forEach((b) => (b.onclick = async () => { const n = await act(() => api('api/nets', { method: 'POST', body: body({ template_id: b.dataset.tpl }) }), 'Lukituslista luotu pohjasta'); if (n) { form.removeAttribute('data-dirty'); location.hash = `#/nets/${n.id}`; } }));
}
// ======================= NET-kirjasto (insinöörin työpöytä) =======================
async function viewNetLibrary(_, query) {
  const plants = await api('api/plants');
  main(`<div class="topbar"><h1>📚 NET-kirjasto</h1>${isPlanner() ? '<a class="btn primary" href="#/nets/new">+ Uusi NET-lukituslista</a>' : ''}</div>
    <p class="muted">Kaikki aiemmin tehdyt lukituslistat ja pohjat. Hae positionumerolla (myös alapositiot), otsikolla tai erotuskohdalla ja käytä hyväksi todettua listaa pohjana.</p>
    <form class="panel actions" id="lf" data-nodirty>
      <input name="q" placeholder="Positio, otsikko tai erotuskohta, esim. 310-P-101 tai Q1" value="${esc(query.q || '')}" style="flex:2;min-width:220px">
      <select name="plant_id" style="flex:1;min-width:160px"><option value="">Kaikki laitokset</option>${plants.map((p) => `<option value="${p.id}" ${sel(p.id, query.plant_id)}>${esc(p.name)}</option>`).join('')}</select>
      <button class="btn primary">Hae</button></form>
    <div id="libres"><p class="muted">Haetaan…</p></div>`);
  const run = async () => {
    const f = formData($('#lf'));
    const nets = await api(`api/nets/library?q=${encodeURIComponent(f.q || '')}&plant_id=${encodeURIComponent(f.plant_id || '')}`);
    $('#libres').innerHTML = nets.length ? `<p class="muted small">${nets.length} lukituslistaa${nets.length === 100 ? ' (näytetään 100, tarkenna hakua)' : ''}</p>${nets.map((n) => libCard(n)).join('')}` : '<p class="muted">Ei osumia.</p>';
    bindReuse($('#libres'));
  };
  let t;
  $('#lf').oninput = () => { clearTimeout(t); t = setTimeout(run, 300); };
  $('#lf').onsubmit = (e) => { e.preventDefault(); run(); };
  run();
}
// Lukituspisteen tyypin valinta: ryhmä (Käyttö / Sähkö / Automaatio / Muu) → tyyppi pikanapeista → vain tyypin omat kentät
const posRadios = (name, opts, cur) => `<div class="seg">${opts.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}" ${v === (cur ?? '') ? 'checked' : ''}><span>${esc(l)}</span></label>`).join('')}</div>`;
function kindFieldsHtml(kind) {
  const k = NK().kinds[kind];
  if (!k) return '';
  const energy = (def) => `<div class="field"><label>Energiamuoto</label><select name="energy_type">${ENERGY.map((x) => `<option ${x === def ? 'selected' : ''}>${x}</option>`).join('')}</select></div>`;
  if (k.free) return `<div class="grid cols-2">${energy()}<div class="field"><label>Erotustapa</label><select name="method">${METHODS.map((x) => `<option>${x}</option>`).join('')}</select></div></div>
    <label class="check"><input type="checkbox" name="manual_valve"> 🖐 Operaattori ottaa kohteesta todistuskuvan</label>`;
  if (kind === 'kasiventtiili') return `<div class="grid cols-2">
      <div class="field"><label>Lukitaan asentoon</label>${posRadios('setting', [['auki', 'Auki'], ['kiinni', 'Kiinni']], 'kiinni')}</div>
      <div class="field"><label>Normaaliasento (palautus)</label>${posRadios('normal_pos', [['auki', 'Auki'], ['kiinni', 'Kiinni']], 'auki')}</div>
      ${energy(k.energy)}</div>
    <label class="check"><input type="checkbox" name="manual_valve" checked> 🖐 Operaattori ottaa venttiilistä todistuskuvan</label>`;
  if (kind === 'automaatio') return `<div class="field"><label>Toimenpiteet</label><div class="seg multi">${Object.entries(NK().measures).map(([v, l]) => `<label><input type="checkbox" name="measures" data-multi="1" value="${v}"><span>${esc(l)}</span></label>`).join('')}</div></div>
    <div class="grid cols-2"><div class="field"><label>Lukitaan asentoon (venttiili)</label>${posRadios('setting', [['', 'Ei asentoa'], ['auki', 'Auki'], ['kiinni', 'Kiinni']], '')}</div>${energy(k.energy)}</div>`;
  return `<p class="muted small">Erotus: <b>${esc(k.target)}</b> · energia ${esc(k.energy)}. Operaattori kuittaa: ${esc(k.checks.join(', '))}.</p>`;
}
function bindKindPicker(form) {
  const kinds = Object.entries(NK().kinds);
  const pickKind = (kind) => {
    $('#ptKind', form).value = kind;
    $$('#ptKinds button', form).forEach((b) => b.classList.toggle('on', b.dataset.k === kind));
    $('#ptFields', form).innerHTML = kindFieldsHtml(kind);
  };
  const pickGroup = (g, kind) => {
    $$('#ptGroup button', form).forEach((b) => b.classList.toggle('on', b.dataset.g === g));
    const list = kinds.filter(([, k]) => k.group === g);
    $('#ptKinds', form).innerHTML = list.length > 1 ? list.map(([key, k]) => `<button type="button" class="btn" data-k="${key}">${esc(k.label)}</button>`).join('') : '';
    $$('#ptKinds button', form).forEach((b) => (b.onclick = () => pickKind(b.dataset.k)));
    pickKind(kind && NK().kinds[kind]?.group === g ? kind : list[0]?.[0] || '');
  };
  $$('#ptGroup button', form).forEach((b) => (b.onclick = () => pickGroup(b.dataset.g)));
  const last = sessionStorage.getItem('ptLastKind');
  pickGroup(NK().kinds[last]?.group || 'kaytto', last);
}
async function viewNet(id, _, soft) {
  const n = await api(`api/nets/${id}`);
  const canField = isCustomer();
  const canEdit = isPlanner() && ['draft', 'scheduled', 'isolating', 'template'].includes(n.status);
  const releasing = ['ready', 'release_requested', 'releasing'].includes(n.status);
  const total = n.points.length, verified = n.points.filter((p) => p.status === 'verified').length;
  const isolatedOrMore = n.points.filter((p) => p.status !== 'pending').length;
  const eqs = canEdit && n.plant_id ? await api(`api/plants/${n.plant_id}/equipment`) : [];
  const plantFiles = canField && n.plant_id ? await api(`api/files?plant_id=${n.plant_id}`) : [];
  const pointActions = (pt) => {
    if (!canField || n.status === 'template') return '';
    // Luonnosta ei lukita: lista lähetetään ensin kentälle
    if (n.status === 'isolating') {
      if (pt.status === 'pending') return `<input class="lockno" data-pid="${pt.id}" placeholder="${NFC_SUPPORTED ? '📶 tai nro' : 'Lukon nro'}" value="${esc(pt.lock_no)}" style="width:110px"><button class="btn big primary" data-act="isolate" data-pid="${pt.id}">🔒 Lukitse</button>`;
      if (pt.status === 'isolated') return `<button class="btn big ok" data-act="verify" data-pid="${pt.id}">✔ Varmista 0-energia</button><button class="btn small ghost" data-act="undo" data-pid="${pt.id}">Peru</button>`;
      if (pt.status === 'verified') return `<button class="btn small ghost" data-act="undo" data-pid="${pt.id}">Peru</button>`;
    }
    if (releasing && pt.status !== 'removed') return `<button class="btn big" data-act="remove" data-pid="${pt.id}" ${n.release_blockers.length ? 'disabled title="Työt on kuitattava valmiiksi ensin"' : ''}>🔓 Poista lukitus</button>`;
    return '';
  };
  (soft ? keepScroll : main)(`${backBtn('#/nets')}<div class="topbar"><h1>🔒 ${esc(n.number || n.template_name || '')} ${esc(n.title)}</h1></div>
    <div class="net-banner ${n.status}">${esc(NET_STATUS[n.status][0])}
      <div style="flex:1"><div class="progress"><div style="width:${total ? Math.round(((n.status === 'released' || n.status === 'releasing' ? n.points.filter((p) => p.status === 'removed').length : verified) / total) * 100) : 0}%"></div></div></div>
      <span class="small">${n.status === 'releasing' || n.status === 'released' ? `${n.points.filter((p) => p.status === 'removed').length}/${total} poistettu` : `${verified}/${total} varmistettu`}</span></div>
    ${n.status === 'draft' ? `<div class="alert info">Luonnos – lista ei vielä näy operaattorien tabletilla. ${isPlanner() ? 'Kun kohdat ovat oikeassa lukitusjärjestyksessä, lähetä lista kentälle heti tai aikatauluta lukitus.' : ''}</div>` : ''}
    ${n.status === 'scheduled' ? `<div class="alert info">🗓 <b>Aikataulutettu:</b> lukitus ${esc(fmtPlan(n.planned_start, n.planned_end))}. Lista siirtyy operaattorien tabletille automaattisesti ${fmt(n.send_time)}${n.send_lead_minutes ? ` (${n.send_lead_minutes} min ennen alkua)` : ''} ja operaattorit saavat ilmoituksen.
      <div class="small muted">${esc(n.scheduled_by_name || '')}${n.scheduled_at ? `, ${fmt(n.scheduled_at)}` : ''}</div></div>` : ''}
    ${conflictAlert(n.conflicts)}
    ${n.sent_at && ['isolating'].includes(n.status) ? `<div class="alert warn">📟 Lähetetty kentälle lukittavaksi: ${esc(n.sent_by_name || '')}, ${fmt(n.sent_at)}. Operaattori kuittaa kohdat tabletilla annetussa järjestyksessä.</div>` : ''}
    ${n.status === 'release_requested' ? `<div class="alert danger"><b>Purkupyyntö:</b> ${esc(n.release_reason)}<br><span class="small">${esc(n.release_requested_by_name)}, ${fmt(n.release_requested_at)}</span></div>` : ''}
    ${releasing && n.release_blockers.length ? `<div class="alert warn"><b>NET-tilaa ei voi purkaa ennen kuin työt on kuitattu valmiiksi:</b><ul>${n.release_blockers.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>` : ''}
    <div class="actions" style="margin-bottom:1rem">
      ${isPlanner() && n.status === 'draft' ? `<button class="btn primary big" id="send" ${total ? '' : 'disabled'}>📟 Lähetä kentälle lukittavaksi</button>` : ''}
      ${isPlanner() && n.status === 'scheduled' ? `<button class="btn big" id="send">📟 Lähetä kentälle nyt</button>` : ''}
      ${canField && ['isolating', 'release_requested', 'releasing'].includes(n.status) ? `<a class="btn big" href="#/field/${n.id}">📟 Avaa kenttänäkymässä</a>` : ''}
      ${canField && n.status === 'isolating' ? `<button class="btn ok big" id="ready" ${total && verified === total ? '' : 'disabled'}>✔ Merkitse NET-tila valmiiksi</button>` : ''}
      ${isManager() && n.status === 'ready' ? '<button class="btn danger big" id="relreq">📣 Lähetä purkupyyntö</button>' : ''}
      ${isManager() && n.status === 'release_requested' ? '<button class="btn" id="relcancel">Peru purkupyyntö</button>' : ''}
      ${isPlanner() && n.status !== 'template' ? '<button class="btn" id="tpl">Tallenna pohjaksi</button>' : ''}
      <a class="btn" href="#/nets/${n.id}/lomake">📄 Lomakenäkymä / tulosta</a>
      ${isPlanner() && ['draft', 'scheduled', 'template'].includes(n.status) ? '<button class="btn danger" id="del">Poista</button>' : ''}
    </div>
    <div class="grid cols-21">
      <div>
        <h2>Erotuskohdat – lukitusjärjestys</h2>
        ${total ? `<div class="tabs grp-filter" id="grpFilter">${[['', 'Kaikki'], ...NK().groups.map((g) => [g.key, g.label])]
          .map(([k, l]) => { const c = k ? n.points.filter((p) => groupOf(p) === k).length : total; return k && !c ? '' : `<button type="button" data-grp="${k}" class="${(sessionStorage.getItem('netGrp') || '') === k ? 'on' : ''}">${esc(l)} <span class="muted">${c}</span></button>`; }).join('')}</div>` : ''}
        ${n.points.some((p) => p.manual_valve) ? `<p class="muted small">🖐 Käsiventtiileistä otetaan todistuskuva: ${n.photo_policy === 'required' ? '<b>pakollinen</b>' : '<b>vahva suositus</b>'} (pääkäyttäjän asetus).</p>` : ''}
        <div class="points" id="pointList">${n.points.map((pt, i) => `<div class="point st-${pt.status}" data-g="${groupOf(pt)}">
          <div class="no">${i + 1}</div>
          <div><div class="what">${pt.lock_no ? `<span class="lockbig" title="Lukon tunnus: ${esc(POINT_STATUS[pt.status][0])}">🔒 ${esc(pt.lock_no)}</span>` : ''}${esc(pt.point)}</div>
            <div class="meta">${kindTag(pt)} <b class="target">${esc(pointTarget(pt))}</b></div>
            <div class="meta">${pt.eq_position ? `${esc(pt.eq_position)} ${esc(pt.eq_name)} · ` : ''}${esc(pt.energy_type)}${kindOf(pt) && !kindOf(pt).free ? '' : ` · ${esc(pt.method)}`}${lockLabel(pt)}
              ${pt.manual_valve ? tag('🖐 Käsiventtiili', 'info') : ''} ${pt.photo_skipped ? tag('Kuitattu ilman todistuskuvaa', 'danger') : ''}</div>
            <div class="meta">${tag(...POINT_STATUS[pt.status])}
              ${pt.isolated_at ? ` 🔒 ${esc(pt.isolated_by_name)} ${fmt(pt.isolated_at)}` : ''}${pt.verified_at ? ` · ✔ ${esc(pt.verified_by_name)} ${fmt(pt.verified_at)}` : ''}${pt.removed_at ? ` · 🔓 ${esc(pt.removed_by_name)} ${fmt(pt.removed_at)}` : ''}</div>
            ${pt.note ? `<div class="meta">📝 ${esc(pt.note)}</div>` : ''}
            ${pt.photos.length ? `<div class="thumbs">${pt.photos.map((f) => `<a href="api/files/${f.id}/raw" target="_blank" rel="noopener" title="${esc(f.uploader || '')} ${fmt(f.created_at)}"><img src="api/files/${f.id}/raw" loading="lazy" alt="Todistuskuva"></a>`).join('')}</div>` : ''}</div>
          <div class="acts">${pointActions(pt)}${canEdit && (pt.status === 'pending' || n.status === 'template') ? `
            <label class="check small" title="Käsiventtiili: todistuskuva"><input type="checkbox" data-mv="${pt.id}" ${pt.manual_valve ? 'checked' : ''}>🖐</label>
            <button class="btn small ghost" data-move="${pt.id}" data-dir="-1" title="Siirrä ylös" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button class="btn small ghost" data-move="${pt.id}" data-dir="1" title="Siirrä alas" ${i === n.points.length - 1 ? 'disabled' : ''}>↓</button>
            <button class="btn small danger" data-del="${pt.id}" title="Poista kohta">✕</button>` : ''}</div>
        </div>`).join('') || '<p class="muted">Ei erotuskohtia. Lisää kohdat alla.</p>'}</div>
        ${canEdit ? `<form class="panel" id="ptf" style="margin-top:1rem"><h3>Lisää lukituspiste</h3>
          <div class="tabs" id="ptGroup">${NK().groups.map((g) => `<button type="button" data-g="${g.key}" title="${esc(g.hint)}">${esc(g.label)}</button>`).join('')}</div>
          <div class="kind-btns" id="ptKinds"></div>
          <input type="hidden" name="kind" id="ptKind">
          <div id="ptFields"></div>
          <div class="grid cols-2">
            <div class="field"><label>Positio / konepaikka</label><select name="equipment_id" id="pteq"><option value="">–</option>${eqOptions(eqs, '', (e) => `data-energy="${esc(e.energy_sources)}"`)}</select><div class="hint" id="eqhint"></div></div>
            <div class="field"><label>Erotuskohdan nimi (valinnainen)</label><input name="point" placeholder="esim. Moottorilähtö M1, kytkin Q1"></div>
            <div class="field"><label>Lukon numero (valinnainen)</label><input name="lock_no" placeholder="Operaattori lukee yleensä tagista"></div>
            <div class="field"><label>Lisätietoja</label><input name="note"></div>
          </div>
          <button class="btn primary" style="margin-top:.6rem">+ Lisää kohta</button></form>` : ''}
      </div>
      <div>
        ${schedulePanel(n, total)}
        <div class="panel"><h3>Tiedot</h3><dl class="kv">
          <dt>Positio</dt><dd>${n.eq_position ? `<span class="mono">${esc(n.eq_position)}</span> ${esc(n.eq_name)}` : '–'}</dd>
          <dt>Laitos</dt><dd>${esc(n.plant_name || '–')}</dd>
          ${depts().length ? `<dt>Osasto</dt><dd>${canEdit ? `<select id="netDept" style="max-width:220px">${deptOptions(n.department_id)}</select>` : esc(n.department_name || '–')}</dd>` : ''}<dt>Laatija</dt><dd>${esc(n.created_by_name || '–')}</dd>
          ${n.planned_start || n.planned_end ? `<dt>Suunniteltu</dt><dd>🗓 ${esc(fmtPlan(n.planned_start || n.sent_at, n.planned_end))}</dd>` : ''}
          <dt>Kentälle</dt><dd>${n.sent_at ? `${esc(n.sent_by_name || 'aikataulun mukaan')}, ${fmt(n.sent_at)}` : '–'}</dd>
          <dt>Valmis</dt><dd>${n.ready_at ? `${esc(n.ready_by_name)}, ${fmt(n.ready_at)}` : '–'}</dd>
          <dt>Purettu</dt><dd>${n.released_at ? `${esc(n.released_by_name)}, ${fmt(n.released_at)}` : '–'}</dd></dl>
          ${n.description ? `<p style="white-space:pre-wrap">${esc(n.description)}</p>` : ''}</div>
        <div class="panel"><h3>Liitetyt työluvat</h3>${n.permits.length ? n.permits.map((p) => `<div><a href="#/permits/${p.id}">${PERMIT_ICON[p.type]} ${esc(p.number)} ${esc(p.title)}</a> ${tag(...PERMIT_STATUS[p.status])}</div>`).join('') : '<p class="muted">Ei liitettyjä työlupia.</p>'}</div>
        <div class="panel"><h3>PI-kaaviot ja liitteet</h3>
          <div class="gallery">${n.files.map((f) => fileTile(f, canField ? `<button class="btn small ghost" data-unfile="${f.id}">Irrota</button>` : '')).join('') || '<p class="muted">Ei liitteitä.</p>'}</div>
          ${canField && n.status !== 'released' ? `<div style="margin-top:.8rem">
            ${plantFiles.length ? `<div class="field"><label>Liitä laitoksen tiedosto</label><select id="attachSel"><option value="">– valitse –</option>${plantFiles.filter((f) => !n.files.some((x) => x.id === f.id)).map((f) => `<option value="${f.id}">${esc(f.folder)} / ${esc(f.original_name)}</option>`).join('')}</select></div>` : ''}
            <label class="btn small">⬆ Lataa uusi PI-kaavio<input type="file" id="upPi" accept="image/*,application/pdf,.dwg,.dxf" hidden multiple></label></div>` : ''}
        </div>
      </div>
    </div>`);
  const reload = () => viewNet(id, {}, true);
  $('#netDept')?.addEventListener('change', async (e) => { if (await act(() => api(`api/nets/${id}`, { method: 'PUT', body: { department_id: e.target.value || null } }), 'Osasto tallennettu')) reload(); });
  const pointAct = async (pid, action) => {
    const body = {};
    if (action === 'isolate') {
      const ln = $(`.lockno[data-pid="${pid}"]`)?.value.trim();
      if (ln) body.lock_no = ln;
      else {
        // Lukitse-painike pyytää lukon avaimen NFC-tagia (tai numeroa käsin)
        const pt = n.points.find((p) => p.id === Number(pid));
        const lk = await askLock({ title: `Lukitse: ${pt?.point || ''}`, pointId: pid, required: n.lock_policy !== 'optional' });
        if (!lk) return;
        Object.assign(body, lk);
      }
    }
    if (action === 'remove' && !confirm('Poistetaanko lukitus? Varmista, että kaikki ovat poistuneet työkohteesta.')) return;
    if (await act(() => api(`api/nets/${id}/points/${pid}/${action}`, { method: 'POST', body }))) reload();
  };
  $$('[data-act]').forEach((b) => (b.onclick = () => pointAct(b.dataset.pid, b.dataset.act)));
  $$('[data-del]').forEach((b) => (b.onclick = async () => { if (await act(() => api(`api/nets/${id}/points/${b.dataset.del}`, { method: 'DELETE' }))) reload(); }));
  $$('[data-move]').forEach((b) => (b.onclick = async () => { if (await act(() => api(`api/nets/${id}/points/${b.dataset.move}/move`, { method: 'POST', body: { dir: Number(b.dataset.dir) } }))) reload(); }));
  $$('[data-mv]').forEach((c) => (c.onchange = async () => { if (await act(() => api(`api/nets/${id}/points/${c.dataset.mv}`, { method: 'PUT', body: { manual_valve: c.checked } }))) reload(); }));
  // Ryhmäsuodatin (Käyttö / Sähkö / Automaatio): järjestysnumerot säilyvät, muut kohdat piilotetaan
  const applyGrp = () => { const g = sessionStorage.getItem('netGrp') || ''; $$('#pointList .point').forEach((el) => (el.hidden = !!g && el.dataset.g !== g)); };
  $$('#grpFilter [data-grp]').forEach((b) => (b.onclick = () => { sessionStorage.setItem('netGrp', b.dataset.grp); $$('#grpFilter [data-grp]').forEach((x) => x.classList.toggle('on', x === b)); applyGrp(); }));
  applyGrp();
  if ($('#ptf')) bindKindPicker($('#ptf'));
  $('#send')?.addEventListener('click', async () => { if (confirm('Lähetetäänkö lukituslista kentälle? Operaattorit saavat ilmoituksen ja lista näkyy tabletilla.') && await act(() => api(`api/nets/${id}/send`, { method: 'POST' }), 'Lähetetty kentälle')) reload(); });
  bindSchedulePanel(n, reload);
  $$('[data-unfile]').forEach((b) => (b.onclick = async (e) => { e.preventDefault(); if (await act(() => api(`api/nets/${id}/files/${b.dataset.unfile}`, { method: 'DELETE' }))) reload(); }));
  $('#pteq')?.addEventListener('change', (e) => { $('#eqhint').textContent = e.target.selectedOptions[0]?.dataset.energy ? 'Energialähteet: ' + e.target.selectedOptions[0].dataset.energy : ''; });
  $('#ptf')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!$('#ptKind').value) return toast('Valitse lukituspisteen tyyppi', 'danger');
    if (await act(() => api(`api/nets/${id}/points`, { method: 'POST', body: formData(e.target) }), 'Kohta lisätty')) { e.target.removeAttribute('data-dirty'); sessionStorage.setItem('ptLastKind', $('#ptKind').value); reload(); }
  });
  $('#ready')?.addEventListener('click', async () => { if (confirm('Merkitäänkö NET-tila valmiiksi? Kaikki kohdat on lukittu ja nollaenergia varmistettu.') && await act(() => api(`api/nets/${id}/ready`, { method: 'POST' }), 'NET-tila valmis')) reload(); });
  $('#relreq')?.addEventListener('click', async () => { const reason = prompt('Purkupyynnön syy (lähetetään push-ilmoituksena työntekijöille)'); if (reason && await act(() => api(`api/nets/${id}/release-request`, { method: 'POST', body: { reason } }), 'Purkupyyntö lähetetty')) reload(); });
  $('#relcancel')?.addEventListener('click', async () => { if (await act(() => api(`api/nets/${id}/release-cancel`, { method: 'POST' }))) reload(); });
  $('#tpl')?.addEventListener('click', async () => { const name = prompt('Pohjan nimi', n.title); if (name) await act(() => api(`api/nets/${id}/save-template`, { method: 'POST', body: { name } }), 'Pohja tallennettu'); });
  $('#del')?.addEventListener('click', async () => { if (confirm('Poistetaanko?') && await act(() => api(`api/nets/${id}`, { method: 'DELETE' }), 'Poistettu')) location.hash = n.status === 'template' ? '#/templates' : '#/nets'; });
  $('#attachSel')?.addEventListener('change', async (e) => { if (e.target.value && await act(() => api(`api/nets/${id}/files`, { method: 'POST', body: { file_id: e.target.value } }), 'Liitetty')) reload(); });
  $('#upPi')?.addEventListener('change', async (e) => {
    const fd = new FormData(); [...e.target.files].forEach((f) => fd.append('files', f));
    fd.append('folder', 'PI-kaaviot'); if (n.plant_id) fd.append('plant_id', n.plant_id);
    const up = await act(() => api('api/files', { method: 'POST', form: fd }));
    if (up) { for (const f of up) await api(`api/nets/${id}/files`, { method: 'POST', body: { file_id: f.id } }); toast('PI-kaavio liitetty', 'success'); reload(); }
  });
}
// ======================= NET-lomake paperilomakkeen näköisenä (näyttö + tulostus vaakatasossa) =======================
// Sarakkeet kuten paperisessa NET-lomakkeessa. Merkit: ○ = suunniteltu, ✔ = tehty, ● = käsiventtiilin normaaliasento.
const SHEET_COLS = [
  ['Käyttö', 'Turvakytkin', [['0', 'turvakytkin'], ['Lukittu', 'turvakytkin']]],
  ['Käyttö', 'Vahinkok. estokytkin', [['0', 'estokytkin'], ['Lukittu', 'estokytkin']]],
  ['Käyttö', 'Käsiventtiili', [['Auki', 'kasiventtiili', (p) => p.setting === 'auki'], ['Lukittu', 'kasiventtiili'], ['Kiinni', 'kasiventtiili', (p) => p.setting === 'kiinni']]],
  ['Käyttö', 'Käsiventtiili normaalisti', [['Auki', 'kasiventtiili', (p) => p.normal_pos === 'auki', 'info'], ['Kiinni', 'kasiventtiili', (p) => p.normal_pos === 'kiinni', 'info']]],
  ['Sähkö', 'Pääkytkin', [['0 / Lukittu', 'paakytkin'], ['Palautettu', 'paakytkin', null, 'restore']]],
  ['Sähkö', 'Katkaisija', [['Auki / Erotettu', 'katkaisija'], ['Palautettu', 'katkaisija', null, 'restore']]],
  ['Sähkö', 'Sulakkeet / Erotin', [['Irti', 'sulakkeet'], ['Palautettu', 'sulakkeet', null, 'restore']]],
  ['Sähkö', 'Johtimet / Kaapelit', [['Irti', 'johtimet'], ['Kytketty', 'johtimet', null, 'restore']]],
  ['Automaatio', 'Automaattiventtiili tai muu laite', [
    ['Liitin irrotettava', 'automaatio', (p) => p.measures.includes('liitin')], ['Mek. lukittu', 'automaatio', (p) => p.measures.includes('mek')],
    ['Paine irtikytketty', 'automaatio', (p) => p.measures.includes('paine')], ['Pakko-ohjaus', 'automaatio', (p) => p.measures.includes('pakko')],
    ['Auki', 'automaatio', (p) => p.setting === 'auki'], ['Kiinni', 'automaatio', (p) => p.setting === 'kiinni']]],
];
const shortName = (n) => (n ? n.trim().split(/\s+/).map((w, i) => (i ? w[0] + '.' : w)).join(' ') : '');
const fmtShort = (iso) => (iso ? new Date(iso).toLocaleString('fi-FI', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const signCell = (name, iso) => (iso ? `<span class="sign">${esc(shortName(name))}<br>${esc(fmtShort(iso))}</span>` : '');
function sheetMark(p, [, kind, test, type]) {
  if (p.kind !== kind || (test && !test(p))) return '';
  if (type === 'info') return '<span class="mk info" title="Normaaliasento">●</span>';
  if (type === 'restore') return p.status === 'removed' ? '<span class="mk ok" title="Palautettu">✔</span>' : '<span class="mk" title="Palautetaan purettaessa">○</span>';
  return p.status === 'pending' ? '<span class="mk" title="Suunniteltu">○</span>' : '<span class="mk ok" title="Tehty">✔</span>';
}
async function viewNetSheet(id, _, soft) {
  const n = await api(`api/nets/${id}`);
  const groups = [];
  for (const [g, , subs] of SHEET_COLS) { const last = groups[groups.length - 1]; if (last?.[0] === g) last[1] += subs.length; else groups.push([g, subs.length]); }
  const extra = (p) => [kindOf(p) && !kindOf(p).free ? '' : `${p.energy_type}: ${p.method}`, p.note].filter(Boolean).join(' · ');
  (soft ? keepScroll : main)(`<div class="noprint">${backBtn(`#/nets/${n.id}`)}</div>
    <div class="topbar noprint"><h1>📄 NET-lomake ${esc(n.number || n.template_name || '')}</h1>
      <div class="actions"><button class="btn primary" onclick="print()">🖨 Tulosta</button><a class="btn" href="#/nets/${n.id}">Avaa lukituslista</a></div></div>
    <p class="muted small noprint">Paperilomakkeen näköinen yhteenveto. Rivit ovat lukitusjärjestyksessä. ○ = suunniteltu, ✔ = tehty, ● = käsiventtiilin normaaliasento. Kuittaukset syntyvät operaattorin kuittauksista. Tulostuu vaakasuuntaan.</p>
    <div class="net-sheet">
      <div class="sheet-head">
        <div><div class="sheet-title">${LOGO}<span>NET-LOMAKE</span></div>
          <div><b>Työkohde:</b> ${esc(n.title)}${n.eq_position ? ` · <span class="mono">${esc(n.eq_position)}</span> ${esc(n.eq_name || '')}` : ''}${n.plant_name ? ` · ${esc(n.plant_name)}` : ''}</div>
          <div><b>Tunniste:</b> ${esc(n.number || n.template_name || '')} &nbsp; <b>Pvm:</b> ${fmtDate(n.sent_at || n.created_at)} &nbsp; <b>Tila:</b> ${esc(NET_STATUS[n.status][0])}</div></div>
        <div class="sheet-box">
          <div><b>Nollaenergiatilan saavuttamiseksi tarvittavat turvatoimet suoritettu</b></div>
          <div>Pvm / klo: ${n.ready_at ? fmt(n.ready_at) : '______'} &nbsp; NET-tilan valmiiksi todennut: ${esc(n.ready_by_name || '______')}</div>
          <div><b>Työkohde palautettu normaalitilaan</b></div>
          <div>Pvm / klo: ${n.released_at ? fmt(n.released_at) : '______'} &nbsp; Kuittaaja: ${esc(n.released_by_name || '______')}</div>
        </div>
      </div>
      <div class="sheet-scroll"><table class="sheet">
        <thead>
          <tr><th rowspan="3">Viite</th><th rowspan="3">Positio /<br>konepaikka</th><th rowspan="3">Position nimi</th><th rowspan="3">Lukon<br>numero</th>
            ${groups.map(([g, c]) => `<th colspan="${c}" class="g">${esc(g)}</th>`).join('')}
            <th rowspan="3">Lisätietoja</th><th rowspan="3">NET-toimet<br>valmiit<br>kuittaus</th><th rowspan="3">NET-toimet<br>testattu<br>kuittaus</th><th rowspan="3">Palautettu<br>normaali-<br>tilaan</th></tr>
          <tr>${SHEET_COLS.map(([, h, subs]) => `<th colspan="${subs.length}">${esc(h)}</th>`).join('')}</tr>
          <tr>${SHEET_COLS.flatMap(([, , subs]) => subs.map(([l]) => `<th class="sub">${esc(l)}</th>`)).join('')}</tr>
        </thead>
        <tbody>${n.points.map((p, i) => `<tr class="st-${p.status}">
          <td class="c">${i + 1}</td><td class="mono">${esc(p.eq_position || '')}</td><td class="name">${esc(p.point)}</td>
          <td class="mono c">${esc(p.lock_no || '')}${p.lock_source === 'nfc' ? ' 📶' : ''}</td>
          ${SHEET_COLS.flatMap(([, , subs]) => subs.map((sub) => `<td class="c">${sheetMark(p, sub)}</td>`)).join('')}
          <td class="small">${esc(extra(p))}${p.photo_skipped ? ' · ilman todistuskuvaa' : ''}</td>
          <td class="c">${signCell(p.isolated_by_name, p.isolated_at)}</td><td class="c">${signCell(p.verified_by_name, p.verified_at)}</td><td class="c">${signCell(p.removed_by_name, p.removed_at)}</td>
        </tr>`).join('') || `<tr><td colspan="99" class="muted">Ei lukituspisteitä.</td></tr>`}</tbody>
      </table></div>
      <div class="small muted sheet-foot">○ suunniteltu · ✔ tehty · ● käsiventtiilin normaaliasento · 📶 lukon numero luettu NFC-tagista · Tulostettu ${fmt(new Date().toISOString())}</div>
    </div>`);
}
// ======================= Operaattorin kenttänäkymä (tabletti) =======================
// Pienennetään kameran kuva ennen lähetystä (kenttäverkko voi olla hidas)
async function shrinkImage(file, max = 1920) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (k === 1 && file.size < 1.5e6) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return blob ? new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}
// ======================= NFC: lukon numero avaimen tagista =======================
// Web NFC (NDEFReader) toimii vain Android-laitteen Chromessa HTTPS-yhteydellä. Muualla lukon numero syötetään käsin.
const NFC_SUPPORTED = 'NDEFReader' in window;
const NFC_LIMIT = 'NFC-luku toimii Android-puhelimen tai -tabletin Chrome-selaimessa. iPhonessa, iPadissa ja tietokoneella syötä lukon numero käsin.';
// Tabletilla lukon tunnus isona merkkinä, jotta sen erottaa lukosta yhdellä silmäyksellä
const lockChip = (p, big) => (p.lock_no ? ` <span class="lockid${big ? ' big' : ''}" title="Lukon tunnus${p.lock_source === 'nfc' ? ', luettu NFC-tagista' : ''}"><span class="lk">Lukko</span>${esc(p.lock_no)}${p.lock_source === 'nfc' ? ' <span aria-hidden="true">📶</span>' : ''}</span>` : '');
const lockLabel = (p) => (p.lock_no ? ` · lukko <b>${esc(p.lock_no)}</b>${p.lock_source === 'nfc' ? ' <span title="Luettu NFC-tagista">📶</span>' : ''}` : '');
function ndefText(message) {
  for (const r of message?.records || []) {
    try { if (r.recordType === 'text') return new TextDecoder(r.encoding || 'utf-8').decode(r.data).trim(); } catch { /* seuraava tietue */ }
  }
  return '';
}
function nfcError(e) {
  if (e?.name === 'NotAllowedError') return 'NFC:n käyttölupa evättiin. Salli NFC selaimen sivustoasetuksista.';
  if (e?.name === 'NotSupportedError') return 'Laitteessa ei ole NFC:tä.';
  if (e?.name === 'NotReadableError') return 'NFC ei ole käytettävissä. Tarkista, että NFC on päällä laitteen asetuksissa.';
  return e?.message || 'NFC-virhe';
}
/** Kuuntelee tageja, kunnes signal katkaistaan. onTag({ uid, text }) */
async function nfcScan(signal, onTag, onBadRead) {
  const reader = new NDEFReader();
  reader.onreading = (e) => onTag({ uid: e.serialNumber || '', text: ndefText(e.message) });
  reader.onreadingerror = () => onBadRead?.();
  await reader.scan({ signal });
}
/**
 * Lukon tunnistus: pyytää lukon avaimen NFC-tagia (tai käsin syötettyä numeroa), tarkistaa rekisteristä
 * numeron ja ettei lukko ole jo käytössä. Palauttaa { lock_no, lock_uid, nfc } tai null (peruttu); {} = ilman lukkoa.
 */
function askLock({ title, pointId, required = true }) {
  return new Promise((resolve) => {
    const ctrl = new AbortController();
    const el = document.createElement('div');
    el.className = 'modal-back';
    el.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="Lukon tunnistus">
      <h2>🔒 ${esc(title)}</h2>
      ${NFC_SUPPORTED ? `<div class="nfc-wait" id="nfcState"><span class="nfc-icon">📶</span><div><b>Lähennä lukon avaimen NFC-tagi</b><div class="small muted">laitteen takapuolelle, kunnes laite värähtää</div></div></div>`
        : `<div class="alert info small">${esc(NFC_LIMIT)}</div>`}
      <form id="lockMan" class="field" data-nodirty><label>${NFC_SUPPORTED ? 'Tai syötä lukon numero käsin' : 'Lukon numero'}</label>
        <div class="actions"><input name="lock_no" placeholder="esim. L-104" autocomplete="off" style="flex:1;min-width:0"><button class="btn primary">Käytä</button></div></form>
      <div id="lockMsg"></div>
      <div class="actions" style="justify-content:flex-end;margin-top:.8rem">${required ? '' : '<button type="button" class="btn ghost" data-skip>Ilman lukkoa</button>'}<button type="button" class="btn" data-cancel>Peruuta</button></div>
    </div>`;
    document.body.appendChild(el);
    let finished = false, busy = false, tagUid = null, tagRead = false;
    const done = (v) => { if (finished) return; finished = true; ctrl.abort(); el.remove(); resolve(v); };
    const msg = (html, cls = 'danger') => { $('#lockMsg', el).innerHTML = html ? `<div class="alert ${cls}" style="margin:.6rem 0 0">${html}</div>` : ''; };
    const check = async (lock_no, lock_uid, nfc) => {
      if (busy || finished) return;
      busy = true;
      try {
        const qs = new URLSearchParams({ point_id: pointId || '' });
        if (lock_uid) qs.set('uid', lock_uid);
        if (lock_no) qs.set('lock_no', lock_no);
        const r = await api(`api/locks/resolve?${qs}`);
        if (!r.lock_no) {
          tagUid = r.lock_uid; tagRead = true;
          msg(`Tagi <span class="mono">${esc(r.lock_uid)}</span> luettiin, mutta sitä ei ole lukkorekisterissä eikä siihen ole kirjoitettu lukon numeroa. Syötä lukon numero käsin.`, 'warn');
          $('[name=lock_no]', el).focus();
          return;
        }
        if (r.in_use) {
          navigator.vibrate?.([80, 60, 80]);
          msg(`Lukko <b>${esc(r.lock_no)}</b> on jo käytössä: ${esc(r.in_use.number || '')} ${esc(r.in_use.title)}, kohta ${esc(r.in_use.point)}. Käytä toista lukkoa.`);
          return;
        }
        navigator.vibrate?.(150);
        $('#nfcState', el)?.classList.add('ok');
        msg(`✔ Lukko <b>${esc(r.lock_no)}</b>${nfc ? ' luettu tagista' : ''}`, 'ok');
        setTimeout(() => done({ lock_no: r.lock_no, lock_uid: r.lock_uid || undefined, nfc: nfc || undefined }), 700);
      } catch (e) { msg(esc(e.message)); } finally { busy = false; }
    };
    $('#lockMan', el).onsubmit = (e) => {
      e.preventDefault();
      const v = e.target.lock_no.value.trim();
      if (!v) return msg('Syötä lukon numero');
      check(v, tagUid, tagRead);
    };
    $('[data-cancel]', el).onclick = () => done(null);
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(null); });
    el.addEventListener('click', (e) => { if (e.target === el) done(null); });
    $('[data-skip]', el)?.addEventListener('click', () => done({}));
    if (NFC_SUPPORTED) {
      nfcScan(ctrl.signal, (t) => { msg(''); tagUid = null; tagRead = false; check(t.text, t.uid, true); }, () => msg('Tagia ei voitu lukea. Pidä tagi paikallaan laitteen takana.', 'warn'))
        .catch((e) => { if (e?.name !== 'AbortError' && !finished) $('#nfcState', el).outerHTML = `<div class="alert warn small">${esc(nfcError(e))} Syötä lukon numero käsin.</div>`; });
    } else setTimeout(() => $('[name=lock_no]', el)?.focus(), 50);
  });
}
const isReleasing = (n) => ['release_requested', 'releasing'].includes(n.status);
function fieldCard(n) {
  const rel = isReleasing(n);
  const done = rel ? n.points_removed : n.points_verified;
  return `<a class="fcard ${rel ? 'rel' : ''}" href="#/field/${n.id}">
    <div class="fc-top"><span class="mono">${esc(n.number || '')}</span>${tag(...NET_STATUS[n.status])}</div>
    <div class="fc-title">${esc(n.title)}</div>
    <div class="muted">${n.eq_position ? `<span class="mono">${esc(n.eq_position)}</span> ${esc(n.eq_name || '')} · ` : ''}${esc(n.plant_name || '')}</div>
    ${n.planned_start || n.planned_end ? `<div class="small">🗓 ${esc(fmtPlan(n.planned_start || n.sent_at, n.planned_end))}</div>` : ''}
    <div class="progress" style="margin:.6rem 0 .35rem"><div style="width:${n.points_total ? Math.round((done / n.points_total) * 100) : 0}%"></div></div>
    <div class="small">${rel ? `${done}/${n.points_total} lukitusta poistettu` : `${done}/${n.points_total} kuitattu${n.next_point ? ` · <b>Seuraava:</b> ${esc(n.next_point)}` : ' · kaikki kuitattu'}`}</div>
  </a>`;
}
async function viewField(_, __, soft) {
  const [list, upcoming] = await Promise.all([api('api/nets?status=field'), api('api/nets?status=upcoming')]);
  const lock = list.filter((n) => n.status === 'isolating'), rel = list.filter(isReleasing);
  (soft ? keepScroll : main)(`<div class="field-view">
    <div class="topbar"><h1>🔒 Lukitukset</h1><span class="muted small">${esc(ME.user.name)}</span></div>
    ${pushPrompt()}
    <h2>Lukittavat (${lock.length})</h2>
    <div class="fcards">${lock.map(fieldCard).join('') || '<p class="muted">Ei lukittavia listoja. Uudet listat tulevat tähän, kun insinööri lähettää ne kentälle.</p>'}</div>
    ${rel.length ? `<h2>Purettavat (${rel.length})</h2><div class="fcards">${rel.map(fieldCard).join('')}</div>` : ''}
    ${upcoming.length ? `<h2>Tulossa seuraavan vuorokauden aikana (${upcoming.length})</h2>
      <div class="fcards">${upcoming.map((n) => `<a class="fcard sched" href="#/nets/${n.id}">
        <div class="fc-top"><span class="mono">${esc(n.number || '')}</span>${tag(...NET_STATUS[n.status])}</div>
        <div class="fc-title">${esc(n.title)}</div>
        <div class="muted">${n.eq_position ? `<span class="mono">${esc(n.eq_position)}</span> ${esc(n.eq_name || '')} · ` : ''}${esc(n.plant_name || '')}</div>
        <div class="small" style="margin-top:.4rem">🗓 Lukitus ${esc(fmtPlan(n.planned_start, n.planned_end))} · ${n.points_total} kohtaa</div></a>`).join('')}</div>
      <p class="muted small">Listat tulevat lukittaviksi automaattisesti ennen alkua. <a href="#/schedule">Koko aikataulu →</a></p>` : ''}
  </div>`);
}
async function viewFieldNet(id, _, soft) {
  const n = await api(`api/nets/${id}`);
  const rel = isReleasing(n) || n.status === 'ready';
  const steps = rel ? [...n.points].reverse() : n.points;
  const isDone = (p) => (rel ? p.status === 'removed' : ['verified', 'removed'].includes(p.status));
  const cur = ['isolating', 'draft', 'release_requested', 'releasing'].includes(n.status) ? steps.find((p) => !isDone(p)) : null;
  const doneCount = steps.filter(isDone).length, total = steps.length;
  const required = n.photo_policy === 'required';
  const lockReq = n.lock_policy !== 'optional';
  const blocked = rel && n.release_blockers.length > 0;
  const photoBlock = (p) => `<div class="fphotos">
      <div class="thumbs big">${p.photos.map((f) => `<span><a href="api/files/${f.id}/raw" target="_blank" rel="noopener"><img src="api/files/${f.id}/raw" alt="Todistuskuva"></a>
        ${p.status === 'pending' ? `<button type="button" class="btn small ghost" data-delphoto="${f.id}" title="Poista kuva">✕</button>` : ''}</span>`).join('')}</div>
      <label class="btn big ${p.manual_valve && !p.photos.length ? 'primary' : ''}">📷 ${p.photos.length ? 'Ota lisäkuva' : 'Ota todistuskuva'}
        <input type="file" accept="image/*" capture="environment" id="photoIn" hidden></label>
      ${p.manual_valve ? `<div class="small ${p.photos.length ? 'ok-text' : 'warn-text'}">${p.photos.length ? '✔ Todistuskuva otettu'
        : required ? '🖐 Käsiventtiili: todistuskuva on pakollinen ennen kuittausta' : '🖐 Käsiventtiili: todistuskuvaa suositellaan vahvasti'}</div>` : ''}
    </div>`;
  const stepHtml = (p, i) => {
    const no = n.points.indexOf(p) + 1;
    if (p === cur) {
      return `<form class="fstep current" id="stepf" onsubmit="return false">
        <div class="fs-head"><span class="fs-no">${no}</span><div><div class="small muted">${rel ? 'Poista lukitus' : 'Lukitse'} · vaihe ${i + 1}/${total}</div>
          <div class="fs-what">${esc(p.point)}</div></div></div>
        <div class="fs-target">${kindTag(p)} <b>${esc(rel ? p.restore || 'Poista lukitus' : pointTarget(p))}</b></div>
        <dl class="kv fs-kv">
          ${p.eq_position ? `<dt>Positio</dt><dd><span class="mono">${esc(p.eq_position)}</span> ${esc(p.eq_name)}</dd>` : ''}
          <dt>Energia</dt><dd>${esc(p.energy_type)}</dd>${kindOf(p) && !kindOf(p).free ? '' : `<dt>Erotustapa</dt><dd>${esc(p.method)}</dd>`}
          ${p.lock_no && rel ? `<dt>Lukko</dt><dd>${lockChip(p, true)}</dd>` : ''}
          ${p.note ? `<dt>Huomio</dt><dd>${esc(p.note)}</dd>` : ''}
        </dl>
        ${rel ? `<button type="button" class="btn big danger solid wide" id="doRemove" ${blocked ? 'disabled' : ''}>🔓 Poista lukitus</button>` : `
          <div class="grid cols-2">
            <div class="field"><label>Lukon numero${lockReq ? '' : ' (valinnainen)'}</label>
              <div class="actions" style="flex-wrap:nowrap"><input name="lock_no" id="lockNo" value="${esc(p.lock_no || '')}" inputmode="text" placeholder="${NFC_SUPPORTED ? 'Lue tagi tai syötä' : 'esim. L-104'}" style="flex:1;min-width:0">
                <button type="button" class="btn big" id="readTag" title="Lue lukon avaimen NFC-tagi">📶 ${NFC_SUPPORTED ? 'Lue tagi' : 'Tagi'}</button></div>
              <input type="hidden" name="lock_uid" value="${esc(p.lock_uid || '')}"><input type="hidden" name="nfc" value="${p.lock_source === 'nfc' ? '1' : ''}">
              ${p.lock_source === 'nfc' && p.lock_no ? '<div class="small ok-text">📶 Luettu NFC-tagista</div>' : ''}</div>
            <div class="field"><label>Huomio (valinnainen)</label><input name="note" value="${esc(p.note || '')}"></div>
          </div>
          ${p.checks.length ? `<div class="fchecks" id="fchecks"><div class="small muted">Rastita tehdyt toimenpiteet</div>${p.checks.map((c) => `<label class="fcheck"><input type="checkbox" name="checks" data-multi="1" value="${esc(c)}"><span>${esc(c)}</span></label>`).join('')}</div>` : ''}
          ${photoBlock(p)}
          <button type="button" class="btn big ok wide" id="doComplete" ${(p.manual_valve && !p.photos.length && required) || p.checks.length ? 'disabled' : ''}>✔ Kuittaa valmiiksi</button>`}
      </form>`;
    }
    if (isDone(p)) {
      const who = rel ? `🔓 ${esc(p.removed_by_name || '')} ${fmt(p.removed_at)}` : `✔ ${esc(p.verified_by_name || p.isolated_by_name || '')} ${fmt(p.verified_at || p.isolated_at)}`;
      return `<div class="fstep done"><span class="fs-no">✔</span><div style="flex:1"><div><b>${no}.</b> ${esc(p.point)}${lockChip(p)}</div>
        <div class="small muted">${who} ${p.photo_skipped ? tag('ilman kuvaa', 'danger') : ''}</div>
        ${p.photos.length ? `<div class="thumbs">${p.photos.map((f) => `<a href="api/files/${f.id}/raw" target="_blank" rel="noopener"><img src="api/files/${f.id}/raw" loading="lazy" alt=""></a>`).join('')}</div>` : ''}</div>
        ${!rel && n.status === 'isolating' && (steps.indexOf(p) + 1 === steps.length ? !cur : steps[steps.indexOf(p) + 1] === cur) ? `<button class="btn small ghost" data-undo="${p.id}">Peru</button>` : ''}</div>`;
    }
    return `<div class="fstep todo"><span class="fs-no">${no}</span><div><div>${esc(p.point)}</div><div class="small muted">${esc(groupLabel(groupOf(p)))} · ${esc(rel ? p.restore || p.method : pointTarget(p))}${p.manual_valve ? ' · 🖐 kuva' : ''}</div></div></div>`;
  };
  const allDone = !rel && total && doneCount === total && ['draft', 'isolating'].includes(n.status);
  (soft ? keepScroll : main)(`<div class="field-view">
    <div class="topbar"><a class="btn" href="#/">← Lukitukset</a><h1>${esc(n.number || '')} ${esc(n.title)}</h1></div>
    <div class="net-banner ${n.status}">${esc(NET_STATUS[n.status][0])}
      <div style="flex:1"><div class="progress"><div style="width:${total ? Math.round((doneCount / total) * 100) : 0}%"></div></div></div>
      <span class="small">${doneCount}/${total} ${rel ? 'poistettu' : 'kuitattu'}</span></div>
    ${n.eq_position || n.plant_name ? `<p class="muted">${n.eq_position ? `<span class="mono">${esc(n.eq_position)}</span> ${esc(n.eq_name)} · ` : ''}${esc(n.plant_name || '')}</p>` : ''}
    ${n.status === 'release_requested' ? `<div class="alert danger"><b>Purkupyyntö:</b> ${esc(n.release_reason)}</div>` : ''}
    ${n.status === 'scheduled' ? `<div class="alert info">🗓 Aikataulutettu: lukitus ${esc(fmtPlan(n.planned_start, n.planned_end))}. Lista tulee lukittavaksi ${fmt(n.send_time)}.</div>` : ''}
    ${blocked ? `<div class="alert warn"><b>Lukituksia ei voi vielä poistaa – työt on kuitattava valmiiksi:</b><ul>${n.release_blockers.map((b) => `<li>${esc(b)}</li>`).join('')}</ul></div>` : ''}
    ${rel && !blocked && cur ? '<p class="muted small">Lukitukset poistetaan käänteisessä järjestyksessä. Varmista ennen jokaista poistoa, että kaikki ovat poistuneet työkohteesta.</p>' : ''}
    ${allDone ? `<div class="alert ok"><b>Kaikki kohdat kuitattu.</b> Merkitse NET-tila valmiiksi, jolloin odottavat työluvat voidaan myöntää.</div>
      <button class="btn big ok wide" id="netReady">✔ Merkitse NET-tila valmiiksi</button>` : ''}
    ${n.status === 'ready' ? '<div class="alert ok">NET-tila on valmis ja voimassa.</div>' : ''}
    ${n.status === 'released' ? '<div class="alert info">NET-tila on purettu.</div>' : ''}
    <div class="fsteps">${steps.map(stepHtml).join('')}</div>
  </div>`);
  const reload = () => viewFieldNet(id, {}, true);
  const fresh = () => { $('#stepf')?.removeAttribute('data-dirty'); return reload(); };
  $('#photoIn')?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('photos', await shrinkImage(file));
    if (await act(() => api(`api/nets/${id}/points/${cur.id}/photos`, { method: 'POST', form: fd }), 'Todistuskuva tallennettu')) {
      // Kuvan otto ei saa pyyhkiä lukon numeroa: säilytetään syöte uudelleenpiirrossa
      const keep = formData($('#stepf'));
      $('#stepf').removeAttribute('data-dirty');
      await reload();
      for (const [k, v] of Object.entries(keep)) {
        if (k === 'checks') { $$('#stepf [name=checks]').forEach((c) => (c.checked = v.includes(c.value))); continue; }
        const el = $(`#stepf [name="${k}"]`); if (el && v) { el.value = v; $('#stepf').setAttribute('data-dirty', ''); }
      }
      syncChecks();
    }
  });
  $$('[data-delphoto]').forEach((b) => (b.onclick = async () => {
    if (confirm('Poistetaanko kuva?') && await act(() => api(`api/nets/${id}/points/${cur.id}/photos/${b.dataset.delphoto}`, { method: 'DELETE' }))) fresh();
  }));
  // Lukon tunnistus: tagin luku täyttää numeron; käsin muutettu numero ei ole enää tagista
  const fillLock = (lk) => {
    const f = $('#stepf');
    f.lock_no.value = lk.lock_no || ''; f.lock_uid.value = lk.lock_uid || ''; f.nfc.value = lk.nfc ? '1' : '';
    f.setAttribute('data-dirty', '');
  };
  $('#lockNo')?.addEventListener('input', () => { const f = $('#stepf'); f.lock_uid.value = ''; f.nfc.value = ''; });
  $('#readTag')?.addEventListener('click', async () => {
    const lk = await askLock({ title: `Lukitse: ${cur.point}`, pointId: cur.id, required: lockReq });
    if (lk) fillLock(lk);
  });
  // Kuittaa valmiiksi aktivoituu, kun kaikki toimenpiteet on rastitettu (ja pakollinen kuva otettu)
  function syncChecks() {
    const b = $('#doComplete');
    if (!b || !cur) return;
    const all = $$('#stepf [name=checks]').every((c) => c.checked);
    b.disabled = !all || (cur.manual_valve && !cur.photos.length && required);
  }
  $$('#stepf [name=checks]').forEach((c) => c.addEventListener('change', () => { $('#stepf').setAttribute('data-dirty', ''); syncChecks(); }));
  $('#doComplete')?.addEventListener('click', async () => {
    let body = formData($('#stepf'));
    if (cur.manual_valve && !cur.photos.length) {
      if (required) return toast('Ota ensin todistuskuva käsiventtiilistä', 'danger');
      if (!confirm('Käsiventtiilistä suositellaan vahvasti todistuskuvaa.\n\nKuitataanko ilman kuvaa? Ohitus jää näkyviin lukituslistaan.')) return;
      body.skip_photo = true;
    }
    // Lukitse/kuittaa pyytää lukon avaimen NFC-tagia, jos lukon numeroa ei vielä ole
    if (!body.lock_no.trim()) {
      const lk = await askLock({ title: `Lukitse: ${cur.point}`, pointId: cur.id, required: lockReq });
      if (!lk) return;
      fillLock(lk);
      body = { ...body, ...formData($('#stepf')) };
    }
    body.nfc = !!body.nfc;
    if (!body.lock_uid) delete body.lock_uid;
    if (await act(() => api(`api/nets/${id}/points/${cur.id}/complete`, { method: 'POST', body }), `Kohta ${n.points.indexOf(cur) + 1} kuitattu`)) fresh();
  });
  $('#doRemove')?.addEventListener('click', async () => {
    if (confirm(`Poistetaanko lukitus: ${cur.point}?\n\nVarmista, että kaikki ovat poistuneet työkohteesta.`) && await act(() => api(`api/nets/${id}/points/${cur.id}/remove`, { method: 'POST' }), 'Lukitus poistettu')) fresh();
  });
  $$('[data-undo]').forEach((b) => (b.onclick = async () => {
    if (!confirm('Perutaanko kuittaus?')) return;
    // Kuitattu kohta palautetaan odottamaan: ensin varmistus, sitten lukitus pois
    if (await act(() => api(`api/nets/${id}/points/${b.dataset.undo}/undo`, { method: 'POST' })) && await act(() => api(`api/nets/${id}/points/${b.dataset.undo}/undo`, { method: 'POST' }))) fresh();
  }));
  $('#netReady')?.addEventListener('click', async () => {
    if (confirm('Merkitäänkö NET-tila valmiiksi? Kaikki kohdat on lukittu ja nollaenergia varmistettu.') && await act(() => api(`api/nets/${id}/ready`, { method: 'POST' }), 'NET-tila valmis')) fresh();
  });
}

function fileTile(f, extra = '') {
  const img = f.mime?.startsWith('image/');
  return `<a href="api/files/${f.id}/raw" target="_blank" rel="noopener">${img ? `<img src="api/files/${f.id}/raw" loading="lazy" alt="">` : `<div class="doc">${f.mime === 'application/pdf' ? '📄' : '📐'}</div>`}
    <div class="fname" title="${esc(f.original_name)}">${esc(f.original_name)}</div>${extra ? `<div style="padding:0 .3rem .3rem">${extra}</div>` : ''}</a>`;
}

// ======================= Pohjat =======================
async function viewTemplates() {
  const [pt, nt] = await Promise.all([api('api/permits?status=templates'), api('api/nets?status=templates')]);
  main(`<h1>Tallennetut pohjat</h1><p class="muted">Toistuvissa töissä käytä tallennettua kaavaketta. Pohjan voi tallentaa minkä tahansa työluvan tai NET-kaavakkeen sivulta.</p>
    <div class="grid cols-2">
      <div class="panel"><h3>Työlupapohjat</h3>${pt.map((t) => `<div class="actions" style="justify-content:space-between;border-bottom:1px solid var(--border);padding:.5rem 0">
        <span>${PERMIT_ICON[t.type]} <a href="#/permits/${t.id}">${esc(t.template_name || t.title)}</a> ${t.requires_net ? tag('NET', 'violet') : ''}</span>
        <button class="btn small primary" data-usep="${t.id}">Käytä</button></div>`).join('') || '<p class="muted">Ei pohjia.</p>'}</div>
      <div class="panel"><h3>NET-pohjat</h3>${nt.map((t) => `<div class="actions" style="justify-content:space-between;border-bottom:1px solid var(--border);padding:.5rem 0">
        <span>🔒 <a href="#/nets/${t.id}">${esc(t.template_name || t.title)}</a> <span class="muted small">${t.points_total} kohtaa</span></span>
        <button class="btn small primary" data-usen="${t.id}">Käytä</button></div>`).join('') || '<p class="muted">Ei pohjia.</p>'}</div>
    </div>`);
  $$('[data-usep]').forEach((b) => (b.onclick = async () => { const p = await act(() => api('api/permits', { method: 'POST', body: { template_id: b.dataset.usep } }), 'Työlupa luotu pohjasta'); if (p) location.hash = `#/permits/${p.id}/edit`; }));
  $$('[data-usen]').forEach((b) => (b.onclick = async () => { const n = await act(() => api('api/nets', { method: 'POST', body: { template_id: b.dataset.usen } }), 'NET luotu pohjasta'); if (n) location.hash = `#/nets/${n.id}`; }));
}

// ======================= Laitokset ja konekanta =======================
async function viewPlants() {
  const plants = await api('api/plants');
  main(`<h1>Laitokset ja konekanta</h1>
    <div class="grid cols-3">${plants.map((p) => `<a class="stat" href="#/plants/${p.id}"><div style="font-weight:700;font-size:1.1rem">🏭 ${esc(p.name)}</div><div class="l">${esc(p.location || '')}</div><div class="l">${p.equipment_count} laitepositiota</div></a>`).join('') || '<p class="muted">Ei laitoksia.</p>'}</div>
    ${isAdmin() ? `<form class="panel" id="plf" style="margin-top:1rem;max-width:620px"><h3>Lisää laitos</h3>
      <div class="field"><label>Nimi</label><input name="name" required></div><div class="field"><label>Sijainti</label><input name="location"></div>
      <div class="field"><label>Kuvaus</label><input name="description"></div><button class="btn primary">Lisää</button></form>` : ''}`);
  $('#plf')?.addEventListener('submit', async (e) => { e.preventDefault(); if (await act(() => api('api/plants', { method: 'POST', body: formData(e.target) }), 'Laitos lisätty')) viewPlants(); });
}
// ---------- Laiterakenne puuna ----------
/** Järjestää laitteet puujärjestykseen: [{ e, depth, kids }] (orvot juureen) */
function eqTree(eqs) {
  const byParent = {}, ids = new Set(eqs.map((e) => e.id));
  eqs.forEach((e) => (byParent[ids.has(e.parent_id) ? e.parent_id : 0] ||= []).push(e));
  const out = [], seen = new Set();
  const walk = (pid, depth) => (byParent[pid] || []).forEach((e) => {
    if (seen.has(e.id)) return; seen.add(e.id);
    out.push({ e, depth, kids: (byParent[e.id] || []).length });
    walk(e.id, depth + 1);
  });
  walk(0, 0);
  return out;
}
/** Valintalista laitteista sisennettynä puuksi */
const eqOptions = (eqs, cur, attrs = () => '') => eqTree(eqs).map(({ e, depth }) =>
  `<option value="${e.id}" ${sel(e.id, cur)} ${attrs(e)}>${'\u00a0\u00a0\u00a0'.repeat(depth)}${depth ? '└ ' : ''}${esc(e.position)} ${esc(e.name)}</option>`).join('');
/** Kaikki laitteen jälkeläiset (estää silmukan yläposition valinnassa) */
function eqDescendants(eqs, id) {
  const out = new Set([id]);
  let grew = true;
  while (grew) { grew = false; eqs.forEach((e) => { if (out.has(e.parent_id) && !out.has(e.id)) { out.add(e.id); grew = true; } }); }
  return out;
}
const EQ_OPEN_KEY = 'eqOpen';
const eqOpen = () => { try { return new Set(JSON.parse(sessionStorage.getItem(EQ_OPEN_KEY) || '[]')); } catch { return new Set(); } };
const saveEqOpen = (set) => sessionStorage.setItem(EQ_OPEN_KEY, JSON.stringify([...set]));
function eqTreeHtml(eqs) {
  const open = eqOpen();
  const rows = eqTree(eqs);
  if (!rows.length) return '<p class="muted">Ei laitteita. Lisää ensimmäinen alta.</p>';
  return `<ul class="eqtree" id="eqtree">${rows.map(({ e, depth, kids }) => `<li class="eqnode" data-id="${e.id}" data-parent="${e.parent_id || ''}" data-depth="${depth}" data-s="${esc((e.position + ' ' + e.name + ' ' + (e.type || '')).toLowerCase())}" style="--d:${depth}">
      <button type="button" class="eqtog ${kids ? '' : 'leaf'}" data-tog="${e.id}" aria-label="${open.has(e.id) ? 'Sulje' : 'Avaa'}" aria-expanded="${open.has(e.id)}" ${kids ? '' : 'tabindex="-1"'}>${kids ? (open.has(e.id) ? '▾' : '▸') : ''}</button>
      <a class="eqmain" href="#/equipment/${e.id}"><span class="mono">${esc(e.position)}</span> <b>${esc(e.name)}</b>${e.type ? ` <span class="muted small">· ${esc(e.type)}</span>` : ''}${kids ? ` <span class="tag muted">${kids}</span>` : ''}${e.file_count ? ` <span class="muted small">📷 ${e.file_count}</span>` : ''}
        ${e.energy_sources ? `<div class="small muted">⚡ ${esc(e.energy_sources)}</div>` : ''}</a>
      ${isManager() ? `<button type="button" class="btn small ghost" data-addchild="${e.id}" title="Lisää alalaite">+ Alalaite</button>` : ''}
    </li>`).join('')}</ul>`;
}
/** Näyttää vain avattujen haarojen rivit; suodatuksessa osumat ja niiden ylätasot */
function applyEqTree(filter = '') {
  const nodes = $$('#eqtree .eqnode'); if (!nodes.length) return;
  const byId = Object.fromEntries(nodes.map((n) => [n.dataset.id, n]));
  const open = eqOpen();
  const v = filter.trim().toLowerCase();
  const show = new Set();
  if (v) nodes.forEach((n) => { if (n.dataset.s.includes(v)) { let c = n; while (c) { show.add(c.dataset.id); c = byId[c.dataset.parent]; } } });
  nodes.forEach((n) => {
    let visible;
    if (v) visible = show.has(n.dataset.id);
    else { visible = true; let c = byId[n.dataset.parent]; while (c) { if (!open.has(Number(c.dataset.id))) { visible = false; break; } c = byId[c.dataset.parent]; } }
    n.style.display = visible ? '' : 'none';
    n.classList.toggle('hit', !!v && n.dataset.s.includes(v));
  });
}

async function viewPlant(id) {
  const [plants, eqs, files] = await Promise.all([api('api/plants'), api(`api/plants/${id}/equipment`), api(`api/files?plant_id=${id}`)]);
  const p = plants.find((x) => x.id === id);
  if (!p) return main('<h1>Laitosta ei löytynyt</h1>');
  const q = sessionStorage.getItem('eqq') || '';
  main(`${backBtn('#/plants')}<div class="topbar"><h1>🏭 ${esc(p.name)}</h1>${isAdmin() ? '<button class="btn" id="editPlant">Muokkaa</button>' : ''}</div>
    <p class="muted">${esc(p.location || '')} ${esc(p.description || '')}</p>
    <h2>Laiterakenne (${eqs.length})</h2>
    <div class="panel"><div class="actions" style="margin-bottom:.6rem"><input id="eqfilter" placeholder="Hae positio, nimi tai tyyppi" style="max-width:320px" value="${esc(q)}">
      <button type="button" class="btn small ghost" id="eqAll">Avaa kaikki</button><button type="button" class="btn small ghost" id="eqNone">Sulje kaikki</button></div>
      ${eqTreeHtml(eqs)}</div>
    ${isManager() ? `<details class="panel" id="eqimp"><summary><b>Syötä laiterakenne kerralla</b> <span class="muted small">liitä esim. Excelistä</span></summary>
      <p class="hint">Yksi laite riville: <span class="mono">Positio; Nimi; Tyyppi; Energialähteet; Yläpositio</span>. Sarakkeet erotetaan puolipisteellä tai sarkaimella (Excelistä kopioitu). Yläpositio voi olla jo konekannassa tai samassa listassa missä kohtaa tahansa. Otsikkorivi ohitetaan.</p>
      <textarea id="eqimpText" rows="8" class="mono" placeholder="340; Jäähdytysvesijärjestelmä; Järjestelmä;;&#10;340-P-201; Jäähdytysvesipumppu; Keskipakopumppu; Sähkö 400 V; 340&#10;340-M-201; Pumpun moottori; Sähkömoottori; Sähkö 400 V; 340-P-201"></textarea>
      <div class="actions" style="margin-top:.6rem"><button type="button" class="btn" id="eqimpPrev">Esikatsele</button><button type="button" class="btn primary" id="eqimpGo">Tuo laitteet</button></div>
      <div id="eqimpOut"></div></details>` : ''}
    ${isManager() ? `<form class="panel" id="eqf"><h3 id="eqfTitle">Lisää laite</h3><p class="hint" style="margin-top:-.2rem">Valitse yläpositio, niin laite tulee sen alle (esim. järjestelmä › pumppu › moottori). Ilman yläpositiota laite tulee ylimmälle tasolle.</p><div class="grid cols-3">
      <div class="field"><label>Positio</label><input name="position" required placeholder="310-P-101"></div>
      <div class="field"><label>Nimi</label><input name="name" required></div>
      <div class="field"><label>Tyyppi</label><input name="type"></div>
      <div class="field"><label>Yläpositio</label><select name="parent_id" id="eqparent"><option value="">– ylin taso –</option>${eqOptions(eqs, '')}</select></div>
      <div class="field" style="grid-column: span 2"><label>Energialähteet</label><input name="energy_sources" placeholder="Sähkö 400 V, paine 10 bar, …"></div></div>
      <button class="btn primary">Lisää</button></form>` : ''}
    <h2>PI-kaaviot ja dokumentit</h2>
    <div class="panel">${filesByFolder(files)}
      ${isCustomer() ? `<form id="upf" class="actions" style="margin-top:1rem"><input name="folder" list="folders" value="PI-kaaviot" style="max-width:220px"><datalist id="folders"><option>PI-kaaviot</option><option>Sähkökaaviot</option><option>Ohjeet</option></datalist>
        <input type="file" name="files" multiple accept="image/*,application/pdf,.dwg,.dxf" style="max-width:320px"><button class="btn primary">⬆ Lataa</button></form>` : ''}</div>`);
  $('#eqfilter').oninput = (e) => { sessionStorage.setItem('eqq', e.target.value); applyEqTree(e.target.value); };
  applyEqTree(q);
  const setOpen = (set) => { saveEqOpen(set); $$('#eqtree [data-tog]').forEach((b) => { const o = set.has(Number(b.dataset.tog)); if (!b.classList.contains('leaf')) { b.textContent = o ? '▾' : '▸'; b.setAttribute('aria-expanded', o); b.setAttribute('aria-label', o ? 'Sulje' : 'Avaa'); } }); applyEqTree($('#eqfilter').value); };
  $$('#eqtree [data-tog]').forEach((b) => (b.onclick = () => { const s = eqOpen(), i = Number(b.dataset.tog); s.has(i) ? s.delete(i) : s.add(i); setOpen(s); }));
  $('#eqAll').onclick = () => setOpen(new Set(eqs.map((e) => e.id)));
  $('#eqNone').onclick = () => setOpen(new Set());
  $$('[data-addchild]').forEach((b) => (b.onclick = () => {
    const par = eqs.find((e) => e.id === Number(b.dataset.addchild));
    $('#eqparent').value = b.dataset.addchild;
    $('#eqfTitle').textContent = `Lisää laite: ${par.position} ${par.name} alle`;
    const s = eqOpen(); s.add(par.id); saveEqOpen(s);
    $('#eqf').scrollIntoView({ behavior: 'smooth', block: 'center' }); $('#eqf [name=position]').focus();
  }));
  const parseEqRows = () => $('#eqimpText').value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    .map((l) => l.split(l.includes('\t') ? '\t' : ';').map((c) => c.trim()))
    .filter((c, i) => !(i === 0 && /^positio/i.test(c[0])))
    .map(([position, name, type, energy_sources, parent]) => ({ position, name, type, energy_sources, parent }));
  $('#eqimpPrev')?.addEventListener('click', () => {
    const rows = parseEqRows(), known = new Set([...eqs.map((e) => e.position.toLowerCase()), ...rows.map((r) => (r.position || '').toLowerCase())]);
    const kids = {}; rows.forEach((r) => (kids[(r.parent || '').toLowerCase()] ||= []).push(r));
    const lines = []; const walk = (key, d) => (kids[key] || []).forEach((r) => { lines.push(`${'\u00a0\u00a0'.repeat(d)}${d ? '└ ' : ''}${esc(r.position)} ${esc(r.name || '')}`); walk((r.position || '').toLowerCase(), d + 1); });
    eqs.forEach((e) => kids[e.position.toLowerCase()] && lines.push(`<span class="muted">${esc(e.position)} ${esc(e.name)} (olemassa)</span>`) && walk(e.position.toLowerCase(), 1));
    walk('', 0);
    const bad = rows.filter((r) => r.parent && !known.has(r.parent.toLowerCase()));
    $('#eqimpOut').innerHTML = `<div class="alert info" style="margin-top:.6rem"><b>${rows.length} riviä</b><div class="mono small" style="margin-top:.3rem">${lines.join('<br>')}</div>
      ${bad.length ? `<div class="alert warn" style="margin:.5rem 0 0">Tuntematon yläpositio: ${bad.map((r) => esc(`${r.position} → ${r.parent}`)).join(', ')}</div>` : ''}</div>`;
  });
  $('#eqimpGo')?.addEventListener('click', async () => {
    const rows = parseEqRows();
    if (!rows.length) return toast('Liitä ensin rivit', 'warning');
    const r = await act(() => api(`api/plants/${id}/equipment/import`, { method: 'POST', body: { rows } }));
    if (!r) return;
    toast(`${r.created} laitetta lisätty`, 'success', r.skipped);
    saveEqOpen(new Set([...eqOpen(), ...eqs.map((e) => e.id)]));
    viewPlant(id).then(() => $('#eqAll')?.click());
  });
  $('#eqf')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(e.target);
    if (await act(() => api('api/equipment', { method: 'POST', body: { ...f, plant_id: id } }), 'Laite lisätty')) {
      if (f.parent_id) { const s = eqOpen(); let c = eqs.find((x) => x.id === Number(f.parent_id)); while (c) { s.add(c.id); c = eqs.find((x) => x.id === c.parent_id); } saveEqOpen(s); }
      viewPlant(id);
    }
  });
  $('#upf')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target); fd.append('plant_id', id);
    if (await act(() => api('api/files', { method: 'POST', form: fd }), 'Tiedostot ladattu')) viewPlant(id);
  });
  $('#editPlant')?.addEventListener('click', async () => {
    const name = prompt('Laitoksen nimi', p.name); if (!name) return;
    const location_ = prompt('Sijainti', p.location || '') ?? p.location;
    if (await act(() => api(`api/plants/${id}`, { method: 'PUT', body: { name, location: location_ } }), 'Tallennettu')) viewPlant(id);
  });
  bindFileDeletes(() => viewPlant(id));
}
function filesByFolder(files) {
  if (!files.length) return '<p class="muted">Ei tiedostoja.</p>';
  const groups = {};
  files.forEach((f) => (groups[f.folder] ||= []).push(f));
  return Object.entries(groups).map(([folder, fs]) => `<h3>📁 ${esc(folder)}</h3><div class="gallery">${fs.map((f) => fileTile(f, isManager() ? `<button class="btn small ghost" data-delfile="${f.id}">Poista</button>` : '')).join('')}</div>`).join('');
}
function bindFileDeletes(after) {
  $$('[data-delfile]').forEach((b) => (b.onclick = async (e) => { e.preventDefault(); if (confirm('Poistetaanko tiedosto?') && await act(() => api(`api/files/${b.dataset.delfile}`, { method: 'DELETE' }), 'Poistettu')) after(); }));
}
async function viewEquipment(id) {
  const e = await api(`api/equipment/${id}`);
  const eqs = await api(`api/plants/${e.plant_id}/equipment`);
  const path = []; { let c = eqs.find((x) => x.id === e.parent_id); while (c && path.length < 50) { path.unshift(c); c = eqs.find((x) => x.id === c.parent_id); } }
  const kids = eqs.filter((x) => x.parent_id === e.id);
  const banned = eqDescendants(eqs, e.id);
  main(`<div class="crumbs small"><a href="#/plants/${e.plant_id}">${esc(e.plant_name)}</a>${path.map((c) => ` › <a href="#/equipment/${c.id}">${esc(c.position)}</a>`).join('')} › <span class="mono">${esc(e.position)}</span></div>
    <div class="topbar"><h1><span class="mono">${esc(e.position)}</span> ${esc(e.name)}</h1><a class="btn" href="#/plants/${e.plant_id}">← ${esc(e.plant_name)}</a></div>
    <div class="grid cols-2">
      <form class="panel" id="ef"><h3>Laitetiedot</h3>
        <div class="field"><label>Yläpositio</label><select name="parent_id" ${isManager() ? '' : 'disabled'}><option value="">– ylin taso –</option>${eqOptions(eqs.filter((x) => !banned.has(x.id)), e.parent_id)}</select></div>
        <div class="field"><label>Positio</label><input name="position" value="${esc(e.position)}" ${isManager() ? '' : 'disabled'}></div>
        <div class="field"><label>Nimi</label><input name="name" value="${esc(e.name)}" ${isManager() ? '' : 'disabled'}></div>
        <div class="field"><label>Tyyppi</label><input name="type" value="${esc(e.type)}" ${isManager() ? '' : 'disabled'}></div>
        ${depts().length ? `<div class="field"><label>Osasto</label><select name="department_id" ${isManager() ? '' : 'disabled'}>${deptOptions(e.department_id, e.parent_id ? `– peritään yläpositiosta${e.effective_department_id && !e.department_id ? ` (${deptName(e.effective_department_id)})` : ''} –` : '– ei osastoa –')}</select>
          <div class="hint">Alalaitteet perivät osaston. Uuden työluvan ja NET-listan osasto täyttyy laitteen mukaan.</div></div>` : ''}
        <div class="field"><label>Energialähteet</label><textarea name="energy_sources" ${isManager() ? '' : 'disabled'}>${esc(e.energy_sources)}</textarea></div>
        <div class="field"><label>Huomiot</label><textarea name="notes" ${isManager() ? '' : 'disabled'}>${esc(e.notes)}</textarea></div>
        ${isManager() ? '<div class="actions"><button class="btn primary">Tallenna</button>' + (isAdmin() ? '<button type="button" class="btn danger" id="delEq">Poista laite</button>' : '') + '</div>' : ''}</form>
      <div class="panel"><h3>Kuvat ja dokumentit</h3><div class="gallery">${e.files.map((f) => fileTile(f, isManager() ? `<button class="btn small ghost" data-delfile="${f.id}">Poista</button>` : '')).join('') || '<p class="muted">Ei kuvia.</p>'}</div>
        ${isCustomer() ? `<label class="btn primary" style="margin-top:1rem">📷 Lisää kuvia<input type="file" id="equp" accept="image/*,application/pdf" multiple hidden></label>` : ''}</div>
    </div>
    <div class="panel"><h3>Alalaitteet (${kids.length})</h3>
      ${kids.length ? `<ul class="eqtree">${kids.map((k) => `<li class="eqnode" style="--d:0"><span class="eqtog leaf"></span><a class="eqmain" href="#/equipment/${k.id}"><span class="mono">${esc(k.position)}</span> <b>${esc(k.name)}</b>${k.type ? ` <span class="muted small">· ${esc(k.type)}</span>` : ''}</a></li>`).join('')}</ul>` : '<p class="muted">Ei alalaitteita.</p>'}
      ${isManager() ? `<form id="kidf" class="grid cols-3" style="margin-top:.8rem;align-items:end">
        <div class="field"><label>Positio</label><input name="position" required placeholder="${esc(e.position)}-M1"></div>
        <div class="field"><label>Nimi</label><input name="name" required></div>
        <div class="field"><label>Tyyppi</label><input name="type"></div>
        <div class="field" style="grid-column: span 2"><label>Energialähteet</label><input name="energy_sources"></div>
        <div class="field"><button class="btn primary" style="width:100%">+ Lisää alalaite</button></div></form>` : ''}</div>`);
  $('#kidf')?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (await act(() => api('api/equipment', { method: 'POST', body: { ...formData(ev.target), plant_id: e.plant_id, parent_id: e.id } }), 'Alalaite lisätty')) { const s = eqOpen(); s.add(e.id); saveEqOpen(s); viewEquipment(id); }
  });
  $('#ef').onsubmit = async (ev) => { ev.preventDefault(); if (await act(() => api(`api/equipment/${id}`, { method: 'PUT', body: formData(ev.target) }), 'Tallennettu')) viewEquipment(id); };
  $('#delEq')?.addEventListener('click', async () => { if (confirm('Poistetaanko laite ja sen kuvat?') && await act(() => api(`api/equipment/${id}`, { method: 'DELETE' }), 'Poistettu')) location.hash = `#/plants/${e.plant_id}`; });
  $('#equp')?.addEventListener('change', async (ev) => {
    const fd = new FormData(); [...ev.target.files].forEach((f) => fd.append('files', f)); fd.append('equipment_id', id); fd.append('folder', 'Laitekuvat');
    if (await act(() => api('api/files', { method: 'POST', form: fd }), 'Kuvat ladattu')) viewEquipment(id);
  });
  bindFileDeletes(() => viewEquipment(id));
}
async function viewFiles() {
  const [plants, files] = await Promise.all([api('api/plants'), api('api/files')]);
  const byPlant = {};
  files.filter((f) => !f.equipment_id).forEach((f) => (byPlant[f.plant_id || 0] ||= []).push(f));
  main(`<h1>Tiedostot ja PI-kaaviot</h1>
    <form class="panel actions" id="upf"><select name="plant_id" style="width:auto"><option value="">Yleiset (ei laitosta)</option>${plants.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>
      <input name="folder" list="folders" value="PI-kaaviot" style="max-width:200px"><datalist id="folders"><option>PI-kaaviot</option><option>Sähkökaaviot</option><option>Ohjeet</option></datalist>
      <input type="file" name="files" multiple accept="image/*,application/pdf,.dwg,.dxf" style="max-width:300px"><button class="btn primary">⬆ Lataa</button></form>
    ${[...plants.map((p) => [p.id, p.name]), [0, 'Yleiset']].filter(([pid]) => byPlant[pid]).map(([pid, name]) => `<div class="panel"><h2 style="margin-top:0">🏭 ${esc(name)}</h2>${filesByFolder(byPlant[pid])}</div>`).join('') || '<p class="muted">Ei tiedostoja.</p>'}
    <p class="muted small">Laitekohtaiset kuvat löytyvät kunkin laitepositiota sivulta.</p>`);
  $('#upf').onsubmit = async (e) => { e.preventDefault(); if (await act(() => api('api/files', { method: 'POST', form: new FormData(e.target) }), 'Ladattu')) viewFiles(); };
  bindFileDeletes(viewFiles);
}

// ======================= Työmaaluvat =======================
async function viewSitePermits(_, __, soft) {
  const list = await api('api/site-permits');
  const now = new Date().toISOString();
  let form = '';
  if (isContractorAdmin()) {
    const [customers, users] = await Promise.all([api('api/org/links'), api('api/users')]);
    form = customers.length ? `<form class="panel" id="spf"><h3>Hae työmaalupaa</h3><div class="grid cols-3">
      <div class="field"><label>Tilaaja</label><select name="customer_id">${customers.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
      <div class="field"><label>Alkaen</label><input type="datetime-local" name="valid_from" value="${toLocalInput(isoIn(0))}" required></div>
      <div class="field"><label>Asti</label><input type="datetime-local" name="valid_to" value="${toLocalInput(isoIn(24 * 30))}" required></div>
      <div class="field"><label>Perehdytyspäivä</label><input type="date" name="induction_date"></div>
      <div class="field" style="grid-column: span 2"><label>Kortit ja pätevyydet</label><input name="card_info" placeholder="Työturvallisuuskortti, tulityökortti, …"></div></div>
      <label>Työntekijät</label><div class="checks">${users.filter((u) => u.active).map((u) => `<label class="check"><input type="checkbox" data-multi="1" name="worker_ids" value="${u.id}"> ${esc(u.name)}</label>`).join('')}</div>
      <div class="field" style="margin-top:.6rem"><label>Lisätiedot</label><input name="notes"></div>
      <button class="btn primary">Lähetä hakemus</button></form>` : '<div class="alert warn">Liitä yrityksesi tilaajaan <a href="#/settings">asetuksissa</a> ennen hakemista.</div>';
  }
  (soft ? keepScroll : main)(`<h1>Työmaaluvat</h1>
    ${isCustomer() ? `<p class="muted">Asetus: ${ME.org.settings.requireSitePermit ? 'työlupaa ei voi myöntää urakoitsijan henkilölle ilman voimassa olevaa työmaalupaa.' : 'työmaalupaa ei vaadita työluvan myöntämiseen.'}</p>` : ''}
    ${form}
    <div class="panel table-wrap"><table><thead><tr><th>Henkilö</th>${isCustomer() ? '<th>Urakoitsija</th>' : '<th>Tilaaja</th>'}<th>Voimassa</th><th>Perehdytys</th><th>Kortit</th><th>Tila</th><th></th></tr></thead><tbody>
    ${list.map((s) => {
    const valid = s.status === 'approved' && s.valid_from <= now && s.valid_to >= now;
    const st = s.status === 'approved' && s.valid_to < now ? ['Vanhentunut', 'muted'] : SITE_STATUS[s.status];
    return `<tr><td>${esc(s.worker_name)}</td><td>${esc(isCustomer() ? s.contractor_name : s.customer_name)}</td><td class="nowrap">${fmtDate(s.valid_from)} – ${fmtDate(s.valid_to)}</td>
      <td>${s.induction_date ? fmtDate(s.induction_date) : '–'}</td><td class="small">${esc(s.card_info || '')}${s.notes ? `<br><span class="muted">${esc(s.notes)}</span>` : ''}</td>
      <td>${tag(...st)} ${valid ? '✅' : ''}</td>
      <td class="nowrap">${isManager() && s.status === 'pending' ? `<button class="btn small ok" data-sp="${s.id}" data-a="approve">Hyväksy</button> <button class="btn small danger" data-sp="${s.id}" data-a="reject">Hylkää</button>` : ''}
        ${isManager() && s.status === 'approved' ? `<button class="btn small danger" data-sp="${s.id}" data-a="revoke">Peru</button>` : ''}</td></tr>`;
  }).join('') || '<tr><td colspan="7" class="muted">Ei työmaalupia.</td></tr>'}</tbody></table></div>`);
  $('#spf')?.addEventListener('submit', async (e) => { e.preventDefault(); if (await act(() => api('api/site-permits', { method: 'POST', body: formData(e.target) }), 'Hakemus lähetetty')) { e.target.removeAttribute('data-dirty'); viewSitePermits(); } });
  $$('[data-sp]').forEach((b) => (b.onclick = async () => {
    const notes = b.dataset.a === 'approve' ? undefined : prompt('Perustelu (valinnainen)') ?? undefined;
    if (await act(() => api(`api/site-permits/${b.dataset.sp}/${b.dataset.a}`, { method: 'POST', body: { notes } }))) viewSitePermits(null, null, true);
  }));
}

// ======================= Työtunnit =======================
async function viewHours(_, query, soft) {
  const qs = new URLSearchParams({ ...(query.work_number ? { work_number: query.work_number } : {}), ...(query.warnings ? { warnings: 1 } : {}) });
  const list = await api('api/hours?' + qs);
  let top = '';
  if (isCustomer()) {
    const sum = await api('api/hours/summary');
    top = `<h2>Työnumeroille kertyneet tunnit</h2><div class="panel table-wrap"><table><thead><tr><th>Työnumero</th><th>Työ</th><th>Toimittajat</th><th class="right">Kuitattu h</th><th class="right">Kuittaamatta h</th><th>Varoitukset</th></tr></thead><tbody>
      ${sum.map((s) => `<tr class="click" data-href="#/hours?work_number=${encodeURIComponent(s.work_number)}"><td class="mono">${esc(s.work_number)}</td><td>${esc(s.title || '')}</td><td class="small">${esc(s.contractors || '')}</td>
        <td class="right">${fmtH(s.approved_hours)}</td><td class="right">${fmtH(s.pending_hours)}</td><td>${s.warnings ? tag(`⚠ ${s.warnings}`, 'danger') : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Ei tunteja.</td></tr>'}</tbody></table></div>`;
  } else {
    const customers = await api('api/org/links');
    const users = isContractorAdmin() ? (await api('api/users')).filter((u) => u.active) : [];
    const myPermits = await api('api/permits?status=approved');
    top = customers.length ? `<form class="panel" id="hf"><h3>Kirjaa työtunnit</h3><div class="grid cols-3">
      <div class="field"><label>Tilaaja</label><select name="customer_id">${customers.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
      ${isContractorAdmin() ? `<div class="field"><label>Työntekijä</label><select name="worker_id">${users.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join('')}</select></div>` : ''}
      <div class="field"><label>Työnumero</label><input name="work_number" list="wnums" required><datalist id="wnums">${[...new Set(myPermits.map((p) => p.work_number).filter(Boolean))].map((w) => `<option>${esc(w)}</option>`).join('')}</datalist></div>
      <div class="field"><label>Alku</label><input type="datetime-local" name="start_at" required value="${toLocalInput(new Date(new Date().setHours(7, 0, 0, 0)).toISOString())}"></div>
      <div class="field"><label>Loppu</label><input type="datetime-local" name="end_at" required value="${toLocalInput(new Date(new Date().setHours(15, 30, 0, 0)).toISOString())}"></div>
      <div class="field"><label>Kuvaus</label><input name="description"></div></div>
      <button class="btn primary">Kirjaa tunnit</button> <span class="hint">Järjestelmä varoittaa, jos tunneille ei ole voimassa olevaa työlupaa.</span></form>` : '<div class="alert warn">Yritystä ei ole liitetty tilaajaan.</div>';
  }
  (soft ? keepScroll : main)(`<div class="topbar"><h1>${role() === 'worker' ? 'Omat tunnit' : 'Työtunnit'}</h1>
      ${query.work_number ? `<span>${tag('Työnumero ' + query.work_number, 'info')} <a href="#/hours">näytä kaikki</a></span>` : ''}
      <a class="btn small" href="#/hours?${query.warnings ? '' : 'warnings=1'}">${query.warnings ? 'Näytä kaikki' : '⚠ Vain varoitukset'}</a></div>
    ${top}
    <h2>Kirjaukset</h2>
    <div class="panel table-wrap"><table><thead><tr><th>Pvm</th><th>Henkilö</th><th>${isCustomer() ? 'Toimittaja' : 'Tilaaja'}</th><th>Työnumero</th><th class="right">h</th><th>Kuvaus</th><th>Tila</th><th></th></tr></thead><tbody>
    ${list.map((h) => `<tr class="${h.warning && h.status !== 'rejected' ? 'warnrow' : ''}"><td class="nowrap">${fmt(h.start_at)}<br><span class="muted small">– ${new Date(h.end_at).toLocaleTimeString('fi-FI', { hour: '2-digit', minute: '2-digit' })}</span></td>
      <td>${esc(h.worker_name)}</td><td>${esc(isCustomer() ? h.contractor_name : h.customer_name)}</td><td class="mono">${esc(h.work_number)}</td><td class="right">${fmtH(h.hours)}</td>
      <td class="small">${esc(h.description || '')}${h.warning ? `<div style="color:var(--danger)">⚠ ${esc(h.warning)}</div>` : ''}</td><td>${tag(...HOUR_STATUS[h.status])}</td>
      <td class="nowrap">${isManager() && h.status === 'submitted' ? `<button class="btn small ok" data-h="${h.id}" data-a="approve">Kuittaa</button> <button class="btn small danger" data-h="${h.id}" data-a="reject">Hylkää</button>` : ''}
        ${!isCustomer() && h.status === 'submitted' ? `<button class="btn small ghost" data-hdel="${h.id}">Poista</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Ei kirjauksia.</td></tr>'}
    </tbody></table></div>`);
  $('#hf')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await act(() => api('api/hours', { method: 'POST', body: formData(e.target) }));
    if (r) { toast(r.warning ? `Kirjattu ${fmtH(r.hours)} h – VAROITUS: ${r.warning}` : `Kirjattu ${fmtH(r.hours)} h`, r.warning ? 'warning' : 'success'); e.target.removeAttribute('data-dirty'); viewHours(null, query, true); }
  });
  $$('[data-h]').forEach((b) => (b.onclick = async () => { if (await act(() => api(`api/hours/${b.dataset.h}/${b.dataset.a}`, { method: 'POST' }))) viewHours(null, query, true); }));
  $$('[data-hdel]').forEach((b) => (b.onclick = async () => { if (confirm('Poistetaanko kirjaus?') && await act(() => api(`api/hours/${b.dataset.hdel}`, { method: 'DELETE' }))) viewHours(null, query, true); }));
}

// ======================= Käyttäjät =======================
async function viewUsers() {
  const users = await api('api/users');
  const roles = isAdmin() ? ['admin', 'supervisor', 'engineer', 'operator'] : ['worker', 'contractor_admin'];
  main(`<h1>${isAdmin() ? 'Käyttäjät' : 'Henkilöstö'}</h1>
    ${isContractorAdmin() ? `<div class="alert info">Lisää työntekijä henkilöstöön. Työntekijä luo itse tunnuksensa kirjautumissivun <b>Työntekijä</b>-välilehdellä samalla sähköpostilla ja yrityskoodilla <b class="mono">${esc(ME.org.join_code)}</b>.</div>` : ''}
    <div class="panel table-wrap"><table><thead><tr><th>Nimi</th><th>Sähköposti</th><th>Puhelin</th><th>Rooli</th><th>Tila</th><th></th></tr></thead><tbody>
      ${users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td class="nowrap">${esc(u.phone || '')} <button class="btn small ghost" data-phone="${u.id}" data-cur="${esc(u.phone || '')}" title="Muokkaa puhelinnumeroa">✎</button></td>
        <td><select data-role="${u.id}" ${u.id === ME.user.id ? 'disabled' : ''}>${roles.map((r) => `<option value="${r}" ${sel(r, u.role)}>${ROLES[r]}</option>`).join('')}</select></td>
        <td>${!u.active ? tag('Poistettu käytöstä', 'muted') : u.registered ? tag('Aktiivinen', 'ok') : tag('Ei vielä tunnusta', 'warn')}</td>
        <td class="nowrap">${u.id !== ME.user.id ? `<button class="btn small" data-toggle="${u.id}" data-active="${u.active}">${u.active ? 'Poista käytöstä' : 'Ota käyttöön'}</button>` : ''}
          ${isAdmin() && u.id !== ME.user.id ? ` <button class="btn small ghost" data-pw="${u.id}">Vaihda salasana</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
    <form class="panel" id="uf" style="max-width:720px"><h3>${isAdmin() ? 'Lisää käyttäjä' : 'Lisää työntekijä'}</h3><div class="grid cols-2">
      <div class="field"><label>Nimi</label><input name="name" required></div><div class="field"><label>Sähköposti</label><input name="email" type="email" required></div>
      <div class="field"><label>Puhelin</label><input name="phone"></div>
      <div class="field"><label>Rooli</label><select name="role">${roles.map((r) => `<option value="${r}">${ROLES[r]}</option>`).join('')}</select></div>
      ${isAdmin() ? '<div class="field"><label>Alkusalasana (väh. 8 merkkiä)</label><input name="password" minlength="8" required></div>' : ''}</div>
      <button class="btn primary">Lisää</button></form>`);
  $('#uf').onsubmit = async (e) => { e.preventDefault(); if (await act(() => api('api/users', { method: 'POST', body: formData(e.target) }), 'Lisätty')) viewUsers(); };
  $$('[data-role]').forEach((s) => (s.onchange = () => act(() => api(`api/users/${s.dataset.role}`, { method: 'PUT', body: { role: s.value } }), 'Rooli vaihdettu')));
  $$('[data-toggle]').forEach((b) => (b.onclick = async () => { if (await act(() => api(`api/users/${b.dataset.toggle}`, { method: 'PUT', body: { active: b.dataset.active !== '1' } }))) viewUsers(); }));
  $$('[data-phone]').forEach((b) => (b.onclick = async () => { const ph = prompt('Puhelinnumero', b.dataset.cur); if (ph !== null && await act(() => api(`api/users/${b.dataset.phone}`, { method: 'PUT', body: { phone: ph.trim() } }), 'Tallennettu')) viewUsers(); }));
  $$('[data-pw]').forEach((b) => (b.onclick = async () => { const pw = prompt('Uusi salasana (väh. 8 merkkiä)'); if (pw) await act(() => api(`api/users/${b.dataset.pw}`, { method: 'PUT', body: { password: pw } }), 'Salasana vaihdettu'); }));
}

// ======================= Asetukset =======================
async function viewSettings() {
  const [links, orgUsers] = await Promise.all([api('api/org/links'), isAdmin() ? api('api/users') : Promise.resolve([])]);
  const s = ME.org.settings || {};
  const boardUrl = ME.org.display_token ? `${new URL('board.html', location.href).href.split('#')[0]}?t=${ME.org.display_token}` : '';
  main(`<h1>Asetukset</h1>
    <div class="grid cols-2">
      <div class="panel"><h3>Ulkoasu ja ilmoitukset</h3>
        <p>${themeSwitch().replace('id="themeToggle"', 'id="themeToggle2"')}</p>
        <p class="muted small">Tumma tila on oletus, jotta näyttö ei hohda pimeässä valvomossa.</p>
        <button class="btn" id="push">🔔 Ota push-ilmoitukset käyttöön</button> <button class="btn ghost small" id="pushTest">Lähetä testi</button>
        <p class="hint">iPhonessa ja iPadissa lisää sovellus ensin kotivalikkoon (Jaa → Lisää Koti-valikkoon), jolloin push-ilmoitukset toimivat.</p>
        <h3>Oma puhelinnumero</h3><form id="phf" data-nodirty class="actions"><input name="phone" value="${esc(ME.user.phone || '')}" placeholder="040 123 4567" style="max-width:220px"><button class="btn">Tallenna</button></form>
        <p class="hint">Näkyy luvalla ja hälytyksessä, jotta sinulle voidaan soittaa.</p>
        <h3>Vaihda salasana</h3><form id="pwf" data-nodirty><div class="field"><input type="password" name="current" placeholder="Nykyinen salasana" required></div>
          <div class="field"><input type="password" name="password" placeholder="Uusi salasana (väh. 8)" minlength="8" required></div><button class="btn">Vaihda</button></form>
      </div>
      ${isManager() ? lockSettingsPanel() : ''}
      ${isCustomer() && (depts().length || isAdmin()) ? deptSettingsPanel() : ''}
      <div class="panel"><h3>Yritys</h3><dl class="kv"><dt>Nimi</dt><dd>${esc(ME.org.name)}</dd><dt>Y-tunnus</dt><dd>${esc(ME.org.business_id || '–')}</dd>
        ${ME.org.join_code ? `<dt>${isCustomer() ? 'Liittymiskoodi urakoitsijoille' : 'Yrityskoodi työntekijöille'}</dt><dd class="mono" style="font-size:1.2rem;color:var(--accent)">${esc(ME.org.join_code)}</dd>` : ''}</dl>
        <h3>${isCustomer() ? 'Urakoitsijat' : 'Tilaajat'}</h3>${links.map((l) => `<div>• ${esc(l.name)} <span class="muted small">${esc(l.business_id || '')}</span></div>`).join('') || '<p class="muted">Ei vielä yhtään.</p>'}
        ${isContractorAdmin() ? '<form id="lf" class="actions" style="margin-top:.6rem"><input name="code" placeholder="Tilaajan liittymiskoodi" required style="max-width:240px"><button class="btn primary">Liity tilaajaan</button></form>' : ''}
      </div>
      ${isAdmin() ? `<form class="panel" id="sf"><h3>Toimintasäännöt</h3>
        <label class="check"><input type="checkbox" name="requireSitePermit" ${s.requireSitePermit ? 'checked' : ''}> Työmaalupa vaaditaan: työlupaa ei voi myöntää urakoitsijan henkilölle ilman voimassa olevaa työmaalupaa</label>
        <label class="check"><input type="checkbox" name="hourWarnings" ${s.hourWarnings ? 'checked' : ''}> Varoita tuntikirjauksista, joille ei ole voimassa olevaa työlupaa</label>
        <div class="field" style="margin-top:.6rem"><label>Käsiventtiilien todistuskuva NET-lukituksessa</label>
          <select name="netPhotoPolicy" style="max-width:520px">
            <option value="required" ${sel('required', s.netPhotoPolicy)}>Pakollinen – kohtaa ei voi kuitata ilman kuvaa</option>
            <option value="recommended" ${sel('recommended', s.netPhotoPolicy)}>Vahva suositus – ohitus vaatii vahvistuksen ja jää näkyviin</option></select></div>
        <div class="field" style="margin-top:.6rem"><label>Lukon numero NET-lukituksessa (NFC-tagi tai käsin)</label>
          <select name="lockNoPolicy" style="max-width:520px">
            <option value="required" ${sel('required', s.lockNoPolicy)}>Pakollinen – jokaiseen kohtaan luetaan lukon tagi tai syötetään numero</option>
            <option value="optional" ${sel('optional', s.lockNoPolicy)}>Valinnainen – kohdan voi kuitata ilman lukkoa</option></select>
          <div class="hint">Lukkojen tagit rekisteröidään <a href="#/locks">lukkorekisteriin</a>.</div></div>
        <div class="field" style="margin-top:.6rem"><label>Aikataulutettu NET-lista operaattorien tabletille (minuuttia ennen lukituksen alkua)</label><input type="number" name="netSendLeadMinutes" min="0" max="1440" value="${s.netSendLeadMinutes ?? 60}" style="max-width:140px">
          <div class="hint">Operaattorit saavat ilmoituksen, kun lista siirtyy lukittavaksi. 0 = alkuhetkellä.</div></div>
        <div class="field" style="margin-top:.6rem"><label>Varoita vanhenevasta työluvasta (minuuttia ennen)</label><input type="number" name="expiryWarnMinutes" min="5" value="${s.expiryWarnMinutes}" style="max-width:140px"></div>
        <button class="btn primary">Tallenna</button></form>
      ${alarmSettingsPanel(orgUsers)}
      <div class="panel"><h3>📺 Valvomonäyttö</h3><p class="muted small">Avaa osoite TV:ssä tai valvomon näytöllä. Näyttö päivittyy reaaliajassa eikä vaadi kirjautumista. Pidä osoite vain omassa käytössä.</p>
        <input readonly value="${esc(boardUrl)}" id="boardUrl" onclick="this.select()"><div class="actions" style="margin-top:.6rem"><a class="btn" target="_blank" href="${esc(boardUrl)}">Avaa</a><button class="btn ghost" id="newToken">Luo uusi osoite</button></div></div>` : ''}
    </div>`);
  const t2 = $('#themeToggle2'); t2.onchange = () => { setTheme(t2.checked ? 'dark' : 'light'); const t = $('#themeToggle'); if (t) t.checked = t2.checked; };
  $('#push').onclick = enablePush;
  $('#pushTest').onclick = () => act(() => api('api/push/test', { method: 'POST' }));
  $('#pwf').onsubmit = async (e) => { e.preventDefault(); if (await act(() => api('api/auth/password', { method: 'POST', body: formData(e.target) }), 'Salasana vaihdettu')) e.target.reset(); };
  $('#lf')?.addEventListener('submit', async (e) => { e.preventDefault(); if (await act(() => api('api/org/links', { method: 'POST', body: formData(e.target) }), 'Liitetty tilaajaan')) viewSettings(); });
  $('#sf')?.addEventListener('submit', async (e) => { e.preventDefault(); if (await act(() => api('api/org', { method: 'PUT', body: { settings: formData(e.target) } }), 'Asetukset tallennettu')) { await refreshMe(); viewSettings(); } });
  bindDeptSettings();
  bindLockSettings();
  bindAlarmSettings();
  $('#phf').onsubmit = async (e) => { e.preventDefault(); if (await act(() => api('api/me/prefs', { method: 'PUT', body: { phone: e.target.phone.value } }), 'Puhelinnumero tallennettu')) await refreshMe(); };
  $('#newToken')?.addEventListener('click', async () => { if (confirm('Vanha näyttöosoite lakkaa toimimasta. Jatketaanko?') && await act(() => api('api/org/display-token', { method: 'POST' }))) { await refreshMe(); viewSettings(); } });
}

// ======================= Lukkorekisteri (NFC-tagit) =======================
// Seuraava vapaa lukon numero ehdotukseksi: suurin "L-123"-muotoinen + 1
function nextLockNo(locks) {
  let best = null;
  for (const l of locks) {
    const m = /^(.*?)(\d+)$/.exec(l.lock_no);
    if (m && (!best || Number(m[2]) > best.n)) best = { p: m[1], n: Number(m[2]), w: m[2].length };
  }
  return best ? `${best.p}${String(best.n + 1).padStart(best.w, '0')}` : 'L-1';
}
/** Uusi lukko: luetaan avaimen tagi, annetaan lukolle numero ja tallennetaan rekisteriin. Palauttaa tallennetun lukon tai null. */
async function newLockDialog() {
  const locks = await api('api/locks');
  return new Promise((resolve) => {
    const ctrl = new AbortController();
    const el = document.createElement('div');
    el.className = 'modal-back';
    el.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-label="Uusi lukko">
      <h2>🔑 Uusi lukko</h2>
      ${NFC_SUPPORTED ? `<div class="nfc-wait" id="nlState"><span class="nfc-icon">📶</span><div><b>Lue uuden lukon avaimen tagi</b><div class="small muted">Lähennä tagi laitteen takapuolelle</div></div></div>`
        : `<div class="alert info small">${esc(NFC_LIMIT)} Syötä tagin tunniste (UID) käsin, esim. tagin mukana tulleesta listasta.</div>`}
      <form id="nlf" data-nodirty>
        <div class="field"><label>Tagin tunniste (UID)</label><input name="uid" class="mono" required placeholder="${NFC_SUPPORTED ? 'täyttyy, kun tagi luetaan' : '04:a2:1b:...'}" autocomplete="off" ${NFC_SUPPORTED ? 'readonly' : ''}></div>
        <div class="field"><label>Lukon numero</label><input name="lock_no" required value="${esc(nextLockNo(locks))}" autocomplete="off"></div>
        <div class="field"><label>Lisätieto (valinnainen)</label><input name="note" placeholder="esim. punainen, sähkö, kaappi 2"></div>
        <div id="nlMsg"></div>
        <div class="actions" style="justify-content:flex-end;margin-top:.8rem"><button type="button" class="btn" data-cancel>Peruuta</button><button class="btn primary" id="nlSave" ${NFC_SUPPORTED ? 'disabled' : ''}>Tallenna lukko</button></div>
      </form>
    </div>`;
    document.body.appendChild(el);
    const f = $('#nlf', el);
    let finished = false;
    const done = (v) => { if (finished) return; finished = true; ctrl.abort(); el.remove(); resolve(v); };
    const msg = (html, cls = 'info') => { $('#nlMsg', el).innerHTML = html ? `<div class="alert ${cls} small">${html}</div>` : ''; };
    $('[data-cancel]', el).onclick = () => done(null);
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(null); });
    el.addEventListener('click', (e) => { if (e.target === el) done(null); });
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { const l = await api('api/locks', { method: 'POST', body: formData(f) }); toast(`Lukko ${l.lock_no} lisätty`, 'success'); done(l); }
      catch (err) { msg(esc(err.message), 'danger'); }
    };
    if (NFC_SUPPORTED) {
      nfcScan(ctrl.signal, (t) => {
        if (!t.uid) return msg('Tagi ei kerro tunnistettaan (UID). Kokeile toista tagia.', 'warn');
        const uidNorm = t.uid.toLowerCase();
        const old = locks.find((l) => l.uid === uidNorm);
        if (old) { navigator.vibrate?.([80, 60, 80]); return msg(`Tämä tagi on jo lukolla <b>${esc(old.lock_no)}</b>. Lue uuden lukon tagi.`, 'danger'); }
        navigator.vibrate?.(150);
        f.uid.value = t.uid;
        if (t.text && !locks.some((l) => l.lock_no.toLowerCase() === t.text.toLowerCase())) f.lock_no.value = t.text;
        $('#nlState', el).classList.add('ok');
        $('#nlState b', el).textContent = 'Tagi luettu';
        $('#nlState .small', el).textContent = 'Anna lukolle numero alla';
        $('#nlSave', el).disabled = false;
        msg('Anna lukolle numero ja tallenna.', 'ok');
        f.lock_no.focus(); f.lock_no.select();
      }, () => msg('Tagia ei voitu lukea. Pidä tagi paikallaan laitteen takana.', 'warn'))
        .catch((e) => {
          if (e?.name === 'AbortError' || finished) return;
          $('#nlState', el).outerHTML = `<div class="alert warn small">${esc(nfcError(e))} Syötä tunniste käsin.</div>`;
          f.uid.readOnly = false; $('#nlSave', el).disabled = false;
        });
    } else setTimeout(() => f.uid.focus(), 50);
  });
}
// Asetukset → Lukot: uusien lukkojen lisäys (pääkäyttäjä ja työnjohto)
function lockSettingsPanel() {
  return `<div class="panel"><h3>🔑 Lukot</h3>
    <p class="muted small">Jokaisen lukon avaimessa on NFC-tagi. Lisää uusi lukko painamalla <b>Uusi lukko</b>, lue avaimen tagi ja anna lukolle numero. Sen jälkeen lukon numero tulee lukituksessa tagista automaattisesti.</p>
    <p id="lockCount" class="small muted"></p>
    <div class="actions"><button class="btn primary" id="newLock">+ Uusi lukko</button><a class="btn" href="#/locks">Kaikki lukot</a></div>
  </div>`;
}
async function bindLockSettings() {
  const btn = $('#newLock');
  if (!btn) return;
  const count = async () => { const ls = await api('api/locks'); $('#lockCount').textContent = `Rekisterissä ${ls.length} lukkoa, joista ${ls.filter((l) => l.in_use).length} käytössä.`; };
  btn.onclick = async () => { if (await newLockDialog()) count(); };
  count().catch(() => {});
}
async function viewLocks() {
  const locks = await api('api/locks');
  main(`<div class="topbar"><a class="btn" href="#/settings">← Asetukset</a><h1>🔑 Lukot</h1><button class="btn primary" id="newLock2">+ Uusi lukko</button></div>
    <p class="muted">Rekisteröity tagi kertoo lukon numeron, kun operaattori painaa Lukitse ja lukee tagin. Sama lukko ei voi olla kiinni kahdessa kohdassa yhtä aikaa.
      ${NFC_SUPPORTED ? 'Painike ✍ kirjoittaa lukon numeron myös tagiin, jolloin tagi toimii ilman rekisteriäkin.' : ''}</p>
    ${NFC_SUPPORTED ? '' : `<div class="alert info small">${esc(NFC_LIMIT)}</div>`}
    <div class="panel"><h3>Rekisteröidyt lukot (${locks.length})</h3>
      <input id="lockFilter" placeholder="Hae numerolla, tunnisteella tai lisätiedolla" style="margin-bottom:.6rem">
      <div class="lock-list">${locks.map((l) => `<div class="lock-row" data-q="${esc(`${l.lock_no} ${l.uid} ${l.note || ''}`.toLowerCase())}">
        <b class="lock-no">${esc(l.lock_no)}</b><span class="mono small muted">${esc(l.uid)}</span><span class="small">${esc(l.note || '')}</span>
        <span>${l.in_use ? `<a href="#/nets/${l.in_use.net_id}">${tag(`Käytössä: ${l.in_use.number || ''} · ${l.in_use.point}`, 'warn')}</a>` : tag('Vapaa', 'ok')}</span>
        <span class="actions" style="flex-wrap:nowrap">${NFC_SUPPORTED ? `<button class="btn small ghost" data-writelock="${esc(l.lock_no)}" title="Kirjoita numero tagiin">✍</button>` : ''}<button class="btn small ghost" data-dellock="${l.id}" title="Poista rekisteristä">✕</button></span></div>`).join('') || '<p class="muted">Ei vielä lukkoja. Lisää ensimmäinen painamalla Uusi lukko.</p>'}</div>
      <div id="nfcMsg"></div>
    </div>`);
  $('#newLock2').onclick = async () => { if (await newLockDialog()) viewLocks(); };
  $('#lockFilter').oninput = (e) => { const v = e.target.value.toLowerCase().trim(); $$('.lock-row').forEach((r) => (r.hidden = !!v && !r.dataset.q.includes(v))); };
  $$('[data-dellock]').forEach((b) => (b.onclick = async () => { if (confirm('Poistetaanko lukko rekisteristä?') && await act(() => api(`api/locks/${b.dataset.dellock}`, { method: 'DELETE' }))) viewLocks(); }));
  const msg = (html, cls = 'info') => { $('#nfcMsg').innerHTML = html ? `<div class="alert ${cls} small" style="margin-top:.6rem">${html}</div>` : ''; };
  let ctrl = null;
  window.addEventListener('hashchange', () => ctrl?.abort(), { once: true });
  $$('[data-writelock]').forEach((b) => (b.onclick = async () => {
    const no = b.dataset.writelock;
    ctrl?.abort(); ctrl = new AbortController();
    msg(`✍ Lähennä lukon ${esc(no)} tagi kirjoittaaksesi numeron siihen…`);
    try {
      await new NDEFReader().write({ records: [{ recordType: 'text', lang: 'fi', data: no }] }, { signal: ctrl.signal });
      navigator.vibrate?.(150);
      msg(`✔ Numero <b>${esc(no)}</b> kirjoitettu tagiin.`, 'ok');
    } catch (e) { if (e?.name !== 'AbortError') msg(esc(nfcError(e)), 'danger'); }
  }));
}

// Osastovalinta (jokainen tilaajan käyttäjä itselleen) ja osastojen ylläpito (pääkäyttäjä)
function deptSettingsPanel() {
  const chosen = new Set(selectedDepts());
  return `<div class="panel" id="deptPanel"><h3>🏷 Tarkasteltavat osastot</h3>
    ${depts().length ? `<p class="muted small">Valitse osastot, joiden työluvat ja NET-tilat näet tilannekuvassa ja listoissa. Jos mitään ei ole valittu, näet kaikki. Osastoon kohdistamattomat työt näkyvät aina.</p>
      <form id="deptf" data-nodirty><div class="checks">${depts().map((d) => `<label class="check"><input type="checkbox" name="dept" value="${d.id}" ${chosen.has(d.id) ? 'checked' : ''}> ${esc(d.name)}</label>`).join('')}</div>
      <div class="actions" style="margin-top:.6rem"><button class="btn primary">Tallenna valinta</button><button type="button" class="btn ghost" id="deptAll">Näytä kaikki</button></div></form>`
    : '<p class="muted small">Osastoja ei ole vielä määritetty. Lisää ne alla, niin käyttäjät voivat rajata näkymänsä esim. tuotantolinjan mukaan.</p>'}
    ${isAdmin() ? `<h3 style="margin-top:1rem">Osastojen ylläpito</h3>
      ${depts().map((d) => `<div class="actions" style="margin-bottom:.3rem"><span style="flex:1">${esc(d.name)}</span><button class="btn small ghost" data-drename="${d.id}">Nimeä</button><button class="btn small ghost" data-ddel="${d.id}">Poista</button></div>`).join('')}
      <form id="deptAdd" class="actions" data-nodirty style="margin-top:.4rem"><input name="name" placeholder="esim. Linja 2 tai Kattilalaitos" required style="max-width:260px"><button class="btn">+ Lisää osasto</button></form>
      <p class="hint">Kohdista osasto laitteelle (Laitokset ja konekanta), niin alalaitteet perivät sen ja uudet luvat saavat osaston automaattisesti.</p>` : ''}
  </div>`;
}
function bindDeptSettings() {
  const done = async () => { await refreshMe(); viewSettings(); };
  const save = async (ids) => { if (await act(() => api('api/me/prefs', { method: 'PUT', body: { departments: ids } }), 'Osastovalinta tallennettu')) done(); };
  $('#deptf')?.addEventListener('submit', (e) => { e.preventDefault(); save($$('#deptf [name=dept]').filter((c) => c.checked).map((c) => Number(c.value))); });
  $('#deptAll')?.addEventListener('click', () => save([]));
  $('#deptAdd')?.addEventListener('submit', async (e) => { e.preventDefault(); if (await act(() => api('api/departments', { method: 'POST', body: formData(e.target) }), 'Osasto lisätty')) done(); });
  $$('[data-drename]').forEach((b) => (b.onclick = async () => {
    const name = prompt('Osaston nimi', deptName(b.dataset.drename));
    if (name && await act(() => api(`api/departments/${b.dataset.drename}`, { method: 'PUT', body: { name } }), 'Tallennettu')) done();
  }));
  $$('[data-ddel]').forEach((b) => (b.onclick = async () => {
    if (confirm(`Poistetaanko osasto ${deptName(b.dataset.ddel)}? Sen luvat, NET-listat ja laitteet jäävät ilman osastoa ja näkyvät kaikille.`)
      && await act(() => api(`api/departments/${b.dataset.ddel}`, { method: 'DELETE' }), 'Osasto poistettu')) done();
  }));
}

async function viewNotifications() {
  const list = await api('api/notifications');
  main(`<div class="topbar"><h1>Ilmoitukset</h1><button class="btn" id="readAll">Merkitse luetuiksi</button></div>
    <div class="panel" style="padding:0">${list.map((n) => `<a class="notif ${n.read ? '' : 'unread'}" href="${esc(n.link || '#/notifications')}">
      <div>${n.level === 'danger' ? '🚨' : n.level === 'warning' ? '⚠' : n.level === 'success' ? '✅' : 'ℹ'} <b>${esc(n.title)}</b></div>
      <div class="small">${esc(n.body || '')}</div><div class="small muted">${fmt(n.created_at.includes('T') ? n.created_at : n.created_at.replace(' ', 'T') + 'Z')}</div></a>`).join('') || '<p class="muted" style="padding:1rem">Ei ilmoituksia.</p>'}</div>`);
  $('#readAll').onclick = async () => { await act(() => api('api/notifications/read', { method: 'POST' })); setUnread(0); viewNotifications(); };
}

// ======================= Hälytä apua =======================
// Rajat: sovellus ei korvaa hätänumeroon soittamista. Soittopainikkeet ja ohjeet näytetään ensin ja ne toimivat
// ilman verkkoa (viimeksi haetut tiedot tallennetaan laitteelle). Hälytys valvomoon lähtee vasta liukukytkimellä.
const SOS_KEY = 'lockout-sos';
const SOS_DEFAULT = { customers: [{ id: null, name: '', numbers: [{ label: 'Yleinen hätänumero', number: '112' }], address: '', instructions: '', safety: '' }], permits: [], kinds: { injury: 'Tapaturma', fire: 'Tulipalo', gas: 'Kaasu- tai kemikaalivuoto', other: 'Muu hätä' }, open: [] };
const sosCtx = () => { try { return JSON.parse(localStorage.getItem(SOS_KEY)) || SOS_DEFAULT; } catch { return SOS_DEFAULT; } };
// Tehdaskartan turvapisteet (lähimmät luvan työkohteesta)
const SAFETY_LABELS = { exit: 'Poistumistie', exit2: 'Toinen poistumistie', stairs: 'Portaat', shower: 'Hätäsuihku', eyewash: 'Silmähuuhde', firstaid: 'Ensiapu', aed: 'Defibrillaattori', alarm: 'Palopainike', hydrant: 'Paloposti', extinguisher: 'Sammutin', assembly: 'Kokoontumispaikka' };
let sos = null; // avoimen hälytysnäkymän tila
const telHref = (n) => 'tel:' + String(n || '').replace(/[^\d+]/g, '');
/** Soitettava numero luvan yhteyshenkilölle: napautus kysyy ensin "Soitetaanko?". */
const callLink = (name, phone) => (phone ? `<a class="call" href="${telHref(phone)}" data-call-name="${esc(name || '')}" data-call-no="${esc(phone)}">📞 ${esc(phone)}</a>` : '');
/** Vapaatekstin puhelinnumerot napautettaviksi (esim. "Timo 040 123 4567"). Teksti on jo esc():llä suojattu. */
const linkPhones = (html) => html.replace(/(\+?\d[\d -]{5,}\d)/g, (m) => (m.replace(/\D/g, '').length >= 7 ? `<a class="call" href="${telHref(m)}" data-call-name="" data-call-no="${m}">📞 ${m}</a>` : m));
document.addEventListener('click', async (e) => {
  const a = e.target.closest('a[data-call-no]');
  if (!a) return;
  e.preventDefault();
  if (await confirm(`Soitetaanko${a.dataset.callName ? ' ' + a.dataset.callName + ',' : ''} ${a.dataset.callNo}?`)) location.href = a.href;
});

async function refreshSosCtx() {
  if (!ME) return;
  try {
    const c = await api('api/alarm/context');
    localStorage.setItem(SOS_KEY, JSON.stringify(c));
    if (sos && !sos.alarm && c.open?.[0]) sos.alarm = c.open[0];
    if (sos) renderSos();
  } catch { /* ei verkkoa: käytetään laitteelle tallennettuja tietoja */ }
}
function mountSos() {
  if ($('#sosBtn')) return;
  const b = document.createElement('button');
  b.id = 'sosBtn';
  b.className = 'sos-btn noprint';
  b.innerHTML = '<span aria-hidden="true">🆘</span> Hälytä apua';
  b.onclick = () => openSos();
  document.body.appendChild(b);
}
/** Avaa hälytysnäkymän. permitId: valmiiksi valittu lupa. learn: avattu tutustumista varten (ei hätää). */
function openSos({ permitId, learn = false } = {}) {
  const c = sosCtx();
  const open = c.open?.find((a) => a.status === 'open');
  sos = { learn, permitId: permitId ?? open?.permit?.id ?? c.permits[0]?.id ?? null, elsewhere: !c.permits.length, kind: null, alarm: open || null,
    customerId: c.customers[0]?.id, sending: false, error: null, clientId: null, retry: null };
  if (permitId) { const p = c.permits.find((x) => x.id === permitId); if (p) sos.customerId = p.org_id; }
  renderSos();
  refreshSosCtx();
}
function closeSos() { clearTimeout(sos?.retry); sos = null; $('#sosView')?.remove(); document.body.classList.remove('sos-open'); }
function sosPermit() { return sos.elsewhere ? null : sosCtx().permits.find((p) => p.id === Number(sos.permitId)) || null; }
function renderSos() {
  if (!sos) return;
  const c = sosCtx();
  const permit = sosPermit();
  const cust = c.customers.find((x) => x.id === (permit?.org_id ?? sos.customerId)) || c.customers[0] || SOS_DEFAULT.customers[0];
  const steps = String(cust.instructions || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const loc = permit ? [['Taso', permit.level], ['Pilari', permit.pillar], ['Lähin ovi', permit.door]] : [];
  const a = sos.alarm;
  const sent = !!a;
  const el = $('#sosView') || Object.assign(document.createElement('div'), { id: 'sosView' });
  // Kenttiin kirjoitettu teksti säilyy uudelleenpiirrossa
  const keep = Object.fromEntries($$('[data-sos-f]', el).map((i) => [i.dataset.sosF, i.value]));
  // Hädässä hälytyksen lähetys heti soittotietojen alle; tutustuttaessa ohjeet ja turvallisuustiedot ensin
  el.className = `sos-view noprint${sos.learn && !sent ? ' learn' : ''}`;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'sosTitle');
  el.innerHTML = `<div class="sos-inner">
    <div class="sos-top"><h1 id="sosTitle">🆘 ${sos.learn && !sent ? 'Hätätilanteen ohjeet ja turvallisuustiedot' : 'Hälytä apua'}</h1><button class="btn" data-sos-close>✕ Sulje</button></div>
    ${sos.learn && !sent ? '<p class="muted">Tutustu ennen työn aloitusta. Hätätilanteessa sama näkymä aukeaa punaisesta Hälytä apua -painikkeesta.</p>' : ''}
    ${c.customers.length > 1 && !permit ? `<div class="field"><label>Tehdas</label><select id="sosCust" ${sent ? 'disabled' : ''}>${c.customers.map((x) => `<option value="${x.id}" ${sel(x.id, cust.id)}>${esc(x.name)}</option>`).join('')}</select></div>` : ''}
    <div class="sos-calls">${cust.numbers.map((n, i) => `<a class="sos-call${i ? ' alt' : ''}" href="${telHref(n.number)}"><span>📞 Soita ${esc(n.number)}</span><small>${esc(n.label || '')}</small></a>`).join('')}</div>
    <div class="sos-say"><h3>Kerro puhelussa</h3><dl class="kv">
      ${cust.address ? `<dt>Osoite</dt><dd><b>${esc(cust.address)}</b></dd>` : ''}
      ${permit ? `<dt>Työ</dt><dd>${esc(permit.number || '')} ${esc(permit.title)}${permit.plant_name ? ` · ${esc(permit.plant_name)}` : ''}${permit.eq_position ? ` · ${esc(permit.eq_position)}` : ''}</dd>
        ${loc.map(([l, v]) => `<dt>${l}</dt><dd>${v ? `<b>${esc(v)}</b>` : '<span class="muted">ei merkitty luvalle</span>'}</dd>`).join('')}
        ${permit.location ? `<dt>Työkohde</dt><dd>${esc(permit.location)}</dd>` : ''}`
    : '<dt>Sijainti</dt><dd>Kerro taso, lähin pilari ja lähin ovi. Katso numerot seiniltä ja pilareista.</dd>'}
      <dt>Mitä tapahtui</dt><dd>Montako loukkaantunutta, onko vaaraa muille</dd>
    </dl></div>
    ${steps.length ? `<div class="sos-howto"><h3>Toimi näin</h3><ol class="sos-steps">${steps.map((s) => `<li>${esc(s.replace(/^\d+[.)]\s*/, ''))}</li>`).join('')}</ol></div>` : ''}
    <div class="sos-safety"><h3>Turvallisuustiedot</h3>
      ${permit?.callpoint ? `<p>🔥 <b>Lähin palopainike:</b> ${esc(permit.callpoint)}. Jos et pysty soittamaan, paina palopainiketta: pelastuslaitos tulee paikalle.</p>`
    : '<p>🔥 Jos et pysty soittamaan, paina lähintä palopainiketta: pelastuslaitos tulee paikalle.</p>'}
      ${permit?.safety_points?.length ? `<table class="ftable sos-points"><tbody>${permit.safety_points.map((i) => `<tr><td>${esc(SAFETY_LABELS[i.key] || SAFETY_LABELS[i.type] || i.type)}</td>
        <td><b>${esc(i.label || '')}</b>${i.cell ? ` · ${esc(i.cell)}` : ''}${i.note ? ` <span class="muted small">${esc(i.note)}</span>` : ''}</td><td class="nowrap">${Number.isFinite(i.meters) ? `~${Math.round(i.meters)} m` : ''}</td></tr>`).join('')}</tbody></table>` : ''}
      ${cust.safety ? `<p style="white-space:pre-wrap">${linkPhones(esc(cust.safety))}</p>` : ''}
      ${permit?.approver_name ? `<p>Luvan myöntäjä: <b>${esc(permit.approver_name)}</b> ${callLink(permit.approver_name, permit.approver_phone)}</p>` : ''}
    </div>
    <div class="panel sos-send"><h2>Hälytys valvomoon ja vuoromestarille</h2>
      ${!ME ? '<div class="alert warn">Kirjaudu sisään, niin voit lähettää hälytyksen sovelluksessa. Soita silti heti hätänumeroon.</div>' : `
      <div class="sos-where">
        ${c.permits.map((p) => `<label class="check"><input type="radio" name="sosWhere" value="${p.id}" ${!sos.elsewhere && Number(sos.permitId) === p.id ? 'checked' : ''} ${sent ? 'disabled' : ''}> Olen työkohteessa: ${esc(p.number || '')} ${esc(p.title)}</label>`).join('')}
        <label class="check"><input type="radio" name="sosWhere" value="" ${sos.elsewhere ? 'checked' : ''} ${sent ? 'disabled' : ''}> Olen muualla</label>
      </div>
      ${sos.elsewhere ? `<div class="grid cols-3 sos-loc">
        <div class="field"><label>Taso</label>${cust.levels?.length
    ? `<select data-sos-f="loc_level" ${sent ? 'disabled' : ''}><option value="">– valitse taso –</option>${cust.levels.map((l) => `<option value="${esc(l)}">${esc(l)}</option>`).join('')}</select>`
    : `<input data-sos-f="loc_level" ${sent ? 'disabled' : ''}>`}</div>
        <div class="field"><label>Pilari</label><input data-sos-f="loc_pillar" list="sosPillars" placeholder="esim. L/24" autocomplete="off" ${sent ? 'disabled' : ''}>
          <datalist id="sosPillars">${(cust.pillars || []).map((p) => `<option value="${esc(p)}">`).join('')}</datalist></div>
        <div class="field"><label>Lähin ovi</label><input data-sos-f="loc_door" ${sent ? 'disabled' : ''}><div class="hint" id="sosDoorHint"></div></div></div>` : ''}
      <div class="kind-btns sos-kinds" role="group" aria-label="Mitä tapahtui (valinnainen)">${Object.entries(c.kinds || SOS_DEFAULT.kinds).map(([k, l]) => `<button type="button" class="btn ${sos.kind === k ? 'on' : ''}" data-sos-kind="${k}" ${sent ? 'disabled' : ''}>${esc(l)}</button>`).join('')}</div>
      <div class="field"><input data-sos-f="note" placeholder="Lisätieto (valinnainen)" maxlength="500" ${sent ? 'disabled' : ''}></div>
      ${sent ? sosStatus(a) : sos.sending ? '<div class="alert info"><b>Lähetetään hälytystä…</b></div>' : `
        ${sos.error ? `<div class="alert danger" role="alert"><b>Hälytys EI lähtenyt valvomoon.</b> Soita hätänumeroon. ${esc(sos.error)} Yritetään uudelleen…</div>` : ''}
        <div class="slide" id="sosSlide" role="slider" tabindex="0" aria-label="Liu'uta oikealle lähettääksesi hälytyksen" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
          <span class="slide-label">Liu'uta oikealle: lähetä hälytys →</span><span class="slide-thumb" aria-hidden="true">🆘</span></div>
        <p class="hint">Hälytys lähtee vasta, kun liu'utat kytkimen loppuun asti. Vahingossa lähtenyt hälytys voidaan perua.</p>`}`}
    </div>
    <p class="small muted sos-note">LOCKOUT ei korvaa hätänumeroon soittamista. Sovelluksen ilmoitus voi viivästyä, jos puhelin on äänettömällä tai verkko ei toimi.</p>
  </div>`;
  if (!el.isConnected) { document.body.appendChild(el); document.body.classList.add('sos-open'); }
  $$('[data-sos-f]', el).forEach((i) => { if (keep[i.dataset.sosF] !== undefined) i.value = keep[i.dataset.sosF]; else if (sent && a) i.value = a[i.dataset.sosF] || ''; });
  $('[data-sos-close]', el).onclick = closeSos;
  $('#sosCust', el)?.addEventListener('change', (e) => { sos.customerId = Number(e.target.value); renderSos(); });
  $$('input[name=sosWhere]', el).forEach((r) => (r.onchange = () => { sos.elsewhere = !r.value; if (r.value) sos.permitId = Number(r.value); renderSos(); }));
  // Lähin ovi haetaan tehdaskartasta tason ja pilarin perusteella (kun kartta on käytössä); kenttää voi korjata käsin
  const findDoor = async () => {
    const lv = $('[data-sos-f=loc_level]', el)?.value, pl = $('[data-sos-f=loc_pillar]', el)?.value.trim(), door = $('[data-sos-f=loc_door]', el);
    if (!ME || !lv || !pl || !door || (door.value && !door.dataset.auto)) return;
    const r = await api(`api/alarm/nearest?customer_id=${encodeURIComponent(cust.id || '')}&level=${encodeURIComponent(lv)}&pillar=${encodeURIComponent(pl)}`).catch(() => null);
    if (r?.door && sos) { door.value = r.door; door.dataset.auto = '1'; $('#sosDoorHint', el).textContent = `Kartalta${r.meters ? `, noin ${Math.round(r.meters)} m` : ''}`; }
  };
  $('[data-sos-f=loc_level]', el)?.addEventListener('change', findDoor);
  $('[data-sos-f=loc_pillar]', el)?.addEventListener('change', findDoor);
  $('[data-sos-f=loc_door]', el)?.addEventListener('input', (e) => { delete e.target.dataset.auto; $('#sosDoorHint', el).textContent = ''; });
  $$('[data-sos-kind]', el).forEach((b) => (b.onclick = () => { sos.kind = sos.kind === b.dataset.sosKind ? null : b.dataset.sosKind; renderSos(); }));
  $('#sosCancel', el)?.addEventListener('click', sosCancel);
  const slide = $('#sosSlide', el);
  if (slide) bindSlide(slide, sendSos);
}
function sosStatus(a) {
  if (a.status === 'cancelled') return `<div class="alert warn" role="status"><b>Hälytys peruttu</b> ${fmtTime(a.ended_at)}${a.ended_by_name ? ` (${esc(a.ended_by_name)})` : ''}: ${esc(a.end_reason || '')}. Vastaanottajat saivat tiedon perumisesta.</div>`;
  if (a.status === 'closed') return `<div class="alert ok" role="status"><b>Tilanne merkitty päättyneeksi</b> ${fmtTime(a.ended_at)}${a.ended_by_name ? ` (${esc(a.ended_by_name)})` : ''}: ${esc(a.end_reason || '')}</div>`;
  return `<div class="alert ok" role="status"><b>✔ Hälytys lähetetty klo ${fmtTime(a.created_at)}</b> ${a.recipients?.length ? `${a.recipients.length} vastaanottajalle ja valvomonäytölle.` : 'valvomonäytölle.'}
      ${a.acks?.length ? `<ul class="sos-acks">${a.acks.map((k) => `<li><b>${esc(k.name)}</b> näki hälytyksen ja on tulossa (${fmtTime(k.at)}) ${callLink(k.name, k.phone)}</li>`).join('')}</ul>` : '<div>Odotetaan, että joku kuittaa hälytyksen nähdyksi…</div>'}</div>
    <button class="btn danger big wide" id="sosCancel">Peru hälytys (vahinko)</button>`;
}
/** Liukukytkin: hälytys lähtee vasta, kun peukalo viedään loppuun asti. Toimii myös näppäimistöllä (→ / End). */
function bindSlide(track, done) {
  const thumb = $('.slide-thumb', track);
  let x = 0, start = null;
  const max = () => track.clientWidth - thumb.offsetWidth - 8;
  const set = (v, anim) => { x = Math.max(0, Math.min(v, max())); thumb.style.transition = anim ? 'transform .2s' : 'none'; thumb.style.transform = `translateX(${x}px)`; track.setAttribute('aria-valuenow', Math.round((x / max()) * 100)); };
  const finish = () => { if (x >= max() * 0.92) { set(max()); done(); } else set(0, true); };
  track.addEventListener('pointerdown', (e) => { if (!e.target.closest('.slide-thumb')) return; start = e.clientX - x; thumb.setPointerCapture(e.pointerId); e.preventDefault(); });
  track.addEventListener('pointermove', (e) => { if (start !== null) set(e.clientX - start); });
  const up = () => { if (start === null) return; start = null; finish(); };
  track.addEventListener('pointerup', up); track.addEventListener('pointercancel', () => { start = null; set(0, true); });
  track.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); set(x + max() / 4, true); if (x >= max()) done(); }
    else if (e.key === 'End') { e.preventDefault(); set(max(), true); done(); }
    else if (e.key === 'ArrowLeft' || e.key === 'Home') { e.preventDefault(); set(0, true); }
  });
}
async function sendSos() {
  if (!sos || sos.sending || sos.alarm) return;
  clearTimeout(sos.retry);
  const v = Object.fromEntries($$('#sosView [data-sos-f]').map((i) => [i.dataset.sosF, i.value.trim()]));
  sos.clientId ||= (crypto.randomUUID?.() || String(Date.now()) + Math.random());
  const permit = sosPermit();
  const body = { client_id: sos.clientId, kind: sos.kind, note: v.note, permit_id: permit?.id ?? null, customer_id: permit?.org_id ?? sos.customerId, elsewhere: sos.elsewhere,
    ...(sos.elsewhere ? { loc_level: v.loc_level, loc_pillar: v.loc_pillar, loc_door: v.loc_door } : {}) };
  sos.sending = true; sos.error = null; renderSos();
  try {
    const a = await api('api/alarms', { method: 'POST', body });
    if (!sos) return;
    sos.alarm = a; sos.sending = false;
    navigator.vibrate?.(200);
  } catch (e) {
    if (!sos) return;
    sos.sending = false;
    sos.error = e.status ? e.message + '.' : 'Ei yhteyttä palvelimeen.';
    // Sama client_id: uusinta ei tee toista hälytystä, vaikka edellinen olisi ehtinyt perille
    if (!e.status || e.status >= 500) sos.retry = setTimeout(sendSos, 5000);
  }
  renderSos();
}
async function sosCancel() {
  const a = sos?.alarm;
  if (!a || !confirm('Perutaanko hälytys? Vastaanottajat ja valvomo saavat tiedon, että hälytys lähti vahingossa.')) return;
  const r = await act(() => api(`api/alarms/${a.id}/cancel`, { method: 'POST', body: { reason: 'Lähetetty vahingossa' } }), 'Hälytys peruttu');
  if (r && sos) { sos.alarm = r; renderSos(); }
}

// Vastaanottajan hälytys: koko näytön ilmoitus, ääni ja värinä, kunnes kuitataan tai suljetaan
const incoming = new Map(); // id -> { alarm, muted }
let beepTimer = null, audioCtx = null;
function beep() {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'square'; o.frequency.value = 880; g.gain.value = 0.15;
    o.connect(g); g.connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + 0.35);
  } catch { /* selain esti äänen */ }
  navigator.vibrate?.([300, 150, 300]);
}
function updateBeep() {
  const loud = [...incoming.values()].some((x) => x.alarm.status === 'open' && !x.muted && !x.alarm.acks?.some((k) => k.user_id === ME?.user.id));
  if (loud && !beepTimer) { beep(); beepTimer = setInterval(beep, 1500); }
  if (!loud && beepTimer) { clearInterval(beepTimer); beepTimer = null; }
}
function showIncoming(alarm) {
  const cur = incoming.get(alarm.id);
  incoming.set(alarm.id, { alarm, muted: cur?.muted || false });
  renderIncoming();
}
function renderIncoming() {
  let el = $('#alarmIn');
  const list = [...incoming.values()];
  if (!list.length) { el?.remove(); updateBeep(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'alarmIn'; el.className = 'alarm-in noprint'; el.setAttribute('role', 'alertdialog'); el.setAttribute('aria-label', 'Avunpyyntö'); document.body.appendChild(el); }
  el.innerHTML = list.map(({ alarm: a }) => {
    const mine = a.acks?.some((k) => k.user_id === ME?.user.id);
    const open = a.status === 'open';
    return `<div class="alarm-card ${open ? 'open' : 'ended'}">
      <div class="alarm-head">${open ? `🚨 APUA PYYDETTY${a.kind_label ? ': ' + esc(a.kind_label) : ''}` : a.status === 'cancelled' ? 'Hälytys peruttu' : 'Hälytys päättynyt'} <span class="small">klo ${fmtTime(a.created_at)}</span></div>
      ${!open ? `<p><b>${esc(a.end_reason || '')}</b> ${fmtTime(a.ended_at)}${a.ended_by_name ? `, ${esc(a.ended_by_name)}` : ''}. ${a.status === 'cancelled' ? 'Varmista tarvittaessa soittamalla.' : ''}</p>` : ''}
      <dl class="kv">
        <dt>Pyytäjä</dt><dd><b>${esc(a.user.name)}</b> <span class="small">${esc(a.user.org_name)}</span> ${callLink(a.user.name, a.user.phone)}</dd>
        ${a.permit ? `<dt>Työ</dt><dd><a href="#/permits/${a.permit.id}">${esc(a.permit.number || '')} ${esc(a.permit.title)}</a>${a.permit.eq_position ? ` · ${esc(a.permit.eq_position)}` : ''}${a.permit.plant_name ? ` · ${esc(a.permit.plant_name)}` : ''}</dd>` : ''}
        <dt>Sijainti</dt><dd><b>${esc(a.location || 'ei annettu')}</b>${a.elsewhere && a.permit ? ' <span class="small">(ei luvan työkohteessa)</span>' : ''}</dd>
        ${a.note ? `<dt>Lisätieto</dt><dd>${esc(a.note)}</dd>` : ''}
        ${a.acks?.length ? `<dt>Tulossa</dt><dd>${a.acks.map((k) => esc(k.name)).join(', ')}</dd>` : ''}
      </dl>
      <div class="actions">
        ${open && !mine ? `<button class="btn big ok" data-ack="${a.id}">✔ Nähty, olen tulossa</button>` : ''}
        <a class="btn big" href="#/alarms/${a.id}" data-in-close="${a.id}">Avaa</a>
        <button class="btn big ghost" data-in-close="${a.id}">Sulje</button>
      </div></div>`;
  }).join('');
  $$('[data-ack]', el).forEach((b) => (b.onclick = async () => { const r = await act(() => api(`api/alarms/${b.dataset.ack}/ack`, { method: 'POST' }), 'Kuitattu: pyytäjä näkee, että olet tulossa'); if (r) showIncoming(r); }));
  $$('[data-in-close]', el).forEach((b) => b.addEventListener('click', () => { incoming.delete(Number(b.dataset.inClose)); renderIncoming(); }));
  updateBeep();
}
function onAlarmUpdate(a) {
  // Oma hälytys: päivitä hälytysnäkymä (kuittaukset, peruutus)
  if (a.user?.id === ME?.user.id) {
    if (sos && (!sos.alarm || sos.alarm.id === a.id)) { sos.alarm = a; renderSos(); }
    return;
  }
  if (incoming.has(a.id) || (a.status === 'open' && !a.acks?.some((k) => k.user_id === ME?.user.id))) showIncoming(a);
}
async function checkPendingAlarms() {
  const list = await api('api/alarms?pending=1').catch(() => []);
  list.forEach(showIncoming);
}

const ALARM_STATUS = { open: ['Avoin', 'danger solid'], cancelled: ['Peruttu', 'muted'], closed: ['Päättynyt', 'ok'] };
async function viewAlarms() {
  const list = await api('api/alarms');
  main(`<div class="topbar"><h1>🆘 Hälytykset</h1><button class="btn" id="learn">Hätätilanteen ohjeet</button></div>
    <p class="muted">Kaikki sovelluksesta lähetetyt avunpyynnöt, kuittaukset ja peruutukset jäävät tähän lokiin.</p>
    <div class="panel table-wrap"><table><thead><tr><th>Aika</th><th>Tila</th><th>Pyytäjä</th><th>Työ</th><th>Sijainti</th><th>Kuitannut</th></tr></thead><tbody>
    ${list.map((a) => `<tr data-href="#/alarms/${a.id}"><td class="nowrap">${fmt(a.created_at)}</td><td>${tag(ALARM_STATUS[a.status][0], ALARM_STATUS[a.status][1])}${a.kind_label ? ' ' + esc(a.kind_label) : ''}</td>
      <td>${esc(a.user.name)} <span class="muted small">${esc(a.user.org_name)}</span></td><td>${a.permit ? esc(`${a.permit.number || ''} ${a.permit.title}`) : '–'}</td>
      <td>${esc(a.location || '–')}</td><td>${esc(a.acks.map((k) => k.name).join(', ') || '–')}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Ei hälytyksiä.</td></tr>'}</tbody></table></div>`);
  $('#learn').onclick = () => openSos({ learn: true });
}
async function viewAlarm(id) {
  const a = await api(`api/alarms/${id}`);
  const mine = a.user.id === ME.user.id;
  const acked = a.acks.some((k) => k.user_id === ME.user.id);
  main(`${backBtn('#/alarms')}<div class="topbar"><h1>🆘 Hälytys ${fmt(a.created_at)}</h1>${tag(ALARM_STATUS[a.status][0], ALARM_STATUS[a.status][1])}</div>
    <div class="actions" style="margin-bottom:1rem">
      ${a.status === 'open' && !mine && !acked ? '<button class="btn ok big" id="ack">✔ Nähty, olen tulossa</button>' : ''}
      ${a.status === 'open' && !mine ? '<button class="btn big" id="close">Tilanne ohi</button>' : ''}
      ${a.status === 'open' && (mine || isManager()) ? '<button class="btn danger big" id="cancel">Peru hälytys (vahinko)</button>' : ''}
    </div>
    <div class="grid cols-2"><div class="panel"><h3>Avunpyyntö</h3><dl class="kv">
      <dt>Pyytäjä</dt><dd><b>${esc(a.user.name)}</b> <span class="muted small">${esc(a.user.org_name)}</span> ${callLink(a.user.name, a.user.phone)}</dd>
      <dt>Mitä tapahtui</dt><dd>${esc(a.kind_label || 'ei valittu')}</dd>
      <dt>Työ</dt><dd>${a.permit ? `<a href="#/permits/${a.permit.id}">${esc(a.permit.number || '')} ${esc(a.permit.title)}</a>` : '–'}</dd>
      <dt>Sijainti</dt><dd><b>${esc(a.location || 'ei annettu')}</b>${a.elsewhere && a.permit ? ' (ei luvan työkohteessa)' : ''}</dd>
      ${a.note ? `<dt>Lisätieto</dt><dd>${esc(a.note)}</dd>` : ''}
      <dt>Tehdas</dt><dd>${esc(a.customer_name)}</dd>
    </dl></div>
    <div class="panel"><h3>Tapahtumat</h3><ul class="timeline">
      <li>${fmtTime(a.created_at)} Hälytys lähetetty ${a.recipients.length} vastaanottajalle ja valvomonäytölle</li>
      ${a.acks.map((k) => `<li>${fmtTime(k.at)} <b>${esc(k.name)}</b> näki hälytyksen ja on tulossa ${callLink(k.name, k.phone)}</li>`).join('')}
      ${a.ended_at ? `<li>${fmtTime(a.ended_at)} ${a.status === 'cancelled' ? 'Peruttu' : 'Tilanne ohi'}${a.ended_by_name ? `: ${esc(a.ended_by_name)}` : ''}. ${esc(a.end_reason || '')}</li>` : ''}
    </ul></div></div>`);
  const reload = () => viewAlarm(id);
  $('#ack')?.addEventListener('click', async () => { if (await act(() => api(`api/alarms/${id}/ack`, { method: 'POST' }), 'Kuitattu')) reload(); });
  $('#close')?.addEventListener('click', async () => { const reason = prompt('Miten tilanne hoidettiin?', 'Apu paikalla, tilanne hoidettu'); if (reason !== null && await act(() => api(`api/alarms/${id}/close`, { method: 'POST', body: { reason } }), 'Hälytys päätetty')) reload(); });
  $('#cancel')?.addEventListener('click', async () => { if (confirm('Perutaanko hälytys? Vastaanottajat saavat tiedon.') && await act(() => api(`api/alarms/${id}/cancel`, { method: 'POST', body: { reason: mine ? 'Lähetetty vahingossa' : `Perunut ${ME.user.name}` } }), 'Hälytys peruttu')) reload(); });
}

/** Asetukset: asiakkaan oma hälytysprotokolla. */
function alarmSettingsPanel(users) {
  const s = ME.org.settings || {};
  const roles = s.alarmRoles || [];
  const picked = new Set(s.alarmUsers || []);
  return `<form class="panel" id="alarmf"><h3>🆘 Hälytä apua</h3>
    <p class="hint">Näytetään jokaiselle käyttäjälle punaisesta Hälytä apua -painikkeesta ja luvan turvallisuustiedoista. Sovellus ei korvaa hätänumeroon soittamista.</p>
    <div class="field"><label>Soitettavat numerot (yksi riville: numero ja nimi). Ensimmäinen on isoin painike.</label>
      <textarea name="numbers" rows="3" placeholder="112 Yleinen hätänumero">${esc((s.alarmNumbers || []).map((n) => `${n.number} ${n.label}`.trim()).join('\n'))}</textarea>
      <div class="hint">Esim. ensin tehtaan palokunta tai vartiointi, sitten 112.</div></div>
    <div class="field"><label>Tehtaan osoite ja portti hätäkeskukselle</label><input name="address" value="${esc(s.alarmAddress || '')}" placeholder="Tehtaantie 1, Kaupunki. Ambulanssi portille 3."></div>
    <div class="field"><label>Toimintaohje hätätilanteessa (yksi vaihe riville)</label><textarea name="instructions" rows="6">${esc(s.alarmInstructions || '')}</textarea></div>
    <div class="field"><label>Turvallisuustiedot tutustuttavaksi</label><textarea name="safety" rows="4" placeholder="Kokoontumispaikka, poistumisreitit, sammutuskalusto, ensiapupisteet">${esc(s.alarmSafetyInfo || '')}</textarea></div>
    <h4>Kuka saa hälytyksen</h4>
    <p class="hint">Lisäksi aina luvan myöntäjä ja laatija sekä valvomonäyttö.</p>
    <div class="checks">${[['supervisor', 'Työnjohtajat (vuoromestarit)'], ['admin', 'Pääkäyttäjät'], ['operator', 'Operaattorit'], ['engineer', 'Tuotannon insinöörit']].map(([r, l]) =>
    `<label class="check"><input type="checkbox" data-alarm-role value="${r}" ${roles.includes(r) ? 'checked' : ''}> ${l}</label>`).join('')}
      <label class="check"><input type="checkbox" name="contractor" ${s.alarmContractor !== false ? 'checked' : ''}> Luvan työnsuorittajan (urakoitsijan) pääkäyttäjä</label></div>
    ${users.length ? `<details style="margin-top:.5rem"><summary>Nimetyt henkilöt (${picked.size})</summary><div class="checks">${users.filter((u) => u.active).map((u) =>
    `<label class="check"><input type="checkbox" data-alarm-user value="${u.id}" ${picked.has(u.id) ? 'checked' : ''}> ${esc(u.name)} <span class="muted small">${esc(ROLES[u.role])}${u.phone ? '' : ' · ei puhelinnumeroa'}</span></label>`).join('')}</div></details>` : ''}
    <div class="actions" style="margin-top:.8rem"><button class="btn primary">Tallenna</button><button type="button" class="btn" id="alarmPreview">Esikatsele</button></div></form>`;
}
function bindAlarmSettings() {
  const f = $('#alarmf');
  if (!f) return;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const numbers = f.numbers.value.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const m = l.match(/^(\+?[\d ]*\d)\s*(.*)$/);
      return m ? { number: m[1].trim(), label: m[2].replace(/^[-–:,]\s*/, '') } : { number: '', label: l };
    });
    if (numbers.some((n) => !n.number)) return toast('Aloita jokainen rivi puhelinnumerolla, esim. "112 Yleinen hätänumero"', 'warning');
    const settings = { alarmNumbers: numbers, alarmAddress: f.address.value, alarmInstructions: f.instructions.value, alarmSafetyInfo: f.safety.value, alarmContractor: f.contractor.checked,
      alarmRoles: $$('[data-alarm-role]', f).filter((c) => c.checked).map((c) => c.value), alarmUsers: $$('[data-alarm-user]', f).filter((c) => c.checked).map((c) => Number(c.value)) };
    if (await act(() => api('api/org', { method: 'PUT', body: { settings } }), 'Hälytysprotokolla tallennettu')) { f.removeAttribute('data-dirty'); await refreshMe(); await refreshSosCtx(); viewSettings(); }
  };
  $('#alarmPreview').onclick = () => openSos({ learn: true });
}

// ======================= PWA ja push =======================
const b64ToU8 = (b64) => { const p = '='.repeat((4 - (b64.length % 4)) % 4); const raw = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...raw].map((c) => c.charCodeAt(0))); };
async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return toast('Tämä selain ei tue push-ilmoituksia. iPhonessa lisää sovellus ensin Koti-valikkoon.', 'warning');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return toast('Ilmoituslupaa ei annettu', 'warning');
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(ME.vapidKey) }));
    await api('api/push/subscribe', { method: 'POST', body: sub.toJSON() });
    toast('Push-ilmoitukset käytössä', 'success');
    $('#pushAlert')?.remove();
  } catch (e) { toast('Push-tilaus epäonnistui: ' + e.message, 'danger'); }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// ======================= Käynnistys =======================
async function refreshMe() { ME = await api('api/me'); }
async function boot() {
  try { await refreshMe(); } catch (e) { return e.status === 401 ? undefined : renderAuth(); } // 401: api() näytti jo oikean näkymän
  renderShell();
  connectEvents();
  route();
  refreshSosCtx();
  checkPendingAlarms();
  // Push-tilaus uusitaan hiljaa, jos lupa on jo annettu
  if ('Notification' in window && Notification.permission === 'granted' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.ready.then((reg) => reg.pushManager.getSubscription()).then((s) => s && api('api/push/subscribe', { method: 'POST', body: s.toJSON() })).catch(() => {});
  }
}
mountSos(); // Hälytä apua näkyy aina, myös ennen kirjautumista ja ilman verkkoa
boot();
