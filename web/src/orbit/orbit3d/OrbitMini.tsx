// Mini-Karte im Fokus (D1j): die Bahnen von oben, das HQ in der Mitte, alle Projekte an ihrem Platz; das gewählte ist hervorgehoben.
// Antippen wechselt das Projekt, das gewählte nochmal antippen = zurück zur Übersicht. Ab zwei Bahnen wird die Karte größer (184 × 128),
// damit die Ziele mindestens 28 px groß bleiben (WCAG 2.5.8: 24 px).
import type { CSSProperties } from 'react';
import type { ProjektLage } from '../../api/typen';
import { bahnenVon, zeile } from '../../data/projekte';
import { ProjektMark } from '../../components/ProjektMark';

const MASS = { normal: { W: 132, H: 92, B: [[50, 31]] }, dicht: { W: 184, H: 128, B: [[50, 33], [78, 52]] } } as const;

export function OrbitMini({ lage, aktiv, onPick, onBack }: { lage: readonly ProjektLage[]; aktiv: string; onPick: (slug: string) => void; onBack: () => void }) {
  const bahnen = bahnenVon(lage); const dicht = bahnen > 1;
  const M = dicht ? MASS.dicht : MASS.normal; const CX = M.W / 2, CY = M.H / 2 + 1;
  const bahn = (b: number) => M.B[Math.min(M.B.length - 1, b)];
  return (
    <nav className={`omini${dicht ? ' omini--dicht' : ''}`} aria-label="Projekt wechseln" style={{ width: M.W, height: M.H }}>
      <svg className="omini__bahn" viewBox={`0 0 ${M.W} ${M.H}`} aria-hidden="true" focusable="false">
        {Array.from({ length: bahnen }, (_, b) => <ellipse key={b} cx={CX} cy={CY} rx={bahn(b)[0]} ry={bahn(b)[1]} />)}
        <circle cx={CX} cy={CY} r="3.5" className="omini__kern" />
      </svg>
      {lage.map((l) => {
        const a = (l.platz.winkel * Math.PI) / 180; const on = l.slug === aktiv; const [rx, ry] = bahn(l.platz.bahn);
        return (
          <button key={l.slug} type="button" className={`omini__a orb--${l.zustand}${on ? ' is-on' : ''}`} style={{ left: CX + rx * Math.cos(a), top: CY + ry * Math.sin(a) } as CSSProperties} aria-pressed={on}
            aria-label={`${l.name}, ${zeile(l)}${on ? ', zurück zur Übersicht' : ''}`} onClick={() => (on ? onBack() : onPick(l.slug))}>
            <ProjektMark l={l} size={on ? 26 : dicht ? 20 : 22} />
          </button>
        );
      })}
    </nav>
  );
}
