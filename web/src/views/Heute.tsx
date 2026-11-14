// „Heute“: Bühne (Orbit) als erster Bildschirm. Handy: darunter das Blatt mit Team, „Als Nächstes“, „Im Orbit“ und Systemzeile.
// Desktop (ab 900 px): die Bühne ist der ganze Bildschirm; Team, „Als Nächstes“ und „Im Orbit“ schweben als Glas-Ebenen ein
// (Kapseln am Rand, Überfahren, Klick oder die Tasten T, N, O) und verschwinden wieder. Aufbau und Klassen nach D1e bis D1g.
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { useApp } from '../app/AppContext';
import { useDaten, useKern } from '../data/Daten';
import { agentName, infos, projektName, ueberfaellig, wartet, ZUSTAND_KURZ } from '../data/ableitungen';
import { szeneObjekte } from '../data/orbit';
import { OrbitSlot } from '../orbit/OrbitSlot';
import { ART_META, ART_REIHE, ArtGlyph, OrbitListe } from '../components/OrbitListe';
import { FokusKarte } from '../components/FokusKarte';
import { AgentSheet } from '../components/AgentSheet';
import { AgentMark } from '../components/AgentGlyph';
import { Banner, DueChip, Empty, InboxRow } from '../components/ui';
import { Icon } from '../components/Icon';
import { MoodToggle, SysButton, SysLine } from '../components/Chrome';
import { frist, longDate, plural, rel, time } from '../lib/time';
import { href } from '../lib/router';

