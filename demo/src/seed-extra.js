// Demon lisäaineisto oikean seed.js:n päälle: PI-kaavio, laitekuva ja kaksi lupatyyppiä lisää
const { q } = require('../../server/db');
const fs = require('../shims/fs');
const iso = (h) => new Date(Date.now() + h * 3600000).toISOString();
const enc = (s) => new TextEncoder().encode(s);
// Tehdaskartta: testilayout (kartta/esimerkki-layout-alakerta.pdf, 4000 px) ja sen ruudukko, reitit ja turvapisteet
const MAP_PNG = [require('./map-alakerta.png'), require('./map-konetaso.png')];
const MAP_LEVELS = require('./map-demo.json');

const PID = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 520" font-family="Arial,sans-serif" font-size="14">
<rect width="900" height="520" fill="#fff"/><g stroke="#111" stroke-width="2" fill="none">
<rect x="40" y="120" width="140" height="220" rx="60"/><path d="M180 300 H300"/><path d="M300 290 l20 10 -20 10z M340 290 l-20 10 20 10z" fill="#fff"/>
<path d="M340 300 H420"/><circle cx="470" cy="300" r="50"/><path d="M445 270 L520 300 L445 330"/><path d="M520 300 H600"/>
<path d="M600 290 l20 10 -20 10z M640 290 l-20 10 20 10z" fill="#fff"/><path d="M640 300 H820 V120 H760"/>
<path d="M560 300 V400"/><path d="M550 400 l10 20 10 -20z M550 440 l10 -20 10 20z" fill="#fff"/><path d="M560 440 V480 H600"/>
<rect x="430" y="380" width="80" height="60"/><path d="M470 350 V380"/></g>
<g fill="#111"><text x="70" y="235">320-T-001</text><text x="62" y="255" font-size="12">Lauhdesäiliö</text>
<text x="275" y="280">310-V-101</text><text x="430" y="225">310-P-101</text><text x="410" y="205" font-size="12">Syöttövesipumppu 1</text>
<text x="580" y="280">310-V-102</text><text x="575" y="470">310-V-103</text><text x="455" y="415">M1</text><text x="425" y="460" font-size="12">MCC-1 / Q1</text>
<text x="700" y="110">Kattilaan</text><text x="40" y="40" font-size="20" font-weight="bold">PI-kaavio 310 – Syöttövesi</text>
<text x="40" y="64" font-size="12">Demo-aineisto · rev. B</text></g>
<g fill="#e4002b"><circle cx="320" cy="300" r="5"/><circle cx="620" cy="300" r="5"/><circle cx="560" cy="420" r="5"/><circle cx="470" cy="410" r="5"/></g>
<text x="40" y="505" font-size="12" fill="#e4002b">● erotuskohdat NET-${new Date().getFullYear()}-0001</text></svg>`;

const PUMP = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 420"><defs><linearGradient id="b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a6fb0"/><stop offset="1" stop-color="#1d3f6b"/></linearGradient></defs>
<rect width="640" height="420" fill="#c9ced4"/><rect y="320" width="640" height="100" fill="#8d949c"/><rect x="60" y="300" width="520" height="30" fill="#555"/>
<rect x="80" y="170" width="220" height="130" rx="18" fill="url(#b)"/><g stroke="#16324f" stroke-width="6">${[0, 1, 2, 3, 4, 5, 6].map((i) => `<line x1="${100 + i * 28}" y1="180" x2="${100 + i * 28}" y2="290"/>`).join('')}</g>
<rect x="300" y="215" width="70" height="40" fill="#777"/><circle cx="450" cy="235" r="85" fill="url(#b)"/><circle cx="450" cy="235" r="35" fill="#16324f"/>
<rect x="425" y="80" width="50" height="80" fill="#3a6fb0"/><rect x="410" y="70" width="80" height="16" fill="#555"/><rect x="530" y="210" width="80" height="50" fill="#3a6fb0"/><rect x="600" y="196" width="16" height="78" fill="#555"/>
<rect x="110" y="140" width="60" height="30" fill="#ddd" stroke="#333"/><text x="118" y="161" font-family="Arial" font-size="14">M1</text>
<rect x="390" y="350" width="120" height="34" fill="#ffd400"/><text x="398" y="373" font-family="Arial" font-size="16" font-weight="bold">310-P-101</text></svg>`;

