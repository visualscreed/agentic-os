// D1k Ergebnis ↔ Auftrag (SPEC D1k Abschnitt 7): Bezug-Kasten am Ergebnis-Eintrag (Link zum Auftrag) und Detail eines Auftrags
// (Ziel, Text, Zustellung, Link zum Ergebnis bzw. „Wird bearbeitet“). Der Rückweg ist ein Link in beide Richtungen, kein Verlauf.
// „+“ Aufgabe (PlusKnopf, AuftragFeld) und „Unterwegs“ kommen mit der nächsten Aufgabe dazu.
import type { InboxEintrag } from '../../api/typen';
import { schreiben } from '../../api/client';
import { useDaten, useKern } from '../../data/Daten';
import { byId } from '../../data/ableitungen';
import { dayTime, rel } from '../../lib/time';
import { href } from '../../lib/router';
import { Icon } from '../Icon';
import { ZielKapsel, ZielMarke, ZustellZeile, useSchreiben } from './basis';

/** Ergebnis-Eintrag (`bezug` = Kennung des Auftrags): Kasten „Ergebnis zu deinem Auftrag vom …“ mit dem Auftragstext, Link zurück */
export function ErgebnisBezug({ e }: { e: InboxEintrag }) {
  const k = useKern();
  if (!e.bezug) return null;
  const a = byId(k, e.bezug);
  if (!a) {
    return (
      <div className="bezug">
        <span className="bezug__ic" aria-hidden="true"><Icon name="reply" size={18} /></span>
        <span className="bezug__b"><span className="bezug__k">Ergebnis zu deinem Auftrag</span><span className="bezug__t">Auftrag nicht mehr vorhanden</span></span>
      </div>
    );
  }
  return (
    <a className="bezug" href={href('inbox', a.id)}>
      <span className="bezug__ic" aria-hidden="true"><Icon name="reply" size={18} /></span>
      <span className="bezug__b">
        <span className="bezug__k">Ergebnis zu deinem Auftrag vom {dayTime(a.erstellt)}</span>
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
