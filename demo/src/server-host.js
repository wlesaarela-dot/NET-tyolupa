// Ajaa oikean palvelinkoodin (server/index.js) selaimessa: pyyntö -> Express-reititin -> vastaus
const store = require('../shims/store');
const fs = require('../shims/fs');

let app, S;
function load() {
  app = require('../../server/index.js');
  S = require('../../server/services.js');
  return { app, S };
}

const lower = (h = {}) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));

function makeReq(method, url, headers, body, files) {
  const u = new URL(url, 'http://demo/');
  return {
    method, url: u.pathname + u.search, path: u.pathname, originalUrl: u.pathname + u.search,
    query: Object.fromEntries(u.searchParams), params: {}, headers: lower(headers), body: body || {}, _files: files,
    get(h) { return this.headers[h.toLowerCase()]; },
  };
}
function makeRes({ onFinish, onChunk }) {
  const headers = {}; const listeners = {};
  let done = false;
  const res = {
    statusCode: 200, headersSent: false,
    status(c) { res.statusCode = c; return res; },
    setHeader(k, v) { headers[k.toLowerCase()] = v; return res; },
    getHeader(k) { return headers[k.toLowerCase()]; },
    set(k, v) { return res.setHeader(k, v); },
    json(o) { headers['content-type'] = 'application/json'; return finish(JSON.stringify(o)); },
    send(b) { return finish(typeof b === 'object' && !(b instanceof Blob) ? JSON.stringify(b) : b); },
    end(b) { if (onChunk) { (listeners.close || []).forEach((f) => f()); return; } return finish(b ?? ''); },
    redirect() { return finish(''); },
    sendFile(p) {
      const bytes = fs.readBlob(p);
      if (!bytes) { res.statusCode = 404; return finish(''); }
      return finish(new Blob([bytes], { type: headers['content-type'] || 'application/octet-stream' }));
    },
    writeHead(c, h) { res.statusCode = c; Object.assign(headers, lower(h)); res.headersSent = true; return res; },
    write(chunk) { onChunk?.(String(chunk)); return true; },
    on(ev, fn) { (listeners[ev] ||= []).push(fn); return res; },
    _close() { (listeners.close || []).forEach((f) => f()); },
  };
  function finish(body) { if (done) return res; done = true; res.headersSent = true; onFinish?.({ status: res.statusCode, headers, body }); return res; }
  return res;
}

/** Tavallinen pyyntö -> Promise<{status, headers, body}> */
function request(method, url, headers, body, files) {
  return new Promise((resolve) => {
    const req = makeReq(method, url, headers, body, files);
    const res = makeRes({ onFinish: resolve });
    app(req, res, (err) => {
      if (err) { console.error(err); res.status(500).json({ error: 'Palvelinvirhe' }); }
      else res.status(404).json({ error: 'Ei löytynyt' });
    });
  });
}
/** SSE-virta: palauttaa sulkufunktion */
function stream(url, headers, onEvent, onError) {
  let buf = '';
  const req = makeReq('GET', url, headers);
  const res = makeRes({
    onChunk: (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2);
        const data = block.split('\n').filter((l) => l.startsWith('data: ')).map((l) => l.slice(6)).join('\n');
        if (data) onEvent(data);
      }
    },
    onFinish: (r) => onError?.(r),
  });
  app(req, res, () => onError?.({ status: 404 }));
  return () => res._close();
}
module.exports = { load, request, stream, store, fs, get S() { return S; } };
