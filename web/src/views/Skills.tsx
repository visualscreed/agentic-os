import type { ReactNode } from 'react';
import { useAbruf, useDaten, useKern } from '../data/Daten';
import { agentName, projektName } from '../data/ableitungen';
import { pfade } from '../api/client';
import type { DiffDatei, Kern, Skill, SkillDetail, SkillStatus } from '../api/typen';
import { ActionBar, Banner, Chip, Empty, SegLink, Skelett, Split, type ChipKind } from '../components/ui';
import { Icon } from '../components/Icon';
import { dayLabel, dayTime, rel, time } from '../lib/time';
import { href, hrefQ, zurueckMitFilter, type Route } from '../lib/router';

const ST: Record<SkillStatus, [string, ChipKind]> = { neu: ['Neu', 'ok'], geändert: ['Geändert', 'info'], gelöscht: ['Gelöscht', 'danger'], unverändert: ['Unverändert', ''] };
const ART: Record<string, string> = { skill: 'Skill', agent: 'Subagent' };
const stVon = (s: string): [string, ChipKind] => ST[s as SkillStatus] ?? [s, ''];

function Row({ k, s, current, filter }: { k: Kern; s: Skill; current: boolean; filter: string }) {
  const [lbl, kind] = stVon(s.status);
  const wann = s.status === 'unverändert' || !s.zeit ? null : `${dayLabel(s.zeit)}, ${time(s.zeit)}`;
  return (
    <a className="row" href={href('skills', s.name) + filter} aria-current={current ? 'true' : undefined}>
      <span className="row__mark"><Icon name={s.art === 'agent' ? 'agent' : 'skill'} /></span>
      <span className="row__body"><span className="row__title"><span className="skillname">{s.name}</span></span><span className="row__meta">{[ART[s.art], s.projekt ? projektName(k, s.projekt) : null, s.status === 'unverändert' ? null : s.agent ? agentName(k, s.agent) : 'Agent unbekannt', wann].filter(Boolean).join(' · ')}</span></span>
      <span className="row__end"><Chip kind={kind}>{lbl}</Chip></span>
    </a>
  );
}

function ListView({ k, r, active }: { k: Kern; r: Route; active: string | null }) {
  const st = r.q.get('status') || ''; const art = r.q.get('art') || '';
  const qs = (o: Record<string, string | undefined>) => hrefQ(['skills'], { status: st, art, ...o });
  const filter = (() => { const s = hrefQ(['x'], { status: st, art }); return s.includes('?') ? s.slice(s.indexOf('?')) : ''; })();
  const zeitMs = (s: Skill) => (s.zeit ? Date.parse(s.zeit) : 0);
  const items = k.skills.filter((s) => (!st || s.status === st) && (!art || s.art === art))
    .sort((a, b) => (a.status === 'unverändert' ? 1 : 0) - (b.status === 'unverändert' ? 1 : 0) || (a.status === 'unverändert' ? a.name.localeCompare(b.name, 'de') : zeitMs(b) - zeitMs(a)));
  const cnt = (x: string) => k.skills.filter((s) => (!x || s.status === x) && (!art || s.art === art)).length;
  const bewegt = k.skills.filter((s) => s.status !== 'unverändert').length;
  const T = active ? 'p' : 'h1';
  return (
    <>
      <div className="listhead"><T className="listhead__t">Skills</T><p className="ph__sub">{k.skills.length ? `${k.skills.length} Skills und Subagents · ${bewegt} neu oder geändert in 14 Tagen` : 'Noch nichts erfasst'}</p></div>
      {k.skills.length > 0 && (
        <div className="filters">
          <nav className="seg" aria-label="Status">
            <SegLink to={qs({ status: '' })} active={!st} count={cnt('')}>Alle</SegLink>
            <SegLink to={qs({ status: 'neu' })} active={st === 'neu'} count={cnt('neu')}>Neu</SegLink>
            <SegLink to={qs({ status: 'geändert' })} active={st === 'geändert'} count={cnt('geändert')}>Geändert</SegLink>
            <SegLink to={qs({ status: 'gelöscht' })} active={st === 'gelöscht'} count={cnt('gelöscht')}>Gelöscht</SegLink>
          </nav>
          <nav className="fchips" aria-label="Art">
            <a className="fchip" href={qs({ art: '' })} aria-current={!art ? 'true' : undefined}>Skills und Subagents</a>
            <a className="fchip" href={qs({ art: 'skill' })} aria-current={art === 'skill' ? 'true' : undefined}>Nur Skills</a>
            <a className="fchip" href={qs({ art: 'agent' })} aria-current={art === 'agent' ? 'true' : undefined}>Nur Subagents</a>
          </nav>
        </div>
      )}
      {!k.skills.length ? <Empty title="Noch keine Skills erfasst" text="Sobald ein Agent einen Skill anlegt oder ändert, erscheint er hier mit Zeit und Unterschied." icon="skill" tone="neutral" level={2} />
        : !items.length ? <Empty title="Nichts in dieser Auswahl" text="Mit anderen Filtern siehst du mehr." icon="skill" tone="neutral" action={{ href: href('skills'), text: 'Filter zurücksetzen' }} level={2} />
        : <div className="list">{items.map((s) => <Row key={s.name} k={k} s={s} current={active === s.name} filter={filter} />)}</div>}
    </>
  );
}

