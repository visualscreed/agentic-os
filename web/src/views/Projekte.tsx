import { useEntwuerfe } from '../components/arbeiten/basis';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { useDaten, useKern } from '../data/Daten';
import { agentName, ersterSatz, offenFuer, STATUS_CHIP, vorschauVon } from '../data/ableitungen';
import type { ProjektObj } from '../data/orbit-projekte';
import { ABSCHNITT_SUFFIX, abschnittId } from '../data/projekte';
import type { Kern, Projekt } from '../api/typen';
import { ActionBar, Banner, Chip, DATEI_ICON, DATEI_LABEL, Empty, InboxRow, Sect, Split, Vorschau } from '../components/ui';
import { Icon } from '../components/Icon';
import { AgentMark } from '../components/AgentGlyph';
import { ArtGlyph } from '../components/OrbitListe';
import { dayLabel, dayTime, plural, rel, time } from '../lib/time';
import { href, hrefQ, type Route } from '../lib/router';

const GRUPPEN: [string, string][] = [['aktiv', 'Aktiv'], ['pausiert', 'Pausiert'], ['abgeschlossen', 'Abgeschlossen']];

function ProjectRow({ k, p, current }: { k: Kern; p: Projekt; current: boolean }) {
  const st = k.stand[p.slug] ?? { status: 'fehlt' as const }; const offen = offenFuer(k, p.slug).length;
  const sub = st.status === 'ok' ? ersterSatz(st.stand) : st.status === 'ausfall' ? 'Stand gerade nicht abrufbar.' : 'Kein Stand hinterlegt.';
  return (
    <a className="row" href={href('projekte', p.slug)} aria-current={current ? 'true' : undefined}>
      <span className="row__body"><span className="tile__name">{p.name}</span><span className="row__title">{sub}</span><span className="row__meta">{st.status === 'ok' ? rel(st.updated_at) : '\u00a0'}</span></span>
      <span className="row__end">{offen > 0 && <Chip kind="acc">{offen} offen</Chip>}{st.status === 'ok' && st.veraltet && <Chip kind="warn" icon="clock">Stand veraltet</Chip>}</span>
    </a>
  );
}

function ListView({ k, active }: { k: Kern; active: string | null }) {
  const T = active ? 'p' : 'h1';
  const ps = k.register.projekte;
  return (
    <>
      <div className="listhead"><T className="listhead__t">Projekte</T><p className="ph__sub">{ps.length ? `${ps.length} im Register` : 'Das Register ist leer'}</p></div>
      {!ps.length && <Empty title="Noch keine Projekte" text="Ein Agent trägt Projekte in das Register ein. Danach erscheinen sie hier mit Stand, Commits und Dateien." icon="folder" tone="neutral" level={2} />}
      {GRUPPEN.map(([key, label]) => {
        const g = ps.filter((p) => p.status === key); if (!g.length) return null;
        return <div key={key}><h2 className="subhead">{label}</h2><div className="list">{g.map((p) => <ProjectRow key={p.slug} k={k} p={p} current={active === p.slug} />)}</div></div>;
      })}
      {k.erkannt.length > 0 && (
        <div>
          <h2 className="subhead">Neu erkannt, nicht im Register</h2>
          <p className="sect__sub">Ohne Eintrag zeigt das Cockpit keine Inhalte. Ein Agent kann sie auf Zuruf eintragen.</p>
          <div className="list">{k.erkannt.map((e) => (
            <div key={e.art + e.name} className="row"><span className="row__mark"><Icon name={e.art === 'research' ? 'file-text' : 'folder'} /></span>
              <span className="row__body"><span className="row__title mono">{e.name}</span><span className="row__meta">{e.art === 'research' ? 'Research-Ordner' : 'Ordner mit Git'} · {dayLabel(e.zeit)}, {time(e.zeit)}</span></span><Chip kind="warn">Nicht im Register</Chip></div>
          ))}</div>
        </div>
      )}
    </>
  );
}

