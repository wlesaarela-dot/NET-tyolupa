// Tehdaskartta: pilariväli, lyhin reitti, akselien tunnistus ja tasojen rajapinta: npm test
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const G = require('../public/map-geo.js');

// Ruudukko kuten testilayoutissa: pystyakselit 8–80 (100 px välein), vaaka-akselit J, L, N (ylhäältä alas 200 px välein)
const grid = { x: G.evenAxes(G.parseLabels('8-80'), 100, 7300), y: G.evenAxes(G.parseLabels('N, L, J'), 100, 500), mx: 6, my: 10 };

test('akselitunnukset ja pilariväli', () => {
  assert.deepEqual(G.parseLabels('8-11, 14'), ['8', '9', '10', '11', '14']);
  assert.deepEqual(G.parseLabels('A-D'), ['A', 'B', 'C', 'D']);
  assert.deepEqual(G.parseLabels('J, L, N'), ['J', 'L', 'N']);
  const r = G.cellRect(grid, 'J17-18');
  assert.equal(r.cx, 100 + 9.5 * 100);
  assert.equal(r.cy, 500);
  assert.deepEqual([r.x1, r.x2], [1000, 1100]);
  const r2 = G.cellRect(grid, 'l-n / 33–34');
  assert.deepEqual([r2.cx, r2.cy], [2650, 200]);
  assert.equal(G.cellRect(grid, '17-18'), null, 'toinen suunta puuttuu');
  assert.equal(G.cellRect(grid, 'X17'), null);
  assert.equal(G.cellLabel(grid, 2650, 200), 'L–N / 33–34');
  assert.equal(G.cellLabel(grid, 1050, 500), 'J / 17–18');
  assert.equal(G.pxPerMeter(grid), (100 / 6 + 200 / 10) / 2);
});

test('lyhin reitti kulkee piirrettyjä reittejä pitkin ja valitsee lähimmän uloskäytävän', () => {
  // Pääkäytävä vaakaan y=200, poikkikäytävät alas uloskäytäville; seinä estää suoran reitin
  const routes = [
    { k: 'main', pts: [[100, 200], [7300, 200]] },
    { k: 'exit', pts: [[1300, 200], [1300, 560]] }, // ovi A
    { k: 'exit', pts: [[3000, 205], [3000, 560]] }, // ovi B, pää 5 px käytävän vieressä (T-risteys)
  ];
  const data = { grid, routes, points: [
    { t: 'exit', id: 'A', x: 1300, y: 560 }, { t: 'exit', id: 'B', x: 3000, y: 560 },
    { t: 'shower', id: 'HS1', x: 900, y: 190 }, { t: 'shower', id: 'HS2', x: 1500, y: 190 },
  ] };
  const from = { x: 1050, y: 300 };
  const n = G.nearestByType(data, from);
  assert.equal(n.exit.target.id, 'A');
  assert.ok(n.exit.viaRoutes);
  // Lähtö → käytävälle (100) → oikealle 1300:aan (250) → alas oveen (360)
  assert.ok(Math.abs(n.exit.dist - (100 + 250 + 360)) < 1, n.exit.dist);
  assert.deepEqual(n.exit.path[0], [1050, 300]);
  assert.deepEqual(n.exit.path[n.exit.path.length - 1], [1300, 560]);
  assert.equal(n.shower.target.id, 'HS1');
  // Ilman reittejä linnuntie
  const n2 = G.nearestByType({ grid, routes: [], points: data.points }, from);
  assert.equal(n2.exit.viaRoutes, false);
  // T-risteys yhdistyy: B löytyy reittiä pitkin, kun A puuttuu
  const n3 = G.nearestByType({ grid, routes, points: data.points.filter((p) => p.id !== 'A') }, from);
  assert.equal(n3.exit.target.id, 'B');
  assert.ok(n3.exit.viaRoutes);
  assert.ok(Math.abs(n3.exit.dist - (100 + 1950 + 360)) < 6, n3.exit.dist);
  // Ei uloskäytävää: porras kelpaa poistumistieksi
  const n4 = G.nearestByType({ grid, routes, points: [{ t: 'stairs', id: 'P2', x: 2000, y: 210 }] }, from);
  assert.equal(n4.exit.target.id, 'P2');
  assert.equal(n4.exit.viaStairs, true);
});

