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
  assert.equal(G.stufeNachLoslassen({ stufe: 'halb', dy: 120, v: 1 }), 'halb', 'nach unten bleibt halb (schließt nicht)');
  assert.equal(G.stufeNachLoslassen({ stufe: 'voll', dy: G.SCHWELLE_PX, v: 0 }), 'halb');
  assert.equal(G.stufeNachLoslassen({ stufe: 'voll', dy: 15, v: 0.9 }), 'halb');
  assert.equal(G.stufeNachLoslassen({ stufe: 'voll', dy: -200, v: -2 }), 'voll');
  assert.equal(G.stufeNachLoslassen({ stufe: 'voll', dy: 10, v: 0.1 }), 'voll');
});

test('Ziehen: Höhe folgt dem Finger zwischen halb und voll, darüber hinaus gedämpft', () => {
  assert.equal(G.hoeheBeimZiehen(400, -100, 400, 800), 500);
  assert.equal(G.hoeheBeimZiehen(800, 100, 400, 800), 700);
  assert.equal(G.hoeheBeimZiehen(400, -500, 400, 800), 800 + 100 * G.GUMMI);
  assert.equal(G.hoeheBeimZiehen(400, 100, 400, 800), 400 - 100 * G.GUMMI);
});

test('Fokus-Ebene am Handy: Geste verdrahtet, Touch nicht passiv (sonst greift preventDefault nicht), Seite gesperrt', () => {
  const fk = lies('components/FokusKarte.tsx');
  assert.match(fk, /from '\.\.\/lib\/blatt-geste'/, 'FokusKarte nutzt die Regeln aus lib/blatt-geste.ts');
  assert.match(fk, /addEventListener\('touchmove', [^)]*\{ passive: false \}\)/, 'touchmove nicht passiv');
  assert.match(fk, /preventDefault\(\)/);
  const css = lies('styles/fundament.css');
  assert.match(css, /\.fokus\.is-voll/, 'Stufe „voll“ hat eine Höhe');
  assert.match(css, /overscroll-behavior: (none|contain)/, 'Blatt gibt Überlauf nicht weiter');
  assert.match(css, /\.app\[data-fokus='1'\] \.dock > \* \{ pointer-events: none; \}/, 'unsichtbare Suche unter dem Blatt nimmt keine Berührung an');
});
