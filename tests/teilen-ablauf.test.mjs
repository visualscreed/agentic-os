// Ablauf des Knopfs „Teilen“ (web/src/lib/teilen.ts) ohne Browser: Vorab-Laden (C1), Abbruch nach dem Abruf (C4), Doppeltippen (C5),
// Fehlertexte (C10). Echte iOS-Nutzergeste ist hier nicht prüfbar; geprüft wird, dass share() ohne await im Tippen läuft.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const T = await import('../web/src/lib/teilen.ts');
const MB = 1024 * 1024;

function umgebung({ teilen = true, sparen = false, groesse = 1000 } = {}) {
  const abrufe = []; const geteilt = [];
  const u = {
    datenSparen: sparen,
    kannTeilen: () => teilen,
    hole: (max, signal) => new Promise((ok, nein) => {
      const a = { max, signal, ok: () => ok(groesse > max ? null : new Blob(['%PDF'], { type: 'application/pdf' })), nein: () => nein(new Error('netz')) };
      abrufe.push(a);
    }),
    teile: (f) => { const p = {}; const pr = new Promise((ok, nein) => { p.ok = ok; p.nein = nein; }); geteilt.push({ f, ...p }); return pr; },
  };
  return { u, abrufe, geteilt };
}
const neu = (u) => { const verlauf = []; const s = new T.TeilenSteuerung(u, 'a.pdf', 'application/pdf', () => verlauf.push(s.zustand)); return { s, verlauf }; };
const tick = () => new Promise((r) => setImmediate(r));

test('Ohne Share-API oder über 25 MB: Herunterladen, kein Abruf', () => {
  for (const [opt, bytes] of [[{ teilen: false }, 100], [{}, T.MAX_TEILEN + 1]]) {
    const { u, abrufe } = umgebung(opt); const { s } = neu(u);
    s.start(bytes, T.VORAB_LISTE);
    assert.equal(s.zustand, 'download'); assert.equal(abrufe.length, 0);
  }
});

test('C1 Liste: bis 5 MB vorab laden; größer (bekannt) oder „Daten sparen“: erst auf Tippen, dann zweites Tippen teilt', async () => {
  { const { u, abrufe } = umgebung(); const { s } = neu(u);
    s.start(4 * MB, T.VORAB_LISTE); assert.equal(s.zustand, 'laedt'); assert.equal(abrufe[0].max, T.VORAB_LISTE); }
  for (const [opt, bytes] of [[{}, 6 * MB], [{ sparen: true }, 1000]]) {
    const { u, abrufe, geteilt } = umgebung(opt); const { s } = neu(u);
    s.start(bytes, T.VORAB_LISTE);
    assert.equal(s.zustand, 'vorbereiten'); assert.equal(abrufe.length, 0, 'nichts vorab'); assert.equal(s.meldung, T.MELDUNG.vorbereiten);
    s.tippe(); // erstes Tippen: laden (bis 25 MB)
    assert.equal(s.zustand, 'laedt'); assert.equal(abrufe[0].max, T.MAX_TEILEN); assert.equal(geteilt.length, 0, 'nicht geteilt');
    abrufe[0].ok(); await tick();
    assert.equal(s.zustand, 'bereit'); assert.equal(s.aufTippen, true); assert.equal(s.meldung, T.MELDUNG.bereitNachTippen);
    s.tippe(); // zweites Tippen: teilen, synchron
    assert.equal(geteilt.length, 1); assert.equal(geteilt[0].f.name, 'a.pdf');
  }
});

test('C1 Größe unbekannt: Content-Length über der Grenze → „vorbereiten“ statt still laden', async () => {
  const { u, abrufe } = umgebung({ groesse: 9 * MB }); const { s } = neu(u);
  s.start(null, T.VORAB_LISTE); abrufe[0].ok(); await tick();
  assert.equal(s.zustand, 'vorbereiten');
});

test('Ansicht: bis 25 MB vorab', () => {
  const { u, abrufe } = umgebung(); const { s } = neu(u);
  s.start(20 * MB, T.VORAB_ANSICHT); assert.equal(s.zustand, 'laedt'); assert.equal(abrufe[0].max, T.VORAB_ANSICHT);
});

test('C4 Abbruch: nach ende() oder neuem Laden setzt ein später fertiger Abruf nichts mehr', async () => {
  const { u, abrufe } = umgebung(); const { s, verlauf } = neu(u);
  s.start(100, T.VORAB_LISTE);
  s.ende();
  abrufe[0].ok(); await tick();
  assert.deepEqual(verlauf, ['laedt'], 'kein „bereit“ nach dem Abbauen');
  assert.equal(s.hatDatei, false);
  // Fehler nach Abbruch ebenso still
  const b = umgebung(); const n = neu(b.u);
  n.s.start(100, T.VORAB_LISTE); n.s.ende(); b.abrufe[0].nein(); await tick();
  assert.deepEqual(n.verlauf, ['laedt']);
});

test('C5 Doppeltippen: während „teilt“ wird ignoriert; nach Schließen des Menüs wieder bereit', async () => {
  const { u, abrufe, geteilt } = umgebung(); const { s } = neu(u);
  s.start(100, T.VORAB_LISTE); abrufe[0].ok(); await tick();
  s.tippe(); s.tippe(); s.tippe();
  assert.equal(s.zustand, 'teilt'); assert.equal(geteilt.length, 1, 'nur ein share()');
  geteilt[0].nein(Object.assign(new Error('x'), { name: 'AbortError' })); await tick();
  assert.equal(s.zustand, 'bereit'); assert.equal(s.meldung, null);
  s.tippe(); assert.equal(geteilt.length, 2);
  geteilt[1].ok(); await tick(); assert.equal(s.zustand, 'bereit');
});

test('C10 Fehler: Ladefehler → „fehler“ ohne Datei (Knopf „Erneut laden“), Tippen lädt neu; Teilen blockiert → Datei bleibt', async () => {
  const { u, abrufe, geteilt } = umgebung(); const { s } = neu(u);
  s.start(100, T.VORAB_LISTE); abrufe[0].nein(); await tick();
  assert.equal(s.zustand, 'fehler'); assert.equal(s.hatDatei, false); assert.equal(s.meldung, T.MELDUNG.ladeFehler);
  s.tippe(); assert.equal(s.zustand, 'laedt'); assert.equal(abrufe.length, 2);
  abrufe[1].ok(); await tick();
  s.tippe(); geteilt[0].nein(Object.assign(new Error('x'), { name: 'NotAllowedError' })); await tick();
  assert.equal(s.zustand, 'fehler'); assert.equal(s.hatDatei, true, 'Datei bleibt: „Erneut teilen“'); assert.equal(s.meldung, T.MELDUNG.blockiert);
  s.tippe(); assert.equal(geteilt.length, 2, 'teilt sofort ohne neues Laden');
});

test('Teilen wirft synchron (alte Browser): Fehlerzustand statt Absturz', async () => {
  const { u, abrufe } = umgebung(); u.teile = () => { throw new TypeError('kaputt'); };
  const { s } = neu(u);
  s.start(100, T.VORAB_LISTE); abrufe[0].ok(); await tick();
  s.tippe(); assert.equal(s.zustand, 'fehler'); assert.equal(s.meldung, T.MELDUNG.teilFehler);
});
