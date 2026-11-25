// D1j: Projekte im Orbit. Reine Funktionen: wer kreist (Teilnehmer), wo (Platz), in welcher Farbe und mit welchem Zeichen.
// Regeln: design-v10/SPEC.md, Abschnitte 3 bis 5 und 14.2 (der Server rechnet Platz, Farbe und Zeichen; die Oberfläche zeigt nur an).
import fs from 'node:fs';
import { farbSatz } from './config.mjs';

const satz = JSON.parse(fs.readFileSync(new URL('./projekt-farben.json', import.meta.url), 'utf8'));

/** Je Bahn höchstens so viele Projekte; danach beginnt die nächste Bahn. */
export const BAHN_PLAETZE = 10;
/** Bis zu dieser Zahl steht die innere Bahn als regelmäßiges Vieleck (gleitet beim Hinzufügen); darüber feste Plätze. */
export const VIELECK_BIS = 5;
/** Standard-Farbsatz (server/projekt-farben.json): je Eintrag [dunkel, hell, Körper]. */
export const SATZ = satz.satz;

/**
 * Platz eines Projekts. i = Platz-Index, n = Zahl der Teilnehmer. Winkel in Grad, −90 = oben.
 * n ≤ 5: regelmäßiges n-Eck, oben beginnend. n > 5: zehn feste Plätze je Bahn im Abstand von 36°; die ersten fünf stehen auf den
 * geraden Plätzen (dasselbe Fünfeck wie bei n = 5), 6 bis 10 füllen die Lücken. Ab dem 11. beginnt die nächste Bahn, um 18° versetzt.
 */
export function platz(i, n) {
  if (n <= VIELECK_BIS) return { index: i, bahn: 0, winkel: -90 + (360 * i) / Math.max(1, n) };
  const bahn = Math.floor(i / BAHN_PLAETZE), j = i % BAHN_PLAETZE, half = BAHN_PLAETZE / 2;
  const slot = j < half ? 2 * j : 2 * (j - half) + 1;
  return { index: i, bahn, winkel: -90 + (bahn % 2 ? 18 : 0) + (360 / BAHN_PLAETZE) * slot };
}
export const bahnen = (n) => (n <= VIELECK_BIS ? 1 : Math.ceil(n / BAHN_PLAETZE));

/** Zeichen aus dem Namen: zwei Wörter → zwei Anfangsbuchstaben, ein Wort → einer. Klammerzusätze zählen nicht. */
export function zeichenAus(name) {
  const w = String(name).replace(/\(.*?\)/g, ' ').split(/[\s\-–_/]+/).map((x) => x.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean);
  if (!w.length) return '?';
  const up = (s) => s.charAt(0).toLocaleUpperCase('de-DE');
  return w.length > 1 ? up(w[0]) + up(w[1]) : up(w[0]);
}
/** Register-Feld `zeichen`: ein oder zwei Buchstaben oder Ziffern; sonst null (dann gilt die Ableitung aus dem Namen). */
export const pruefeZeichen = (z) => (typeof z === 'string' && /^[\p{L}\p{N}]{1,2}$/u.test(z.trim()) ? z.trim().toLocaleUpperCase('de-DE') : null);

// Offen = Fragen und Freigaben, die auf eine Entscheidung warten. Infos und Aufträge (Phase 2: an ein Projekt, nicht an den Nutzer) zählen nicht.
const offenFuer = (inbox, slug) => inbox.filter((e) => e.projekt === slug && e.status === 'offen' && e.art !== 'info' && e.art !== 'auftrag');

/**
 * Teilnehmer in Register-Reihenfolge, daraus der Platz-Index. Bewegung = offene Frage oder ein Orbit-Objekt des Projekts
 * (die Objekte sind schon auf 7 Tage begrenzt). aktiv: kreist immer. pausiert: hält den Platz, sichtbar nur mit Bewegung.
 * abgeschlossen: nur mit Bewegung (gedämpft), sonst gibt es den Platz frei. Seit 0.5.0 (D1l) ist auch „in Arbeit“ Bewegung
 * (`arbeit`: Map<slug, { laeuft, laeufe }> aus server/laeufe.mjs).
 */
export function teilnehmer({ projekte, inbox, objekte, arbeit = null }) {
  const out = [];
  for (const p of projekte) {
    const regt = offenFuer(inbox, p.slug).length > 0 || objekte.some((o) => (o.gruppe ?? o.projekt) === p.slug)
      || Boolean(arbeit && arbeit.get(p.slug)?.laeuft); // D1l (L8): laufende Arbeit zählt wie Bewegung
    if (p.status === 'abgeschlossen' && !regt) continue;
    out.push({ p, index: out.length, sichtbar: p.status === 'aktiv' || regt, gedaempft: p.status !== 'aktiv' });
  }
  return out;
}

/**
 * Lage der sichtbaren Projekte im Orbit (Register-Reihenfolge). `neu` setzt der Kern-Handler (Aufgabe 2).
 * D1l: `laeuft` und `laeufe` (volle Fassung; die lesende Instanz entfernt `laeufe` im Kern-Handler, server/laeufe.mjs nurLaeuft).
 */
export function projektLage({ projekte, inbox, objekte, jetzt, arbeit = null }) {
  const t = teilnehmer({ projekte, inbox, objekte, arbeit });
  const n = t.length;
  return t.filter((x) => x.sichtbar).map(({ p, index, gedaempft }) => {
    const eigen = farbSatz(p.farbe);
    const off = offenFuer(inbox, p.slug);
    const ueberfaellig = off.filter((e) => e.frist && Date.parse(e.frist) < jetzt).length;
    return {
      slug: p.slug, name: p.name, status: p.status,
      platz: platz(index, n),
      farbe: eigen ? [eigen[0], eigen[1], eigen[2] ?? eigen[1]] : [...SATZ[index % SATZ.length].farbe],
      zeichen: pruefeZeichen(p.zeichen) ?? zeichenAus(p.name),
      gedaempft, offen: off.length, ueberfaellig, zustand: off.length ? 'wartet' : 'bereit',
      laeuft: Boolean(arbeit && arbeit.get(p.slug)?.laeuft), laeufe: (arbeit && arbeit.get(p.slug)?.laeufe) || [],
    };
  });
}
