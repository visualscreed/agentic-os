// Orbit im Cockpit: Abbildung Index → Orbit, Rückfall-Logik (2D statt 3D), Identitäten aus der Konfiguration, Token-Schicht der hellen Fassung
// und die Regel, dass nichts Gesperrtes (Finanzen, gesperrte Themen, Geheimnisse) in den Orbit-Daten landet.
// Die Logik der Oberfläche liegt dafür in reinen Modulen (web/src/data/orbit.ts, data/identitaet.ts, orbit/fallback.ts, orbit/orbit3d/stimmung.ts).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { REPO, aufraeumen, git, GEHEIM, MUSTER } from './hilfen.mjs';
import { baueHeim, testConfig, starteApp, starteHindsight } from './fixture.mjs';

const O = await import('../web/src/data/orbit.ts');
const I = await import('../web/src/data/identitaet.ts');
const F = await import('../web/src/orbit/fallback.ts');
const { STIMMUNG } = await import('../web/src/orbit/orbit3d/stimmung.ts');
const WEB = path.join(REPO, 'web');
const lies = (p) => fs.readFileSync(p, 'utf8');
const IDENT = JSON.parse(lies(path.join(WEB, 'src/config/identitaeten.json')));

const jetzt = Date.now();
const iso = (stunden) => new Date(jetzt - stunden * 3600000).toISOString();
const obj = (id, x = {}) => ({ id, art: 'commit', agent: 'coder', zeit: iso(2), alter: 2 / 24, titel: 'Titel ' + id, n: 1, projekt: 'alpha', ziel: '/projekte/alpha', ids: ['commit:' + id], ...x });

// ───────────────────────── Abbildung Index → Orbit ─────────────────────────

test('Abbildung: übernimmt genau die Felder der Schnittstelle, „neu“ heißt „seit dem letzten Besuch“ (E1)', () => {
  const seit = iso(24);
  const roh = [obj('a', { zeit: iso(2), alter: 2 / 24 }), obj('b', { zeit: iso(30), alter: 30 / 24, art: 'skill', status: 'geändert', ziel: '/skills/x', projekt: null, ids: ['skill:x'] }), obj('c', { zeit: iso(24), alter: 1 })];
  const o = O.szeneObjekte(roh, seit);
  assert.deepEqual(o.map((x) => [x.id, x.neu]), [['a', true], ['b', false], ['c', false]], 'genau zum Zeitpunkt des Besuchs ist nicht neu');
  for (const x of o) assert.deepEqual(Object.keys(x).filter((k) => k !== 'status').sort(), ['agent', 'alter', 'art', 'id', 'ids', 'n', 'neu', 'projekt', 'titel', 'zeit', 'ziel']);
  assert.equal(o[1].status, 'geändert'); assert.equal('status' in o[0], false);
  assert.deepEqual(O.szeneObjekte(roh, null).map((x) => x.neu), [false, false, false], 'ohne Besuchszeit ist nichts neu');
  assert.deepEqual(O.szeneObjekte(roh, 'kaputt').map((x) => x.neu), [false, false, false]);
  assert.notEqual(o[0], roh[0], 'neue Objekte, die Server-Daten bleiben unberührt');
  assert.deepEqual(O.szeneObjekte(undefined, seit), []); assert.deepEqual(O.szeneObjekte([], seit), []);
});

