// Lage der Agenten-Etiketten am Handy: Das Etikett (Kapsel mit Name und Zustand) bleibt im freien Bereich der Bühne, also unter der
// Kopfzeile und über Griff, Suche und Navigation. Passt es auf der Wunschseite des Körpers nicht, wechselt es auf die andere Seite;
// passt es auf keiner, wird es in den freien Bereich geschoben. Rein gerechnet (geprüft in tests/darstellung.test.mjs); die Maße unten
// folgen den Regeln in styles/orbit3d.css und styles/v6.css (.o3tag, .o3tag__hit, .o3tag__pill, .o3tag--up). Der Browser-Test
// tests/iphone-darstellung.mjs misst die echten Kästen nach, damit Regeln und Maße nicht auseinanderlaufen.

export interface Rechteck { l: number; t: number; r: number; b: number }
export interface Punkt { x: number; y: number; /** Radius des Körpers in Pixeln */ r: number }
export interface Mass { w: number; h: number }
export interface EtikettLage { oben: boolean; /** Verschiebung der Kapsel (Pixel) */ sx: number; sy: number }

/** Luft zwischen Kapsel und seitlichem Rand des freien Bereichs */
export const RAND = 6;
/** Zurück auf die Wunschseite erst, wenn dort so viel Platz mehr ist (sonst springt das Etikett, wenn der Körper schwebt) */
export const HALTEN = 6;

/** Kasten der Kapsel ohne Verschiebung. Unten: unter der Trefferfläche (Höhe 2r + 16, mindestens 52), oben: 42 px über dem Körperrand beginnend. */
export function kapselKasten(p: Punkt, m: Mass, oben: boolean): Rechteck {
  const t = oben ? p.y - p.r - 42 : p.y - p.r - 9 + Math.max(2 * p.r + 16, 52);
  return { l: p.x - m.w / 2, t, r: p.x + m.w / 2, b: t + m.h };
}
const ueber = (k: Rechteck, f: Rechteck, luft = 0) => Math.max(f.t + luft - k.t, 0) + Math.max(k.b - (f.b - luft), 0);

/** `wunschOben`: Seite nach der Regel der Szene (Körper über dem Kern: Etikett oben). `bisher`: Seite im letzten Bild (für ruhiges Halten). */
export function platziere(p: Punkt, m: Mass, frei: Rechteck, wunschOben: boolean, bisher?: boolean): EtikettLage {
  // waagrecht: Kapsel ganz im freien Bereich; ist sie breiter als der Bereich, steht sie mittig darin
  const breit = frei.r - frei.l - 2 * RAND;
  const mitte = m.w >= breit ? (frei.l + frei.r) / 2 : Math.min(Math.max(p.x, frei.l + RAND + m.w / 2), frei.r - RAND - m.w / 2);
  const sx = mitte - p.x;
  const kW = kapselKasten(p, m, wunschOben), kA = kapselKasten(p, m, !wunschOben);
  const gewechselt = bisher !== undefined && bisher !== wunschOben;
  let oben: boolean;
  if (ueber(kW, frei, gewechselt ? HALTEN : 0) === 0) oben = wunschOben;
  else if (ueber(kA, frei) === 0) oben = !wunschOben;
  else oben = ueber(kW, frei) <= ueber(kA, frei) ? wunschOben : !wunschOben;
  const k = oben === wunschOben ? kW : kA;
  // senkrecht nur im Notfall schieben (keine Seite passt): zurück in den freien Bereich, oben hat Vorrang (die Kopfzeile ist bedienbar)
  let sy = 0;
  if (k.b > frei.b) sy = frei.b - k.b;
  if (k.t + sy < frei.t) sy = frei.t - k.t;
  return { oben, sx, sy };
}

/** Kasten der Kapsel mit der errechneten Lage (für Prüfungen) */
export function kastenMitLage(p: Punkt, m: Mass, l: EtikettLage): Rechteck {
  const k = kapselKasten(p, m, l.oben);
  return { l: k.l + l.sx, t: k.t + l.sy, r: k.r + l.sx, b: k.b + l.sy };
}
