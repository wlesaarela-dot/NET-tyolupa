// multer: lomakkeen tiedostot ovat valmiiksi purettuina req._files-taulukossa (ks. runtime.js)
const fs = require('./fs');
function multer(opts = {}) {
  const st = opts.storage || {};
  return {
    array: () => (req, res, next) => {
      const files = [];
      for (const f of req._files || []) {
        let ok = true; opts.fileFilter?.(req, f, (e, v) => { ok = v; });
        if (!ok) continue;
        if (opts.limits?.fileSize && f.size > opts.limits.fileSize) { res.status(400).json({ error: 'Tiedosto on liian suuri' }); return; }
        let name; st.filename(req, f, (e, n) => { name = n; });
        fs.writeBlob(name, f.bytes);
        files.push({ ...f, filename: name, bytes: undefined });
      }
      req.files = files;
      next();
    },
  };
}
multer.diskStorage = (o) => o;
module.exports = multer;
