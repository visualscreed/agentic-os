// D1k Einmal-Ticket (SPEC D1k 6): Freigabe genau einer Aktion (Deploy, Push, Merge) mit dem Passkey des Geräts, genau einmal und nur
// so lange, wie der Server sagt (gueltig_min, zustand, gueltig_bis kommen vom Server, F16). Beleg-Form: feste Fläche, Lochung,
// Aktion als Liste mit Commit in Mono, eigener Kopf „Einmal-Ticket“.
// Zustände: offen · Face ID läuft · Face ID abgebrochen · ablehnen (Grund) · freigegeben (Restzeit, Zustellung, zurückziehen) ·
// ausgeführt · abgelaufen · abgelehnt bzw. zurückgezogen · Stand unbekannt (lesende Instanz ohne Schlüssel) · nur lesen.
// Voll im Inbox-Detail, kompakt (K-H1) in „Als Nächstes“ und im Projekt: Kopf, Titel, Projekt, Aktion und Commit, Hauptknopf;
// „Details“ klappt die übrigen Angaben und den Befehl auf.
// Freigabe echt: Challenge des Servers (gebunden an Version und Befehl der angezeigten Karte) → Systemdialog des Geräts
// (unterschreibeTicket) → Unterschrift an den Server. Kein eigener Dialog, keine Nachbildung. Texte und Regeln: data/arbeiten.ts.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { InboxEintrag } from '../../api/typen';
import { schreiben } from '../../api/client';
import { unterschreibeTicket } from '../../api/passkey';
import { useDaten, useKern } from '../../data/Daten';
import { projektName } from '../../data/ableitungen';
import {
  TEXT_TICKET_NEU, nachTicketFehler, passkeyName, ticketAktion, ticketAngaben, ticketAnsage, ticketEnde, ticketGueltig, ticketKurzAngaben,
  sperrZeile, ticketMehrAngaben, ticketNeuZuPruefen, ticketRest, ticketUnklar, vonText, type SendeFehler, type TicketFolge,
} from '../../data/arbeiten';
import { href } from '../../lib/router';
import { rel, time } from '../../lib/time';
import { Icon } from '../Icon';
import { FehlerZeile, KurzFeld, NurLesen, ZielMarke, ZustellZeile, useSchreiben, useTippSperre } from './basis';

// Wortlaut SPEC 15.2 bzw. 6.1. Gerätename und Minuten werden eingesetzt: Das Gerät bestimmt „Face ID“, „Touch ID“ oder „Passkey“,
// die Minuten kommen vom Server (gueltig_min, F16).
const ABGEBROCHEN = 'Face ID abgebrochen. Nichts wurde freigegeben.';
const FUSS = 'Nach der Freigabe lässt die Wache genau diesen Befehl einmal durch, höchstens 30 Minuten lang.';
const BEFEHL = 'Genauer Befehl, den die Wache prüft';
const ENDE_ICON: Record<string, string> = { ausgefuehrt: 'check', abgelaufen: 'clock', abgelehnt: 'x', unbekannt: 'info' };
/** Restzeit rechnet minütlich neu: alle 15 s neu zeichnen, solange das Ticket freigegeben ist (SPEC 6.1, Punkt 5) */
const TAKT_MS = 15000;

type Angabe = { k: string; v: string; mono?: boolean };
const Zeile = ({ a }: { a: Angabe }) => <div><dt>{a.k}</dt><dd className={a.mono ? 'mono' : undefined}>{a.v}</dd></div>;

