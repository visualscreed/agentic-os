// Orbit im Cockpit: Abbildung Index → Orbit, Rückfall-Logik (2D statt 3D), Identitäten aus der Konfiguration, Token-Schicht der hellen Fassung
// und die Regel, dass nichts Gesperrtes (Finanzen, gesperrte Themen, Geheimnisse) in den Orbit-Daten landet.
// Die Logik der Oberfläche liegt dafür in reinen Modulen (web/src/data/orbit.ts, data/orbit-projekte.ts, data/identitaet.ts, orbit/fallback.ts, orbit/orbit3d/stimmung.ts).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { REPO, aufraeumen, git, GEHEIM, MUSTER } from './hilfen.mjs';
import { baueHeim, testConfig, starteApp, starteHindsight } from './fixture.mjs';

const O = await import('../web/src/data/orbit.ts');
const OP = await import('../web/src/data/orbit-projekte.ts');
const I = await import('../web/src/data/identitaet.ts');
const F = await import('../web/src/orbit/fallback.ts');
const { STIMMUNG } = await import('../web/src/orbit/orbit3d/stimmung.ts');
const WEB = path.join(REPO, 'web');
const lies = (p) => fs.readFileSync(p, 'utf8');
const IDENT = JSON.parse(lies(path.join(WEB, 'src/config/identitaeten.json')));

const jetzt = Date.now();
const iso = (stunden) => new Date(jetzt - stunden * 3600000).toISOString();
const obj = (id, x = {}) => ({ id, art: 'commit', agent: 'coder', gruppe: 'alpha', zeit: iso(2), alter: 2 / 24, titel: 'Titel ' + id, n: 1, projekt: 'alpha', ziel: '/projekte/alpha', ids: ['commit:' + id], rang: 0, ...x });
const ALPHA = new Set(['alpha']);

// ───────────────────────── Abbildung Index → Orbit ─────────────────────────

test('Abbildung: übernimmt genau die Felder der Schnittstelle, „neu“ heißt „seit dem letzten Besuch“ (E1)', () => {
  const seit = iso(24);
  const roh = [obj('a', { zeit: iso(2), alter: 2 / 24 }), obj('b', { zeit: iso(30), alter: 30 / 24, art: 'skill', status: 'geändert', ziel: '/skills/x', projekt: null, gruppe: 'hq', ids: ['skill:x'] }), obj('c', { zeit: iso(24), alter: 1 })];
  const o = OP.projektObjekte(roh, seit, ALPHA);
  assert.deepEqual(o.map((x) => [x.id, x.neu]), [['a', true], ['b', false], ['c', false]], 'genau zum Zeitpunkt des Besuchs ist nicht neu');
  for (const x of o) assert.deepEqual(Object.keys(x).filter((k) => k !== 'status').sort(), ['agent', 'alter', 'art', 'gruppe', 'id', 'ids', 'n', 'neu', 'projekt', 'rang', 'titel', 'zeit', 'ziel']);
  assert.equal(o[1].status, 'geändert'); assert.equal('status' in o[0], false);
  assert.deepEqual(OP.projektObjekte(roh, null, ALPHA).map((x) => x.neu), [false, false, false], 'ohne Besuchszeit ist nichts neu');
  assert.deepEqual(OP.projektObjekte(roh, 'kaputt', ALPHA).map((x) => x.neu), [false, false, false]);
  assert.notEqual(o[0], roh[0], 'neue Objekte, die Server-Daten bleiben unberührt');
  assert.deepEqual(OP.projektObjekte(undefined, seit, ALPHA), []); assert.deepEqual(OP.projektObjekte([], seit, ALPHA), []);
});

test('Abbildung: fügt nichts hinzu, verwirft Unbekanntes (Art, Gruppe, Urheber, Adresse, Alter, Doppeltes, fremde Felder)', () => {
  const roh = [
    obj('gut'),
    obj('gut'), // doppelte Kennung
    obj('art', { art: 'finanzen' }),
    obj('gruppe', { gruppe: 'fremd' }),
    obj('urheber', { agent: '../hq' }),
    obj('datei', { ziel: '/f/f0123456789' }),
    obj('fremd', { ziel: 'https://fremd.example/x' }),
    obj('doppel', { ziel: '//fremd.example/x' }),
    obj('hoch', { ziel: '/artefakte/../../system' }),
    obj('alt', { alter: 9, zeit: iso(9 * 24) }),
    obj('zukunft', { alter: -1 }),
    obj('zeit', { zeit: 'kaputt' }),
    obj('felder', { geheim: 'x', pfad: '/home/beispiel/finanzen/ledger.md', n: 'viele', ids: ['commit:1', 7, null], projekt: 5 }),
    null, 'text', { id: '' },
  ];
  const o = OP.projektObjekte(roh, iso(1), ALPHA);
  assert.deepEqual(o.map((x) => x.id), ['gut', 'felder']);
  const f = o[1];
  assert.equal('geheim' in f, false); assert.equal('pfad' in f, false);
  assert.equal(f.n, 1); assert.deepEqual(f.ids, ['commit:1']); assert.equal(f.projekt, null);
  assert.ok(o.length <= roh.length);
  for (const z of ['/artefakte/a1', '/projekte/alpha', '/skills/alpha%3Adeploy', '/artefakte', '/skills']) assert.equal(OP.projektObjekte([obj('z', { ziel: z })], null, ALPHA).length, 1, z);
});

// Übersicht, Fächer, Aufleuchten und „Im Orbit zeigen“ nach Projekt: tests/hq-mitte.test.mjs (D1j; die Fassungen je Agent sind entfallen)

test('Lage im Orbit: Helligkeit, Abstand und Ausblenden folgen dem Alter (neu = nah und hell)', () => {
  assert.equal(O.alterNorm(-1), 0); assert.equal(O.alterNorm(3.5), 0.5); assert.equal(O.alterNorm(70), 1);
  assert.equal(O.helligkeit(0), 1); assert.ok(Math.abs(O.helligkeit(7) - 0.4) < 1e-9); assert.ok(O.helligkeit(1) > O.helligkeit(5));
  assert.ok(O.abstandRuhig(0) < O.abstandRuhig(6)); assert.ok(Math.abs(O.abstandRuhig(0) - 0.92) < 1e-9);
  assert.equal(O.deckkraft(2), 1); assert.equal(O.deckkraft(6.5), 0.5); assert.equal(O.deckkraft(8), 0);
});

// ───────────────────────── Server: Gruppe und Verteilung (D1j) ─────────────────────────

const S = await import('../server/orbit.mjs');
const sv = (id, gruppe, h, x = {}) => ({ id, art: 'commit', agent: 'coder', gruppe, projekt: gruppe === 'hq' ? null : gruppe, zeit: iso(h), alter: h / 24, titel: id, n: 1, ziel: gruppe === 'hq' ? '/artefakte' : `/projekte/${gruppe}`, ids: ['commit:' + id], ...x });
const viele = (g, k, ab, schritt = 1) => Array.from({ length: k }, (_, i) => sv(`${g}${i}`, g, ab + i * schritt));

test('Server: Gruppe statt Agent; Urheber bleibt jede gültige Kennung', () => {
  const o = S.orbitObjekte({ jetzt, slugs: new Set(['alpha']),
    artefakte: [{ id: 'a1', art: 'bild', von: 'coder', zeit: iso(2), titel: 'X', anzahl: 2, projekt: 'alpha' }, { id: 'a2', art: 'bericht', von: null, zeit: iso(3), titel: 'Y', anzahl: 1, projekt: null }, { id: 'a3', art: 'pdf', von: 'Böse ID', zeit: iso(4), titel: 'Z', anzahl: 1, projekt: 'unbekannt' }],
    commits: { alpha: { main: [{ hash: 'c1', zeit: iso(1), agent: 'coder', text: 'Eins' }], branches: [] } },
    skills: [{ name: 's1', art: 'skill', status: 'neu', agent: 'librarian', zeit: iso(5), projekt: null }] });
  const g = Object.fromEntries(o.map((x) => [x.id, [x.gruppe, x.agent]]));
  assert.deepEqual(g, { 'o-a1': ['alpha', 'coder'], 'o-a2': ['hq', 'hq'], 'o-a3': ['hq', 'hq'], 'o-c-c1': ['alpha', 'coder'], 'o-s-s1': ['hq', 'librarian'] });
});

test('Verteilung: Kappen 8 je Projekt und 6 im HQ-Ring, Rest je Gruppe und Art als „N ältere …“, nichts geht verloren', () => {
  const liste = [...viele('a', 12, 2), ...viele('hq', 9, 2), ...viele('b', 3, 2)];
  const v = S.verteile(liste, 60, jetzt - 1 * 3600000);
  const punkte = v.filter((o) => !o.sammel); const je = (g) => punkte.filter((o) => o.gruppe === g).length;
  assert.deepEqual([je('a'), je('hq'), je('b')], [8, 6, 3]);
  const sa = v.find((o) => o.id === 'sammel-a-commit');
  assert.deepEqual([sa.sammel, sa.n, sa.titel, sa.ziel, sa.projekt], [true, 4, '4 ältere Commits', '/projekte/a', 'a']);
  const sh = v.find((o) => o.id === 'sammel-hq-commit'); assert.deepEqual([sh.ziel, sh.projekt], ['/artefakte', null]);
  assert.equal(v.reduce((s, o) => s + o.n, 0), liste.reduce((s, o) => s + o.n, 0), 'Summe der Dateien und Commits bleibt');
  assert.ok(v.every((o, i) => i === 0 || v[i - 1].alter <= o.alter), 'nach Alter sortiert');
});

