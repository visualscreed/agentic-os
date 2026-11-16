// Wege des Einmal-Tickets (Aufgabe 7): POST /api/ticket/:id/challenge|freigabe|ablehnung|zurueckziehen.
// Läuft nur über den Verteiler (routen.mjs), also erst nach Schreib-Tor und Häufigkeit.
// Challenge über den Ticket-Inhalt (Bytes, F5), gebunden an Version und Befehl der angezeigten Karte. Freigabe nur mit
// Passkey-Unterschrift, die auch die Wache mit der Schlüsseldatei anerkennt; freigegeben = Serverzeit nach der Prüfung (F4).
// Eine Freigabe, die die eigene Prüfung verwirft (gefälscht), ersetzt die echte (--ersetzen). Verbraucht ist ein Ticket,
// sobald `verbraucht` in der Datei steht oder die Wache ihre Marke gesetzt hat: Dann gibt es kein Zurückziehen und kein
// Ablehnen mehr (409 schon_verbraucht). Protokoll nur Weg und Grund – nie Kennung, Text, Befehl oder Unterschrift.
import { createRequire } from 'node:module';
import { liesRoh } from './inbox.mjs';
import { ticketDaten, reichereAn, freigabeEcht } from './kern.mjs';
import { pruefSchluessel, liesTicketSchluessel } from '../auth/ticket.mjs';
import { markeZeit } from '../gemeinsam.mjs';

const T = createRequire(import.meta.url)('../../werkzeuge/ticket.cjs');
export const TICKET_WEG = /^\/api\/ticket\/([A-Za-z0-9_-]{1,120})\/(challenge|freigabe|ablehnung|zurueckziehen)$/;
/** Offene Ticket-Vorgänge höchstens so viele (der älteste fällt weg). */
const MAX_VORGAENGE = 200;
const MINUTE = 60000;

/**
 * abh: { config, schreiber, passkeys, zustand, uhr, log, maxZeichen }
 * weg: Hilfen des Verteilers { leseKoerper, konflikt(req, res, id, code, hilfen), erfolg(req, res, id, slug, anlass, hilfen),
 *      fehler(req, res, code, id, hilfen), zielVon(id) }.
 * Liefert den Weg (req, res, m, hilfen) für TICKET_WEG.
 */
