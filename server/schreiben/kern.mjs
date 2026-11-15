// Kern-Anreicherung der Inbox (Phase 2): reine Funktion über die Einträge des Index.
// Je Eintrag: zustellung (oder null), ergebnis (Kennung des jüngsten Eintrags mit bezug = Kennung), echt (Auftrag aus dem
// Cockpit: quelle „cockpit“, Kennung in der Liste echter Aufträge und gleicher Prüfwert) und antwort_echt (Antwort übers
// Cockpit: Kennung in der Liste echter Antworten und gleicher Prüfwert). Die Prüfwerte der Dateien bildet die Inbox-Quelle
// mit echtHash aus dem rohen Eintrag; ändert jemand den Text danach in der Datei, stimmt der Prüfwert nicht mehr.

const gleich = (gemerkt, aktuell) => typeof gemerkt === 'string' && gemerkt !== '' && gemerkt === aktuell;
const juenger = (a, b) => {
  const ta = Date.parse(a.erstellt) || 0; const tb = Date.parse(b.erstellt) || 0;
  return ta !== tb ? ta > tb : String(a.id) > String(b.id);
};

/**
 * inbox: Einträge aus dem Index. opts:
 *   zustellung      { <id>: { status, sitzung, slug, anlass, zeit } } (zustellung.alle())
 *   auftraegeEcht   Map Kennung → Prüfwert (auftraege-echt.json)
 *   antwortenEcht   Map Kennung → Prüfwert (antworten-echt.json)
 *   pruefwerte      Map Kennung → { auftrag, antwort } (aus den Dateien, Index)
 *   ticketSchluessel, jetzt  für das Ticket (Aufgabe 7); hier bleibt `ticket` unverändert.
 * Liefert neue Objekte; die Eingabe bleibt unverändert.
 */
export function reichereAn(inbox, { zustellung = {}, auftraegeEcht = new Map(), antwortenEcht = new Map(), pruefwerte = new Map() } = {}) {
  const ergebnis = new Map();
  for (const e of inbox) {
    if (typeof e.bezug !== 'string' || !e.bezug) continue;
    const bisher = ergebnis.get(e.bezug);
    if (!bisher || juenger(e, bisher)) ergebnis.set(e.bezug, e);
  }
  return inbox.map((e) => {
    const p = pruefwerte.get(e.id) || {};
    return {
      ...e,
      zustellung: zustellung && Object.hasOwn(zustellung, e.id) ? zustellung[e.id] : null,
      ergebnis: ergebnis.has(e.id) ? ergebnis.get(e.id).id : null,
      echt: e.art === 'auftrag' && e.quelle === 'cockpit' && gleich(auftraegeEcht.get(e.id), p.auftrag),
      antwort_echt: Boolean(e.antwort) && gleich(antwortenEcht.get(e.id), p.antwort),
    };
  });
}
