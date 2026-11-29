// P6 (0.5.3): Vorschau verständlicher – Karten je Entwurfs-Ordner, alle design*-Ordner des Repos, Vite-Prototypen mit base „/“.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { neuesHeim, neuesHq, aufraeumen, schreibe, git, commit, PNG } from './hilfen.mjs';
import { testConfig, LOGIN } from './fixture.mjs';
import { erstelleVorschau, schreibeAbsolutUm, markdownKopf } from '../server/vorschau.mjs';

let heim; let dienst; let port;
const GEHEIM = 'NICHT-AUSLIEFERN-0815';
const koerper = (t) => t.replace(/<style>[\s\S]*?<\/style>/, '');
const zeit = (tag) => new Date(`2026-11-${tag}T10:00:00Z`);

function hole(pfad, { kopf = {}, ts = LOGIN } = {}) {
  return new Promise((ok, fehler) => {
    const req = http.request({ host: '127.0.0.1', port, path: pfad, headers: { ...(ts ? { 'tailscale-user-login': ts } : {}), ...kopf } }, (res) => {
      let k = ''; res.setEncoding('utf8'); res.on('data', (d) => { k += d; }); res.on('end', () => ok({ status: res.statusCode, kopf: res.headers, text: k }));
    });
    req.on('error', fehler); req.end();
  });
}
/** Setzt die Zeiten aller Dateien und Ordner unter `ordner` (für die Reihenfolge „neueste oben“). */
function altern(ordner, t) {
  const lauf = (o) => { for (const d of fs.readdirSync(o, { withFileTypes: true })) { const a = path.join(o, d.name); if (d.isDirectory()) lauf(a); fs.utimesSync(a, t, t); } };
  lauf(ordner); fs.utimesSync(ordner, t, t);
}

