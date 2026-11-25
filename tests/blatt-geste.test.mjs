// Wischgeste auf dem Projekt-Blatt am Handy (Fehler 24.11.2026, Cockpit-Auftrag hq 20261124-232059): Ein Wisch nach oben auf dem Blatt
// der Fokus-Ebene zog die Seite dahinter mit (das Blatt „Lage und Inbox“ schob sich darüber). Erwartung: Der Wisch zieht genau dieses
// Blatt auf volle Höhe und geht nie an die Fläche dahinter. Regeln: web/src/lib/blatt-geste.ts; Nachweis im Browser: tests/blatt-wisch.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './hilfen.mjs';

const G = await import('../web/src/lib/blatt-geste.ts');
const lies = (p) => fs.readFileSync(path.join(REPO, 'web/src', p), 'utf8');

const LANG = { oben: 0, hoehe: 1400, sicht: 320 };       // Inhalt scrollbar, am Anfang
const MITTE = { oben: 300, hoehe: 1400, sicht: 320 };    // irgendwo dazwischen
const ENDE = { oben: 1080, hoehe: 1400, sicht: 320 };    // am Ende
const KURZ = { oben: 0, hoehe: 200, sicht: 320 };        // passt ganz hinein (nicht scrollbar)

test('Blatt halb: jede senkrechte Bewegung gehört dem Blatt, auch im Inhalt (erst aufziehen, dann lesen)', () => {
  for (const imInhalt of [false, true]) for (const liste of [LANG, MITTE, ENDE, KURZ]) for (const dy of [-30, 30]) {
    assert.equal(G.empfaenger({ stufe: 'halb', imInhalt, liste, dy }), 'blatt', JSON.stringify({ imInhalt, liste, dy }));
  }
});

test('Blatt voll: Griff und Kopf ziehen das Blatt, der Inhalt scrollt selbst', () => {
  assert.equal(G.empfaenger({ stufe: 'voll', imInhalt: false, liste: MITTE, dy: 40 }), 'blatt');
  assert.equal(G.empfaenger({ stufe: 'voll', imInhalt: false, liste: MITTE, dy: -40 }), 'blatt');
  assert.equal(G.empfaenger({ stufe: 'voll', imInhalt: true, liste: LANG, dy: -40 }), 'inhalt', 'nach oben: Inhalt scrollt weiter');
  assert.equal(G.empfaenger({ stufe: 'voll', imInhalt: true, liste: MITTE, dy: 40 }), 'inhalt', 'nach unten mitten im Inhalt: Inhalt scrollt zurück');
  assert.equal(G.empfaenger({ stufe: 'voll', imInhalt: true, liste: LANG, dy: 40 }), 'blatt', 'nach unten am Anfang: Blatt geht zurück auf halb');
});

test('Nie an die Seite dahinter: Was weder Blatt noch Inhalt aufnimmt, wird gesperrt', () => {
  assert.equal(G.empfaenger({ stufe: 'voll', imInhalt: true, liste: ENDE, dy: -40 }), 'sperre', 'Inhalt am Ende, Finger nach oben');
  assert.equal(G.empfaenger({ stufe: 'voll', imInhalt: true, liste: KURZ, dy: -40 }), 'sperre', 'kurzer Inhalt, Finger nach oben');
  // keine Kombination liefert etwas anderes als die drei Empfänger (insbesondere nichts, was die Seite scrollen ließe)
  for (const stufe of ['halb', 'voll']) for (const imInhalt of [false, true]) for (const liste of [LANG, MITTE, ENDE, KURZ]) for (const dy of [-80, -7, 7, 80]) {
    assert.ok(['blatt', 'inhalt', 'sperre'].includes(G.empfaenger({ stufe, imInhalt, liste, dy })));
  }
});

test('Loslassen: Wisch nach oben zieht auf volle Höhe, nach unten zurück auf halb; kurze, langsame Wege ändern nichts', () => {
  assert.equal(G.stufeNachLoslassen({ stufe: 'halb', dy: -G.SCHWELLE_PX, v: 0 }), 'voll', 'genug Weg');
  assert.equal(G.stufeNachLoslassen({ stufe: 'halb', dy: -20, v: -0.8 }), 'voll', 'kurzer, schneller Wisch');
  assert.equal(G.stufeNachLoslassen({ stufe: 'halb', dy: -20, v: -0.1 }), 'halb', 'zu kurz und zu langsam');
  assert.equal(G.stufeNachLoslassen({ stufe: 'voll', dy: G.SCHWELLE_PX, v: 0 }), 'halb');
  assert.equal(G.stufeNachLoslassen({ stufe: 'voll', dy: 15, v: 0.9 }), 'halb');
  assert.equal(G.stufeNachLoslassen({ stufe: 'voll', dy: -200, v: -2 }), 'voll');
  assert.equal(G.stufeNachLoslassen({ stufe: 'voll', dy: 10, v: 0.1 }), 'voll');
});

