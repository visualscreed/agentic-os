// 2D-Fassung der Orbit-Bühne: sofort da, ohne Canvas. Sie ist der Stand beim Laden und der Rückfall (Bewegung reduziert, Datensparen,
// kein WebGL, Software-Grafik, Akku, zu langsam). Agenten und Kern sind echte Schaltflächen; Antippen öffnet das Blatt des Agenten.
import { useEffect, useState, type CSSProperties } from 'react';
import type { AgentLage } from '../api/typen';
import { ZUSTAND_KURZ } from '../data/ableitungen';
import { Icon } from '../components/Icon';
import { AgentMark } from '../components/AgentGlyph';

/** Zählt beim ersten Erscheinen hoch (700 ms). Ruhefassung: sofort der Endwert. */
export function useCountUp(target: number, ms = 700) {
  const [v, setV] = useState(target);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || target === 0) { setV(target); return; }
    let raf = 0; const t0 = performance.now(); setV(0);
    const step = (t: number) => { const p = Math.min(1, (t - t0) / ms); setV(Math.round(target * (1 - Math.pow(1 - p, 3)))); if (p < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, ms]);
  return v;
}

// Plätze auf der Bahn (Prozent der Bühne): fünf im Fünfeck, oben beginnend; bei anderer Anzahl gleichmäßig verteilt
const WINKEL = [-90, -18, 54, 126, 198];
const RX = 37, RY = 33, CY = 47;
export const orbPos = (i: number, n: number) => {
  const a = ((n === 5 ? WINKEL[i] : -90 + (360 / Math.max(1, n)) * i) * Math.PI) / 180;
  return { x: 50 + RX * Math.cos(a), y: CY + RY * Math.sin(a) };
};

interface Props { lage: readonly AgentLage[]; wartet: number; ueber: number; treffer: ReadonlySet<string>; aktiv: string | null; onAgent: (id: string) => void; onKern: () => void }

export function Stage({ lage, wartet, ueber, treffer, aktiv, onAgent, onKern }: Props) {
  const n = useCountUp(wartet);
  const ruhig = wartet === 0;
  return (
    <div className={`stage${ruhig ? ' stage--ruhig' : ''}${ueber ? ' stage--dringend' : ''}`} role="group" aria-label="Agenten-Team, Zustand auf einen Blick">
      <div className="stage__sweep" aria-hidden="true" />
      <svg className="stage__svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <ellipse className="stage__orbit" cx="50" cy={CY} rx={RX} ry={RY} />
        <ellipse className="stage__orbit stage__orbit--in" cx="50" cy={CY} rx={RX - 18} ry={RY - 16} />
        {lage.map((l, i) => {
          if (!l.offen) return null;
          const p = orbPos(i, lage.length);
          return <line key={l.agent.id} className="stage__beam" x1={p.x} y1={p.y} x2="50" y2={CY} vectorEffect="non-scaling-stroke" />;
        })}
      </svg>
      <button type="button" className={`core${ruhig ? ' core--ruhig' : ''}`} onClick={onKern}>
        <span className="core__glow" aria-hidden="true" />
        <span className="core__num">{ruhig ? <Icon name="check" size={40} /> : n}</span>
        <span className="core__label">{ruhig ? 'alles ruhig' : wartet === 1 ? 'wartet auf dich' : 'warten auf dich'}</span>
        <span className="sr-only">{ueber ? `, ${ueber} überfällig` : ''}. Zur Inbox</span>
      </button>
      {lage.map((l, i) => {
        const p = orbPos(i, lage.length);
        const extra = `${l.offen ? `${l.offen} ${l.offen === 1 ? 'Frage' : 'Fragen'} offen. ` : ''}Details öffnen`;
        return (
          <div key={l.agent.id} className="orbslot" style={{ left: `${p.x}%`, top: `${p.y}%`, '--i': i } as CSSProperties}>
            <button type="button" className={`orb orb--${l.zustand}${treffer.has(l.agent.id) ? ' is-treffer' : ''}`} data-id={l.agent.id} aria-pressed={aktiv === l.agent.id} onClick={() => onAgent(l.agent.id)}>
              <span className="orb__disc" aria-hidden="true">
                <span className="orb__glow" /><span className="orb__ring" /><span className="orb__pulse" />
                <AgentMark id={l.agent.id} size={40} className="orb__mark" />
              </span>
              {l.offen > 0 && <span className="orb__badge" aria-hidden="true">{l.offen}</span>}
              <span className="orb__name">{l.agent.name}</span>
              <span className="orb__state">{ZUSTAND_KURZ[l.zustand]}</span>
              <span className="sr-only">, {extra}</span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
