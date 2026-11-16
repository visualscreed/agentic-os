import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aufraeumen, neuesHq } from './hilfen.mjs';
import { baueHeim, testConfig } from './fixture.mjs';
import { erstelleZustand } from '../server/zustand.mjs';
import { erstellePfadWaechter } from '../server/sicherheit/pfade.mjs';
import { erstelleTextFilter } from '../server/sicherheit/text.mjs';
import { erstelleIndex } from '../server/index.mjs';
const P = await import('../server/projekte.mjs');
const A = await import('../web/src/data/ableitungen.ts');
const jetzt = Date.parse('2026-11-14T12:00:00Z');
const iso = (h) => new Date(jetzt - h * 3600000).toISOString();
const reg = (slug, status = 'aktiv', x = {}) => ({ slug, name: slug.toUpperCase(), status, ...x });
const frage = (projekt, x = {}) => ({ projekt, status: 'offen', art: 'frage', frist: null, ...x });

test('Platz: bis 5 regelmäßiges Vieleck, ab 6 zehn feste Plätze je Bahn, ab 11 äußere Bahn um 18° versetzt', () => {
  assert.deepEqual(P.platz(0, 1), { index: 0, bahn: 0, winkel: -90 });
  assert.deepEqual([0, 1, 2].map((i) => P.platz(i, 3).winkel), [-90, 30, 150]);
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => P.platz(i, 5).winkel), [-90, -18, 54, 126, 198]);
  for (let n = 6; n <= 25; n++) for (let i = 0; i < 5; i++) assert.deepEqual(P.platz(i, n), P.platz(i, 5), `die ersten fünf behalten ihr Fünfeck (n=${n})`);
  assert.equal(P.platz(5, 6).winkel, -54); assert.equal(P.platz(9, 10).winkel, 234);
  assert.deepEqual(P.platz(10, 11), { index: 10, bahn: 1, winkel: -72 });
  assert.equal(P.platz(19, 20).winkel, 252); assert.equal(P.platz(20, 21).bahn, 2);
  for (let n = 6; n <= 25; n++) { const w = new Set(); for (let i = 0; i < n; i++) { const q = P.platz(i, n); w.add(q.bahn + ':' + q.winkel); } assert.equal(w.size, n, `keine zwei Projekte auf einem Platz (n=${n})`); }
  for (let n = 6; n < 25; n++) for (let i = 0; i < n; i++) assert.deepEqual(P.platz(i, n), P.platz(i, n + 1), `Anhängen bewegt niemanden ab 6 (n=${n}, i=${i})`);
  assert.deepEqual([1, 5, 6, 10, 11, 20, 21].map(P.bahnen), [1, 1, 1, 1, 2, 2, 3]);
});

test('Zeichen: zwei Wörter → zwei Anfangsbuchstaben, ein Wort → einer, Klammerzusatz zählt nicht; Register-Feld geprüft', () => {
  assert.equal(P.zeichenAus('Beta Tours'), 'BT'); assert.equal(P.zeichenAus('ALPHA'), 'A');
  assert.equal(P.zeichenAus('Agentic OS (Cockpit)'), 'AO'); assert.equal(P.zeichenAus('öko-hof'), 'ÖH'); assert.equal(P.zeichenAus('  '), '?');
  assert.equal(P.pruefeZeichen('ab'), 'AB'); assert.equal(P.pruefeZeichen(' x '), 'X'); assert.equal(P.pruefeZeichen('ä'), 'Ä'); assert.equal(P.pruefeZeichen('7'), '7');
  for (const z of ['abc', '🙂', '', 'a b', 5, null]) assert.equal(P.pruefeZeichen(z), null, String(z));
});

test('Teilnehmer: Register-Reihenfolge; Pausierte halten den Platz, Abgeschlossene ohne Bewegung geben ihn frei', () => {
  const projekte = [reg('a'), reg('b', 'pausiert'), reg('c'), reg('d', 'abgeschlossen'), reg('e', 'abgeschlossen'), reg('f', 'pausiert')];
  const inbox = [frage('e'), frage('b', { art: 'info' }), frage('b', { status: 'beantwortet' })];
  const objekte = [{ projekt: 'f', gruppe: 'f', zeit: iso(5) }];
  const t = P.teilnehmer({ projekte, inbox, objekte });
  assert.deepEqual(t.map((x) => [x.p.slug, x.index, x.sichtbar, x.gedaempft]), [['a', 0, true, false], ['b', 1, false, true], ['c', 2, true, false], ['e', 3, true, true], ['f', 4, true, true]]);
});

