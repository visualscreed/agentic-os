// Orbit als Liste: die zugängliche Entsprechung der Bühne (Tastatur, Screenreader) und zugleich Legende und Filter.
import { useState, type HTMLAttributes } from 'react';
import { useApp } from '../app/AppContext';
import { useKern } from '../data/Daten';
import { agentName, projektName } from '../data/ableitungen';
import { kurzName } from '../data/projekte';
import type { ProjektObj } from '../data/orbit-projekte';
import type { OrbitArt, OrbitObjekt } from '../api/typen';
import { alterText } from '../lib/time';
import { Icon } from './Icon';
import { AgentMark } from './AgentGlyph';

export const ART_META: Record<OrbitArt, { label: string; plural: string }> = {
  entwurf: { label: 'Entwurf', plural: 'Entwürfe' }, pdf: { label: 'PDF', plural: 'PDFs' }, bild: { label: 'Screenshots', plural: 'Screenshots' },
  bericht: { label: 'Bericht', plural: 'Berichte' }, commit: { label: 'Commit', plural: 'Commits' }, skill: { label: 'Skill', plural: 'Skills' },
};
export const ART_REIHE: OrbitArt[] = ['entwurf', 'bild', 'pdf', 'bericht', 'commit', 'skill'];
/** Art als Text, bei gebündelten Dateien und Commits mit Zahl („12 Screenshots“) */
export const artText = (o: OrbitObjekt) => (o.n > 1 && o.art !== 'entwurf' && o.art !== 'bericht' ? `${o.n} ${ART_META[o.art].plural}` : ART_META[o.art].label);

/** Form je Art als kleines Symbol (Farbe über --k-<art>): dieselben Formen wie im Orbit. Nie nur Farbe. */
export function ArtGlyph({ art, size = 20 }: { art: OrbitArt; size?: number }) {
  const common = { fill: 'currentColor', stroke: 'none' } as const;
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} className="artglyph" aria-hidden="true" focusable="false" style={{ color: `var(--k-${art})` }}>
      {art === 'entwurf' && <><rect x="2.5" y="5" width="19" height="14" rx="3" {...common} /><rect x="5.5" y="8" width="13" height="8" rx="1.2" fill="var(--bg)" opacity=".85" /></>}
      {art === 'pdf' && <path d="M6 2.5h8.5L19 7v13.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-17a1 1 0 0 1 1-1z" {...common} />}
      {art === 'bild' && <><rect x="2.5" y="10" width="13" height="10" rx="2" {...common} opacity=".45" /><rect x="5.5" y="7" width="13" height="10" rx="2" {...common} opacity=".7" /><rect x="8.5" y="4" width="13" height="10" rx="2" {...common} /></>}
      {art === 'bericht' && <><rect x="6" y="3" width="12" height="18" rx="6" {...common} opacity=".55" transform="rotate(90 12 12)" /><rect x="2.5" y="7" width="19" height="10" rx="2" {...common} /></>}
      {art === 'commit' && <circle cx="12" cy="12" r="6.5" {...common} />}
      {art === 'skill' && <path d="M12 2l6 10-6 10-6-10z" {...common} />}
    </svg>
  );
}

