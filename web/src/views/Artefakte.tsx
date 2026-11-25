import { useEffect, useState, type ReactNode } from 'react';
import { useAbruf, useDaten, useKern } from '../data/Daten';
import { projektName } from '../data/ableitungen';
import { api, dateiUrl, istAbbruch, pfade } from '../api/client';
import type { Artefakt, ArtefaktListe, Datei, DateiText, EntwurfZugang, Kern } from '../api/typen';
import { ActionBar, Banner, Chip, DATEI_ICON, DATEI_LABEL, Empty, FilterDisclosure, Skelett, Split, Vorschau } from '../components/ui';
import { Icon } from '../components/Icon';
import { DateiTeilen, TeilenMeldung } from '../components/Teilen';
import type { Meldung } from '../lib/teilen';
import { bytes, dayLabel, dayTime, plural, rel, time } from '../lib/time';
import { href, hrefQ, zurueckMitFilter, type Route } from '../lib/router';

const OHNE = '-'; // Filterwert für Artefakte ohne Projekt

function BundleCard({ k, a, current, zurueck }: { k: Kern; a: Artefakt; current: boolean; zurueck: URLSearchParams }) {
  const mehr = a.anzahl - a.dateien.length;
  const s = zurueck.toString();
  return (
    <a className="bundle" href={href('artefakte', a.id) + (s ? '?' + s : '')} aria-current={current ? 'true' : undefined}>
      <span className="bundle__head">
        <span className="row__mark"><Icon name={DATEI_ICON[a.art] || 'file'} /></span>
        <span className="row__body"><span className="bundle__title">{a.titel}</span><span className="bundle__meta">{[projektName(k, a.projekt), a.anzahl > 1 ? plural(a.anzahl, 'Datei', 'Dateien') : DATEI_LABEL[a.art] ?? a.art, a.ordner].join(' · ')}</span></span>
        <span className="bundle__time">{time(a.zeit)}</span>
      </span>
      {(a.dateien.some((d) => d.art === 'bild') || a.anzahl > 1) && (
        <span className="thumbs" aria-hidden="true">{a.dateien.map((d, i) => (
          <span key={d.id} className="tcell"><Vorschau id={d.id} art={d.art} groesse={[120, 160]} className="" />{i === a.dateien.length - 1 && mehr > 0 ? <span className="tcell__more">+{mehr}</span> : null}</span>
        ))}</span>
      )}
    </a>
  );
}

function ListView({ k, r, activeId }: { k: Kern; r: Route; activeId: string | null }) {
  const art = r.q.get('art') || ''; const proj = r.q.get('projekt') || '';
  const qs = (o: Record<string, string | undefined>) => hrefQ(['artefakte'], { art, projekt: proj, ...o });
  const { daten, laedt, fehler } = useAbruf<ArtefaktListe>(pfade.artefakte({ art, projekt: proj }));
  const filter = new URLSearchParams(); if (art) filter.set('art', art); if (proj) filter.set('projekt', proj);
  const T = activeId ? 'p' : 'h1';
  const pName = (s: string | null) => (s === null ? 'Ohne Projekt' : projektName(k, s));
  const label = [art ? DATEI_LABEL[art] ?? art : null, proj ? (proj === OHNE ? 'Ohne Projekt' : projektName(k, proj)) : null].filter(Boolean).join(' · ') || 'Alle';
  let lastDay = '';
  return (
    <>
      <div className="listhead"><T className="listhead__t">Artefakte</T><p className="ph__sub">{k.artefakte_anzahl ? `${k.artefakte_anzahl} Einträge aus Entwürfen, Berichten und Plänen` : 'Noch nichts abgelegt'}</p></div>
      {daten && daten.gesamt > 0 && (
        <div className="filters">
          <FilterDisclosure label={'Filter: ' + label} active={(art ? 1 : 0) + (proj ? 1 : 0)}>
            <p className="filters__label">Art</p>
            <nav className="fchips" aria-label="Art"><a className="fchip" href={qs({ art: '' })} aria-current={!art ? 'true' : undefined}>Alle</a>{daten.arten.map((x) => <a key={x} className="fchip" href={qs({ art: x })} aria-current={art === x ? 'true' : undefined}>{DATEI_LABEL[x] ?? x}</a>)}</nav>
            <p className="filters__label">Projekt</p>
            <nav className="fchips" aria-label="Projekt"><a className="fchip" href={qs({ projekt: '' })} aria-current={!proj ? 'true' : undefined}>Alle</a>{daten.projekte.map((s) => <a key={s ?? OHNE} className="fchip" href={qs({ projekt: s ?? OHNE })} aria-current={proj === (s ?? OHNE) ? 'true' : undefined}>{pName(s)}</a>)}</nav>
          </FilterDisclosure>
        </div>
      )}
      {laedt ? <Skelett />
        : fehler || !daten ? <Banner kind="warn" icon="wifi-off" title="Artefakte gerade nicht abrufbar" text="Die Liste lädt beim nächsten Versuch neu." />
        : !daten.gesamt ? <Empty title="Noch keine Artefakte" text="Sobald ein Agent Dateien in einen freigegebenen Ordner legt, erscheinen sie hier als Bündel." icon="image" tone="neutral" level={2} />
        : !daten.artefakte.length ? <Empty title="Nichts in dieser Auswahl" text="Mit anderen Filtern siehst du mehr." icon="image" tone="neutral" action={{ href: href('artefakte'), text: 'Filter zurücksetzen' }} level={2} />
        : daten.artefakte.map((a) => {
          const d = dayLabel(a.zeit); const head = d !== lastDay; lastDay = d;
          return <div key={a.id}>{head && <h2 className="day">{d}</h2>}<BundleCard k={k} a={a} current={activeId === a.id} zurueck={filter} /></div>;
        })}
      {daten && daten.artefakte.length >= 500 && <p className="sect__sub mt">Gezeigt werden die neuesten 500. Mit einem Filter siehst du Älteres.</p>}
    </>
  );
}

