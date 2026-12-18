// LOCKOUT-demo: käynnistää oikean palvelinkoodin selaimessa ja sen päälle oikean käyttöliittymän (public/app.js)
const initSqlJs = require('sql.js/dist/sql-wasm.js');
const wasmBinary = require('sql.js/dist/sql-wasm.wasm');
const host = require('./server-host');
const { store } = host;

const BUILD = globalThis.__DEMO_BUILD || 'dev';
const PW = 'demo1234';
const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};

// ---------- Tallennus selaimen IndexedDB:hen ----------
const IDB = 'tyolupa-demo';
function idb() {
  return new Promise((res, rej) => {
    try {
      const r = indexedDB.open(IDB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('db');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  });
}
async function idbGet() { const d = await idb(); return new Promise((res) => { const g = d.transaction('db').objectStore('db').get('main'); g.onsuccess = () => res(g.result); g.onerror = () => res(null); }); }
async function idbPut(v) { const d = await idb(); return new Promise((res) => { const t = d.transaction('db', 'readwrite'); t.objectStore('db').put(v, 'main'); t.oncomplete = res; t.onerror = res; }); }
let saveTimer;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const bytes = store.db.export();
      store.db.exec('PRAGMA foreign_keys = ON;');
      idbPut({ build: BUILD, bytes, offset: window.__demoTime.offset() }).catch(() => {});
    } catch (e) { console.warn('Tallennus epäonnistui', e); }
  }, 400);
}

// ---------- Istuntoeväste ----------
let session = ls.get('demo-session');
const cookieHeader = () => (session ? { cookie: `__session=${session}` } : {});
function takeCookie(h) {
  const c = h['set-cookie']; if (!c) return;
  const m = /__session=([^;]*)/.exec(c);
  session = m && !/Max-Age=0/.test(c) ? m[1] : null;
  ls.set('demo-session', session);
}

// ---------- fetch ja EventSource ohjataan selaimen sisäiselle palvelimelle ----------
const realFetch = window.fetch.bind(window);
const apiUrl = (u) => { const s = String(u instanceof Request ? u.url : u); const i = s.indexOf('api/'); return i >= 0 && (i === 0 || s[i - 1] === '/') && !/^https?:\/\/(?!demo\/)/.test(s.slice(0, i)) ? '/' + s.slice(i) : null; };
const latin1OfUtf8 = (s) => String.fromCharCode(...new TextEncoder().encode(s));
async function demoFetch(input, opts = {}) {
  const url = apiUrl(input);
  if (!url) return realFetch(input, opts);
  const method = (opts.method || 'GET').toUpperCase();
  const headers = { ...(opts.headers || {}), ...cookieHeader() };
  let body = {}, files;
  if (opts.body instanceof FormData) {
    files = [];
    for (const [k, v] of opts.body.entries()) {
      if (v instanceof File) { if (v.size || v.name) files.push({ fieldname: k, originalname: latin1OfUtf8(v.name), mimetype: v.type || 'application/octet-stream', size: v.size, bytes: new Uint8Array(await v.arrayBuffer()) }); }
      else body[k] = v;
    }
  } else if (typeof opts.body === 'string') { try { body = JSON.parse(opts.body); } catch { body = {}; } }
  const r = await host.request(method, url, headers, body, files);
  takeCookie(r.headers);
  if (method !== 'GET') scheduleSave();
  const b = r.body instanceof Blob ? r.body : new Blob([r.body ?? ''], { type: r.headers['content-type'] || 'text/plain' });
  const rh = { 'content-type': b.type || 'application/octet-stream' };
  if (r.headers['content-disposition']) rh['content-disposition'] = r.headers['content-disposition'];
  return new Response(r.status === 204 ? null : b, { status: r.status, headers: rh });
}
class DemoEventSource {
  constructor(url) {
    this.url = url; this.readyState = 0;
    setTimeout(() => {
      if (this.readyState === 2) return;
      this.readyState = 1;
      this._close = host.stream(apiUrl(url), cookieHeader(), (data) => this.onmessage?.({ data }), () => { this.readyState = 2; this.onerror?.({}); });
      if (this.readyState === 1) this.onopen?.({});
    });
  }
  close() { this.readyState = 2; this._close?.(); }
}

// ---------- Ikkunat (selaimen confirm/prompt eivät toimi upotetussa näkymässä) ----------
const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function modal(html, setup) {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.className = 'demo-modal';
    ov.innerHTML = `<div class="panel" role="dialog" aria-modal="true">${html}</div>`;
    document.body.appendChild(ov);
    const close = (v) => { ov.remove(); resolve(v); };
    ov.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(null); });
    ov.addEventListener('click', (e) => { if (e.target === ov) close(null); });
    setup(ov, close);
  });
}
window.__confirm = (msg) => modal(`<p>${escH(msg)}</p><div class="actions"><button class="btn primary" data-ok>OK</button><button class="btn ghost" data-no>Peruuta</button></div>`,
  (ov, close) => { ov.querySelector('[data-ok]').onclick = () => close(true); ov.querySelector('[data-no]').onclick = () => close(false); ov.querySelector('[data-ok]').focus(); }).then((v) => !!v);