// S2 (Entscheidung Tristan 25.11.2026, Cockpit 20261125-003209): „Ja, schließen wie iOS“
test('S2: halb + Wisch nach unten über der Schwelle schließt die Fokus-Ebene, darunter federt das Blatt zurück', () => {
  assert.equal(G.stufeNachLoslassen({ stufe: 'halb', dy: 120, v: 1 }), 'zu', 'langer, schneller Wisch');
  assert.equal(G.stufeNachLoslassen({ stufe: 'halb', dy: G.SCHWELLE_PX, v: 0 }), 'zu', 'genug Weg, langsam');
  assert.equal(G.stufeNachLoslassen({ stufe: 'halb', dy: 20, v: G.SCHWELLE_V }), 'zu', 'kurzer, schneller Wisch');
  assert.equal(G.stufeNachLoslassen({ stufe: 'halb', dy: 30, v: 0.1 }), 'halb', 'zu kurz und zu langsam: zurückfedern');
  assert.equal(G.stufeNachLoslassen({ stufe: 'halb', dy: -150, v: 0.9 }), 'halb', 'erst hoch gezogen, dann nach unten geworfen: zurück auf halb, nicht zu');
  assert.equal(G.stufeNachLoslassen({ stufe: 'halb', dy: 60, v: -0.9 }), 'halb', 'erst runter, dann nach oben geworfen: bleibt halb');
});

test('S2: voll + Wisch nach unten geht auf halb; nur wer das Blatt über halb hinaus wirft oder zieht, schließt direkt', () => {
  const halbAbstand = 440;
  assert.equal(G.stufeNachLoslassen({ stufe: 'voll', dy: 200, v: 2, halbAbstand }), 'halb', 'schnell, aber nicht bis halb: halb');
  assert.equal(G.stufeNachLoslassen({ stufe: 'voll', dy: 460, v: 1.2, halbAbstand }), 'zu', 'schnell und über halb hinaus: zu');
  assert.equal(G.stufeNachLoslassen({ stufe: 'voll', dy: halbAbstand + G.SCHWELLE_PX, v: 0, halbAbstand }), 'zu', 'langsam, aber weit über halb hinaus: zu');
  assert.equal(G.stufeNachLoslassen({ stufe: 'voll', dy: 470, v: 0.1, halbAbstand }), 'halb', 'knapp über halb, langsam: halb');
  assert.equal(G.stufeNachLoslassen({ stufe: 'voll', dy: 900, v: 3 }), 'halb', 'ohne bekannten Abstand nie direkt zu');
});

test('Ziehen: Versatz folgt dem Finger zwischen voll (0) und halb, über voll hinaus gedämpft, nach unten frei (Schließen)', () => {
  assert.equal(G.versatzBeimZiehen.length, 2, 'K7 (Review): kein unbenutzter Parameter');
  assert.equal(G.versatzBeimZiehen(400, -100), 300);
  assert.equal(G.versatzBeimZiehen(0, 100), 100);
  assert.equal(G.versatzBeimZiehen(400, -500), -100 * G.GUMMI, 'über voll hinaus: Gummiband');
  assert.equal(G.versatzBeimZiehen(400, 100), 500, 'unter halb: folgt dem Finger (Schließen wie iOS)');
  assert.equal(G.versatzBeimZiehen(0, 600), 600, 'aus voll über halb hinaus: folgt dem Finger');
});

test('K2: Geschwindigkeit aus den letzten ~80 ms, null wenn der Finger vor dem Loslassen stillhält', () => {
  const p = [{ t: 0, y: 0 }, { t: 16, y: 10 }, { t: 32, y: 20 }, { t: 48, y: 40 }, { t: 64, y: 60 }, { t: 80, y: 80 }, { t: 96, y: 100 }];
  assert.ok(Math.abs(G.geschwindigkeit(p, 96) - (100 - 20) / (96 - 32)) < 1e-9, 'Mittel über das Fenster');
  assert.equal(G.geschwindigkeit(p, 96 + G.STILL_MS + 1), 0, 'stillgehalten');
  assert.equal(G.geschwindigkeit([{ t: 0, y: 0 }], 0), 0, 'nur ein Punkt');
  const langsamDannStopp = [{ t: 0, y: 0 }, { t: 300, y: 30 }, { t: 316, y: 40 }];
  assert.equal(G.geschwindigkeit(langsamDannStopp, 316 + 150), 0);
  assert.ok(G.geschwindigkeit([{ t: 0, y: 0 }, { t: 10, y: -20 }], 10) < -1, 'nach oben negativ');
});

