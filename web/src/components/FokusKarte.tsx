// Fokus-Ebene (D1j, SPEC 7): Inhalt des gewählten PROJEKTS in einer Glas-Ebene (Desktop: rechts, Handy: Blatt unten), solange die 3D-Szene steht.
// Kopf wie im Projekt-Blatt (ProjektKopf), Inhalt = Projekte → Detail (Baustein ProjektAbschnitte, nachgeladen mit der Projekte-Ansicht).
// Zeilen, die als Punkt im Orbit stehen (Commits, Dateien), tragen die Form ihrer Art; Überfahren und Auswahl wirken in beide Richtungen.
// Zurück: X, Esc, Tippen auf die leere Szene oder das Projekt in der Mini-Karte nochmal antippen. In der 2D-Fassung zeigt das Blatt dasselbe.
import { lazy, Suspense, type CSSProperties } from 'react';
import { useApp } from '../app/AppContext';
import { useKern } from '../data/Daten';
import { FAECHER_MAX_PROJEKT, fokusObjekteProjekt, type ProjektObj } from '../data/orbit-projekte';
import { ABSCHNITT_SUFFIX, projVariablen } from '../data/projekte';
import { frist } from '../lib/time';
import { href } from '../lib/router';
import { Icon } from './Icon';
import { ProjektKopf } from './ProjektSheet';

const Abschnitte = lazy(() => import('../views/Projekte').then((m) => ({ default: m.ProjektAbschnitte })));

export function FokusKarte({ objs }: { objs: ProjektObj[] }) {
  const k = useKern();
  const { fokusProjekt, setFokusProjekt, fokusSel, setFokusSel, orbit3d, orbitKinds, setOrbitHover } = useApp();
  if (!fokusProjekt || !orbit3d) return null;
  const p = k.register.projekte.find((x) => x.slug === fokusProjekt);
  const l = k.orbit.projekte.find((x) => x.slug === fokusProjekt);
  if (!p || !l) return null;
  // Punkte des Projekts wie im Fächer der Szene (neueste zuerst, Art-Filter, höchstens 8): nur diese Zeilen sind mit einem Punkt verbunden
  const punkte = fokusObjekteProjekt(objs, fokusProjekt, orbitKinds, FAECHER_MAX_PROJEKT);
  const neu = objs.filter((o) => o.gruppe === fokusProjekt && o.neu).length;
  const offene = k.inbox.filter((e) => e.projekt === fokusProjekt && e.status === 'offen' && e.art !== 'info');
  const erste = offene[0]; const f = erste ? frist(erste.frist) : null;
  return (
    <section className="fokus fokus--projekt idc" style={projVariablen(l) as CSSProperties} aria-labelledby="fokus-t" data-z={l.zustand}>
      <div className="fokus__grip" aria-hidden="true" />
      <ProjektKopf p={p} l={l} neu={neu} size={40} idName="fokus-t">
        <button type="button" className="fokus__x" aria-label="Zurück zum Überblick (Esc)" onClick={() => setFokusProjekt(null)}><Icon name="x" size={20} /></button>
      </ProjektKopf>
      {erste && <a className="fokus__offen" href={href('inbox', erste.id)}><Icon name="msg" size={16} /><span><b>{offene.length === 1 ? 'Eine Frage wartet' : `${offene.length} Fragen warten`}:</b> {erste.titel}</span>{f && <small className={f.over ? 'is-danger' : 'is-acc'}>{f.short}</small>}</a>}
      <div className="fokus__liste fokus__inhalt" role="group" aria-label={`Projekt ${p.name}`}>
        <Suspense fallback={<p className="fokus__leer">Lädt …</p>}>
          <Abschnitte k={k} p={p} dichter idSuffix={ABSCHNITT_SUFFIX.fokus} sat={{ objs: punkte, sel: fokusSel, onHover: setOrbitHover, onSel: setFokusSel }} />
        </Suspense>
        <a className="fokus__seite" href={href('projekte', p.slug)}>Projektseite öffnen<Icon name="chev" size={16} /></a>
      </div>
    </section>
  );
}
