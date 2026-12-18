// Tehdaskartta: tasot (kerrokset), layout-kuva, pilariruudukko, reitit ja hätäpisteet.
// Laskenta (pilariväli, lyhin reitti) on public/map-geo.js:ssä, jota käyttää sekä selain että testit.
const G = require('../public/map-geo.js');

const num = (v) => (Number.isFinite(Number(v)) ? Math.round(Number(v) * 10) / 10 : null);
const str = (v, n) => String(v ?? '').trim().slice(0, n);

/** Tarkistaa ja siistii tason datan. Rajat estävät valtavat tallennukset. */
function cleanData(d) {
  d = d && typeof d === 'object' ? d : {};
  const axes = (a) => (Array.isArray(a) ? a.slice(0, 400) : [])
    .map((x) => ({ l: str(x?.l, 12), p: num(x?.p) })).filter((x) => x.l && x.p !== null);
  const grid = { x: axes(d.grid?.x), y: axes(d.grid?.y) };
  for (const k of ['mx', 'my']) { const v = Number(d.grid?.[k]); if (v > 0 && v < 1000) grid[k] = v; }
  const routes = (Array.isArray(d.routes) ? d.routes.slice(0, 500) : []).map((r) => ({
    k: ['exit', 'side'].includes(r?.k) ? r.k : 'main',
    ...(Number(r?.w) > 0 ? { w: Math.min(30, Math.max(0.2, Math.round(Number(r.w) * 10) / 10)) } : {}),
    pts: (Array.isArray(r?.pts) ? r.pts.slice(0, 500) : []).map((p) => [num(p?.[0]), num(p?.[1])]).filter((p) => p[0] !== null && p[1] !== null),
  })).filter((r) => r.pts.length >= 2);
  const points = (Array.isArray(d.points) ? d.points.slice(0, 2000) : []).filter((p) => G.TYPES[p?.t])
    .map((p) => ({ t: p.t, id: str(p.id, 24), x: num(p.x), y: num(p.y), n: str(p.n, 120) })).filter((p) => p.x !== null && p.y !== null);
  const out = { grid, routes, points };
  if (d.src && typeof d.src === 'object') out.src = { page: Math.max(1, parseInt(d.src.page, 10) || 1), scale: num(d.src.scale) || 1 };
  return out;
}

