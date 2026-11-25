// D1k: Arbeitsteil eines Projekts in Fokus-Ebene (Desktop) und Projekt-Blatt (Handy, 2D), SPEC D1k 3.1 und 4: offene Eingabe
// „Aufgabe an …“, „Wartet auf dich“ mit dem ersten wartenden Element zum direkten Antworten (gleiche Regel wie „Als Nächstes“: die
// bearbeitete Karte bleibt stehen, bis „Weiter zur nächsten“ getippt wird), „N weitere in der Inbox“ und „Unterwegs“ dieses Projekts.
// Ersetzt den Hinweis „N Fragen warten“ aus D1j. Gezählt wird nur über `wartet` (offenFuer): Aufträge und Infos warten nie auf dich.
// Ein Einmal-Ticket steht als kompakte Ticket-Karte da (freigeben, ablehnen, zurückziehen; Aufgabe 12).
import { useEffect, useId, useRef, useState } from 'react';
import { useApp } from '../../app/AppContext';
import { useKern } from '../../data/Daten';
import { offenFuer } from '../../data/ableitungen';
import { kannAntworten, naechsteKarte, weitereAnzahl } from '../../data/arbeiten';
import { frist } from '../../lib/time';
import { href, hrefQ } from '../../lib/router';
import { Icon } from '../Icon';
import { AntwortFeld, AntwortKachel } from './Antwort';
import { AuftragFeld, UnterwegsListe } from './Auftrag';
import { TicketKarte } from './Ticket';
import { LaufListe } from '../Lauf';

export function ProjektArbeit({ slug, mitAuftrag }: { slug: string; mitAuftrag: boolean }) {
  const k = useKern();
  const { auftrag, schliesseAuftrag } = useApp();
  const hid = useId();
  // Blatt schließen, Projekt wechseln, Fokus-Ebene verlassen: die Eingabe dieses Projekts schließt mit (der Entwurf bleibt im App-Zustand),
  // sonst stünde sie beim nächsten Öffnen ungefragt wieder offen da. Gelesen wird der Zustand beim Aufräumen, nicht beim Aufbau.
  const jetzt = useRef({ auftrag, schliesseAuftrag }); jetzt.current = { auftrag, schliesseAuftrag };
  useEffect(() => () => { const { auftrag: a, schliesseAuftrag: zu } = jetzt.current; if (mitAuftrag && a?.ziel === slug) zu(); }, [slug, mitAuftrag]);
  // Die Karte, an der gerade gearbeitet wird, bleibt stehen (auch nach dem Senden), bis „Weiter“ getippt wird
  const [halt, setHalt] = useState<string | null>(null);
  const [warnung, setWarnung] = useState<{ id: string; text: string } | null>(null);
  const offene = offenFuer(k, slug);
  const erste = naechsteKarte(k, halt, slug);
  const weitere = weitereAnzahl(k, halt, slug);
  const fertig = !!erste && erste.id === halt && erste.status !== 'offen';
  const f = erste && !fertig ? frist(erste.frist) : null;
  const halte = () => { if (!halt && erste) setHalt(erste.id); };
  return (
    <div className="parb">
      {mitAuftrag && auftrag?.ziel === slug && <AuftragFeld ziel={slug} ruf={auftrag.n} onZu={schliesseAuftrag} autoFocus />}
      {erste && (
        <section className="parb__wartet" aria-labelledby={hid} onPointerDownCapture={halte} onFocusCapture={halte} onClickCapture={halte}>
          <h3 className="parb__h" id={hid}>{fertig ? 'Erledigt' : offene.length <= 1 ? 'Wartet auf dich' : `${offene.length} warten auf dich`}{f && <small className={f.over ? 'is-danger' : 'is-acc'}>{f.short}</small>}</h3>
          {erste.ticket ? <TicketKarte key={erste.id} e={erste} kompakt /> : (
            <div className="parb__frage">
              <a className="parb__t" href={href('inbox', erste.id)}>{erste.titel}<Icon name="chev" size={16} /></a>
              {kannAntworten(erste) ? <AntwortFeld key={erste.id} e={erste} kompakt onGesendet={(t) => setWarnung(t ? { id: erste.id, text: t } : null)} />
                : <AntwortKachel e={erste} kompakt konflikt={warnung?.id === erste.id ? warnung.text : null} />}
            </div>
          )}
          {fertig && <button type="button" className="btn btn-glass next__weiter" onClick={() => { setHalt(null); setWarnung(null); }}>{weitere ? `Weiter zur nächsten (${weitere})` : 'Fertig'}<Icon name="chev" size={18} /></button>}
          {!fertig && weitere > 0 && <a className="parb__mehr" href={hrefQ(['inbox'], { projekt: slug })}>{weitere} weitere in der Inbox<Icon name="chev" size={16} /></a>}
        </section>
      )}
      {/* D1l: was gerade läuft (nur schreibende Instanz; Cloudflare zeigt nur den Kopf-Chip) – vor „Unterwegs“, beides ist Arbeit anderer */}
      <LaufListe slug={slug} />
      <UnterwegsListe ziel={slug} />
    </div>
  );
}
