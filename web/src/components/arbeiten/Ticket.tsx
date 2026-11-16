// D1k Einmal-Ticket (SPEC D1k 6): Freigabe genau einer Aktion (Deploy, Push, Merge) mit dem Passkey des Geräts, genau einmal und nur
// so lange, wie der Server sagt (gueltig_min, zustand, gueltig_bis kommen vom Server, F16). Beleg-Form: feste Fläche, Lochung,
// Aktion als Liste mit Commit in Mono, eigener Kopf „Einmal-Ticket“.
// Zustände: offen · Face ID läuft · Face ID abgebrochen · ablehnen (Grund) · freigegeben (Restzeit, Zustellung, zurückziehen) ·
// ausgeführt · abgelaufen · abgelehnt bzw. zurückgezogen · Stand unbekannt (lesende Instanz ohne Schlüssel) · nur lesen.
// Voll im Inbox-Detail, kompakt (K-H1) in „Als Nächstes“ und im Projekt: Kopf, Titel, Projekt, Aktion und Commit, Hauptknopf;
// „Details“ klappt die übrigen Angaben und den Befehl auf.
// Freigabe echt: Challenge des Servers (gebunden an Version und Befehl der angezeigten Karte) → Systemdialog des Geräts
// (unterschreibeTicket) → Unterschrift an den Server. Kein eigener Dialog, keine Nachbildung. Texte und Regeln: data/arbeiten.ts.
import { useEffect, useState, type ReactNode } from 'react';
import type { InboxEintrag } from '../../api/typen';
import { schreiben } from '../../api/client';
import { unterschreibeTicket } from '../../api/passkey';
import { useDaten, useKern } from '../../data/Daten';
import { agentName, projektName } from '../../data/ableitungen';
import { nachTicketFehler, passkeyName, ticketAktion, ticketAngaben, ticketEnde, ticketGueltig, ticketKurzAngaben, ticketRest, type SendeFehler, type TicketFolge } from '../../data/arbeiten';
import { href } from '../../lib/router';
import { rel, time } from '../../lib/time';
import { Icon } from '../Icon';
import { FehlerZeile, KurzFeld, NurLesen, ZielMarke, ZustellZeile, useSchreiben } from './basis';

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
  const { darf } = useSchreiben();
  const { neuLaden } = useDaten();
  // Eintrag aus der Antwort des Servers (Erfolg oder 409 mit aktuellem Stand): gilt, bis der Kern mindestens so neu ist.
  const [vomServer, setVomServer] = useState<InboxEintrag | null>(null);
  const e = vomServer && vomServer.id === vonAussen.id && vomServer.version > vonAussen.version ? vomServer : vonAussen;
  const t = e.ticket;
  const [phase, setPhase] = useState<'ruhe' | 'passkey' | 'ablehnen' | 'sendet' | 'zieht'>('ruhe');
  const [grund, setGrund] = useState('');
  const [fehler, setFehler] = useState<SendeFehler | null>(null);
  const [abgebrochen, setAbgebrochen] = useState(false);
  const [hinweis, setHinweis] = useState<string | null>(null);
  const [, setTakt] = useState(0);
  const frei = t?.zustand === 'freigegeben';
  useEffect(() => {
    if (!frei) return;
    const id = setInterval(() => setTakt((x) => x + 1), TAKT_MS);
    return () => clearInterval(id);
  }, [frei]);
  if (!t) return null;

  const fid = passkeyName(navigator.userAgent, navigator.maxTouchPoints);
  const neu = () => { setFehler(null); setAbgebrochen(false); setHinweis(null); };
  /** Abgelehnter Schritt: Hinweis über dem aktuellen Stand, ruhiger Abbruch oder Fehlerzeile (nachTicketFehler) */
  const folge = (f: TicketFolge, sonst: () => void) => {
    if (f.art === 'abgebrochen') setAbgebrochen(true);
    else if (f.art === 'stand') { setVomServer(f.eintrag); setHinweis(f.hinweis); setGrund(''); setPhase('ruhe'); neuLaden(); }
    else { setFehler(f.fehler); sonst(); }
  };

  const freigeben = async () => {
    if (phase !== 'ruhe') return;
    neu(); setPhase('passkey');
    try {
      // Challenge zur Karte, wie sie gerade angezeigt wird; lautet das Ticket inzwischen anders, antwortet der Server 409 ticket_geaendert
      const c = await schreiben.ticketChallenge(e.id, { version: e.version, befehl: t.befehl });
      const antwort = await unterschreibeTicket(c.optionen);
      const r = await schreiben.ticketFreigabe(e.id, { vorgang: c.vorgang, antwort });
      setVomServer(r.eintrag ?? null);
      setPhase('ruhe');
      neuLaden();
    } catch (x) { setPhase('ruhe'); folge(nachTicketFehler(x, 'freigabe', fid), () => {}); }
  };
  const ablehnen = async () => {
    if (phase === 'sendet') return;
    neu(); setPhase('sendet');
    try {
      const r = await schreiben.ticketAblehnung(e.id, grund.trim());
      setVomServer(r.eintrag ?? null); setGrund(''); setPhase('ruhe');
      neuLaden();
    } catch (x) { folge(nachTicketFehler(x, 'ablehnung', fid), () => setPhase('ablehnen')); }
  };
  const zurueckziehen = async () => {
    if (phase !== 'ruhe') return;
    neu(); setPhase('zieht');
    try {
      const r = await schreiben.ticketZurueck(e.id);
      setVomServer(r.eintrag ?? null); setPhase('ruhe');
      neuLaden();
    } catch (x) { setPhase('ruhe'); folge(nachTicketFehler(x, 'zurueckziehen', fid), () => {}); }
  };

  const offen = t.zustand === 'offen';
  const laeuft = phase === 'passkey';
  const ablehnenOffen = phase === 'ablehnen' || phase === 'sendet';
  const ende = ticketEnde(t);
  const gueltig = ticketGueltig(t);
  const rest = frei ? ticketRest(t, Date.now()) : null;
  const kurz = ticketKurzAngaben(t);
  const zeilen = kompakt ? kurz : ticketAngaben(t);
  // Kompakt unter „Details“: was oben nicht steht (ohne Aktion und ohne den gezeigten Commit)
  const mehr = kompakt ? ticketAngaben(t).filter((a) => a.k !== 'Aktion' && !kurz.includes(a)) : [];
  const fragt = [e.von.sitzung_name, agentName(k, e.von.agent), rel(e.erstellt)].filter(Boolean).join(' · ');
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
        <h3 className="tk__t">{kompakt ? <a href={href('inbox', e.id)}>{t.kurz}</a> : t.kurz}</h3>
        <dl className="tk__dl">
          <Zeile a={zeilen[0]} />
          {projektZeile}
          {zeilen.slice(1).map((a, i) => <Zeile key={i + a.k} a={a} />)}
          {!kompakt && fragtZeile}
          {!kompakt && gueltigZeile}
        </dl>
        {kompakt ? (
          <details className="tk__befehl tk__mehr">
            <summary><Icon name="chev" size={16} className="tk__auf" />Details</summary>
            <dl className="tk__dl">{mehr.map((a, i) => <Zeile key={i + a.k} a={a} />)}{fragtZeile}{gueltigZeile}</dl>
            <p className="tk__mehr-t">{BEFEHL}</p>
            <code className="mono">{t.befehl}</code>
          </details>
        ) : (
          <details className="tk__befehl"><summary><Icon name="chev" size={16} className="tk__auf" />{BEFEHL}</summary><code className="mono">{t.befehl}</code></details>
        )}
      </div>
      <div className="tk__loch" aria-hidden="true" />
      <div className="tk__unten">
        {hinweis && <div className="zust zust--warn" role="alert"><Icon name="alert" size={18} /><div className="zust__t"><b>{hinweis}</b></div></div>}
        {offen && !darf && <NurLesen was="Freigeben" />}
        {offen && darf && !ablehnenOffen && (
          <>
            {abgebrochen && <p className="tk__hinweis" role="status"><Icon name="info" size={16} />{ABGEBROCHEN.replace('Face ID', fid)}</p>}
            {fehler && <FehlerZeile f={fehler} />}
            <div className="tk__knoepfe">
              <button type="button" className="btn btn-secondary" onClick={() => { neu(); setPhase('ablehnen'); }} disabled={laeuft}>Ablehnen</button>
              <button type="button" className="btn btn-primary tk__frei" onClick={() => void freigeben()} aria-busy={laeuft} disabled={laeuft}>
                {laeuft ? <><span className="zust__spin zust__spin--dunkel" aria-hidden="true" />{fid} …</> : <><Icon name="faceid" size={20} />Freigeben ({fid})</>}
              </button>
            </div>
            {!kompakt && <p className="tk__fuss">{FUSS.replace('30 Minuten', `${t.gueltig_min} Minuten`)}</p>}
          </>
        )}
        {offen && darf && ablehnenOffen && (
          <div className="tk__ablehnen">
            <KurzFeld label="Grund (optional)" wert={grund} setWert={setGrund} platzhalter="z. B. „Erst nach dem Test am Handy“" kompakt onEnter={() => void ablehnen()} autoFocus gesperrt={phase === 'sendet'} />
            {fehler && <FehlerZeile f={fehler} onErneut={() => void ablehnen()} />}
            <div className="tk__knoepfe">
              <button type="button" className="btn btn-secondary" onClick={() => { setFehler(null); setPhase('ruhe'); }} disabled={phase === 'sendet'}>Zurück</button>
              <button type="button" className="btn btn-glass tk__abl" onClick={() => void ablehnen()} aria-busy={phase === 'sendet'} disabled={phase === 'sendet'}>{phase === 'sendet' ? 'Wird gesendet …' : 'Ablehnung senden'}</button>
            </div>
          </div>
        )}
        {rest && (
          <>
            <div className="tk__uhr" role="timer" aria-label={`Noch ${rest.min} Minuten gültig`}>
              <span className="tk__uhr-t">
                <b>Noch {rest.min} min gültig</b>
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
          <p className={`tk__ende${t.zustand === 'ausgefuehrt' ? ' tk__ende--ok' : ''}`}>
            <Icon name={ENDE_ICON[t.zustand] ?? 'info'} size={18} />
            <span><b>{ende.haupt}</b>{ende.zusatz && <> {ende.zusatz}</>}</span>
          </p>
        )}
      </div>
    </article>
  );
}
