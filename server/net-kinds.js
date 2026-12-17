// NET-lomakkeen lukituspisteiden tyypit paperisen NET-lomakkeen mukaan.
// Ryhmät: Käyttö (tuotannon operaattorin erotus), Sähkö, Automaatio. "Muu" = vapaa erotustapa (myös vanhat kohdat).
// Jokaisella tyypillä on vain omat kenttänsä: käsiventtiilillä erotus- ja normaaliasento, automaatiolla toimenpiteet ja asento.

const GROUPS = [
  { key: 'kaytto', label: 'Käyttö', hint: 'Tuotannon operaattorin erotus' },
  { key: 'sahko', label: 'Sähkö', hint: 'Sähköerotus' },
  { key: 'automaatio', label: 'Automaatio', hint: 'Automaattiventtiili tai muu laite' },
  { key: 'muu', label: 'Muu', hint: 'Vapaa energiamuoto ja erotustapa' },
];

// Automaatiolaitteen toimenpiteet (lomakkeen sarakkeet Liitin / Mek / Paine / Pakko-ohjaus)
const MEASURES = {
  liitin: 'Liitin irrotettu',
  mek: 'Mekaanisesti lukittu',
  paine: 'Paine irtikytketty',
  pakko: 'Pakko-ohjaus',
};

// target = mihin tilaan kohde erotetaan, checks = mitä operaattori kuittaa kentällä, restore = mitä purettaessa tehdään
const KINDS = {
  turvakytkin: { group: 'kaytto', label: 'Turvakytkin', energy: 'Sähkö', target: '0 / lukittu', checks: ['Turvakytkin 0-asennossa', 'Lukko kiinni'], restore: 'Turvakytkin palautettu käyttöasentoon' },
  estokytkin: { group: 'kaytto', label: 'Vahinkokäynnistyksen estokytkin', short: 'Estokytkin', energy: 'Sähkö', target: '0 / lukittu', checks: ['Estokytkin 0-asennossa', 'Lukko kiinni'], restore: 'Estokytkin palautettu' },
  kasiventtiili: { group: 'kaytto', label: 'Käsiventtiili', energy: 'Paine', energyChoice: true, setting: 'required', normal: true, photo: true },
  paakytkin: { group: 'sahko', label: 'Pääkytkin', energy: 'Sähkö', target: '0 / lukittu', checks: ['Pääkytkin 0-asennossa', 'Lukko kiinni'], restore: 'Pääkytkin palautettu' },
  katkaisija: { group: 'sahko', label: 'Katkaisija', energy: 'Sähkö', target: 'auki / erotettu', checks: ['Katkaisija auki / erotettu'], restore: 'Katkaisija palautettu' },
  sulakkeet: { group: 'sahko', label: 'Sulakkeet / erotin', energy: 'Sähkö', target: 'irti', checks: ['Sulakkeet irrotettu / erotin auki'], restore: 'Sulakkeet / erotin palautettu' },
  johtimet: { group: 'sahko', label: 'Johtimet / kaapelit', energy: 'Sähkö', target: 'irti', checks: ['Johtimet / kaapelit irrotettu'], restore: 'Johtimet / kaapelit kytketty takaisin' },
  automaatio: { group: 'automaatio', label: 'Automaattiventtiili tai muu laite', short: 'Automaatiolaite', energy: 'Pneumatiikka', energyChoice: true, setting: 'optional', measures: true },
  muu: { group: 'muu', label: 'Muu erotustapa', free: true },
};

const POS = { auki: 'auki', kiinni: 'kiinni' };
const up = (s) => String(s || '').toUpperCase();
const parseMeasures = (m) => {
  if (Array.isArray(m)) return m;
  try { return JSON.parse(m || '[]'); } catch { return []; }
};

/** Erotustavan kuvaus tekstinä (net_points.method): näkyy listoissa, kirjastossa ja vanhoissa näkymissä */
function describe(kind, { setting, normal_pos, measures } = {}) {
  const k = KINDS[kind];
  if (!k || k.free) return null;
  if (kind === 'kasiventtiili') return `Käsiventtiili lukitaan ${up(setting)}${normal_pos ? ` (normaalisti ${normal_pos})` : ''}`;
  if (kind === 'automaatio') {
    const ms = parseMeasures(measures).map((x) => MEASURES[x]?.toLowerCase()).filter(Boolean);
    return `${k.short}: ${ms.join(', ')}${setting ? ` · lukitaan ${up(setting)}` : ''}`;
  }
  return `${k.label} ${k.target}`;
}

