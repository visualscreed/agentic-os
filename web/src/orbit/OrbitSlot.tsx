// Slot der Orbit-Bühne auf „Heute“: baut die Props aus Daten und Oberflächen-Zustand und reicht sie an die eingehängte Bühne.
import { Component, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApp } from '../app/AppContext';
import { useKern } from '../data/Daten';
import { lageVon, ueberfaellig, wartet } from '../data/ableitungen';
import { inArbeitZahl } from '../data/projekte';
import { OrbitBuehne } from './buehne';
import { OrbitPlatzhalter } from './OrbitPlatzhalter';
import type { OrbitProps } from './schnittstelle';

/** Wirft die eingehängte Bühne einen Fehler, bleibt der Platzhalter stehen (die Seite fällt nie aus). */
class Fang extends Component<{ ersatz: ReactNode; children: ReactNode }, { err: boolean }> {
  state = { err: false };
  static getDerivedStateFromError() { return { err: true }; }
  render() { return this.state.err ? this.props.ersatz : this.props.children; }
}

function useStimmung(): 'dunkel' | 'hell' {
  const [s, setS] = useState<'dunkel' | 'hell'>(() => (document.documentElement.dataset.theme === 'hell' ? 'hell' : 'dunkel'));
  useEffect(() => { const f = () => setS(document.documentElement.dataset.theme === 'hell' ? 'hell' : 'dunkel'); const mo = new MutationObserver(f); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); return () => mo.disconnect(); }, []);
  return s;
}

export function OrbitSlot() {
  const k = useKern();
  const { orbitKinds, orbitHits, orbitZeige, orbitHover, fokusProjekt, setFokusProjekt, fokusSel, setFokusSel, openObj, rufeInbox, setProjektSheet } = useApp();
  const stimmung = useStimmung();
  const props = useMemo<OrbitProps>(() => ({
    daten: { projekte: k.orbit.projekte, objekte: k.orbit.objekte, tage: k.orbit.tage, wartet: wartet(k).length, ueberfaellig: ueberfaellig(k).length, lage: lageVon(k), live: k.system.agenten_live, hq: k.orbit.hq ?? { laeuft: false }, inArbeit: inArbeitZahl(k) },
    zustand: { artFilter: orbitKinds, treffer: orbitHits, fokusProjekt, auswahl: fokusSel, hover: orbitHover, zeige: orbitZeige, stimmung },
    aktionen: { setzeFokusProjekt: setFokusProjekt, setzeAuswahl: setFokusSel, oeffne: (o) => openObj(o.ziel), oeffneInbox: rufeInbox, oeffneProjekt: setProjektSheet },
  }), [k, orbitKinds, orbitHits, fokusProjekt, fokusSel, orbitHover, orbitZeige, stimmung, setFokusProjekt, setFokusSel, openObj, rufeInbox, setProjektSheet]);
  return <div className="o3wrap"><Fang ersatz={<OrbitPlatzhalter {...props} />}><OrbitBuehne {...props} /></Fang></div>;
}
