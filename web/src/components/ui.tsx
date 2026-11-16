import type { ReactNode } from 'react';
import { Icon } from './Icon';
import type { InboxEintrag, Kern } from '../api/typen';
import { frist, rel } from '../lib/time';
import { href, hrefQ } from '../lib/router';
import { projektName } from '../data/ableitungen';
import { auftragListenText } from '../data/arbeiten';

export const ART: Record<string, string> = { frage: 'Frage', freigabe: 'Freigabe', info: 'Info', auftrag: 'Auftrag' };
export const ART_ICON: Record<string, string> = { frage: 'msg', freigabe: 'seal', info: 'info', auftrag: 'send' };
/** D1k: Beschriftung eines Eintrags (Ticket und Ergebnis sind Sonderformen von Freigabe bzw. Frage) */
export const artVon = (e: InboxEintrag) => (e.ticket ? 'Einmal-Ticket' : e.bezug ? 'Ergebnis' : ART[e.art]);
/** D1k: Zustand eines Tickets in der Listenzeile (offen: wie jeder offene Eintrag die Zeit) */
const TICKET_ZEILE: Record<string, string | null> = { offen: null, freigegeben: 'freigegeben, wartet auf Ausführung', ausgefuehrt: 'ausgeführt', abgelaufen: 'abgelaufen', abgelehnt: 'abgelehnt', unbekannt: 'Stand nur im Tailnet prüfbar' };
export const STATUS: Record<string, string> = { offen: 'Offen', beantwortet: 'Beantwortet', erledigt: 'Erledigt', zurueckgezogen: 'Zurückgezogen' };
export const DATEI_LABEL: Record<string, string> = { bild: 'Bild', pdf: 'PDF', entwurf: 'Entwurf', bericht: 'Bericht', plan: 'Plan', dokument: 'Dokument', video: 'Video', text: 'Text' };
export const DATEI_ICON: Record<string, string> = { bild: 'image', pdf: 'pdf', entwurf: 'layout', bericht: 'file-text', plan: 'file-text', dokument: 'file', video: 'video', text: 'file-text' };

export type ChipKind = '' | 'acc' | 'danger' | 'warn' | 'ok' | 'info' | 'cyan' | 'inv';
export function Chip({ kind = '', icon, children, className = '' }: { kind?: ChipKind; icon?: string; children: ReactNode; className?: string }) {
  return <span className={`chip${kind ? ' chip--' + kind : ''} ${className}`.trim()}>{icon && <Icon name={icon} size={14} />}{children}</span>;
}

export function DueChip({ e }: { e: InboxEintrag }) {
  const f = frist(e.frist);
  if (f?.over) return <Chip kind="danger" icon="alert">{f.long}</Chip>;
  if (f) return <Chip kind="acc" icon="clock">{f.short}</Chip>;
  if (e.dringlichkeit === 'hoch') return <Chip kind="acc">Dringend</Chip>;
  return null;
}

export function Banner({ kind, title, text, icon, children }: { kind: 'info' | 'warn' | 'err' | 'ok'; title: string; text?: string; icon?: string; children?: ReactNode }) {
  return (
    <div className={`banner banner--${kind}`} role={kind === 'err' ? 'alert' : 'status'}>
      <Icon name={icon || (kind === 'err' || kind === 'warn' ? 'alert' : 'info')} />
      <div className="banner__text"><b>{title}</b>{text && <span>{text}</span>}{children}</div>
    </div>
  );
}

export function Empty({ title, text, icon = 'check', tone = '', action, inline = false, level = 3 }:
  { title: string; text: string; icon?: string; tone?: '' | 'neutral'; action?: { href: string; text: string }; inline?: boolean; level?: 1 | 2 | 3 }) {
  const H = (`h${level}`) as 'h1' | 'h2' | 'h3';
  return (
    <div className={`empty${inline ? ' empty--inline' : ''}`}>
      <span className={`empty__icon${tone ? ' empty__icon--' + tone : ''}`}><Icon name={icon} /></span>
      <H>{title}</H>
      <p>{text}</p>
      {action && <a className="btn btn-secondary" href={action.href}>{action.text}</a>}
    </div>
  );
}

export function Sect({ id, title, count, more, children }: { id: string; title: string; count?: number; more?: { href: string; text: string }; children: ReactNode }) {
  return (
    <section className="sect" aria-labelledby={id}>
      <div className="sect__head"><h2 id={id}>{title}{count != null && <span className="count count--soft">{count}</span>}</h2>{more && <a className="sect__more" href={more.href}>{more.text}<Icon name="chev" size={16} /></a>}</div>
      {children}
    </section>
  );
}

export function Skelett() { return <div className="skel" role="status"><span className="sr-only">Lädt</span><span /><span /><span /></div>; }

