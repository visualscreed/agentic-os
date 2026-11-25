import { useState, type ReactNode } from 'react';
import { useDaten, useKern } from '../data/Daten';
import { byId, projektName, sortWartet } from '../data/ableitungen';
import type { Anhang, InboxEintrag, Kern } from '../api/typen';
import { ActionBar, artVon, Banner, Chip, DATEI_ICON, DueChip, Empty, ErrorRow, FilterDisclosure, InboxRow, Sect, SegLink, Split, Vorschau } from '../components/ui';
import { Icon } from '../components/Icon';
import { DateiTeilen, TeilenMeldung, teilbar } from '../components/Teilen';
import { VORAB_LISTE, type Meldung } from '../lib/teilen';
import { Markdown } from '../lib/Markdown';
import { AntwortFeld, AntwortKachel, OptionenLesen } from '../components/arbeiten/Antwort';
import { AuftragDetail, ErgebnisBezug } from '../components/arbeiten/Auftrag';
import { TicketKarte } from '../components/arbeiten/Ticket';
import { NurLesen, useSchreiben } from '../components/arbeiten/basis';
import { auftragOhneNachweis, inGruppe, kannAntworten, laufendeAuftraege, statusText, verlaufZeile, vonText } from '../data/arbeiten';
import { dayTime, frist, plural, rel } from '../lib/time';
import { href, hrefQ, zurueckMitFilter, type Route } from '../lib/router';

/** Segmente (SPEC D1k 7): Offen · Aufträge · Beantwortet · Erledigt; Zuordnung in inGruppe (data/arbeiten.ts) */
const GRUPPEN = ['offen', 'auftraege', 'beantwortet', 'erledigt'];

function ListView({ k, r, activeId }: { k: Kern; r: Route; activeId: string | null }) {
  const status = GRUPPEN.includes(r.q.get('status') || '') ? (r.q.get('status') as string) : 'offen';
  const proj = r.q.get('projekt') || '';
  const qs = (o: Record<string, string | undefined>) => hrefQ(['inbox'], { status, projekt: proj, ...o });
  const imFilter = k.inbox.filter((e) => !proj || e.projekt === proj);
  // Aufträge zählen mit den laufenden (sie warten nie auf den Nutzer)
  const count = (st: string) => (st === 'auftraege' ? laufendeAuftraege(imFilter) : imFilter.filter((e) => inGruppe(e, st)).length);
  const slugs = [...new Set(k.inbox.map((e) => e.projekt))];
  let items = imFilter.filter((e) => inGruppe(e, status));
  items = status === 'offen'
    ? [...items.filter((e) => e.art !== 'info').sort(sortWartet), ...items.filter((e) => e.art === 'info').sort(sortWartet)]
    : items.slice().sort((a, b) => Date.parse(b.aktualisiert) - Date.parse(a.aktualisiert));
  const T = activeId ? 'p' : 'h1';
  return (
    <>
      <div className="listhead"><T className="listhead__t">Inbox</T><p className="ph__sub">{count('offen')} offen · {count('beantwortet')} beantwortet</p></div>
      <div className="filters">
        <nav className="seg" aria-label="Status">
          <SegLink to={qs({ status: 'offen' })} active={status === 'offen'} count={count('offen')}>Offen</SegLink>
          <SegLink to={qs({ status: 'auftraege' })} active={status === 'auftraege'} count={count('auftraege')}>Aufträge</SegLink>
          <SegLink to={qs({ status: 'beantwortet' })} active={status === 'beantwortet'} count={count('beantwortet')}>Beantwortet</SegLink>
          <SegLink to={qs({ status: 'erledigt' })} active={status === 'erledigt'} count={count('erledigt')}>Erledigt</SegLink>
        </nav>
        {slugs.length > 1 && (
          <FilterDisclosure label={'Projekt: ' + (proj ? projektName(k, proj) : 'Alle')} active={proj ? 1 : 0}>
            <nav className="fchips" aria-label="Projekt">
              <a className="fchip" href={qs({ projekt: '' })} aria-current={!proj ? 'true' : undefined}>Alle Projekte</a>
              {slugs.map((s) => <a key={s} className="fchip" href={qs({ projekt: s })} aria-current={proj === s ? 'true' : undefined}>{projektName(k, s)}</a>)}
            </nav>
          </FilterDisclosure>
        )}
      </div>
      {k.fehler.length > 0 && (
        <>
          <Banner kind="err" title={plural(k.fehler.length, 'fehlerhafter Eintrag', 'fehlerhafte Einträge')} text="Diese Dateien werden nicht ausgewertet. Der Agent soll sie mit „cockpit-inbox pruefen“ korrigieren." />
          <div className="list mb">{k.fehler.map((f) => <ErrorRow key={f.datei} datei={f.datei} grund={f.grund} current={activeId === 'fehler:' + f.datei} />)}</div>
        </>
      )}
      {!items.length ? (
        <Empty title={status === 'offen' ? 'Nichts wartet auf dich' : status === 'auftraege' ? 'Keine Aufträge' : 'Keine Einträge'} text={status === 'offen' ? 'Alle Fragen und Freigaben sind beantwortet.' : status === 'auftraege' ? 'Aufgaben stößt du mit „+“ beim HQ oder im Projekt an.' : 'In dieser Auswahl gibt es nichts.'} icon={status === 'offen' ? 'check' : 'inbox'} tone={status === 'offen' ? '' : 'neutral'} action={proj ? { href: qs({ projekt: '' }), text: 'Alle Projekte zeigen' } : undefined} level={2} />
      ) : (
        <>
          {status === 'offen' && items.length > 6 && <p className="sect__sub">{items.length} Einträge, dringende zuerst</p>}
          <div className="list">{items.map((e) => <InboxRow key={e.id} k={k} e={e} current={activeId === e.id} />)}</div>
        </>
      )}
    </>
  );
}