/** D1j: Verbindung der Zeilen zu den Punkten im Orbit (nur in der Fokus-Ebene): Hover/Fokus leuchtet den Punkt, Klick wählt ihn aus. */
export interface SatLink { objs: ProjektObj[]; sel: string | null; onHover(id: string | null): void; onSel(id: string): void }
/** Punkt im Orbit zu einer Zeile (Kennung wie in der Suche: commit:<hash> bzw. die Artefakt-Kennung); Sammelobjekte sind keine Punkte */
const satFuer = (sat: SatLink | undefined, key: string) => sat?.objs.find((o) => !o.sammel && (o.id === key || o.ids.includes(key)));
function SatZeichen({ o }: { o: ProjektObj | undefined }) {
  if (!o) return null;
  return <span className="satz" aria-hidden="true"><ArtGlyph art={o.art} size={14} />{o.neu && <i className="satz__neu" />}</span>;
}
/** Hover (nur Maus) und Tastatur-Fokus melden den Punkt, Klick wählt ihn. Zeilen ohne eigenen Link werden dafür bedienbar (Enter/Leertaste). */
function satProps(sat: SatLink | undefined, o: ProjektObj | undefined, link: boolean) {
  if (!sat || !o) return {};
  const waehle = () => sat.onSel(o.id);
  return {
    'data-sat': o.id,
    onPointerEnter: (e: PointerEvent) => { if (e.pointerType === 'mouse') sat.onHover(o.id); },
    onPointerLeave: (e: PointerEvent) => { if (e.pointerType === 'mouse') sat.onHover(null); },
    onFocus: () => sat.onHover(o.id), onBlur: () => sat.onHover(null), onClick: waehle,
    ...(link ? {} : { role: 'button', tabIndex: 0, 'aria-pressed': o.id === sat.sel, onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); waehle(); } } }),
  };
}
const satKlasse = (sat: SatLink | undefined, o: ProjektObj | undefined) => (o ? ' is-sat' + (o.id === sat?.sel ? ' is-sel' : '') : '');

/** D1j: Inhalt von Projekte → Detail als wiederverwendbarer Baustein (Projektseite, Fokus-Ebene, Projekt-Blatt). Kopf und Aktionsleiste liefert der Aufrufer.
 *  `dichter` (Fokus und Blatt): vier statt drei Dateien unter „Zuletzt erzeugt“. `idSuffix` (ABSCHNITT_SUFFIX je Ort) hält die Kennungen
 *  eindeutig, wenn Blatt und Fokus-Ebene gleichzeitig stehen. */
export function ProjektAbschnitte({ k, p, sat, dichter = false, idSuffix = ABSCHNITT_SUFFIX.seite }: { k: Kern; p: Projekt; sat?: SatLink; dichter?: boolean; idSuffix?: string }) {
  const st = k.stand[p.slug] ?? { status: 'fehlt' as const };
  const offen = offenFuer(k, p.slug);
  const arte = (k.artefakte_letzte[p.slug] ?? []).slice(0, dichter ? 4 : 3);
  const c = k.commits[p.slug];
  const row = (label: string, v: string) => (v && v !== '–' ? <div key={label}><dt>{label}</dt><dd>{v}</dd></div> : null);
  const id = (x: string) => abschnittId(x, p.slug, idSuffix);
  return (
    <>
      <Sect id={id('h-stand')} title="Stand">
        {st.status === 'ok' ? (
          <>
            {st.veraltet && <Banner kind="warn" icon="clock" title="Stand veraltet" text={`Zuletzt aktualisiert ${rel(st.updated_at)}. Ein neuer Stand entsteht nach dem nächsten Projektschritt.`} />}
            <div className="card stand"><dl>
              <div><dt>Stand vom {st.datum}</dt><dd className="lead">{st.stand}</dd></div>
              {row('Nächster Schritt', st.naechster)}{row('Wartet auf', st.wartet)}{row('Zuletzt entschieden', st.entschieden)}
            </dl><p className="syszeile">Aus dem Gedächtnis, aktualisiert {dayTime(st.updated_at)} ({rel(st.updated_at)})</p></div>
          </>
        ) : st.status === 'ausfall' ? <Banner kind="warn" icon="wifi-off" title="Gedächtnis nicht erreichbar" text="Der Stand kann gerade nicht geladen werden. Commits, Dateien und offene Fragen unten sind aktuell." />
          : <Empty title="Kein Stand hinterlegt" text="Der Stand entsteht nach dem nächsten Projektschritt. Bis dahin helfen letzter Commit und letzte Dateien." icon="file-text" tone="neutral" inline />}
      </Sect>

      <Sect id={id('h-off')} title="Offene Fragen" count={offen.length}>
        {offen.length ? <div className="list">{offen.map((e) => <InboxRow key={e.id} k={k} e={e} showProject={false} />)}</div> : <Empty title="Nichts offen" text="Für dieses Projekt wartet nichts auf dich." icon="check" inline />}
      </Sect>

      <Sect id={id('h-com')} title="Letzte Commits">
        {!p.repo ? <Empty title="Kein Git-Repository" text="Für dieses Projekt ist kein Repository eingetragen." icon="commit" tone="neutral" inline />
          : !c || c.ausfall ? <Banner kind="warn" title="Repository nicht lesbar" text={`${p.repo} antwortet nicht.`} />
          : !c.main.length && !c.branches.length ? <Empty title="Keine Commits in den letzten 14 Tagen" text="Ältere Commits stehen im Repository." icon="commit" tone="neutral" inline />
          : <div className="card">
              {c.main.map((x) => { const o = satFuer(sat, `commit:${x.hash}`); return (
                <div key={x.hash} className={`commit${satKlasse(sat, o)}`} {...satProps(sat, o, false)}>
                  <span className="commit__hash">{x.hash}</span>
                  <div>{x.text}<small>{x.agent ? <><AgentMark id={x.agent} size={14} className="urheber" />{agentName(k, x.agent)}</> : x.autor} · {rel(x.zeit)}</small></div>
                  <SatZeichen o={o} />
                </div>); })}
              {c.branches.map((b) => <div key={b.name} className="commit"><span className="commit__hash"><Icon name="branch" size={16} /></span><div><span className="mono">{b.name}</span> – {plural(b.neu, 'neuer Commit', 'neue Commits')}<small>zuletzt: {b.text} · {rel(b.zeit)}</small></div></div>)}
            </div>}
      </Sect>

      <Sect id={id('h-art')} title="Zuletzt erzeugt" more={arte.length ? { href: hrefQ(['artefakte'], { projekt: p.slug }), text: 'Alle' } : undefined}>
        {arte.length ? <div className="list">{arte.map((a) => { const bild = a.dateien.find((d) => d.art === 'bild'); const o = satFuer(sat, a.id); return (
          <a key={a.id} className={`row${satKlasse(sat, o)}`} href={href('artefakte', a.id)} {...satProps(sat, o, true)}>
            {bild ? <Vorschau id={bild.id} art="bild" groesse={[48, 48]} /> : <span className="row__mark"><Icon name={DATEI_ICON[a.art] || 'file-text'} /></span>}
            <span className="row__body"><span className="row__title">{a.titel}</span><span className="row__meta">{a.von && <><AgentMark id={a.von} size={14} className="urheber" />{agentName(k, a.von)} · </>}{a.anzahl > 1 ? plural(a.anzahl, 'Datei', 'Dateien') : DATEI_LABEL[a.art] ?? a.art} · {dayLabel(a.zeit)}, {time(a.zeit)}</span></span>
            <SatZeichen o={o} />
            <span className="row__chev"><Icon name="chev" size={18} /></span>
          </a>); })}</div>
          : <Empty title="Noch keine Dateien" text="Entwürfe und Berichte dieses Projekts erscheinen hier." icon="image" tone="neutral" inline />}
      </Sect>
    </>
  );
}