export function OrbitListe({ objs, neuText, lauf }: { objs: readonly ProjektObj[]; neuText?: string; lauf?: HTMLAttributes<HTMLElement> }) {
  const k = useKern();
  const { orbitKinds, toggleKind, clearKinds, setOrbitHover, fokusProjekt, setFokusProjekt, orbitHits } = useApp();
  const [alle, setAlle] = useState(false);
  const [liste, setListe] = useState(false);
  const je: Partial<Record<OrbitArt, number>> = {};
  for (const o of objs) je[o.art] = (je[o.art] ?? 0) + 1;
  const hits = new Set(orbitHits ?? []);
  const gefiltert = objs.filter((o) => (!orbitKinds || orbitKinds.has(o.art)) && (!fokusProjekt || o.gruppe === fokusProjekt)).slice().sort((a, b) => a.alter - b.alter);
  const gezeigt = alle ? gefiltert : gefiltert.slice(0, 6);
  return (
    <section className={`panel panel-orbit${liste ? ' is-liste' : ''}`} id="lay-orbit" tabIndex={-1} aria-labelledby="orb-t" {...lauf}>
      <div className="panel__head">
        <h2 id="orb-t" className="panel__h">Im Orbit<span className="count count--soft">{objs.length}</span><span className="panel__sub">letzte {k.orbit.tage} Tage{neuText ? ` · ${neuText}` : ''}</span></h2>
        <button type="button" className="orbit__schalter" aria-expanded={liste} aria-controls="orbit-liste" onClick={() => setListe(!liste)}>{liste ? 'Liste schließen' : 'Liste zeigen'}<Icon name={liste ? 'chev-down' : 'chev'} size={16} /></button>
      </div>
      <p className="sect__sub">Was in den Projekten zuletzt entstanden ist. Ohne Projekt: im engen Ring um das HQ. Älteres steht in den Listen.</p>
      <div className="okinds" role="group" aria-label="Nach Art filtern">
        {ART_REIHE.map((a) => {
          const c = je[a] ?? 0; if (!c) return null;
          return (
            <button key={a} type="button" className="okind" aria-pressed={!!orbitKinds?.has(a)} onClick={() => toggleKind(a)}>
              <ArtGlyph art={a} size={18} /><span>{ART_META[a].plural}</span><span className="okind__n">{c}</span>
            </button>
          );
        })}
        {orbitKinds && <button type="button" className="okind okind--clear" onClick={clearKinds}>Alle Arten</button>}
        {fokusProjekt && <button type="button" className="okind okind--clear" onClick={() => setFokusProjekt(null)}>Nur {kurzName(projektName(k, fokusProjekt))} · alle zeigen</button>}
      </div>
      {gefiltert.length === 0 ? (
        <p className="sect__sub">Nichts im Orbit{orbitKinds || fokusProjekt ? ' für diese Auswahl' : ''}. Neues erscheint hier, sobald in einem Projekt etwas entsteht.</p>
      ) : (
        <ul className="olist" id="orbit-liste">
          {gezeigt.map((o) => {
            const ort = o.gruppe === 'hq' ? 'ohne Projekt' : projektName(k, o.gruppe);
            // Sammelobjekt „N ältere …“: kein Punkt im Orbit, also kein Hervorheben in der Szene; mehrere Urheber, also keine Marke
            const zeige = o.sammel ? {} : { onPointerEnter: () => setOrbitHover(o.id), onPointerLeave: () => setOrbitHover(null), onFocus: () => setOrbitHover(o.id), onBlur: () => setOrbitHover(null) };
            return (
              <li key={o.id}>
                <a className="orow" href={o.ziel} data-treffer={o.ids.some((i) => hits.has(i)) ? 'true' : undefined} {...zeige}>
                  <span className="orow__g"><ArtGlyph art={o.art} size={22} /></span>
                  <span className="orow__body">
                    <span className="orow__t">{o.titel}</span>
                    {o.sammel
                      ? <span className="orow__m">{ort} · zuletzt {alterText(o.alter)}</span>
                      : <span className="orow__m">{artText(o)}{o.status ? ` ${o.status}` : ''} · {ort} · <AgentMark id={o.agent} size={14} className="urheber" />{agentName(k, o.agent)} · {alterText(o.alter)}</span>}
                  </span>
                  <Icon name="chev" size={18} className="orow__c" />
                </a>
              </li>
            );
          })}
        </ul>
      )}
      {gefiltert.length > 6 && <button type="button" className="more more--btn" onClick={() => setAlle(!alle)} aria-expanded={alle}>{alle ? 'Weniger zeigen' : `Alle ${gefiltert.length} im Orbit ansehen`}<Icon name={alle ? 'chev-down' : 'chev'} size={18} /></button>}
    </section>
  );
}