/** Anhang-Zeile: Link zur Datei-Ansicht, daneben (falls teilbar) der Knopf „Teilen“; seine Meldung steht sichtbar unter dem Namen. */
function AnhangZeile({ a }: { a: Anhang & { datei: string; artefakt: string } }) {
  const [m, setM] = useState<Meldung>(null);
  const ziel = hrefQ(['artefakte', a.artefakt], { datei: a.datei });
  const teilen = teilbar(a.art, a.name);
  const inhalt = (
    <>
      {a.art === 'bild' ? <Vorschau id={a.datei} art="bild" groesse={[48, 48]} /> : <span className="row__mark"><Icon name={DATEI_ICON[a.art ?? ''] || 'file'} /></span>}
      <div className="row__body"><span className="attach__name">{a.name}</span>{teilen && <TeilenMeldung m={m} />}</div>
      <span className="row__chev"><Icon name="chev" size={18} /></span>
    </>
  );
  // Teilen/Herunterladen als eigener Knopf neben dem Link (kein Knopf im Link)
  if (!teilen) return <a className="attach__item" href={ziel}>{inhalt}</a>;
  return (
    <div className="attach__item attach__item--teilen">
      <a className="attach__link" href={ziel}>{inhalt}</a>
      <DateiTeilen id={a.datei} name={a.name} art={a.art} bytes={a.bytes} vorab={VORAB_LISTE} variante="symbol" onMeldung={setM} />
    </div>
  );
}