export function InboxRow({ k, e, current = false, showProject = true }: { k: Kern; e: InboxEintrag; current?: boolean; showProject?: boolean }) {
  const f = frist(e.frist);
  const cls = ['row'];
  if (e.status === 'offen' && f?.over) cls.push('row--faellig');
  else if (e.status === 'offen' && (e.dringlichkeit === 'hoch' || f)) cls.push('row--hoch');
  if ((e.status === 'erledigt' || e.status === 'zurueckgezogen') && e.art !== 'auftrag') cls.push('row--done'); // D1k: erledigter Auftrag = Ergebnis da, bleibt voll lesbar
  const done = e.status === 'beantwortet' || e.status === 'erledigt';
  const markKind = done ? 'ok' : f?.over ? 'danger' : e.dringlichkeit === 'hoch' || f ? 'acc' : '';
  // D1k: Aufträge zeigen die Zustellung bzw. „Ergebnis da“ („von dir“ nur mit Cockpit-Nachweis), Tickets ihren Zustand, Ergebnisse den Bezug
  const tz = e.ticket ? TICKET_ZEILE[e.ticket.zustand] ?? null : null;
  const zust = e.art === 'auftrag' ? (e.ergebnis ? 'Ergebnis da' : e.zustellung?.status === 'angekommen' ? 'angekommen · arbeitet' : e.zustellung?.status === 'nicht_erreicht' ? 'nicht erreicht' : 'wird zugestellt') : null;
  const meta = [showProject ? projektName(k, e.projekt) : null, e.art === 'auftrag' ? auftragListenText(e) : artVon(e), zust ?? tz ?? (e.status === 'offen' ? rel(e.erstellt) : STATUS[e.status] + ' ' + rel(e.aktualisiert))].filter(Boolean).join(' · ');
  return (
    <a className={cls.join(' ')} href={href('inbox', e.id)} aria-current={current ? 'true' : undefined}>
      <span className={`row__mark${markKind ? ' row__mark--' + markKind : ''}${e.ticket ? ' row__mark--ticket' : ''}`}><Icon name={e.ticket ? 'ticket' : e.bezug ? 'reply' : done ? 'check' : ART_ICON[e.art]} /></span>
      <span className="row__body">
        <span className="row__title">{e.titel}</span>
        <span className="row__meta">{meta}</span>
        {e.status === 'offen' && <span className="row__chips"><DueChip e={e} /></span>}
      </span>
      <span className="row__chev"><Icon name="chev" size={18} /></span>
    </a>
  );
}

export function ErrorRow({ datei, grund, current }: { datei: string; grund: string; current?: boolean }) {
  return (
    <a className="row row--error" href={hrefQ(['inbox', 'fehler'], { datei })} aria-current={current ? 'true' : undefined}>
      <span className="row__mark row__mark--danger"><Icon name="alert" /></span>
      <span className="row__body"><span className="row__title">Fehlerhafter Eintrag: {datei}</span><span className="row__meta">{grund}</span></span>
      <span className="row__chev"><Icon name="chev" size={18} /></span>
    </a>
  );
}

export function ActionBar({ back, children }: { back: string; children?: ReactNode }) {
  return (
    <div className="actionbar">
      <a className="actionbar__back" href={back} aria-label="Zurück"><Icon name="chev-left" /></a>
      <div className="actionbar__main">{children}</div>
    </div>
  );
}

export function FilterDisclosure({ label, active, children }: { label: string; active: number; children: ReactNode }) {
  return (
    <details className="fdisc">
      <summary><Icon name="filter" size={18} /><span>{label}</span>{active > 0 && <span className="count count--soft">{active}</span>}<Icon name="chev-down" size={18} className="fdisc__chev" /></summary>
      <div className="fdisc__body">{children}</div>
    </details>
  );
}

export function SegLink({ to, active, children, count }: { to: string; active: boolean; children: ReactNode; count?: number }) {
  return <a className="seg__a" href={to} aria-current={active ? 'true' : undefined}>{children}{count != null && <span className="seg__n">{count}</span>}</a>;
}

/** Zweispaltig ab Tablet: Liste links, Detail rechts. Am Handy zeigt die Adresse entweder Liste oder Detail. */
export function Split({ open, list, detail, pick }: { open: boolean; list: ReactNode; detail: ReactNode | null; pick: { icon: string; title: string; text: string } }) {
  return (
    <div className="view split" data-open={String(open)}>
      <div className="split__list">{list}</div>
      <div className="split__detail">{detail ?? <div className="pick"><Icon name={pick.icon} size={40} /><p className="pick__t">{pick.title}</p><p>{pick.text}</p></div>}</div>
    </div>
  );
}

/** Vorschaubild einer Datei aus dem Index. Bilder kommen über /f/<kennung>; alles andere zeigt ein Symbol. */
export function Vorschau({ id, art, groesse, className = 'thumb' }: { id: string; art: string; groesse: [number, number]; className?: string }) {
  if (art === 'bild') return <img className={className} src={'/f/' + id} alt="" width={groesse[0]} height={groesse[1]} loading="lazy" decoding="async" />;
  return <span className="fileicon"><Icon name={DATEI_ICON[art] || 'file'} /></span>;
}
