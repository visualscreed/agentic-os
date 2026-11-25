// Oberfläche: gebaute Hülle unter der strengen CSP des Servers, Logik der Datenschicht, Orbit-Schnittstelle und ihre Doku.
// Die Tests zur gebauten Fassung laufen nur, wenn web/dist existiert (npm run build); sonst werden sie übersprungen und so gemeldet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO, aufraeumen } from './hilfen.mjs';
import { baueHeim, testConfig, starteApp } from './fixture.mjs';

const WEB = path.join(REPO, 'web');
const DIST = path.join(WEB, 'dist');
const gebaut = fs.existsSync(path.join(DIST, 'index.html'));
const ohneBau = gebaut ? false : 'web/dist fehlt – erst „npm run build“ ausführen';
const lies = (p) => fs.readFileSync(p, 'utf8');

test('Gebaute Hülle: kein Inline-Skript, kein Inline-Stil, nur eigene Dateien, die es gibt', { skip: ohneBau }, () => {
  const html = lies(path.join(DIST, 'index.html'));
  assert.ok(!/<style[\s>]/i.test(html), 'kein <style>');
  assert.ok(!/\sstyle\s*=/i.test(html), 'kein style-Attribut');
  assert.ok(!/\son[a-z]+\s*=/i.test(html), 'kein Ereignis-Attribut');
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) { assert.match(m[1], /\ssrc="\/assets\//, 'Skript nur als Datei'); assert.equal(m[2].trim(), ''); }
  const verweise = [...html.matchAll(/\s(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(verweise.length >= 5);
  for (const v of verweise) { assert.ok(v.startsWith('/') && !v.startsWith('//'), 'nur eigene Adressen: ' + v); assert.ok(fs.existsSync(path.join(DIST, v)), 'fehlt: ' + v); }
  assert.ok(!/https?:\/\//.test(html), 'keine fremde Adresse in der Hülle');
  assert.match(html, /<html lang="de"/);
});

test('Gebaute Fassung: kein eval, kein Mandanten-Name, Schriften und Marke liegen bei', { skip: ohneBau }, () => {
  const dateien = fs.readdirSync(path.join(DIST, 'assets'));
  assert.ok(dateien.some((n) => n.endsWith('.css')) && dateien.filter((n) => n.endsWith('.js')).length >= 5, 'Ansichten sind in eigene Dateien geteilt');
  for (const n of dateien) {
    const t = lies(path.join(DIST, 'assets', n));
    assert.ok(!/\beval\(|new Function\(/.test(t), n + ': eval');
    for (const v of [/tristan/i, /beispielshop/i, /mtr[- ]tours/i, /\/home\/ubuntu/, /tailbeispiel/i]) assert.ok(!v.test(t), `${n} enthält ${v}`);
    if (n.endsWith('.css')) assert.ok(!/@import\s+url\(|https?:\/\//.test(t), n + ': fremde Adresse im Stil');
  }
  for (const p of ['fonts/Geist-Variable.woff2', 'fonts/GeistMono-Variable.woff2', 'fonts/OFL-Geist.txt', 'brand/logo.svg', 'brand/icon.svg', 'manifest.webmanifest']) assert.ok(fs.existsSync(path.join(DIST, p)), p);
  const m = JSON.parse(lies(path.join(DIST, 'manifest.webmanifest')));
  assert.equal(m.start_url, '/'); assert.equal(m.display, 'standalone');
});

test('Server liefert die gebaute Oberfläche: strenge CSP, Hülle für jede Seiten-Adresse, Dateien mit festem Namen unveränderlich', { skip: ohneBau }, async () => {
  const f = baueHeim('oberflaeche');
  const a = await starteApp(testConfig(f.heim, null, { web: DIST }));
  try {
    const start = await a.hole('/');
    assert.equal(start.status, 200);
    assert.match(start.kopf.get('content-security-policy'), /^default-src 'none'; script-src 'self'; style-src 'self';/);
    for (const p of ['/inbox', '/inbox/20261112-160503_alpha_x', '/inbox/fehler?datei=x.json', '/artefakte/a1/3?datei=f1', '/projekte/alpha', '/skills/alpha%3Adeploy-alpha', '/system', '/einladung']) {
      const r = await a.hole(p); assert.equal(r.status, 200, p); assert.equal(r.text, start.text, p);
    }
    const verweise = [...start.text.matchAll(/\s(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
    for (const v of verweise) {
      const r = await a.hole(v);
      assert.equal(r.status, 200, v);
      assert.equal(r.kopf.get('x-content-type-options'), 'nosniff');
      if (v.startsWith('/assets/')) assert.equal(r.kopf.get('cache-control'), 'public, max-age=31536000, immutable', v);
    }
    assert.equal((await a.hole('/fonts/Geist-Variable.woff2')).kopf.get('content-type'), 'font/woff2');
    assert.match((await a.hole('/manifest.webmanifest')).kopf.get('content-type'), /^application\/manifest\+json/);
    assert.equal((await a.hole('/assets/gibt-es-nicht.js')).status, 404);
    assert.ok(!/alpha|Kalender|Farbwahl/.test(start.text), 'die Hülle enthält keine Daten');
  } finally { await a.stopp(); aufraeumen(f.heim); }
});

test('Quelltext der Oberfläche: kein style-Attribut als Text, kein rohes HTML außer dem gerenderten Bericht, Speicher nur für Ansicht und Suchverlauf', () => {
  const dateien = [];
  const lauf = (o) => { for (const d of fs.readdirSync(o, { withFileTypes: true })) { const p = path.join(o, d.name); if (d.isDirectory()) lauf(p); else if (/\.tsx?$/.test(d.name)) dateien.push(p); } };
  lauf(path.join(WEB, 'src'));
  assert.ok(dateien.length >= 25, 'Dateien: ' + dateien.length);
  const mitHtml = dateien.filter((p) => /dangerouslySetInnerHTML|\.innerHTML\s*=|insertAdjacentHTML|document\.write/.test(lies(p))).map((p) => path.relative(WEB, p));
  assert.deepEqual(mitHtml, ['src/views/Artefakte.tsx'], 'rohes HTML nur für den vom Server gerenderten und gefilterten Markdown-Text');
  const schluessel = new Set();
  for (const p of dateien) {
    const t = lies(p);
    assert.ok(!/sessionStorage|indexedDB|document\.cookie/.test(t), path.relative(WEB, p) + ': kein weiterer Speicher, kein Cookie-Zugriff');
    for (const m of t.matchAll(/=\s*'(cockpit-[a-z-]+)'/g)) schluessel.add(m[1]);
    assert.ok(!/\bfetch\(\s*['"`]https?:/.test(t), path.relative(WEB, p) + ': kein Abruf fremder Adressen');
  }
  assert.deepEqual([...schluessel].sort(), ['cockpit-suche-zuletzt', 'cockpit-theme']);
  // Alle Abrufe laufen über die eine Datei api/client.ts
  const mitFetch = dateien.filter((p) => /\bfetch\(/.test(lies(p))).map((p) => path.relative(WEB, p));
  assert.deepEqual(mitFetch, ['src/api/client.ts']);
  const pkg = JSON.parse(lies(path.join(WEB, 'package.json')));
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['@simplewebauthn/browser', 'react', 'react-dom', 'three']); // three: 3D-Orbit (D1g), nur im nachgeladenen Chunk
  for (const v of Object.values({ ...pkg.dependencies, ...pkg.devDependencies })) assert.match(v, /^\d+\.\d+\.\d+$/, 'fest versioniert');
});

test('Datenschicht-Logik: Reihenfolge „wartet auf dich“, Lage, Namen', async () => {
  const { sortWartet, wartet, infos, ueberfaellig, lageVon, projektName, agentName, ersterSatz, offenFuer } = await import('../web/src/data/ableitungen.ts');
  const t = (min) => new Date(Date.now() + min * 60000).toISOString();
  const e = (id, x = {}) => ({ id, status: 'offen', art: 'frage', dringlichkeit: 'normal', frist: null, erstellt: t(-60), projekt: 'alpha', ...x });
  const k = {
    register: { projekte: [{ slug: 'alpha', name: 'ALPHA' }] }, agenten: [{ agent: { id: 'coder', name: 'Coder' } }],
    inbox: [e('alt', { erstellt: t(-600) }), e('neu', { erstellt: t(-5) }), e('dringend', { dringlichkeit: 'hoch' }), e('frist-spaet', { frist: t(600) }), e('frist-bald', { frist: t(30) }), e('ueber', { frist: t(-90) }),
      e('info', { art: 'info' }), e('fertig', { status: 'erledigt' }), e('beantwortet', { status: 'beantwortet', frist: t(-10) }), e('anderes', { projekt: 'beta', erstellt: t(-700) })],
  };
  assert.deepEqual(wartet(k).map((x) => x.id), ['ueber', 'frist-bald', 'frist-spaet', 'dringend', 'anderes', 'alt', 'neu'], 'überfällig, Frist, dringend, dann die ältesten');
  assert.deepEqual(infos(k).map((x) => x.id), ['info'], 'Infos zählen nicht als „wartet auf dich“');
  assert.deepEqual(ueberfaellig(k).map((x) => x.id), ['ueber'], 'Beantwortetes ist nie überfällig');
  assert.equal(offenFuer(k, 'beta').length, 1);
  assert.equal(lageVon(k), 'dringend');
  assert.equal(lageVon({ ...k, inbox: k.inbox.filter((x) => x.id !== 'ueber') }), 'wartet');
  assert.equal(lageVon({ ...k, inbox: [e('info', { art: 'info' })] }), 'ruhig');
  assert.equal([e('a'), e('b', { frist: 'kaputt' })].sort(sortWartet).length, 2, 'ungültige Frist stört nicht');
  assert.deepEqual([projektName(k, 'alpha'), projektName(k, 'fremd'), projektName(k, null)], ['ALPHA', 'fremd', 'Ohne Projekt']);
  assert.deepEqual([agentName(k, 'coder'), agentName(k, 'neuer'), agentName(k, null)], ['Coder', 'Neuer', 'unbekannt']);
  assert.equal(ersterSatz('Kalender steht. Rest folgt.'), 'Kalender steht.');
  assert.equal(ersterSatz('ohne Punkt'), 'ohne Punkt');
});

test('Zeit- und Textformate', async () => {
  const z = await import('../web/src/lib/time.ts');
  const t = (min) => new Date(Date.now() + min * 60000).toISOString();
  assert.equal(z.frist(null), null); assert.equal(z.frist('kaputt'), null);
  assert.deepEqual(z.frist(t(-90)), { over: true, short: 'Überfällig', long: 'Überfällig seit 1 Std.' });
  assert.equal(z.frist(t(-5)).long, 'Überfällig seit 5 Min.');
  assert.equal(z.frist(t(-3 * 1440)).long, 'Überfällig seit 3 Tagen');
  assert.equal(z.frist(t(600)).over, false);
  assert.equal(z.rel(t(0)), 'gerade eben'); assert.equal(z.rel(t(-12)), 'vor 12 Min.'); assert.equal(z.rel(null), '–'); assert.equal(z.rel('x'), '–');
  assert.match(z.rel(t(-3 * 1440)), /^vor [34] Tagen$/);
  assert.equal(z.bytes(70), '70 B'); assert.equal(z.bytes(2500), '3 KB'); assert.equal(z.bytes(1_540_000), '1,5 MB');
  assert.equal(z.plural(1, 'Datei', 'Dateien'), '1 Datei'); assert.equal(z.plural(12, 'Datei', 'Dateien'), '12 Dateien');
  assert.equal(z.mmss(272), '4:32'); assert.equal(z.mmss(5), '0:05'); assert.equal(z.mmss(-3), '0:00');
  assert.equal(z.alterText(0.01), 'gerade eben'); assert.equal(z.alterText(0.5), 'vor 12 Std.'); assert.equal(z.alterText(1.4), 'gestern'); assert.equal(z.alterText(4.9), 'vor 4 Tagen');
  assert.equal(z.time('kaputt'), '–');
});

test('Orbit-Schnittstelle: ein Einhängepunkt, Doku nennt jedes Feld, Server liefert die beschriebenen Objekt-Felder', async () => {
  const typen = lies(path.join(WEB, 'src/orbit/schnittstelle.ts'));
  const doku = lies(path.join(REPO, 'docs/orbit-schnittstelle.md'));
  const felder = [...typen.matchAll(/^\s{2}([a-zA-Z]+)\??:/gm)].map((m) => m[1]);
  assert.deepEqual(felder.sort(), ['projekte', 'objekte', 'tage', 'wartet', 'ueberfaellig', 'lage', 'live', 'hq', 'inArbeit', 'artFilter', 'treffer', 'fokusProjekt', 'auswahl', 'hover', 'zeige', 'stimmung', 'setzeFokusProjekt', 'setzeAuswahl', 'oeffne', 'oeffneInbox', 'oeffneProjekt'].sort());
  for (const f of felder) assert.ok(doku.includes('`' + f), `Doku nennt „${f}“ nicht`);
  // genau ein Einhängepunkt, und nur der Slot benutzt ihn
  assert.match(lies(path.join(WEB, 'src/orbit/buehne.ts')), /^export \{ \w+ as OrbitBuehne \} from '\.\/\w+';$/m);
  const nutzer = [];
  const lauf = (o) => { for (const d of fs.readdirSync(o, { withFileTypes: true })) { const p = path.join(o, d.name); if (d.isDirectory()) lauf(p); else if (/\.tsx?$/.test(d.name) && /from '\.\.?\/(orbit\/)?buehne'/.test(lies(p))) nutzer.push(path.relative(WEB, p)); } };
  lauf(path.join(WEB, 'src'));
  assert.deepEqual(nutzer, ['src/orbit/OrbitSlot.tsx']);
  // Objekt-Felder: Server und Doku stimmen überein
  const { orbitObjekte, verteile, mitNeu } = await import('../server/orbit.mjs');
  const { projektLage } = await import('../server/projekte.mjs');
  const jetzt = Date.now(); const iso = (h) => new Date(jetzt - h * 3600000).toISOString();
  const objekte = orbitObjekte({
    slugs: new Set(['alpha']), jetzt,
    artefakte: [{ id: 'a1', art: 'bild', von: 'coder', zeit: iso(2), titel: 'Screens', anzahl: 3, projekt: 'alpha' }, { id: 'alt', art: 'pdf', von: 'coder', zeit: iso(24 * 9), titel: 'Alt', anzahl: 1, projekt: 'alpha' }],
    commits: { alpha: { main: [{ hash: 'abc1234', zeit: iso(1), agent: 'coder', text: 'Eins' }, { hash: 'abc1235', zeit: iso(1.2), agent: 'coder', text: 'Zwei' }], branches: [] } },
    skills: [{ name: 'neu', art: 'skill', status: 'neu', agent: 'Unbekannt!', zeit: iso(3), projekt: null }],
  });
  assert.equal(objekte.length, 3, 'älter als 7 Tage fehlt, zwei Commits sind gebündelt');
  for (const o of objekte) {
    for (const f of ['id', 'art', 'agent', 'gruppe', 'zeit', 'alter', 'titel', 'n', 'projekt', 'ziel', 'ids']) { assert.ok(f in o, `Objekt ohne ${f}`); assert.ok(doku.includes('| `' + f + '` |'), `Doku ohne Objekt-Feld ${f}`); }
    assert.ok(o.ziel.startsWith('/'));
  }
  assert.equal(objekte.find((o) => o.art === 'skill').agent, 'hq', 'ungültiger Urheber wird hq');
  assert.deepEqual(objekte.find((o) => o.art === 'commit').ids, ['commit:abc1234', 'commit:abc1235']);
  // D1j: Rang und Sammelobjekt aus der Verteilung, Lage je Projekt (ProjektLage) – jedes Feld steht in der Doku
  const verteilt = verteile([...objekte, ...Array.from({ length: 9 }, (_, i) => ({ ...objekte[0], id: 'v' + i, ids: ['v' + i], zeit: iso(30 + i), alter: (30 + i) / 24 }))], 60, jetzt - 3600000);
  assert.ok(verteilt.some((o) => o.sammel === true) && verteilt.some((o) => typeof o.rang === 'number'));
  for (const f of ['sammel', 'rang']) assert.ok(doku.includes('| `' + f + '` |'), `Doku ohne Objekt-Feld ${f}`);
  const lage = mitNeu(projektLage({ projekte: [{ slug: 'alpha', name: 'Alpha', status: 'aktiv' }], inbox: [], objekte, jetzt }), objekte, jetzt - 3600000);
  assert.deepEqual(Object.keys(lage[0]).sort(), ['farbe', 'gedaempft', 'laeufe', 'laeuft', 'name', 'neu', 'offen', 'platz', 'slug', 'status', 'ueberfaellig', 'zeichen', 'zustand']);
  for (const f of Object.keys(lage[0])) assert.ok(doku.includes('| `' + f + '` |'), `Doku ohne Projekt-Feld ${f}`);
});