function Diff({ d }: { d: DiffDatei }) {
  const adds = d.zeilen.filter((z) => z.t === '+').length, dels = d.zeilen.filter((z) => z.t === '-').length;
  const lines = d.zeilen.map((z, i) => {
    if (z.t === 'kopf') return <div key={i} className="diff__line diff__line--hunk"><span className="diff__t">{z.text}</span></div>;
    const kind = z.t === '+' ? 'add' : z.t === '-' ? 'del' : 'ctx';
    return <div key={i} className={`diff__line diff__line--${kind}`}><span className="diff__n">{z.n}</span><span className="diff__s"><span aria-hidden="true">{z.t === ' ' ? '' : z.t}</span><span className="sr-only">{z.t === '+' ? 'hinzugefügt: ' : z.t === '-' ? 'entfernt: ' : ''}</span></span><span className="diff__t">{z.text || ' '}</span></div>;
  });
  const body = <div className="diff__body" tabIndex={0} role="region" aria-label={`Diff ${d.datei}, seitlich scrollbar`}>{lines}</div>;
  return (
    <div>
      <div className="diff">
        <div className="diff__head"><Icon name="file-text" size={18} />{d.datei}<span className="muted">+{adds} −{dels}</span></div>
        {lines.length > 80 ? <details className="diff__fold"><summary>{d.zeilen.filter((z) => z.t !== 'kopf').length} Zeilen anzeigen<Icon name="chev-down" size={18} className="fdisc__chev" /></summary>{body}</details> : body}
      </div>
      {d.gekuerzt && <p className="sandboxnote mt"><Icon name="info" size={16} />Diff gekürzt: {d.gekuerzt.gezeigt} von {d.gekuerzt.gesamt} Zeilen.</p>}
    </div>
  );
}

function Detail({ k, s, r }: { k: Kern; s: Skill; r: Route }) {
  const back = zurueckMitFilter(r, 'skills');
  const [lbl, kind] = stVon(s.status);
  const zeigeDiff = s.status === 'neu' || s.status === 'geändert';
  const { daten, laedt, fehler } = useAbruf<SkillDetail>(zeigeDiff ? pfade.skill(s.name) : null);
  let diff: ReactNode;
  if (s.status === 'gelöscht') diff = <Banner kind="info" title="Gelöscht" text="Der Inhalt ist im Git-Verlauf des Skill-Ordners noch vorhanden." />;
  else if (s.status === 'unverändert') diff = <Banner kind="info" title="Keine Änderung in den letzten 14 Tagen" text="Unterschiede erscheinen hier, sobald der Skill geändert wird." />;
  else if (laedt) diff = <Skelett />;
  else if (fehler || !daten) diff = <Banner kind="warn" icon="wifi-off" title="Unterschied gerade nicht abrufbar" />;
  else if (!daten.diff.length) diff = <Banner kind="info" title="Kein Unterschied verfügbar" text="Die Änderung wurde nicht als Commit erfasst (z. B. per Kopierbefehl). Erkannt wurde sie nur an einem geänderten Prüfwert." />;
  else diff = daten.diff.map((d) => <Diff key={d.datei} d={d} />);
  return (
    <>
      <ActionBar back={back} />
      <article className="detail">
        <div className="detail__eyebrow"><Chip kind="info">{ART[s.art]}</Chip><Chip kind={kind}>{lbl}</Chip>{s.projekt && <Chip>{projektName(k, s.projekt)}</Chip>}</div>
        <h1 className="detail__title skillname">{s.name}</h1>
        {s.beschreibung && <p className="ph__sub">{s.beschreibung}</p>}
        {s.status !== 'unverändert' && (
          <dl className="detail__meta">
            <dt>Von</dt><dd>{s.agent ? agentName(k, s.agent) : 'unbekannt (nicht über einen Commit erfasst)'}</dd>
            {s.zeit && <><dt>Zeit</dt><dd>{dayTime(s.zeit)} · {rel(s.zeit)}</dd></>}
            <dt>Quelle</dt><dd>{s.quelle === 'git' ? <span>Git-Commit <span className="mono">{s.commit}</span></span> : 'Prüfwert, kein Commit'}</dd>
          </dl>
        )}
        <section className="sect" aria-labelledby="h-fl"><div className="sect__head"><h2 id="h-fl">Dateien<span className="count count--soft">{s.dateien.length}</span></h2></div>
          <div className="list">{s.dateien.map((d) => { const [l, c] = stVon(d.status); return <div key={d.name} className="row"><span className="row__mark"><Icon name="file-text" /></span><span className="row__body"><span className="row__title mono">{d.name}</span></span><Chip kind={c}>{l}</Chip></div>; })}</div>
          <p className="sect__sub mt">Angezeigt werden Name, Beschreibung und Unterschied. Der volle Inhalt bleibt im Skill-Ordner.</p>
        </section>
        <section className="sect" aria-labelledby="h-df"><div className="sect__head"><h2 id="h-df">Unterschied</h2></div>{diff}</section>
      </article>
    </>
  );
}

export default function Skills({ r }: { r: Route }) {
  const k = useKern();
  const { takt } = useDaten();
  void takt;
  const name = r.path[1];
  let detail: ReactNode = null;
  if (name) {
    const s = k.skills.find((x) => x.name === name);
    detail = s ? <Detail key={name} k={k} s={s} r={r} /> : <><ActionBar back={href('skills')} /><div className="detail"><Empty title="Eintrag nicht gefunden" text="Der Skill wurde umbenannt oder entfernt." icon="skill" tone="neutral" action={{ href: href('skills'), text: 'Zu den Skills' }} level={1} /></div></>;
  }
  return <Split open={!!name} list={<ListView k={k} r={r} active={name ?? null} />} detail={detail} pick={{ icon: 'skill', title: 'Skill auswählen', text: 'Wähle links einen Skill oder Subagent.' }} />;
}