test('Verteilung: Budget gilt; jede Gruppe mit Neuem bekommt zuerst ihre zwei neuesten neuen Objekte', () => {
  const seit = jetzt - 30 * 3600000;
  const liste = [...['a', 'b', 'c', 'd', 'e'].flatMap((g) => viele(g, 8, 1, .1)), ...viele('f', 3, 20)];
  const v = S.verteile(liste, 24, seit).filter((o) => !o.sammel);
  assert.equal(v.length, 24); assert.equal(v.filter((o) => o.gruppe === 'f').length, 2, 'f hätte nach Alter allein keinen Punkt');
  assert.deepEqual(S.verteile(liste, 24, NaN).filter((o) => !o.sammel && o.gruppe === 'f').length, 0, 'ohne Besuchszeit ist nichts neu');
  assert.deepEqual(S.verteile([...liste].reverse(), 24, seit).map((o) => o.id), S.verteile(liste, 24, seit).map((o) => o.id), 'stabil, unabhängig von der Eingangsreihenfolge');
  const voll = S.verteile(liste, 60, seit).filter((o) => !o.sammel);
  assert.deepEqual(voll.map((o) => o.rang).sort((x, y) => x - y), voll.map((_, i) => i), 'Rang 0 … k−1 ohne Lücke');
  for (const b of [48, 24]) assert.deepEqual(S.verteile(liste, b, seit).filter((o) => !o.sammel).map((o) => o.id).sort(), voll.filter((o) => o.rang < b).map((o) => o.id).sort(), 'kleinere Stufe = Anfang derselben Reihenfolge, Budget ' + b);
  assert.ok(S.verteile(liste, 60, seit).filter((o) => o.sammel).every((o) => !('rang' in o)));
});

// ───────────────────────── Echte Index-Daten über die vorhandene API ─────────────────────────

let f, hs, a, kern, als;
before(async () => {
  f = baueHeim('orbit'); hs = await starteHindsight();
  a = await starteApp(testConfig(f.heim, hs.url));
  als = (await a.richteEin()).cookie;
  kern = (await a.hole('/api/kern', { als })).json;
});
after(async () => { await a.stopp(); await hs.stopp(); aufraeumen(f.heim); });

test('Echter Index: Satelliten aus Artefakten, Commits und Skills; die Abbildung verliert nichts und erfindet nichts', () => {
  const slugs = new Set(kern.orbit.projekte.map((p) => p.slug));
  const o = OP.projektObjekte(kern.orbit.objekte, kern.system.letzter_besuch, slugs);
  assert.ok(kern.orbit.objekte.length >= 8, 'Testdaten füllen den Orbit: ' + kern.orbit.objekte.length);
  assert.deepEqual(o.map((x) => x.id), kern.orbit.objekte.map((x) => x.id), 'jedes Server-Objekt erscheint, in derselben Reihenfolge');
  const arten = new Set(o.map((x) => x.art));
  for (const art of ['bild', 'commit', 'skill', 'bericht']) assert.ok(arten.has(art), 'Art im Orbit: ' + art);
  for (const x of o) {
    const quelle = kern.orbit.objekte.find((y) => y.id === x.id);
    for (const feld of ['art', 'agent', 'gruppe', 'zeit', 'alter', 'titel', 'n', 'projekt', 'ziel']) assert.deepEqual(x[feld], quelle[feld], `${x.id}.${feld}`);
    assert.deepEqual(x.ids, quelle.ids);
    assert.ok(slugs.has(x.gruppe) || x.gruppe === 'hq', x.id + ': kreist an einem Projekt im Orbit oder am HQ');
    assert.equal(typeof kern.urheber[x.agent], 'string', x.id + ': Urheber mit Namen vom Server');
  }
  // Skills hängen am Agenten, der sie geändert hat; Artefakte am Urheber aus dem Ordner
  assert.equal(o.find((x) => x.id === 'o-s-neu-skill').agent, 'coder'); assert.equal(o.find((x) => x.id === 'o-s-neu-skill').status, 'neu');
  assert.equal(o.find((x) => x.id === 'o-s-memory-filing').agent, 'librarian');
  assert.ok(o.filter((x) => x.art === 'bild').every((x) => x.agent === 'designer'));
  // Frischer Besuch: nichts ist neu. Liegt der letzte Besuch zurück, ist genau das danach Entstandene neu.
  assert.ok(o.every((x) => !x.neu), 'erster Besuch: nichts gilt als neu');
  const vorTagen = OP.projektObjekte(kern.orbit.objekte, iso(36), slugs);
  assert.ok(vorTagen.some((x) => x.neu) && vorTagen.some((x) => !x.neu));
  for (const x of vorTagen) assert.equal(x.neu, !x.sammel && Date.parse(x.zeit) > jetzt - 36 * 3600000, x.id);
});

test('Echter Index: Inbox speist Kern-Zahl, Zustand und offene Fragen je Agent; die Szene bildet die Projekt-Zustände wartet und bereit ab', () => {
  const lage = Object.fromEntries(kern.agenten.map((l) => [l.agent.id, l]));
  assert.equal(lage.designer.zustand, 'wartet'); assert.equal(lage.designer.offen, 1);
  assert.equal(lage.coder.offen, 1); assert.equal(lage.hq.offen, 0, 'Infos zählen nicht');
  const offen = kern.inbox.filter((e) => e.status === 'offen' && e.art !== 'info');
  assert.equal(offen.length, kern.agenten.reduce((n, l) => n + l.offen, 0), 'Zahl am Kern = Summe der offenen Fragen je Agent');
  // D1j: „überfällig“ steht je Projekt (offene Fragen und Freigaben mit abgelaufener Frist), nicht mehr je Agent
  for (const p of kern.orbit.projekte) assert.equal(p.ueberfaellig, offen.filter((e) => e.projekt === p.slug && e.frist && Date.parse(e.frist) < Date.now()).length, p.slug);
  const idt = I.identitaetenAus(IDENT, kern.agenten.map((l) => l.agent));
  assert.equal(idt.size, 5);
  // D1j: Die Szene zeichnet Projekte, und Projekte kennen nur „wartet“ und „bereit“ (Ring); die fünf Agenten-Zustände prüft die Szene nicht mehr.
  for (const z of ['wartet', 'bereit']) assert.match(lies(path.join(WEB, 'src/orbit/orbit3d/scene.ts')), new RegExp(`'${z}'`), 'Szene kennt den Zustand ' + z);
});

// ───────────────────────── Nichts Gesperrtes im Orbit ─────────────────────────

test('Keine Finanzen, keine gesperrten Themen, keine Geheimnisse in den Orbit-Daten (Server-Objekte, Szene, Fokus-Liste, Blatt, Suche)', async () => {
  // Die Fallen sind wirklich da: gesperrtes Thema in Commit, Datei, Recherche und Skill; Geheimnis im Commit-Text
  const log = git(f.p('projects/alpha'), ['log', '--format=%s', 'main']);
  assert.match(log, /Trading-Auswertung verlinkt/); assert.ok(log.includes(GEHEIM.github));
  for (const p of ['finanzen/trading/ledger.md', 'finanzen/trading/.claude/skills/buchhaltung/SKILL.md', 'research/2026-11-12_finanzen-auswertung/BERICHT.md', 'projects/alpha/design/trading-uebersicht.png', 'projects/alpha/design/chart.png']) assert.ok(fs.existsSync(f.p(p)) || fs.lstatSync(f.p(p)), p);

  const slugs = new Set(kern.orbit.projekte.map((p) => p.slug));
  const szene = OP.projektObjekte(kern.orbit.objekte, iso(72), slugs);
  const fokus = Object.fromEntries([...slugs, 'hq'].map((g) => [g, { liste: OP.fokusObjekteProjekt(szene, g, null), uebersicht: OP.uebersichtProjekt(szene, g, OP.uebersichtMax(slugs.size)) }]));
  const suche = {};
  for (const q of ['trading', 'finanzen', 'ledger', 'buchhaltung', 'kalender', 'zugang']) suche[q] = (await a.hole('/api/suche?q=' + q, { als })).json;
  const alles = JSON.stringify({ server: kern.orbit, agenten: kern.agenten, urheber: kern.urheber, szene, fokus, neu: kern.neu, sucheOrbit: Object.values(suche).flatMap((s) => s.gruppen.flatMap((g) => g.treffer.map((t) => [t.titel, t.meta, t.orbit_ids, t.ziel, t.snippet]))) });

  for (const wort of [/finanz/i, /trading/i, /ledger/i, /buchhaltung/i, /depot/i, /steuer/i, /chart\.png/i]) assert.ok(!wort.test(alles), 'gesperrtes Thema in den Orbit-Daten: ' + wort);
  for (const m of MUSTER) assert.ok(!m.test(alles), 'Geheimnis-Muster in den Orbit-Daten: ' + m);
  for (const g of Object.values(GEHEIM)) assert.ok(!alles.includes(g.split('\n')[0]), 'Test-Geheimnis in den Orbit-Daten');
  assert.ok(!alles.includes(f.heim), 'kein Pfad des Rechners in den Orbit-Daten');
  for (const q of ['trading', 'finanzen', 'ledger', 'buchhaltung']) assert.equal(suche[q].gruppen.reduce((n, g) => n + g.treffer.length, 0), 0, `Suche nach „${q}“ findet nichts, also leuchtet auch nichts auf`);
  assert.ok(suche.kalender.gruppen.some((g) => g.treffer.some((t) => t.orbit_ids.some((i) => szene.some((o) => o.ids.includes(i))))), 'erlaubte Treffer leuchten im Orbit auf');

  // Der Commit mit dem gesperrten Thema fehlt ganz; der mit dem Geheimnis erscheint nur gefiltert
  const commits = szene.filter((o) => o.art === 'commit');
  assert.ok(commits.length >= 1);
  const hashes = Object.values(kern.commits).flatMap((c) => (c.main || []).map((x) => x.hash));
  for (const o of commits) for (const i of o.ids) assert.ok(hashes.includes(i.replace('commit:', '')), 'Orbit-Commit steht auch in der freigegebenen Commit-Liste');
  // Jede Adresse führt in eine der drei Detailansichten, nie zu einer Datei
  for (const o of szene) assert.match(o.ziel, /^\/(artefakte|projekte|skills)(\/|$)/, o.ziel);
  // Kein Skill aus dem gesperrten Ordner, kein Artefakt von dort
  assert.ok(!szene.some((o) => /buchhaltung/.test(o.id)));
  const ids = new Set((await a.hole('/api/artefakte', { als })).json.artefakte.map((x) => x.id));
  for (const o of szene.filter((x) => x.ziel.startsWith('/artefakte/'))) assert.ok(ids.has(o.ziel.split('/')[2]), 'Artefakt im Orbit ist ein freigegebenes Artefakt');
});

