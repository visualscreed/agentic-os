// Wischgeste auf dem Projekt-Blatt am Handy (Fokus-Ebene unten, Fehler 24.11.2026): Ein Wisch nach oben zieht genau dieses Blatt auf
// volle Höhe; ein Wisch geht nie an die Seite dahinter (sonst schiebt sich das Blatt „Lage und Inbox“ von Heute darüber).
// Rein und ohne DOM, damit tests/blatt-geste.test.mjs die Regeln prüfen kann. Verdrahtet in components/FokusKarte.tsx.
//
// Vorbild iOS-Blatt mit zwei Stufen: In der halben Stufe gehört jede senkrechte Bewegung dem Blatt (erst aufziehen, dann lesen).
// In der vollen Stufe scrollt der Inhalt selbst; nach unten ziehen am Kopf oder am Anfang des Inhalts bringt das Blatt zurück auf halb.
// In der halben Stufe schließt ein Wisch nach unten die Fokus-Ebene (S2, Entscheidung 25.11.2026: „Ja, schließen wie iOS“).
// Was weder Blatt noch Inhalt aufnehmen kann (Inhalt am Ende), wird gesperrt statt an die Seite weitergegeben.

export type Stufe = 'halb' | 'voll';
/** Ergebnis nach dem Loslassen: eine Stufe oder `zu` (Fokus-Ebene schließt wie mit dem X). */
export type Ziel = Stufe | 'zu';
/** Wer eine Bewegung bekommt: das Blatt (zieht mit dem Finger), der Inhalt (scrollt selbst) oder niemand (gesperrt). */
export type Empfaenger = 'blatt' | 'inhalt' | 'sperre';
/** Scroll-Lage des Inhalts: scrollTop, scrollHeight, clientHeight */
export interface ScrollLage { oben: number; hoehe: number; sicht: number }

/** Ab diesem Weg (px, waagrecht oder senkrecht) entscheidet sich, wer die Bewegung bekommt; darunter bleibt es ein Tippen. */
export const ENTSCHEIDUNG_PX = 6;
/** Geschwindigkeit: Mittel über die letzten FENSTER_MS; hält der Finger vor dem Loslassen länger als STILL_MS still, zählt sie 0. */
export const FENSTER_MS = 80;
export const STILL_MS = 100;
/** Ab diesem Weg (px) bzw. dieser Geschwindigkeit (px/ms) wechselt die Stufe beim Loslassen. */
export const SCHWELLE_PX = 48;
export const SCHWELLE_V = 0.45;
/** Über die Grenzen hinaus folgt das Blatt nur gedämpft (Gummiband). */
export const GUMMI = 0.2;

export const amAnfang = (l: ScrollLage) => l.oben <= 0;
export const amEnde = (l: ScrollLage) => l.oben + l.sicht >= l.hoehe - 1;

/** Wer bekommt die Bewegung? `dy` < 0: Finger nach oben. `imInhalt`: Die Bewegung begann im scrollbaren Inhalt (nicht am Griff oder Kopf). */
export function empfaenger({ stufe, imInhalt, liste, dy }: { stufe: Stufe; imInhalt: boolean; liste: ScrollLage; dy: number }): Empfaenger {
  if (!imInhalt || stufe === 'halb') return 'blatt';
  if (dy > 0) return amAnfang(liste) ? 'blatt' : 'inhalt';
  return amEnde(liste) ? 'sperre' : 'inhalt';
}

/** Totzone (K3): erst ab ENTSCHEIDUNG_PX in eine Richtung zählt eine Bewegung; Zittern beim Tippen bleibt `null`. */
export function richtung(dx: number, dy: number): 'waagrecht' | 'senkrecht' | null {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (Math.max(ax, ay) < ENTSCHEIDUNG_PX) return null;
  return ax > ay ? 'waagrecht' : 'senkrecht';
}

/** Geschwindigkeit beim Loslassen (K2) in px/ms (< 0 nach oben) aus Punkten `{ t, y }` (älteste zuerst) und dem Zeitpunkt `tEnde`. */
export function geschwindigkeit(punkte: { t: number; y: number }[], tEnde: number): number {
  const n = punkte.length; if (n < 2) return 0;
  const letzter = punkte[n - 1];
  if (tEnde - letzter.t > STILL_MS) return 0;
  let i = punkte.findIndex((q) => q.t > letzter.t - FENSTER_MS);
  if (i === n - 1) i = n - 2; // nur ein Punkt im Fenster: Schritt davor dazunehmen
  const a = punkte[i]; const dt = letzter.t - a.t;
  return dt > 0 ? (letzter.y - a.y) / dt : 0;
}

/**
 * Ziel nach dem Loslassen: `dy` = gesamter Weg (px, < 0 nach oben), `v` = Geschwindigkeit am Ende (px/ms, < 0 nach oben),
 * `halbAbstand` = Weg von voll bis halb (px). Weg und Wurf zählen nur in die Richtung, in der das Blatt gerade liegt:
 * halb → voll nur oberhalb von halb, halb → zu nur unterhalb. Aus voll geht es eine Stufe nach unten (halb); direkt zu nur, wenn das
 * Blatt schon unter halb liegt und dort selbst die Schwelle schafft (weit genug oder noch im Wurf nach unten). Ein Wurf gegen die
 * Richtung (|v| ≥ SCHWELLE_V) nimmt den Weg zurück: Das Blatt federt in seine Stufe.
 */
export function stufeNachLoslassen({ stufe, dy, v, halbAbstand = Infinity }: { stufe: Stufe; dy: number; v: number; halbAbstand?: number }): Ziel {
  // Wer zuletzt deutlich gegen die Richtung wirft, nimmt die Bewegung zurück
  const ueber = (weg: number, tempo: number) => weg > 0 && tempo > -SCHWELLE_V && (weg >= SCHWELLE_PX || tempo >= SCHWELLE_V);
  if (stufe === 'halb') {
    if (ueber(-dy, -v)) return 'voll';
    if (ueber(dy, v)) return 'zu';
    return 'halb';
  }
  if (!ueber(dy, v)) return 'voll';
  return ueber(dy - halbAbstand, v) ? 'zu' : 'halb';
}

/**
 * Versatz des Blatts beim Ziehen (px nach unten, 0 = voll, `halb` = halbe Stufe), `start` = Versatz zu Beginn.
 * Über voll hinaus folgt es gedämpft (Gummiband), nach unten folgt es dem Finger, auch unter halb (dort schließt es beim Loslassen).
 */
export function versatzBeimZiehen(start: number, dy: number, _halb?: number): number {
  const y = start + dy;
  return y < 0 ? y * GUMMI : y;
}
