/* LOCKOUT tehdaskartta: pilariruudukko, sijainnin tulkinta ja lyhin reitti piirrettyjä reittejä pitkin.
   Puhdasta laskentaa ilman DOMia: sama tiedosto toimii selaimessa (window.MapGeo) ja testeissä (require).
   Koordinaatit ovat layout-kuvan pikseleitä. Tason data:
   { grid: { x: [{ l: '8', p: 120 }, ...], y: [{ l: 'J', p: 900 }, ...], mx: 6, my: 10 },
     routes: [{ k: 'main' | 'exit', pts: [[x, y], ...] }],
     points: [{ t: 'shower', id: 'HS-01', x, y, n: 'huomio' }] }
   grid.x = pystysuorat pilarilinjat (sijainti kuvan x-akselilla), grid.y = vaakasuorat. mx/my = pilarijako metreinä (valinnainen). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MapGeo = api;
}(typeof self !== 'undefined' ? self : this, () => {
  const TYPES = {
    exit: { label: 'Hätäuloskäytävä', code: 'UK', color: '#00824A' },
    stairs: { label: 'Porras', code: 'P', color: '#4A4A50' },
    shower: { label: 'Hätäsuihku', code: 'HS', color: '#00824A' },
    eyewash: { label: 'Silmähuuhde', code: 'SH', color: '#00824A' },
    firstaid: { label: 'Ensiapu', code: 'EA', color: '#00824A' },
    aed: { label: 'Defibrillaattori', code: 'AED', color: '#00824A' },
    alarm: { label: 'Palopainike', code: 'PP', color: '#C8102E' },
    hydrant: { label: 'Paloposti', code: 'PO', color: '#C8102E' },
    extinguisher: { label: 'Sammutin', code: 'S', color: '#C8102E' },
    assembly: { label: 'Kokoontumispaikka', code: 'K', color: '#00824A' },
  };
  // Lupanäkymässä näytettävät lähimmät pisteet tässä järjestyksessä
  const NEAREST = ['exit', 'shower', 'eyewash', 'firstaid', 'aed', 'alarm', 'hydrant', 'extinguisher'];
  const ROUTE_KINDS = { main: 'Pääkulkureitti', side: 'Oikotie tai muu kulkureitti', exit: 'Hätäpoistumisreitti' };

  const norm = (s) => String(s ?? '').trim().toUpperCase();
  const avg = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZÅÄÖ';
  const natural = (a, b) => (/^\d+$/.test(a) && /^\d+$/.test(b) ? Number(a) - Number(b) : String(a).localeCompare(String(b), 'fi'));

  /** Akselitunnukset tekstistä: "8-80", "J, L, N", "A-H", "1-5, 7, 9". */
  function parseLabels(text) {
    const out = [];
    for (const part of String(text || '').split(/[,;\s]+/).filter(Boolean)) {
      const m = part.match(/^(\d+)[-–](\d+)$/);
      const l = part.match(/^([A-Za-zÅÄÖåäö])[-–]([A-Za-zÅÄÖåäö])$/);
      if (m) {
        const a = Number(m[1]), b = Number(m[2]), step = a <= b ? 1 : -1;
        if (Math.abs(b - a) > 500) continue;
        for (let i = a; ; i += step) { out.push(String(i)); if (i === b) break; }
      } else if (l) {
        const a = LETTERS.indexOf(norm(l[1])), b = LETTERS.indexOf(norm(l[2])), step = a <= b ? 1 : -1;
        for (let i = a; ; i += step) { out.push(LETTERS[i]); if (i === b) break; }
      } else out.push(norm(part));
    }
    return out;
  }
  /** Tasavälinen akselisto ensimmäisen ja viimeisen akselin kohdasta. */
  function evenAxes(labels, p1, p2) {
    const n = labels.length;
    return labels.map((l, i) => ({ l, p: n === 1 ? p1 : p1 + ((p2 - p1) * i) / (n - 1) }));
  }
  const spacing = (axes) => (axes.length > 1 ? Math.abs(axes[axes.length - 1].p - axes[0].p) / (axes.length - 1) : 0);

  /** Pikseleitä metrillä pilarijaon perusteella, tai null jos jakoa ei ole annettu. */
  function pxPerMeter(grid) {
    const s = [];
    if (grid?.mx > 0 && grid.x?.length > 1) s.push(spacing(grid.x) / grid.mx);
    if (grid?.my > 0 && grid.y?.length > 1) s.push(spacing(grid.y) / grid.my);
    return s.length ? avg(s) : null;
  }

  /** Pilariväli tekstistä ("J17-18", "J-L/33-34", "L 20") suorakulmioksi kuvan koordinaateissa. */
  function cellRect(grid, text) {
    if (!grid?.x?.length || !grid?.y?.length) return null;
    const tokens = norm(text).match(/[A-ZÅÄÖ]+|\d+/g) || [];
    const find = (axes, t) => axes.find((a) => norm(a.l) === t);
    const xs = [], ys = [];
    for (const t of tokens) {
      const ax = find(grid.x, t), ay = find(grid.y, t);
      // Sama tunnus molemmissa suunnissa (esim. numerot kahteen suuntaan): ensin se suunta, josta tunnus vielä puuttuu
      if (ax && ay) { if (!xs.length || ys.length) xs.push(ax); else ys.push(ay); }
      else if (ax) xs.push(ax);
      else if (ay) ys.push(ay);
    }
    if (!xs.length || !ys.length) return null;
    const range = (hits, axes) => {
      const ps = hits.map((h) => h.p);
      let a = Math.min(...ps), b = Math.max(...ps);
      if (a === b) { const h = (spacing(axes) || 20) * 0.25; a -= h; b += h; }
      return [a, b];
    };
    const [x1, x2] = range(xs, grid.x), [y1, y2] = range(ys, grid.y);
    return { x1, y1, x2, y2, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, xs: xs.map((a) => a.l), ys: ys.map((a) => a.l) };
  }

  /** Pisteen pilariväli tekstinä: "L–N / 33–34" tai "J / 17–18", kun piste on akselilla. */
  function cellLabel(grid, x, y) {
    if (!grid?.x?.length || !grid?.y?.length) return '';
    const one = (axes, v) => {
      const a = [...axes].sort((p, q) => p.p - q.p);
      const tol = (spacing(a) || 20) * 0.15;
      const near = a.find((k) => Math.abs(k.p - v) <= tol);
      if (near) return near.l;
      if (v < a[0].p) return `<${a[0].l}`;
      if (v > a[a.length - 1].p) return `>${a[a.length - 1].l}`;
      const i = a.findIndex((k) => k.p > v);
      return [a[i - 1].l, a[i].l].sort(natural).join('–');
    };
    return `${one(grid.y, y)} / ${one(grid.x, x)}`;
  }

  // ---------- Reittiverkko ----------
  const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  function project(p, a, b) {
    const vx = b[0] - a[0], vy = b[1] - a[1], L = vx * vx + vy * vy;
    let t = L ? ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L : 0;
    t = Math.max(0, Math.min(1, t));
    const q = [a[0] + t * vx, a[1] + t * vy];
    return { t, q, d: d2(p, q) };
  }
  function intersect(a, b, c, d) {
    const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]];
    const den = r[0] * s[1] - r[1] * s[0];
    if (Math.abs(den) < 1e-9) return null;
    const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
    if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
    return { t, u, q: [a[0] + t * r[0], a[1] + t * r[1]] };
  }

  /** Reittiverkko piirretyistä reiteistä. Risteävät viivat yhdistyvät, ja viivan pää liittyy toiseen viivaan tol-pikselin päästä. */
  function buildGraph(routes, tol = 12) {
    const segs = [];
    for (const r of routes || []) {
      const pts = (r.pts || []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
      for (let i = 1; i < pts.length; i++) if (d2(pts[i - 1], pts[i]) > 0) segs.push({ a: pts[i - 1], b: pts[i], cuts: [] });
    }
    const links = [];
    for (let i = 0; i < segs.length; i++) {
      for (let j = i + 1; j < segs.length; j++) {
        const x = intersect(segs[i].a, segs[i].b, segs[j].a, segs[j].b);
        if (x) { segs[i].cuts.push({ t: x.t, q: x.q }); segs[j].cuts.push({ t: x.u, q: x.q }); }
      }
    }
    // Lähes kiinni olevat päät (T-risteys, jota ei klikattu aivan viivalle)
    for (let i = 0; i < segs.length; i++) {
      for (const end of [segs[i].a, segs[i].b]) {
        for (let j = 0; j < segs.length; j++) {
          if (i === j) continue;
          const pr = project(end, segs[j].a, segs[j].b);
          if (pr.d > 0 && pr.d <= tol) { segs[j].cuts.push({ t: pr.t, q: pr.q }); links.push([end, pr.q]); }
        }
      }
    }
    const g = { nodes: [], adj: [], keys: new Map(), edges: [] };
    const node = (p) => {
      const k = `${Math.round(p[0] * 10)},${Math.round(p[1] * 10)}`;
      if (g.keys.has(k)) return g.keys.get(k);
      g.nodes.push([p[0], p[1]]); g.adj.push([]);
      g.keys.set(k, g.nodes.length - 1);
      return g.nodes.length - 1;
    };
    const edge = (i, j) => {
      if (i === j) return;
      const w = d2(g.nodes[i], g.nodes[j]);
      g.adj[i].push([j, w]); g.adj[j].push([i, w]); g.edges.push([i, j]);
    };
    for (const s of segs) {
      const pts = [{ t: 0, q: s.a }, ...s.cuts, { t: 1, q: s.b }].sort((p, q) => p.t - q.t);
      for (let i = 1; i < pts.length; i++) edge(node(pts[i - 1].q), node(pts[i].q));
    }
    for (const [p, q] of links) edge(node(p), node(q));
    return g;
  }
  /** Liitä piste verkkoon lähimmän viivan kohdalta. Palauttaa solmun, johon piste liittyy, ja matkan viivalle. */
  function attach(g, p) {
    let best = null;
    for (let e = 0; e < g.edges.length; e++) {
      const [i, j] = g.edges[e];
      if (i < 0) continue;
      const pr = project(p, g.nodes[i], g.nodes[j]);
      if (!best || pr.d < best.d) best = { ...pr, e };
    }
    if (!best) return null;
    const [i, j] = g.edges[best.e];
    if (best.t <= 0) return { n: i, off: best.d };
    if (best.t >= 1) return { n: j, off: best.d };
    // Katkaistaan särmä projektiopisteestä
    const k = g.nodes.length;
    g.nodes.push(best.q); g.adj.push([]);
    const wi = d2(g.nodes[i], best.q), wj = d2(g.nodes[j], best.q);
    g.adj[i] = g.adj[i].filter(([n]) => n !== j); g.adj[j] = g.adj[j].filter(([n]) => n !== i);
    g.edges[best.e] = [-1, -1];
    g.adj[i].push([k, wi]); g.adj[k].push([i, wi]); g.adj[j].push([k, wj]); g.adj[k].push([j, wj]);
    g.edges.push([i, k], [k, j]);
    return { n: k, off: best.d };
  }
  function dijkstra(g, src) {
    const n = g.nodes.length, dist = new Array(n).fill(Infinity), prev = new Array(n).fill(-1), done = new Array(n).fill(false);
    dist[src] = 0;
    for (;;) {
      let u = -1;
      for (let i = 0; i < n; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
      if (u < 0) break;
      done[u] = true;
      for (const [v, w] of g.adj[u]) if (dist[u] + w < dist[v]) { dist[v] = dist[u] + w; prev[v] = u; }
    }
    return { dist, prev };
  }

  /**
   * Lähimmät kohteet lähtöpisteestä reittejä pitkin. targets: [{ x, y, ... }].
   * Palauttaa kohteet järjestyksessä: { target, dist (px), path: [[x,y], ...], viaRoutes }.
   * Ilman reittejä etäisyys on linnuntie.
   */
  function nearestAlong(routes, from, targets, tol) {
    const start = [from.x, from.y];
    const g = buildGraph(routes, tol);
    const straight = () => targets.map((t) => ({ target: t, dist: d2(start, [t.x, t.y]), path: [start, [t.x, t.y]], viaRoutes: false }));
    if (!g.edges.length) return straight().sort((a, b) => a.dist - b.dist);
    const s = attach(g, start);
    const att = targets.map((t) => attach(g, [t.x, t.y]));
    const { dist, prev } = dijkstra(g, s.n);
    const res = targets.map((t, i) => {
      const a = att[i], direct = d2(start, [t.x, t.y]);
      const via = dist[a.n] + s.off + a.off;
      // Kohde suoraan vieressä tai verkko ei yllä: linnuntie
      if (!(via < Infinity) || direct <= s.off + a.off) return { target: t, dist: direct, path: [start, [t.x, t.y]], viaRoutes: false };
      const path = [[t.x, t.y]];
      for (let v = a.n; v >= 0; v = prev[v]) path.push(g.nodes[v]);
      path.push(start);
      return { target: t, dist: via, path: path.reverse(), viaRoutes: true };
    });
    return res.sort((a, b) => a.dist - b.dist);
  }

  /** Lähin kohde kustakin tyypistä. Poistumistieksi kelpaa porras, jos tasolla ei ole uloskäytävää. */
  function nearestByType(data, from, types = NEAREST) {
    const points = data?.points || [];
    const out = {};
    for (const t of types) {
      let cands = points.filter((p) => p.t === t);
      let viaStairs = false;
      if (t === 'exit' && !cands.length) { cands = points.filter((p) => p.t === 'stairs'); viaStairs = cands.length > 0; }
      if (!cands.length) continue;
      const all = nearestAlong(data.routes, from, cands);
      out[t] = { ...all[0], viaStairs };
      // Poistumisteitä voi olla useita: toiseksi lähin näytetään varareittinä
      if (t === 'exit' && all[1]) out.exit2 = { ...all[1], viaStairs };
    }
    return out;
  }

  /**
   * Pilarinumerot PDF:n tekstistä. items: [{ s, x, y }] tekstien keskipisteet kuvan koordinaateissa.
   * CAD-layoutissa akselitunnus on piirustuksen molemmilla reunoilla: pystyakselin tunnus ylhäällä ja alhaalla
   * samassa x-kohdassa, vaaka-akselin tunnus vasemmalla ja oikealla samassa y-kohdassa. Kaikki saman suunnan
   * tunnukset ovat samoilla kahdella rivillä, mikä erottaa ne muusta tekstistä.
   */
  function detectAxes(items, W, H) {
    const short = items.filter((it) => /^[A-ZÅÄÖ0-9]{1,4}$/i.test(String(it.s).trim()));
    const byLabel = new Map();
    for (const it of short) { const k = norm(it.s); if (!byLabel.has(k)) byLabel.set(k, []); byLabel.get(k).push(it); }
    const pick = (along, across, size) => {
      const tolA = Math.max(2, size.a * 0.004), minGap = size.b * 0.25, bucket = Math.max(2, size.b * 0.01);
      const found = [];
      for (const [l, list] of byLabel) {
        let best = null;
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          const p = list[i], q = list[j];
          if (Math.abs(p[along] - q[along]) > tolA) continue;
          const gap = Math.abs(p[across] - q[across]);
          if (gap >= minGap && (!best || gap > best.gap)) best = { l, gap, pos: (p[along] + q[along]) / 2, rows: [Math.min(p[across], q[across]), Math.max(p[across], q[across])] };
        }
        if (best) found.push({ ...best, key: best.rows.map((r) => Math.round(r / bucket)).join(':') });
      }
      const count = new Map();
      for (const f of found) count.set(f.key, (count.get(f.key) || 0) + 1);
      // Rivipari voi heittää pyöristysrajalla yhden askeleen, joten naapuriavaimet lasketaan samaan joukkoon
      const near = (a, b) => a.split(':').every((v, i) => Math.abs(Number(v) - Number(b.split(':')[i])) <= 1);
      let bestKey = null, bestN = 0;
      for (const k of count.keys()) {
        const n = found.filter((f) => near(f.key, k)).length;
        if (n > bestN) { bestN = n; bestKey = k; }
      }
      if (bestN < 2) return [];
      return found.filter((f) => near(f.key, bestKey)).map((f) => ({ l: f.l, p: Math.round(f.pos * 10) / 10 })).sort((a, b) => a.p - b.p);
    };
    return {
      x: pick('x', 'y', { a: W, b: H }),
      y: pick('y', 'x', { a: H, b: W }),
    };
  }

  /** Pisteiden tuonti riveistä "tunnus;tyyppi;pilariväli[;huomio]". Tyyppi nimenä tai lyhenteenä. */
  function parsePointRows(grid, text) {
    const ok = [], bad = [];
    const typeOf = (s) => {
      const v = norm(s);
      return Object.keys(TYPES).find((k) => norm(k) === v || norm(TYPES[k].code) === v || norm(TYPES[k].label) === v) || null;
    };
    for (const line of String(text || '').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const [id, type, cell, note] = line.split(/[;\t]/).map((s) => (s || '').trim());
      const t = typeOf(type);
      const r = cellRect(grid, cell);
      if (!t) { bad.push(`${line}: tuntematon tyyppi "${type}"`); continue; }
      if (!r) { bad.push(`${line}: pilariväliä "${cell}" ei löydy ruudukosta`); continue; }
      ok.push({ t, id: id.slice(0, 24), x: Math.round(r.cx), y: Math.round(r.cy), n: (note || '').slice(0, 120) });
    }
    return { ok, bad };
  }

  return { TYPES, NEAREST, ROUTE_KINDS, parseLabels, evenAxes, spacing, pxPerMeter, cellRect, cellLabel, buildGraph, nearestAlong, nearestByType, detectAxes, parsePointRows };
}));
