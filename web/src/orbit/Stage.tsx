// 2D-Fassung der Orbit-Bühne: sofort da, ohne Canvas. Sie ist der Stand beim Laden und der Rückfall (Bewegung reduziert, Datensparen,
// kein WebGL, Software-Grafik, Akku, zu langsam). Agenten und Kern sind echte Schaltflächen; Antippen öffnet das Blatt des Agenten.
import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { AgentLage } from '../api/typen';
import { ZUSTAND_KURZ } from '../data/ableitungen';
import { Icon } from '../components/Icon';
import { AgentMark, idStyle } from '../components/AgentGlyph';
import { identitaetVon } from '../config/identitaeten';

/** Zahl am Kern: zählt beim ersten Erscheinen hoch (700 ms). Schreibt nur den Text dieses einen Elements, die Bühne wird dabei
 *  nicht neu aufgebaut (sonst kostet jedes Bild der Animation einen Durchlauf über alle Agenten). Ruhefassung: sofort der Endwert. */
export function Zaehler({ ziel, ms = 700 }: { ziel: number; ms?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || ziel === 0) { el.textContent = String(ziel); return; }
    let raf = 0; let alt = 0; const t0 = performance.now(); el.textContent = '0';
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / ms); const v = Math.round(ziel * (1 - Math.pow(1 - p, 3)));
      if (v !== alt) { alt = v; el.textContent = String(v); }
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); el.textContent = String(ziel); };
  }, [ziel, ms]);
  return <span ref={ref} />;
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
        <span className="core__num">{ruhig ? <Icon name="check" size={40} /> : <Zaehler ziel={wartet} />}</span>
        <span className="core__label">{ruhig ? 'alles ruhig' : wartet === 1 ? 'wartet auf dich' : 'warten auf dich'}</span>
        <span className="sr-only">{ueber ? `, ${ueber} überfällig` : ''}. Zur Inbox</span>
      </button>
      {lage.map((l, i) => {
        const p = orbPos(i, lage.length);
        const extra = `${l.offen ? `${l.offen} ${l.offen === 1 ? 'Frage' : 'Fragen'} offen. ` : ''}Details öffnen`;
        return (
          <div key={l.agent.id} className="orbslot" style={{ left: `${p.x}%`, top: `${p.y}%`, '--i': i } as CSSProperties}>
            <button type="button" className={`orb orb--${l.zustand}${treffer.has(l.agent.id) ? ' is-treffer' : ''}`} data-id={l.agent.id} aria-pressed={aktiv === l.agent.id} onClick={() => onAgent(l.agent.id)} style={idStyle(identitaetVon(lage, l.agent.id))}>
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
