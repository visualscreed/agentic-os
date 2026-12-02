// P2 Vorschau-Dienst für Entwürfe (server/vorschau.mjs): nur design*-Ordner aus dem Register, nur lesend, Sperren wie im Cockpit.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { neuesHeim, neuesHq, aufraeumen, schreibe, git, commit } from './hilfen.mjs';
import { testConfig, LOGIN, ORIGIN } from './fixture.mjs';
import crypto from 'node:crypto';
import { erstelleVorschau, zerlege, CSP_VORSCHAU, cspFuerHtml } from '../server/vorschau.mjs';
import { pruefeConfig } from '../server/config.mjs';

let heim; let dienst; let port;
/** Seite ohne den Stilblock (die Klassennamen dort sind kein Inhalt). */
const koerper = (t) => t.replace(/<style>[\s\S]*?<\/style>/, '');
const GEHEIM_TEXT = 'NICHT-AUSLIEFERN-4711';

before(async () => {
  heim = neuesHeim('vorschau');
  const p = (...t) => path.join(heim, ...t);
  neuesHq(heim, {
    projekte: [
      { slug: 'alpha', name: 'ALPHA', status: 'aktiv', repo: '~/projects/alpha', artefakt_ordner: ['design', 'design-v2', 'design-v3', 'docs', 'design-leer'] },
      { slug: 'finanzen', name: 'Geld', status: 'aktiv', repo: '~/projects/geld', artefakt_ordner: ['design'] },
      { slug: 'trading-x', name: 'Abend', status: 'aktiv', repo: '~/projects/abend', artefakt_ordner: ['design'] },
      { slug: 'beta', name: 'Beta', status: 'aktiv', repo: '~/finanzen/beta', artefakt_ordner: ['design'] },
      { slug: 'gamma', name: 'Gamma', status: 'aktiv', repo: '~/projects/gamma', artefakt_ordner: ['design'] },
    ],
  });
  // alpha: Repo mit Entwürfen und Angriffs-Dateien
  const a = p('projects/alpha');
  schreibe(path.join(a, 'geheim.txt'), GEHEIM_TEXT);
  schreibe(path.join(a, 'design/entwurf.html'), '<!doctype html><title>Entwurf</title><p>Entwurf A</p>');
  schreibe(path.join(a, 'design/inline.html'), '<!doctype html><script>document.documentElement.dataset.theme = "dunkel";</script><p>x</p>');
  schreibe(path.join(heim, 'projects/alpha/design-v3/index.html'), '<!doctype html><title>Wurzel-App</title>');
  schreibe(path.join(a, 'design/.env'), 'X=' + GEHEIM_TEXT);
  schreibe(path.join(a, 'design/lokal.env'), 'X=' + GEHEIM_TEXT);
  schreibe(path.join(a, 'design/.versteckt/seite.html'), GEHEIM_TEXT);
  schreibe(path.join(a, 'design/schluessel.pem'), GEHEIM_TEXT);
  fs.symlinkSync(path.join(a, 'geheim.txt'), path.join(a, 'design/bild.png'));
  fs.symlinkSync(p('hq'), path.join(a, 'design/raus'));
  schreibe(path.join(a, 'design-v2/prototype/dist/index.html'), '<!doctype html><title>App</title><script type="module" src="./assets/app.js"></script><div id="root"></div>');
  schreibe(path.join(a, 'design-v2/prototype/dist/assets/app.js'), 'document.getElementById("root").textContent = "läuft";');
  schreibe(path.join(a, 'design-v2/prototype/dist/fonts/schrift.woff2'), 'wOF2');
  schreibe(path.join(a, 'design-v2/prototype/node_modules/paket/index.html'), GEHEIM_TEXT);
  schreibe(path.join(a, 'design-v2/prototype/src/index.html'), 'quelle');
  schreibe(path.join(a, 'docs/bericht.html'), GEHEIM_TEXT);
  git(a, ['init', '-q', '-b', 'main']); commit(a, 'Start');
  // gesperrte Projekte: fester Slug, Namensmuster, Repo im gesperrten Ordner, Repo über Link in den gesperrten Ordner
  for (const r of ['projects/geld', 'projects/abend', 'finanzen/beta', 'finanzen/gamma']) {
    schreibe(p(r, 'design/index.html'), GEHEIM_TEXT);
    git(p(r), ['init', '-q', '-b', 'main']); commit(p(r), 'Start');
  }
  fs.symlinkSync(p('finanzen/gamma'), p('projects/gamma'));
  dienst = erstelleVorschau(testConfig(heim, null, { vorschau: { port: 7998 } }));
  port = await dienst.lausche(0);
});
after(async () => { await dienst.schliesse(); aufraeumen(heim); });

