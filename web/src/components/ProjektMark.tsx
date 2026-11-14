// D1j: Marke eines Projekts (Etikett, Leiste, Fokus, Blatt, Mini-Karte, 2D-Scheibe): runde Glasmarke in der Projektfarbe mit dem Zeichen
// (1–2 Buchstaben). Wie die Agenten-Marke trägt sie Farbe UND Zeichen, nie nur Farbe. Farben kommen als --id-d/--id-h/--id-k per CSSOM
// (React-`style`, keine Inline-Stile im HTML), Stile in styles/projekte-orbit.css (dunkel) und stimmung-hell.css (hell). SPEC 3.4.
import type { CSSProperties } from 'react';
import type { ProjektLage } from '../api/typen';
import { projVariablen } from '../data/projekte';

/** Anteil des Zeichens an der Markengröße: zwei Zeichen 0,42, eines 0,52 */
const zeichenAnteil = (z: string) => ([...z].length > 1 ? 0.42 : 0.52);

export function ProjektMark({ l, size, className = '' }: { l: Pick<ProjektLage, 'zeichen' | 'farbe' | 'gedaempft' | 'name'>; size: number; className?: string }) {
  const stil = { ...projVariablen(l), '--sz': size + 'px', '--zf': zeichenAnteil(l.zeichen) } as CSSProperties;
  return (
    <span className={`pmark idc${l.gedaempft ? ' pmark--ged' : ''}${className ? ' ' + className : ''}`} style={stil} aria-hidden="true">
      <span className="pmark__z">{l.zeichen}</span>
    </span>
  );
}