test('Lage: Farbe aus Register oder Satz nach Platz-Index, Zahlen je Projekt, Infos zählen nicht, Rest an der HQ-Zahl', () => {
  const projekte = [reg('a', 'aktiv', { farbe: ['#AABBCC', '#112233'] }), reg('b', 'pausiert'), reg('c', 'aktiv', { zeichen: 'Zz' }), reg('e', 'abgeschlossen')];
  const inbox = [frage('a'), frage('a', { frist: iso(1) }), frage('a', { art: 'info' }), frage('e'), frage('hq')];
  const l = P.projektLage({ projekte, inbox, objekte: [], jetzt });
  assert.deepEqual(l.map((x) => x.slug), ['a', 'c', 'e'], 'b ist pausiert ohne Offenes: Platz bleibt leer');
  const [a, c, e] = l;
  assert.deepEqual(a.farbe, ['#aabbcc', '#112233', '#112233']); assert.deepEqual(c.farbe, P.SATZ[2].farbe, 'Farbe hängt am Platz-Index');
  assert.equal(c.zeichen, 'ZZ'); assert.equal(a.zeichen, 'A');
  assert.deepEqual([a.offen, a.ueberfaellig, a.zustand], [2, 1, 'wartet']); assert.deepEqual([c.offen, c.zustand], [0, 'bereit']);
  assert.deepEqual([e.gedaempft, e.offen, e.status], [true, 1, 'abgeschlossen']);
  assert.equal(A.wartet({ inbox }).length, 4, 'HQ-Zahl: alle offenen Fragen, auch an „hq“ und am abgeschlossenen Projekt; Infos nicht');
  assert.equal(l.reduce((s, x) => s + x.offen, 0) + inbox.filter((x) => x.projekt === 'hq' && x.art !== 'info').length, 4, 'keine offene Frage geht verloren');
  assert.equal(P.SATZ.length, 12); assert.deepEqual(P.projektLage({ projekte: [], inbox, objekte: [], jetzt }), []);
  assert.deepEqual(P.projektLage({ projekte: [reg('x', 'pausiert')], inbox: [], objekte: [], jetzt }), [], 'nur Ruhendes: niemand kreist');
});

test('Lage: ein offener Auftrag zählt nicht als offen und regt ein pausiertes Projekt nicht an (Aufgabe 5)', () => {
  const auftrag = frage('a', { art: 'auftrag', frist: iso(1) });
  const [a] = P.projektLage({ projekte: [reg('a')], inbox: [auftrag], objekte: [], jetzt });
  assert.deepEqual([a.offen, a.ueberfaellig, a.zustand], [0, 0, 'bereit']);
  assert.deepEqual(P.projektLage({ projekte: [reg('b', 'pausiert')], inbox: [frage('b', { art: 'auftrag' })], objekte: [], jetzt }), []);
});

test('Register: farbe und zeichen geprüft, Slug „hq“ reserviert, Stand liefert die Lage', async () => {
  const f = baueHeim('projekte-register');
  try {
    neuesHq(f.heim, { projekte: [
      { slug: 'hq', name: 'Falsch', status: 'aktiv' },
      { slug: 'x', name: 'Xaver', status: 'aktiv', farbe: ['rot'], zeichen: '🙂' },
      { slug: 'y', name: 'Yps', status: 'aktiv', farbe: ['#010203', '#040506', '#070809'], zeichen: 'q' },
    ] });
    const cfg = testConfig(f.heim, null);
    const index = erstelleIndex({ config: cfg, pfade: erstellePfadWaechter(cfg), text: erstelleTextFilter(cfg), zustand: erstelleZustand(cfg.zustand), log: { info() {}, warn() {}, fehler() {} } });
    const s = await index.scanne();
    const r = s.registerIntern;
    assert.deepEqual(r.projekte.map((p) => p.slug), ['x', 'y']);
    assert.ok(r.hinweise.some((h) => h.includes('Slug „hq“ ist reserviert')));
    assert.deepEqual([r.projekte[0].farbe, r.projekte[0].zeichen], [null, null]);
    // M2: ungültige Angaben ergeben einen Hinweis je Feld, gültige und fehlende keinen
    assert.ok(r.hinweise.includes('Projekt x: Farbe ungültig, Standard-Farbsatz gilt'));
    assert.ok(r.hinweise.includes('Projekt x: Zeichen ungültig, aus dem Namen abgeleitet'));
    assert.ok(!r.hinweise.some((h) => h.startsWith('Projekt y:')));
    assert.deepEqual([r.projekte[1].farbe, r.projekte[1].zeichen], [['#010203', '#040506', '#070809'], 'Q']);
    assert.deepEqual(s.orbit.projekte.map((p) => [p.slug, p.zeichen]), [['x', 'X'], ['y', 'Q']]);
  } finally { aufraeumen(f.heim); }
});