/** Rohe Anfrage (Pfad wird unverändert gesendet). `ts` = Tailscale-Konto, null = ohne Kopfzeile. */
test('Vorschau: Inline-Skripte einer Seite nur über ihren Hash, nie unsafe-inline', async () => {
  const skript = 'document.documentElement.dataset.theme = "dunkel";';
  const h = `'sha256-${crypto.createHash('sha256').update(skript).digest('base64')}'`;
  const csp = cspFuerHtml(`<head><script>${skript}</script><script type="module" src="./a.js"></script></head>`);
  assert.match(csp, new RegExp(`script-src 'self' ${h.replace(/[+/=]/g, (z) => '\\' + z)};`));
  assert.ok(!csp.split(';').find((d) => d.trim().startsWith('script-src')).includes('unsafe-inline'));
  assert.equal(cspFuerHtml('<script src="./a.js"></script>'), CSP_VORSCHAU);
  const r = await hole('/alpha/design/inline.html');
  assert.equal(r.status, 200);
  assert.ok(r.kopf['content-security-policy'].includes(h));
});

function hole(pfad, { methode = 'GET', ts = LOGIN } = {}) {
  return new Promise((ok, fehler) => {
    const req = http.request({ host: '127.0.0.1', port, path: pfad, method: methode, headers: ts ? { 'tailscale-user-login': ts } : {} }, (res) => {
      let k = ''; res.setEncoding('utf8'); res.on('data', (d) => { k += d; }); res.on('end', () => ok({ status: res.statusCode, kopf: res.headers, text: k }));
    });
    req.on('error', fehler); req.end();
  });
}

