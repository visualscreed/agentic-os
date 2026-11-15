// Lage der Etiketten (Projekte im Orbit) am Handy: Das Etikett (Kapsel mit Name und Zustand) bleibt im freien Bereich der Bühne, also unter der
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

// ───────── D1j: Seite der Projekt-Etiketten und Überdeckungen (SPEC 3.3) ─────────

/** Unterer Rand, den ein Etikett unter dem Körper freihält: Desktop das Dock (104 px), Handy der Griff mit Suche und Navigation (214 px) */
export const UNTEN_FREI = { desktop: 104, handy: 214 } as const;

/** Wunschseite: über dem Körper, wenn er oberhalb des Kerns steht oder unter ihm kein Platz ist (Etikett reicht bis r + 50 px unter die Mitte). */
export function wunschOben(p: Punkt, kernY: number, hoehe: number, desktop: boolean): boolean {
  return p.y < kernY - 6 || p.y + p.r + 50 > hoehe - (desktop ? UNTEN_FREI.desktop : UNTEN_FREI.handy);
}

/** Kasten eines Etiketts mit Tiefe `z` der Szene (kleiner = weiter vorn) */
export interface Kasten { id: string; l: number; t: number; r: number; b: number; z: number }
/** Hindernis; trägt es eine `id`, gilt es nicht für das Etikett mit dieser Kennung (das eigene Zahl-Abzeichen) */
export type Hindernis = Rechteck & { id?: string };

const schneidet = (a: Rechteck, b: Rechteck) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

/**
 * Überdeckungen auflösen: Etiketten nach `z` (vorn zuerst) einordnen; überdeckt eines ein schon gesetztes Etikett oder ein Hindernis
 * (HQ-Zeile, sichtbare Zahl-Abzeichen), wechselt es auf die andere Seite seines Körpers, aber nur, wenn dort frei ist. Gerechnet wird
 * immer von der Grundlage aus (nicht von den Wechseln der letzten Runde): stabil, kein Flackern. Liefert die Kennungen, die wechseln.
 */
export function loeseUeberdeckungen(basis: Kasten[], gegenseite: Map<string, Kasten>, fest: Hindernis[]): Set<string> {
  const gesetzt: Rechteck[] = []; const wechsel = new Set<string>();
  const frei = (k: Kasten) => !gesetzt.some((g) => schneidet(k, g)) && !fest.some((f) => f.id !== k.id && schneidet(k, f));
  for (const k of [...basis].sort((a, b) => a.z - b.z)) {
    if (frei(k)) { gesetzt.push(k); continue; }
    const g = gegenseite.get(k.id);
    if (g && frei(g)) { gesetzt.push(g); wechsel.add(k.id); } else gesetzt.push(k);
  }
  return wechsel;
}

/** Lage eines Etiketts am Desktop nach der Auflösung: `seite` = auf die Gegenseite gewechselt, `dx` = seitlicher Versatz der Kapsel (Pixel) */
export interface Lage { seite: boolean; dx: number }

/**
 * Desktop: wie `loeseUeberdeckungen`, mit einem dritten Ausweg. Sind Wunschseite und Gegenseite belegt, rückt die Kapsel seitlich aus,
 * so wenig wie nötig (höchstens `maxDx`, ganz im `rahmen`): zuerst auf der Wunschseite, dann auf der Gegenseite. Findet sich nichts,
 * bleibt sie auf der Wunschseite (das vordere Etikett liegt dann oben). Hindernisse: HQ-Zeile, fremde Zahl-Abzeichen und die Flächen der
 * Hülle (Navigation, Suche, Kapseln, offene Ebenen). Liefert die Lage je Kennung.
 */
export function ordneEtiketten(basis: Kasten[], gegenseite: Map<string, Kasten>, fest: Hindernis[], rahmen: Rechteck, maxDx: number): Map<string, Lage> {
  const gesetzt: Rechteck[] = []; const lage = new Map<string, Lage>();
  const im = (k: Rechteck) => k.l >= rahmen.l && k.r <= rahmen.r && k.t >= rahmen.t && k.b <= rahmen.b;
  const blocker = (k: Kasten): Rechteck[] => [...gesetzt.filter((g) => schneidet(k, g)), ...fest.filter((f) => f.id !== k.id && schneidet(k, f))];
  const schiebe = (k: Kasten, dx: number): Kasten => ({ ...k, l: k.l + dx, r: k.r + dx });
  for (const k of [...basis].sort((a, b) => a.z - b.z)) {
    const g = gegenseite.get(k.id);
    if (!blocker(k).length) { gesetzt.push(k); lage.set(k.id, { seite: false, dx: 0 }); continue; }
    if (g && !blocker(g).length) { gesetzt.push(g); lage.set(k.id, { seite: true, dx: 0 }); continue; }
    let best: { k: Kasten; seite: boolean; dx: number } | null = null;
    for (const [q, seite] of [[k, false], [g, true]] as const) {
      if (!q) continue;
      // Kandidaten: links bzw. rechts neben jedes Hindernis, das die Kapsel trifft; kleinster freier Versatz gewinnt
      const dxe = blocker(q).flatMap((b) => [b.l - 2 - q.r, b.r + 2 - q.l]).filter((d) => Math.abs(d) <= maxDx).sort((a, b) => Math.abs(a) - Math.abs(b));
      for (const dx of dxe) { const v = schiebe(q, dx); if (im(v) && !blocker(v).length) { if (!best || Math.abs(dx) < Math.abs(best.dx)) best = { k: v, seite, dx }; break; } }
    }
    if (best) { gesetzt.push(best.k); lage.set(k.id, { seite: best.seite, dx: best.dx }); } else { gesetzt.push(k); lage.set(k.id, { seite: false, dx: 0 }); }
  }
  return lage;
}
