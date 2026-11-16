// D1k Antworten auf Inbox-Einträge (Frage, Freigabe, Info): Optionen als Wahlknöpfe (Empfehlung markiert, nichts vorgewählt), kurze
// eigene Antwort, Senden in zwei Schritten (wählen, dann „Antwort senden“). Zustände: Entwurf → Wird gesendet → Gesendet → Angekommen;
// Fehler mit „Erneut senden“ (Text bleibt); geänderte Frage (neu lesen, Entwurf bleibt); schon beantwortet; nur lesen.
// Zwei Größen: voll (Inbox-Detail) und kompakt (Ebene „Als Nächstes“, Projekt). SPEC D1k Abschnitt 3; Logik in data/arbeiten.ts.
// Mikrofon im Feld (KurzFeld, SPEC 5) nur mit Sprache auf der Instanz; nur dann nennen Platzhalter und Hinweis das Sprechen.
import { useId, useState } from 'react';
import type { InboxEintrag } from '../../api/typen';
import { schreiben } from '../../api/client';
import { useDaten } from '../../data/Daten';
import { ersterSatz } from '../../data/ableitungen';
import { antwortOhneNachweis, frageGeaendert, kannAntworten, nachAblehnung, nachGeaendert, pruefeEingabe, sendeErgebnis, sperrZeile, type SendeFehler } from '../../data/arbeiten';
import { dayTime } from '../../lib/time';
import { Chip } from '../ui';
import { Icon } from '../Icon';
import { FehlerZeile, KurzFeld, NurLesen, ZielKapsel, ZustellZeile, useSchreiben, useTippSperre, useZiel } from './basis';

/** Kompakt: so viele Optionen sichtbar, der Rest hinter „N weitere Optionen“ */
const KOMPAKT_MAX_OPT = 3;

/** Optionen nur zum Lesen (nur lesen, schon beantwortet, Ticket): wie D1j, mit „Empfohlen“ und „Deine Wahl“ */
export function OptionenLesen({ e, kompakt = false }: { e: InboxEintrag; kompakt?: boolean }) {
  if (!e.optionen.length) return null;
  const gewaehlt = e.antwort?.option;
  return (
    <div className={`opts${kompakt ? ' opts--kompakt' : ''}`}>{e.optionen.map((o) => {
      const rec = e.empfehlung?.option === o.id;
      return (
        <div key={o.id} className={'opt' + (gewaehlt === o.id ? ' opt--chosen' : rec && e.status === 'offen' ? ' opt--rec' : '')}>
          <span className="opt__key" aria-hidden="true">{o.id.length <= 2 ? o.id : o.id[0]}</span>
          <div className="opt__body">
            <span className="opt__label">{o.label}{rec && <Chip kind="acc">Empfohlen</Chip>}{gewaehlt === o.id && <Chip kind="ok" icon="check">Deine Wahl</Chip>}</span>
            {o.beschreibung && !kompakt && <span className="opt__desc">{o.beschreibung}</span>}
          </div>
        </div>
      );
    })}</div>
  );
}

/** Warnzeile (schon beantwortet, Frage geändert); `zusatz` z. B. der erste Satz der neuen Frage in der kompakten Form */
function WarnZeile({ text, zusatz }: { text: string; zusatz?: string }) {
  return <div className="zust zust--warn" role="alert"><Icon name="alert" size={18} /><div className="zust__t"><b>{text}</b>{zusatz && <span>{zusatz}</span>}</div></div>;
}

/** Antwort-Kachel: Text, Kanal und Zeit; bei Antworten über das Cockpit die Zustellung und – ohne Bestätigung des Servers – ein ruhiger
 *  Chip. Mit `konflikt` steht darüber die Warnzeile „Schon beantwortet …“ (SPEC 3.3). „Erneut anstoßen“ nur, wenn geschrieben werden darf. */
export function AntwortKachel({ e, kompakt = false, konflikt = null }: { e: InboxEintrag; kompakt?: boolean; konflikt?: string | null }) {
  const { darf } = useSchreiben();
  const { neuLaden } = useDaten();
  const a = e.antwort;
  if (!a) return konflikt ? <WarnZeile text={konflikt} /> : null;
  return (
    <div className="antw antw--fertig">
      {konflikt && <WarnZeile text={konflikt} />}
      <div className="answer">
        <b>{a.text}</b>
        <small>{a.kanal === 'app' ? 'Per Claude-App' : 'Per Cockpit'} · {dayTime(a.zeit)}</small>
        {antwortOhneNachweis(e) && <Chip icon="alert">Ohne Cockpit-Nachweis</Chip>}
      </div>
      {a.kanal === 'cockpit' && e.zustellung && (
        <ZustellZeile z={e.zustellung} rc={e.von.rc_session} kurz={kompakt} onErneut={darf ? () => { void schreiben.erneut(e.id).then(neuLaden, neuLaden); } : undefined} />
      )}
    </div>
  );
}

