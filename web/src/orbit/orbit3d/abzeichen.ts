// Design-Review 0.5.0, Befund 1: Zahl-Abzeichen weicht der HQ-Kapsel aus (3D). Reine Regel (testbar) plus DOM-Anwendung.

export interface Rechteck { left: number; right: number; top: number; bottom: number }

/** Rechtecke überlappen sich (mit `luft` px Abstand)? */
export const ueberlappt = (a: Rechteck, b: Rechteck, luft = 2): boolean =>
  !(a.right + luft <= b.left || a.left - luft >= b.right || a.bottom + luft <= b.top || a.top - luft >= b.bottom);

/** Spiegelung eines Rechtecks an der senkrechten Linie x = cx */
export const spiegel = (r: Rechteck, cx: number): Rechteck => ({ left: 2 * cx - r.right, right: 2 * cx - r.left, top: r.top, bottom: r.bottom });

/**
 * Soll das Abzeichen links stehen? `jetzt` = gemessenes Rechteck in der aktuellen Lage (`links` = Klasse gesetzt), `cx` = Mitte des
 * Körpers. Gerechnet wird von der Grundlage (rechts) aus: links nur, wenn rechts die Kapsel trifft und links frei ist. So springt die
 * Klasse nicht hin und her. Ohne Kapsel (Fokus) gilt die Grundlage.
 */
export function abzeichenLinks(jetzt: Rechteck, cx: number, kapsel: Rechteck | null, links: boolean): boolean {
  if (!kapsel) return false;
  const grund = links ? spiegel(jetzt, cx) : jetzt;
  return ueberlappt(grund, kapsel) && !ueberlappt(spiegel(grund, cx), kapsel);
}

/** Wendet die Regel auf alle Projekt-Etiketten der Bühne an (Klasse `o3tag--abz-links`, Stil in laeuft.css). */
export function abzeichenAusweichen(buehne: HTMLElement, kapsel: DOMRect | null): void {
  buehne.querySelectorAll<HTMLElement>('.o3tag--projekt').forEach((tag) => {
    const b = tag.querySelector<HTMLElement>('.o3tag__badge'); const hit = tag.querySelector<HTMLElement>('.o3tag__hit');
    const links = tag.classList.contains('o3tag--abz-links');
    if (!b || !hit || !b.getClientRects().length) { if (links) tag.classList.remove('o3tag--abz-links'); return; }
    const hr = hit.getBoundingClientRect();
    const soll = abzeichenLinks(b.getBoundingClientRect(), (hr.left + hr.right) / 2, kapsel, links);
    if (soll !== links) tag.classList.toggle('o3tag--abz-links', soll);
  });
}