function Meta({ k, a, d }: { k: Kern; a: Artefakt; d?: Datei }) {
  return (
    <dl className="detail__meta">
      <dt>Projekt</dt><dd>{projektName(k, a.projekt)}</dd>
      <dt>Ordner</dt><dd className="mono">{a.ordner}</dd>
      <dt>Geändert</dt><dd>{dayTime(d ? d.zeit : a.zeit)} · {rel(d ? d.zeit : a.zeit)}</dd>
      {d && <><dt>Datei</dt><dd className="mono">{d.name} · {bytes(d.bytes)}</dd></>}
    </dl>
  );
}

function NotFound({ back }: { back: string }) {
  return (<><ActionBar back={back} /><div className="detail"><Empty title="Artefakt nicht gefunden" text="Es wurde verschoben oder liegt nicht in einem freigegebenen Ordner." icon="image" tone="neutral" action={{ href: back, text: 'Zu den Artefakten' }} level={1} /></div></>);
}

function BundleDetail({ k, a, r }: { k: Kern; a: Artefakt; r: Route }) {
  const s = zurueckMitFilter(r, 'artefakte', a.id);
  const q = s.includes('?') ? s.slice(s.indexOf('?')) : '';
  return (
    <>
      <ActionBar back={zurueckMitFilter(r, 'artefakte')} />
      <article className="detail">
        <div className="detail__eyebrow"><Chip kind="info">{DATEI_LABEL[a.art] ?? a.art}</Chip><Chip>{plural(a.anzahl, 'Datei', 'Dateien')}</Chip></div>
        <h1 className="detail__title">{a.titel}</h1>
        {a.beschreibung && <p className="ph__sub">{a.beschreibung}</p>}
        <Meta k={k} a={a} />
        <section className="sect" aria-labelledby="h-dat"><div className="sect__head"><h2 id="h-dat">Dateien</h2></div>
          <ul className="thumbs thumbs--grid">{a.dateien.map((d, i) => (
            <li key={d.id}><a className="tcell" href={href('artefakte', a.id, String(i)) + q} aria-label={d.name}>
              <Vorschau id={d.id} art={d.art} groesse={[120, 160]} className="" />
              <span className="tcell__name">{d.name}</span></a></li>
          ))}</ul>
          {a.anzahl > a.dateien.length && <p className="sect__sub mt">Gezeigt werden {a.dateien.length} von {a.anzahl} Dateien.</p>}
        </section>
        <p className="syszeile mono">{a.id}</p>
      </article>
    </>
  );
}

/** Markdown-Datei: der Server rendert und filtert (kein HTML-Durchlass, keine Bilder, nur http(s)- und Mail-Links). */
function MdFile({ d }: { d: Datei }) {
  const { daten, laedt, fehler } = useAbruf<DateiText>(pfade.dateiText(d.id));
  if (laedt) return <Skelett />;
  if (fehler || !daten) return <Banner kind="err" title="Datei konnte nicht gelesen werden" text={d.name} />;
  return (
    <>
      {daten.gekuerzt && <Banner kind="info" title="Gekürzt angezeigt" text="Die Datei ist sehr lang. Gezeigt wird der Anfang." />}
      <div className="card"><div className="md" dangerouslySetInnerHTML={{ __html: daten.html }} /></div>
    </>
  );
}

