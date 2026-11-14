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
    assert.deepEqual([r.projekte[1].farbe, r.projekte[1].zeichen], [['#010203', '#040506', '#070809'], 'Q']);
    assert.deepEqual(s.orbit.projekte.map((p) => [p.slug, p.zeichen]), [['x', 'X'], ['y', 'Q']]);
  } finally { aufraeumen(f.heim); }
});
