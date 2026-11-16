// D1k „+“ Aufgabe anstoßen und Ergebnis ↔ Auftrag (SPEC D1k Abschnitte 4 und 7):
// - PlusKnopf: „⊕“ am HQ (Orbit 3D und 2D) bzw. Glas-Knopf „+ Aufgabe“ (Kopf „Als Nächstes“, Projektkopf). Das Ziel folgt fest aus dem Ort
//   (auftragZiel, K3/K-H2); es gibt keine Auswahl. Nur auf der schreibenden Instanz.
// - AuftragFeld: schmale Eingabe „Aufgabe an ● Ziel“. Kein Chat: Nach dem Senden wird sie zur Zustell-Zeile, der Auftrag steht danach
//   unter „Unterwegs“, bis das Ergebnis als Inbox-Eintrag kommt. Esc mit Text fragt „Entwurf verwerfen?“.
// - UnterwegsListe, ErgebnisBezug, AuftragDetail.
// Mikrofon im Feld (KurzFeld, SPEC 5) nur mit Sprache auf der Instanz; nur dann nennen Platzhalter und Hinweis das Sprechen.
import { useEffect, useId, useRef, useState, type KeyboardEvent as RKeyboardEvent } from 'react';
import type { InboxEintrag } from '../../api/typen';
import { schreiben } from '../../api/client';
import { useApp } from '../../app/AppContext';
import { useDaten, useKern } from '../../data/Daten';
import { byId, unterwegs } from '../../data/ableitungen';
import { VERWERFEN, auftragZiel, bezugText, fehlerText, pruefeEingabe, sperrZeile, type SendeFehler } from '../../data/arbeiten';
import { rel, time } from '../../lib/time';
import { href } from '../../lib/router';
import { Icon } from '../Icon';
import { FehlerZeile, KurzFeld, ZielKapsel, ZielMarke, ZustellZeile, useSchreiben, useZiel } from './basis';

/** Unsichtbares Ersatzfeld (SPEC 4.4): iOS öffnet die Tastatur nur im selben Tippen. Der Plus-Knopf fokussiert es sofort, „Heute“ reicht
 *  den Fokus an das echte Feld weiter, sobald Ebene bzw. Blatt stehen. Liegt einmal in „Heute“. */
export const ERSATZ_ID = 'auftrag-ersatz';
export function ErsatzFeld() {
  // Nicht aria-hidden: es ist fokussierbar (nur per Skript, tabIndex -1) und trägt dasselbe Label wie das echte Feld.
  return <input id={ERSATZ_ID} className="sr-only" type="text" inputMode="text" tabIndex={-1} aria-label="Was soll passieren?" autoComplete="off" />;
}
const beruehrung = () => matchMedia('(pointer: coarse)').matches;

/** Liegt das Ereignis in einer Auftrag-Eingabe? Dann behandelt die Eingabe Esc selbst („Entwurf verwerfen?“), nicht Ebene oder Blatt. */
export const imAuftrag = (t: EventTarget | null) => t instanceof Element && !!t.closest('.auftr');

/** Plus-Knopf. `art`: 'hq' = Aufgabe ans HQ, 'projekt' = Aufgabe an das Projekt `ziel` (Projekt-Slug). `form`: 'rund' = „⊕“ an der
 *  HQ-Kapsel bzw. am Kern (Standard bei 'hq'), 'glas' = Glas-Knopf „+ Aufgabe“ (Standard bei 'projekt'). Ohne Schreibrecht: nichts. */
export function PlusKnopf({ art, ziel: slug, form = art === 'hq' ? 'rund' : 'glas', className = '', tabIndex }: {
  art: 'hq' | 'projekt'; ziel?: string; form?: 'rund' | 'glas'; className?: string; tabIndex?: number;
}) {
  const { darf } = useSchreiben();
  const { auftragAn } = useApp();
  const ziel = auftragZiel(art === 'projekt' ? { art: 'projekt', slug: slug ?? '' } : { art: 'hq' });
  const { name } = useZiel(ziel);
  if (!darf) return null; // nur lesen: kein toter Knopf
  if (!ziel) return null;
  const an = ziel === 'hq' ? 'ans HQ' : `an ${name}`;
  const los = () => { if (beruehrung()) document.getElementById(ERSATZ_ID)?.focus({ preventScroll: true }); auftragAn(ziel); };
  if (form === 'rund') return <button type="button" className={`plus-hq ${className}`.trim()} onClick={los} aria-label={`Aufgabe ${an}`} aria-keyshortcuts="A" title={`Aufgabe ${an} (A)`} tabIndex={tabIndex}><Icon name="plus" size={20} /></button>;
  return <button type="button" className={`btn btn-glass plus-projekt ${className}`.trim()} onClick={los} aria-keyshortcuts="A" tabIndex={tabIndex}><Icon name="plus" size={18} />Aufgabe<span className="sr-only"> {an}</span></button>;
}