/** Testdaten (Aufgabe 8): Fixture mit 5 bzw. 20 Projekten, gescannt wie im Betrieb */
async function scanneHeim(f) {
  const cfg = testConfig(f.heim, null);
  const index = erstelleIndex({ config: cfg, pfade: erstellePfadWaechter(cfg), text: erstelleTextFilter(cfg), zustand: erstelleZustand(cfg.zustand), log: { info() {}, warn() {}, fehler() {} } });
  return index.scanne();
}

test('Testdaten 20 Projekte: 20 Teilnehmer, 19 sichtbar, äußere Bahn, Gedämpfte mit Offenem bzw. Artefakt', async () => {
  const f = baueHeim('p20', { projekte: 20 });
  try {
    const s = await scanneHeim(f); const o = s.orbit.projekte; const by = Object.fromEntries(o.map((p) => [p.slug, p]));
    assert.equal(o.length, 19, o.map((p) => p.slug).join());
    assert.equal(Math.max(...o.map((p) => p.platz.index)), 19);
    assert.ok(o.some((p) => p.platz.bahn === 1), 'ein Projekt auf der äußeren Bahn');
    assert.ok(by.t08?.gedaempft && by.t08.offen === 1, 't08 pausiert mit offener Frage');
    assert.ok(by.t09?.gedaempft, 't09 abgeschlossen mit Artefakt von gestern');
    assert.ok(!by.t21 && !by.t07, 't21 kein Teilnehmer, t07 leerer Platz');
    assert.equal(s.registerIntern.projekte.length, 21);
    assert.ok(o.some((p) => /\(/.test(p.name)) && o.some((p) => p.name.length > 24), 'ein Name mit Klammerzusatz, ein langer Name');
    assert.equal(o.filter((p) => p.ueberfaellig > 0 && /^t\d/.test(p.slug)).length, 1, 'eine überfällige Frage unter den erzeugten Projekten');
    assert.equal(o.filter((p) => /^t\d/.test(p.slug)).reduce((n, p) => n + p.offen, 0), 5, 'fünf offene Fragen verteilt');
  } finally { aufraeumen(f.heim); }
});

test('Testdaten 5 Projekte und Namen: delta, epsilon dazu; Namen, Status, Farbe, Zeichen der ersten Einträge gesetzt', async () => {
  const f = baueHeim('p5', { projekte: 5, namen: [{ name: 'Nordlicht Studio', farbe: ['#4fe0b8', '#0a6650', '#0aa57f'] }, { name: 'Bergpfad Reisen', status: 'pausiert' }, { name: 'Kiesel', zeichen: 'KI' }] });
  try {
    const s = await scanneHeim(f); const o = s.orbit.projekte; const by = Object.fromEntries(o.map((p) => [p.slug, p]));
    assert.deepEqual(o.map((p) => p.slug), ['alpha', 'beta', 'gamma', 'delta', 'epsilon']);
    assert.deepEqual([by.alpha.name, by.alpha.zeichen, by.alpha.farbe[0]], ['Nordlicht Studio', 'NS', '#4fe0b8']);
    assert.deepEqual([by.beta.name, by.beta.status, by.beta.gedaempft], ['Bergpfad Reisen', 'pausiert', true]);
    assert.equal(by.gamma.zeichen, 'KI');
    assert.equal(by.epsilon.offen, 1); assert.equal(by.epsilon.ueberfaellig, 0);
    assert.ok(s.orbit.objekte.some((x) => x.projekt === 'delta' && x.art === 'entwurf'), 'delta hat einen Entwurf');
  } finally { aufraeumen(f.heim); }
});

test('Testdaten 8, 10 und 15 Projekte: die ersten Testprojekte von 20, 8, 10 bzw. 15 sichtbar', async () => {
  // 10 sichtbar, 11 Teilnehmer (t07 hält seinen Platz): schon zwei Bahnen
  for (const [menge, bahn1] of [[8, false], [10, true], [15, true]]) {
    const f = baueHeim('p' + menge, { projekte: menge });
    try { const o = (await scanneHeim(f)).orbit.projekte; assert.equal(o.length, menge, o.map((p) => p.slug).join()); assert.equal(o.some((p) => p.platz.bahn === 1), bahn1); }
    finally { aufraeumen(f.heim); }
  }
});
