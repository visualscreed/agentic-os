// Platzhalter für die Orbit-Bühne: zeigt dieselben Daten schlicht und bedienbar (Zahl am Kern, Agenten mit Zustand).
// Keine Animation, kein Canvas. Dient zugleich als Rückfall, falls eine spätere Bühne nicht lädt.
import { ZUSTAND_KURZ } from '../data/ableitungen';
import type { OrbitProps } from './schnittstelle';

export function OrbitPlatzhalter({ daten, zustand, aktionen }: OrbitProps) {
  const treffer = new Set(zustand.treffer ?? []);
  const label = daten.wartet === 0 ? 'Nichts wartet auf dich' : daten.wartet === 1 ? 'wartet auf dich' : 'warten auf dich';
  return (
    <div className="oslot" data-lage={daten.lage}>
      <div className="oslot__in">
        <button type="button" className="oslot__kern" onClick={aktionen.oeffneInbox} aria-label={`${daten.wartet} offene Fragen und Freigaben${daten.ueberfaellig ? `, ${daten.ueberfaellig} überfällig` : ''}. Zur Inbox`}>
          <span className="oslot__zahl" aria-hidden="true">{daten.wartet}</span>
          <span className="oslot__label" aria-hidden="true">{label}</span>
        </button>
        {daten.ueberfaellig > 0 && <span className="oslot__ueber">{daten.ueberfaellig} überfällig</span>}
        <ul className="oslot__team" aria-label="Agenten">
          {daten.agenten.map((l) => (
            <li key={l.agent.id}>
              <button type="button" className="oslot__agent" data-z={l.zustand} data-treffer={treffer.has('agent:' + l.agent.id) ? 'true' : undefined}
                aria-pressed={zustand.fokusAgent === l.agent.id} onClick={() => aktionen.setzeFokusAgent(zustand.fokusAgent === l.agent.id ? null : l.agent.id)}>
                <span className="oslot__dot" aria-hidden="true">{l.agent.kuerzel}</span>
                <span>{l.agent.name}</span>
                <span className="oslot__z">{ZUSTAND_KURZ[l.zustand]}</span>
                {l.offen > 0 && <span className="oslot__n" aria-label={`${l.offen} offen`}>{l.offen}</span>}
              </button>
            </li>
          ))}
        </ul>
        <p className="oslot__hinweis">Hier erscheint der Orbit. Bis dahin zeigt die Liste darunter dieselben Objekte.</p>
      </div>
    </div>
  );
}
