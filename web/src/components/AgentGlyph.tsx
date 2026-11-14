// Glyphe und Marke eines Agenten: SVG-Pfad der Rolle, Form (form2d) und Farbe (--idc je Stimmung), alles aus der Identitäts-Konfiguration.
// Die Marke trägt die Identität im DOM (Listen, Mini-Karte, Karten, 2D-Fassung): Form plus Glyphe plus Farbe, nie nur Farbe.
import type { CSSProperties } from 'react';
import { useKern } from '../data/Daten';
import { urheberVon } from '../config/identitaeten';
import { idVariablen, type Identitaet } from '../data/identitaet';

/** Identität eines Urhebers (D1j): auch Kennungen, die nicht mehr in der Agentenliste stehen, behalten Form und Farbe ihrer Rolle */
export function useIdentitaet(id: string): Identitaet { return urheberVon(useKern().agenten, id); }
/** Setzt --id-d / --id-h (die Klasse .idc wählt je nach Stimmung) und --id-k (Körperton für Flächen: 2D-Scheiben, Rollen-Marke in Hell).
 *  Stile kommen per CSSOM an das Element (CSP ohne Inline-Stile). */
export const idStyle = (i: Identitaet) => idVariablen(i) as CSSProperties;

export function AgentGlyph({ id, size = 18, className = '' }: { id: string; size?: number; className?: string }) {
  const i = useIdentitaet(id);
  return <svg viewBox="0 0 24 24" width={size} height={size} className={`ic agl ${className}`} aria-hidden="true" focusable="false"><path d={i.glyphe} /></svg>;
}

export function AgentMark({ id, size = 28, className = '' }: { id: string; size?: number; className?: string }) {
  const i = useIdentitaet(id);
  return <span className={`amark idc fm-${i.form2d} ${className}`} style={{ ...idStyle(i), '--sz': size + 'px' } as CSSProperties} aria-hidden="true"><AgentGlyph id={id} size={Math.round(size * .56)} /></span>;
}