test('risteävät reitit yhdistyvät', () => {
  const g = G.buildGraph([{ k: 'main', pts: [[0, 100], [200, 100]] }, { k: 'main', pts: [[100, 0], [100, 200]] }]);
  const mid = g.nodes.findIndex((p) => p[0] === 100 && p[1] === 100);
  assert.ok(mid >= 0);
  assert.equal(g.adj[mid].length, 4);
});

test('pilarinumerot tunnistetaan CAD-PDF:n teksteistä', () => {
  const items = [];
  for (const l of G.parseLabels('8-20')) { const x = 100 + (Number(l) - 8) * 50; items.push({ s: l, x, y: 20 }, { s: l, x: x + 0.5, y: 600 }); }
  for (const [l, y] of [['N', 150], ['L', 300], ['J', 450]]) items.push({ s: l, x: 30, y }, { s: l, x: 800, y: y + 0.4 });
  // Häiriöitä: sama lyhenne useassa paikassa samalla rivillä ja pitkä teksti
  items.push({ s: 'S', x: 200, y: 380 }, { s: 'S', x: 500, y: 380 }, { s: 'S', x: 700, y: 380 }, { s: 'PÄÄKULKUREITTI', x: 300, y: 200 }, { s: 'PÄÄKULKUREITTI', x: 600, y: 200 });
  const ax = G.detectAxes(items, 830, 620);
  assert.deepEqual(ax.x.map((a) => a.l), G.parseLabels('8-20'));
  assert.deepEqual(ax.y.map((a) => a.l), ['N', 'L', 'J']);
  assert.equal(ax.x[0].p, 100.3);
});

test('pisteiden tuonti listasta', () => {
  const r = G.parsePointRows(grid, 'HS-01;Hätäsuihku;L-N/10-11\nOVI 201;UK;J/10-11\nX;tuntematon;J10\nPP;Palopainike;Q1');
  assert.deepEqual(r.ok.map((p) => [p.t, p.id, p.x, p.y]), [['shower', 'HS-01', 350, 200], ['exit', 'OVI 201', 350, 500]]);
  assert.equal(r.bad.length, 2);
});