before(async () => {
  heim = neuesHeim('vorschau-karten');
  neuesHq(heim, {
    projekte: [
      { slug: 'alpha', name: 'ALPHA', status: 'aktiv', repo: '~/projects/alpha', artefakt_ordner: ['design', 'design-v6'], vorschau_aus: ['design-v6'] },
      { slug: 'delta', name: 'Delta', status: 'aktiv', repo: '~/projects/delta', artefakt_ordner: [] },
      { slug: 'epsilon', name: 'Epsilon', status: 'aktiv', repo: '~/projects/epsilon', artefakt_ordner: ['design'], vorschau_aus: true },
    ],
    sperr_ordner: ['~/finanzen', '~/projects/alpha/design-gesperrt'],
  });
  const a = path.join(heim, 'projects/alpha');
  schreibe(path.join(a, 'geheim.txt'), GEHEIM);
  // design: im Register, einfache Seite
  schreibe(path.join(a, 'design/entwurf.html'), '<!doctype html><title>E</title>');
  schreibe(path.join(a, 'design/SPEC.md'), '# SPEC D1: Erste Skizze\n\nStand: intern, nicht anzeigen.\n');
  // design-v11: NICHT im Register, gebauter Vite-Prototyp mit base „/“
  const d = path.join(a, 'design-v11');
  schreibe(path.join(d, 'ARTEFAKT.md'), '# D1k Cockpit mit Orbit\n\nKlickbarer **Prototyp** mit [allen Zuständen](SPEC.md), Thema finanzen bleibt verdeckt.\n');
  schreibe(path.join(d, 'prototype/index.html'), '<!doctype html><script type="module" src="/src/main.tsx"></script>');
  schreibe(path.join(d, 'prototype/src/main.tsx'), 'quelle');
  schreibe(path.join(d, 'prototype/node_modules/x/index.html'), GEHEIM);
  schreibe(path.join(d, 'prototype/dist/index.html'), '<!doctype html><html><head><title>App</title>'
    + '<link rel="icon" href="/brand/icon.svg"><script type="module" crossorigin src="/assets/index.js"></script>'
    + "<link rel='stylesheet' href='/assets/index.css'><link rel=\"preconnect\" href=\"//fremd.example\"></head><body><div id=\"root\"></div></body></html>");
  schreibe(path.join(d, 'prototype/dist/assets/index.js'), 'import("./teil.js");');
  schreibe(path.join(d, 'prototype/dist/assets/teil.js'), 'export default 1;');
  schreibe(path.join(d, 'prototype/dist/assets/index.css'), 'body{background:url(/assets/himmel.webp)}');
  schreibe(path.join(d, 'prototype/dist/assets/himmel.webp'), 'RIFF');
  schreibe(path.join(d, 'prototype/dist/brand/icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  schreibe(path.join(d, 'prototype/dist/.env'), 'X=' + GEHEIM);
  schreibe(path.join(d, 'screenshots/390_start.png'), PNG);
  schreibe(path.join(d, 'screenshots/1440_start.png'), PNG);
  schreibe(path.join(d, 'screenshots/riesig.png'), Buffer.alloc(2 * 1024 * 1024));
  schreibe(path.join(d, 'screenshots/abnahme.pdf'), '%PDF-1.4');
  schreibe(path.join(d, 'videos/lauf.mp4'), 'mp4');
  // design-v12: nicht im Register, Prototyp ohne Build-Schritt
  schreibe(path.join(a, 'design-v12/prototype/index.html'), '<!doctype html><title>P</title><script src="js/app.js"></script>');
  schreibe(path.join(a, 'design-v12/prototype/js/app.js'), '1');
  // design-v3: nur Seiten im Ordner selbst, keine index.html
  schreibe(path.join(a, 'design-v3/b-richtung.html'), '<!doctype html><title>B</title>');
  schreibe(path.join(a, 'design-v3/a-richtung.html'), '<!doctype html><title>A</title>');
  // design-v4: nichts Startbares (Vite-Quelle ohne dist)
  schreibe(path.join(a, 'design-v4/prototype/index.html'), '<!doctype html><script type="module" src="./src/main.ts"></script>');
  schreibe(path.join(a, 'design-v4/notiz.md'), '# Notiz');
  // keine Entwurfs-Ordner: falsches Muster, Link nach außen, Sperrwort, Register-Sperre, Datei statt Ordner
  schreibe(path.join(a, 'Design-gross/index.html'), GEHEIM);
  schreibe(path.join(a, 'designtrading/index.html'), GEHEIM);
  schreibe(path.join(a, 'design-gesperrt/index.html'), GEHEIM);
  schreibe(path.join(a, 'design-datei'), GEHEIM);
  fs.symlinkSync(path.join(heim, 'hq'), path.join(a, 'design-link'));
  // Opt-out (Review 0.5.3): Markerdatei im Ordner, Ordnerliste bzw. ganzes Projekt im Register
  schreibe(path.join(a, 'design-v5/index.html'), GEHEIM);
  schreibe(path.join(a, 'design-v5/.keine-vorschau'), '');
  schreibe(path.join(a, 'design-v6/index.html'), GEHEIM);
  schreibe(path.join(heim, 'projects/epsilon/design/index.html'), GEHEIM);
  git(path.join(heim, 'projects/epsilon'), ['init', '-q', '-b', 'main']); commit(path.join(heim, 'projects/epsilon'), 'Start');
  altern(path.join(a, 'design'), zeit(10));
  altern(path.join(a, 'design-v3'), zeit(12));
  altern(path.join(a, 'design-v4'), zeit(13));
  altern(path.join(a, 'design-v12'), zeit(20));
  altern(d, zeit(15));
  git(a, ['init', '-q', '-b', 'main']); commit(a, 'Start');
  dienst = erstelleVorschau(testConfig(heim, null, { vorschau: { port: 7998, url: 'https://vorschau.test.example:8443' } }));
  port = await dienst.lausche(0);
});
after(async () => { await dienst.schliesse(); aufraeumen(heim); });

test('Karten: alle design*-Ordner des Repos (auch ohne Register-Eintrag), neueste oben, ohne Gesperrtes', async () => {
  const r = await hole('/alpha/');
  assert.equal(r.status, 200);
  const t = koerper(r.text);
  const reihe = [...t.matchAll(/<p class="leise">(design[^ <]*)/g)].map((m) => m[1]);
  assert.deepEqual(reihe, ['design-v12', 'design-v11', 'design-v4', 'design-v3', 'design']);
  assert.ok(!/Design-gross|designtrading|design-gesperrt|design-datei|design-link/.test(t), t);
  assert.ok(!r.text.includes(GEHEIM));
  assert.ok((await hole('/alpha/design-gesperrt/index.html')).status === 404);
  assert.ok((await hole('/alpha/design-link/cockpit/projekte.json')).status === 404);
  // Übersicht: Projekt ohne Entwurfs-Ordner fehlt, Zahl stimmt
  const u = koerper((await hole('/')).text);
  assert.match(u, /ALPHA<\/h2><span class="leise">5 Entwürfe · zuletzt /);
  assert.ok(!/Delta/.test(u));
});

test('Karten: Titel aus ARTEFAKT.md bzw. SPEC.md (gefiltert), Datum, „Prototyp öffnen“ auf den startbaren Einstieg', async () => {
  const t = koerper((await hole('/alpha/')).text);
  const karte = (o) => t.split('<li class="karte">').find((k) => k.includes(`<p class="leise">${o} `) || k.includes(`<p class="leise">${o}<`)) || '';
  const v11 = karte('design-v11');
  assert.match(v11, /<h2>D1k Cockpit mit Orbit<\/h2>/);
  assert.match(v11, /Klickbarer Prototyp mit allen Zuständen/);
  assert.ok(!/finanzen/i.test(v11), 'Sperrwort im Text ist verdeckt');
  assert.match(v11, /geändert 15\.11\.2026/);
  assert.match(v11, /<a class="knopf" href="\/alpha\/design-v11\/prototype\/dist\/">Prototyp öffnen<\/a>/);
  assert.match(v11, /<img src="\/alpha\/design-v11\/screenshots\/1440_start\.png"[^>]*loading="lazy"/);
  assert.match(v11, /<img src="\/alpha\/design-v11\/screenshots\/390_start\.png"/);
  assert.ok(!/<img[^>]*riesig/.test(v11), 'große Bilder nicht als Vorschau');
  assert.match(v11, /href="\/alpha\/design-v11\/screenshots\/abnahme\.pdf"/);
  assert.match(v11, /href="\/alpha\/design-v11\/\?dateien">alle Dateien/);
  assert.match(karte('design-v12'), /href="\/alpha\/design-v12\/prototype\/">Prototyp öffnen/);
  assert.match(karte('design-v3'), /href="\/alpha\/design-v3\/a-richtung\.html">Prototyp öffnen/);
  assert.match(karte('design-v4'), /Kein klickbarer Prototyp/);
  assert.ok(!/knopf"/.test(karte('design-v4')));
  assert.match(karte('design'), /<h2>SPEC D1: Erste Skizze<\/h2>/);
  assert.ok(!/Stand: intern/.test(t), 'aus SPEC.md nur der Titel');
  assert.ok(!/node_modules|\/src\/|assets/.test(t), 'keine technischen Ordner');
  // Tippflächen und Farbschema
  assert.match(r2(await hole('/alpha/')), /min-height:44px/);
  assert.match((await hole('/alpha/')).text, /prefers-color-scheme:light/);
});
const r2 = (r) => r.text;

test('Karten: „alle Dateien“ zeigt Seiten und Medien, keine technischen Ordner; ohne index.html auch direkt', async () => {
  const r = await hole('/alpha/design-v11/?dateien');
  assert.equal(r.status, 200);
  const t = koerper(r.text);
  for (const d of ['prototype/dist/index.html', 'prototype/index.html', 'screenshots/390_start.png', 'screenshots/abnahme.pdf', 'videos/lauf.mp4']) assert.ok(t.includes(`>${d}<`), d + '\n' + t);
  assert.ok(!/node_modules|main\.tsx|assets\/|\.env|SPEC\.md/.test(t), t);
  assert.equal((await hole('/alpha/design-v3/')).status, 200);
  assert.match((await hole('/alpha/design-v3/')).text, /a-richtung\.html/);
});

test('Vite base „/“: index.html aus dist mit umgeschriebenen absoluten Pfaden und Hinweis-Cookie', async () => {
  const r = await hole('/alpha/design-v11/prototype/dist/');
  assert.equal(r.status, 200);
  assert.match(r.text, /src="\/alpha\/design-v11\/prototype\/dist\/assets\/index\.js"/);
  assert.match(r.text, /href='\/alpha\/design-v11\/prototype\/dist\/assets\/index\.css'/);
  assert.match(r.text, /href="\/alpha\/design-v11\/prototype\/dist\/brand\/icon\.svg"/);
  assert.match(r.text, /href="\/\/fremd\.example"/, 'fremder Host bleibt unverändert (die CSP sperrt ihn)');
  // Secure, weil vorschau.url https ist (Review 0.5.3)
  assert.equal(r.kopf['set-cookie'][0], 'vorschau_app=%2Falpha%2Fdesign-v11%2Fprototype%2Fdist; Path=/; SameSite=Strict; HttpOnly; Secure');
  // Andere Seiten (nicht aus dist) bleiben unverändert und setzen kein Cookie
  const e = await hole('/alpha/design/entwurf.html');
  assert.equal(e.kopf['set-cookie'], undefined);
  assert.equal(schreibeAbsolutUm('<img src="/a.png"><a href="//x">', '/p/d'), '<img src="/p/d/a.png"><a href="//x">');
  assert.deepEqual(markdownKopf('Vorwort\n## Titel *mit* `Code`\n\n- Liste\n\nText [Link](x) hier.\n'), { titel: 'Titel mit Code', absatz: 'Text Link hier.' });
});

test('Vite base „/“: absolute Anfragen über Referer (gleicher Ursprung) oder Cookie aus genau diesem dist-Ordner', async () => {
  const host = `127.0.0.1:${port}`;
  const css = `http://${host}/alpha/design-v11/prototype/dist/assets/index.css`;
  let r = await hole('/assets/himmel.webp', { kopf: { referer: css } });
  assert.equal(r.status, 200); assert.equal(r.text, 'RIFF');
  r = await hole('/assets/teil.js', { kopf: { referer: `http://${host}/alpha/design-v11/prototype/dist/` } });
  assert.equal(r.status, 200); assert.match(r.kopf['content-type'], /javascript/);
  // eigener Ursprung aus vorschau.url zählt auch (Host-Kopfzeile hinter dem Proxy kann anders lauten)
  r = await hole('/assets/teil.js', { kopf: { referer: 'https://vorschau.test.example:8443/alpha/design-v11/prototype/dist/x' } });
  assert.equal(r.status, 200);
  // fremder Ursprung: kein Hinweis
  r = await hole('/assets/teil.js', { kopf: { referer: 'https://fremd.example/alpha/design-v11/prototype/dist/' } });
  assert.equal(r.status, 404);
  // nach einer Navigation in der App (Adresse /projekte) oder einem Neuladen: Cookie
  const keks = 'vorschau_app=%2Falpha%2Fdesign-v11%2Fprototype%2Fdist';
  r = await hole('/brand/icon.svg', { kopf: { referer: `http://${host}/projekte`, cookie: keks } });
  assert.equal(r.status, 200);
  r = await hole('/inbox/20261129-x', { kopf: { cookie: keks } });
  assert.equal(r.status, 200); assert.match(r.text, /<title>App<\/title>/); assert.match(r.text, /dist\/assets\/index\.js/);
  assert.equal((await hole('/assets/fehlt.js', { kopf: { cookie: keks } })).status, 404);
  // ohne Hinweis: nichts
  assert.equal((await hole('/assets/teil.js')).status, 404);
  // Sperren gelten wie unter dem echten Pfad
  for (const u of ['/.env', '/%2e%2e/%2e%2e/geheim.txt', '/../../geheim.txt', '/assets/../../../geheim.txt']) {
    const x = await hole(u, { kopf: { cookie: keks, referer: css } });
    assert.equal(x.status, 404, u); assert.ok(!x.text.includes(GEHEIM), u);
  }
  // Hinweise, die auf nichts Erlaubtes zeigen: kein Rückfall
  for (const k of ['%2Falpha%2Fdesign-v11%2Fprototype', '%2Falpha%2Fdesign-gesperrt%2Fdist', '%2Falpha%2Fdesign%2F..%2Fdist', '%2Falpha%2Fdesign-v11%2Fprototype%2Fnode_modules%2Fdist', '%zz', '%2Fdelta%2Fdesign%2Fdist']) {
    const x = await hole('/assets/teil.js', { kopf: { cookie: `vorschau_app=${k}` } });
    assert.equal(x.status, 404, k);
  }
  // Übersicht und echte Projektseiten haben Vorrang vor dem Hinweis
  r = await hole('/', { kopf: { cookie: keks } });
  assert.match(r.text, /<h1>Entwürfe<\/h1>/);
  assert.equal((await hole('/assets/teil.js', { kopf: { cookie: keks }, ts: null })).status, 403, 'ohne Konto nie');
});

test('Review: Opt-out über .keine-vorschau und vorschau_aus im Register (Ordnerliste oder ganzes Projekt)', async () => {
  const t = koerper((await hole('/alpha/')).text);
  assert.ok(!/design-v5|design-v6/.test(t), t);
  for (const u of ['/alpha/design-v5/', '/alpha/design-v5/index.html', '/alpha/design-v5/?dateien', '/alpha/design-v6/index.html', '/epsilon/', '/epsilon/design/index.html']) {
    const r = await hole(u);
    assert.equal(r.status, 404, u); assert.ok(!r.text.includes(GEHEIM), u);
  }
  assert.ok(!/Epsilon/.test(koerper((await hole('/')).text)));
  assert.equal((await hole('/index.html', { kopf: { cookie: 'vorschau_app=%2Falpha%2Fdesign-v5%2Fdist' } })).status, 404);
});

test('Review: Präfix beim Umschreiben kodiert (kein Ausbruch aus dem Attribut)', () => {
  assert.equal(schreibeAbsolutUm(`<img src='/a.png'><script src="/b.js"></script>`, "/p/o'x\"y"), `<img src='/p/o%27x%22y/a.png'><script src="/p/o%27x%22y/b.js"></script>`);
});
