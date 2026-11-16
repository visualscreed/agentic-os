// Kern-Anreicherung der Inbox (Phase 2): reine Funktion über die Einträge des Index.
// Je Eintrag: zustellung (oder null), ergebnis (Kennung des jüngsten Eintrags mit bezug = Kennung), echt (Auftrag aus dem
// Cockpit: quelle „cockpit“, Kennung in der Liste echter Aufträge und gleicher Prüfwert) und antwort_echt (Antwort übers
// Cockpit: Kennung in der Liste echter Antworten und gleicher Prüfwert). Die Prüfwerte der Dateien bildet die Inbox-Quelle
// mit echtHash aus dem rohen Eintrag; ändert jemand den Text danach in der Datei, stimmt der Prüfwert nicht mehr.
// Einmal-Ticket (Aufgabe 7): `ticket` in der SPEC-Form; Zustand nur aus ticketZustand (F16). Eine Freigabe zählt nur mit
// gültiger Passkey-Unterschrift über den Ticket-Inhalt (dieselbe Prüfung wie die Wache). Eine gefälschte Freigabe gilt
// als nicht vorhanden: Der Eintrag bleibt offen (Status, Liste, Zähler) und trägt keine Antwort. Ohne Schlüssel (lesende
// Instanz ohne Schlüsseldatei) lässt sich das nicht prüfen: Der Eintrag bleibt, wie er ist, der Zustand heißt „unbekannt“.
// Eine Marke der Wache (cockpit-inbox markeZeit) zählt als verbraucht, auch wenn `verbraucht` nicht in der Datei steht.
// frage_pruefwert (Aufgabe 9): Prüfwert der Frage (echtHash „frage“) nur bei Einträgen, die man beantworten kann (offen, ohne
// Ticket, kein Auftrag). Die Oberfläche schickt ihn mit der Antwort zurück; weicht er ab, antwortet der Server 409 frage_geaendert.
import { createRequire } from 'node:module';

const T = createRequire(import.meta.url)('../../werkzeuge/ticket.cjs');

const gleich = (gemerkt, aktuell) => typeof gemerkt === 'string' && gemerkt !== '' && gemerkt === aktuell;
const juenger = (a, b) => {
  const ta = Date.parse(a.erstellt) || 0; const tb = Date.parse(b.erstellt) || 0;
  return ta !== tb ? ta > tb : String(a.id) > String(b.id);
};
const istObjekt = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const hatTicket = (e) => istObjekt(e) && e.art === 'freigabe' && istObjekt(e.ticket);
/** Kann man den Eintrag im Cockpit beantworten? Offen, ohne Ticket (das geht nur über die Freigabe), kein Auftrag. */
const beantwortbar = (e) => e.status === 'offen' && !e.ticket && e.art !== 'auftrag';

/** Ticket-Inhalt eines Eintrags für Challenge und Unterschrift (werkzeuge/ticket.cjs, ticketInhalt). */
export function ticketDaten(e, ausgestellt) {
  return { id: e.id, projekt: e.projekt, aktion: e.ticket.aktion, befehl: e.ticket.befehl, ausgestellt, skript_sha256: e.ticket.skript_sha256 };
}

/** Trägt die Freigabe des Eintrags eine gültige Unterschrift eines hinterlegten Passkeys? Ohne Schlüssel nie. */
export function freigabeEcht(e, schluessel) {
  if (!hatTicket(e) || !istObjekt(e.ticket.freigabe) || !istObjekt(schluessel)) return false;
  return T.pruefeUnterschrift(ticketDaten(e, e.ticket.freigabe.ausgestellt), e.ticket.freigabe.unterschrift, schluessel).ok === true;
}

/**
 * Eintrag mit gefälschter Freigabe (Unterschrift besteht die Prüfung nicht): Freigabe fällt weg; war der Eintrag dadurch
 * „beantwortet“ und ist das Ticket ohne Freigabe offen, gilt er wieder als offen, ohne Antwort. Sonst unverändert.
 */
