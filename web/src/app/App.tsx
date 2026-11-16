import { lazy, Suspense, useEffect } from 'react';
import { AppProvider, useApp } from './AppContext';
import { DatenProvider, useDaten, useKern } from '../data/Daten';
import { Dock, Nav, Overlays, TopBar } from '../components/Chrome';
import { Icon } from '../components/Icon';
import { ZustellWache } from '../components/arbeiten/basis';
import { lageVon, wartet } from '../data/ableitungen';
import { fangeLinks, useRoute, type Route } from '../lib/router';
import Heute from '../views/Heute';
import Inbox from '../views/Inbox';

const Artefakte = lazy(() => import('../views/Artefakte'));
const Projekte = lazy(() => import('../views/Projekte'));
const Skills = lazy(() => import('../views/Skills'));
const System = lazy(() => import('../views/System'));
const Anmeldung = lazy(() => import('../views/Anmeldung'));

const TITEL: Record<string, string> = { heute: 'Heute', inbox: 'Inbox', artefakte: 'Artefakte', projekte: 'Projekte', skills: 'Skills', system: 'System' };
const BEKANNT = new Set(Object.keys(TITEL));

function Shell({ r }: { r: Route }) {
  const k = useKern();
  const { fokusProjekt, orbit3d } = useApp();
  const key = r.path[0] && BEKANNT.has(r.path[0]) ? r.path[0] : 'heute';
  const detail = r.path.length > 1 && ['inbox', 'artefakte', 'projekte', 'skills'].includes(key);
  const n = wartet(k).length;

  // Seitentitel zeigt den Zustand, auch wenn der Tab im Hintergrund liegt
  useEffect(() => { document.title = `${n > 0 ? `(${n}) ` : ''}${TITEL[key]} · ${k.system.anzeige_name}`; }, [key, n, k.system.anzeige_name]);
  useEffect(() => { window.scrollTo(0, 0); }, [r.path[0], r.path[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  const leer = <div className="view" />;
  const view = (() => {
    switch (key) {
      case 'inbox': return <Inbox r={r} />;
      case 'artefakte': return <Suspense fallback={leer}><Artefakte r={r} /></Suspense>;
      case 'projekte': return <Suspense fallback={leer}><Projekte r={r} /></Suspense>;
      case 'skills': return <Suspense fallback={leer}><Skills r={r} /></Suspense>;
      case 'system': return <Suspense fallback={leer}><System /></Suspense>;
      default: return <Heute />;
    }
  })();
  return (
    <div className="app" data-lage={lageVon(k)} data-detail={detail ? 'true' : 'false'} data-view={key} data-fokus={key === 'heute' && fokusProjekt && orbit3d ? '1' : '0'}>
      <div className="atmo" aria-hidden="true"><i className="atmo__a atmo__a--ruhig" /><i className="atmo__a atmo__a--wartet" /><i className="atmo__a atmo__a--dringend" /><i className="atmo__grain" /></div>
      <a className="skip" href="#main">Zum Inhalt springen</a>
      <Nav active={key} />
      <main id="main" className="main" tabIndex={-1}><TopBar /><div key={key + (r.path[1] ?? '')}>{view}</div></main>
      <Dock />
      <Overlays />
      <ZustellWache />
    </div>
  );
}

function Start({ fehler, neu }: { fehler: boolean; neu: () => void }) {
  return (
    <main className="start" id="main">
      <div className="start__in" role="status">
        {fehler ? <><Icon name="wifi-off" size={32} /><p>Das Cockpit ist gerade nicht erreichbar. Prüfe die Verbindung zum Tailnet.</p><button type="button" className="btn btn-secondary" onClick={neu}>Erneut versuchen</button></>
          : <><span className="spinner" aria-hidden="true" /><p>Lädt …</p></>}
      </div>
    </main>
  );
}

function Weiche() {
  const r = useRoute();
  const { phase, kern, neuLaden } = useDaten();
  useEffect(() => fangeLinks(), []);
  // Einladungs-Link und Anmeldung stehen außerhalb der Hülle; sie zeigen nie Daten.
  if (r.path[0] === 'einladung') return <Suspense fallback={<Start fehler={false} neu={neuLaden} />}><Anmeldung einladung /></Suspense>;
  if (phase === 'anmeldung') return <Suspense fallback={<Start fehler={false} neu={neuLaden} />}><Anmeldung /></Suspense>;
  if (phase === 'bereit' && kern) return <AppProvider><Shell r={r} /></AppProvider>;
  return <Start fehler={phase === 'verbindung'} neu={neuLaden} />;
}

export default function App() {
  return <DatenProvider><Weiche /></DatenProvider>;
}
