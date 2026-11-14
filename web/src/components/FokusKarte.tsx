// Fokus-Ebene: Inhalte des gewählten Agenten als ruhige, lesbare Liste in einer Glas-Ebene (Desktop: rechts, Handy: Blatt unten).
// In der Szene stehen dieselben Objekte nur als kleine Punkte mit Verbindung; Zeile und Punkt gehören zusammen (Überfahren und Auswahl wirken in beide Richtungen).
// Zurück: Knopf „Orbit“ bzw. X, Esc, Tippen auf die leere Szene, oder den Agenten in der Mini-Karte nochmal antippen.
// Erscheint nur, solange die 3D-Szene steht; in der 2D-Fassung zeigt das Blatt des Agenten (AgentSheet) dieselben Inhalte.
import { useEffect, useRef } from 'react';
import { useApp } from '../app/AppContext';
import { useKern } from '../data/Daten';
import { agentName, projektName, ZUSTAND_TEXT } from '../data/ableitungen';
import { fokusObjekte, type OrbitObj } from '../data/orbit';
import type { Kern } from '../api/typen';
import { alterText, frist } from '../lib/time';
import { href } from '../lib/router';
import { Icon } from './Icon';
import { ART_META, ArtGlyph } from './OrbitListe';
import { AgentMark, idStyle, useIdentitaet } from './AgentGlyph';

export const artText = (o: OrbitObj) => (o.n > 1 && o.art !== 'entwurf' && o.art !== 'bericht' ? `${o.n} ${ART_META[o.art].plural}` : ART_META[o.art].label);

function Zeile({ o, sel, onSel, onOpen, onHover, k }: { o: OrbitObj; sel: boolean; onSel: () => void; onOpen: () => void; onHover: (on: boolean) => void; k: Kern }) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => { if (sel) ref.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, [sel]);
  return (
    <li ref={ref} className={`frow${sel ? ' is-sel' : ''}${o.neu ? ' is-neu' : ''}`} onPointerEnter={(e) => { if (e.pointerType === 'mouse') onHover(true); }} onPointerLeave={(e) => { if (e.pointerType === 'mouse') onHover(false); }}>
      <button type="button" className="frow__main" onClick={sel ? onOpen : onSel} aria-pressed={sel} onFocus={() => onHover(true)} onBlur={() => onHover(false)}>
        <span className="frow__g"><ArtGlyph art={o.art} size={18} /></span>
        <span className="frow__body">
          <span className="frow__t">{o.titel}</span>
          <span className="frow__m">{artText(o)}{o.projekt ? ` · ${projektName(k, o.projekt)}` : ''} · {alterText(o.alter)}{o.status === 'geändert' ? ' · geändert' : ''}</span>
        </span>
        {o.neu && <span className="frow__neu" title="neu seit deinem letzten Besuch"><span className="sr-only">neu</span></span>}
        <span className="frow__go" aria-hidden="true">{sel ? 'Öffnen' : ''}<Icon name="chev" size={16} /></span>
      </button>
    </li>
  );
}

export function FokusKarte({ objs }: { objs: OrbitObj[] }) {
  const k = useKern();
  const { fokusAgent, setFokusAgent, fokusSel, setFokusSel, openObj, setAgentSheet, orbit3d, orbitKinds, setOrbitHover } = useApp();
  const idt = useIdentitaet(fokusAgent ?? '');
  if (!fokusAgent || !orbit3d) return null;
  const l = k.agenten.find((x) => x.agent.id === fokusAgent); if (!l) return null;
  const mine = fokusObjekte(objs, fokusAgent, orbitKinds);
  const neu = mine.filter((o) => o.neu), frueher = mine.filter((o) => !o.neu);
  const offene = k.inbox.filter((e) => e.von.agent === fokusAgent && e.status === 'offen' && e.art !== 'info');
  const erste = offene[0]; const f = erste ? frist(erste.frist) : null;
  const rows = (list: OrbitObj[]) => list.map((o) => <Zeile key={o.id} o={o} k={k} sel={fokusSel === o.id} onSel={() => setFokusSel(o.id)} onOpen={() => openObj(o.ziel)} onHover={(on) => setOrbitHover(on ? o.id : null)} />);
  return (
    <section className="fokus idc" style={idStyle(idt)} aria-label={`Agent ${l.agent.name}`} data-z={l.zustand}>
      <div className="fokus__grip" aria-hidden="true" />
      <header className="fokus__kopf">
        <span className={`orb-mini orb-mini--${l.zustand}`} aria-hidden="true"><AgentMark id={l.agent.id} size={40} /></span>
        <div className="fokus__text">
          <h2 className="fokus__name">{l.agent.name}</h2>
          <p className="fokus__state"><span className="dot" aria-hidden="true" /><b>{ZUSTAND_TEXT[l.zustand]}</b><span className="fokus__detail">{l.detail}</span></p>
        </div>
        <button type="button" className="fokus__details" onClick={() => setAgentSheet(l.agent.id)}>Details<Icon name="chev" size={16} /></button>
        <button type="button" className="fokus__x" aria-label="Zurück zum Überblick (Esc)" onClick={() => setFokusAgent(null)}><Icon name="x" size={20} /></button>
      </header>
      {erste && <a className="fokus__offen" href={href('inbox', erste.id)}><Icon name="msg" size={16} /><span><b>{offene.length === 1 ? 'Eine Frage wartet' : `${offene.length} Fragen warten`}:</b> {erste.titel}</span>{f && <small className={f.over ? 'is-danger' : 'is-acc'}>{f.short}</small>}</a>}
      <div className="fokus__liste" role="group" aria-label={`Objekte von ${l.agent.name}`}>
        {mine.length === 0 && <p className="fokus__leer">In den letzten {k.orbit.tage} Tagen hat {agentName(k, fokusAgent)} nichts abgelegt{orbitKinds ? ', das zu diesem Filter passt' : ''}.</p>}
        {neu.length > 0 && <><h3 className="fokus__h">Neu seit deinem letzten Besuch <span>{neu.length}</span></h3><ul className="fliste">{rows(neu)}</ul></>}
        {frueher.length > 0 && <><h3 className="fokus__h">Davor <span>{frueher.length}</span></h3><ul className="fliste">{rows(frueher)}</ul></>}
      </div>
    </section>
  );
}
