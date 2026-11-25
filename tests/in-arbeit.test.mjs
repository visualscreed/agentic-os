// Release 0.5.0 (D1l, design-v12/SPEC.md §2, §12.1): reine Hilfen der Oberfläche für „in Arbeit“ in web/src/data/projekte.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const PJ = await import('../web/src/data/projekte.ts');
const JETZT = Date.parse('2026-11-25T10:00:00Z');
const vor = (min) => new Date(JETZT - min * 60000).toISOString();
const lage = (x = {}) => ({ slug: 'kieselwerk', name: 'Kieselwerk', status: 'aktiv', platz: { index: 0, bahn: 0, winkel: -90 }, farbe: ['#000000', '#000000', '#000000'], zeichen: 'K', gedaempft: false, offen: 0, ueberfaellig: 0, neu: 0, zustand: 'bereit', ...x });

test('zeile (L7): überfällig > N offen > in Arbeit > ruhig; pausiert · in Arbeit', () => {
  assert.equal(PJ.zeile(lage()), 'ruhig');
  assert.equal(PJ.zeile(lage({ laeuft: true })), 'in Arbeit');
  assert.equal(PJ.zeile(lage({ laeuft: true, offen: 1 })), '1 offen');
  assert.equal(PJ.zeile(lage({ laeuft: true, offen: 2, ueberfaellig: 1 })), 'überfällig');
  assert.equal(PJ.zeile(lage({ laeuft: true, gedaempft: true, status: 'pausiert' })), 'pausiert · in Arbeit');
  assert.equal(PJ.zeile(lage({ laeuft: true, gedaempft: true, status: 'pausiert', offen: 1 })), 'pausiert · 1 offen');
  assert.equal(PJ.zeile(lage({ gedaempft: true, status: 'abgeschlossen' })), 'abgeschlossen');
  assert.equal(PJ.IN_ARBEIT, 'in Arbeit');
});

test('seitText: gerade gestartet, Minuten, Stunden', () => {
  assert.equal(PJ.seitText(vor(0.5), JETZT), 'gerade gestartet');
  assert.equal(PJ.seitText(vor(14), JETZT), 'seit 14 Min.');
  assert.equal(PJ.seitText(vor(60), JETZT), 'seit 1 Std.');
  assert.equal(PJ.seitText(vor(65), JETZT), 'seit 1 Std. 5 Min.');
  assert.equal(PJ.seitText('kaputt', JETZT), 'gerade gestartet');
  assert.equal(PJ.seitText(new Date(JETZT + 60000).toISOString(), JETZT), 'gerade gestartet', 'Zukunft');
});

test('laufTexte: Reiter arbeitet / Rolle · vom HQ bzw. vom Reiter; coder = Umsetzung, sonstiges = Helfer', () => {
  assert.deepEqual(PJ.laufTexte({ quelle: 'reiter', rolle: null, von: null, seit: vor(3) }, JETZT), { t: 'Reiter arbeitet', m: 'seit 3 Min.' });
  assert.deepEqual(PJ.laufTexte({ quelle: 'lauf', rolle: 'designer', von: 'hq', seit: vor(14) }, JETZT), { t: 'Designer', m: 'vom HQ · seit 14 Min.' });
  assert.deepEqual(PJ.laufTexte({ quelle: 'lauf', rolle: 'coder', von: 'reiter', seit: vor(2) }, JETZT), { t: 'Umsetzung', m: 'vom Reiter · seit 2 Min.' });
  assert.equal(PJ.laufTexte({ quelle: 'lauf', rolle: 'sonstiges', von: 'hq', seit: vor(2) }, JETZT).t, 'Helfer');
  assert.equal(PJ.laufTexte({ quelle: 'lauf', rolle: 'unbekannt', von: 'hq', seit: vor(2) }, JETZT).t, 'Helfer');
});