module.exports = function mountMap(api, h) {
  const { q, fail, wrap, need, isCustomer, linkedCustomerIds, audit } = h;
  const isAdmin = (u) => u.role === 'admin';
  const levelRow = (l) => l && ({ ...l, data: JSON.parse(l.data || '{}') });
  const canSee = (user, l) => l && linkedCustomerIds(user).includes(l.org_id);
  const ownFile = (orgId, id) => {
    if (!id) return null;
    if (!q.get(`SELECT id FROM files WHERE id=? AND org_id=?`, id, orgId)) fail('Tiedostoa ei löytynyt');
    return Number(id);
  };
  const ownPlant = (orgId, id) => {
    if (!id) return null;
    if (!q.get(`SELECT id FROM plants WHERE id=? AND org_id=?`, id, orgId)) fail('Laitosta ei löytynyt');
    return Number(id);
  };

  api.get('/map/levels', (req, res) => {
    const ids = linkedCustomerIds(req.user);
    if (!ids.length) return res.json([]);
    const where = [`l.org_id IN (${ids.map(() => '?').join(',')})`], p = [...ids];
    if (req.query.plant_id) { where.push('(l.plant_id=? OR l.plant_id IS NULL)'); p.push(req.query.plant_id); }
    res.json(q.all(`SELECT l.id,l.org_id,l.plant_id,l.name,l.elevation,l.sort,l.file_id,l.source_file_id,l.width,l.height,l.updated_at, pl.name plant_name,
        (SELECT COUNT(*) FROM equipment e WHERE e.map_level_id=l.id) equipment_count
      FROM map_levels l LEFT JOIN plants pl ON pl.id=l.plant_id WHERE ${where.join(' AND ')} ORDER BY pl.name, l.sort, l.name`, ...p));
  });
  api.get('/map/levels/:id', wrap((req, res) => {
    const l = q.get(`SELECT l.*, pl.name plant_name FROM map_levels l LEFT JOIN plants pl ON pl.id=l.plant_id WHERE l.id=?`, req.params.id);
    if (!canSee(req.user, l)) fail('Tasoa ei löytynyt', 404);
    res.json(levelRow(l));
  }));
  api.post('/map/levels', need(isAdmin), wrap((req, res) => {
    const b = req.body, org = req.user.org_id;
    if (!str(b.name, 80)) fail('Tason nimi vaaditaan');
    const r = q.run(`INSERT INTO map_levels (org_id,plant_id,name,elevation,sort,file_id,source_file_id,width,height,data) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      org, ownPlant(org, b.plant_id), str(b.name, 80), str(b.elevation, 40) || null, parseInt(b.sort, 10) || 0,
      ownFile(org, b.file_id), ownFile(org, b.source_file_id), parseInt(b.width, 10) || null, parseInt(b.height, 10) || null, JSON.stringify(cleanData(b.data)));
    audit(req.user, 'map_level', r.lastInsertRowid, 'create', { name: b.name });
    res.json(levelRow(q.get(`SELECT * FROM map_levels WHERE id=?`, r.lastInsertRowid)));
  }));
  api.put('/map/levels/:id', need(isAdmin), wrap((req, res) => {
    const l = q.get(`SELECT * FROM map_levels WHERE id=? AND org_id=?`, req.params.id, req.user.org_id);
    if (!l) fail('Tasoa ei löytynyt', 404);
    const b = req.body, org = req.user.org_id;
    const has = (k) => Object.prototype.hasOwnProperty.call(b, k);
    q.run(`UPDATE map_levels SET plant_id=?, name=?, elevation=?, sort=?, file_id=?, source_file_id=?, width=?, height=?, data=?, updated_at=datetime('now') WHERE id=?`,
      has('plant_id') ? ownPlant(org, b.plant_id) : l.plant_id,
      has('name') ? (str(b.name, 80) || fail('Tason nimi vaaditaan')) : l.name,
      has('elevation') ? str(b.elevation, 40) || null : l.elevation,
      has('sort') ? parseInt(b.sort, 10) || 0 : l.sort,
      has('file_id') ? ownFile(org, b.file_id) : l.file_id,
      has('source_file_id') ? ownFile(org, b.source_file_id) : l.source_file_id,
      has('width') ? parseInt(b.width, 10) || null : l.width,
      has('height') ? parseInt(b.height, 10) || null : l.height,
      has('data') ? JSON.stringify(cleanData(b.data)) : l.data, l.id);
    audit(req.user, 'map_level', l.id, has('data') ? 'update_map' : 'update');
    res.json(levelRow(q.get(`SELECT * FROM map_levels WHERE id=?`, l.id)));
  }));
  api.delete('/map/levels/:id', need(isAdmin), wrap((req, res) => {
    const l = q.get(`SELECT * FROM map_levels WHERE id=? AND org_id=?`, req.params.id, req.user.org_id);
    if (!l) fail('Tasoa ei löytynyt', 404);
    q.tx(() => {
      q.run(`UPDATE equipment SET map_level_id=NULL WHERE map_level_id=?`, l.id);
      q.run(`UPDATE permits SET map_level_id=NULL WHERE map_level_id=?`, l.id);
      q.run(`DELETE FROM map_levels WHERE id=?`, l.id);
    });
    audit(req.user, 'map_level', l.id, 'delete', { name: l.name });
    res.json({ ok: true });
  }));

  // Lupa- ja laitesijainnin tarkistus: tason on oltava saman tilaajan
  function checkLevel(orgId, id) {
    if (!id) return null;
    if (!q.get(`SELECT id FROM map_levels WHERE id=? AND org_id=?`, id, orgId)) fail('Kartan tasoa ei löytynyt');
    return Number(id);
  }
  /** Luvan sijainti kartalla: luvan oma tai laitteelta peritty. */
  function permitMap(p) {
    let levelId = p.map_level_id, cell = p.map_cell, inherited = false;
    if (!levelId && p.equipment_id) {
      const e = q.get(`SELECT map_level_id, map_cell FROM equipment WHERE id=?`, p.equipment_id);
      if (e?.map_level_id) { levelId = e.map_level_id; cell = cell || e.map_cell; inherited = true; }
    }
    if (!levelId) return null;
    const l = q.get(`SELECT id,name,elevation,plant_id FROM map_levels WHERE id=?`, levelId);
    return l ? { level: l, cell: cell || '', inherited } : null;
  }
  // Layout-kuvan saa lukea jokainen, joka näkee tason (myös tilaajaan liitetty urakoitsija luvan kartalla)
  const canReadMapFile = (user, fileId) => {
    const ids = linkedCustomerIds(user);
    return ids.length > 0 && !!q.get(`SELECT 1 FROM map_levels WHERE (file_id=? OR source_file_id=?) AND org_id IN (${ids.map(() => '?').join(',')})`, fileId, fileId, ...ids);
  };
  return { checkLevel, permitMap, canReadMapFile, isCustomer };
};
module.exports.cleanData = cleanData;

/**
 * Luvan lähimmät turvapisteet kartalta (myös Hälytä apua -näkymälle). Sijainti: luvan map_level_id + map_cell,
 * tai laitteelta peritty. Palauttaa null, jos sijaintia ei ole tai pilariväliä ei löydy ruudukosta.
 * items: [{ key, type, label, id, note, cell, meters, via_routes }] järjestyksessä exit, exit2, shower, eyewash, firstaid, aed, alarm, hydrant, extinguisher.
 */
function nearestForPermit(q, p) {
  let levelId = p.map_level_id, cell = p.map_cell;
  if (!levelId && p.equipment_id) {
    const e = q.get(`SELECT map_level_id, map_cell FROM equipment WHERE id=?`, p.equipment_id);
    if (e?.map_level_id) { levelId = e.map_level_id; cell = cell || e.map_cell; }
  }
  const l = levelId && q.get(`SELECT id,name,elevation,data FROM map_levels WHERE id=?`, levelId);
  if (!l) return null;
  const d = JSON.parse(l.data || '{}');
  const rect = G.cellRect(d.grid, cell);
  if (!rect) return null;
  const near = G.nearestByType(d, { x: rect.cx, y: rect.cy });
  const ppm = G.pxPerMeter(d.grid);
  const keys = G.NEAREST.flatMap((t) => (t === 'exit' ? ['exit', 'exit2'] : [t]));
  const items = keys.filter((k) => near[k]).map((k) => {
    const n = near[k], t = n.target;
    return { key: k, type: t.t, label: k === 'exit2' ? 'Toinen poistumistie' : k === 'exit' ? (n.viaStairs ? 'Poistuminen portaan kautta' : 'Hätäpoistumistie') : G.TYPES[t.t].label,
      id: t.id, note: t.n || '', cell: G.cellLabel(d.grid, t.x, t.y), meters: ppm ? Math.round(n.dist / ppm) : null, via_routes: n.viaRoutes };
  });
  return { level: { id: l.id, name: l.name, elevation: l.elevation }, cell, items };
}
module.exports.nearestForPermit = nearestForPermit;

/**
 * Lähin ovi (hätäuloskäytävä) tason nimen ja pilarin perusteella, esim. Hälytä apua -näkymän "Olen muualla".
 * Pilari voi olla "J/40", "J40", "J17-18" tai "J-K/17-18". Palauttaa { label, cell, meters, level } tai null.
 */
function nearestDoor(q, orgId, levelName, pillar) {
  const name = String(levelName || '').trim().toLowerCase();
  if (!name || !String(pillar || '').trim()) return null;
  const l = q.all(`SELECT id,name,data FROM map_levels WHERE org_id=? ORDER BY sort, id`, orgId).find((x) => x.name.trim().toLowerCase() === name);
  if (!l) return null;
  const d = JSON.parse(l.data || '{}');
  const rect = G.cellRect(d.grid, String(pillar).trim());
  if (!rect) return null;
  const n = G.nearestByType(d, { x: rect.cx, y: rect.cy }).exit;
  if (!n) return null;
  const ppm = G.pxPerMeter(d.grid), t = n.target;
  return { label: [t.id, t.n].filter(Boolean).join(', ') + (n.viaStairs ? ' (portaan kautta)' : ''), cell: G.cellLabel(d.grid, t.x, t.y),
    meters: ppm ? Math.round(n.dist / ppm) : null, level: l.name };
}
module.exports.nearestDoor = nearestDoor;