/** Antwortfeld. `onGesendet(warnung)`: nach dem Senden (warnung null) bzw. wenn der Eintrag inzwischen anderswo beantwortet wurde
 *  (warnung = Text der Warnzeile). Wer das Feld danach durch eine lesende Ansicht ersetzt, zeigt die Warnung dort weiter. */
export function AntwortFeld({ e: vonAussen, kompakt = false, autoFocus = false, onGesendet }: {
  e: InboxEintrag; kompakt?: boolean; autoFocus?: boolean; onGesendet?: (warnung: string | null) => void;
}) {
  const { darf, sprache } = useSchreiben();
  // Während Aufnahme oder Umwandeln wird nicht gesendet (der Text kommt erst noch zum Prüfen ins Feld)
  const [aufnahme, setAufnahme] = useState(false);
  // Tipp auf „Antwort senden“ während der Aufnahme: Zeile „Erst die Aufnahme beenden.“ bis die Aufnahme endet (S4)
  const [aufnahmeTipp, setAufnahmeTipp] = useState(false);
  const aufnahmeAn = (an: boolean) => { setAufnahme(an); if (!an) setAufnahmeTipp(false); };
  const { neuLaden } = useDaten();
  const gid = useId();
  // Eintrag aus der Antwort des Servers (Erfolg oder 409): gilt, bis der Kern mindestens so neu ist.
  const [vomServer, setVomServer] = useState<InboxEintrag | null>(null);
  const e = vomServer && vomServer.id === vonAussen.id && vomServer.version > vonAussen.version ? vomServer : vonAussen;
  const { name: ziel } = useZiel(e.projekt);
  // Gewählte Option so, wie sie beim Tippen lautete (Kennung, Beschriftung, Beschreibung)
  const [wahl, setWahl] = useState<InboxEintrag['optionen'][number] | null>(null);
  const [text, setText] = useState('');
  const [phase, setPhase] = useState<'entwurf' | 'sendet'>('entwurf');
  const [fehler, setFehler] = useState<SendeFehler | null>(null);
  const [leer, setLeer] = useState(false);
  const [warnung, setWarnung] = useState<string | null>(null);
  const [mehr, setMehr] = useState(false);
  // Tipp-Sperre: Wechseln Titel, Text oder Optionen der Frage (409 oder beim Nachladen), zählt „Antwort senden“ erst nach 1,5 s Ruhe
  const sperre = useTippSperre(e, frageGeaendert);

  if (e.art === 'auftrag') return null;
  if (!kannAntworten(e)) {
    // Beantwortet (hier gesendet oder anderswo) bzw. nicht mehr offen: Optionen lesend, Antwort-Kachel mit Zustellung
    const Huelle = kompakt ? 'div' : 'section';
    return <Huelle className={kompakt ? 'antw antw--fertig' : 'antw antw--fertig sect'} aria-label={kompakt ? undefined : 'Deine Antwort'}>{!kompakt && <OptionenLesen e={e} />}<AntwortKachel e={e} kompakt={kompakt} konflikt={warnung} /></Huelle>;
  }
  if (!darf) return <div className={kompakt ? 'antw antw--lesen' : 'antw antw--lesen sect'}>{!kompakt && <OptionenLesen e={e} />}<NurLesen /></div>;

  const opts = e.optionen;
  // Fehlt die gewählte Option nach einem Nachladen oder lautet sie anders, gilt keine Wahl (gleiche Regel wie nach 409).
  const gilt = nachGeaendert({ option: wahl?.id ?? null, text }, e, { optionen: wahl ? [wahl] : [] }).option;
  const sendet = phase === 'sendet';

  const senden = async () => {
    if (sendet) return;
    if (aufnahme) { setAufnahmeTipp(true); return; }
    if (!sperre.darfTippen()) return; // Frage gerade neu: dieser Tipp galt womöglich der alten (die Sperr-Zeile steht schon)
    const pruefung = pruefeEingabe({ option: gilt, text });
    if (pruefung === 'leer') { setLeer(true); return; }
    if (pruefung) return; // zu lang (nur nach dem Umwandeln möglich): das Feld sagt „N Zeichen zu viel – bitte kürzen“
    const t = text.trim();
    setLeer(false); setFehler(null); setWarnung(null); setPhase('sendet');
    try {
      const r = await schreiben.antwort(e.id, { option: gilt, text: t, version: e.version, frage_pruefwert: e.frage_pruefwert ?? '' });
      setVomServer(r.eintrag ?? null);
      onGesendet?.(null);
      neuLaden();
    } catch (x) {
      const a = nachAblehnung(sendeErgebnis(x), e, { option: gilt, text });
      if (a.art === 'fehler') setFehler(a.fehler);
      else {
        setVomServer(a.eintrag); setWarnung(a.warnung);
        // Geänderte Frage: Sperre sofort neu (bei gleicher Version kommt die neue Frage erst mit dem nächsten /api/kern; bis dahin zählt kein Tipp)
        if (a.art === 'neu_lesen') { setWahl(a.eintrag.optionen.find((o) => o.id === a.entwurf.option) ?? null); setText(a.entwurf.text); sperre.neuStart(); } else onGesendet?.(a.warnung);
        neuLaden();
      }
    } finally { setPhase('entwurf'); }
  };

  const info = e.art === 'info';
  const sperrText = sperrZeile({ tippSperre: sperre.gesperrt, aufnahmeTipp: aufnahme && aufnahmeTipp }, 'senden');
  const sichtbar = kompakt && !mehr ? opts.slice(0, KOMPAKT_MAX_OPT) : opts;
  const Huelle = kompakt ? 'div' : 'section';
  return (
    <Huelle className={`antw${kompakt ? ' antw--kompakt' : ' sect'}`} data-phase={phase} aria-labelledby={kompakt ? undefined : gid + 'h'}>
      {!kompakt && <div className="antw__kopf"><h2 className="antw__h" id={gid + 'h'}>{info ? 'Kurz antworten' : 'Deine Antwort'}</h2><ZielKapsel ziel={e.projekt} /></div>}
      {warnung && <WarnZeile text={warnung} zusatz={kompakt ? ersterSatz(e.frage) : undefined} />}
      {opts.length > 0 && (
        <div className={`wahl${kompakt ? ' wahl--kompakt' : ''}`} role="radiogroup" aria-labelledby={kompakt ? undefined : gid + 'h'} aria-label={kompakt ? 'Antwort wählen' : undefined}>
          {sichtbar.map((o) => {
            const rec = e.empfehlung?.option === o.id;
            const an = gilt === o.id;
            return (
              <label key={o.id} className={`wahl__o${an ? ' is-an' : ''}${rec ? ' is-rec' : ''}`}>
                <input type="radio" name={gid} value={o.id} checked={an} disabled={sendet}
                  onChange={() => { setWahl(o); setLeer(false); }} onClick={() => { if (an) setWahl(null); }} />
                <span className="wahl__punkt" aria-hidden="true"><Icon name="check" size={14} /></span>
                <span className="wahl__body">
                  <span className="wahl__l">{o.label}</span>
                  {o.beschreibung && !kompakt && <span className="wahl__d">{o.beschreibung}</span>}
                </span>
                {rec && <span className="wahl__rec"><Icon name="seal" size={14} />Empfohlen</span>}
              </label>
            );
          })}
          {kompakt && opts.length > KOMPAKT_MAX_OPT && !mehr && <button type="button" className="wahl__mehr" onClick={() => setMehr(true)}>{opts.length - KOMPAKT_MAX_OPT} weitere Optionen</button>}
        </div>
      )}
      <KurzFeld label={opts.length ? 'Eigene Antwort (optional)' : info ? 'Rückfrage oder Notiz' : 'Antworttext'} wert={text} setWert={(s) => { setText(s); setLeer(false); }}
        platzhalter={opts.length ? 'z. B. „Ja, aber erst nach dem Test“' : sprache ? 'Kurz schreiben oder sprechen' : 'Kurz schreiben'} kompakt={kompakt} onEnter={() => void senden()} autoFocus={autoFocus} onAufnahme={aufnahmeAn} />
      {leer && <p className="antw__leer" role="alert"><Icon name="info" size={16} />{opts.length ? 'Wähle eine Option oder schreib eine kurze Antwort.' : sprache ? 'Schreib oder sprich zuerst eine kurze Antwort.' : 'Schreib zuerst eine kurze Antwort.'}</p>}
      {fehler && <FehlerZeile f={fehler} onErneut={() => void senden()} />}
      <div className="antw__fuss">
        {kompakt && <span className="antw__ziel">Weckt <b>{ziel}</b></span>}
        <button type="button" className="btn btn-primary antw__senden" onClick={() => void senden()} aria-busy={sendet} disabled={sendet} aria-disabled={sperre.gesperrt || aufnahme || undefined}>
          {sendet ? <><span className="zust__spin zust__spin--dunkel" aria-hidden="true" />Wird gesendet …</> : <><Icon name="send" size={18} />Antwort senden</>}
        </button>
      </div>
      {/* S3: unter dem Knopf, damit er sich beim Inhaltswechsel nicht bewegt */}
      {sperrText && <p className="sperrzeile"><Icon name="info" size={16} />{sperrText}</p>}
      {!kompakt && <p className="antw__info">Die Antwort geht in die Inbox und weckt die Sitzung, die gefragt hat.</p>}
    </Huelle>
  );
}