export function erstelleTicketWege({ config, schreiber, passkeys, zustand, uhr, log, maxZeichen }, weg) {
  const { leseKoerper, konflikt, erfolg, fehler, zielVon } = weg;
  // Vorgang → { id, ausgestellt, version, inhalt, ablauf }: was zur Challenge gehört (Inhalt = ticketInhalt zur Ausstellung).
  const vorgaenge = new Map();
  const jetzt = () => uhr();
  const marke = (id) => markeZeit(config.home, id);

  /** Eintrag, wie ihn der Kern zeigt (gefälschte Freigabe entfernt, Marke als verbraucht). */
  const kernVon = (roh) => reichereAn([roh], { ticketSchluessel: pruefSchluessel(config, zustand), marke, jetzt: jetzt() })[0];
  const verbraucht = (roh) => Boolean(roh && roh.ticket && roh.ticket.verbraucht) || marke(roh.id) !== null;
  /** Kann die Wache diesen Befehl mit einem Ticket dieser Aktion je zulassen? (dieselben Regeln wie T.ticketGueltig) */
  const ticketfaehig = (t) => { try { return T.einfacherBefehl(t.befehl) && T.bewacht(t.befehl)?.aktion === t.aktion; } catch { return false; } };
  /** Ticket-Inhalt eines Eintrags zu `ausgestellt` als Text; nicht bildbar → null. */
  const inhaltVon = (roh, ausgestellt) => { try { return T.ticketInhalt(ticketDaten(roh, ausgestellt)); } catch { return null; } };
  const abgebrochen = (req, res, hilfen, grund) => { log?.warn('ticket', { weg: 'freigabe', grund }); return hilfen.sendeJson(req, res, 400, { fehler: 'passkey_abgebrochen' }); };
  const fertig = (req, res, id, art, hilfen) => { log?.info('ticket', { weg: art, ergebnis: 'ok' }); return erfolg(req, res, id, zielVon(id), 'ticket', hilfen); };

  /** POST …/challenge { version, befehl } – nur für ein offenes Ticket, das so aussieht wie die angezeigte Karte. */
  async function challenge(req, res, roh, k, hilfen) {
    if (!Number.isInteger(k.version) || typeof k.befehl !== 'string') return hilfen.sendeJson(req, res, 400, { fehler: 'eingabe' });
    if (k.version !== roh.version || k.befehl !== roh.ticket.befehl) return konflikt(req, res, roh.id, 'ticket_geaendert', hilfen);
    // Nur ein ticketfähiger Befehl (einfach, bewacht, mit der Aktion des Tickets): sonst gäbe es eine Freigabe, die die Wache nie annimmt (Fix-Welle 11).
    if (!ticketfaehig(roh.ticket)) { log?.warn('ticket', { weg: 'challenge', grund: 'nicht_ticketfaehig' }); return hilfen.sendeJson(req, res, 400, { fehler: 'eingabe' }); }
    const e = kernVon(roh);
    if (e.status !== 'offen' || e.ticket.zustand !== 'offen') return konflikt(req, res, roh.id, 'schon_beantwortet', hilfen);
    const ausgestellt = new Date(jetzt()).toISOString();
    const inhalt = inhaltVon(roh, ausgestellt);
    if (inhalt === null) return hilfen.sendeJson(req, res, 400, { fehler: 'eingabe' });
    const { vorgang, optionen } = await passkeys.ticketOptionen(T.challengeBytes(ticketDaten(roh, ausgestellt)));
    for (const [schl, v] of vorgaenge) if (v.ablauf < jetzt()) vorgaenge.delete(schl);
    while (vorgaenge.size >= MAX_VORGAENGE) vorgaenge.delete(vorgaenge.keys().next().value);
    vorgaenge.set(vorgang, { id: roh.id, ausgestellt, version: roh.version, inhalt, ablauf: jetzt() + T.CHALLENGE_MIN * MINUTE });
    log?.info('ticket', { weg: 'challenge' });
    return hilfen.sendeJson(req, res, 200, { vorgang, optionen, ausgestellt });
  }

  /**
   * POST …/freigabe { vorgang, antwort } – Reihenfolge: Vorgang (400 passkey_abgebrochen) · Passkey-Antwort (403 passkey) ·
   * Ticket-Inhalt seit der Challenge unverändert (409 ticket_geaendert) · Unterschrift mit der Schlüsseldatei wie die Wache
   * (403 passkey) · nicht verbraucht (409 schon_verbraucht) · vorhandene Freigabe nur ersetzen, wenn sie die Prüfung nicht
   * besteht (sonst 409) · freigegeben = jetzt (F4) noch im Fenster (sonst 400 passkey_abgebrochen) · Schreiben.
   */
  async function freigabe(req, res, roh, k, hilfen) {
    const schl = typeof k.vorgang === 'string' ? k.vorgang : '';
    const v = vorgaenge.get(schl);
    vorgaenge.delete(schl);
    if (!v || v.id !== roh.id || v.ablauf < jetzt()) return abgebrochen(req, res, hilfen, 'vorgang');
    const p = await passkeys.ticketPruefen(schl, k.antwort);
    if (!p.ok) {
      if (p.grund === 'vorgang_abgelaufen') return abgebrochen(req, res, hilfen, p.grund);
      log?.warn('ticket', { weg: 'freigabe', grund: p.grund });
      return hilfen.sendeJson(req, res, 403, { fehler: 'passkey' });
    }
    const aktuell = liesRoh(config.inbox, roh.id);
    if (!aktuell || !aktuell.ticket || inhaltVon(aktuell, v.ausgestellt) !== v.inhalt) {
      log?.warn('ticket', { weg: 'freigabe', grund: 'geaendert' });
      return konflikt(req, res, roh.id, 'ticket_geaendert', hilfen);
    }
    const schluessel = liesTicketSchluessel(zustand);
    const pruefung = T.pruefeUnterschrift(ticketDaten(aktuell, v.ausgestellt), p.unterschrift, schluessel);
    if (!pruefung.ok) { log?.warn('ticket', { weg: 'freigabe', grund: 'schluessel_' + pruefung.grund }); return hilfen.sendeJson(req, res, 403, { fehler: 'passkey' }); }
    if (verbraucht(aktuell)) return konflikt(req, res, roh.id, 'schon_verbraucht', hilfen);
    const ersetzen = Boolean(aktuell.ticket.freigabe);
    if (ersetzen && freigabeEcht(aktuell, schluessel)) return konflikt(req, res, roh.id, 'schon_beantwortet', hilfen);
    const freigegeben = new Date(jetzt()).toISOString();
    const zeit = { ausgestellt: v.ausgestellt, zeit: freigegeben, gueltig_bis: new Date(Date.parse(freigegeben) + T.GUELTIG_MIN * MINUTE).toISOString() };
    if (!T.pruefeZeit(zeit, Date.parse(freigegeben)).ok) return abgebrochen(req, res, hilfen, 'zeitfenster');
    const r = await schreiber.ticketFreigabe(roh.id, { ausgestellt: v.ausgestellt, freigegeben, version: v.version, unterschrift: p.unterschrift, ersetzen });
    if (!r.ok) return r.code === 'zeitfenster' ? abgebrochen(req, res, hilfen, 'zeitfenster') : fehler(req, res, r.code, roh.id, hilfen);
    return fertig(req, res, roh.id, 'freigabe', hilfen);
  }

  /** Nach einem Konflikt des Werkzeugs: verbraucht (Wache war schneller) oder ein anderer Stand. */
  const nachKonflikt = (req, res, id, sonst, hilfen) => konflikt(req, res, id, verbraucht(liesRoh(config.inbox, id) || { id }) ? 'schon_verbraucht' : sonst, hilfen);

  /** POST …/ablehnung { grund } – nur für ein offenes (auch gefälscht freigegebenes) Ticket; Grund höchstens maxZeichen. */
  async function ablehnung(req, res, roh, k, hilfen) {
    const grund = k.grund == null ? '' : k.grund;
    if (typeof grund !== 'string' || grund.length > maxZeichen) return hilfen.sendeJson(req, res, 400, { fehler: 'eingabe' });
    if (verbraucht(roh)) return konflikt(req, res, roh.id, 'schon_verbraucht', hilfen);
    const e = kernVon(roh);
    if (e.status !== 'offen' || e.ticket.zustand !== 'offen') return konflikt(req, res, roh.id, 'schon_beantwortet', hilfen);
    const r = await schreiber.ticketAblehnung(roh.id, grund);
    if (!r.ok) return r.code === 'konflikt' ? nachKonflikt(req, res, roh.id, 'schon_beantwortet', hilfen) : fehler(req, res, r.code, roh.id, hilfen);
    return fertig(req, res, roh.id, 'ablehnung', hilfen);
  }

  /** POST …/zurueckziehen {} – nur ein freigegebenes, noch nicht benutztes Ticket. */
  async function zurueckziehen(req, res, roh, hilfen) {
    if (verbraucht(roh)) return konflikt(req, res, roh.id, 'schon_verbraucht', hilfen);
    if (kernVon(roh).ticket.zustand !== 'freigegeben') return konflikt(req, res, roh.id, 'nicht_freigegeben', hilfen);
    const r = await schreiber.ticketZurueck(roh.id);
    if (!r.ok) return r.code === 'konflikt' ? nachKonflikt(req, res, roh.id, 'nicht_freigegeben', hilfen) : fehler(req, res, r.code, roh.id, hilfen);
    return fertig(req, res, roh.id, 'zurueckziehen', hilfen);
  }

  return async function ticketWeg(req, res, m, hilfen) {
    const k = await leseKoerper(req, res, hilfen);
    if (!k) return;
    const roh = liesRoh(config.inbox, m[1]);
    if (!roh) return hilfen.sendeJson(req, res, 404, { fehler: 'nicht_gefunden' });
    if (roh.art !== 'freigabe' || !roh.ticket || typeof roh.ticket !== 'object') return hilfen.sendeJson(req, res, 400, { fehler: 'eingabe' });
    if (m[2] === 'challenge') return challenge(req, res, roh, k, hilfen);
    if (m[2] === 'freigabe') return freigabe(req, res, roh, k, hilfen);
    if (m[2] === 'ablehnung') return ablehnung(req, res, roh, k, hilfen);
    return zurueckziehen(req, res, roh, hilfen);
  };
}