// ───────────────────────── Rückfall: 2D statt 3D ─────────────────────────

const GUT = { webgl2: true, renderer: 'ANGLE (Apple, Apple M2, OpenGL 4.1)', akku: null, warZuLangsam: false, kerne: 8, speicherGb: 8, grobZeiger: false };
const RUHE = { bewegungReduziert: false, datensparen: false };

test('Rückfall-Logik: Bewegung reduziert, Datensparen und „2D“ entscheiden sofort, ohne die Grafik anzufassen', () => {
  assert.equal(F.entscheideSchnell('auto', RUHE), null, 'sonst geht es weiter zur Grafikprüfung');
  assert.deepEqual(F.entscheideSchnell('auto', { ...RUHE, bewegungReduziert: true }), { ok: false, grund: 'Bewegung reduziert', tier: 'niedrig' });
  assert.deepEqual(F.entscheideSchnell('auto', { ...RUHE, datensparen: true }), { ok: false, grund: 'Datensparen', tier: 'niedrig' });
  assert.deepEqual(F.entscheideSchnell('2d', RUHE), { ok: false, grund: F.GRUND_2D, tier: 'niedrig' });
  assert.equal(F.entscheideSchnell('3d', { bewegungReduziert: true, datensparen: true }), null, '„3D“ von Hand übergeht die Ruhefassung (die Szene steht dann still)');
  assert.equal(F.entscheide('auto', { ...RUHE, bewegungReduziert: true }, GUT).ok, false);
  assert.equal(F.entscheide('2d', RUHE, GUT).ok, false);
});

test('Rückfall-Logik: kein WebGL, Software-Grafik, Akku unter 20 %, vorher zu langsam → 2D; sonst 3D in der passenden Stufe', () => {
  assert.deepEqual(F.entscheide('auto', RUHE, GUT), { ok: true, grund: 'Auto', tier: 'hoch' });
  assert.deepEqual(F.entscheide('auto', RUHE, { ...GUT, webgl2: false }), { ok: false, grund: 'Kein WebGL', tier: 'niedrig' });
  for (const r of ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)', 'llvmpipe (LLVM 15.0.7, 256 bits)', 'Microsoft Basic Render Driver', 'Software Rasterizer', 'softpipe']) {
    assert.equal(F.entscheide('auto', RUHE, { ...GUT, renderer: r }).ok, false, r);
    assert.match(F.entscheide('auto', RUHE, { ...GUT, renderer: r }).grund, /Software/);
  }
  assert.equal(F.entscheide('auto', RUHE, { ...GUT, renderer: '' }).ok, true, 'nennt der Browser den Treiber nicht, zählt das nicht als Software');
  assert.deepEqual(F.entscheide('auto', RUHE, { ...GUT, akku: { stand: 0.19, laedt: false } }), { ok: false, grund: 'Akku unter 20 %', tier: 'niedrig' });
  assert.equal(F.entscheide('auto', RUHE, { ...GUT, akku: { stand: 0.19, laedt: true } }).ok, true, 'am Netz zählt der Akku nicht');
  assert.equal(F.entscheide('auto', RUHE, { ...GUT, akku: { stand: 0.2, laedt: false } }).ok, true);
  assert.deepEqual(F.entscheide('auto', RUHE, { ...GUT, warZuLangsam: true }), { ok: false, grund: 'war vorher zu langsam', tier: 'niedrig' });
  // Stufen
  assert.equal(F.stufe({ kerne: 8, speicherGb: 8, grobZeiger: false }), 'hoch');
  assert.equal(F.stufe({ kerne: 8, speicherGb: 8, grobZeiger: true }), 'mittel');
  assert.equal(F.stufe({ kerne: 2, speicherGb: 8, grobZeiger: false }), 'niedrig');
  assert.equal(F.stufe({ kerne: 8, speicherGb: 2, grobZeiger: true }), 'niedrig');
  // „3D“ von Hand: übergeht alles außer fehlendem WebGL
  const schlecht = { ...GUT, renderer: 'SwiftShader', akku: { stand: 0.05, laedt: false }, warZuLangsam: true, grobZeiger: true };
  assert.deepEqual(F.entscheide('3d', { bewegungReduziert: true, datensparen: true }, schlecht), { ok: true, grund: 'Eingestellt: 3D', tier: 'mittel' });
  assert.equal(F.entscheide('3d', RUHE, { ...schlecht, webgl2: false }).ok, false);
  assert.equal(F.entscheideGrafik('2d', GUT).ok, false, '„2D“ bleibt 2D, auch wenn jemand nur die Grafikprüfung fragt');
});