function Detail({ k, e, r }: { k: Kern; e: InboxEintrag; r: Route }) {
  const f = frist(e.frist);
  const back = zurueckMitFilter(r, 'inbox');
  const rc = e.von.rc_session;
  const { darf } = useSchreiben();
  // Warnzeile „Schon beantwortet …“ aus dem Antwortfeld; bleibt stehen, wenn danach die lesende Ansicht erscheint
  const [hinweis, setHinweis] = useState<{ id: string; text: string } | null>(null);
  const konflikt = hinweis?.id === e.id ? hinweis.text : null;
  const auftrag = e.art === 'auftrag';
  const statusChip = { offen: <Chip kind={auftrag ? 'cyan' : e.art === 'info' ? 'info' : 'acc'}>{statusText(e)}</Chip>, beantwortet: <Chip kind="ok" icon="check">Beantwortet</Chip>, erledigt: <Chip kind="ok" icon="check">Erledigt</Chip>, zurueckgezogen: <Chip>Zurückgezogen</Chip> }[e.status];
  return (
    <>
      <ActionBar back={back}>
        {/* Wo das Antwortfeld bzw. ein offenes Ticket steht, ist „Antwort senden“ bzw. „Freigeben“ der Hauptknopf; sonst (auch auf der
            lesenden Instanz) „In Claude öffnen“ */}
        {auftrag ? null : rc ? <a className={`btn ${darf && (kannAntworten(e) || e.ticket?.zustand === 'offen') ? 'btn-glass' : 'btn-primary'}`} href={'https://claude.ai/code/' + encodeURIComponent(rc)} target="_blank" rel="noopener noreferrer">In Claude öffnen<Icon name="ext" size={18} /></a> : <span className="btn btn-secondary" aria-disabled="true">Keine Sitzung verknüpft</span>}
      </ActionBar>
      <article className="detail">
        <div className="detail__eyebrow">
          <Chip kind="info">{projektName(k, e.projekt)}</Chip><Chip icon={e.ticket ? 'ticket' : undefined}>{artVon(e)}</Chip>{statusChip}
          {auftragOhneNachweis(e) && <Chip icon="alert">Ohne Cockpit-Nachweis</Chip>}
          {e.status === 'offen' && <DueChip e={e} />}
        </div>
        <h1 className="detail__title">{e.titel}</h1>
        <dl className="detail__meta">
          <dt>Von</dt><dd>{vonText(k, e)}{e.von.sitzung_name ? ` · Sitzung ${e.von.sitzung_name}` : ''}</dd>
          <dt>Erstellt</dt><dd>{dayTime(e.erstellt)} · {rel(e.erstellt)}</dd>
          {f && <><dt>Frist</dt><dd>{f.over ? <b className="is-danger-text">{f.long}</b> : f.long}</dd></>}
        </dl>
        {/* D1k: Auftrag → eigener Aufbau; Ergebnis → Bezug oben, „Zusammenfassung“; Einmal-Ticket → Ticket-Karte (voll); offene Einträge
            → Antwortfeld (nur mit Schreibrecht); sonst Optionen lesend und die Antwort (F12). */}
        {auftrag ? <div className="sect"><AuftragDetail e={e} /></div> : (
          <>
            <ErgebnisBezug e={e} />
            <Sect id="h-fr" title={e.art === 'info' ? 'Mitteilung' : e.bezug ? 'Zusammenfassung' : 'Frage'}>
              <div className="card prose"><Markdown src={e.frage} /></div>
              {e.empfehlung?.grund && <div className="reco"><Icon name="info" size={18} /><div><b>Empfehlung: </b>{e.empfehlung.grund}</div></div>}
            </Sect>
            {e.ticket ? <TicketKarte key={e.id} e={e} /> : kannAntworten(e) && darf ? <AntwortFeld key={e.id} e={e} onGesendet={(text) => setHinweis(text ? { id: e.id, text } : null)} /> : (
              <>
                {e.optionen.length > 0 && <Sect id="h-opt" title="Optionen"><OptionenLesen e={e} /></Sect>}
                {e.antwort || konflikt ? <Sect id="h-ant" title="Deine Antwort"><AntwortKachel e={e} konflikt={konflikt} /></Sect>
                  : e.status === 'offen' && !darf ? <div className="sect"><NurLesen /></div> : null}
              </>
            )}
          </>
        )}
        {e.anhaenge.length > 0 && (
          <Sect id="h-anh" title="Anhänge" count={e.anhaenge.length}>
            <div className="attach">{e.anhaenge.map((a, i) => {
              if (!a.datei || !a.artefakt) return <div key={i} className="attach__item attach__item--off"><span className="row__mark"><Icon name="lock" /></span><div className="row__body"><span className="attach__name">{a.name}</span><span className="attach__sub">Anhang nicht anzeigbar (Ordner nicht freigegeben oder Datei fehlt)</span></div></div>;
              return <AnhangZeile key={i} a={{ ...a, datei: a.datei, artefakt: a.artefakt }} />;
            })}</div>
          </Sect>
        )}
        <Sect id="h-vl" title="Verlauf">
          <ol className="tl">{e.verlauf.map((v, i) => { const z = verlaufZeile(k, e, v); return <li key={i}>{z.status} · {z.wer}<small>{dayTime(v.zeit)}</small></li>; })}</ol>
        </Sect>
        <p className="syszeile mono">{e.id}</p>
      </article>
    </>
  );
}

function ErrorDetail({ k, datei, r }: { k: Kern; datei: string; r: Route }) {
  const f = k.fehler.find((x) => x.datei === datei);
  const back = zurueckMitFilter(r, 'inbox');
  if (!f) return <NotFound back={back} />;
  return (
    <>
      <ActionBar back={back} />
      <article className="detail">
        <div className="detail__eyebrow"><Chip kind="danger" icon="alert">Fehlerhafter Eintrag</Chip></div>
        <h1 className="detail__title mono">{datei}</h1>
        <div className="sect"><Banner kind="err" title="Diese Datei wird nicht ausgewertet" text={f.grund} /></div>
        <Sect id="h-was" title="Was jetzt?">
          <div className="card prose"><ul><li>Den Agenten bitten, <code>cockpit-inbox pruefen</code> auszuführen.</li><li>Die Datei nicht von Hand ändern. Der Agent legt sie neu an.</li><li>Bis dahin steht sie in jeder Filteransicht ganz oben.</li></ul></div>
        </Sect>
      </article>
    </>
  );
}

function NotFound({ back }: { back: string }) {
  return (<><ActionBar back={back} /><div className="detail"><Empty title="Eintrag nicht gefunden" text="Er wurde archiviert oder die Adresse stimmt nicht." icon="inbox" tone="neutral" action={{ href: back, text: 'Zur Inbox' }} level={1} /></div></>);
}

export default function Inbox({ r }: { r: Route }) {
  const k = useKern();
  const { takt } = useDaten();
  void takt;
  const a = r.path[1];
  let detail: ReactNode = null; let activeId: string | null = null; let open = false;
  if (a === 'fehler') { const d = r.q.get('datei') || ''; open = true; activeId = 'fehler:' + d; detail = <ErrorDetail k={k} datei={d} r={r} />; }
  else if (a) { open = true; activeId = a; const e = byId(k, a); detail = e ? <Detail k={k} e={e} r={r} /> : <NotFound back={href('inbox')} />; }
  return <Split open={open} list={<ListView k={k} r={r} activeId={activeId} />} detail={detail} pick={{ icon: 'inbox', title: 'Eintrag auswählen', text: 'Wähle links eine Frage oder Freigabe.' }} />;
}