test('K3: Totzone in beide Richtungen; ein Tippen mit Zittern startet keinen Zug', () => {
  assert.equal(G.richtung(1, 2), null);
  assert.equal(G.richtung(0, G.ENTSCHEIDUNG_PX - 1), null);
  assert.equal(G.richtung(0, -(G.ENTSCHEIDUNG_PX - 1)), null);
  assert.equal(G.richtung(0, G.ENTSCHEIDUNG_PX), 'senkrecht');
  assert.equal(G.richtung(2, -G.ENTSCHEIDUNG_PX), 'senkrecht');
  assert.equal(G.richtung(G.ENTSCHEIDUNG_PX, 3), 'waagrecht');
  assert.equal(G.richtung(-9, 8), 'waagrecht');
});

test('Fokus-Ebene am Handy: Geste verdrahtet, Touch nicht passiv (sonst greift preventDefault nicht), Seite gesperrt', () => {
  const fk = lies('components/FokusKarte.tsx');
  assert.match(fk, /from '\.\.\/lib\/blatt-geste'/, 'FokusKarte nutzt die Regeln aus lib/blatt-geste.ts');
  assert.match(fk, /addEventListener\('touchmove', [^)]*\{ passive: false \}\)/, 'touchmove nicht passiv');
  assert.match(fk, /preventDefault\(\)/);
  const css = lies('styles/fundament.css');
  assert.match(css, /\.fokus\.is-voll/, 'Stufe „voll“ hat eine Lage');
  assert.match(css, /transition: transform/, 'S3: Verschiebung statt Höhe animiert');
  assert.doesNotMatch(css, /transition: height/, 'S3: keine Höhe animiert');
  assert.doesNotMatch(fk, /style\.height/, 'S3: Ziehen setzt keine Höhe');
  assert.match(fk, /style\.transform/, 'S3: Ziehen verschiebt das Blatt');
  assert.match(css, /overscroll-behavior: (none|contain)/, 'Blatt gibt Überlauf nicht weiter');
  assert.match(css, /\.app\[data-fokus='1'\] \.dock > \* \{ pointer-events: none; \}/, 'unsichtbare Suche unter dem Blatt nimmt keine Berührung an');
});

test('S1: Griff ist ein Button mit aria-expanded und Beschriftung je Stufe, nur am Handy sichtbar', () => {
  const fk = lies('components/FokusKarte.tsx');
  assert.match(fk, /<button[^>]*className="fokus__grip"/, 'Griff ist ein Button');
  assert.match(fk, /aria-expanded=\{/, 'aria-expanded');
  assert.match(fk, /Blatt ganz öffnen/); assert.match(fk, /Blatt verkleinern/);
  assert.doesNotMatch(fk, /fokus__grip" aria-hidden/, 'nicht mehr versteckt');
  const css = lies('styles/fundament.css');
  assert.match(css, /\.fokus__grip \{[^}]*height: 44px/, '44 px Tippfläche');
});

test('K7: Projekt-Blatt (ProjektSheet) schließt mit denselben Schwellen wie das Fokus-Blatt', () => {
  const ps = lies('components/ProjektSheet.tsx');
  assert.match(ps, /SCHWELLE_PX/); assert.match(ps, /SCHWELLE_V/);
  assert.doesNotMatch(ps, /d\.dy > 90/);
});

test('Code-Review: erster Finger über identifier, Hörer nur am Handy, is-zu als Zustand, Stufe vor dem Zeichnen zurück', () => {
  const fk = lies('components/FokusKarte.tsx');
  assert.match(fk, /identifier/, 'F1: der Zug folgt dem ersten Finger');
  assert.match(fk, /changedTouches/, 'F1: Ende und Bewegung über changedTouches');
  assert.match(fk, /addEventListener\('change'/, 'R2: Hörer folgen der Media Query');
  assert.match(fk, /is-zu' : ''/, 'R1: is-zu kommt aus dem React-Zustand');
  assert.doesNotMatch(fk, /classList\.add\('is-zu'\)/, 'R1: is-zu nicht von Hand gesetzt');
  assert.doesNotMatch(fk, /useEffect\(\(\) => \{ setStufe\('halb'\); \}/, 'K1: Stufe nicht erst nach dem Zeichnen zurücksetzen');
  assert.match(fk, /aria-controls=/, 'K5: Griff steuert die Liste');
  const css = lies('styles/fundament.css');
  assert.match(css, /\.fokus \.fokus__liste \{ touch-action: pan-y pinch-zoom;/, 'K4: Pinch-Zoom im Inhalt');
  assert.match(css, /touch-action: pinch-zoom;/, 'K4: auch das Blatt selbst lässt Pinch-Zoom zu (Zoom-Verhalten liegt am Dokument, touch-action wird bis dorthin geschnitten)');
});