test('laufSr (Screenreader): mit Rolle und Dauer auf Tailscale, nur „In Arbeit.“ ohne laeufe (Cloudflare), keine Doppelung', () => {
  const laeufe = [{ quelle: 'lauf', rolle: 'designer', von: 'hq', seit: vor(14) }, { quelle: 'reiter', rolle: null, von: null, seit: vor(3) }];
  assert.equal(PJ.laufSr(lage({ laeuft: false }), false, JETZT), '');
  assert.equal(PJ.laufSr(lage({ laeuft: true, laeufe }), false, JETZT), ' In Arbeit: Designer, vom HQ, seit 14 Min.; Reiter arbeitet, seit 3 Min.');
  assert.equal(PJ.laufSr(lage({ laeuft: true }), false, JETZT), ' In Arbeit.');
  // sichtbare Zeile sagt schon „in Arbeit“: nur der Rest
  assert.equal(PJ.laufSr(lage({ laeuft: true, laeufe }), true, JETZT), ' Designer, vom HQ, seit 14 Min.; Reiter arbeitet, seit 3 Min.');
  assert.equal(PJ.laufSr(lage({ laeuft: true }), true, JETZT), '');
  // mit Offenem sagt die Zeile „1 offen“: dann der ganze Satz
  assert.equal(PJ.laufSr(lage({ laeuft: true, offen: 1 }), true, JETZT), ' In Arbeit.');
});

test('inArbeitZahl (L5): laufende Projekte im Orbit plus HQ', () => {
  const k = (projekte, hq) => ({ orbit: { tage: 7, objekte: [], projekte, hq } });
  assert.equal(PJ.inArbeitZahl(k([lage(), lage({ laeuft: false })], undefined)), 0);
  assert.equal(PJ.inArbeitZahl(k([lage({ laeuft: true }), lage({ slug: 'b', laeuft: true }), lage({ slug: 'c' })], { laeuft: false })), 2);
  assert.equal(PJ.inArbeitZahl(k([], { laeuft: true })), 1);
  assert.equal(PJ.inArbeitZahl(k([lage({ laeuft: true })], { laeuft: true })), 2);
});

test('Design-Review 4: Endung „weiterer/weitere“ passend zur Zahl', () => {
  assert.equal(PJ.weitere(1), '1 weiterer');
  assert.equal(PJ.weitere(2), '2 weitere');
  assert.equal(PJ.weitere(5), '5 weitere');
});

test('Design-Review 1: HQ-Segment ab 11 Projekten nur mit Zahl („◔ N“), darunter „N in Arbeit“', () => {
  assert.equal(PJ.SEGMENT_KURZ_AB, 11);
  assert.equal(PJ.segmentText(3, 5), '3 in Arbeit');
  assert.equal(PJ.segmentText(7, 10), '7 in Arbeit');
  assert.equal(PJ.segmentText(7, 11), '7');
  assert.equal(PJ.segmentText(7, 20), '7');
});

test('Design-Review 1: Zahl-Abzeichen weicht der HQ-Kapsel aus (gespiegelt am Körper), springt nicht hin und her', async () => {
  const A = await import('../web/src/orbit/orbit3d/abzeichen.ts');
  const kapsel = { left: 566, right: 874, top: 506, bottom: 536 };
  const rechts = { left: 562, right: 584, top: 526, bottom: 548 }; // Messung 20 Projekte, Körpermitte 533
  assert.equal(A.abzeichenLinks(rechts, 533, kapsel, false), true, 'rechts trifft die Kapsel → links');
  const gespiegelt = A.spiegel(rechts, 533);
  assert.deepEqual(gespiegelt, { left: 482, right: 504, top: 526, bottom: 548 });
  assert.equal(A.abzeichenLinks(gespiegelt, 533, kapsel, true), true, 'bleibt links (Rechnung von der Grundlage aus)');
  assert.equal(A.abzeichenLinks(rechts, 533, null, false), false, 'ohne Kapsel (Fokus) Grundlage');
  assert.equal(A.abzeichenLinks({ left: 300, right: 322, top: 100, bottom: 122 }, 280, kapsel, false), false, 'weit weg: bleibt rechts');
  // beide Seiten getroffen (Körper unter der Kapsel): bleibt rechts
  assert.equal(A.abzeichenLinks({ left: 720, right: 742, top: 510, bottom: 532 }, 700, kapsel, false), false);
});
