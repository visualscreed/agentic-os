// Mini-Karte im Fokus: zeigt die Bahn von oben, die Agenten an ihrem Platz, der gewählte ist hervorgehoben.
// Antippen wechselt den Agenten, den gewählten nochmal antippen = zurück zur Übersicht.
import type { AgentLage } from '../../api/typen';
import { ZUSTAND_KURZ } from '../../data/ableitungen';
import { AgentMark } from '../../components/AgentGlyph';
import { agentWinkel } from './scene';

const W = 132, H = 92, CX = 66, CY = 47, RX = 50, RY = 31;
export function OrbitMini({ lage, aktiv, onPick, onBack }: { lage: readonly AgentLage[]; aktiv: string; onPick: (id: string) => void; onBack: () => void }) {
  return (
    <nav className="omini" aria-label="Agent wechseln" style={{ width: W, height: H }}>
      <svg className="omini__bahn" viewBox={`0 0 ${W} ${H}`} aria-hidden="true" focusable="false"><ellipse cx={CX} cy={CY} rx={RX} ry={RY} /><circle cx={CX} cy={CY} r="3" className="omini__kern" /></svg>
      {lage.map((l, i) => {
        const a = (agentWinkel(i) * Math.PI) / 180; const on = l.agent.id === aktiv;
        return (
          <button key={l.agent.id} type="button" className={`omini__a orb--${l.zustand}${on ? ' is-on' : ''}`} style={{ left: CX + RX * Math.cos(a), top: CY + RY * Math.sin(a) }} aria-pressed={on}
            aria-label={`${l.agent.name}, ${ZUSTAND_KURZ[l.zustand]}${on ? ', zurück zur Übersicht' : ''}`} onClick={() => (on ? onBack() : onPick(l.agent.id))}>
            <AgentMark id={l.agent.id} size={on ? 26 : 20} />
          </button>
        );
      })}
    </nav>
  );
}
