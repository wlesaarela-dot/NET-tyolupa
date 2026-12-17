const join = (...a) => a.filter(Boolean).join('/').replace(/\/+/g, '/');
const basename = (p) => String(p).split('/').pop();
const extname = (p) => { const b = basename(p); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; };
const dirname = (p) => String(p).split('/').slice(0, -1).join('/') || '/';
module.exports = { join, resolve: join, basename, extname, dirname, sep: '/' };
