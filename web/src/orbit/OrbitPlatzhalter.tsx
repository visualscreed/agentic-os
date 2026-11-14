// Platzhalter für die Orbit-Bühne: zeigt dieselben Daten schlicht und bedienbar (Zahl am HQ, Projekte mit Zustand).
// Keine Animation, kein Canvas. Rückfall im Slot, falls die eingehängte Bühne beim Rendern einen Fehler wirft.
import type { CSSProperties } from 'react';
import { imUhrzeigersinn, projVariablen, zeile } from '../data/projekte';
import { ProjektMark } from '../components/ProjektMark';
import type { OrbitProps } from './schnittstelle';

export function OrbitPlatzhalter({ daten, zustand, aktionen }: OrbitProps) {
  const treffer = new Set(zustand.treffer ?? []);
  const label = daten.wartet === 0 ? 'Nichts wartet auf dich' : daten.wartet === 1 ? 'wartet auf dich' : 'warten auf dich';
  return (
    <div className="oslot" data-lage={daten.lage}>
      <div className="oslot__in">
        <button type="button" className="oslot__kern" onClick={aktionen.oeffneInbox} aria-label={`HQ: ${daten.wartet} offene Fragen und Freigaben${daten.ueberfaellig ? `, ${daten.ueberfaellig} überfällig` : ''}. Inbox zeigen`}>
          <span className="oslot__zahl" aria-hidden="true">{daten.wartet}</span>
          <span className="oslot__label" aria-hidden="true">HQ · {label}</span>
        </button>
        {daten.ueberfaellig > 0 && <span className="oslot__ueber">{daten.ueberfaellig} überfällig</span>}
        <ul className="oslot__team" aria-label="Projekte">
          {imUhrzeigersinn(daten.projekte).map((l) => (
            <li key={l.slug}>
              <button type="button" className="oslot__agent" data-z={l.zustand} data-treffer={treffer.has('projekt:' + l.slug) ? 'true' : undefined}
                style={projVariablen(l) as CSSProperties} onClick={() => aktionen.oeffneProjekt(l.slug)}>
                <ProjektMark l={l} size={24} />
                <span>{l.name}</span>
                <span className="oslot__z">{zeile(l)}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="oslot__hinweis">Hier erscheint der Orbit. Bis dahin zeigt die Liste darunter dieselben Objekte.</p>
      </div>
    </div>
  );
}