test('Rückfall im Quelltext: three.js nur im nachgeladenen Teil, kein Prüfschalter aus dem Entwurf, kein Speicher im Browser', () => {
  const dateien = [];
  const lauf = (o) => { for (const d of fs.readdirSync(o, { withFileTypes: true })) { const p = path.join(o, d.name); if (d.isDirectory()) lauf(p); else if (/\.tsx?$/.test(d.name)) dateien.push(p); } };
  lauf(path.join(WEB, 'src'));
  const rel = (p) => path.relative(WEB, p).split(path.sep).join('/');
  const im3d = (p) => rel(p).startsWith('src/orbit/orbit3d/');
  for (const p of dateien) {
    const t = lies(p).replace(/^\s*\/\/.*$/gm, '');
    if (!im3d(p)) {
      assert.ok(!/from\s+'three(\/|')/.test(t), rel(p) + ' bindet three.js ins Hauptpaket');
      assert.ok(!/^import\s[^;]*from\s+'[^']*orbit3d\/(?!stimmung')[^']*'/m.test(t.replace(/^import type[^;]*;$/gm, '')), rel(p) + ' bindet die Szene fest ein (nur import() ist erlaubt)');
    }
    assert.ok(!/__takt|\?skala|\bhdbg\b|\bschau\b/.test(t), rel(p) + ': Prüfschalter aus dem Entwurf');
    if (/\/orbit\//.test(rel(p)) && !rel(p).endsWith('orbit3d/Orbit3D.tsx')) assert.ok(!/\blocation\b|searchParams/.test(t), rel(p) + ': der Orbit liest keine Adressparameter');
    assert.ok(!/localStorage|sessionStorage/.test(t) || !/orbit/i.test(rel(p)), rel(p) + ': der Orbit speichert nichts im Browser');
  }
  const buehne = lies(path.join(WEB, 'src/orbit/OrbitStage.tsx'));
  assert.match(buehne, /lazy\(\(\) => import\('\.\/orbit3d\/Orbit3D'\)/, 'die Szene wird mit import() nachgeladen');
  assert.match(buehne, /<Stage /, 'die 2D-Fassung steht sofort');
  const huelle = lies(path.join(WEB, 'src/orbit/orbit3d/Orbit3D.tsx'));
  // Prüfschalter (Stufe, Automatik, Zugang zur Szene) nur im Belege-Build und im Entwicklungsserver
  assert.match(huelle, /const PRUEF = __ORBIT_PRUEF__ \|\| import\.meta\.env\.DEV;/);
  assert.match(huelle, /function pruefung\(\)[^\n]*\n  if \(!PRUEF\) return \{ tier: null, adaptiv: true \};\n  const q = new URL\(location\.href\)\.searchParams;/);
  assert.equal((huelle.match(/\blocation\b/g) || []).length, 1, 'die Adresse wird nur an dieser einen Stelle gelesen');
  assert.match(huelle, /if \(PRUEF\) \(window as unknown as \{ __orbit/);
  const vite = lies(path.join(WEB, 'vite.config.ts'));
  assert.match(vite, /const pruef = process\.env\.ORBIT_PRUEF === '1';/); assert.match(vite, /outDir: pruef \? '\.\.\/\.tmp\/dist-pruef' : 'dist'/, 'der Belege-Build landet nie in web/dist');
  assert.match(huelle, /<canvas [^>]*aria-hidden="true"/);
  assert.match(huelle, /document\.hidden \|\| !inView\.current \|\| verdecktRef\.current\) scene\.stop\(\)/, 'pausiert im Hintergrund, außerhalb des Bildes und unter dem Blatt');
  assert.match(lies(path.join(WEB, 'src/views/Heute.tsx')), /setBuehneVerdeckt\(es\[es\.length - 1\]\.isIntersecting\), \{ rootMargin: '0px 0px -100% 0px' \}/, 'Heute meldet, wenn das Blatt die Bühne ganz verdeckt');
  assert.match(lies(path.join(WEB, 'src/styles/orbit-einbau.css')), /\.heute\[data-verdeckt='1'\] \.stage \* \{ animation-play-state: paused; \}/, '2D-Animationen pausieren unter dem Blatt');
  // B1 (Design-Review): Deckt das Blatt die Bühne am Handy ganz, wird sie ausgeblendet (nur Sichtbarkeit: kein Neuaufbau der Leinwand, kein setSize)
  const einbau = lies(path.join(WEB, 'src/styles/orbit-einbau.css'));
  assert.match(einbau, /@media \(max-width: 899\.98px\) \{\s*\.heute\[data-verdeckt='1'\] \.buehne > \* \{ visibility: hidden; \}\s*\}/, 'Bühne unter dem Blatt unsichtbar (Handy, 2D und 3D)');
  assert.ok(!/data-verdeckt='1'\][^{]*\{[^}]*(display\s*:|width\s*:|height\s*:)/.test(einbau + lies(path.join(WEB, 'src/styles/v4.css'))), 'Ausblenden ändert weder Anzeige noch Größe der Bühne');
  assert.match(huelle, /useEffect\(\(\) => \{ sichtRef\.current\(\); \}, \[verdeckt\]\);/, 'verdeckt löst nur die Sichtprüfung (Schleife an/aus) aus, keinen Neuaufbau');
  assert.match(lies(path.join(WEB, 'src/orbit/orbit3d/scene.ts')), /this\.calm = matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches/, 'Ruhefassung in der Szene');
});

const DIST = path.join(WEB, 'dist');
const ohneBau = fs.existsSync(path.join(DIST, 'index.html')) ? false : 'web/dist fehlt – erst „npm run build“ ausführen';
test('Gebaute Fassung: 3D als eigener Chunk bis 200 KB (gzip), nicht im Hauptpaket und nicht vorgeladen; Himmel als Datei', { skip: ohneBau }, () => {
  const namen = fs.readdirSync(path.join(DIST, 'assets'));
  const chunk = namen.filter((n) => /^Orbit3D-.*\.js$/.test(n));
  assert.equal(chunk.length, 1, 'genau ein 3D-Chunk');
  const gz = zlib.gzipSync(fs.readFileSync(path.join(DIST, 'assets', chunk[0]))).length;
  assert.ok(gz <= 200 * 1024, `3D-Chunk ${Math.round(gz / 1024)} KB gzip (Grenze 200)`);
  const html = lies(path.join(DIST, 'index.html'));
  assert.ok(!html.includes(chunk[0]), 'die Hülle lädt den 3D-Chunk nicht vor');
  const haupt = [...html.matchAll(/src="\/assets\/([^"]+\.js)"/g)].map((m) => m[1]);
  assert.equal(haupt.length, 1);
  const hauptText = lies(path.join(DIST, 'assets', haupt[0]));
  for (const marke of ['WebGLRenderer', 'MeshPhysicalMaterial', 'gl_FragColor', 'PMREMGenerator']) assert.ok(!hauptText.includes(marke), 'three.js im Hauptpaket: ' + marke);
  const chunkText = lies(path.join(DIST, 'assets', chunk[0]));
  assert.ok(chunkText.includes('gl_FragColor'), 'die Szene liegt im Chunk');
  for (const n of namen.filter((x) => x.endsWith('.js'))) assert.ok(!/\.__orbit\s*=/.test(lies(path.join(DIST, 'assets', n))), n + ': Zugang zur Szene im ausgelieferten Paket');
  assert.ok(!/searchParams|[`'"]adapt[`'"]|[`'"]tier[`'"]\)/.test(chunkText), 'Prüfschalter (Stufe, Automatik) im ausgelieferten 3D-Chunk');
  assert.ok(zlib.gzipSync(Buffer.from(hauptText)).length <= 130 * 1024, 'Hauptpaket bleibt klein');
  assert.ok(namen.some((n) => /^himmel-dunkel-.*\.webp$/.test(n)) && namen.some((n) => /^himmel-hell-.*\.webp$/.test(n)), 'Himmel-Standbilder liegen als Dateien bei');
  const css = lies(path.join(DIST, 'assets', namen.find((n) => n.endsWith('.css'))));
  assert.ok(!/url\(["']?data:image\/webp/.test(css), 'Himmel nicht als data:-Adresse im CSS');
  assert.match(css, /prefers-reduced-motion/);
});

// ───────────────────────── Identitäten aus der Konfiguration ─────────────────────────

test('Identität: Standard-Satz je Rolle, Reserve der Reihe nach für unbekannte Agenten, immer gleich für dieselbe Liste', () => {
  const agenten = [{ id: 'hq', name: 'Zentrale', rolle: 'Hauptagent' }, { id: 'texter' }, { id: 'coder', name: 'Coder' }, { id: 'pruefer' }, { id: 'dritter' }, { id: 'hq' }];
  const m = I.identitaetenAus(IDENT, agenten);
  assert.deepEqual([...m.keys()], ['hq', 'texter', 'coder', 'pruefer', 'dritter']);
  assert.equal(m.get('hq').form, 'kreisel'); assert.equal(m.get('hq').name, 'Zentrale'); assert.equal(m.get('coder').form, 'kubus');
  assert.equal(m.get('texter').form, IDENT.reserve[0].form); assert.equal(m.get('pruefer').form, IDENT.reserve[1].form); assert.equal(m.get('dritter').form, IDENT.reserve[0].form);
  assert.equal(m.get('texter').name, 'texter');
  assert.deepEqual(I.identitaetenAus(IDENT, agenten), m, 'gleiche Eingabe, gleiches Ergebnis');
  for (const i of m.values()) { assert.equal(i.farbe.length, 3); for (const c of i.farbe) assert.match(c, /^#[0-9a-f]{6}$/); assert.ok(i.glyphe.length > 5); }
  // Der Standard-Satz nennt keinen Mandanten und ist vollständig
  assert.equal(IDENT.mandant, undefined);
  for (const r of [...Object.values(IDENT.rollen), ...IDENT.reserve]) { assert.ok(IDENT.formen.includes(r.form)); assert.ok(IDENT.bewegungen.includes(r.bewegung.art)); assert.equal(r.farbe.length, 3, 'Standard-Satz nennt je Rolle [dunkel, hell, Körper]'); assert.deepEqual(I.farbSatz(r.farbe), r.farbe); }
});

test('Identität: Farben je Mandant aus der Konfiguration; Ungültiges fällt auf den Standard zurück', () => {
  const std = I.identitaetenAus(IDENT, [{ id: 'coder' }]).get('coder').farbe;
  const m = I.identitaetenAus(IDENT, [{ id: 'coder', farbe: ['#112233', '#AABBCC'] }, { id: 'neu', farbe: ['#010203', '#040506'] }, { id: 'designer', farbe: ['rot', '#040506'] }, { id: 'hq', farbe: ['#111111'] }, { id: 'librarian', farbe: 'url(x)' }]);
  assert.deepEqual(m.get('coder').farbe, ['#112233', '#aabbcc', '#aabbcc'], 'ohne Körperton (Index 2) gilt der helle Ton (Index 1)'); assert.notDeepEqual(m.get('coder').farbe, std);
  assert.deepEqual(m.get('neu').farbe, ['#010203', '#040506', '#040506'], 'auch ein unbekannter Agent bekommt die Farbe seines Mandanten');
  assert.deepEqual(m.get('designer').farbe, IDENT.rollen.designer.farbe); assert.deepEqual(m.get('hq').farbe, IDENT.rollen.hq.farbe); assert.deepEqual(m.get('librarian').farbe, IDENT.rollen.librarian.farbe);
  // Kaputte Konfiguration: gültige, neutrale Identität statt Absturz; nichts Fremdes gelangt als Pfad oder Farbe ins DOM
  const k = I.identitaetenAus({ rollen: { x: { form: 'riesig', form2d: 'stern', glyphe: '"><script>', farbe: ['javascript:1', 'x'], bewegung: { art: 'rasen', tempo: 99 } } } }, [{ id: 'x' }, { id: 'y' }]);
  assert.deepEqual([k.get('x').form, k.get('x').form2d, k.get('x').bewegung], ['kapsel', 'tropfen', { art: 'ruhig', tempo: 1 }]);
  assert.match(k.get('x').glyphe, /^[MmLlHhVvCcSsQqTtAaZz0-9 .,-]+$/); assert.match(k.get('x').farbe[0], /^#[0-9a-f]{6}$/);
  assert.equal(k.get('y').form, 'kapsel'); assert.equal(I.identitaetenAus({}, []).size, 0);
  assert.equal(I.notfallIdentitaet('z').id, 'z');
});

test('Identität: der Server reicht agenten[].farbe aus der Konfiguration des Mandanten durch (nur zwei oder drei gültige Farben)', async () => {
  const c = testConfig(f.heim, null, { agenten: [{ id: 'hq', name: 'HQ', farbe: ['#A1B2C3', '#0a0b0c'] }, { id: 'coder', farbe: ['#fff', '#000000'] }, { id: 'designer', farbe: '#112233' }, { id: 'x', farbe: ['#112233', '#445566', '#778899', '#aabbcc'] }, { id: 'y', farbe: ['#112233', 'expression(1)'] }, { id: 'z', farbe: ['#112233', '#445566', '#7788AA'] }, { id: 'w', farbe: ['#112233', '#445566', 'url(x)'] }] });
  assert.deepEqual(c.agenten.map((x) => x.farbe), [['#a1b2c3', '#0a0b0c'], undefined, undefined, undefined, undefined, ['#112233', '#445566', '#7788aa'], undefined]);
  assert.deepEqual(Object.keys(c.agenten[1]).sort(), ['id', 'kuerzel', 'name', 'rolle'], 'ohne gültige Farbe bleibt der Agent, wie er war');
  // bis in die API: eigene Instanz mit einer Farbe für einen Agenten
  const standard = testConfig(f.heim, null).agenten;
  const b = await starteApp(testConfig(f.heim, null, { zustand: path.join(f.heim, '.local/share/agentic-os/farbe'), agenten: standard.map((x) => (x.id === 'coder' ? { ...x, farbe: ['#123456', '#654321'] } : x)) }));
  try {
    const k = (await b.hole('/api/kern', { als: (await b.richteEin()).cookie })).json;
    assert.deepEqual(k.agenten.find((l) => l.agent.id === 'coder').agent.farbe, ['#123456', '#654321']);
    assert.equal(k.agenten.find((l) => l.agent.id === 'hq').agent.farbe, undefined);
    assert.deepEqual(I.identitaetenAus(IDENT, k.agenten.map((l) => l.agent)).get('coder').farbe, ['#123456', '#654321', '#654321']);
  } finally { await b.stopp(); }
  assert.deepEqual(kern.agenten.map((l) => l.agent.farbe), [undefined, undefined, undefined, undefined, undefined], 'ohne Angabe ändert sich an der API nichts');
});

test('Farbkonfiguration D1i: Körperton (Index 2) je Rolle und je Mandant, Rückfall auf Index 1, nur geprüfte Farben als CSS-Variablen', () => {
  // Standard-Satz: Werte der Freigabe D1i (Designer Orchidee, Coder Kobalt, Researcher Smaragd, Librarian Honiggold, HQ kühles Blau)
  const std = I.identitaetenAus(IDENT, ['hq', 'designer', 'coder', 'researcher', 'librarian'].map((id) => ({ id })));
  assert.deepEqual([...std.values()].map((i) => i.farbe[2]), ['#2c3c6e', '#e03bc3', '#2f6bff', '#08a984', '#f5b320']);
  // Dunkel (Index 0) und der Textton für Hell (Index 1) sind die freigegebenen Werte aus D1g
  assert.deepEqual([...std.values()].map((i) => i.farbe.slice(0, 2)), [['#dfe8f5', '#3b4a66'], ['#e08bd6', '#9a2f8c'], ['#5b9bff', '#1f55c7'], ['#2fd0a8', '#0b7a60'], ['#f0d79a', '#8a5d0e']]);
  // Mandant: drei Farben ersetzen alle drei; zwei Farben ersetzen dunkel und hell, der Körper folgt dem hellen Ton (nicht dem Standard-Körperton)
  const m = I.identitaetenAus(IDENT, [{ id: 'coder', farbe: ['#111111', '#222222', '#3344FF'] }, { id: 'designer', farbe: ['#111111', '#222222'] }, { id: 'neu', farbe: ['#111111', '#222222', '#333333', '#444444'] }, { id: 'hq', farbe: ['#111111', '#222222', 'red'] }]);
  assert.deepEqual(m.get('coder').farbe, ['#111111', '#222222', '#3344ff']);
  assert.deepEqual(m.get('designer').farbe, ['#111111', '#222222', '#222222']);
  assert.deepEqual(m.get('neu').farbe, IDENT.reserve[0].farbe, 'vier Farben sind ungültig: Reserve aus dem Standard-Satz');
  assert.deepEqual(m.get('hq').farbe, IDENT.rollen.hq.farbe, 'ein ungültiger Körperton verwirft die ganze Angabe');
  // Standard-Satz eines neuen Mandats ohne Körperton: Index 1 gilt
  const alt = I.identitaetenAus({ rollen: { a: { form: 'kubus', farbe: ['#aaaaaa', '#333333'] } }, reserve: [{ form: 'kapsel', farbe: ['#bbbbbb', '#444444'] }] }, [{ id: 'a' }, { id: 'b' }]);
  assert.deepEqual([alt.get('a').farbe, alt.get('b').farbe], [['#aaaaaa', '#333333', '#333333'], ['#bbbbbb', '#444444', '#444444']]);
  assert.equal(I.farbSatz(['#aaaaaa']), null); assert.equal(I.farbSatz('#aaaaaa'), null); assert.equal(I.farbSatz(['#aaaaaa', 'var(--x)', '#bbbbbb']), null); assert.equal(I.farbSatz(null), null);
  // Ins DOM gelangen genau drei Variablen, jede eine geprüfte Farbe
  for (const i of [...std.values(), ...m.values(), I.notfallIdentitaet('x')]) {
    const v = I.idVariablen(i);
    assert.deepEqual(Object.keys(v), ['--id-d', '--id-h', '--id-k']); assert.deepEqual(Object.values(v), i.farbe);
    for (const w of Object.values(v)) assert.match(w, /^#[0-9a-f]{6}$/);
  }
  // Die Flächen, die den Körperton tragen, bekommen die Variablen am Element: Urheber-Marke (Agent); D1j: 2D-Scheibe, Kopf von Blatt
  // und Fokus-Ebene sowie die Fokus-Ebene selbst in der Farbe des Projekts
  assert.match(lies(path.join(WEB, 'src/orbit/Stage.tsx')), /className=\{`orb orb--projekt[\s\S]*?style=\{projVariablen\(l\) as CSSProperties\}/);
  assert.match(lies(path.join(WEB, 'src/components/ProjektSheet.tsx')), /className=\{`orb-mini orb-mini--\$\{l\.zustand\}\$\{l\.laeuft \? ' orb-mini--laeuft' : ''\}`\} style=\{projVariablen\(l\) as CSSProperties\}/);
  assert.match(lies(path.join(WEB, 'src/components/FokusKarte.tsx')), /className=\{`fokus fokus--projekt idc\$\{stufe === 'voll' \? ' is-voll' : ''\}\$\{zu \? ' is-zu' : ''\}`\} style=\{projVariablen\(l\) as CSSProperties\}/);
  assert.match(lies(path.join(WEB, 'src/components/AgentGlyph.tsx')), /idStyle = \(i: Identitaet\) => idVariablen\(i\) as CSSProperties/);
  // Die 3D-Körper lesen den Körperton aus der Identität (nicht aus einer eigenen Tabelle)
  const ag = lies(path.join(WEB, 'src/orbit/orbit3d/agenten.ts'));
  assert.match(ag, /new Color\(idt\.farbe\[2\]\)/); assert.ok(!/#[0-9a-f]{6}\b/i.test(ag.replace(/'#(000|fff)'/g, '')), 'keine festen Agentenfarben in den Körpern');
});

// ───────────────────────── Helle Fassung nur als Token-Schicht (Stand D1i) ─────────────────────────

const stil = (n) => lies(path.join(WEB, 'src/styles', n)).replace(/\/\*[\s\S]*?\*\//g, '');
/** Zerlegt CSS in Regeln: { bedingungen: ['@media …', '@supports …'], selektor, werte: { eigenschaft: wert } }. Reicht für die Stildateien des Cockpits (keine Verschachtelung von Regeln). */
function cssRegeln(css) {
  const out = []; const bed = []; let i = 0; let kopf = '';
  while (i < css.length) {
    const z = css[i];
    if (z === '{') {
      const k = kopf.trim(); kopf = '';
      if (k.startsWith('@media') || k.startsWith('@supports')) { bed.push(k.replace(/\s+/g, ' ')); i++; continue; }
      let tiefe = 1, j = i + 1; while (j < css.length && tiefe) { if (css[j] === '{') tiefe++; else if (css[j] === '}') tiefe--; j++; }
      const rumpf = css.slice(i + 1, j - 1); const werte = {};
      if (!k.startsWith('@')) for (const d of rumpf.split(';')) { const t = d.indexOf(':'); if (t > 0) werte[d.slice(0, t).trim()] = d.slice(t + 1).trim().replace(/\s+/g, ' '); }
      out.push({ bedingungen: [...bed], selektor: k.replace(/\s+/g, ' '), werte }); i = j; continue;
    }
    if (z === '}') { bed.pop(); kopf = ''; i++; continue; }
    kopf += z; i++;
  }
  return out;
}
/** Selektorliste einer Regel, `:is(a, b)` aufgelöst, ohne den Vorsatz aus :root (nur für Listen der Form `:root… :is(…)` oder `a, b`) */
function ziele(selektor) {
  const teile = []; let tiefe = 0, akt = '';
  for (const z of selektor) { if (z === '(') tiefe++; if (z === ')') tiefe--; if (z === ',' && !tiefe) { teile.push(akt); akt = ''; } else akt += z; }
  teile.push(akt);
  return teile.flatMap((t) => { const m = /^\s*(?::root)+ :is\((.*)\)\s*$/.exec(t); return m ? m[1].split(',') : [t.replace(/^\s*(?::root)+ /, '')]; }).map((t) => t.trim()).filter(Boolean);
}
const wurzeln = (selektor) => Math.max(...selektor.split(',').map((t) => (t.match(/:root/g) || []).length));

test('Hell (D1i) steht nur in der Token-Schicht: 3D-Werte in stimmung.ts, DOM-Werte in stimmung-hell.css, Umschaltung vorhanden', () => {
  // 3D: beide Stimmungen haben dieselben Felder (nur Werte unterscheiden sich)
  const form = (v) => (Array.isArray(v) ? `[${v.length}]` : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, form(v[k])])) : typeof v);
  assert.deepEqual(form(STIMMUNG.hell), form(STIMMUNG.dunkel));
  assert.notDeepEqual(STIMMUNG.hell, STIMMUNG.dunkel);
  // Freigegebene dunkle Werte (D1g) stehen unverändert da: Himmel, Lichter, Nachbearbeitung, Mantel, Kern, Boden, Punkte
  const D = STIMMUNG.dunkel, H = STIMMUNG.hell;
  assert.deepEqual(D.himmel.top, [0.0022, 0.0038, 0.0095]); assert.deepEqual(D.koerper.body.c, [0.038, 0.048, 0.070]);
  assert.deepEqual([D.licht.key, D.licht.rim, D.nach.bloomT, D.koerper.body.ro], [0.03, 0.015, 1.7, 0.27]);
  assert.deepEqual([D.himmel.gradK, D.himmel.beamK, D.himmel.hoch.anteil, D.himmel.hoch.schleier, D.himmel.hoch.band], [0, 0, 0, 0, 0], 'Dunkel: kein Verlauf, keine Lichtbänder, kein Hochformat-Anteil');
  assert.deepEqual([D.kern.c, D.kern.met, D.kern.innen.k, D.kern.rand.k, D.kern.hof.anteil, D.kern.hof.k, D.kern.hof.atem, D.kern.hof.groesse], [[0.012, 0.014, 0.024], 0.85, 0, 0, 0, 0.07, 0.03, 3.0], 'Dunkel: Kern bleibt die schwarze Perle aus D1g');
  assert.deepEqual([D.sterne, D.funkel, D.boden, D.mantel], [1, { deckkraft: 1, groesse: 1 }, { schatten: [0.1, 0.12, 0.17], ton: 0, tonK: 0, lichtfleck: 0 }, { staerke: 0.95, potenz: 3.4, weiss: 0.5, faktor: 1.15 }]);
  // D1i Dunkel: getöntes Nachtglas (Werte der Freigabe), unter der Neon-Grenze
  assert.deepEqual([D.koerper.body.ton, D.koerper.body.innen, D.koerper.body.kante, D.koerper.body.met], [0.22, 0.22, 0.66, 0.60]);
  assert.deepEqual([D.koerper.trim.ton, D.koerper.trim.innen, D.koerper.trim.kante, D.koerper.trim.met], [0.16, 0, 0.50, 1]);
  for (const k of ['body', 'trim']) { assert.ok(D.koerper[k].ton < 0.30 && D.koerper[k].innen < 0.30, 'Neon-Grenze'); assert.deepEqual([H.koerper[k].innen, H.koerper[k].kante], [0, 0], 'Hell liest Innenleuchten und farbige Kante nie'); }
  // D1h/D1i Hell: Tageslicht, Kern als Perle mit Innenlicht in HQ-Blau, Hochformat unten Perlmutt-Flieder
  assert.deepEqual([H.himmel.warm, H.himmel.hoch.warm, H.himmel.hoch.schleier, H.himmel.hoch.band], [[0.97, 0.64, 0.46], [0.84, 0.84, 0.97], 0.55, 0.4]);
  assert.deepEqual([H.kern.c, H.kern.innen, H.kern.rand, H.kern.hof], [[0.06, 0.14, 0.62], { c: [0.62, 0.76, 1.0], k: 1.0, sockel: 0.10, potenz: 1.8 }, { c: [0.90, 0.92, 1.0], k: 0.5, potenz: 3.5 }, { c: [0.22, 0.40, 1.0], anteil: 0.85, k: 0.9, atem: 0.06, groesse: 6.5 }]);
  assert.deepEqual([H.koerper.body.ton, H.koerper.body.met, H.koerper.trim.ton, H.koerper.trim.tonWeiss, H.einlage.weiss], [0.70, 0, 0.95, 0.6, 0.74]);
  // Szene, Himmel und Körper tragen keine eigenen Farbwerte je Stimmung
  const sz = lies(path.join(WEB, 'src/orbit/orbit3d/scene.ts')); const hi = lies(path.join(WEB, 'src/orbit/orbit3d/sky.ts')); const ag = lies(path.join(WEB, 'src/orbit/orbit3d/agenten.ts'));
  assert.match(sz, /const SD = STIMMUNG\.dunkel, SH = STIMMUNG\.hell;/);
  assert.match(hi, /SKY_HELL: SkyMood = STIMMUNG\.hell\.himmel/); assert.match(ag, /STIMMUNG\.hell\.koerper\[k\]/);
  assert.ok(!/cH: \[\d|SKY_HELL: SkyMood = \{|const (MOOD|FAMH|FAMD) = \{\s*\w+: \[?[\d.]/.test(sz + hi + ag), 'Farb- und Stimmungswerte stehen nicht in Szene, Himmel oder Körpern');
  assert.ok(!/__orbit|famd|famh/.test(ag + hi), 'kein Prüfzugang aus dem Entwurf in Körpern und Himmel');
  // Das Standbild des dunklen Himmels ist das aus D1g (byte-gleich)
  const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(WEB, 'src/assets', f))).digest('hex');
  assert.equal(sha('himmel-dunkel.webp'), 'f32c5b3a1907c136678e68af7b7c3262983e2e138f756cab546d30d08888c205');
  assert.ok(fs.statSync(path.join(WEB, 'src/assets/himmel-hell-hoch.webp')).size < 8 * 1024 && fs.statSync(path.join(WEB, 'src/assets/himmel-hell.webp')).size < 8 * 1024, 'helle Standbilder bleiben klein');
  // DOM: die Dateien des Orbits (v5 bis v7, Glas, Einbau) enthalten keine hellen Werte
  for (const n of ['v5.css', 'v6.css', 'v7.css', 'glas.css', 'orbit-einbau.css']) {
    for (const m of stil(n).matchAll(/[^{}]*data-theme='(?:hell|system)'[^{]*\{([^}]*)\}/g)) assert.ok(/^\s*(--idc: var\(--id-h\);|color: var\(--o3core-ink\);|text-shadow: none;)\s*$/.test(m[1]), `${n}: heller Wert außerhalb der Token-Schicht: ${m[0].trim().slice(0, 90)}`);
  }
  assert.ok(!/data-theme|prefers-color-scheme/.test(stil('glas.css')), 'glas.css kennt keine Stimmung: nur Tokens');
  // Teil 1 der Token-Schicht: ein Block mit Tokens, derselbe für „Wie das Gerät“
  // D1j hängt einen eigenen Abschnitt „Teil 2 (D1j)“ an (Projekte im Orbit); die D1i-Prüfung unten gilt dem Teil davor
  const [hellD1i, hellD1j] = lies(path.join(WEB, 'src/styles/stimmung-hell.css')).split('/* ===== Teil 2 (D1j)');
  const hell = hellD1i.replace(/\/\*[\s\S]*?\*\//g, '');
  const bloecke = [...hell.matchAll(/:root\[data-theme='(hell|system)'\]\s*\{([^}]*)\}/g)];
  assert.deepEqual(bloecke.map((m) => m[1]), ['hell', 'system']);
  const werte = (t) => t.split(';').map((x) => x.trim()).filter(Boolean).sort();
  assert.deepEqual(werte(bloecke[1][2]), werte(bloecke[0][2]), '„Wie das Gerät“ nutzt dieselben Werte');
  assert.ok(werte(bloecke[0][2]).every((x) => x.startsWith('--')), 'nur Tokens, keine Regeln');
  for (const t of ['--stage-bg', '--stage-bg-hoch', '--ink', '--glass', '--scrim', '--o3core-ink', '--fokus-schatten', '--panel-glanz', '--k-commit', '--o3-dim', '--id-fuell', '--lg-fill', '--lg-solid', '--lg-scrim']) assert.ok(bloecke[0][2].includes(t + ':'), 'Token fehlt: ' + t);
  assert.match(bloecke[0][2], /--stage-bg-hoch: url\('\.\.\/assets\/himmel-hell-hoch\.webp'\)/); assert.ok(!/#f6c8ae|#f7d6c2/.test(/--stage-bg-hoch:[^;]*/.exec(bloecke[0][2])[0]), 'Hochformat: kein Pfirsich im Rückfall-Verlauf');
  // Teil 2: wenige Bausteine, deren helle Werte an der Farbe des einzelnen Agenten hängen. Nur Fläche und Schatten, nur diese Bausteine, nur unter der Hell-Bedingung
  const bausteine = cssRegeln(hell).filter((r) => !/^:root\[data-theme='(hell|system)'\]$/.test(r.selektor));
  assert.ok(bausteine.length >= 6 && bausteine.length <= 12, 'Bausteine: ' + bausteine.length);
  for (const r of bausteine) {
    assert.deepEqual(r.bedingungen, [], r.selektor);
    for (const t of r.selektor.split(',')) assert.match(t.trim(), /^:root\[data-theme='hell'\] (\.orb__disc|\.orb-mini|\.stage--dringend \.core|\.core|\.core--ruhig|\.core__glow|\.amark)( \.amark)?(::before)?$/, 'Baustein außerhalb der Liste: ' + t);
    assert.ok(Object.keys(r.werte).every((e) => e === 'background' || e === 'box-shadow'), r.selektor + ': nur Fläche und Schatten');
  }
  // Teil 2 (D1j): Projekt-Marke und Projekt-Bausteine, nur unter der Hell-Bedingung, nur Farbe, Fläche, Schatten und --idc
  assert.ok(hellD1j, 'Abschnitt „Teil 2 (D1j)“ fehlt');
  const d1j = cssRegeln(('/*' + hellD1j).replace(/\/\*[\s\S]*?\*\//g, ''));
  assert.ok(d1j.some((r) => /\.pmark/.test(r.selektor)), 'helle Projekt-Marke');
  for (const r of d1j) {
    assert.deepEqual(r.bedingungen, [], r.selektor);
    for (const t of r.selektor.split(',')) assert.match(t.trim(), /^:root\[data-theme='hell'\] \S/, 'D1j-Baustein ohne Hell-Bedingung: ' + t);
    assert.ok(Object.keys(r.werte).every((e) => ['color', 'background', 'box-shadow', '--idc'].includes(e)), r.selektor + ': nur Farbe, Fläche, Schatten, --idc');
  }
  // Das Hochformat-Standbild wird nur dort benutzt, wo eine Stimmung eines nennt (Dunkel: keins, also der bisherige Grund)
  const hoch = cssRegeln(stil('glas.css')).find((r) => r.selektor === '.buehne');
  assert.deepEqual([hoch.bedingungen, hoch.werte], [['@media (max-aspect-ratio: 4/5)'], { background: 'var(--stage-bg-hoch, var(--stage-bg))' }]);
  assert.ok(!/--stage-bg-hoch\s*:/.test(stil('glas.css') + stil('v7.css') + stil('tokens.css')), 'Dunkel nennt kein Hochformat-Bild');
  const index = lies(path.join(WEB, 'src/styles/index.css'));
  assert.ok(index.indexOf("'./stimmung-hell.css'") > index.indexOf("'./glas.css'") && index.indexOf("'./glas.css'") > index.indexOf("'./v7.css'"), 'Glas lädt nach v7, die Token-Schicht danach');
  assert.ok(index.indexOf("'./orbit-einbau.css'") > index.indexOf("'./stimmung-hell.css'"), 'Ergänzungen des Cockpits (Suchtreffer-Ring) laden zuletzt');
  // Umschaltung: data-theme am <html>, die Bühne bekommt die Stimmung über die Schnittstelle
  assert.match(lies(path.join(WEB, 'src/app/theme.ts')), /dataset\.theme = eff/);
  assert.match(lies(path.join(WEB, 'src/app/theme.ts')), /eff === 'hell' \? '#E9E4EE' : '#05070C'/, 'Farbe der Browserleiste folgt dem hellen Grund (D1h)');
  assert.match(lies(path.join(WEB, 'src/orbit/orbit3d/Orbit3D.tsx')), /applyTokens\(readTokens\(stimmung\)\)/);
  assert.match(lies(path.join(WEB, 'src/orbit/OrbitSlot.tsx')), /stimmung \}/);
});

// ───────────────────────── Liquid Glass (D1i): Tokens, Unschärfe-Budget, Fallbacks ─────────────────────────

const GLAS = cssRegeln(stil('glas.css'));
const tokensAus = (rumpf) => Object.fromEntries(Object.entries(rumpf).filter(([k]) => k.startsWith('--lg-')));
const LG_DUNKEL = tokensAus(GLAS.find((r) => r.selektor === ':root' && !r.bedingungen.length).werte);
const LG_HELL = tokensAus(cssRegeln(stil('stimmung-hell.css')).find((r) => r.selektor === ":root[data-theme='hell']").werte);
/** Alpha der Grundfarbe einer Füllung (letzte Schicht): rgba(…, a) → a, #rrggbb → 1 */
const grundAlpha = (wert) => { const letzte = wert.split(/,\s*(?![^()]*\))/).at(-1).trim(); if (/^#[0-9a-f]{6}$/i.test(letzte)) return 1; const m = /^rgba\(\s*\d+,\s*\d+,\s*\d+,\s*([\d.]+)\s*\)$/.exec(letzte); assert.ok(m, 'Grundfarbe nicht lesbar: ' + letzte); return Number(m[1]); };
const IST_FALLBACK = (r) => r.bedingungen.some((b) => /^@supports not|prefers-reduced-transparency/.test(b));

test('Glas D1i: ein Satz Tokens je Stimmung, Füllungen dicht genug für Text, Regeln lesen nur Tokens', () => {
  const namen = ['--lg-drop', '--lg-drop-s', '--lg-fill', '--lg-fill-hi', '--lg-fill-m', '--lg-fill-s', '--lg-fill-top', '--lg-filter', '--lg-filter-s', '--lg-line', '--lg-scrim', '--lg-sel', '--lg-solid', '--lg-spec', '--lg-spec-s'];
  assert.deepEqual(Object.keys(LG_DUNKEL).sort(), namen); assert.deepEqual(Object.keys(LG_HELL).sort(), namen, 'Hell nennt dieselben Tokens');
  for (const k of namen) assert.notEqual(LG_HELL[k], LG_DUNKEL[k], k + ': Hell hat einen eigenen Wert');
  // Jedes benutzte Glas-Token ist erklärt
  const benutzt = new Set([...stil('glas.css').matchAll(/var\((--lg-[a-z-]+)/g)].map((m) => m[1]));
  for (const k of benutzt) assert.ok(namen.includes(k), 'unbekanntes Token ' + k);
  for (const k of namen) assert.ok(benutzt.has(k), 'Token ohne Verwendung: ' + k);
  // Lesbarkeit vor Optik (SPEC 5.6): keine Füllung unter .44; Textebenen dichter; über anderem Glas am dichtesten (.88); Handy-Kapseln ohne Unschärfe dicht (.80)
  for (const [name, T] of [['dunkel', LG_DUNKEL], ['hell', LG_HELL]]) {
    const a = Object.fromEntries(['--lg-fill', '--lg-fill-s', '--lg-fill-hi', '--lg-fill-m', '--lg-fill-top', '--lg-solid'].map((k) => [k, grundAlpha(T[k])]));
    for (const [k, v] of Object.entries(a)) assert.ok(v >= 0.44, `${name} ${k}: Alpha ${v}`);
    assert.ok(a['--lg-fill'] < a['--lg-fill-hi'] && a['--lg-fill-hi'] < a['--lg-fill-top'], name + ': Füllung < Textebene < über Glas');
    assert.deepEqual([a['--lg-fill-top'], a['--lg-fill-m'], a['--lg-solid']], [0.88, 0.80, 1], name);
    assert.match(T['--lg-filter'], /^blur\(26px\) saturate\([\d.]+\) brightness\([\d.]+\)$/); assert.match(T['--lg-filter-s'], /^blur\(14px\) /);
    assert.equal((T['--lg-spec'].match(/inset/g) || []).length, 5, name + ': Lichtsichel, Haarlinie, Randleuchten, Innenlicht'); assert.ok(!/inset/.test(T['--lg-drop']));
  }
  // Regeln: keine festen Glasfarben neben den Tokens (Durchsicht, Füllung, Kante, Tiefe nur über var(--lg-…))
  for (const r of GLAS.filter((x) => /^(:root){3,4} /.test(x.selektor))) {
    for (const e of ['background', 'backdrop-filter', '-webkit-backdrop-filter', 'border-color']) if (r.werte[e] && r.werte[e] !== 'none') assert.match(r.werte[e], /^(var\(--(lg-[a-z-]+|line-strong|k)\)|color-mix\(in srgb, var\(--s-[a-z]+\) \d+%, transparent\))$/, `${r.selektor.slice(0, 60)} ${e}: ${r.werte[e]}`);
  }
  // Das Glas bringt keine Bewegung mit
  assert.ok(!/animation|transition|@keyframes/.test(stil('glas.css')), 'keine neue Animation');
  assert.ok(!/url\(|filter: url|feDisplacement/.test(stil('glas.css')), 'keine Bilder, kein SVG-Filter');
});

test('Glas D1i: Unschärfe nur auf wenigen Flächen; am Handy kleine Kapseln ohne backdrop-filter, dafür dichtere Füllung', () => {
  const mit = GLAS.filter((r) => !IST_FALLBACK(r) && r.werte['backdrop-filter'] && r.werte['backdrop-filter'] !== 'none');
  for (const r of mit) assert.equal(r.werte['-webkit-backdrop-filter'], r.werte['backdrop-filter'], r.selektor.slice(0, 60) + ': Safari-Schreibweise fehlt');
  const gross = new Set(mit.filter((r) => r.werte['backdrop-filter'] === 'var(--lg-filter)').flatMap((r) => ziele(r.selektor)));
  const klein = new Set(mit.filter((r) => r.werte['backdrop-filter'] === 'var(--lg-filter-s)').flatMap((r) => ziele(r.selektor)));
  assert.deepEqual([...gross].sort(), ['.actionbar', '.auth__card', '.blatt', '.dock__next', '.dock__search', '.fokus', '.lay-next .hinweise .banner', '.nav', '.o3card', '.omini', '.pal__box', '.panel', '.sheet__panel', '.topbar__search']);
  assert.deepEqual([...klein].sort(), ['.dock__cmd', '.fokus__zu', '.hdl', '.kopf .sysbtn', '.mood', '.o3__btn', '.o3__hint', '.o3near__l', '.o3sat__lbl', '.o3tag__pill', '.toaster [data-sonner-toast]', '.topbar .sysbtn', '.zurueck']);
  // Ebenen und Hinweise bekommen die Unschärfe erst am Desktop
  for (const r of mit.filter((x) => /\.panel$|\.banner$/.test(x.selektor))) assert.deepEqual(r.bedingungen, ['@media (min-width: 900px)']);
  // Handy / grober Zeiger: alles, was über der 3D-Szene schwebt und klein ist, verliert die Unschärfe
  const handy = GLAS.filter((r) => r.bedingungen.length === 1 && r.bedingungen[0] === '@media (max-width: 899.98px), (pointer: coarse)');
  assert.equal(handy.length, 1);
  assert.deepEqual([handy[0].werte['backdrop-filter'], handy[0].werte['-webkit-backdrop-filter'], handy[0].werte.background], ['none', 'none', 'var(--lg-fill-m)']);
  const ohne = ziele(handy[0].selektor);
  assert.deepEqual([...ohne].sort(), ['.dock__cmd', '.kopf .sysbtn', '.mood', '.o3__hint', '.o3near__l', '.o3sat__lbl', '.o3tag__pill', '.topbar .sysbtn', '.zurueck']);
  for (const z of ohne) assert.ok(klein.has(z), z + ' ist eine kleine Kapsel');
  // Die Handy-Regel muss die Gruppenregel schlagen: :is() übernimmt die Spezifität des stärksten Arguments (.kopf .sysbtn), deshalb ein :root mehr, und sie steht danach
  const gruppe = mit.find((r) => r.werte['backdrop-filter'] === 'var(--lg-filter-s)' && r.selektor.includes('.o3tag__pill'));
  assert.equal(wurzeln(handy[0].selektor), wurzeln(gruppe.selektor) + 1); assert.ok(GLAS.indexOf(handy[0]) > GLAS.indexOf(gruppe));
  // Am Handy bleiben damit höchstens diese großen Flächen mit Unschärfe (gleichzeitig sichtbar: höchstens vier, im Browser gezählt: docs/belege/orbit-d1i)
  const handyGross = [...gross, ...klein].filter((z) => !ohne.includes(z) && !['.panel', '.lay-next .hinweise .banner'].includes(z));
  assert.deepEqual(handyGross.sort(), ['.actionbar', '.auth__card', '.blatt', '.dock__next', '.dock__search', '.fokus', '.fokus__zu', '.hdl', '.nav', '.o3__btn', '.o3card', '.omini', '.pal__box', '.sheet__panel', '.toaster [data-sonner-toast]', '.topbar__search']);
  // D1j, Desktop: ab 6 Projekten tragen die Etiketten keine Unschärfe mehr (Budget 13: bei 20 Projekten waren es 23 Flächen), dichte Füllung wie am Handy
  const viele = GLAS.filter((r) => /\.o3--kapseln-dicht/.test(r.selektor));
  assert.equal(viele.length, 1); assert.deepEqual(viele[0].bedingungen, []);
  assert.deepEqual([viele[0].werte['backdrop-filter'], viele[0].werte['-webkit-backdrop-filter'], viele[0].werte.background], ['none', 'none', 'var(--lg-fill-m)']);
  assert.ok(wurzeln(viele[0].selektor) >= wurzeln(gruppe.selektor) && GLAS.indexOf(viele[0]) > GLAS.indexOf(gruppe), 'schlägt die Gruppenregel');
  assert.match(fs.readFileSync(path.join(REPO, 'web/src/orbit/orbit3d/Orbit3D.tsx'), 'utf8'), /lage\.length > KAPSELN_GLAS_MAX \? ' o3--kapseln-dicht'/);
  // Kein backdrop-filter auf Pseudoelementen (sähen nur den Inhalt des Glaskörpers)
  for (const r of mit) assert.ok(!/::(before|after)/.test(r.selektor), r.selektor);
});

test('Glas-Fallbacks D1i: ohne backdrop-filter und bei reduzierter Transparenz (auch mehr Kontrast, Datensparen) wird jede Glasfläche sattes, getöntes Glas', () => {
  // Alle Flächen, die irgendwo Durchsicht bekommen (jede Regel außerhalb der Fallbacks mit backdrop-filter ≠ none)
  const mit = GLAS.filter((r) => !IST_FALLBACK(r) && r.werte['backdrop-filter'] && r.werte['backdrop-filter'] !== 'none');
  const durchsichtig = [...new Set(mit.flatMap((r) => ziele(r.selektor)))].sort();
  assert.equal(durchsichtig.length, 27); // seit 14.11.2026 ohne die Kapsel „Lage und Inbox“ (am Handy ein Griff ohne Glasfläche)
  // Die satte Füllung ist in beiden Stimmungen deckend (Grundfarbe ohne Alpha) und getönt, mit derselben Lichtfläche darüber
  for (const [name, T, grund] of [['dunkel', LG_DUNKEL, '#0e1522'], ['hell', LG_HELL, '#f3eefa']]) {
    assert.match(T['--lg-solid'], /^linear-gradient\(158deg, .*\), #[0-9a-f]{6}$/, name); assert.ok(T['--lg-solid'].endsWith(grund), name + ': Grundton'); assert.equal(grundAlpha(T['--lg-solid']), 1);
  }
  // 1) Browser ohne backdrop-filter (beide Schreibweisen geprüft): satte Füllung
  const ohneBf = GLAS.filter((r) => r.bedingungen.length === 1 && r.bedingungen[0].startsWith('@supports'));
  assert.ok(ohneBf.length >= 1);
  for (const r of ohneBf) { assert.equal(r.bedingungen[0], '@supports not ((-webkit-backdrop-filter: blur(1px)) or (backdrop-filter: blur(1px)))'); assert.deepEqual(r.werte, { background: 'var(--lg-solid)' }, r.selektor.slice(0, 50)); }
  assert.deepEqual([...new Set(ohneBf.flatMap((r) => ziele(r.selektor)))].sort(), durchsichtig, 'ohne backdrop-filter: jede Fläche mit Durchsicht steht in der Regel');
  // 2) Einstellungen des Geräts: Transparenz reduzieren, mehr Kontrast, Datensparen: keine Durchsicht, satte Füllung
  const reduziert = GLAS.filter((r) => r.bedingungen.length === 1 && r.bedingungen[0].startsWith('@media') && /prefers-reduced-transparency/.test(r.bedingungen[0]));
  assert.ok(reduziert.length >= 1);
  for (const r of reduziert) {
    assert.equal(r.bedingungen[0], '@media (prefers-reduced-transparency: reduce), (prefers-contrast: more), (prefers-reduced-data: reduce)');
    assert.deepEqual(r.werte, { '-webkit-backdrop-filter': 'none', 'backdrop-filter': 'none', background: 'var(--lg-solid)' }, r.selektor.slice(0, 50));
  }
  assert.deepEqual([...new Set(reduziert.flatMap((r) => ziele(r.selektor)))].sort(), durchsichtig, 'reduzierte Transparenz: jede Fläche mit Durchsicht steht in der Regel');
  // Die Fallbacks gewinnen sicher: sie stehen nach allen Glasregeln und tragen mindestens so viele :root wie die stärkste Regel (Handy-Regel: vier)
  const staerkste = Math.max(...GLAS.filter((r) => !IST_FALLBACK(r) && (r.werte.background || r.werte['backdrop-filter'])).map((r) => wurzeln(r.selektor)));
  assert.equal(staerkste, 4);
  const letzteGlasregel = Math.max(...GLAS.map((r, i) => (!IST_FALLBACK(r) && /^(:root){3,4} /.test(r.selektor) && (r.werte.background || r.werte['backdrop-filter']) ? i : -1)));
  for (const r of [...ohneBf, ...reduziert]) {
    assert.ok(GLAS.indexOf(r) > letzteGlasregel, 'Fallback steht nach den Glasregeln');
    if (r.selektor.includes(':is(')) assert.equal(wurzeln(r.selektor), staerkste, 'Fallback so stark wie die Handy-Regel');
  }
  // Das Glas bleibt Glas: die Fallbacks nehmen nur Durchsicht und Füllung, nie Kante, Lichtsichel oder Tiefe
  for (const r of [...ohneBf, ...reduziert]) assert.ok(!('box-shadow' in r.werte) && !('border-color' in r.werte) && !('border' in r.werte));
  // Bewegung reduziert: das Glas hat keine Bewegung, also nichts abzuschalten (die Regel dafür bleibt in overlays.css)
  assert.ok(!/prefers-reduced-motion/.test(stil('glas.css')));
});

test('Gebaute Fassung D1i: Glas-Fallbacks und Tokens beider Stimmungen überleben die Verkleinerung; Hochformat-Himmel als eigene Datei', { skip: ohneBau }, () => {
  const namen = fs.readdirSync(path.join(DIST, 'assets'));
  const css = lies(path.join(DIST, 'assets', namen.find((n) => n.endsWith('.css'))));
  assert.ok(css.includes('@supports not ((-webkit-backdrop-filter:blur(1px)) or (backdrop-filter:blur(1px)))'), 'Regel für Browser ohne backdrop-filter');
  const m = /@media \(prefers-reduced-transparency:reduce\),\(prefers-contrast:more\),\(prefers-reduced-data:reduce\)\{([^}]*)\{([^}]*)\}/.exec(css);
  assert.ok(m, 'Regel für reduzierte Transparenz');
  assert.match(m[1], /^:root:root:root:root :is\(/); for (const z of ['.nav', '.pal__box', '.sheet__panel', '.fokus', '.blatt', '.o3tag__pill', '.hdl', '.mood']) assert.ok(m[1].includes(z), z);
  assert.match(m[2], /backdrop-filter:none/); assert.match(m[2], /-webkit-backdrop-filter:none/); assert.match(m[2], /background:var\(--lg-solid\)/);
  assert.ok((css.match(/-webkit-backdrop-filter:var\(--lg-filter\)/g) || []).length >= 2 && (css.match(/[^-]backdrop-filter:var\(--lg-filter\)/g) || []).length >= 2, 'beide Schreibweisen bleiben erhalten');
  assert.equal((css.match(/--lg-solid:/g) || []).length, 3, 'satte Füllung: dunkel, hell, „Wie das Gerät“');
  assert.match(css, /--lg-solid:[^;}]*#0e1522/); assert.match(css, /--lg-solid:[^;}]*#f3eefa/);
  // Himmel: drei Dateien, keine im CSS eingebettet; das Hochformat-Bild hängt nur an der Regel für Hochformat
  for (const n of ['himmel-dunkel', 'himmel-hell', 'himmel-hell-hoch']) assert.equal(namen.filter((x) => new RegExp(`^${n}-[A-Za-z0-9_-]{8}\\.webp$`).test(x)).length, 1, n);
  assert.match(css, /@media \(max-aspect-ratio:4\/5\)\{\.buehne\{background:var\(--stage-bg-hoch,var\(--stage-bg\)\)\}\}/);
  // 2D-Scheiben und Körperton: die Variable kommt vom Element, im CSS steht keine Agentenfarbe
  assert.match(css, /\.orb__disc,\.orb-mini\{background:radial-gradient\([^}]*var\(--id-k/);
  for (const f of ['#e03bc3', '#2f6bff', '#08a984', '#f5b320', '#2c3c6e']) assert.ok(!css.toLowerCase().includes(f), 'Agentenfarbe im CSS: ' + f);
  const haupt = lies(path.join(DIST, 'assets', namen.find((n) => /^index-.*\.js$/.test(n))));
  for (const f of ['#e03bc3', '#2f6bff', '#08a984', '#f5b320', '#2c3c6e']) assert.ok(haupt.includes(f), 'Körperton aus identitaeten.json im Paket: ' + f);
});

test('Agenten-Lage: offene Aufträge (D1k) zählen nie als „wartet auf deine Antwort“, Infos auch nicht', () => {
  const e = (id, art, x = {}) => ({ id, art, status: 'offen', von: { agent: 'designer' }, verlauf: [], ...x });
  const lage = S.agentenLage({ agenten: [{ id: 'designer', name: 'Designer' }], inbox: [e('f1', 'frage'), e('a1', 'auftrag'), e('a2', 'auftrag'), e('i1', 'info')], commits: {}, artefakte: [], skills: [] });
  assert.equal(lage[0].offen, 1);
  assert.equal(lage[0].detail, 'wartet auf deine Antwort');
  const nurAuftrag = S.agentenLage({ agenten: [{ id: 'designer', name: 'Designer' }], inbox: [e('a1', 'auftrag')], commits: {}, artefakte: [], skills: [] });
  assert.equal(nurAuftrag[0].offen, 0); assert.equal(nurAuftrag[0].zustand, 'bereit');
});
