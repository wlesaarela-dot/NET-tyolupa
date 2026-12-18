// Rakentaa demon yhdeksi HTML-tiedostoksi: dist/index.html
// Käyttöliittymä = public/app.js + styles.css + board.html, palvelin = server/*.js (sql.js + pienet Node-korvikkeet)
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const pub = (f) => fs.readFileSync(path.join(root, 'public', f), 'utf8');
const shim = (f) => path.join(here, 'shims', f);
const must = (s, re, to, label) => { if (!re.test(s)) throw new Error('Muunnos ei osunut: ' + label); return s.replace(re, to); };

const ICON = 'data:image/svg+xml;base64,' + Buffer.from(pub('icon.svg')).toString('base64');

// --- app.js: selaimen ikkunat omiksi ikkunoiksi, teema omaan attribuuttiin, ei service workeria
// Tehdaskartta (map-geo.js, map.js) samaan skriptiin ennen app.js:ää; PDF-tuonti ei ole demossa käytössä (kuvat toimivat)
let app = pub('map-geo.js') + '\n' + pub('map.js') + '\n' + pub('app.js');
app = app.replace(/(?<![\w.])confirm\(/g, 'await __confirm(').replace(/(?<![\w.])prompt\(/g, 'await __prompt(');
app = app.replace(/dataset\.theme/g, 'dataset.appTheme').replace(/"icon\.svg"/g, `"${ICON}"`).replace(/onclick="print\(\)"/g, 'onclick="__print()"');
app = must(app, /if \('serviceWorker' in navigator\) navigator\.serviceWorker\.register\('sw\.js'\)\.catch\(\(\) => \{\}\);/, '', 'sw');
app = must(app, /async function enablePush\(\) \{/, "async function enablePush() { return toast('Push-ilmoitukset eivät ole käytössä demossa. Ilmoitukset näkyvät sovelluksessa ja Ilmoitukset-sivulla.', 'info');", 'push');
app = must(app, /\$\{forms\[mode\]\}\n(\s*)<\/div>/, (m) => m + "${mode === 'login' ? window.__demoLogins() : ''}", 'login');
const appWrapped = `window.__startApp = function () {\n${app}\nwindow.__demo = { boot, refresh: () => currentRoute ? currentRoute.run() : route(true) };\n};`;
await esbuild.transform(appWrapped, { loader: 'js' }); // syntaksitarkistus (await vain async-funktioissa)

// --- styles.css: teema omaan attribuuttiin, jotta upotusnäkymän data-theme ei sotke
const css = pub('styles.css').replace(/\[data-theme/g, '[data-app-theme') + '\n' + fs.readFileSync(path.join(here, 'src', 'demo.css'), 'utf8');

// --- board.html: näkymä peittokuvana samaan sivuun
const board = pub('board.html');
const bStyle = board.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\bbody\s*\{[^}]*\}/, '');
const bHtml = board.match(/<body>\s*([\s\S]*?)<script>/)[1].replace(/"icon\.svg"/g, `"${ICON}"`);
let bScript = board.match(/<script>([\s\S]*?)<\/script>/)[1];
bScript = must(bScript, /const token = new URLSearchParams\(location\.search\)\.get\('t'\);/, '', 'token');
bScript = bScript.replace(/if \(localStorage\.getItem\('theme'\)[^\n]*\n/, '');
const boardFn = `window.__BOARD_HTML = ${JSON.stringify(bHtml)};\nwindow.__boardScript = function (token, document, setInterval, EventSource) {\n${bScript}\n};`;
await esbuild.transform(boardFn, { loader: 'js' });

// --- palvelin + demon ajonaikainen osa
const build = crypto.createHash('sha1').update(fs.readFileSync(path.join(root, 'server', 'db.js'))).update(fs.readFileSync(path.join(root, 'server', 'seed.js'))).update(fs.readFileSync(path.join(here, 'src', 'seed-extra.js'))).update(fs.readFileSync(path.join(here, 'src', 'map-demo.json'))).digest('hex').slice(0, 10);
const alias = { 'node:sqlite': shim('node-sqlite.js'), express: shim('express.js'), multer: shim('multer.js'), crypto: shim('crypto.js'), 'web-push': shim('web-push.js'), fs: shim('fs.js'), path: shim('path.js') };
const out = await esbuild.build({
  entryPoints: [path.join(here, 'src', 'entry.js')], bundle: true, write: false, format: 'iife', platform: 'browser', target: 'es2022', minify: true, legalComments: 'none',
  alias, inject: [shim('globals.js')], loader: { '.wasm': 'binary', '.png': 'binary' },
  define: { 'require.main': 'undefined', 'globalThis.__DEMO_BUILD': JSON.stringify(build) },
  logLevel: 'warning',
});
const bundle = out.outputFiles[0].text;
const head = fs.readFileSync(path.join(here, 'src', 'head.js'), 'utf8');
const safe = (s) => s.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');

const html = `<!DOCTYPE html>
<html lang="fi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#141415">
<title>LOCKOUT-demo</title>
<meta name="claude:search" content="Klikattava demo LOCKOUT-sovelluksesta: teollisuuden työluvat (yleinen, tulityö, säiliö, kaivu), NET-nollaenergiatilat lukituksineen, työmaaluvat, urakoitsijoiden tuntikirjaukset ja valvomonäyttö. Sama käyttöliittymä kuin julkaistussa sovelluksessa, esimerkkidata selaimessa. Tumma teema oletuksena, vaalea kytkimellä.">
<link rel="icon" href="${ICON}">
<style>${css}\n${bStyle}</style>
<script>${safe(head)}</script>
</head>
<body>
<div id="app"><div class="center muted" style="padding:4rem">Ladataan demoa…</div></div>
<div id="toasts"></div>
<script>${safe(appWrapped)}</script>
<script>${safe(boardFn)}</script>
<script>${safe(bundle)}</script>
</body>
</html>
`;
fs.mkdirSync(path.join(here, 'dist'), { recursive: true });
fs.writeFileSync(path.join(here, 'dist', 'index.html'), html);
console.log(`dist/index.html ${(html.length / 1024).toFixed(0)} kt, build ${build}`);