/** Eingabe für einen Auftrag. Das Ziel steht fest (kommt vom Ort, an dem „+“ getippt wurde). `ruf` = Zähler des „+“: Ein erneutes „+“
 *  baut die Eingabe nicht neu auf (der Entwurf bleibt), sondern zeigt nach dem Senden wieder ein leeres Feld; den Fokus setzt „Heute“.
 *  Der Entwurf liegt je Ziel im App-Zustand (leseEntwurf/setzeEntwurf) und übersteht das Schließen von Blatt oder Fokus-Ebene. */
export function AuftragFeld({ ziel, ruf, onZu, autoFocus = false }: { ziel: string; ruf: number; onZu: () => void; autoFocus?: boolean }) {
  const { darf, sprache } = useSchreiben();
  // Während Aufnahme oder Umwandeln wird nicht gesendet (der Text kommt erst noch zum Prüfen ins Feld)
  const [aufnahme, setAufnahme] = useState(false);
  // Tipp auf „Auftrag senden“ während der Aufnahme: Zeile „Erst die Aufnahme beenden.“ bis die Aufnahme endet (S4)
  const [aufnahmeTipp, setAufnahmeTipp] = useState(false);
  const aufnahmeAn = (an: boolean) => { setAufnahme(an); if (!an) setAufnahmeTipp(false); };
  const { neuLaden } = useDaten();
  const { leseEntwurf, setzeEntwurf } = useApp();
  const k = useKern();
  const [text, setTextZustand] = useState(() => leseEntwurf(ziel));
  const setText = (t: string) => { setTextZustand(t); setzeEntwurf(ziel, t); };
  const [phase, setPhase] = useState<'entwurf' | 'sendet'>('entwurf');
  const [fehler, setFehler] = useState<SendeFehler | null>(null);
  const [leer, setLeer] = useState(false);
  const [gesendet, setGesendet] = useState<InboxEintrag | null>(null);
  const [verwerfen, setVerwerfen] = useState(false);
  const [runde, setRunde] = useState(0);
  const nein = useRef<HTMLButtonElement>(null);
  const huelle = useRef<HTMLElement>(null);
  useEffect(() => { if (verwerfen) nein.current?.focus(); }, [verwerfen]);
  // Erneutes „+“ nach dem Senden: wieder eine leere Eingabe (wie „Weitere Aufgabe“); ein Entwurf bleibt unberührt
  const ruf0 = useRef(ruf);
  useEffect(() => {
    if (ruf === ruf0.current) return; ruf0.current = ruf;
    if (gesendet) { setGesendet(null); setRunde((n) => n + 1); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ruf]);
  if (!darf) return null;
  const sendet = phase === 'sendet';
  // Eintrag aus dem Kern (Zustellung wird nachgeladen), bis dahin die Antwort des Servers
  const e = gesendet ? byId(k, gesendet.id) ?? gesendet : null;

  const senden = async () => {
    if (sendet) return;
    if (aufnahme) { setAufnahmeTipp(true); return; }
    const pruefung = pruefeEingabe({ option: null, text });
    if (pruefung === 'leer') { setLeer(true); return; }
    if (pruefung) return; // zu lang (nur nach dem Umwandeln möglich): das Feld sagt „N Zeichen zu viel – bitte kürzen“
    setFehler(null); setLeer(false); setVerwerfen(false); setPhase('sendet');
    try { const r = await schreiben.auftrag({ ziel, text: text.trim() }); setGesendet(r.eintrag); setTextZustand(''); setzeEntwurf(ziel, ''); neuLaden(); }
    catch (x) { setFehler(fehlerText(x)); }
    finally { setPhase('entwurf'); }
  };
  const sperrText = sperrZeile({ tippSperre: false, aufnahmeTipp: aufnahme && aufnahmeTipp }, 'senden');
  const zurueckInsFeld = () => window.setTimeout(() => huelle.current?.querySelector<HTMLTextAreaElement>('.kfeld__ta')?.focus(), 0);
  // Esc: ohne Text (oder nach dem Senden) schließen, mit Text erst fragen; Esc in der Frage heißt „Nein“
  const taste = (ev: RKeyboardEvent) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault(); ev.stopPropagation();
    if (verwerfen) { setVerwerfen(false); zurueckInsFeld(); return; }
    if (!gesendet && text.trim()) { setVerwerfen(true); return; }
    onZu();
  };

  if (e) {
    return (
      <section ref={huelle} className="auftr auftr--fertig" data-ziel={ziel} aria-label="Auftrag gesendet" onKeyDown={taste}>
        <div className="auftr__kopf"><ZielKapsel ziel={ziel} vorsatz="Auftrag an" /><button type="button" className="auftr__x" onClick={onZu} aria-label="Schließen"><Icon name="x" size={18} /></button></div>
        <p className="auftr__zitat">{e.frage}</p>
        {e.zustellung && <ZustellZeile z={e.zustellung} kurz onErneut={() => { void schreiben.erneut(e.id).then(neuLaden, neuLaden); }} />}
        <p className="auftr__weiter">Das Ergebnis kommt als Eintrag in die Inbox. <a href={href('inbox', e.id)}>Auftrag ansehen<Icon name="chev" size={14} /></a></p>
        <button type="button" className="btn btn-glass auftr__neu" onClick={() => { setGesendet(null); setText(''); setRunde((n) => n + 1); }}><Icon name="plus" size={18} />Weitere Aufgabe</button>
      </section>
    );
  }
  return (
    <section ref={huelle} className="auftr" data-ziel={ziel} aria-label="Aufgabe anstoßen" onKeyDown={taste}>
      <div className="auftr__kopf"><ZielKapsel ziel={ziel} vorsatz="Aufgabe an" /><button type="button" className="auftr__x" onClick={onZu} aria-label="Abbrechen"><Icon name="x" size={18} /></button></div>
      <KurzFeld key={runde} label="Was soll passieren?" wert={text} setWert={(t) => { setText(t); setLeer(false); }} platzhalter={sprache ? 'Kurz schreiben oder sprechen' : 'Kurz schreiben'} kompakt gesperrt={sendet} onAufnahme={aufnahmeAn}
        autoFocus={autoFocus || runde > 0} onEnter={() => void senden()} />
      {leer && <p className="antw__leer" role="alert"><Icon name="info" size={16} />{sprache ? 'Schreib oder sprich zuerst, was passieren soll.' : 'Schreib zuerst, was passieren soll.'}</p>}
      {fehler && <FehlerZeile f={fehler} onErneut={() => void senden()} />}
      {verwerfen && (
        <div className="zust zust--warn" role="alert">
          <Icon name="alert" size={18} />
          <div className="zust__t"><b>{VERWERFEN.frage}</b>
            <span className="zust__aktionen">
              <button type="button" className="btn btn-glass zust__btn" onClick={() => { setzeEntwurf(ziel, ''); onZu(); }}>{VERWERFEN.ja}</button>
              <button ref={nein} type="button" className="btn btn-glass zust__btn" onClick={() => { setVerwerfen(false); zurueckInsFeld(); }}>{VERWERFEN.nein}</button>
            </span>
          </div>
        </div>
      )}
      <div className="antw__fuss">
        <span className="antw__ziel">Geht in die Inbox und weckt {ziel === 'hq' ? 'das HQ' : 'den Reiter'}</span>
        <button type="button" className="btn btn-primary antw__senden" onClick={() => void senden()} disabled={sendet} aria-busy={sendet} aria-disabled={aufnahme || undefined}>
          {sendet ? <><span className="zust__spin zust__spin--dunkel" aria-hidden="true" />Wird gesendet …</> : <><Icon name="send" size={18} />Auftrag senden</>}
        </button>
      </div>
      {sperrText && <p className="sperrzeile"><Icon name="info" size={16} />{sperrText}</p>}
    </section>
  );
}

