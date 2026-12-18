/* LOCKOUT tehdaskartta: tasot, layoutin tuonti (PDF/kuva), pilariruudukko, reitit ja hätäpisteet sekä
   luvan sijainti kartalla. Käyttää app.js:n apufunktioita ($, esc, api, act, main ...) ja MapGeo-laskentaa (map-geo.js). */

const MG = () => window.MapGeo;
const levelName = (l) => (l ? `${l.name}${l.elevation ? ` (${l.elevation})` : ''}` : '');
const mapImg = (l) => (l.file_id ? `api/files/${l.file_id}/raw` : '');

// ---------- PDF (pdf.js ladataan vasta tarvittaessa) ----------
let pdfLib = null;
async function loadPdfJs() {
  if (pdfLib) return pdfLib;
  const base = new URL('vendor/pdfjs/', document.baseURI).href;
  try { pdfLib = await import(base + 'pdf.min.mjs'); } catch { throw new Error('PDF-lukija ei ole käytettävissä. Tallenna layout kuvaksi (PNG/JPG) ja lataa se.'); }
  pdfLib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
  return pdfLib;
}
async function openPdf(buf) {
  const lib = await loadPdfJs();
  return lib.getDocument({ data: buf, standardFontDataUrl: new URL('vendor/pdfjs/standard_fonts/', document.baseURI).href }).promise;
}
/** Renderöi PDF-sivun kuvaksi ja lukee tekstit (akselitunnukset) kuvan koordinaatteihin. */
async function renderPdfPage(buf, pageNo) {
  const doc = await openPdf(buf);
  if (pageNo > doc.numPages) throw new Error(`PDF:ssä on vain ${doc.numPages} sivua`);
  const page = await doc.getPage(pageNo);
  const v1 = page.getViewport({ scale: 1 });
  // Tarkka mutta selaimen kestämä koko: pisin sivu enintään 8000 px ja enintään 40 Mpx
  const scale = Math.min(8000 / Math.max(v1.width, v1.height), Math.sqrt(40e6 / (v1.width * v1.height)), 6);
  const vp = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
  const items = await pdfTextItems(page, vp);
  const blob = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  return { blob, width: canvas.width, height: canvas.height, items, numPages: doc.numPages, scale };
}
async function pdfTextItems(page, vp) {
  const tc = await page.getTextContent();
  return tc.items.filter((it) => it.str && it.str.trim()).map((it) => {
    const [x, y] = vp.convertToViewportPoint(it.transform[4] + (it.width || 0) / 2, it.transform[5] + (it.height || 0) * 0.35);
    return { s: it.str.trim(), x, y };
  });
}
/** Peräkkäiset numerot tiiviiksi: 8,9,10 → "8-10". */
function compactLabels(labels) {
  const out = [];
  for (let i = 0; i < labels.length;) {
    let j = i;
    while (j + 1 < labels.length && /^\d+$/.test(labels[j]) && /^\d+$/.test(labels[j + 1]) && Number(labels[j + 1]) === Number(labels[j]) + 1) j++;
    out.push(j - i >= 2 ? `${labels[i]}-${labels[j]}` : labels.slice(i, j + 1).join(', '));
    i = j + 1;
  }
  return out.join(', ');
}