export function TicketKarte({ e: vonAussen, kompakt = false }: { e: InboxEintrag; kompakt?: boolean }) {
  const k = useKern();
  const { darf, url } = useSchreiben();
  const { neuLaden, takt } = useDaten();
  // Takt der Datenschicht (zählt jedes geladene /api/kern): zeigt nach einer unklaren Freigabe, ob der Stand inzwischen neu ist
  const taktJetzt = useRef(takt); taktJetzt.current = takt;
  // Eintrag aus der Antwort des Servers (Erfolg oder 409 mit aktuellem Stand): gilt, bis der Kern mindestens so neu ist.
  const [vomServer, setVomServer] = useState<InboxEintrag | null>(null);
  const e = vomServer && vomServer.id === vonAussen.id && vomServer.version > vonAussen.version ? vomServer : vonAussen;
  const t = e.ticket;
  const [phase, setPhase] = useState<'ruhe' | 'passkey' | 'ablehnen' | 'sendet' | 'zieht'>('ruhe');
  const [grund, setGrund] = useState('');
  const [fehler, setFehler] = useState<SendeFehler | null>(null);
  const [abgebrochen, setAbgebrochen] = useState(false);
  // Während Aufnahme oder Umwandeln im Feld „Grund“ wird die Ablehnung nicht gesendet
  const [aufnahme, setAufnahme] = useState(false);
  // Tipp auf „Ablehnung senden“ während der Aufnahme: Zeile „Erst die Aufnahme beenden.“ bis die Aufnahme endet (S4)
  const [aufnahmeTipp, setAufnahmeTipp] = useState(false);
  const aufnahmeAn = (an: boolean) => { setAufnahme(an); if (!an) setAufnahmeTipp(false); };
  const [hinweis, setHinweis] = useState<string | null>(null);
  // Netzfehler nach dem Senden der Unterschrift: Takt beim Fehler (ticketUnklar), sonst null
  const [unklar, setUnklar] = useState<number | null>(null);
  // Aufklapper „Genauer Befehl …“ bzw. „Details“; öffnet sich von selbst, wenn sich der Inhalt geändert hat
  const [befehlOffen, setBefehlOffen] = useState(false);
  // Live-Region (steht immer im DOM; n wechselt, damit derselbe Text erneut angesagt wird)
  const [ansage, setAnsage] = useState({ text: '', n: 0 });
  // Fokus nach einem eigenen Schritt: auf den Hauptknopf, die Restzeit, den Hinweis bzw. den Endtext, sobald er gezeichnet ist
  const [fokus, setFokus] = useState<'frei' | 'uhr' | 'hinweis' | 'ende' | null>(null);
  const freiRef = useRef<HTMLButtonElement>(null);
  const uhrRef = useRef<HTMLDivElement>(null);
  const hinweisRef = useRef<HTMLDivElement>(null);
  const endeRef = useRef<HTMLParagraphElement>(null);
  // Ein Versuch je Wunsch: Fehlt das Ziel nach dem nächsten Zeichnen, verfällt der Wunsch (springt nicht später irgendwohin)
  useEffect(() => {
    if (!fokus) return;
    ({ frei: freiRef, uhr: uhrRef, hinweis: hinweisRef, ende: endeRef }[fokus].current?.focus());
    setFokus(null);
  });
  // Wechsel des Inhalts eines offenen Tickets (409 oder still beim Nachladen; ticketNeuZuPruefen): Tipp-Sperre (1,5 s Ruhe, auch nach
  // dem Aufbau), Befehl aufgeklappt, Hinweis bei jedem Wechsel neu eingesetzt und angesagt – vor dem ersten Zeichnen (Layout-Effekt).
  // Freigegeben wird erst mit einem neuen Tipp. Den Fokus nimmt ein Wechsel im Hintergrund nicht weg.
  const sperre = useTippSperre(e, ticketNeuZuPruefen, { abAufbau: true });
  useLayoutEffect(() => { if (sperre.wechsel) setBefehlOffen(true); }, [sperre.wechsel]);
  // Stand der Wechsel bei der letzten eigenen Aktion: danach gilt der Hinweis „geändert“ als gelesen
  const [quittiert, setQuittiert] = useState(0);
  // Tipp in der Sperre nach dem Aufbau (ohne Wechsel): Zeile zeigen, bis die Sperre endet
  const [abgewiesen, setAbgewiesen] = useState(false);
  const [, setTakt] = useState(0);
  const frei = t?.zustand === 'freigegeben';
  useEffect(() => {
    if (!frei) return;
    const id = setInterval(() => setTakt((x) => x + 1), TAKT_MS);
    return () => clearInterval(id);
  }, [frei]);
  if (!t) return null;

  const fid = passkeyName(navigator.userAgent, navigator.maxTouchPoints);
  const abgebrochenText = ABGEBROCHEN.replace('Face ID', fid);
  const neu = () => { setFehler(null); setAbgebrochen(false); setHinweis(null); setUnklar(null); setAbgewiesen(false); setQuittiert(sperre.wechsel); };
  const sage = (text: string) => setAnsage((a) => ({ text, n: a.n + 1 }));
  /** Abgelehnter Schritt: ruhiger Abbruch, unklarer Ausgang, Hinweis über dem aktuellen Stand oder Fehlerzeile (nachTicketFehler) */
  // Kam während des Systemdialogs neuer Inhalt, lief die Sperre verdeckt ab: nach 409 und Abbruch beginnt sie neu.
  const folge = (f: TicketFolge, sonst: () => void, wechselBeimTipp = sperre.wechsel) => {
    if (f.art === 'abgebrochen') { setAbgebrochen(true); sage(abgebrochenText); setFokus('frei'); sperre.neuStart(wechselBeimTipp); }
    else if (f.art === 'unklar') { setUnklar(taktJetzt.current); setFokus('hinweis'); neuLaden(); }
    else if (f.art === 'stand') {
      setVomServer(f.eintrag); setHinweis(f.hinweis); if (f.pruefen) { setBefehlOffen(true); sperre.neuStart(); }
      setGrund(''); setPhase('ruhe'); setFokus('hinweis'); neuLaden();
    } else { setFehler(f.fehler); sonst(); }
  };

  const freigeben = async () => {
    if (phase !== 'ruhe') return;
    if (!sperre.darfTippen()) { setAbgewiesen(true); return; } // Inhalt gerade neu: dieser Tipp galt womöglich dem alten
    neu(); setPhase('passkey');
    const wechselBeimTipp = sperre.wechsel;
    let gesendet = false; // Unterschrift unterwegs: ohne Antwort ist der Ausgang unklar
    try {
      // Challenge zur Karte, wie sie gerade angezeigt wird; lautet das Ticket inzwischen anders, antwortet der Server 409 ticket_geaendert
      const c = await schreiben.ticketChallenge(e.id, { version: e.version, befehl: t.befehl });
      const antwort = await unterschreibeTicket(c.optionen);
      gesendet = true;
      const r = await schreiben.ticketFreigabe(e.id, { vorgang: c.vorgang, antwort });
      setVomServer(r.eintrag ?? null);
      setPhase('ruhe'); sage(ticketAnsage('freigabe', r.eintrag?.ticket)); setFokus('uhr');
      neuLaden();
    } catch (x) { setPhase('ruhe'); folge(nachTicketFehler(x, 'freigabe', fid, { gesendet }), () => setFokus('frei'), wechselBeimTipp); }
  };
  const ablehnen = async () => {
    if (phase === 'sendet') return;
    if (aufnahme) { setAufnahmeTipp(true); return; }
    neu(); setPhase('sendet');
    try {
      const r = await schreiben.ticketAblehnung(e.id, grund.trim());
      setVomServer(r.eintrag ?? null); setGrund(''); setPhase('ruhe'); sage(ticketAnsage('ablehnung', r.eintrag?.ticket)); setFokus('ende');
      neuLaden();
    } catch (x) { folge(nachTicketFehler(x, 'ablehnung', fid), () => setPhase('ablehnen')); }
  };
  const zurueckziehen = async () => {
    if (phase !== 'ruhe') return;
    neu(); setPhase('zieht');
    try {
      const r = await schreiben.ticketZurueck(e.id);
      setVomServer(r.eintrag ?? null); setPhase('ruhe'); sage(ticketAnsage('zurueckziehen', r.eintrag?.ticket)); setFokus('ende');
      neuLaden();
    } catch (x) { setPhase('ruhe'); folge(nachTicketFehler(x, 'zurueckziehen', fid), () => {}); }
  };

  const offen = t.zustand === 'offen';
  const laeuft = phase === 'passkey';
  const ablehnenOffen = phase === 'ablehnen' || phase === 'sendet';
  const ende = ticketEnde(t);
  const gueltig = ticketGueltig(t);
  const rest = frei ? ticketRest(t, Date.now()) : null;
  const zeilen = kompakt ? ticketKurzAngaben(t) : ticketAngaben(t);
  // Kompakt unter „Details“: was oben nicht steht (ohne Aktion und ohne den gezeigten Commit)
  const mehr = kompakt ? ticketMehrAngaben(t) : [];
  const neuerInhalt = offen && sperre.wechsel > quittiert;
  const warnung = hinweis ?? (unklar !== null ? ticketUnklar(takt > unklar, t.zustand) : null) ?? (neuerInhalt ? TEXT_TICKET_NEU : null);
  const aufklappen = (ev: { currentTarget: HTMLDetailsElement }) => setBefehlOffen(ev.currentTarget.open);
  const sperrFrei = sperrZeile({ tippSperre: sperre.gesperrt && (neuerInhalt || abgewiesen), aufnahmeTipp: false }, 'freigeben');
  const sperrAbl = sperrZeile({ tippSperre: false, aufnahmeTipp: aufnahme && aufnahmeTipp }, 'freigeben');
  const fragt = [e.von.sitzung_name, vonText(k, e), rel(e.erstellt)].filter(Boolean).join(' · ');
  const chips: Record<string, ReactNode> = {
    freigegeben: <span className="tk__z tk__z--frei"><Icon name="clock" size={14} />Freigegeben · wartet auf Ausführung</span>,
    ausgefuehrt: <span className="tk__z tk__z--ok"><Icon name="check" size={14} />Ausgeführt</span>,
    abgelaufen: <span className="tk__z tk__z--aus">Abgelaufen</span>,
    abgelehnt: <span className="tk__z tk__z--aus">Abgelehnt</span>,
  };
  const chip = chips[t.zustand] ?? null; // offen zeigt die Knöpfe; ein Chip daneben wäre doppelt
  const projektZeile = <div><dt>Projekt</dt><dd><span className="tk__proj"><ZielMarke ziel={e.projekt} size={18} />{projektName(k, e.projekt)}</span></dd></div>;
  const fragtZeile = <div><dt>Fragt</dt><dd>{fragt}</dd></div>;
  const gueltigZeile = gueltig ? <div><dt>Gültig</dt><dd>{gueltig}</dd></div> : null;

  return (
    <article className={`tk tk--${t.zustand}${kompakt ? ' tk--kompakt' : ''}`} aria-label={`Einmal-Ticket: ${t.kurz}`}>
      <div className="tk__oben">
        <header className="tk__kopf">
          <span className="tk__ic" aria-hidden="true"><Icon name="ticket" size={18} /></span>
          <span className="tk__art">Einmal-Ticket · {ticketAktion(t.aktion)}</span>
          {chip}
        </header>
        <h3 className="tk__t">{kompakt ? <a href={href('inbox', e.id)}>{t.kurz}<Icon name="chev" size={16} /></a> : t.kurz}</h3>
        <dl className="tk__dl">
          <Zeile a={zeilen[0]} />
          {projektZeile}
          {zeilen.slice(1).map((a, i) => <Zeile key={i + a.k} a={a} />)}
          {!kompakt && fragtZeile}
          {!kompakt && gueltigZeile}
        </dl>
        {kompakt ? (
          <details className="tk__befehl tk__mehr" open={befehlOffen} onToggle={aufklappen}>
            <summary><Icon name="chev" size={16} className="tk__auf" />Details</summary>
            <dl className="tk__dl">{mehr.map((a, i) => <Zeile key={i + a.k} a={a} />)}{fragtZeile}{gueltigZeile}</dl>
            <p className="tk__mehr-t">{BEFEHL}</p>
            <code className="mono">{t.befehl}</code>
          </details>
        ) : (
          <details className="tk__befehl" open={befehlOffen} onToggle={aufklappen}><summary><Icon name="chev" size={16} className="tk__auf" />{BEFEHL}</summary><code className="mono">{t.befehl}</code></details>
        )}
      </div>
      <div className="tk__loch" aria-hidden="true" />
      <div className="tk__unten">
        <p className="sr-only" role="status" aria-live="polite">{ansage.text}{ansage.n % 2 ? '\u00a0' : ''}</p>
        {/* Hülle bleibt stabil (Fokus bleibt nach 409 darauf); der Text wird bei jedem Wechsel neu eingesetzt und damit neu angesagt */}
        {warnung && <div ref={hinweisRef} tabIndex={-1} className="zust zust--warn" role="alert"><Icon name="alert" size={18} /><div className="zust__t"><b key={'h' + sperre.wechsel}>{warnung}</b></div></div>}
        {offen && !darf && <NurLesen was="Freigeben" />}
        {offen && darf && !ablehnenOffen && (
          <>
            {abgebrochen && <p className="tk__hinweis"><Icon name="info" size={16} />{abgebrochenText}</p>}
            {fehler && <FehlerZeile f={fehler} />}
            <div className="tk__knoepfe">
              <button type="button" className="btn btn-secondary" onClick={() => { neu(); setPhase('ablehnen'); }} disabled={laeuft}>Ablehnen</button>
              <button ref={freiRef} type="button" className="btn btn-primary tk__frei" onClick={() => void freigeben()} aria-busy={laeuft} disabled={laeuft} aria-disabled={sperre.gesperrt && neuerInhalt || undefined}>
                {laeuft ? <><span className="zust__spin zust__spin--dunkel" aria-hidden="true" />{fid} …</> : <><Icon name="faceid" size={20} />Freigeben ({fid})</>}
              </button>
            </div>
            {/* S3: unter der Knopfzeile, damit der Knopf sich beim Inhaltswechsel nicht bewegt */}
            {sperrFrei && <p className="sperrzeile"><Icon name="info" size={16} />{sperrFrei}</p>}
            {!kompakt && <p className="tk__fuss">{FUSS.replace('30 Minuten', `${t.gueltig_min} Minuten`)}</p>}
          </>
        )}
        {offen && darf && ablehnenOffen && (
          <div className="tk__ablehnen">
            <KurzFeld label="Grund (optional)" wert={grund} setWert={setGrund} platzhalter="z. B. „Erst nach dem Test am Handy“" kompakt onEnter={() => void ablehnen()} autoFocus gesperrt={phase === 'sendet'} onAufnahme={aufnahmeAn} />
            {fehler && <FehlerZeile f={fehler} onErneut={() => void ablehnen()} />}
            <div className="tk__knoepfe">
              <button type="button" className="btn btn-secondary" onClick={() => { setFehler(null); setPhase('ruhe'); }} disabled={phase === 'sendet'}>Zurück</button>
              <button type="button" className="btn btn-glass tk__abl" onClick={() => void ablehnen()} aria-busy={phase === 'sendet'} disabled={phase === 'sendet'} aria-disabled={aufnahme || undefined}>{phase === 'sendet' ? 'Wird gesendet …' : 'Ablehnung senden'}</button>
            </div>
            {sperrAbl && <p className="sperrzeile"><Icon name="info" size={16} />{sperrAbl}</p>}
          </div>
        )}
        {rest && (
          <>
            <div ref={uhrRef} tabIndex={-1} className="tk__uhr" role="timer">
              <span className="tk__uhr-t">
                <b><span aria-hidden="true">Noch {rest.min} min gültig</span><span className="sr-only">Noch {rest.min} Minuten gültig</span></b>
                <span>{[t.gueltig_bis && `bis ${time(t.gueltig_bis)}`, t.freigegeben && `freigegeben ${time(t.freigegeben)}`].filter(Boolean).join(' · ')}</span>
              </span>
              <span className="tk__balken" aria-hidden="true"><i style={{ transform: `scaleX(${rest.anteil.toFixed(3)})` }} /></span>
            </div>
            {e.zustellung && <ZustellZeile z={e.zustellung} kurz={kompakt} rc={e.von.rc_session} onErneut={darf ? () => { void schreiben.erneut(e.id).then(neuLaden, neuLaden); } : undefined} />}
            {fehler && <FehlerZeile f={fehler} />}
            {darf && <button type="button" className="tk__zurueck" onClick={() => void zurueckziehen()} aria-busy={phase === 'zieht'} disabled={phase === 'zieht'}>{phase === 'zieht' ? 'Wird gesendet …' : 'Ticket zurückziehen'}</button>}
          </>
        )}
        {ende && (
          <p ref={endeRef} tabIndex={-1} className={`tk__ende${t.zustand === 'ausgefuehrt' ? ' tk__ende--ok' : ''}`}>
            <Icon name={ENDE_ICON[t.zustand] ?? 'info'} size={18} />
            <span><b>{ende.haupt}</b>{ende.zusatz && <> {ende.zusatz}</>}
              {/* K8: der Weg zur prüfenden Instanz, wie in der Zeile „Nur lesen“ (nur mit eingetragener Tailnet-Adresse) */}
              {t.zustand === 'unbekannt' && url && <a className="nurlesen__a" href={url} target="_blank" rel="noopener noreferrer">Im Tailnet öffnen<Icon name="ext" size={14} /></a>}
            </span>
          </p>
        )}
      </div>
    </article>
  );
}