/** HTML-Entwurf: läuft auf eigenem Pfad mit Sandbox und ohne Zugriff auf das Cockpit. Der Zugang gilt 30 Minuten. */
function EntwurfFrame({ d, breite, wahl }: { d: Datei; breite: string; wahl: (b: string, l: string) => ReactNode }) {
  const [z, setZ] = useState<{ id: string; zugang: EntwurfZugang | null; fehler: boolean }>({ id: '', zugang: null, fehler: false });
  const [runde, setRunde] = useState(0);
  useEffect(() => {
    const ac = new AbortController();
    api.entwurf(d.id, ac.signal).then((zugang) => setZ({ id: d.id, zugang, fehler: false })).catch((e: unknown) => { if (!istAbbruch(e)) setZ({ id: d.id, zugang: null, fehler: true }); });
    return () => ac.abort();
  }, [d.id, runde]);
  if (z.id !== d.id) return <Skelett />;
  if (z.fehler || !z.zugang) return <Banner kind="err" title="Entwurf konnte nicht geöffnet werden" text={d.name} />;
  return (
    <div className="viewer">
      <div className="frame-tools"><nav className="seg" aria-label="Vorschaubreite">{wahl('390', 'Handy 390')}{wahl('1024', 'Tablet 1024')}{wahl('voll', 'Breit')}</nav></div>
      <div className={`frame frame--${breite}`}><iframe key={z.zugang.url} src={z.zugang.url} title={'Entwurf ' + d.name} sandbox="allow-scripts" loading="lazy" referrerPolicy="no-referrer" /></div>
      <p className="sandboxnote"><Icon name="lock" size={16} />Der Entwurf läuft isoliert und hat keinen Zugriff auf das Cockpit.</p>
      <div className="viewer__pager">
        <button type="button" className="btn btn-secondary" onClick={() => setRunde((n) => n + 1)}>Neu laden</button>
        <a className="btn btn-secondary" href={z.zugang.url} target="_blank" rel="noopener noreferrer">Im neuen Tab öffnen<Icon name="ext" size={18} /></a>
      </div>
    </div>
  );
}