function Detail({ k, p }: { k: Kern; p: Projekt }) {
  const live = vorschauVon(k, p.slug);
  const entwuerfe = useEntwuerfe(p.slug, p.artefakt_ordner);
  const [sl, sk] = STATUS_CHIP[p.status] ?? [p.status, ''];
  return (
    <>
      <ActionBar back={href('projekte')}>
        {entwuerfe && <a className="btn btn-secondary" href={entwuerfe} target="_blank" rel="noopener noreferrer">Entwürfe<Icon name="ext" size={18} /></a>}
        {live ? <a className="btn btn-primary" href={live} target="_blank" rel="noopener noreferrer">Vorschau öffnen<Icon name="ext" size={18} /></a> : !entwuerfe && <span className="btn btn-secondary" aria-disabled="true">Keine Vorschau eingetragen</span>}
      </ActionBar>
      <article className="detail">
        <div className="detail__eyebrow"><Chip kind={sk}>{sl}</Chip></div>
        <h1 className="detail__title">{p.name}</h1>
        <dl className="detail__meta"><dt>Repo</dt><dd className="mono">{p.repo || '–'}</dd><dt>Kennung</dt><dd className="mono">{p.slug}</dd></dl>
        <ProjektAbschnitte k={k} p={p} />
      </article>
    </>
  );
}

export default function Projekte({ r }: { r: Route }) {
  const k = useKern();
  const { takt } = useDaten();
  void takt;
  const slug = r.path[1];
  let detail: ReactNode = null; let open = false;
  if (slug) {
    open = true; const p = k.register.projekte.find((x) => x.slug === slug);
    detail = p ? <Detail k={k} p={p} /> : <><ActionBar back={href('projekte')} /><div className="detail"><Empty title="Projekt nicht gefunden" text="Es steht nicht im Register oder die Adresse stimmt nicht." icon="folder" tone="neutral" action={{ href: href('projekte'), text: 'Zu den Projekten' }} level={1} /></div></>;
  }
  return <Split open={open} list={<ListView k={k} active={slug ?? null} />} detail={detail} pick={{ icon: 'folder', title: 'Projekt auswählen', text: 'Wähle links ein Projekt.' }} />;
}