module.exports = function seedExtra() {
  const cust = q.get(`SELECT id FROM orgs WHERE kind='customer'`).id;
  const cont = q.get(`SELECT id FROM orgs WHERE kind='contractor'`).id;
  const plant = q.get(`SELECT id FROM plants WHERE name='Voimalaitos 1'`).id;
  const water = q.get(`SELECT id FROM plants WHERE name='Vedenkäsittely'`).id;
  const p101 = q.get(`SELECT id FROM equipment WHERE position='310-P-101'`).id;
  const t01 = q.get(`SELECT id FROM equipment WHERE position='320-T-001'`).id;
  const tj = q.get(`SELECT id FROM users WHERE email='tj@demo.fi'`).id;
  const admin = q.get(`SELECT id FROM users WHERE email='admin@demo.fi'`).id;
  const matti = q.get(`SELECT id FROM users WHERE email='matti@demo.fi'`).id;
  const net = q.get(`SELECT id FROM net_forms WHERE status='isolating' LIMIT 1`).id;
  const file = (name, stored, svg, eq, folder) => {
    fs.writeBlob(stored, enc(svg));
    return q.run(`INSERT INTO files (org_id,plant_id,equipment_id,folder,original_name,stored_name,mime,size,uploaded_by) VALUES (?,?,?,?,?,?,?,?,?)`,
      cust, plant, eq, folder, name, stored, 'image/svg+xml', svg.length, admin).lastInsertRowid;
  };
  const pid = file('PI-310 Syöttövesi.svg', 'demo-pid-310.svg', PID, null, 'PI-kaaviot');
  file('310-P-101 kuva.svg', 'demo-p101.svg', PUMP, p101, 'Laitekuvat');
  q.run(`INSERT INTO net_files (net_id,file_id) VALUES (?,?)`, net, pid);
  const y = new Date().getFullYear();
  q.run(`INSERT INTO permits (org_id,plant_id,equipment_id,contractor_id,number,type,work_number,title,description,location,valid_from,valid_to,requires_net,status,created_by,checklist) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    cust, plant, t01, cont, `SL-${y}-0001`, 'tank', 'WO-24021', 'Lauhdesäiliön sisätarkastus', 'Säiliön silmämääräinen tarkastus ja pinnoitteen kuntokartoitus.', 'Kattilahalli, taso 0',
    iso(20), iso(28), 0, 'draft', tj, '{}');
  const kl = q.run(`INSERT INTO permits (org_id,plant_id,contractor_id,number,type,work_number,title,location,valid_from,valid_to,requires_net,status,created_by,approved_by,approved_at,checklist) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    cust, water, cont, `KL-${y}-0001`, 'excavation', 'WO-24019', 'Vesijohdon vuodon kaivu', 'Piha-alue, kaivo K3',
    iso(-1), iso(6), 0, 'approved', tj, tj, iso(-1), '{}').lastInsertRowid;
  q.run(`INSERT INTO permit_workers VALUES (?,?)`, kl, matti);
  // Osastot: säiliötyö kattilalaitokselle, kaivu omalle vedenkäsittelyn osastolle
  const dKattila = q.get(`SELECT id FROM departments WHERE name='Kattilalaitos'`).id;
  const dVesi = q.run(`INSERT INTO departments (org_id,name) VALUES (?,?)`, cust, 'Vedenkäsittely').lastInsertRowid;
  q.run(`UPDATE permits SET department_id=? WHERE number=?`, dKattila, `SL-${y}-0001`);
  q.run(`UPDATE permits SET department_id=? WHERE id=?`, dVesi, kl);
  // Tehdaskartta: kaksi tasoa, laitteille sijainnit; luvat perivät sijainnin laitteelta
  const levels = MAP_LEVELS.map((l, i) => {
    const stored = `demo-map-${i + 1}.png`;
    fs.writeBlob(stored, MAP_PNG[i]);
    const f = q.run(`INSERT INTO files (org_id,plant_id,folder,original_name,stored_name,mime,size,uploaded_by) VALUES (?,?,?,?,?,?,?,?)`,
      cust, plant, 'Tehdaskartta', `${l.name}.png`, stored, 'image/png', MAP_PNG[i].length, admin).lastInsertRowid;
    return q.run(`INSERT INTO map_levels (org_id,plant_id,name,elevation,sort,file_id,width,height,data) VALUES (?,?,?,?,?,?,?,?,?)`,
      cust, plant, l.name, l.elevation, i, f, l.width, l.height, JSON.stringify(l.data)).lastInsertRowid;
  });
  q.run(`UPDATE equipment SET map_level_id=?, map_cell=? WHERE id=?`, levels[0], 'J-K/17-18', p101);
  q.run(`UPDATE equipment SET map_level_id=?, map_cell=? WHERE id=?`, levels[1], 'L-N/30-31', t01);
};