type Ebene = 'team' | 'next' | 'orbit';
const EBENE_TASTE: Record<string, Ebene> = { t: 'team', n: 'next', o: 'orbit' };
const tippt = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const ruhig = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export default function Heute() {
  const k = useKern();
  const { takt, veraltet } = useDaten();
  const { fokusAgent, setFokusAgent, orbit3d, setAgentSheet, palette, buehneVerdeckt, setBuehneVerdeckt } = useApp();
  void takt;
  const w = wartet(k);
  const over = ueberfaellig(k).length;
  const naechste = w[0];
  const rest = w.slice(1, 4);
  const zurKenntnis = infos(k);
  const neuAnzahl = k.neu.artefakte + k.neu.commits + k.neu.skills;
  const bis = time(k.neu.seit);
  const keineProjekte = k.register.projekte.length === 0;
  // Dieselben Objekte wie in der Szene: Server-Objekte plus „neu seit dem letzten Besuch“
  const objs = useMemo(() => szeneObjekte(k.orbit.objekte, k.system.letzter_besuch, new Set(k.agenten.map((l) => l.agent.id))), [k.orbit.objekte, k.system.letzter_besuch, k.agenten]);
  const fokus = !!fokusAgent && orbit3d; // Kamerafahrt und Fokus-Ebene gibt es nur, solange die 3D-Szene steht
  const blatt = useRef<HTMLDivElement>(null);
  const [gescrollt, setGescrollt] = useState(false);
  useEffect(() => { // Hinweis am Rand der Bühne blendet aus, sobald das Blatt in Sicht kommt
    const on = () => setGescrollt(window.scrollY > 24);
    // Erste Abfrage erst im nächsten Bild: gleich nach dem Aufbau würde das Lesen der Lage ein vorgezogenes Layout der ganzen Seite erzwingen
    const erst = requestAnimationFrame(on);
    window.addEventListener('scroll', on, { passive: true }); return () => { cancelAnimationFrame(erst); window.removeEventListener('scroll', on); };
  }, []);
  useEffect(() => () => setAgentSheet(null), [setAgentSheet]);
  // Am Handy haftet die Bühne oben und das Blatt schiebt sich darüber. Reicht das Blatt bis an den oberen Bildrand, liegt es ganz über
  // der Bühne: der Orbit ruht dann (3D-Schleife steht, 2D-Animationen pausieren). Beobachtet wird der Zustand „Blatt schneidet die Linie
  // am oberen Bildrand“ (nicht ein Durchgang), damit auch Sprünge (Anker, Tastatur, „nach oben“) sicher gemeldet werden.
  // Am Desktop hat das Blatt keinen eigenen Kasten (display: contents): dort ist die Bühne nie verdeckt.
  useEffect(() => {
    const el = blatt.current; if (!el) return;
    const io = new IntersectionObserver((es) => setBuehneVerdeckt(es[es.length - 1].isIntersecting), { rootMargin: '0px 0px -100% 0px' });
    io.observe(el);
    return () => { io.disconnect(); setBuehneVerdeckt(false); };
  }, [setBuehneVerdeckt]);

  // ---- Schwebende Ebenen (Desktop): erscheinen beim Überfahren der Kapsel (kurz), per Klick oder Taste (bleiben) und verschwinden wieder ----
  const [ebene, setEbene] = useState<Ebene | null>(null);
  const art = useRef<'hover' | 'pin'>('pin'); const zuT = useRef(0); const letzte = useRef<HTMLElement | null>(null);
  const halt = () => window.clearTimeout(zuT.current);
  const schliessen = (mitFokus = false) => { halt(); setEbene(null); if (mitFokus) letzte.current?.focus(); };
  const ueberfahren = (l: Ebene, e: RPointerEvent) => { if (e.pointerType !== 'mouse' || fokus) return; halt(); if (ebene === l) return; art.current = 'hover'; setEbene(l); };
  const weg = (e?: RPointerEvent) => { if (e && e.pointerType !== 'mouse') return; halt(); if (art.current === 'hover') zuT.current = window.setTimeout(() => setEbene(null), 560); };
  const umschalten = (l: Ebene, btn?: HTMLElement | null) => {
    halt(); if (btn) letzte.current = btn;
    if (ebene === l && art.current === 'pin') { setEbene(null); return; }
    art.current = 'pin'; setEbene(l);
    window.setTimeout(() => document.getElementById('lay-' + l)?.focus({ preventScroll: true }), 60);
  };
  useEffect(() => { if (fokus) { halt(); setEbene(null); } }, [fokus]);
  useEffect(() => () => halt(), []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!matchMedia('(min-width: 900px)').matches || palette) return;
      if (e.key === 'Escape' && ebene) { e.stopImmediatePropagation(); schliessen(true); return; }
      if (e.metaKey || e.ctrlKey || e.altKey || tippt(e.target) || fokus) return;
      const l = EBENE_TASTE[e.key.toLowerCase()]; if (l) { e.preventDefault(); umschalten(l, document.querySelector<HTMLElement>('.hdl--' + l)); }
    };
    window.addEventListener('keydown', on, true); return () => window.removeEventListener('keydown', on, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ebene, palette, fokus]);
  const lauf = { onPointerEnter: () => halt(), onPointerLeave: (e: RPointerEvent) => weg(e) };
  const arten = ART_REIHE.filter((a) => objs.some((o) => o.art === a));
  const agentWahl = (id: string) => { if (orbit3d) setFokusAgent(fokusAgent === id ? null : id); else setAgentSheet(id); };

  return (
    <div className="view heute" data-fokus={fokus ? '1' : '0'} data-layer={ebene ?? ''} data-verdeckt={buehneVerdeckt ? '1' : '0'}>
      <section className="buehne" aria-label="Orbit: dein Agenten-Team" onPointerDownCapture={() => { if (ebene && art.current === 'pin') schliessen(); }}>
        <OrbitSlot />
        <header className="kopf">
          <div className="kopf__titel"><h1 className="kopf__h">Heute</h1><p className="kopf__d">{longDate()}</p></div>
          <div className="kopf__aktion"><MoodToggle /><SysButton /></div>
        </header>
        {fokus && <button type="button" className="zurueck" onClick={() => setFokusAgent(null)}><Icon name="chev-left" size={18} /><span>Orbit</span></button>}
        <FokusKarte objs={objs} />
        {/* Handy: schlanker Griff über der Suche statt der Kapsel „Lage und Inbox“. Das Blatt kommt per Hochwischen oder per Tippen auf den Griff. */}
        <button type="button" className={`griff${gescrollt || fokus ? ' is-weg' : ''}`} aria-label="Lage und Inbox öffnen" onClick={() => blatt.current?.scrollIntoView({ behavior: ruhig() ? 'auto' : 'smooth', block: 'start' })} tabIndex={gescrollt || fokus ? -1 : 0}>
          <span className="griff__leiste" aria-hidden="true" />
        </button>
      </section>

      <div className="handles" role="group" aria-label="Ebenen einblenden">
        <button type="button" className="hdl hdl--team" aria-expanded={ebene === 'team'} aria-controls="lay-team" aria-keyshortcuts="T" onClick={(e) => umschalten('team', e.currentTarget)} onPointerEnter={(e) => ueberfahren('team', e)} onPointerLeave={weg}>
          <span className="hdl__marks" aria-hidden="true">{k.agenten.map((l) => <AgentMark key={l.agent.id} id={l.agent.id} size={30} />)}</span>
          <span className="hdl__t">Team</span><kbd className="hdl__k" aria-hidden="true">T</kbd>
        </button>
        <button type="button" className={`hdl hdl--next${over ? ' is-over' : ''}`} aria-expanded={ebene === 'next'} aria-controls="lay-next" aria-keyshortcuts="N" onClick={(e) => umschalten('next', e.currentTarget)} onPointerEnter={(e) => ueberfahren('next', e)} onPointerLeave={weg}>
          <span className="hdl__ic"><Icon name="inbox" size={22} />{w.length > 0 && <i className="hdl__dot" aria-hidden="true" />}</span>
          <span className="hdl__t">Als Nächstes</span><kbd className="hdl__k" aria-hidden="true">N</kbd>
          {w.length > 0 && <span className="sr-only">, {plural(w.length, 'Eintrag wartet', 'Einträge warten')}</span>}
        </button>
        <button type="button" className="hdl hdl--orbit" aria-expanded={ebene === 'orbit'} aria-controls="lay-orbit" aria-keyshortcuts="O" onClick={(e) => umschalten('orbit', e.currentTarget)} onPointerEnter={(e) => ueberfahren('orbit', e)} onPointerLeave={weg}>
          <span className="hdl__arts" aria-hidden="true">{arten.map((a) => <ArtGlyph key={a} art={a} size={16} />)}</span>
          <span className="hdl__t">Im Orbit</span><kbd className="hdl__k" aria-hidden="true">O</kbd>
          <span className="sr-only">, {plural(objs.length, 'Objekt', 'Objekte')}{arten.length ? ': ' + arten.map((a) => ART_META[a].plural).join(', ') : ''}</span>
        </button>
      </div>

      <div className="blatt" id="lage" ref={blatt} tabIndex={-1} aria-label="Lage, Inbox und Orbit-Liste" data-layer={ebene ?? ''}>
        <div className="blatt__grip" aria-hidden="true" />
        <div className="blatt__inner">
          <section className="panel panel-team" id="lay-team" tabIndex={-1} aria-labelledby="team-t" {...lauf}>
            <h2 id="team-t" className="panel__h">Team<span className="panel__sub mono">{longDate()}</span></h2>
            <ul className="crewlist">
              {k.agenten.map((l) => (
                <li key={l.agent.id}>
                  <button type="button" className={`crew crew--${l.zustand}${fokusAgent === l.agent.id ? ' is-on' : ''}`} aria-pressed={fokusAgent === l.agent.id} onClick={() => agentWahl(l.agent.id)}>
                    <AgentMark id={l.agent.id} size={32} /><span className="crew__n"><span>{l.agent.name}</span><small>{l.agent.rolle}</small></span><span className="crew__s">{ZUSTAND_KURZ[l.zustand]}</span>{l.offen > 0 && <span className="crew__c" aria-label={`${l.offen} offen`}>{l.offen}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <div className="blatt__stack">
            <div className="lay-next" id="lay-next" tabIndex={-1} aria-label="Als Nächstes" {...lauf}>
              <div className="hinweise">
                {veraltet && <Banner kind="warn" icon="wifi-off" title="Keine Verbindung zum Cockpit" text="Du siehst den letzten bekannten Stand. Er aktualisiert sich, sobald die Verbindung zurück ist." />}
                {k.fehler.length > 0 && (
                  <a className="banner banner--err banner--link" href={href('inbox')}>
                    <Icon name="alert" />
                    <span className="banner__text"><b>{plural(k.fehler.length, 'fehlerhafter Eintrag', 'fehlerhafte Einträge')}</b><span>Wird nicht ausgewertet. Der Agent soll ihn korrigieren.</span></span>
                    <Icon name="chev" size={18} className="banner__chev" />
                  </a>
                )}
                {k.system.quellen.filter((q) => !q.ok).map((q) => <Banner key={q.id} kind="warn" icon="wifi-off" title={`${q.label}: nicht erreichbar`} text="Die Seite lädt weiter. Betroffene Teile zeigen einen Hinweis." />)}
                {k.agenten.filter((l) => l.zustand === 'fehler').map((l) => <Banner key={l.agent.id} kind="err" title={`${l.agent.name}: ${l.detail}`} text="Der Agent arbeitet nicht weiter, bis der Fehler behoben ist." />)}
              </div>

              {keineProjekte ? (
                <section className="panel panel-next"><Empty title="Noch keine Projekte" text="Ein Agent trägt Projekte in das Register ein. Danach erscheinen hier Stand, Fragen und neue Dateien." icon="folder" tone="neutral" level={2} /></section>
              ) : !naechste ? (
                <section className="panel panel-next">
                  <Empty title="Nichts wartet auf dich" text="Alle Fragen und Freigaben sind beantwortet." icon="check" level={2} />
                  {zurKenntnis.length > 0 && <div className="list list--quiet">{zurKenntnis.slice(0, 3).map((e) => <KenntnisZeile key={e.id} id={e.id} titel={e.titel} meta={`Zur Kenntnis · ${projektName(k, e.projekt)} · ${rel(e.erstellt)}`} />)}</div>}
                </section>
              ) : (
                <section className="panel panel-next" aria-labelledby="w-t">
                  <div className="panel__head"><h2 id="w-t" className="panel__h">Als Nächstes</h2><a className="sect__more" href={href('inbox')}>Inbox<Icon name="chev" size={16} /></a></div>
                  <div className={`next${frist(naechste.frist)?.over ? ' next--over' : ''}`}>
                    <div className="next__chips"><DueChip e={naechste} /></div>
                    <h3 className="next__t"><a className="next__link" href={href('inbox', naechste.id)}>{naechste.titel}</a></h3>
                    <p className="next__meta"><span className="agentdot" aria-hidden="true">{agentName(k, naechste.von.agent)[0]}</span>{agentName(k, naechste.von.agent)} · {projektName(k, naechste.projekt)} · {rel(naechste.erstellt)}</p>
                    <div className="next__btns">
                      <a className="btn btn-primary" href={href('inbox', naechste.id)}>Ansehen</a>
                      {naechste.von.rc_session && <a className="btn btn-glass" href={'https://claude.ai/code/' + encodeURIComponent(naechste.von.rc_session)} target="_blank" rel="noopener noreferrer">In Claude öffnen<Icon name="ext" size={18} /></a>}
                    </div>
                  </div>
                  {rest.length > 0 && <div className="list list--glass">{rest.map((e) => <InboxRow key={e.id} k={k} e={e} />)}</div>}
                  {w.length > 4 && <a className="more" href={href('inbox')}>Alle {w.length} Einträge in der Inbox<Icon name="chev" size={18} /></a>}
                  {zurKenntnis.length > 0 && <div className="list list--quiet">{zurKenntnis.slice(0, 3).map((e) => <KenntnisZeile key={e.id} id={e.id} titel={e.titel} meta={`Zur Kenntnis · ${projektName(k, e.projekt)} · ${rel(e.erstellt)}`} />)}</div>}
                </section>
              )}
            </div>

            <OrbitListe objs={objs} neuText={neuAnzahl > 0 ? `${neuAnzahl} neu seit ${bis}` : `seit ${bis} nichts Neues`} lauf={lauf} />
            <SysLine />
          </div>
        </div>
      </div>
      <AgentSheet objs={objs} />
      <p className="sr-only" aria-live="polite">{naechste ? `Nächste Entscheidung: ${naechste.titel}` : ''}</p>
    </div>
  );
}

function KenntnisZeile({ id, titel, meta }: { id: string; titel: string; meta: string }) {
  return <a className="row row--quiet" href={href('inbox', id)}><span className="row__mark"><Icon name="info" /></span><span className="row__body"><span className="row__title">{titel}</span><span className="row__meta">{meta}</span></span><span className="row__chev"><Icon name="chev" size={18} /></span></a>;
}