test('Vorschau: Indexseiten für Projekte, Entwurfs-Ordner und Einstiege; nur design*-Ordner, nichts Gesperrtes', async () => {
  let r = await hole('/');
  assert.equal(r.status, 200);
  assert.match(r.text, /href="\/alpha\/"/);
  assert.ok(!/geld|finanzen|trading|beta|gamma/i.test(r.text), r.text);
  assert.equal(r.kopf['content-security-policy'], "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  assert.ok(!/<script/i.test(r.text), 'Indexseiten ohne Skripte');
  r = await hole('/alpha');
  assert.equal(r.status, 301); assert.equal(r.kopf.location, '/alpha/');
  r = await hole('/alpha/');
  assert.match(r.text, /href="\/alpha\/design\/\?dateien"/); assert.match(r.text, /href="\/alpha\/design-v2\/prototype\/dist\/"/);
  assert.ok(!/docs|design-leer/.test(r.text), 'docs ist kein Entwurfs-Ordner, design-leer fehlt');
  r = await hole('/alpha/design/');
  assert.equal(r.status, 200);
  assert.match(r.text, /href="\/alpha\/design\/entwurf\.html"/);
  assert.ok(!/\.env|versteckt|pem|raus|bild/.test(koerper(r.text)), r.text);
  r = await hole('/alpha/design-v2/');
  assert.match(r.text, /href="\/alpha\/design-v2\/prototype\/dist\/index\.html"/);
  assert.ok(!/node_modules|src\//.test(koerper(r.text)), r.text);
});

test('Vorschau: Vite-Prototyp mit Kopfzeilen (CSP ohne fremde Quellen, X-Frame-Options DENY) und SPA-Rückfall', async () => {
  let r = await hole('/alpha/design-v2/prototype/dist/');
  assert.equal(r.status, 200);
  assert.match(r.text, /<title>App<\/title>/);
  assert.equal(r.kopf['content-security-policy'], CSP_VORSCHAU);
  assert.ok(!/https?:|\*|'unsafe-eval'/.test(CSP_VORSCHAU));
  assert.match(CSP_VORSCHAU, /script-src 'self'(;|$)/);
  assert.match(CSP_VORSCHAU, /frame-ancestors 'none'/);
  assert.equal(r.kopf['x-frame-options'], 'DENY');
  assert.equal(r.kopf['x-content-type-options'], 'nosniff');
  // 0.5.3: Referer nur an den eigenen Ursprung (für absolute Pfade gebauter Prototypen), nie nach außen
  assert.equal(r.kopf['referrer-policy'], 'same-origin');
  assert.equal(r.kopf['content-type'], 'text/html; charset=utf-8');
  r = await hole('/alpha/design-v2/prototype/dist/assets/app.js');
  assert.equal(r.status, 200); assert.match(r.kopf['content-type'], /^text\/javascript/);
  assert.equal((await hole('/alpha/design-v2/prototype/dist/fonts/schrift.woff2')).status, 200);
  assert.equal((await hole('/alpha/design/entwurf.html')).status, 200);
  assert.equal((await hole('/alpha/design-v2/prototype/dist/assets/app.js', { methode: 'HEAD' })).status, 200);
  // Seiten-Adressen der App → index.html; fehlende Dateien mit Endung → 404
  r = await hole('/alpha/design-v2/prototype/dist/inbox/20261129-x');
  assert.equal(r.status, 200); assert.match(r.text, /<title>App<\/title>/);
  assert.equal((await hole('/alpha/design-v2/prototype/dist/fehlt.js')).status, 404);
  assert.equal((await hole('/alpha/design-v2/prototype/dist')).status, 301);
  // Ordner ohne index.html unterhalb der Wurzel: kein Listing
  assert.equal((await hole('/alpha/design-v2/prototype/')).status, 404);
});

test('Vorschau: kein Ausbruch über .., kodierte Pfade, Links oder fremde Ordner', async () => {
  for (const u of [
    '/alpha/design/../geheim.txt', '/alpha/design/%2e%2e/geheim.txt', '/alpha/design/..%2fgeheim.txt', '/alpha/design/%2e%2e%2fgeheim.txt',
    '/alpha/design/%252e%252e/geheim.txt', '/alpha/design/..%5cgeheim.txt', '/alpha/design//geheim.txt', '/alpha/design/%00', '/alpha/design/%zz',
    '/alpha/design/bild.png', '/alpha/design/raus/cockpit/projekte.json', '/alpha/design/raus/', '/alpha/docs/bericht.html', '/alpha/geheim.txt',
    '/alpha/..', '/%2e%2e/alpha/design/entwurf.html', '/hq/', '/alpha/design-v2/prototype/node_modules/paket/index.html',
  ]) {
    const r = await hole(u);
    assert.ok(r.status === 404 || r.status === 301, `${u}: ${r.status}`);
    assert.ok(!r.text.includes(GEHEIM_TEXT), u);
  }
  assert.equal(zerlege('/a/%2e%2e/b'), null);
  assert.deepEqual(zerlege('/a/b%20c/'), { teile: ['a', 'b c'], schluss: true });
});

test('Vorschau: versteckte Dateien, .env und Schlüssel nie, auch nicht über den SPA-Rückfall', async () => {
  for (const u of ['/alpha/design/.env', '/alpha/design/lokal.env', '/alpha/design/.versteckt/seite.html', '/alpha/design/.versteckt/', '/alpha/design/schluessel.pem', '/alpha/design/.git/config']) {
    const r = await hole(u);
    assert.equal(r.status, 404, u);
    assert.ok(!r.text.includes(GEHEIM_TEXT), u);
  }
});

test('Vorschau: Finanz-Sperre (fester Slug, Namensmuster, gesperrter Ordner, Link dorthin)', async () => {
  for (const u of ['/finanzen/', '/finanzen/design/', '/finanzen/design/index.html', '/trading-x/design/', '/beta/design/', '/gamma/design/', '/gamma/design/index.html']) {
    const r = await hole(u);
    assert.equal(r.status, 404, u);
    assert.ok(!r.text.includes(GEHEIM_TEXT), u);
  }
});

test('Vorschau: nur mit freigegebenem Tailscale-Konto, nur GET/HEAD', async () => {
  assert.equal((await hole('/alpha/design/entwurf.html', { ts: null })).status, 403);
  assert.equal((await hole('/alpha/design/entwurf.html', { ts: 'fremd@example.com' })).status, 403);
  const r = await hole('/alpha/design/entwurf.html', { methode: 'POST' });
  assert.equal(r.status, 405);
});

test('Konfiguration vorschau: eigener Port, url nur https mit eigenem Ursprung', () => {
  const basis = testConfig(heim, null);
  assert.equal(basis.vorschau, null);
  const roh = (v) => ({ mandant: 'test', home: '/tmp/x', register: '~/r.json', inbox: '~/i', port: 7999, auth: { rp_id: 'cockpit.test.example', origin: ORIGIN, tailscale_logins: [LOGIN] }, vorschau: v });
  assert.deepEqual({ ...pruefeConfig(roh({ port: 7998, url: 'https://cockpit.test.example:8443' })).vorschau }, { port: 7998, url: 'https://cockpit.test.example:8443' });
  assert.throws(() => pruefeConfig(roh({ port: 7999 })), /vorschau\.port/);
  assert.throws(() => pruefeConfig(roh({ port: 7998, url: ORIGIN })), /eigenen Ursprung/);
  assert.throws(() => pruefeConfig(roh({ port: 7998, url: 'http://cockpit.test.example:8443' })), /vorschau\.url/);
  assert.throws(() => pruefeConfig(roh({ port: 7998, url: 'https://cockpit.test.example:8443/entwuerfe' })), /vorschau\.url/);
});

test('Cockpit: /auth/status nennt die Entwürfe-Adresse nur angemeldet und nur mit vorschau.url', async () => {
  const { starteApp, schreibeOberflaeche } = await import('./fixture.mjs');
  schreibeOberflaeche(heim);
  const url = 'https://cockpit.test.example:8443';
  const a = await starteApp(testConfig(heim, null, { vorschau: { port: 7998, url } }));
  try {
    assert.equal((await a.hole('/auth/status')).json.entwuerfe_url, null, 'ohne Anmeldung keine Adresse');
    const { cookie } = await a.richteEin();
    assert.equal((await a.hole('/auth/status', { als: cookie })).json.entwuerfe_url, url);
  } finally { await a.stopp(); }
  const b = await starteApp(testConfig(heim, null, { vorschau: { port: 7998 }, zustand: path.join(heim, '.local/share/agentic-os/b') }));
  try {
    const { cookie } = await b.richteEin();
    assert.equal((await b.hole('/auth/status', { als: cookie })).json.entwuerfe_url, null);
  } finally { await b.stopp(); }
});

test('Vorschau: SPA direkt im Entwurfs-Ordner; ohne Tailscale-Identität startet der Dienst nicht', async () => {
  const r = await hole('/alpha/design-v3/seite/unter');
  assert.equal(r.status, 200); assert.match(r.text, /Wurzel-App/);
  const keine = testConfig(heim, null, { vorschau: { port: 7998 }, auth: { rp_id: 'localhost', origin: 'http://localhost:7999', quelle: 'keine' } });
  assert.throws(() => erstelleVorschau(keine), /nur auf der Tailscale-Instanz/);
  assert.doesNotThrow(() => erstelleVorschau(keine, { lokalOhneKonto: true }));
});