/** Eine Zeile „Unterwegs“: Auftrag oder freigegebenes Ticket, Ziel-Marke, Text (eine Zeile), Zustand */
function UnterwegsZeile({ e }: { e: InboxEintrag }) {
  const z = e.zustellung;
  const st = e.ticket ? `Ticket freigegeben${e.ticket.gueltig_bis ? ` · gültig bis ${time(e.ticket.gueltig_bis)}` : ''}`
    : z?.status === 'angekommen' ? `angekommen ${time(z.zeit)} · arbeitet`
    : z?.status === 'nicht_erreicht' ? 'nicht erreicht · wird beim nächsten Start gelesen'
    : z ? 'wird zugestellt …' : 'arbeitet';
  return (
    <a className={`unterw__z${z?.status === 'nicht_erreicht' ? ' is-warn' : ''}`} href={href('inbox', e.id)}>
      <ZielMarke ziel={e.projekt} size={28} />
      <span className="unterw__b"><span className="unterw__t">{e.ticket ? e.ticket.kurz : e.frage}</span><span className="unterw__m">{st}</span></span>
      <Icon name="chev" size={16} />
    </a>
  );
}
/** „Unterwegs“: laufende Aufträge und freigegebene Tickets (höchstens `max`), optional nur für ein Ziel. Verschwindet, wenn nichts läuft. */
export function UnterwegsListe({ ziel, max = 3 }: { ziel?: string; max?: number }) {
  const k = useKern();
  const hid = useId();
  const liste = unterwegs(k, ziel);
  if (!liste.length) return null;
  return (
    <section className="unterw" aria-labelledby={hid}>
      <h3 className="unterw__h" id={hid}>Unterwegs<span className="mono">{liste.length}</span></h3>
      <div className="unterw__l">{liste.slice(0, max).map((e) => <UnterwegsZeile key={e.id} e={e} />)}</div>
    </section>
  );
}