// ---------- SVG-piirto ----------
function symSize(l) {
  const g = l.data?.grid || {};
  const sp = [MG().spacing(g.x || []), MG().spacing(g.y || [])].filter((v) => v > 0);
  const base = sp.length ? Math.min(...sp) * 0.3 : (l.width || 2000) / 120;
  return Math.max(8, Math.min(base, (l.width || 2000) / 40));
}
function pointSvg(p, s, extra = '') {
  const T = MG().TYPES[p.t] || { code: '?', color: '#555' };
  const fs = T.code.length > 2 ? s * 0.36 : s * 0.5;
  return `<g class="mpt" transform="translate(${p.x},${p.y})">${extra}
    <rect x="${-s / 2}" y="${-s / 2}" width="${s}" height="${s}" rx="${s * 0.12}" fill="${T.color}" stroke="#fff" stroke-width="${s * 0.06}"/>
    <text y="${fs * 0.36}" font-size="${fs}" text-anchor="middle" fill="#fff" font-weight="700" font-family="system-ui,sans-serif">${esc(T.code)}</text>
    ${p.id ? `<text x="${s * 0.62}" y="${-s * 0.18}" font-size="${s * 0.34}" fill="#111" stroke="#fff" stroke-width="${s * 0.08}" paint-order="stroke" font-family="system-ui,sans-serif">${esc(p.id)}</text>` : ''}</g>`;
}
const polyPts = (pts) => pts.map((p) => `${p[0]},${p[1]}`).join(' ');
// Reitin oletusleveys metreinä ja leveys kuvapikseleinä (ilman pilarijakoa arvio symbolikoosta)
const ROUTE_W = { main: 3, side: 1, exit: 1.5 };
const routeW = (r) => (r.w > 0 ? r.w : ROUTE_W[r.k] || 2);
const routePx = (w, s, ppm) => Math.max(s * 0.05, ppm ? w * ppm : w * s * 0.06);
const ROUTE_COLOR = { main: '#00824A', side: '#00824A', exit: '#00824A' };
function routeSvg(r, s, ppm, extra = '') {
  const w = routePx(routeW(r), s, ppm), pts = polyPts(r.pts);
  if (r.k === 'exit') return `<polyline points="${pts}" fill="none" stroke="#00824A" stroke-width="${w}" stroke-dasharray="${Math.max(w * 2, s * 0.5)} ${Math.max(w, s * 0.25)}" stroke-linejoin="round" opacity=".85" ${extra}/>`;
  // Pääkulkureitti läpikuultavana kaistana, jonka keskellä ohut viiva
  return `<polyline points="${pts}" fill="none" stroke="#00824A" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="square" opacity="${r.k === 'side' ? '.18' : '.32'}" ${extra}/>`
    + `<polyline points="${pts}" fill="none" stroke="#00824A" stroke-width="${s * (r.k === 'side' ? 0.04 : 0.06)}" stroke-linejoin="round" opacity="${r.k === 'side' ? '.6' : '.9'}"/>`;
}
// Pieni esikuva paletteihin: pääreitti leveä kaista, muu kulkureitti kapea, hätäpoistuminen katkoviiva
function routeLegend(k) {
  const line = k === 'exit' ? '<line x1="2" y1="6" x2="38" y2="6" stroke="#00824A" stroke-width="3" stroke-dasharray="6 3"/>'
    : `<line x1="2" y1="6" x2="38" y2="6" stroke="#00824A" stroke-width="${k === 'side' ? 4 : 10}" opacity="${k === 'side' ? '.25' : '.35'}"/><line x1="2" y1="6" x2="38" y2="6" stroke="#00824A" stroke-width="${k === 'side' ? 1 : 1.6}"/>`;
  return `<svg viewBox="0 0 40 12" width="40" height="12">${line}</svg>`;
}
function routesSvg(routes, s, ppm) {
  return (routes || []).map((r) => routeSvg(r, s, ppm)).join('');
}
function gridSvg(grid, s, box) {
  if (!grid?.x?.length && !grid?.y?.length) return '';
  const [x0, y0, w, h] = box;
  const fs = s * 0.42, r = s * 0.42;
  const bub = (x, y, t) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="#111" stroke-width="${s * 0.05}"/><text x="${x}" y="${y + fs * 0.36}" font-size="${fs}" text-anchor="middle" font-weight="700" fill="#111" font-family="system-ui,sans-serif">${esc(t)}</text>`;
  let out = '';
  for (const a of grid.x || []) if (a.p >= x0 && a.p <= x0 + w) out += `<line x1="${a.p}" y1="${y0}" x2="${a.p}" y2="${y0 + h}" stroke="#C8102E" stroke-width="${s * 0.04}" stroke-dasharray="${s * 0.3} ${s * 0.15}" opacity=".7"/>${bub(a.p, y0 + r * 1.2, a.l)}`;
  for (const a of grid.y || []) if (a.p >= y0 && a.p <= y0 + h) out += `<line x1="${x0}" y1="${a.p}" x2="${x0 + w}" y2="${a.p}" stroke="#C8102E" stroke-width="${s * 0.04}" stroke-dasharray="${s * 0.3} ${s * 0.15}" opacity=".7"/>${bub(x0 + r * 1.2, a.p, a.l)}`;
  return out;
}
// Työkohde: pilariväli punaisella rajattuna ja iso punainen sijaintineula ("olet tässä")
function workSvg(rect, s) {
  const x = rect.cx, y = rect.cy, R = s * 1.05, H = s * 3;
  const pin = `M${x},${y} C${x - R * 0.35},${y - H * 0.45} ${x - R},${y - H * 0.55} ${x - R},${y - H + R} A${R},${R} 0 1 1 ${x + R},${y - H + R} C${x + R},${y - H * 0.55} ${x + R * 0.35},${y - H * 0.45} ${x},${y}Z`;
  return `<rect x="${rect.x1}" y="${rect.y1}" width="${rect.x2 - rect.x1}" height="${rect.y2 - rect.y1}" fill="rgba(200,16,46,.16)" stroke="#C8102E" stroke-width="${s * 0.12}" stroke-dasharray="${s * 0.35} ${s * 0.18}"/>
    <ellipse cx="${x}" cy="${y}" rx="${R * 0.55}" ry="${R * 0.2}" fill="rgba(0,0,0,.3)"/>
    <path d="${pin}" fill="#C8102E" stroke="#fff" stroke-width="${s * 0.1}" stroke-linejoin="round"/>
    <circle cx="${x}" cy="${y - H + R}" r="${R * 0.42}" fill="#fff"/>
    <text x="${x}" y="${y - H - s * 0.25}" font-size="${s * 0.7}" text-anchor="middle" font-weight="800" fill="#C8102E" stroke="#fff" stroke-width="${s * 0.14}" paint-order="stroke" font-family="system-ui,sans-serif">TYÖKOHDE</text>`;
}
function pathSvg(path, s, alt = false) {
  const id = 'arr' + Math.random().toString(36).slice(2, 7);
  if (alt) return `<defs><marker id="${id}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="#00824A"/></marker></defs>
    <polyline points="${polyPts(path)}" fill="none" stroke="#00824A" stroke-width="${s * 0.16}" stroke-dasharray="${s * 0.12} ${s * 0.22}" stroke-linecap="round" stroke-linejoin="round" opacity=".85" marker-end="url(#${id})"/>`;
  return `<defs><marker id="${id}" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="#00824A"/></marker></defs>
    <polyline points="${polyPts(path)}" fill="none" stroke="#fff" stroke-width="${s * 0.42}" stroke-linejoin="round" stroke-linecap="round"/>
    <polyline points="${polyPts(path)}" fill="none" stroke="#00824A" stroke-width="${s * 0.26}" stroke-linejoin="round" stroke-linecap="round" marker-end="url(#${id})"/>`;
}

// ---------- Tasoluettelo ----------
async function viewMaps() {
  const [levels, plants] = await Promise.all([api('api/map/levels'), api('api/plants')]);
  const byPlant = {};
  levels.forEach((l) => (byPlant[l.plant_name || ''] ||= []).push(l));
  main(`<div class="topbar"><h1>🗺 Tehdaskartta</h1></div>
    <p class="muted" style="max-width:820px">Jokainen taso (kerros) on oma layout-kuvansa. Pilariruudukon avulla työkohde paikannetaan pilarivälillä (esim. J17-18),
      ja työluvalla näkyy reitti lähimpään hätäpoistumistiehen sekä lähimmät hätäsuihkut, ensiapu, defibrillaattori ja palontorjuntavälineet.</p>
    ${Object.entries(byPlant).map(([pl, list]) => `<h2>${esc(pl || 'Ei laitosta')}</h2><div class="maplist">${list.map((l) => `
      <a class="panel maptile" href="#/maps/${l.id}">${l.file_id ? `<img src="${mapImg(l)}" alt="" loading="lazy">` : '<div class="muted">Ei layoutia</div>'}
        <b>${esc(levelName(l))}</b><span class="muted small">${l.equipment_count ? `${l.equipment_count} laitetta sijoitettu` : ''}</span></a>`).join('')}</div>`).join('')
      || '<div class="panel muted">Tasoja ei ole vielä lisätty.</div>'}
    ${isAdmin() ? `<form class="panel" id="lvf" style="max-width:820px;margin-top:1.2rem"><h3>Lisää taso</h3>
      <div class="grid cols-3">
        <div class="field"><label>Tason nimi</label><input name="name" required placeholder="esim. Alakerta tai Kerros 8"></div>
        <div class="field"><label>Korkeus (valinnainen)</label><input name="elevation" placeholder="esim. +7,500"></div>
        <div class="field"><label>Laitos</label><select name="plant_id"><option value="">–</option>${plants.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
      </div>
      <div class="grid cols-3">
        <div class="field" style="grid-column:span 2"><label>Layout (PDF tai kuva)</label><input type="file" name="file" id="lvfile" accept="application/pdf,image/png,image/jpeg,image/webp" required>
          <div class="hint">CAD:stä viedystä PDF:stä sovellus lukee pilarinumerot automaattisesti. Skannatulle kuvalle ruudukko merkitään kahdella klikkauksella.</div></div>
        <div class="field"><label>PDF:n sivu</label><input type="number" name="page" id="lvpage" min="1" value="1"><div class="hint" id="lvpages"></div></div>
      </div>
      <div class="actions"><button class="btn primary" id="lvbtn">Lisää taso</button><span class="muted small" id="lvstat"></span></div></form>` : ''}`);
  $('#lvfile')?.addEventListener('change', async (e) => {
    const f = e.target.files[0];
    $('#lvpages').textContent = '';
    if (!f || f.type !== 'application/pdf') return;
    try { const d = await openPdf(await f.arrayBuffer()); $('#lvpages').textContent = `PDF:ssä on ${d.numPages} sivua.`; $('#lvpage').max = d.numPages; } catch (err) { $('#lvpages').textContent = err.message; }
  });
  $('#lvf')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = formData(e.target), file = $('#lvfile').files[0];
    if (!file) return;
    $('#lvbtn').disabled = true;
    const stat = (t) => { $('#lvstat').textContent = t; };
    const r = await act(async () => {
      let img = file, width, height, grid = { x: [], y: [] }, src = null, sourceId = null;
      if (file.type === 'application/pdf') {
        stat('Luetaan PDF…');
        const page = Math.max(1, parseInt(f.page, 10) || 1);
        const out = await renderPdfPage(await file.arrayBuffer(), page);
        ({ width, height } = out);
        const ax = MG().detectAxes(out.items, width, height);
        grid = { x: ax.x, y: ax.y };
        src = { page, scale: out.scale };
        img = new File([out.blob], file.name.replace(/\.pdf$/i, '') + `-s${page}.png`, { type: 'image/png' });
        stat('Tallennetaan…');
        const fd0 = new FormData(); fd0.append('files', file); fd0.append('folder', 'Tehdaskartta'); if (f.plant_id) fd0.append('plant_id', f.plant_id);
        sourceId = (await api('api/files', { method: 'POST', form: fd0 }))[0].id;
      } else {
        ({ width, height } = await imageSize(file));
      }
      const fd = new FormData(); fd.append('files', img); fd.append('folder', 'Tehdaskartta'); if (f.plant_id) fd.append('plant_id', f.plant_id);
      const up = await api('api/files', { method: 'POST', form: fd });
      return api('api/map/levels', { method: 'POST', body: { name: f.name, elevation: f.elevation, plant_id: f.plant_id || null, file_id: up[0].id, source_file_id: sourceId, width, height, data: { grid, routes: [], points: [], src } } });
    }, 'Taso lisätty');
    $('#lvbtn').disabled = false; stat('');
    if (r) {
      const g = r.data.grid;
      if (g.x.length || g.y.length) toast(`PDF:stä tunnistettiin pilarilinjat: ${compactLabels(g.x.map((a) => a.l))} ja ${compactLabels(g.y.map((a) => a.l))}. Tarkista ne kartalta.`, 'success');
      location.hash = `#/maps/${r.id}?tool=grid`;
    }
  });
}
function imageSize(file) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file), im = new Image();
    im.onload = () => { res({ width: im.naturalWidth, height: im.naturalHeight }); URL.revokeObjectURL(u); };
    im.onerror = () => rej(new Error('Kuvaa ei voitu lukea'));
    im.src = u;
  });
}