export function ohneFalscheFreigabe(e, schluessel) {
  if (!istObjekt(schluessel) || !hatTicket(e) || !istObjekt(e.ticket.freigabe) || freigabeEcht(e, schluessel)) return e;
  const { freigabe, ...ticket } = e.ticket;
  const offen = e.status === 'beantwortet' && T.ticketZustand(ticket, {}) === 'offen';
  return { ...e, ticket, ...(offen ? { status: 'offen', antwort: null } : {}) };
}

/**
 * Ticket in der SPEC-Form (ohne Unterschrift und Prüfwert). `e` ist schon um eine gefälschte Freigabe bereinigt.
 * `marke`: Zeit der Verbrauchs-Marke der Wache oder null.
 */
function ticketAnsicht(e, schluessel, jetzt, marke) {
  const t = e.ticket;
  const f = istObjekt(t.freigabe) ? t.freigabe : null;
  const ab = istObjekt(t.abgelehnt) ? t.abgelehnt : null;
  const text = (v) => (typeof v === 'string' && v ? v : null);
  const unterschriftOk = istObjekt(schluessel) ? freigabeEcht(e, schluessel) : null;
  return {
    aktion: t.aktion, kurz: e.titel, angaben: Array.isArray(t.angaben) ? t.angaben : [], befehl: t.befehl, gueltig_min: T.GUELTIG_MIN,
    zustand: T.ticketZustand(t, { jetzt, unterschriftOk, verbraucht: Boolean(marke) }),
    freigegeben: f ? text(f.zeit) : null, gueltig_bis: f ? text(f.gueltig_bis) : null,
    verbraucht: text(t.verbraucht) || text(marke),
    // Zeitpunkt für „Abgelehnt um …“: Ablehnung oder Zurückziehen
    abgelehnt: (ab && text(ab.zeit)) || text(t.zurueckgezogen),
    grund: ab ? text(ab.grund) : null,
    zurueckgezogen: Boolean(t.zurueckgezogen),
  };
}

/**
 * inbox: Einträge aus dem Index. opts:
 *   zustellung      { <id>: { status, sitzung, slug, anlass, zeit } } (zustellung.alle())
 *   auftraegeEcht   Map Kennung → Prüfwert (auftraege-echt.json)
 *   antwortenEcht   Map Kennung → Prüfwert (antworten-echt.json)
 *   pruefwerte      Map Kennung → { auftrag, antwort, frage } (aus den Dateien, Index)
 *   ticketSchluessel  öffentliche Schlüssel der Passkeys (Form der Schlüsseldatei, server/auth/ticket.mjs);
 *                   null = nicht verfügbar (Zustand einer Freigabe „unbekannt“)
 *   marke           (id) → Zeit der Verbrauchs-Marke der Wache oder null
 *   jetzt           ms, für den Ticket-Zustand
 * Liefert neue Objekte; die Eingabe bleibt unverändert.
 */
export function reichereAn(inbox, { zustellung = {}, auftraegeEcht = new Map(), antwortenEcht = new Map(), pruefwerte = new Map(), ticketSchluessel = null, marke = () => null, jetzt = Date.now() } = {}) {
  const ergebnis = new Map();
  for (const e of inbox) {
    if (typeof e.bezug !== 'string' || !e.bezug) continue;
    const bisher = ergebnis.get(e.bezug);
    if (!bisher || juenger(e, bisher)) ergebnis.set(e.bezug, e);
  }
  return inbox.map((roh) => {
    const e = ohneFalscheFreigabe(roh, ticketSchluessel);
    const p = pruefwerte.get(e.id) || {};
    return {
      ...e,
      ...(hatTicket(e) ? { ticket: ticketAnsicht(e, ticketSchluessel, jetzt, marke(e.id)) } : {}),
      zustellung: zustellung && Object.hasOwn(zustellung, e.id) ? zustellung[e.id] : null,
      ergebnis: ergebnis.has(e.id) ? ergebnis.get(e.id).id : null,
      echt: e.art === 'auftrag' && e.quelle === 'cockpit' && gleich(auftraegeEcht.get(e.id), p.auftrag),
      antwort_echt: Boolean(e.antwort) && gleich(antwortenEcht.get(e.id), p.antwort),
      ...(beantwortbar(e) && typeof p.frage === 'string' && p.frage ? { frage_pruefwert: p.frage } : {}),
    };
  });
}