/** Ergebnis-Eintrag (`bezug` = Kennung des Auftrags): Kasten mit bezugText (data/arbeiten.ts) mit dem Auftragstext, Link zurück */
export function ErgebnisBezug({ e }: { e: InboxEintrag }) {
  const k = useKern();
  if (!e.bezug) return null;
  const a = byId(k, e.bezug);
  if (!a) {
    return (
      <div className="bezug">
        <span className="bezug__ic" aria-hidden="true"><Icon name="reply" size={18} /></span>
        <span className="bezug__b"><span className="bezug__k">{bezugText(null)}</span><span className="bezug__t">Auftrag nicht mehr vorhanden</span></span>
      </div>
    );
  }
  return (
    <a className="bezug" href={href('inbox', a.id)}>
      <span className="bezug__ic" aria-hidden="true"><Icon name="reply" size={18} /></span>
      <span className="bezug__b">
        <span className="bezug__k">{bezugText(a)}</span>
        <span className="bezug__t">„{a.frage}“</span>
      </span>
      <Icon name="chev" size={16} />
    </a>
  );
}

/** Detail eines Auftrags (Inbox): Ziel, von wem und wann, Text als Zitat, Zustellung, dann Ergebnis-Link oder „Wird bearbeitet“.
 *  „von dir“ nur mit Cockpit-Nachweis (`echt`); „Erneut anstoßen“ nur, wenn geschrieben werden darf. */
export function AuftragDetail({ e }: { e: InboxEintrag }) {
  const k = useKern();
  const { neuLaden } = useDaten();
  const { darf } = useSchreiben();
  const erg = e.ergebnis ? byId(k, e.ergebnis) : undefined;
  return (
    <div className="auftr-d">
      <div className="auftr-d__kopf"><ZielKapsel ziel={e.projekt} vorsatz="Auftrag an" /><span className="auftr-d__von">{e.echt === true ? 'von dir · ' : ''}{rel(e.erstellt)}</span></div>
      <blockquote className="auftr-d__text">{e.frage}</blockquote>
      {e.zustellung && <ZustellZeile z={e.zustellung} onErneut={darf ? () => { void schreiben.erneut(e.id).then(neuLaden, neuLaden); } : undefined} />}
      {erg ? (
        <a className="bezug bezug--vor" href={href('inbox', erg.id)}>
          <span className="bezug__ic" aria-hidden="true"><Icon name="check" size={18} /></span>
          <span className="bezug__b"><span className="bezug__k">Ergebnis · {rel(erg.erstellt)}</span><span className="bezug__t">{erg.titel}</span></span>
          <Icon name="chev" size={16} />
        </a>
      ) : e.status === 'offen' ? <p className="auftr-d__laeuft"><ZielMarke ziel={e.projekt} size={18} />Wird bearbeitet. Das Ergebnis kommt als neuer Eintrag in die Inbox.</p> : null}
    </div>
  );
}