window.__prompt = (msg, def = '') => modal(`<form><label>${escH(msg)}</label><input name="v" value="${escH(def)}" style="width:100%;margin:.6rem 0"><div class="actions"><button class="btn primary">OK</button><button type="button" class="btn ghost" data-no>Peruuta</button></div></form>`,
  (ov, close) => { const f = ov.querySelector('form'); f.onsubmit = (e) => { e.preventDefault(); close(f.v.value); }; ov.querySelector('[data-no]').onclick = () => close(null); f.v.focus(); f.v.select(); });
window.__print = () => { try { window.print(); } catch {} };

// ---------- Ladatut tiedostot: kuvat ja esikatselu ----------
const blobUrls = new Map();
async function fileUrl(id) {
  if (!blobUrls.has(id)) blobUrls.set(id, demoFetch(`api/files/${id}/raw`).then((r) => (r.ok ? r.blob() : null)).then((b) => (b ? URL.createObjectURL(b) : '')));
  return blobUrls.get(id);
}
const fileId = (s) => /api\/files\/(\d+)\/raw/.exec(s || '')?.[1];
function fixImages(root) {
  root.querySelectorAll?.('img[src*="api/files/"]').forEach((img) => {
    const id = fileId(img.getAttribute('src')); img.removeAttribute('src');
    if (id) fileUrl(id).then((u) => { if (u) img.src = u; });
  });
  // Tehdaskartan layout on SVG:n image-elementti
  root.querySelectorAll?.('image[href*="api/files/"]').forEach((im) => {
    const id = fileId(im.getAttribute('href')); im.removeAttribute('href');
    if (id) fileUrl(id).then((u) => { if (u) im.setAttribute('href', u); });
  });
}
new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => n.nodeType === 1 && fixImages(n.parentNode || n)))).observe(document.documentElement, { childList: true, subtree: true });
async function preview(id) {
  const r = await demoFetch(`api/files/${id}/raw`);
  let name = ''; try { name = decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(r.headers.get('content-disposition') || '')?.[1] || ''); } catch {}
  const b = r.ok ? await r.blob() : null;
  const img = b && b.type.startsWith('image/');
  modal(`<div class="demo-preview">${img ? `<img src="${await fileUrl(id)}" alt="">` : `<p>${b ? 'Tämän tiedostotyypin esikatselu ei ole käytettävissä demossa.' : 'Tiedostoa ei löytynyt.'}</p>`}</div>
    <div class="actions"><span class="muted small" style="flex:1">${escH(name || '')}</span><button class="btn" data-no>Sulje</button></div>`,
  (ov, close) => { ov.querySelector('[data-no]').onclick = () => close(); ov.querySelector('[data-no]').focus(); });
}

// ---------- Valvomonäyttö (oikeassa sovelluksessa board.html omassa välilehdessään) ----------
let boardClose = null;
function openBoard(token) {
  boardClose?.();
  const root = document.createElement('div');
  root.className = 'board-ov';
  document.body.appendChild(root);
  const ivs = [], sources = [];
  const doc = { getElementById: (id) => root.querySelector('#' + CSS.escape(id)), get body() { return inner; }, documentElement: document.documentElement };
  root.innerHTML = `<button class="btn board-close">✕ Sulje valvomonäyttö</button><div class="board-inner">${window.__BOARD_HTML}</div>`;
  const inner = root.querySelector('.board-inner');
  window.__boardScript(token, doc, (f, t) => { const i = setInterval(f, t); ivs.push(i); return i; }, function (u) { const s = new DemoEventSource(u); sources.push(s); return s; });
  boardClose = () => { ivs.forEach(clearInterval); sources.forEach((s) => s.close()); root.remove(); boardClose = null; document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') boardClose?.(); };
  document.addEventListener('keydown', esc);
  root.querySelector('.board-close').onclick = () => boardClose();
}

document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href]');
  if (!a) return;
  const href = a.getAttribute('href');
  if (/board\.html/.test(href)) { e.preventDefault(); openBoard(new URL(href, 'http://demo/').searchParams.get('t')); }
  else if (fileId(href)) { e.preventDefault(); preview(fileId(href)); }
}, true);

// ---------- Demopaneeli ----------
const USERS = [
  ['admin@demo.fi', 'Anna Admin', 'Tilaajan pääkäyttäjä'],
  ['tj@demo.fi', 'Timo Työnjohtaja', 'Työnjohtaja, myöntää luvat'],
  ['insinoori@demo.fi', 'Iida Insinööri', 'Tuotannon insinööri, laatii NET-lukituslistat'],
  ['valvomo@demo.fi', 'Olli Operaattori', 'Operaattori, lukitsee kentällä tabletilla'],
  ['urakoitsija@demo.fi', 'Ulla Urakoitsija', 'Urakoitsijan pääkäyttäjä'],
  ['matti@demo.fi', 'Matti Asentaja', 'Urakoitsijan työntekijä'],
];
window.__demoLogins = () => `<div class="panel demo-logins"><b>Demotunnukset</b><p class="muted small">Kirjaudu yhdellä napautuksella. Salasana kaikille ${PW}.</p>
  ${USERS.map(([e, n, r]) => `<button class="btn" data-demo-login="${e}"><span>${n}</span><small>${r}</small></button>`).join('')}</div>`;
