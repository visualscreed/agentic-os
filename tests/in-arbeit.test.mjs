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
