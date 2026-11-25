// Wischgeste auf dem Projekt-Blatt am Handy (Fokus-Ebene unten, Fehler 24.11.2026): Ein Wisch nach oben zieht genau dieses Blatt auf
// volle Höhe; ein Wisch geht nie an die Seite dahinter (sonst schiebt sich das Blatt „Lage und Inbox“ von Heute darüber).
// Rein und ohne DOM, damit tests/blatt-geste.test.mjs die Regeln prüfen kann. Verdrahtet in components/FokusKarte.tsx.
//
// Vorbild iOS-Blatt mit zwei Stufen: In der halben Stufe gehört jede senkrechte Bewegung dem Blatt (erst aufziehen, dann lesen).
// In der vollen Stufe scrollt der Inhalt selbst; nach unten ziehen am Kopf oder am Anfang des Inhalts bringt das Blatt zurück auf halb.
// Was weder Blatt noch Inhalt aufnehmen kann (Inhalt am Ende), wird gesperrt statt an die Seite weitergegeben.

export type Stufe = 'halb' | 'voll';
/** Wer eine Bewegung bekommt: das Blatt (zieht mit dem Finger), der Inhalt (scrollt selbst) oder niemand (gesperrt). */
export type Empfaenger = 'blatt' | 'inhalt' | 'sperre';
/** Scroll-Lage des Inhalts: scrollTop, scrollHeight, clientHeight */
export interface ScrollLage { oben: number; hoehe: number; sicht: number }

/** Ab diesem Weg (px) entscheidet sich, wer die Bewegung bekommt; darunter bleibt es ein Tippen. */
export const ENTSCHEIDUNG_PX = 6;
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

/** Stufe nach dem Loslassen: `dy` = gesamter Weg (px, < 0 nach oben), `v` = Geschwindigkeit am Ende (px/ms, < 0 nach oben). */
export function stufeNachLoslassen({ stufe, dy, v }: { stufe: Stufe; dy: number; v: number }): Stufe {
  if (stufe === 'halb' && (dy <= -SCHWELLE_PX || v <= -SCHWELLE_V)) return 'voll';
  if (stufe === 'voll' && (dy >= SCHWELLE_PX || v >= SCHWELLE_V)) return 'halb';
  return stufe;
}

/** Höhe des Blatts während des Ziehens: folgt dem Finger zwischen `min` (halb) und `max` (voll), darüber hinaus gedämpft. */
export function hoeheBeimZiehen(start: number, dy: number, min: number, max: number): number {
  const h = start - dy;
  if (h > max) return max + (h - max) * GUMMI;
  if (h < min) return min - (min - h) * GUMMI;
  return h;
}