async function loginAs(email) {
  const r = await demoFetch('api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PW }) });
  if (!r.ok) return;
  closePanel();
  if (location.hash !== '#/') location.hash = '#/';
  window.__demo.boot();
}
document.addEventListener('click', (e) => { const b = e.target.closest?.('[data-demo-login]'); if (b) { e.preventDefault(); loginAs(b.dataset.demoLogin); } });

const fmtNow = () => new Date().toLocaleString('fi-FI', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
let panel;
function closePanel() { panel?.remove(); panel = null; }
function togglePanel() {
  if (panel) return closePanel();
  panel = document.createElement('div');
  panel.className = 'panel demo-panel';
  const off = window.__demoTime.offset();
  panel.innerHTML = `<div class="dp-head"><b>Demo</b><button class="btn ghost small" data-x aria-label="Sulje">✕</button></div>
    <p class="muted small">Sama sovellus kuin net-tyolupa.web.app, mutta ilman palvelinta. Esimerkkidata ja muutokset tallentuvat vain tähän selaimeen.</p>
    <div class="dp-sec">Vaihda käyttäjää</div>
    <div class="dp-users">${USERS.map(([e, n, r]) => `<button class="btn small" data-demo-login="${e}" title="${r}">${n}<small>${r}</small></button>`).join('')}</div>
    <div class="dp-sec">Demokello ${off ? `<span class="tag warn">+${Math.round(off / 60000)} min</span>` : ''}</div>
    <p class="small" style="margin:.2rem 0 .5rem">${fmtNow()}</p>
    <div class="actions"><button class="btn small" data-t="30">+30 min</button><button class="btn small" data-t="120">+2 h</button><button class="btn small" data-t="1440">+1 vrk</button>${off ? '<button class="btn small ghost" data-t="0">Nykyhetki</button>' : ''}</div>
    <p class="muted small">Siirrä kelloa eteenpäin nähdäksesi vanhenemisvaroitukset.</p>
    <div class="actions" style="margin-top:.8rem"><button class="btn small" data-board>📺 Valvomonäyttö</button><button class="btn small danger" data-reset>Palauta esimerkkidata</button></div>`;
  document.body.appendChild(panel);
  panel.querySelector('[data-x]').onclick = closePanel;
  panel.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => {
    const m = Number(b.dataset.t);
    window.__demoTime.set(m ? window.__demoTime.offset() + m * 60000 : 0);
    try { host.S.checkExpiries(); } catch (e) { console.error(e); }
    scheduleSave();
    closePanel(); togglePanel();
    window.__demo?.refresh();
  }));
  panel.querySelector('[data-board]').onclick = () => { closePanel(); openBoard(store.db.exec(`SELECT display_token FROM orgs WHERE kind='customer' LIMIT 1`)[0]?.values[0][0]); };
  panel.querySelector('[data-reset]').onclick = async () => {
    if (!(await window.__confirm('Palautetaanko esimerkkidata? Kaikki demossa tehdyt muutokset poistuvat.'))) return;
    clearTimeout(saveTimer);
    await idbPut(null).catch(() => {});
    ls.set('demo-session', null); window.__demoTime.set(0);
    location.reload();
  };
}

// ---------- Käynnistys ----------
async function start() {
  // WebAssembly ensin; jos upotusnäkymän suojaus estää sen, käytetään asm.js-versiota
  let SQL;
  try { SQL = await initSqlJs({ wasmBinary }); } catch (e) { console.warn('WASM ei käytettävissä, käytetään asm.js', e); SQL = await require('sql.js/dist/sql-asm.js')(); }
  let saved = null;
  try { saved = await idbGet(); } catch {}
  const fresh = !(saved && saved.build === BUILD && saved.bytes);
  if (!fresh) { store.bytes = saved.bytes; window.__demoTime.set(saved.offset || 0); }
  else { window.__demoTime.set(0); session = null; ls.set('demo-session', null); }
  store.SQL = SQL;
  host.load();
  if (fresh) {
    require('../../server/seed.js')();
    require('./seed-extra')();
  }
  store.onWrite = scheduleSave;
  if (fresh) scheduleSave();
  window.fetch = demoFetch;
  window.EventSource = DemoEventSource;
  ls.set('pushDismissed', '1');
  const btn = document.createElement('button');
  btn.className = 'demo-fab'; btn.textContent = 'Demo'; btn.title = 'Vaihda käyttäjää, siirrä kelloa, valvomonäyttö';
  btn.onclick = togglePanel;
  document.body.appendChild(btn);
  window.__startApp();
}
start().catch((e) => { console.error(e); document.getElementById('app').innerHTML = `<div class="center" style="padding:3rem">Demon käynnistys epäonnistui: ${escH(e.message)}</div>`; });
