// Testien apuri: työluvan lomake, jonka kaikki pakolliset kohdat on täytetty
const PF = require('../server/permit-forms');

/** Täytetty lomake ({ v: 2, f }) valituilla lisäosilla. extra korvaa tai lisää vastauksia. */
function filledForm(addons = [], extra = {}) {
  const f = {};
  const fill = (s) => {
    if (s.kind === 'choice' && s.required) for (const [k] of s.items) f[`${s.key}.${k}`] = s.quick || s.choices[0][0];
    if (s.kind === 'fields') for (const [k, , o] of s.items) if (o?.required !== false && s.required) f[`${s.key}.${k}`] = o?.type === 'number' ? String(o.min ?? 1) : 'x';
  };
  PF.BASE.sections.forEach(fill);
  for (const a of addons) { f[`hr.${a}`] = true; PF.ADDONS[a].sections.forEach(fill); }
  return { v: 2, f: { ...f, ...extra } };
}

/** LMRA, jonka pakolliset kohdat on täytetty. */
function lmraForm(kind = 'general') {
  const f = {};
  for (const s of PF.LMRA[kind].sections) {
    if (s.kind === 'choice' && s.required) for (const [k] of s.items) f[`${s.key}.${k}`] = s.quick || s.choices[0][0];
    if (s.kind === 'fields' && s.required) for (const [k] of s.items) f[`${s.key}.${k}`] = 'x';
  }
  return f;
}

module.exports = { filledForm, lmraForm };
