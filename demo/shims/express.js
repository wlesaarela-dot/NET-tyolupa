// Pieni Express-yhteensopiva reititin selaimeen
const fs = require('./fs');
function compile(path, prefix) {
  const keys = [];
  const src = path.replace(/\/+$/, '').replace(/[.+*?^${}()|[\]\\]/g, '\\$&').replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; });
  return { re: new RegExp('^' + src + (prefix ? '(?=/|$)' : '/?$')), keys };
}
function createRouter() {
  const stack = [];
  const router = (req, res, done) => {
    let i = 0;
    const next = (err) => {
      if (err) return done(err);
      const l = stack[i++];
      if (!l) return done();
      if (l.method && l.method !== req.method) return next();
      const m = req.path.match(l.re);
      if (!m) return next();
      if (l.prefix) {
        const savedUrl = req.url, savedPath = req.path, cut = m[0].length;
        req.path = req.path.slice(cut) || '/'; req.url = req.path + (savedUrl.includes('?') ? savedUrl.slice(savedUrl.indexOf('?')) : '');
        const restore = (e) => { req.path = savedPath; req.url = savedUrl; next(e); };
        return runChain(l.fns, req, res, restore);
      }
      req.params = Object.fromEntries(l.keys.map((k, j) => [k, decodeURIComponent(m[j + 1])]));
      runChain(l.fns, req, res, next);
    };
    next();
  };
  const add = (method) => (path, ...fns) => {
    if (typeof path !== 'string') { fns.unshift(path); path = '/'; }
    const prefix = !method;
    const c = path === '/' && prefix ? { re: /^/, keys: [] } : compile(path, prefix);
    stack.push({ method, prefix, fns: fns.flat(), ...c });
    return router;
  };
  router.use = add(null);
  for (const m of ['get', 'post', 'put', 'delete', 'patch']) router[m] = add(m.toUpperCase());
  router.listen = () => {};
  return router;
}
function runChain(fns, req, res, done) {
  let j = 0;
  const step = (err) => {
    if (err) return done(err);
    const fn = fns[j++];
    if (!fn) return done();
    try { const r = fn(req, res, step); if (r && r.catch) r.catch(done); } catch (e) { done(e); }
  };
  step();
}
function express() { return createRouter(); }
express.Router = createRouter;
express.json = () => (req, res, next) => next();
express.static = () => (req, res, next) => next();
express.__fs = fs;
module.exports = express;
