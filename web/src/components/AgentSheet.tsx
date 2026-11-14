// Blatt eines Agenten: untere Ablage (Handy) bzw. seitliche Ablage (Desktop). Zustand, offene Fragen und was der Agent zuletzt abgelegt hat.
// In der 2D-Fassung ist es die Antwort auf das Antippen eines Agenten; in 3D öffnet es über „Details“. Wischen nach unten schließt.
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../app/AppContext';
import { useKern } from '../data/Daten';
import { projektName, ZUSTAND_TEXT } from '../data/ableitungen';
import { fokusObjekte, type OrbitObj } from '../data/orbit';
import { AgentMark, idStyle, useIdentitaet } from './AgentGlyph';
import { Icon } from './Icon';
import { ArtGlyph } from './OrbitListe';
import { artText } from './FokusKarte';
import { alterText, frist, rel } from '../lib/time';
import { href } from '../lib/router';
import { ART_ICON } from './ui';

const MAX = 8;

export function AgentSheet({ objs }: { objs: OrbitObj[] }) {
  const k = useKern();
  const { agentSheet, setAgentSheet, openObj } = useApp();
  const l = k.agenten.find((x) => x.agent.id === agentSheet);
  const idt = useIdentitaet(agentSheet ?? '');
  const [shown, setShown] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    if (!agentSheet) { setShown(false); return; }
    opener.current = document.activeElement;
    const id = requestAnimationFrame(() => requestAnimationFrame(() => { setShown(true); closeBtn.current?.focus(); }));
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); setAgentSheet(null); } };
    document.addEventListener('keydown', key, true);
    return () => { cancelAnimationFrame(id); document.removeEventListener('keydown', key, true); (opener.current as HTMLElement | null)?.focus?.(); };
  }, [agentSheet, setAgentSheet]);

  // Wischen: nur am Griff-Bereich (Kopf), damit der Inhalt scrollbar bleibt
  const drag = useRef<{ y0: number; t0: number; dy: number } | null>(null);
  const onDown = (e: React.PointerEvent) => { drag.current = { y0: e.clientY, t0: e.timeStamp, dy: 0 }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); panel.current?.classList.add('is-drag'); };
  const onMove = (e: React.PointerEvent) => { const d = drag.current; if (!d) return; d.dy = Math.max(0, e.clientY - d.y0); if (panel.current) panel.current.style.transform = `translateY(${d.dy}px)`; };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current; drag.current = null; if (!d) return;
    panel.current?.classList.remove('is-drag'); if (panel.current) panel.current.style.transform = '';
    const v = d.dy / Math.max(1, e.timeStamp - d.t0);
    if (d.dy > 90 || v > 0.6) setAgentSheet(null);
  };

  if (!agentSheet || !l) return null;
  const a = l.agent;
  const mine = fokusObjekte(objs, a.id, null);
  const offene = k.inbox.filter((e) => e.von.agent === a.id && e.status === 'offen' && e.art !== 'info');
  return (
    <div className={`sheet${shown ? ' is-open' : ''}`} data-z={l.zustand}>
      <button type="button" className="sheet__scrim" tabIndex={-1} aria-hidden="true" onClick={() => setAgentSheet(null)} />
      <div className="sheet__panel" ref={panel} role="dialog" aria-modal="true" aria-labelledby="sheet-t">
        <div className="sheet__grab" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}><span className="sheet__handle" /></div>
        <header className="sheet__head">
          <span className={`orb-mini orb-mini--${l.zustand}`} style={idStyle(idt)} aria-hidden="true"><AgentMark id={a.id} size={46} /></span>
          <div>
            <h2 id="sheet-t">{a.name}</h2>
            <p className="sheet__sub">{a.rolle}</p>
          </div>
          <button ref={closeBtn} type="button" className="sheet__close" onClick={() => setAgentSheet(null)} aria-label="Schließen"><Icon name="x" /></button>
        </header>
        <div className="sheet__body">
          <p className={`state-line state-line--${l.zustand}`}><span className="dot" aria-hidden="true" /><b>{ZUSTAND_TEXT[l.zustand]}</b><span>{l.detail}</span></p>
          <dl className="kv">
            <dt>Lebenszeichen</dt><dd>{l.lebenszeichen ? rel(l.lebenszeichen) : 'noch keins'}</dd>
            <dt>Im Orbit</dt><dd>{mine.length === 0 ? 'nichts' : `${mine.length} ${mine.length === 1 ? 'Objekt' : 'Objekte'}, ${mine.filter((o) => o.neu).length} neu seit deinem letzten Besuch`}</dd>
          </dl>
          {offene.length > 0 && (
            <section aria-labelledby="sheet-o">
              <h3 id="sheet-o" className="sheet__h">Wartet auf dich <span className="count">{offene.length}</span></h3>
              <ul className="sheet__list">
                {offene.map((e) => { const f = frist(e.frist); return (
                  <li key={e.id}><a href={href('inbox', e.id)} onClick={() => setAgentSheet(null)}><Icon name={ART_ICON[e.art]} size={20} /><span>{e.titel}</span>{f && <small className={f.over ? 'is-danger' : 'is-acc'}>{f.short}</small>}<Icon name="chev" size={18} /></a></li>
                ); })}
              </ul>
            </section>
          )}
          <section aria-labelledby="sheet-e">
            <h3 id="sheet-e" className="sheet__h">Zuletzt abgelegt</h3>
            {mine.length ? (
              <ul className="sheet__list">
                {mine.slice(0, MAX).map((o) => (
                  <li key={o.id}><a href={o.ziel} onClick={(e) => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); setAgentSheet(null); openObj(o.ziel); } }}>
                    <ArtGlyph art={o.art} size={20} /><span>{o.titel}<small className="sheet__meta">{artText(o)}{o.projekt ? ` · ${projektName(k, o.projekt)}` : ''} · {alterText(o.alter)}{o.neu ? ' · neu' : ''}</small></span><Icon name="chev" size={18} />
                  </a></li>
                ))}
              </ul>
            ) : <p className="muted">In den letzten {k.orbit.tage} Tagen nichts abgelegt.</p>}
            {mine.length > MAX && <p className="muted">Weitere {mine.length - MAX} stehen in der Liste „Im Orbit“.</p>}
          </section>
          <p className="sheet__note"><Icon name="info" size={16} />{k.system.agenten_live ? 'Der Zustand stammt aus den Sitzungen und den Zeiten der letzten Ereignisse.' : 'Der Zustand ist aus Inbox, Commits, Artefakten und Skills abgeleitet, nicht live.'} Das Cockpit startet und steuert keinen Agenten.</p>
        </div>
      </div>
    </div>
  );
}