// ---------- Rajapinta ----------
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tyolupa-map-'));
delete process.env.DEV_MODE;
const app = require('../server/index.js');
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
after(() => server.close());
function client() {
  let cookie = '';
  const c = async (method, url, body) => {
    const r = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  c.upload = async (name, buf, type) => {
    const fd = new FormData(); fd.append('files', new Blob([buf], { type }), name); fd.append('folder', 'Tehdaskartta');
    const r = await fetch(base + '/api/files', { method: 'POST', headers: { cookie }, body: fd });
    return (await r.json())[0];
  };
  c.raw = async (url) => (await fetch(base + url, { headers: { cookie } })).status;
  return c;
}

test('tasot, luvan sijainti laitteelta ja urakoitsijan pääsy karttaan', async () => {
  const admin = client(), sup = client(), ca = client(), other = client();
  await admin('POST', '/api/register/customer', { orgName: 'Tehdas K', name: 'Admin', email: 'ka@t.fi', password: 'salasana1' });
  await admin('POST', '/api/users', { name: 'Tiina', email: 'kt@t.fi', role: 'supervisor', password: 'salasana1' });
  await sup('POST', '/api/auth/login', { email: 'kt@t.fi', password: 'salasana1' });
  const me = (await admin('GET', '/api/me')).body;
  const plant = (await admin('POST', '/api/plants', { name: 'PK1' })).body;
  const img = await admin.upload('alakerta.png', Buffer.from('89504e470d0a1a0a', 'hex'), 'image/png');

  // Vain pääkäyttäjä ylläpitää karttaa
  assert.equal((await sup('POST', '/api/map/levels', { name: 'X' })).status, 403);
  let r = await admin('POST', '/api/map/levels', { name: 'Alakerta', elevation: '+0,000', plant_id: plant.id, file_id: img.id, width: 7400, height: 600,
    data: { grid, routes: [{ k: 'main', w: 99, pts: [[100, 200], [7300, 200], ['x', 1]] }, { k: 'bogus', pts: [[1, 1]] }], points: [{ t: 'shower', id: 'HS-01', x: 900, y: 190 }, { t: 'hack', x: 1, y: 1 }] } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const lv = r.body;
  assert.equal(lv.data.routes.length, 1, 'virheelliset reitit siivotaan');
  assert.equal(lv.data.routes[0].pts.length, 2);
  assert.equal(lv.data.routes[0].w, 30, 'reitin leveys rajataan');
  assert.deepEqual(lv.data.points.map((p) => p.t), ['shower']);
  r = await admin('PUT', `/api/map/levels/${lv.id}`, { data: { ...lv.data, points: [...lv.data.points, { t: 'exit', id: 'OVI 201', x: 1300, y: 560 }] } });
  assert.equal(r.body.data.points.length, 2);
  assert.equal((await sup('GET', `/api/map/levels?plant_id=${plant.id}`)).body.length, 1);

  // Laitteen sijainti periytyy luvalle
  const eq = (await admin('POST', '/api/equipment', { plant_id: plant.id, position: '310-P-101', name: 'Pumppu', map_level_id: lv.id, map_cell: 'J17-18' })).body;
  assert.deepEqual([eq.map_level_id, eq.map_cell], [lv.id, 'J17-18']);
  let p = (await admin('POST', '/api/permits', { title: 'Pumpun vaihto', type: 'general', plant_id: plant.id, equipment_id: eq.id })).body;
  assert.equal(p.map.level.name, 'Alakerta');
  assert.equal(p.map.cell, 'J17-18');
  assert.equal(p.map.inherited, true);
  p = (await admin('PUT', `/api/permits/${p.id}`, { map_level_id: lv.id, map_cell: 'L-N/33-34' })).body;
  assert.deepEqual([p.map.cell, p.map.inherited], ['L-N/33-34', false]);

  // Palvelimen apufunktio lähimmille pisteille (Hälytä apua -näkymä)
  const { q } = require('../server/db.js');
  const nf = require('../server/map.js').nearestForPermit(q, q.get(`SELECT * FROM permits WHERE id=?`, p.id));
  assert.equal(nf.level.name, 'Alakerta');
  assert.deepEqual(nf.items.map((i) => i.key), ['exit', 'shower']);
  assert.equal(nf.items[0].id, 'OVI 201');
  assert.ok(nf.items[0].meters > 0);
  // Lähin ovi tason nimellä ja pilarilla (Olen muualla)
  const door = require('../server/map.js').nearestDoor(q, lv.org_id, ' alakerta ', 'L-N/33-34');
  assert.equal(door.label, 'OVI 201'); assert.ok(door.meters > 0); assert.equal(door.level, 'Alakerta');
  assert.equal(require('../server/map.js').nearestDoor(q, lv.org_id, 'Ei ole', 'J40'), null);
  // Toisen tilaajan tasoa ei voi käyttää eikä nähdä
  await other('POST', '/api/register/customer', { orgName: 'Muu', name: 'M', email: 'km@t.fi', password: 'salasana1' });
  assert.equal((await other('GET', `/api/map/levels/${lv.id}`)).status, 404);
  assert.equal((await other('POST', '/api/permits', { title: 'X', type: 'general', map_level_id: lv.id })).status, 400);
  assert.equal(await other.raw(`/api/files/${img.id}/raw`), 404);

  // Tilaajaan liitetty urakoitsija näkee tason ja layout-kuvan luvan kartalla
  await ca('POST', '/api/register/contractor', { orgName: 'Urakka K', name: 'U', email: 'ku@t.fi', password: 'salasana1' });
  await ca('POST', '/api/org/links', { code: me.org.join_code });
  assert.equal((await ca('GET', `/api/map/levels/${lv.id}`)).status, 200);
  assert.equal(await ca.raw(`/api/files/${img.id}/raw`), 200);

  // Tason poisto irrottaa sijainnit
  assert.equal((await admin('DELETE', `/api/map/levels/${lv.id}`)).status, 200);
  assert.equal((await admin('GET', `/api/permits/${p.id}`)).body.map, null);
  assert.equal((await admin('GET', `/api/equipment/${eq.id}`)).body.map_level_id, null);
});
