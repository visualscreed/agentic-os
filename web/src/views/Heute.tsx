// „Heute“: Bühne (Orbit-Slot) als erster Bildschirm, darunter bzw. daneben das Blatt mit „Als Nächstes“, „Im Orbit“ und Systemzeile.
// Aufbau und Klassen nach D1d (design-v4, Abschnitte 5 bis 7). Die Bühne selbst ist bis zum Orbit ein Platzhalter.
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../app/AppContext';
import { useDaten, useKern } from '../data/Daten';
import { agentName, infos, projektName, wartet, ZUSTAND_KURZ } from '../data/ableitungen';
import { OrbitSlot } from '../orbit/OrbitSlot';
import { OrbitListe } from '../components/OrbitListe';
import { Banner, DueChip, Empty, InboxRow } from '../components/ui';
import { Icon } from '../components/Icon';
import { MoodToggle, SysButton, SysLine } from '../components/Chrome';
import { frist, longDate, plural, rel, time } from '../lib/time';
import { href } from '../lib/router';

export default function Heute() {
  const k = useKern();
  const { takt, veraltet } = useDaten();
  const { fokusAgent, setFokusAgent } = useApp();
  void takt;
  const w = wartet(k);
  const naechste = w[0];
  const rest = w.slice(1, 4);
  const zurKenntnis = infos(k);
  const neuAnzahl = k.neu.artefakte + k.neu.commits + k.neu.skills;
  const bis = time(k.neu.seit);
  const keineProjekte = k.register.projekte.length === 0;
  const blatt = useRef<HTMLDivElement>(null);
  const [gescrollt, setGescrollt] = useState(false);
  useEffect(() => { // Hinweis am Rand der Bühne blendet aus, sobald das Blatt in Sicht kommt
    const on = () => setGescrollt(window.scrollY > 24);
    on(); window.addEventListener('scroll', on, { passive: true }); return () => window.removeEventListener('scroll', on);
  }, []);
  const ruhig = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  return (
    <div className="view heute" data-fokus="0">
      <section className="buehne" aria-label="Dein Agenten-Team">
        <OrbitSlot />
        <header className="kopf">
          <div className="kopf__titel"><h1 className="kopf__h">Heute</h1><p className="kopf__d">{longDate()}</p></div>
          <div className="kopf__aktion"><MoodToggle /><SysButton /></div>
        </header>
        <button type="button" className={`cue${gescrollt ? ' is-weg' : ''}`} onClick={() => blatt.current?.scrollIntoView({ behavior: ruhig() ? 'auto' : 'smooth', block: 'start' })} tabIndex={gescrollt ? -1 : 0}>
          <Icon name="chev-down" size={18} className="cue__ic" /><span>Lage und Inbox</span>
        </button>
      </section>

      <div className="blatt" id="lage" ref={blatt} tabIndex={-1} aria-label="Lage, Inbox und Orbit-Liste">
        <div className="blatt__grip" aria-hidden="true" />
        <div className="blatt__inner">
          <section className="panel panel-team" aria-labelledby="team-t">
            <h2 id="team-t" className="panel__h">Team<span className="panel__sub mono">{longDate()}</span></h2>
            <ul className="crewlist">
              {k.agenten.map((l) => (
                <li key={l.agent.id}>
                  <button type="button" className={`crew crew--${l.zustand}${fokusAgent === l.agent.id ? ' is-on' : ''}`} aria-pressed={fokusAgent === l.agent.id} onClick={() => setFokusAgent(fokusAgent === l.agent.id ? null : l.agent.id)}>
                    <span className="crew__dot" aria-hidden="true">{l.agent.kuerzel}</span><span className="crew__n">{l.agent.name}</span><span className="crew__s">{ZUSTAND_KURZ[l.zustand]}</span>{l.offen > 0 && <span className="crew__c" aria-label={`${l.offen} offen`}>{l.offen}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <div className="blatt__stack">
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

            <OrbitListe objs={k.orbit.objekte} neuText={neuAnzahl > 0 ? `${neuAnzahl} neu seit ${bis}` : `seit ${bis} nichts Neues`} />
            <SysLine />
          </div>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">{naechste ? `Nächste Entscheidung: ${naechste.titel}` : ''}</p>
    </div>
  );
}

function KenntnisZeile({ id, titel, meta }: { id: string; titel: string; meta: string }) {
  return <a className="row row--quiet" href={href('inbox', id)}><span className="row__mark"><Icon name="info" /></span><span className="row__body"><span className="row__title">{titel}</span><span className="row__meta">{meta}</span></span><span className="row__chev"><Icon name="chev" size={18} /></span></a>;
}