test('Abbildung: fügt nichts hinzu, verwirft Unbekanntes (Art, Agent, Adresse, Alter, Doppeltes, fremde Felder)', () => {
  const agenten = new Set(['hq', 'coder']);
  const roh = [
    obj('gut'),
    obj('gut'), // doppelte Kennung
    obj('art', { art: 'finanzen' }),
    obj('agent', { agent: 'fremd' }),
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
  const o = O.szeneObjekte(roh, iso(1), agenten);
  assert.deepEqual(o.map((x) => x.id), ['gut', 'felder']);
  const f = o[1];
  assert.equal('geheim' in f, false); assert.equal('pfad' in f, false);
  assert.equal(f.n, 1); assert.deepEqual(f.ids, ['commit:1']); assert.equal(f.projekt, null);
  assert.ok(o.length <= roh.length);
  for (const z of ['/artefakte/a1', '/projekte/alpha', '/skills/alpha%3Adeploy', '/artefakte', '/skills']) assert.equal(O.szeneObjekte([obj('z', { ziel: z })], null).length, 1, z);
});

test('Übersicht: höchstens vier neue Lichtpunkte je Agent, der Rest als Zähler; Fächer im Fokus neueste zuerst und gekürzt', () => {
  const liste = [];
  for (let i = 0; i < 7; i++) liste.push(obj('n' + i, { zeit: iso(1 + i), alter: (1 + i) / 24 }));
  for (let i = 0; i < 9; i++) liste.push(obj('a' + i, { zeit: iso(60 + i), alter: (60 + i) / 24, art: i % 2 ? 'bild' : 'commit' }));
  liste.push(obj('anderer', { agent: 'designer', zeit: iso(1), alter: 1 / 24 }));
  const o = O.szeneObjekte(liste.reverse(), iso(24));
  const u = O.uebersicht(o, 'coder');
  assert.equal(O.UEBERSICHT_MAX, 4);
  assert.deepEqual(u.sichtbar.map((x) => x.id), ['n0', 'n1', 'n2', 'n3'], 'die neuesten neuen');
  assert.equal(u.gesamt, 16); assert.equal(u.rest, 12);
  assert.deepEqual(O.uebersicht(o, 'niemand'), { sichtbar: [], rest: 0, gesamt: 0 });
  assert.deepEqual(O.fokusObjekte(o, null, null), []);
  const fan = O.fokusObjekte(o, 'coder', null, O.FAECHER_MAX);
  assert.equal(fan.length, 12); assert.equal(fan[0].id, 'n0');
  assert.ok(fan.every((x, i) => i === 0 || fan[i - 1].alter <= x.alter), 'nach Alter sortiert');
  assert.deepEqual(O.fokusObjekte(o, 'coder', new Set(['bild'])).map((x) => x.art).filter((a) => a !== 'bild'), [], 'Art-Filter gilt');
  assert.equal(O.fokusObjekte(o, 'coder', null).length, 16, 'die Liste zeigt alle');
});

test('Inbox im Orbit: überfällige Fragen je Agent; Suche lässt Agenten aufleuchten und führt „Im Orbit zeigen“ zum richtigen Ziel', () => {
  const e = (agent, x = {}) => ({ von: { agent }, status: 'offen', art: 'frage', frist: iso(2), ...x });
  const u = O.ueberfaelligeAgenten([e('designer'), e('coder', { frist: iso(-5) }), e('hq', { art: 'info' }), e('researcher', { status: 'beantwortet' }), e('librarian', { frist: null }), e('x', { frist: 'kaputt' })], jetzt);
  assert.deepEqual([...u], ['designer'], 'nur offene Fragen und Freigaben mit abgelaufener Frist');
  const o = O.szeneObjekte([obj('c1', { ids: ['commit:c1', 'commit:c2'] }), obj('a1', { agent: 'designer', art: 'bild', ziel: '/artefakte/a1', ids: ['a1'], projekt: 'beta' })], null);
  assert.deepEqual([...O.trefferAgenten(o, null)], []); assert.deepEqual([...O.trefferAgenten(o, [])], []);
  assert.deepEqual([...O.trefferAgenten(o, ['commit:c2'])], ['coder']);
  assert.deepEqual([...O.trefferAgenten(o, ['agent:hq', 'a1'])].sort(), ['designer', 'hq']);
  assert.deepEqual([...O.trefferAgenten(o, ['projekt:beta'])], ['designer']);
  const ag = new Set(['hq', 'coder', 'designer']);
  assert.deepEqual(O.zeigeZiel(o, 'commit:c2', ag), { agent: 'coder', objekt: 'c1' });
  assert.deepEqual(O.zeigeZiel(o, 'agent:hq', ag), { agent: 'hq', objekt: null });
  assert.deepEqual(O.zeigeZiel(o, 'projekt:beta', ag), { agent: 'designer', objekt: null });
  assert.equal(O.zeigeZiel(o, 'agent:fremd', ag), null); assert.equal(O.zeigeZiel(o, 'gibt-es-nicht', ag), null);
});

test('Lage im Orbit: Helligkeit, Abstand und Ausblenden folgen dem Alter (neu = nah und hell)', () => {
  assert.equal(O.alterNorm(-1), 0); assert.equal(O.alterNorm(3.5), 0.5); assert.equal(O.alterNorm(70), 1);
  assert.equal(O.helligkeit(0), 1); assert.ok(Math.abs(O.helligkeit(7) - 0.4) < 1e-9); assert.ok(O.helligkeit(1) > O.helligkeit(5));
  assert.ok(O.abstandRuhig(0) < O.abstandRuhig(6)); assert.ok(Math.abs(O.abstandRuhig(0) - 0.92) < 1e-9);
  assert.equal(O.deckkraft(2), 1); assert.equal(O.deckkraft(6.5), 0.5); assert.equal(O.deckkraft(8), 0);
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
  const agenten = new Set(kern.agenten.map((l) => l.agent.id));
  const o = O.szeneObjekte(kern.orbit.objekte, kern.system.letzter_besuch, agenten);
  assert.ok(kern.orbit.objekte.length >= 8, 'Testdaten füllen den Orbit: ' + kern.orbit.objekte.length);
  assert.deepEqual(o.map((x) => x.id), kern.orbit.objekte.map((x) => x.id), 'jedes Server-Objekt erscheint, in derselben Reihenfolge');
  const arten = new Set(o.map((x) => x.art));
  for (const art of ['bild', 'commit', 'skill', 'bericht']) assert.ok(arten.has(art), 'Art im Orbit: ' + art);
  for (const x of o) {
    const quelle = kern.orbit.objekte.find((y) => y.id === x.id);
    for (const feld of ['art', 'agent', 'zeit', 'alter', 'titel', 'n', 'projekt', 'ziel']) assert.deepEqual(x[feld], quelle[feld], `${x.id}.${feld}`);
    assert.deepEqual(x.ids, quelle.ids);
    assert.ok(agenten.has(x.agent));
  }
  // Skills hängen am Agenten, der sie geändert hat; Artefakte am Urheber aus dem Ordner
  assert.equal(o.find((x) => x.id === 'o-s-neu-skill').agent, 'coder'); assert.equal(o.find((x) => x.id === 'o-s-neu-skill').status, 'neu');
  assert.equal(o.find((x) => x.id === 'o-s-memory-filing').agent, 'librarian');
  assert.ok(o.filter((x) => x.art === 'bild').every((x) => x.agent === 'designer'));
  // Frischer Besuch: nichts ist neu. Liegt der letzte Besuch zurück, ist genau das danach Entstandene neu.
  assert.ok(o.every((x) => !x.neu), 'erster Besuch: nichts gilt als neu');
  const vorTagen = O.szeneObjekte(kern.orbit.objekte, iso(36), agenten);
  assert.ok(vorTagen.some((x) => x.neu) && vorTagen.some((x) => !x.neu));
  for (const x of vorTagen) assert.equal(x.neu, Date.parse(x.zeit) > jetzt - 36 * 3600000, x.id);
});

test('Echter Index: Inbox speist Kern-Zahl, Zustand und offene Fragen je Agent; alle fünf Zustände lassen sich abbilden', () => {
  const lage = Object.fromEntries(kern.agenten.map((l) => [l.agent.id, l]));
  assert.equal(lage.designer.zustand, 'wartet'); assert.equal(lage.designer.offen, 1);
  assert.equal(lage.coder.offen, 1); assert.equal(lage.hq.offen, 0, 'Infos zählen nicht');
  const offen = kern.inbox.filter((e) => e.status === 'offen' && e.art !== 'info');
  assert.equal(offen.length, kern.agenten.reduce((n, l) => n + l.offen, 0), 'Zahl am Kern = Summe der offenen Fragen je Agent');
  const ueber = offen.filter((e) => e.frist && Date.parse(e.frist) < Date.now()).map((e) => e.von.agent).sort();
  assert.deepEqual([...O.ueberfaelligeAgenten(kern.inbox)].sort(), [...new Set(ueber)], 'überfällig je Agent = offene Einträge mit abgelaufener Frist');
  assert.deepEqual([...O.ueberfaelligeAgenten(kern.inbox.map((e) => ({ ...e, frist: iso(-5) })))], [], 'Frist in der Zukunft: niemand überfällig');
  assert.deepEqual([...O.ueberfaelligeAgenten(kern.inbox.map((e) => ({ ...e, frist: iso(1) })))].sort(), ['coder', 'designer'], 'Beantwortetes und Infos zählen nie');
  const idt = I.identitaetenAus(IDENT, kern.agenten.map((l) => l.agent));
  assert.equal(idt.size, 5);
  for (const z of ['arbeitet', 'wartet', 'bereit', 'still', 'fehler']) assert.match(lies(path.join(WEB, 'src/orbit/orbit3d/scene.ts')), new RegExp(`'${z}'`), 'Szene kennt den Zustand ' + z);
});

// ───────────────────────── Nichts Gesperrtes im Orbit ─────────────────────────

test('Keine Finanzen, keine gesperrten Themen, keine Geheimnisse in den Orbit-Daten (Server-Objekte, Szene, Fokus-Liste, Blatt, Suche)', async () => {
  // Die Fallen sind wirklich da: gesperrtes Thema in Commit, Datei, Recherche und Skill; Geheimnis im Commit-Text
  const log = git(f.p('projects/alpha'), ['log', '--format=%s', 'main']);
  assert.match(log, /Trading-Auswertung verlinkt/); assert.ok(log.includes(GEHEIM.github));
  for (const p of ['finanzen/trading/ledger.md', 'finanzen/trading/.claude/skills/buchhaltung/SKILL.md', 'research/2026-11-12_finanzen-auswertung/BERICHT.md', 'projects/alpha/design/trading-uebersicht.png', 'projects/alpha/design/chart.png']) assert.ok(fs.existsSync(f.p(p)) || fs.lstatSync(f.p(p)), p);

  const agenten = new Set(kern.agenten.map((l) => l.agent.id));
  const szene = O.szeneObjekte(kern.orbit.objekte, iso(72), agenten);
  const fokus = Object.fromEntries([...agenten].map((id) => [id, { liste: O.fokusObjekte(szene, id, null), uebersicht: O.uebersicht(szene, id) }]));
  const suche = {};
  for (const q of ['trading', 'finanzen', 'ledger', 'buchhaltung', 'kalender', 'zugang']) suche[q] = (await a.hole('/api/suche?q=' + q, { als })).json;
  const alles = JSON.stringify({ server: kern.orbit, agenten: kern.agenten, szene, fokus, neu: kern.neu, sucheOrbit: Object.values(suche).flatMap((s) => s.gruppen.flatMap((g) => g.treffer.map((t) => [t.titel, t.meta, t.orbit_ids, t.ziel, t.snippet]))) });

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
  // Die Flächen, die den Körperton tragen, bekommen die Variablen am Element: 2D-Scheibe, Blatt des Agenten, Fokus-Liste, Marke
  assert.match(lies(path.join(WEB, 'src/orbit/Stage.tsx')), /className=\{`orb orb--.*style=\{idStyle\(identitaetVon\(lage, l\.agent\.id\)\)\}/);
  assert.match(lies(path.join(WEB, 'src/components/AgentSheet.tsx')), /className=\{`orb-mini orb-mini--\$\{l\.zustand\}`\} style=\{idStyle\(idt\)\}/);
  assert.match(lies(path.join(WEB, 'src/components/FokusKarte.tsx')), /className="fokus idc" style=\{idStyle\(idt\)\}/);
  assert.match(lies(path.join(WEB, 'src/components/AgentGlyph.tsx')), /idStyle = \(i: Identitaet\) => idVariablen\(i\) as CSSProperties/);
  // Die 3D-Körper lesen den Körperton aus der Identität (nicht aus einer eigenen Tabelle)
  const ag = lies(path.join(WEB, 'src/orbit/orbit3d/agenten.ts'));
  assert.match(ag, /new Color\(idt\.farbe\[2\]\)/); assert.ok(!/#[0-9a-f]{6}\b/i.test(ag.replace(/'#(000|fff)'/g, '')), 'keine festen Agentenfarben in den Körpern');
});

// ───────────────────────── Helle Fassung nur als Token-Schicht ─────────────────────────

test('Hell ist vorbereitet, nicht verstreut: 3D-Werte in stimmung.ts, DOM-Werte in stimmung-hell.css, Umschaltung vorhanden', () => {
  // 3D: beide Stimmungen haben dieselben Felder (nur Werte unterscheiden sich)
  const form = (v) => (Array.isArray(v) ? `[${v.length}]` : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, form(v[k])])) : typeof v);
  assert.deepEqual(form(STIMMUNG.hell), form(STIMMUNG.dunkel));
  assert.notDeepEqual(STIMMUNG.hell, STIMMUNG.dunkel);
  // Freigegebene dunkle Werte (D1g) stehen unverändert da
  assert.deepEqual(STIMMUNG.dunkel.himmel.top, [0.0022, 0.0038, 0.0095]); assert.deepEqual(STIMMUNG.dunkel.koerper.body.c, [0.038, 0.048, 0.070]);
  assert.deepEqual([STIMMUNG.dunkel.licht.key, STIMMUNG.dunkel.licht.rim, STIMMUNG.dunkel.nach.bloomT, STIMMUNG.dunkel.koerper.body.ro], [0.03, 0.015, 1.7, 0.27]);
  // Szene, Himmel und Körper tragen keine eigenen Farbwerte je Stimmung mehr
  const sz = lies(path.join(WEB, 'src/orbit/orbit3d/scene.ts')); const hi = lies(path.join(WEB, 'src/orbit/orbit3d/sky.ts')); const ag = lies(path.join(WEB, 'src/orbit/orbit3d/agenten.ts'));
  assert.match(sz, /const SD = STIMMUNG\.dunkel, SH = STIMMUNG\.hell;/);
  assert.match(hi, /SKY_HELL: SkyMood = STIMMUNG\.hell\.himmel/); assert.match(ag, /STIMMUNG\.hell\.koerper\[k\]/);
  assert.ok(!/cH: \[\d|SKY_HELL: SkyMood = \{/.test(sz + hi + ag), 'helle Farbwerte stehen nicht mehr in Szene, Himmel oder Körpern');
  // DOM: die Dateien des Orbits (v5 bis v7) enthalten keine hellen Werte; sie stehen in einem Block (plus Spiegel für „Wie das Gerät“)
  const stil = (n) => lies(path.join(WEB, 'src/styles', n)).replace(/\/\*[\s\S]*?\*\//g, '');
  for (const n of ['v5.css', 'v6.css', 'v7.css', 'orbit-einbau.css']) {
    for (const m of stil(n).matchAll(/[^{}]*data-theme='(?:hell|system)'[^{]*\{([^}]*)\}/g)) assert.ok(/^\s*(--idc: var\(--id-h\);|color: var\(--o3core-ink\);|text-shadow: none;)\s*$/.test(m[1]), `${n}: heller Wert außerhalb der Token-Schicht: ${m[0].trim().slice(0, 90)}`);
  }
  const hell = stil('stimmung-hell.css');
  const bloecke = [...hell.matchAll(/:root\[data-theme='(hell|system)'\]\s*\{([^}]*)\}/g)];
  assert.deepEqual(bloecke.map((m) => m[1]), ['hell', 'system']);
  const werte = (t) => t.split(';').map((x) => x.trim()).filter(Boolean).sort();
  assert.deepEqual(werte(bloecke[1][2]), werte(bloecke[0][2]), '„Wie das Gerät“ nutzt dieselben Werte');
  assert.ok(werte(bloecke[0][2]).every((x) => x.startsWith('--')), 'nur Tokens, keine Regeln');
  for (const t of ['--stage-bg', '--ink', '--glass', '--scrim', '--o3core-ink', '--fokus-schatten', '--panel-glanz', '--k-commit']) assert.ok(bloecke[0][2].includes(t + ':'), 'Token fehlt: ' + t);
  assert.ok(!/[^-]color:|background:|box-shadow:/.test(hell.replace(/--[a-z0-9-]+:[^;]*;/g, '')), 'keine Regeln mit festen Werten');
  const index = lies(path.join(WEB, 'src/styles/index.css'));
  assert.ok(index.indexOf("'./stimmung-hell.css'") > index.indexOf("'./v7.css'"), 'die Token-Schicht lädt nach v7');
  // Umschaltung: data-theme am <html>, die Bühne bekommt die Stimmung über die Schnittstelle
  assert.match(lies(path.join(WEB, 'src/app/theme.ts')), /dataset\.theme = eff/);
  assert.match(lies(path.join(WEB, 'src/orbit/orbit3d/Orbit3D.tsx')), /applyTokens\(readTokens\(stimmung\)\)/);
  assert.match(lies(path.join(WEB, 'src/orbit/OrbitSlot.tsx')), /stimmung \}/);
});
