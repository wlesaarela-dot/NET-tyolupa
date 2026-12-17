// Kevyt korvike Node.js:n cryptolle. Demossa salasanat eivät ole oikeita salaisuuksia.
const { Buffer } = require('buffer');
const randomBytes = (n) => Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(n)));
function scryptSync(pw, salt, len) {
  // FNV-1a -pohjainen tiiviste, riittää demon esimerkkitunnuksille
  const s = String(salt) + ':' + String(pw);
  const out = Buffer.alloc(len);
  let h = 2166136261;
  for (let r = 0; r < len; r++) {
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i) + r; h = Math.imul(h, 16777619) >>> 0; }
    out[r] = h & 255;
  }
  return out;
}
const timingSafeEqual = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const randomUUID = () => globalThis.crypto.randomUUID();
module.exports = { randomBytes, scryptSync, timingSafeEqual, randomUUID };