/** Operaattorin kuittauslista kentällä (kaikki rastitettava ennen "Kuittaa valmiiksi") */
function fieldChecks(pt) {
  const k = KINDS[pt.kind];
  if (!k || k.free) return [];
  let list;
  if (pt.kind === 'kasiventtiili') list = [`Venttiili ${up(pt.setting)}-asennossa`, 'Lukko kiinni'];
  else if (pt.kind === 'automaatio') list = [...parseMeasures(pt.measures).map((x) => MEASURES[x]).filter(Boolean), ...(pt.setting ? [`Lukittu ${up(pt.setting)}-asentoon`] : [])];
  else list = [...k.checks];
  return [...list, 'Nollaenergia todettu (testattu)'];
}

/** Mitä purettaessa tehdään (NET-tilan purku, "palautettu"-sarakkeet) */
function restoreText(pt) {
  const k = KINDS[pt.kind];
  if (!k || k.free) return '';
  if (pt.kind === 'kasiventtiili') return pt.normal_pos ? `Palauta normaaliasentoon: ${up(pt.normal_pos)}` : 'Palauta normaaliasentoon';
  if (pt.kind === 'automaatio') {
    const ms = parseMeasures(pt.measures);
    const parts = [ms.includes('liitin') && 'kytke liitin', ms.includes('mek') && 'poista mekaaninen lukitus', ms.includes('paine') && 'kytke paine', ms.includes('pakko') && 'poista pakko-ohjaus'].filter(Boolean);
    return parts.length ? 'Palauta: ' + parts.join(', ') : 'Palauta laite käyttöön';
  }
  return k.restore;
}

/**
 * Tarkistaa ja täydentää lukituspisteen tyyppikentät. b = pyynnön kentät, cur = nykyinen kohta (muokattaessa).
 * Palauttaa tallennettavat kentät tai null, jos kohta on vanhaa tyypitöntä muotoa (energia + erotustapa käsin).
 * Virheessä heittää Error(viesti).
 */
function normalize(b, cur = {}) {
  const kind = b.kind !== undefined ? b.kind || null : cur.kind || null;
  if (!kind) return null;
  const k = KINDS[kind];
  if (!k) throw new Error('Tuntematon lukituspisteen tyyppi');
  const pick = (f) => (b[f] !== undefined ? b[f] : kind === cur.kind ? cur[f] : undefined);
  const out = { kind, setting: null, normal_pos: null, measures: null };
  if (k.free) {
    out.energy_type = pick('energy_type');
    out.method = pick('method');
    if (!out.energy_type || !out.method) throw new Error('Energiamuoto ja erotustapa vaaditaan');
    return out;
  }
  out.energy_type = (k.energyChoice && pick('energy_type')) || k.energy;
  if (k.setting) {
    const s = pick('setting') || null;
    if (s && !POS[s]) throw new Error('Asennon pitää olla auki tai kiinni');
    if (!s && k.setting === 'required') throw new Error(`${k.label}: valitse, lukitaanko auki vai kiinni`);
    out.setting = s;
  }
  if (k.normal) {
    const s = pick('normal_pos') || null;
    if (!s || !POS[s]) throw new Error(`${k.label}: valitse normaaliasento (auki tai kiinni)`);
    out.normal_pos = s;
  }
  if (k.measures) {
    const ms = [...new Set(parseMeasures(pick('measures')))].filter((x) => MEASURES[x]);
    if (!ms.length) throw new Error(`${k.label}: valitse vähintään yksi toimenpide (liitin, mekaaninen lukitus, paine tai pakko-ohjaus)`);
    out.measures = JSON.stringify(Object.keys(MEASURES).filter((x) => ms.includes(x)));
  }
  out.method = describe(kind, out);
  return out;
}

/** Käyttöliittymälle: ryhmät, tyypit ja toimenpiteet (/api/me) */
const catalog = () => ({ groups: GROUPS, kinds: KINDS, measures: MEASURES });

module.exports = { GROUPS, KINDS, MEASURES, describe, fieldChecks, restoreText, normalize, parseMeasures, catalog };