// ---------- Taso: katselu ja muokkaus ----------
async function viewMapLevel(id, query) {
  const [l, plants] = await Promise.all([api(`api/map/levels/${id}`), isAdmin() ? api('api/plants') : Promise.resolve([])]);
  const d = l.data;
  d.grid ||= { x: [], y: [] }; d.routes ||= []; d.points ||= [];
  const S = symSize(l), W = l.width || 2000, H = l.height || 1000;
  const st = { vb: [0, 0, W, H], tool: isAdmin() ? query.tool || 'view' : 'view', sub: 'point', ptype: 'shower', rkind: 'main', rw: { ...ROUTE_W }, sel: null, hover: null, shift: false, draft: [], gridStep: null, showGrid: query.tool === 'grid', test: query.cell || '', undo: [], dirty: false };
  const T = MG().TYPES;
  const toolBtn = (k, label) => `<button type="button" class="btn small ${st.tool === k ? 'primary' : ''}" data-tool="${k}">${label}</button>`;
  main(`${backBtn('#/maps')}
    <div class="topbar"><h1>🗺 ${esc(levelName(l))}</h1><span class="muted">${esc(l.plant_name || '')}</span></div>
    <div class="mapbar noprint">
      <div class="field" style="margin:0"><label>Testaa sijainti</label><input id="mtest" placeholder="esim. J17-18" value="${esc(st.test)}" style="width:10rem"></div>
      <label class="check"><input type="checkbox" id="mgrid" ${st.showGrid ? 'checked' : ''}> Näytä ruudukko</label>
      <span class="spacer"></span>
      <button type="button" class="btn small" id="mzin" title="Lähennä">+</button><button type="button" class="btn small" id="mzout" title="Loitonna">−</button><button type="button" class="btn small" id="mfit">Koko kartta</button>
    </div>
    ${isAdmin() ? `<div class="mapbar noprint" id="mtools">
      ${toolBtn('view', '✋ Siirrä')}${toolBtn('grid', '# Ruudukko')}${Object.entries(MAP_TABS).map(([k, t]) => toolBtn(k, t.label)).join('')}${toolBtn('erase', '✖ Poista')}
      <span class="spacer"></span><button type="button" class="btn small" id="mundo">↶ Kumoa</button><button type="button" class="btn primary small" id="msave">Tallenna</button></div>
      <div class="panel noprint mtoolpanel" id="mtoolpanel"></div>` : ''}
    <div class="mapview" id="mview"><div class="mdraw noprint hidden" id="mdraw"></div><svg id="msvg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">
      ${l.file_id ? `<image href="${mapImg(l)}" x="0" y="0" width="${W}" height="${H}"/>` : ''}<g id="mov"></g></svg></div>
    <div class="muted small noprint" id="mhint" style="margin:.3rem 0 1rem"></div>
    <div class="grid cols-2">
      <div class="panel" id="mres"></div>
      <div class="panel"><h3>Pisteet (${d.points.length})</h3><div id="mpts"></div>
        ${isAdmin() ? `<details style="margin-top:.8rem"><summary>Tuo pisteitä listasta</summary>
          <p class="hint">Yksi piste riville: <span class="mono">tunnus;tyyppi;pilariväli;lisätieto</span>, esim. <span class="mono">OVI 204;Hätäuloskäytävä;J/44-45;Nostoovi, henkilöovi vieressä</span>.
          Rivit voi kopioida suoraan Excelistä (neljä saraketta) tai tuoda CSV-tiedostona. Piste sijoitetaan pilarivälin keskelle, ja sen voi raahata oikeaan kohtaan.
          Tyypit: ${Object.values(T).map((t) => `${esc(t.label)} (${t.code})`).join(', ')}.</p>
          <textarea id="mimport" rows="5"></textarea><div class="actions"><label class="btn">📄 Valitse CSV-tiedosto<input type="file" id="mimpfile" accept=".csv,.txt,.tsv,text/csv,text/plain" hidden></label><button type="button" class="btn" id="mimpbtn">Tuo pisteet</button></div></details>` : ''}</div>
    </div>
    ${isAdmin() ? `<form class="panel noprint" id="mlf" style="max-width:820px"><h3>Tason tiedot</h3><div class="grid cols-3">
      <div class="field"><label>Nimi</label><input name="name" value="${esc(l.name)}" required></div>
      <div class="field"><label>Korkeus</label><input name="elevation" value="${esc(l.elevation)}"></div>
      <div class="field"><label>Laitos</label><select name="plant_id"><option value="">–</option>${plants.map((p) => `<option value="${p.id}" ${sel(p.id, l.plant_id)}>${esc(p.name)}</option>`).join('')}</select></div></div>
      <div class="field"><label>Järjestys</label><input type="number" name="sort" value="${l.sort || 0}" style="width:7rem"><div class="hint">Pienin ensin, esim. alakerta 0 ja konetaso 1.</div></div>
      <div class="actions"><button class="btn primary">Tallenna tiedot</button><button type="button" class="btn danger" id="mdel">Poista taso</button></div></form>` : ''}`);

  const svg = $('#msvg'), ov = $('#mov');
  const setVb = () => svg.setAttribute('viewBox', st.vb.join(' '));
  const toImg = (ev) => { const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(svg.getScreenCTM().inverse()); return [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]; };
  const snapshot = () => { st.undo.push(JSON.stringify(d)); if (st.undo.length > 50) st.undo.shift(); st.dirty = true; };
  const hint = (t) => { $('#mhint').textContent = t || ''; };

  function draw() {
    const rect = st.test ? MG().cellRect(d.grid, st.test) : null;
    let near = null;
    if (rect) near = MG().nearestByType(d, { x: rect.cx, y: rect.cy });
    let out = routesSvg(d.routes, S, ppm);
    const selR = st.sub === 'select' && st.sel !== null ? d.routes[st.sel] : null;
    if (selR) out += `<polyline points="${polyPts(selR.pts)}" fill="none" stroke="#DE1F1A" stroke-width="${S * 0.12}" stroke-dasharray="${S * 0.25} ${S * 0.15}"/>${selR.pts.map((q) => `<circle cx="${q[0]}" cy="${q[1]}" r="${S * 0.16}" fill="#DE1F1A"/>`).join('')}`;
    if (near?.exit2) out += pathSvg(near.exit2.path, S, true);
    if (near?.exit) out += pathSvg(near.exit.path, S);
    const hot = new Set(Object.values(near || {}).map((n) => n.target));
    out += d.points.map((p) => pointSvg(p, S, hot.has(p) ? `<circle r="${S * 0.95}" fill="none" stroke="#1A61A8" stroke-width="${S * 0.12}"/>` : '')).join('');
    if (rect) out += workSvg(rect, S);
    out += draftSvg();
    if (st.showGrid || st.tool === 'grid') out += gridSvg(d.grid, S, st.vb);
    ov.innerHTML = out + '<g id="mprev"></g>';
    drawBar();
    renderResult(rect, near);
  }
  const ppm = MG().pxPerMeter(d.grid);
  const meters = (px) => (ppm ? `${Math.round(px / ppm)} m` : '');
  function renderResult(rect, near) {
    if (!st.test) { $('#mres').innerHTML = '<h3>Lähimmät pisteet</h3><p class="muted">Kirjoita pilariväli kenttään Testaa sijainti, niin kartta näyttää työkohteen, reitin lähimpään hätäpoistumistiehen ja lähimmät pisteet.</p>'; return; }
    if (!rect) { $('#mres').innerHTML = `<h3>Lähimmät pisteet</h3><div class="alert warn">Pilariväliä "${esc(st.test)}" ei löydy ruudukosta. Anna molemmat suunnat, esim. J17-18.</div>`; return; }
    $('#mres').innerHTML = `<h3>Lähimmät pisteet: ${esc(st.test)}</h3>${nearTable(d.grid, near, meters)}`;
  }
  function renderPoints() {
    const list = [...d.points].sort((a, b) => (a.t + a.id).localeCompare(b.t + b.id, 'fi'));
    $('#mpts').innerHTML = list.length ? `<table class="small"><thead><tr><th>Tunnus</th><th>Tyyppi</th><th>Pilariväli</th><th>Lisätieto</th>${isAdmin() ? '<th></th>' : ''}</tr></thead><tbody>
      ${list.map((p) => `<tr><td class="mono">${esc(p.id)}</td><td>${esc(T[p.t].label)}</td><td class="mono">${esc(MG().cellLabel(d.grid, p.x, p.y))}</td><td>${esc(p.n)}</td>
        ${isAdmin() ? `<td class="right"><button type="button" class="btn small ghost" data-pdel="${d.points.indexOf(p)}">Poista</button></td>` : ''}</tr>`).join('')}</tbody></table>`
      : '<p class="muted">Ei pisteitä.</p>';
  }
  function toolPanel() {
    const box = $('#mtoolpanel');
    if (!box) return;
    $$('[data-tool]').forEach((b) => b.classList.toggle('primary', b.dataset.tool === st.tool));
    const g = d.grid;
    if (st.tool === 'grid') {
      box.innerHTML = `<div class="grid cols-2">
        <div><b>Pystyakselit</b> (vasemmalta oikealle)<div class="field"><input id="gxl" value="${esc(compactLabels(g.x.map((a) => a.l)))}" placeholder="esim. 8-80"></div>
          <div class="field"><label>Pilarijako metreinä</label><input id="gxm" type="number" step="0.1" value="${g.mx || ''}" style="width:7rem"></div>
          <button type="button" class="btn small" data-gset="x">Merkitse ensimmäinen ja viimeinen kartalle</button></div>
        <div><b>Vaaka-akselit</b> (ylhäältä alas)<div class="field"><input id="gyl" value="${esc(compactLabels(g.y.map((a) => a.l)))}" placeholder="esim. J, L, N"></div>
          <div class="field"><label>Pilarijako metreinä</label><input id="gym" type="number" step="0.1" value="${g.my || ''}" style="width:7rem"></div>
          <button type="button" class="btn small" data-gset="y">Merkitse ensimmäinen ja viimeinen kartalle</button></div></div>
        <p class="hint">${g.x.length} pystyakselia ja ${g.y.length} vaaka-akselia. Punaiset katkoviivat näyttävät, mihin sovellus ne sijoittaa.
          ${l.source_file_id ? '<button type="button" class="btn small" id="gdetect">Tunnista uudelleen PDF:stä</button>' : ''}</p>`;
      $('#gxm').onchange = () => { snapshot(); g.mx = Number($('#gxm').value) || undefined; };
      $('#gym').onchange = () => { snapshot(); g.my = Number($('#gym').value) || undefined; };
      $$('[data-gset]').forEach((b) => b.onclick = () => {
        const axis = b.dataset.gset, labels = MG().parseLabels($(axis === 'x' ? '#gxl' : '#gyl').value);
        if (!labels.length) return toast('Kirjoita ensin akselien tunnukset', 'danger');
        st.gridStep = { axis, labels, first: null };
        hint(`Klikkaa kartalta akselin ${labels[0]} kohtaa.`);
      });
      $('#gdetect')?.addEventListener('click', async () => {
        const r = await act(async () => {
          const buf = await (await fetch(`api/files/${l.source_file_id}/raw`, { credentials: 'same-origin' })).arrayBuffer();
          const doc = await openPdf(buf);
          const page = await doc.getPage(d.src?.page || 1);
          const vp = page.getViewport({ scale: d.src?.scale || (W / page.getViewport({ scale: 1 }).width) });
          return MG().detectAxes(await pdfTextItems(page, vp), W, H);
        });
        if (!r) return;
        if (!r.x.length && !r.y.length) return toast('PDF:stä ei löytynyt pilarinumeroita. Merkitse ruudukko käsin.', 'danger');
        snapshot(); g.x = r.x.length ? r.x : g.x; g.y = r.y.length ? r.y : g.y; toolPanel(); draw();
        toast(`Tunnistettiin ${r.x.length} pystyakselia ja ${r.y.length} vaaka-akselia`, 'success');
      });
    } else if (MAP_TABS[st.tool]) {
      const tab = MAP_TABS[st.tool];
      const kinds = (tab.kinds || []).map((k) => `<button type="button" class="pal ${st.sub === 'route' && st.rkind === k ? 'on' : ''}" data-rk="${k}">
        ${routeLegend(k)} Piirrä: ${esc(MG().ROUTE_KINDS[k])}</button>`).join('');
      const types = (tab.types || []).map((k) => `<button type="button" class="pal ${st.sub === 'point' && st.ptype === k ? 'on' : ''}" draggable="true" data-pt="${k}">${pointLegend(k)} ${esc(T[k].label)}</button>`).join('');
      const selBtn = tab.kinds ? `<button type="button" class="pal ${st.sub === 'select' ? 'on' : ''}" id="rsel">☝ Valitse viiva</button>` : '';
      const selR = st.sub === 'select' && st.sel !== null ? d.routes[st.sel] : null;
      // Leveys: piirrettävälle viivalle tai valitulle viivalle
      const wKind = selR ? selR.k : st.rkind, wVal = selR ? routeW(selR) : st.rw[st.rkind];
      const widthRow = tab.kinds && (st.sub === 'route' || selR) ? `<div class="mwidth"><label for="rw">Leveys${selR ? ' (valittu viiva)' : ''}</label>
        <input type="range" id="rw" min="0.5" max="10" step="0.5" value="${wVal}"><output id="rwo">${String(wVal).replace('.', ',')} m</output>
        ${ppm ? '' : '<span class="muted small">Anna pilarijako metreinä Ruudukko-välilehdellä, niin leveys vastaa metrejä.</span>'}</div>` : '';
      const selRow = tab.kinds && st.sub === 'select' ? (selR ? `<div class="palette">Valittu viiva on: ${tab.kinds.map((k) => `<button type="button" class="pal ${selR.k === k ? 'on' : ''}" data-setk="${k}">${esc(MG().ROUTE_KINDS[k])}</button>`).join('')}
          ${tab.kinds.includes('main') && !tab.kinds.includes('exit') ? '<button type="button" class="pal" data-setk="exit">Hätäpoistumisreitti (vihreä)</button>' : ''}
          ${tab.kinds.includes('exit') ? '<button type="button" class="pal" data-setk="main">Pääkulkureitti</button>' : ''}
          <button type="button" class="btn small danger" id="rseldel">Poista viiva</button></div>`
        : '<p class="hint">Klikkaa kartalta viivaa, jonka tyyppiä tai leveyttä haluat muuttaa.</p>') : '';
      box.innerHTML = `<div class="palette">${kinds}${selBtn}${types}${tab.kinds ? '<button type="button" class="btn small primary" id="rdone">Viiva valmis</button><button type="button" class="btn small" id="rcancel">Peru viiva</button><button type="button" class="btn small danger" id="rclear">Tyhjennä tämän välilehden reitit</button>' : ''}</div>
        ${widthRow}${selRow}
        <p class="hint">${tab.types ? 'Raahaa kohde kartalle tai valitse se ja klikkaa paikka. Olemassa olevaa pistettä voi raahata. Klikkaa pistettä muuttaaksesi tunnusta tai lisätietoa (esim. ovityyppi). ' : ''}
          ${tab.kinds ? 'Viiva: klikkaa kulmat järjestyksessä ja paina Viiva valmis (tai Enter). Viiva lukittuu 45° ja 90° kulmiin; Shift pakottaa lukituksen ja Alt piirtää vapaasti. Aloita tai lopeta viiva toisen reitin päälle, niin reitit yhdistyvät. Valitse viiva -työkalulla voit jälkikäteen vaihtaa viivan tyypin tai leveyden. ' : ''}${tab.help || ''}</p>`;
      $$('[data-rk]', box).forEach((b) => b.onclick = () => { st.sub = 'route'; st.rkind = b.dataset.rk; st.sel = null; toolPanel(); draw(); });
      $('#rsel')?.addEventListener('click', () => { if (st.draft.length) finishRoute(); st.sub = 'select'; st.sel = null; toolPanel(); draw(); });
      const rw = $('#rw');
      if (rw) {
        let snapped = false;
        rw.oninput = () => {
          const v = Number(rw.value);
          $('#rwo').textContent = `${String(v).replace('.', ',')} m`;
          if (selR) { if (!snapped) { snapshot(); snapped = true; } selR.w = v; } else st.rw[wKind] = v;
          draw();
        };
      }
      $$('[data-setk]', box).forEach((b) => b.onclick = () => { snapshot(); selR.k = b.dataset.setk; if (!tab.kinds.includes(selR.k)) st.sel = null; toast(`Viiva on nyt: ${MG().ROUTE_KINDS[b.dataset.setk]}. Muista tallentaa.`, 'success'); toolPanel(); draw(); });
      $('#rseldel')?.addEventListener('click', () => { snapshot(); d.routes.splice(st.sel, 1); st.sel = null; toolPanel(); draw(); });
      $$('[data-pt]', box).forEach((b) => {
        b.onclick = () => { if (st.draft.length) finishRoute(); st.sub = 'point'; st.ptype = b.dataset.pt; toolPanel(); };
        b.ondragstart = (e) => { e.dataTransfer.setData('text/plain', b.dataset.pt); e.dataTransfer.effectAllowed = 'copy'; };
      });
      $('#rclear')?.addEventListener('click', async () => {
        const n = d.routes.filter((r) => tab.kinds.includes(r.k)).length;
        if (!n || !confirm(`Poistetaanko ${n} reittiä tältä välilehdeltä? Kumoa palauttaa ne.`)) return;
        snapshot(); d.routes = d.routes.filter((r) => !tab.kinds.includes(r.k)); draw();
      });
      $('#rdone')?.addEventListener('click', finishRoute); $('#rcancel')?.addEventListener('click', () => { st.draft = []; draw(); });
    } else if (st.tool === 'erase') {
      box.innerHTML = '<p class="hint">Klikkaa poistettavaa pistettä tai reittiä. Kumoa-painike palauttaa poiston.</p>';
    } else box.innerHTML = '<p class="hint">Vedä karttaa hiirellä tai sormella, ja lähennä rullalla tai nipistämällä. Valitse yläpuolelta työkalu muokkausta varten.</p>';
  }
  // Keskeneräinen viiva katkoviivana oikealla leveydellä ja kulmapisteet
  function draftSvg() {
    if (!st.draft.length) return '';
    const w = routePx(st.rw[st.rkind], S, ppm), c = ROUTE_COLOR[st.rkind];
    return `<polyline points="${polyPts(st.draft)}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="round" opacity=".35"/>
      <polyline points="${polyPts(st.draft)}" fill="none" stroke="${c}" stroke-width="${S * 0.08}" stroke-dasharray="${S * 0.3} ${S * 0.2}"/>
      ${st.draft.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="${S * 0.18}" fill="#C8102E"/>`).join('')}`;
  }
  // Kumilanka viimeisestä pisteestä hiireen, kulmalukitus näkyy heti
  function drawPreview() {
    const g = $('#mprev');
    if (!g) return;
    const last = st.draft[st.draft.length - 1];
    if (!last || !st.hover || st.sub !== 'route') { g.innerHTML = ''; return; }
    const q = snap(st.hover), w = routePx(st.rw[st.rkind], S, ppm), c = ROUTE_COLOR[st.rkind];
    const ang = Math.round(Math.atan2(-(q[1] - last[1]), q[0] - last[0]) * 180 / Math.PI);
    const len = Math.hypot(q[0] - last[0], q[1] - last[1]);
    g.innerHTML = `<line x1="${last[0]}" y1="${last[1]}" x2="${q[0]}" y2="${q[1]}" stroke="${c}" stroke-width="${w}" opacity=".2" stroke-linecap="square"/>
      <line x1="${last[0]}" y1="${last[1]}" x2="${q[0]}" y2="${q[1]}" stroke="${c}" stroke-width="${S * 0.07}" stroke-dasharray="${S * 0.3} ${S * 0.2}"/>
      <circle cx="${q[0]}" cy="${q[1]}" r="${S * 0.2}" fill="none" stroke="#C8102E" stroke-width="${S * 0.06}"/>
      <text x="${q[0] + S * 0.4}" y="${q[1] - S * 0.4}" font-size="${S * 0.42}" fill="#111" stroke="#fff" stroke-width="${S * 0.1}" paint-order="stroke" font-family="system-ui,sans-serif">${(ang + 360) % 360}°${ppm ? ` · ${Math.round(len / ppm)} m` : ''}</text>`;
  }
  function routeAt(p) {
    let best = null;
    d.routes.forEach((r, ri) => { for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], vx = b[0] - a[0], vy = b[1] - a[1], L = vx * vx + vy * vy;
      const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L)) : 0;
      const dd = Math.hypot(a[0] + t * vx - p[0], a[1] + t * vy - p[1]);
      const tol = Math.max(S * 0.6, routePx(routeW(r), S, ppm) / 2);
      if (dd <= tol && (!best || dd < best.d)) best = { d: dd, ri };
    } });
    return best ? best.ri : null;
  }
  // Piirron ohje ja Viiva valmis -painike kartan päällä
  function drawBar() {
    const bar = $('#mdraw');
    if (!bar) return;
    const on = st.sub === 'route' && MAP_TABS[st.tool]?.kinds?.includes(st.rkind);
    bar.classList.toggle('hidden', !on);
    if (!on) return;
    const n = st.draft.length, name = MG().ROUTE_KINDS[st.rkind].toLowerCase();
    bar.innerHTML = n === 0 ? `Piirrä ${esc(name)}: klikkaa reitin alkupiste kartalta.`
      : n === 1 ? `Klikkaa seuraava kulma. Viiva lukittuu 45° ja 90° kulmiin, Shift pakottaa lukituksen, Alt piirtää vapaasti. <button type="button" class="btn small" data-dr="cancel">Peru</button>`
      : `${n} pistettä. Jatka klikkaamalla tai lopeta: <button type="button" class="btn small primary" data-dr="done">✔ Viiva valmis</button> <button type="button" class="btn small" data-dr="cancel">Peru</button> <span class="muted small">(myös Enter, tuplaklikkaus tai klikkaus viimeiseen pisteeseen)</span>`;
    $$('[data-dr]', bar).forEach((b) => b.onclick = (e) => { e.stopPropagation(); if (b.dataset.dr === 'done') finishRoute(); else { st.draft = []; draw(); } });
  }
  function finishRoute() {
    if (st.draft.length >= 2) { snapshot(); d.routes.push({ k: st.rkind, w: st.rw[st.rkind], pts: st.draft }); toast(`${MG().ROUTE_KINDS[st.rkind]} lisätty. Muista tallentaa.`, 'success'); }
    st.draft = []; draw();
  }
  // Napsautus olemassa olevaan reittiin, jotta viivat yhdistyvät verkoksi
  function snap(p) {
    const tol = S * 0.6;
    let best = null;
    for (const r of d.routes) for (let i = 0; i < r.pts.length; i++) {
      const v = r.pts[i], dd = Math.hypot(v[0] - p[0], v[1] - p[1]);
      if (dd <= tol && (!best || dd < best.d)) best = { d: dd, q: v };
    }
    if (best) return [...best.q];
    for (const r of d.routes) for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], vx = b[0] - a[0], vy = b[1] - a[1], L = vx * vx + vy * vy;
      const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L)) : 0;
      const q = [a[0] + t * vx, a[1] + t * vy], dd = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (dd <= tol && (!best || dd < best.d)) best = { d: dd, q };
    }
    // Kulmalukitus: jatko lukittuu 45°:n monikertoihin (0, 45, 90 …), kun suunta on lähellä.
    // Shift lukitsee aina lähimpään, Alt piirtää vapaasti.
    const q = best ? best.q.map((v) => Math.round(v * 10) / 10) : [...p];
    const last = st.draft[st.draft.length - 1];
    if (!best && last && !st.alt) {
      const dx = q[0] - last[0], dy = q[1] - last[1], len = Math.hypot(dx, dy);
      if (len > 0) {
        const a = Math.atan2(dy, dx), step = Math.PI / 4, a2 = Math.round(a / step) * step;
        if (st.shift || Math.abs(a - a2) < (10 * Math.PI) / 180) {
          const L = dx * Math.cos(a2) + dy * Math.sin(a2);
          q[0] = Math.round((last[0] + L * Math.cos(a2)) * 10) / 10; q[1] = Math.round((last[1] + L * Math.sin(a2)) * 10) / 10;
        }
      }
    }
    return q;
  }
  const pointAt = (p) => d.points.find((x) => Math.hypot(x.x - p[0], x.y - p[1]) <= S * 0.7);
  async function onClick(p) {
    if (st.gridStep) {
      const gs = st.gridStep;
      if (gs.first === null) { gs.first = gs.axis === 'x' ? p[0] : p[1]; hint(`Klikkaa kartalta akselin ${gs.labels[gs.labels.length - 1]} kohtaa.`); return; }
      snapshot();
      d.grid[gs.axis] = MG().evenAxes(gs.labels, gs.first, gs.axis === 'x' ? p[0] : p[1]);
      st.gridStep = null; hint('Ruudukko asetettu. Tarkista, että punaiset viivat osuvat pilarilinjoihin.'); toolPanel(); draw(); renderPoints();
      return;
    }
    const tab = MAP_TABS[st.tool];
    if (tab?.types && (st.sub === 'point' || !tab.kinds)) {
      const hit = pointAt(p);
      if (hit) {
        const v = prompt(`Pisteen tunnus (${T[hit.t].label})`, hit.id);
        if (v === null) return;
        const n = prompt('Lisätieto, esim. ovityyppi (henkilökäyntiovi, nostoovi)', hit.n || '');
        snapshot();
        if (v.trim()) hit.id = v.trim().slice(0, 24);
        if (n !== null) hit.n = n.trim().slice(0, 120);
        draw(); renderPoints(); return;
      } else {
        addPoint(st.ptype, p);
      }
      draw(); renderPoints();
    } else if (tab?.kinds && st.sub === 'select') {
      const ri = routeAt(p);
      st.sel = ri !== null && tab.kinds.includes(d.routes[ri].k) ? ri : null;
      toolPanel(); draw();
    } else if (tab?.kinds && st.sub === 'route') {
      const q = snap(p), last = st.draft[st.draft.length - 1];
      // Klikkaus viimeisen pisteen päälle päättää viivan
      if (last && Math.hypot(q[0] - last[0], q[1] - last[1]) < S * 0.5) { finishRoute(); return; }
      st.draft.push(q); draw();
    } else if (st.tool === 'erase') {
      const hit = pointAt(p);
      if (hit) { snapshot(); d.points.splice(d.points.indexOf(hit), 1); draw(); renderPoints(); return; }
      const ri = routeAt(p);
      if (ri !== null) { snapshot(); d.routes.splice(ri, 1); draw(); }
    }
  }

  // Siirto ja zoomaus: hiiri, rulla ja kosketus (kaksi sormea)
  const ptrs = new Map();
  let drag = null;
  svg.addEventListener('pointerdown', (ev) => {
    svg.setPointerCapture(ev.pointerId);
    ptrs.set(ev.pointerId, [ev.clientX, ev.clientY]);
    drag = { x: ev.clientX, y: ev.clientY, vb: [...st.vb], moved: false, pinch: ptrs.size === 2 ? pinchState() : null };
    // Pistetyökalussa pisteen päältä aloitettu veto siirtää pistettä
    if (MAP_TABS[st.tool]?.types && st.sub === 'point' && ptrs.size === 1) drag.pt = pointAt(toImg(ev)) || null;
  });
  function pinchState() { const [a, b] = [...ptrs.values()]; return { dist: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], vb: [...st.vb] }; }
  svg.addEventListener('pointermove', (ev) => {
    if (st.draft.length && (!drag || !drag.moved)) {
      st.hover = toImg(ev); st.shift = ev.shiftKey; st.alt = ev.altKey;
      if (!st.praf) st.praf = requestAnimationFrame(() => { st.praf = 0; drawPreview(); });
    }
    if (!drag || !ptrs.has(ev.pointerId)) return;
    ptrs.set(ev.pointerId, [ev.clientX, ev.clientY]);
    const r = svg.getBoundingClientRect(), k = Math.max(drag.vb[2] / r.width, drag.vb[3] / r.height);
    if (ptrs.size === 2 && drag.pinch) {
      const now = pinchState(), f = drag.pinch.dist / Math.max(1, now.dist);
      zoomAt(f, drag.pinch.mid, drag.pinch.vb); drag.moved = true; return;
    }
    const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
    if (Math.hypot(dx, dy) > 5) { if (!drag.moved && drag.pt) snapshot(); drag.moved = true; }
    if (drag.moved && drag.pt) {
      [drag.pt.x, drag.pt.y] = toImg(ev);
      if (!drag.raf) drag.raf = requestAnimationFrame(() => { if (drag) drag.raf = 0; draw(); });
      return;
    }
    if (drag.moved) { st.vb = [drag.vb[0] - dx * k, drag.vb[1] - dy * k, drag.vb[2], drag.vb[3]]; setVb(); }
  });
  svg.addEventListener('pointerup', (ev) => {
    ptrs.delete(ev.pointerId);
    st.shift = ev.shiftKey; st.alt = ev.altKey;
    if (drag && !drag.moved && ptrs.size === 0) onClick(toImg(ev));
    if (drag?.pt && drag.moved) { draw(); renderPoints(); }
    if (ptrs.size === 0) { drag = null; if (st.showGrid || st.tool === 'grid') draw(); }
  });
  svg.addEventListener('pointercancel', (ev) => { ptrs.delete(ev.pointerId); drag = null; });
  svg.addEventListener('dblclick', (ev) => { if (st.sub === 'route' && MAP_TABS[st.tool]?.kinds) { ev.preventDefault(); st.draft.pop(); finishRoute(); } });
  function zoomAt(f, client, base = st.vb) {
    const r = svg.getBoundingClientRect();
    const k = Math.max(base[2] / r.width, base[3] / r.height);
    const w = Math.min(Math.max(base[2] * f, S * 4), W * 1.5), h = w * (base[3] / base[2]);
    const cx = base[0] + (client[0] - r.left - (r.width - base[2] / k) / 2) * k, cy = base[1] + (client[1] - r.top - (r.height - base[3] / k) / 2) * k;
    const fx = (cx - base[0]) / base[2], fy = (cy - base[1]) / base[3];
    st.vb = [cx - fx * w, cy - fy * h, w, h]; setVb();
  }
  svg.addEventListener('wheel', (ev) => { ev.preventDefault(); zoomAt(ev.deltaY > 0 ? 1.25 : 0.8, [ev.clientX, ev.clientY]); clearTimeout(st.wt); st.wt = setTimeout(draw, 120); }, { passive: false });
  const centerZoom = (f) => { const r = svg.getBoundingClientRect(); zoomAt(f, [r.left + r.width / 2, r.top + r.height / 2]); draw(); };
  $('#mzin').onclick = () => centerZoom(0.67); $('#mzout').onclick = () => centerZoom(1.5);
  $('#mfit').onclick = () => { st.vb = [0, 0, W, H]; setVb(); draw(); };
  $('#mgrid').onchange = (e) => { st.showGrid = e.target.checked; draw(); };
  const focusTest = () => {
    const rect = st.test ? MG().cellRect(d.grid, st.test) : null;
    if (rect) { const near = MG().nearestByType(d, { x: rect.cx, y: rect.cy }); st.vb = cropBox(l, rect, near, S); setVb(); }
    draw();
  };
  $('#mtest').addEventListener('change', (e) => { st.test = e.target.value.trim(); focusTest(); });
  $('#mtest').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
  $$('[data-tool]').forEach((b) => b.onclick = () => {
    if (st.draft.length) finishRoute();
    st.tool = b.dataset.tool; st.gridStep = null; st.sel = null; hint('');
    const tab = MAP_TABS[st.tool];
    if (tab) {
      st.sub = tab.kinds && !tab.types ? 'route' : 'point';
      if (tab.types && !tab.types.includes(st.ptype)) st.ptype = tab.types[0];
      if (tab.kinds && !tab.kinds.includes(st.rkind)) st.rkind = tab.kinds[0];
    }
    toolPanel(); draw();
  });
  function addPoint(t, p) {
    snapshot();
    const code = T[t].code, used = new Set(d.points.map((x) => x.id));
    let n = d.points.filter((x) => x.t === t).length + 1, id;
    do { id = `${code}-${String(n++).padStart(2, '0')}`; } while (used.has(id));
    d.points.push({ t, id, x: p[0], y: p[1], n: '' });
  }
  // Raahaus paletista kartalle
  svg.addEventListener('dragover', (e) => { if (MAP_TABS[st.tool]?.types) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  svg.addEventListener('drop', (e) => {
    const t = e.dataTransfer.getData('text/plain');
    if (!T[t] || !MAP_TABS[st.tool]?.types) return;
    e.preventDefault(); addPoint(t, toImg(e)); st.sub = 'point'; st.ptype = t; toolPanel(); draw(); renderPoints();
  });
  $('#mundo')?.addEventListener('click', () => { const s = st.undo.pop(); if (!s) return; Object.assign(d, JSON.parse(s)); toolPanel(); draw(); renderPoints(); });
  $('#msave')?.addEventListener('click', async () => {
    if (st.draft.length) finishRoute();
    if (await act(() => api(`api/map/levels/${id}`, { method: 'PUT', body: { data: d } }), 'Kartta tallennettu')) st.dirty = false;
  });
  document.addEventListener('keydown', function onKey(e) {
    if (!document.body.contains(svg)) return document.removeEventListener('keydown', onKey);
    if (e.target.closest?.('input,textarea,select')) return;
    if (e.key === 'Enter' && st.draft.length) finishRoute();
    if (e.key === 'Escape') { st.draft = []; st.gridStep = null; st.sel = null; hint(''); toolPanel(); draw(); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && st.sub === 'select' && st.sel !== null) { e.preventDefault(); snapshot(); d.routes.splice(st.sel, 1); st.sel = null; toolPanel(); draw(); }
    if (e.key === 'Shift' || e.key === 'Alt') { st.shift = e.shiftKey; st.alt = e.altKey; drawPreview(); }
  });
  document.addEventListener('keyup', function onKeyUp(e) {
    if (!document.body.contains(svg)) return document.removeEventListener('keyup', onKeyUp);
    if (e.key === 'Shift' || e.key === 'Alt') { st.shift = e.shiftKey; st.alt = e.altKey; drawPreview(); }
  });
  $('#mpts').addEventListener('click', (e) => { const b = e.target.closest('[data-pdel]'); if (!b) return; snapshot(); d.points.splice(Number(b.dataset.pdel), 1); draw(); renderPoints(); });
  $('#mimpfile')?.addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const buf = await f.arrayBuffer();
    // Excelin CSV voi olla UTF-8 tai Windows-1252
    let text = new TextDecoder('utf-8').decode(buf);
    if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buf);
    $('#mimport').value = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((r) => !/^\s*tunnus\b/i.test(r)).join('\n');
    e.target.value = '';
  });
  $('#mimpbtn')?.addEventListener('click', () => {
    const r = MG().parsePointRows(d.grid, $('#mimport').value);
    if (r.ok.length) {
      snapshot();
      // Saman pilarivälin pisteet vierekkäin, ettei mikään jää toisen alle
      for (const p of r.ok) { while (d.points.some((x) => Math.hypot(x.x - p.x, x.y - p.y) < S * 0.9)) p.x += S * 1.15; d.points.push(p); }
      draw(); renderPoints(); $('#mimport').value = r.bad.join('\n');
    }
    toast(`${r.ok.length} pistettä tuotu${r.bad.length ? `, ${r.bad.length} riviä ei tunnistettu` : ''}. Muista tallentaa.`, r.bad.length ? 'info' : 'success', r.bad.slice(0, 8));
  });
  $('#mlf')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (await act(() => api(`api/map/levels/${id}`, { method: 'PUT', body: formData(e.target) }), 'Tallennettu')) viewMapLevel(id, query);
  });
  $('#mdel')?.addEventListener('click', async () => {
    if (confirm('Poistetaanko taso? Laitteiden ja lupien sijainti tällä tasolla poistuu.') && await act(() => api(`api/map/levels/${id}`, { method: 'DELETE' }), 'Taso poistettu')) location.hash = '#/maps';
  });
  window.addEventListener('beforeunload', (e) => { if (st.dirty && document.body.contains(svg)) e.preventDefault(); });
  toolPanel(); renderPoints();
  if (st.test) focusTest(); else draw();
}
// Turvallisuuseditorin välilehdet: mitä kullakin välilehdellä piirretään (kinds) ja mitä pisteitä raahataan (types)
const MAP_TABS = {
  routes: { label: '〰 Kulkureitit', kinds: ['main', 'side'], help: 'Pääkulkureitit piirretään leveänä vihreänä kaistana, epävirallisemmat kulkureitit (oikotiet, joista silti pääsee) kapeampana. Asiakkaan layoutissa ei ole valmiita reittejä, vaan ne piirretään tässä.' },
  exits: { label: '🚪 Hätäpoistuminen ja ovet', kinds: ['exit'], types: ['exit', 'stairs', 'assembly'], help: 'Vie hätäpoistumisreitti uloskäytävän tai portaan pisteeseen asti. Ovityypin (henkilökäyntiovi, nostoovi) voi kirjoittaa lisätietoon.' },
  fire: { label: '🔥 Palolaitteet', types: ['alarm', 'extinguisher', 'hydrant'] },
  aid: { label: '✚ Ensiapu ja hätäsuihkut', types: ['shower', 'eyewash', 'firstaid', 'aed'] },
};
const pointLegend = (t) => { const T = MG().TYPES[t]; return `<span class="msym" style="background:${T.color}">${esc(T.code)}</span>`; };

/** Lähimmät pisteet taulukkona. */
function nearTable(grid, near, meters) {
  const T = MG().TYPES;
  const keys = MG().NEAREST.flatMap((t) => (t === 'exit' ? ['exit', 'exit2'] : [t]));
  const rows = keys.filter((t) => near[t]).map((t) => {
    const n = near[t], p = n.target;
    const label = t === 'exit2' ? (n.viaStairs ? 'Toinen porras' : 'Toinen poistumistie') : t === 'exit' && n.viaStairs ? 'Poistuminen portaan kautta' : t === 'exit' ? 'Hätäpoistumistie' : T[t].label;
    const dist = meters(n.dist);
    return `<tr><td>${pointLegend(p.t)} ${esc(label)}</td><td><span class="mono">${esc(p.id)}</span>${p.n ? `<div class="muted small">${esc(p.n)}</div>` : ''}</td><td class="mono nowrap">${esc(MG().cellLabel(grid, p.x, p.y))}</td>
      <td class="nowrap">${dist ? `${dist}${n.viaRoutes ? '' : ' <span class="muted small">linnuntie</span>'}` : ''}</td></tr>`;
  });
  const missing = MG().NEAREST.filter((t) => !near[t]).map((t) => (t === 'exit' ? 'hätäpoistumistie' : T[t].label.toLowerCase()));
  return `${rows.length ? `<table class="near"><thead><tr><th>Lähin</th><th>Tunnus</th><th>Pilariväli</th><th>Matka</th></tr></thead><tbody>${rows.join('')}</tbody></table>` : ''}
    ${missing.length ? `<p class="muted small">Ei merkitty tälle tasolle: ${esc(missing.join(', '))}.</p>` : ''}`;
}

/** Karttaote: työkohde ympäristöineen, mukaan reitti poistumistielle ja lähin suihku, jos ne ovat lähellä. */
function cropBox(l, rect, near, S) {
  const g = l.data.grid, W = l.width || 2000, H = l.height || 1000;
  const sx = MG().spacing(g.x) || S * 3, sy = MG().spacing(g.y) || S * 3;
  let x1 = rect.x1 - sx * 1.5, x2 = rect.x2 + sx * 1.5, y1 = rect.y1 - sy * 1.2, y2 = rect.y2 + sy * 1.2;
  const maxW = Math.max(sx * 16, W * 0.12), maxH = Math.max(sy * 10, H * 0.25);
  const include = (pts) => {
    const nx1 = Math.min(x1, ...pts.map((p) => p[0] - S)), nx2 = Math.max(x2, ...pts.map((p) => p[0] + S));
    const ny1 = Math.min(y1, ...pts.map((p) => p[1] - S)), ny2 = Math.max(y2, ...pts.map((p) => p[1] + S));
    if (nx2 - nx1 <= maxW && ny2 - ny1 <= maxH) { x1 = nx1; x2 = nx2; y1 = ny1; y2 = ny2; }
  };
  if (near?.exit) include(near.exit.path);
  for (const t of ['shower', 'eyewash', 'firstaid', 'aed', 'extinguisher', 'alarm', 'hydrant']) if (near?.[t]) include([[near[t].target.x, near[t].target.y]]);
  // Ei turhaa aluetta rakennuksen ulkopuolelta (piirustuksen selitteet, otsikko)
  if (g.x?.length > 1) { const ps = g.x.map((a) => a.p); x1 = Math.max(x1, Math.min(...ps) - sx * 0.8); x2 = Math.min(x2, Math.max(...ps) + sx * 0.8); }
  if (g.y?.length > 1) { const ps = g.y.map((a) => a.p); y1 = Math.max(y1, Math.min(...ps) - sy * 0.8); y2 = Math.min(y2, Math.max(...ps) + sy * 0.8); }
  // Ote vähintään 1,6:1 ja enintään 3:1, jotta se mahtuu tulosteeseen
  let w = x2 - x1, h = y2 - y1;
  if (w / h < 1.6) { const nw = h * 1.6; x1 -= (nw - w) / 2; w = nw; }
  if (w / h > 3) { const nh = w / 3; y1 -= (nh - h) / 2; h = nh; }
  x1 = Math.max(Math.min(x1, W - w), Math.min(0, W - w)); y1 = Math.max(Math.min(y1, H - h), Math.min(0, H - h));
  return [Math.round(x1), Math.round(y1), Math.round(w), Math.round(h)];
}

// ---------- Työlupa ----------
/** Paikka lupanäkymälle; täytetään mountPermitMap-kutsulla. */
const permitMapSlot = (p) => (p.map ? '<div id="pmap" class="panel pmap"><h3>Sijainti kartalla</h3><p class="muted">Ladataan karttaa…</p></div>' : '');
async function mountPermitMap(p) {
  const box = $('#pmap');
  if (!box || !p.map) return;
  let l;
  try { l = await api(`api/map/levels/${p.map.level.id}`); } catch (e) { box.innerHTML = `<h3>Sijainti kartalla</h3><div class="alert warn">${esc(e.message)}</div>`; return; }
  const d = l.data, S = symSize(l);
  const head = `<h3>Sijainti kartalla: ${esc(levelName(l))}${p.map.cell ? `, pilariväli <span class="mono">${esc(p.map.cell)}</span>` : ''}</h3>
    ${p.map.inherited ? '<p class="muted small">Sijainti tulee laitteen tiedoista.</p>' : ''}`;
  const rect = MG().cellRect(d.grid, p.map.cell);
  if (!rect) { box.innerHTML = `${head}<div class="alert warn">Pilariväliä ${p.map.cell ? `"${esc(p.map.cell)}" ` : ''}ei löydy tason ruudukosta. Tarkista luvan tai laitteen sijainti.</div>`; return; }
  const near = MG().nearestByType(d, { x: rect.cx, y: rect.cy });
  const vb = cropBox(l, rect, near, S);
  const ppm = MG().pxPerMeter(d.grid);
  const hot = new Set(Object.values(near).map((n) => n.target));
  const svg = `<svg class="pmapsvg" xmlns="http://www.w3.org/2000/svg" viewBox="${vb.join(' ')}" preserveAspectRatio="xMidYMid meet">
    ${l.file_id ? `<image href="${mapImg(l)}" x="0" y="0" width="${l.width}" height="${l.height}"/>` : ''}
    ${routesSvg(d.routes.filter((r) => r.k === 'exit'), S, ppm)}${near.exit2 ? pathSvg(near.exit2.path, S, true) : ''}${near.exit ? pathSvg(near.exit.path, S) : ''}
    ${d.points.map((pt) => pointSvg(pt, S, hot.has(pt) ? `<circle r="${S * 0.95}" fill="none" stroke="#1A61A8" stroke-width="${S * 0.12}"/>` : '')).join('')}
    ${gridSvg(d.grid, S, vb)}${workSvg(rect, S)}</svg>`;
  box.innerHTML = `${head}<div class="pmapgrid"><div>${svg}
      <div class="muted small noprint"><a href="#/maps/${l.id}?cell=${encodeURIComponent(p.map.cell)}">Avaa koko kartta</a></div></div>
    <div>${nearTable(d.grid, near, (px) => (ppm ? `${Math.round(px / ppm)} m` : ''))}
      ${near.exit ? `<p class="small">Vihreä viiva näyttää reitin lähimpään ${near.exit.viaStairs ? 'portaaseen' : 'hätäpoistumistiehen'} (${esc(near.exit.target.id)})${near.exit2 ? `, pisteviiva toiseen (${esc(near.exit2.target.id)})` : ''}.</p>` : ''}</div></div>`;
}

/** Lupalomakkeen ja laitteen sijaintikentät: taso + pilariväli. */
function mapFields(cur = {}, { disabled = false, hint = '' } = {}) {
  return `<div class="grid cols-3 mapfields hidden">
    <div class="field"><label>Kartan taso</label><select name="map_level_id" data-map-level data-cur="${esc(cur.map_level_id || '')}" ${disabled ? 'disabled' : ''}><option value="">–</option></select></div>
    <div class="field"><label>Pilariväli</label><input name="map_cell" value="${esc(cur.map_cell || '')}" placeholder="esim. J17-18" ${disabled ? 'disabled' : ''}></div>
    <div class="field"><div class="hint" style="margin-top:1.6rem">${esc(hint)}</div></div></div>`;
}
/** Täyttää tasovalinnat. Kentät näkyvät vain, jos tasoja on. */
async function fillMapFields(root = document, { plantId = null, orgId = null } = {}) {
  const boxes = $$('.mapfields', root);
  if (!boxes.length) return [];
  const levels = await api('api/map/levels').catch(() => []);
  const fit = levels.filter((l) => (!orgId || l.org_id === Number(orgId)) && (!plantId || !l.plant_id || l.plant_id === Number(plantId)));
  for (const b of boxes) {
    const s = $('[data-map-level]', b), cur = s.value || s.dataset.cur;
    s.innerHTML = '<option value="">–</option>' + fit.map((l) => `<option value="${l.id}" ${sel(l.id, cur)}>${esc(levelName(l))}${l.plant_name && !plantId ? ` · ${esc(l.plant_name)}` : ''}</option>`).join('');
    b.classList.toggle('hidden', !fit.length && !cur);
  }
  return fit;
}
/** Lupalomake: laitteen valinta tuo laitteen sijainnin, jos luvalle ei ole annettu omaa. */
function bindPermitMapFields(getEqs, getCustomer) {
  const box = $('.mapfields');
  if (!box) return;
  const refill = () => fillMapFields(document, { plantId: $('#pplant')?.value || null, orgId: getCustomer?.() || null });
  refill();
  $('#pplant')?.addEventListener('change', refill);
  $('#peq')?.addEventListener('change', () => {
    const e = getEqs().find((x) => String(x.id) === $('#peq').value);
    const lv = $('[name=map_level_id]', box), cell = $('[name=map_cell]', box);
    if (e?.map_level_id && !lv.value && !cell.value) { lv.value = e.map_level_id; cell.value = e.map_cell || ''; toast('Sijainti kartalla haettiin laitteen tiedoista', 'info'); }
  });
}