function Viewer({ k, a, i, r }: { k: Kern; a: Artefakt; i: number; r: Route }) {
  const d = a.dateien[i];
  const [meldung, setMeldung] = useState<Meldung>(null);
  const filter = (() => { const s = zurueckMitFilter(r, 'x'); return s.includes('?') ? s.slice(s.indexOf('?')) : ''; })();
  const mehrere = a.dateien.length > 1;
  const back = mehrere ? href('artefakte', a.id) + filter : href('artefakte') + filter;
  const prev = i > 0 ? href('artefakte', a.id, String(i - 1)) + filter : null;
  const next = i < a.dateien.length - 1 ? href('artefakte', a.id, String(i + 1)) + filter : null;
  const url = dateiUrl(d.id);
  let stage: ReactNode; let primary: ReactNode = null;
  if (d.art === 'bild') {
    const w = d.bild ? Math.min(d.bild.w, 960) : undefined;
    stage = <div className="viewer__stage"><img className="viewer__img" src={url} alt={d.bild ? `${d.name}, ${d.bild.w} mal ${d.bild.h} Pixel` : d.name} width={w} height={d.bild && w ? Math.round((d.bild.h * w) / d.bild.w) : undefined} /></div>;
    primary = <><a className="btn btn-secondary" href={url} target="_blank" rel="noopener noreferrer">In voller Größe<Icon name="ext" size={18} /></a><DateiTeilen id={d.id} name={d.name} art={d.art} bytes={d.bytes} onMeldung={setMeldung} /></>;
  } else if (d.art === 'video') {
    stage = <div className="viewer__stage"><video className="viewer__video" controls playsInline preload="metadata" src={url} aria-label={d.name} /></div>;
  } else if (d.art === 'pdf') {
    stage = <iframe className="viewer__pdfframe" src={url} title={'PDF ' + d.name} loading="lazy" />;
    primary = <><a className="btn btn-primary" href={url} target="_blank" rel="noopener noreferrer"><span>PDF<span className="nur-breit"> im Browser</span> öffnen</span><Icon name="ext" size={18} /></a><DateiTeilen id={d.id} name={d.name} art={d.art} bytes={d.bytes} onMeldung={setMeldung} /></>;
  } else if (d.art === 'entwurf') {
    const b = r.q.get('breite') || (matchMedia('(max-width: 700px)').matches ? '390' : 'voll');
    const wahl = (x: string, l: string) => { const q = new URLSearchParams(r.q); q.set('breite', x); return <a key={x} href={href('artefakte', a.id, String(i)) + '?' + q.toString()} aria-current={b === x ? 'true' : undefined} className="seg__a">{l}</a>; };
    stage = <EntwurfFrame d={d} breite={b} wahl={wahl} />;
  } else if (d.art === 'bericht' || d.art === 'plan' || d.art === 'text') {
    stage = <MdFile d={d} />;
  } else {
    stage = <div className="viewer__stage"><div className="empty"><span className="empty__icon empty__icon--neutral"><Icon name="file" /></span><h2>{d.name}</h2><p>Für diesen Dateityp gibt es keine Vorschau. Du kannst die Datei herunterladen.</p></div></div>;
    // Office-Dokumente: am iPhone „Teilen“ (Datei weitergeben), sonst Herunterladen; andere Arten ohne Vorschau wie bisher
    primary = d.art === 'dokument' ? <DateiTeilen id={d.id} name={d.name} art={d.art} bytes={d.bytes} primaer onMeldung={setMeldung} /> : <a className="btn btn-primary" href={url} download={d.name}>Herunterladen<Icon name="download" size={18} /></a>;
  }
  const pager = mehrere && (
    <div className="viewer__pager">
      {prev ? <a className="btn btn-secondary" href={prev} aria-label="Vorherige Datei"><Icon name="chev-left" size={18} />Zurück</a> : <span className="btn btn-secondary" aria-disabled="true"><Icon name="chev-left" size={18} />Zurück</span>}
      <span className="tnum">{i + 1} von {a.dateien.length}</span>
      {next ? <a className="btn btn-secondary" href={next} aria-label="Nächste Datei">Weiter<Icon name="chev" size={18} /></a> : <span className="btn btn-secondary" aria-disabled="true">Weiter<Icon name="chev" size={18} /></span>}
    </div>
  );
  return (
    <>
      <ActionBar back={back}>{primary}</ActionBar>
      <article className="detail">
        <div className="detail__eyebrow"><Chip kind="info">{DATEI_LABEL[d.art] || d.art}</Chip>{mehrere && <Chip>{a.titel}</Chip>}</div>
        <h1 className="detail__title mono">{d.name}</h1>
        <Meta k={k} a={a} d={d} />
        {meldung && <p className="viewer__meldung"><TeilenMeldung m={meldung} /></p>}
        <div className="sect">{stage}</div>
        {pager && <div className="sect">{pager}</div>}
      </article>
    </>
  );
}

function Detail({ k, id, r }: { k: Kern; id: string; r: Route }) {
  const { daten: a, laedt, fehler } = useAbruf<Artefakt>(pfade.artefakt(id));
  const back = zurueckMitFilter(r, 'artefakte');
  if (laedt) return <><ActionBar back={back} /><div className="detail"><Skelett /></div></>;
  if (fehler === 'ausfall') return <><ActionBar back={back} /><div className="detail"><Banner kind="warn" icon="wifi-off" title="Gerade nicht abrufbar" text="Das Artefakt lädt beim nächsten Versuch neu." /></div></>;
  if (!a) return <NotFound back={back} />;
  const n = r.path[2]; const perDatei = r.q.get('datei');
  const idx = perDatei ? a.dateien.findIndex((d) => d.id === perDatei) : n !== undefined && /^\d+$/.test(n) ? Number(n) : -1;
  if (idx >= 0 && a.dateien[idx]) return <Viewer k={k} a={a} i={idx} r={r} />;
  if (a.dateien.length > 1) return <BundleDetail k={k} a={a} r={r} />;
  if (a.dateien[0]) return <Viewer k={k} a={a} i={0} r={r} />;
  return <NotFound back={back} />;
}

export default function Artefakte({ r }: { r: Route }) {
  const k = useKern();
  const { takt } = useDaten();
  void takt;
  const id = r.path[1];
  return <Split open={!!id} list={<ListView k={k} r={r} activeId={id ?? null} />} detail={id ? <Detail key={id} k={k} id={id} r={r} /> : null} pick={{ icon: 'image', title: 'Artefakt auswählen', text: 'Wähle links ein Bündel oder eine Datei.' }} />;
}
