// Verteiler der schreibenden Wege (POST unter /api). Jeder Weg läuft erst durch das Schreib-Tor (tor.mjs) und die
// Häufigkeit (20 je Minute und Sitzung). Danach: Antwort (POST /api/inbox/:id/antwort) und Auftrag (POST /api/auftrag)
// über den Inbox-Schreiber (inbox.mjs), „erneut anstoßen“ (POST /api/zustellung/:id/erneut) über den Boten (bote.mjs),
// Einmal-Ticket (POST /api/ticket/:id/challenge|freigabe|ablehnung|zurueckziehen, Aufgabe 7): Challenge über den
// Ticket-Inhalt (Bytes), Freigabe nur mit Passkey-Unterschrift, die auch die Wache mit der Schlüsseldatei anerkennt.
// Noch nicht belegte bekannte Wege antworten nach dem Tor mit 404; unbekannte Pfade
// gibt behandle() mit false zurück (der Server antwortet 405).
// Nach jedem Erfolg: Index neu einlesen (damit /api/kern die Änderung sofort zeigt), Ziel nach der gemeinsamen Regel
// zielSlug bestimmen, Zustellung „gespeichert“ und den Boten wecken – ohne Ziel sofort „nicht_erreicht“, kein Bote.
import { createRequire } from 'node:module';
import { pruefeSchreibAnfrage } from './tor.mjs';
import { liesRoh } from './inbox.mjs';
import { ticketDaten, reichereAn } from './kern.mjs';
import { ticketSchluessel, liesTicketSchluessel } from '../auth/ticket.mjs';
import { zielSlug, leseRegister } from '../gemeinsam.mjs';

const T = createRequire(import.meta.url)('../../werkzeuge/ticket.cjs');

const KENNUNG = '[A-Za-z0-9_-]{1,120}';
const ANTWORT = new RegExp(`^/api/inbox/(${KENNUNG})/antwort$`);
const AUFTRAG = /^\/api\/auftrag$/;
const ERNEUT = new RegExp(`^/api/zustellung/(${KENNUNG})/erneut$`);
const TICKET = new RegExp(`^/api/ticket/(${KENNUNG})/(challenge|freigabe|ablehnung|zurueckziehen)$`);
/** Bekannte schreibende Wege mit ihrer Inhaltsart (Sprache: Ton, sonst JSON). */
const WEGE = [
  { muster: ANTWORT, art: 'json' },
  { muster: AUFTRAG, art: 'json' },
  { muster: ERNEUT, art: 'json' },
  { muster: new RegExp(`^/api/ticket/${KENNUNG}/[a-z-]{1,20}$`), art: 'json' },
  { muster: /^\/api\/sprache$/, art: 'ton' },
];
export const SCHREIBEN_PRO_MINUTE = 20;
/** Kurzfeld (Antworttext, Auftrag): höchstens so viele Zeichen (SPEC). */
export const MAX_ZEICHEN = 600;
const MAX_KOERPER = 8 * 1024;
/** Offene Ticket-Vorgänge höchstens so viele (der älteste fällt weg). */
const MAX_VORGAENGE = 200;

/**
 * abh: { config, weg?, index, schreiber, zustellung, bote, anreichern, passkeys?, zustand?, uhr?, log }.
 *   weg        (nur Tests) behandelt jede Anfrage nach Tor und Häufigkeit anstelle der echten Wege.
 *   anreichern (stand) → Inbox-Einträge mit zustellung, ergebnis, echt, ticket (server/schreiben/kern.mjs).
 *   bote       { wecke(id, slug, anlass), erneut(id): boolean } (server/schreiben/bote.mjs).
 *   passkeys, zustand  für das Einmal-Ticket (server/auth/passkey.mjs, Schlüsseldatei im Zustand).
 * hilfen: { sendeJson, rate, leseJson } aus server/http/server.mjs.
 */
export function erstelleSchreibRouten(abh) {
  const { config, weg = null, index, schreiber, zustellung, bote, anreichern, passkeys = null, zustand = null, uhr = () => Date.now(), log } = abh;

  /** Öffentlicher, angereicherter Eintrag aus dem aktuellen Stand des Index (oder null). */
  const eintragAus = (id) => {
    const s = index.aktuell();
    return (s ? anreichern(s) : []).find((e) => e.id === id) || null;
  };
  const register = () => { try { return leseRegister(config.register); } catch { return null; } };
  const ziel = (e, reg) => (e && reg ? zielSlug(e, reg, config.schreiben.hq_ordner, config.home) : null);

  async function schonBeantwortet(req, res, id, hilfen) {
    await index.scanne();
    return hilfen.sendeJson(req, res, 409, { fehler: 'schon_beantwortet', eintrag: eintragAus(id) });
  }

  async function fehler(req, res, code, id, hilfen) {
    if (code === 'konflikt') return schonBeantwortet(req, res, id, hilfen);
    if (code === 'geheimnis' || code === 'gesperrt') return hilfen.sendeJson(req, res, 422, { fehler: code });
    if (code === 'nicht_gefunden') return hilfen.sendeJson(req, res, 404, { fehler: 'nicht_gefunden' });
    if (code === 'eingabe') return hilfen.sendeJson(req, res, 400, { fehler: 'eingabe' });
    log?.warn('schreiben_fehler', { code });
    return hilfen.sendeJson(req, res, 502, { fehler: 'werkzeug' });
  }

  /** Nach dem Schreiben: Index neu einlesen, Zustellung setzen, Boten wecken (läuft im Hintergrund), Eintrag liefern. */
  async function erfolg(req, res, id, slug, anlass, hilfen) {
    await index.scanne();
    if (slug) {
      const s = index.aktuell();
      const p = slug === 'hq' ? null : (s?.register?.projekte || []).find((x) => x.slug === slug);
      zustellung.setze(id, { status: 'gespeichert', sitzung: slug === 'hq' ? 'HQ' : (p ? p.name : slug), slug, anlass });
      Promise.resolve().then(() => bote.wecke(id, slug, anlass)).catch((err) => log?.warn('bote_fehler', { grund: err?.code || err?.name }));
    } else {
      zustellung.setze(id, { status: 'nicht_erreicht', sitzung: null, slug: null, anlass });
    }
    return hilfen.sendeJson(req, res, 200, { eintrag: eintragAus(id) });
  }

  async function leseKoerper(req, res, hilfen) {
    try { return await hilfen.leseJson(req, MAX_KOERPER); } catch (err) { hilfen.sendeJson(req, res, err.status || 400, { fehler: 'eingabe' }); return null; }
  }

  /** POST /api/inbox/:id/antwort { option: string|null, text: string, version: number } */
  async function antwortWeg(req, res, m, hilfen) {
    const id = m[1];
    const k = await leseKoerper(req, res, hilfen);
    if (!k) return;
    const roh = liesRoh(config.inbox, id);
    if (!roh) return hilfen.sendeJson(req, res, 404, { fehler: 'nicht_gefunden' });
    const option = k.option == null ? null : k.option;
    const text = k.text == null ? '' : k.text;
    const eingabe = (option !== null && typeof option !== 'string') || typeof text !== 'string' || !Number.isInteger(k.version) || k.version < 1
      || roh.art === 'auftrag' || Boolean(roh.ticket) || text.length > MAX_ZEICHEN || (!option && !text.trim())
      || (option !== null && !(Array.isArray(roh.optionen) ? roh.optionen : []).some((o) => o && o.id === option));
    if (eingabe) return hilfen.sendeJson(req, res, 400, { fehler: 'eingabe' });
    if (roh.status !== 'offen') return schonBeantwortet(req, res, id, hilfen);
    const r = await schreiber.antwort(id, { option, text: text.trim() ? text : '', version: k.version, vorher: roh });
    if (!r.ok) return fehler(req, res, r.code, id, hilfen);
    return erfolg(req, res, id, ziel(liesRoh(config.inbox, id), register()), 'antwort', hilfen);
  }

  /** POST /api/auftrag { ziel: 'hq'|slug, text } – Projekt = Ziel, quelle cockpit. */
  async function auftragWeg(req, res, m, hilfen) {
    const k = await leseKoerper(req, res, hilfen);
    if (!k) return;
    const reg = register();
    // Dieselbe Regel wie für die Zustellung: ein Auftrag ohne Ort geht an das Projekt – nur hq oder ein Register-Slug,
    // nie ein Slug der festen Sperrliste und nie ein Projekt, dessen Repo in einem gesperrten Ordner liegt.
    if (typeof k.ziel !== 'string' || ziel({ projekt: k.ziel, von: { cwd: null } }, reg) !== k.ziel) return hilfen.sendeJson(req, res, 400, { fehler: 'ziel' });
    const text = typeof k.text === 'string' ? k.text.trim() : '';
    if (!text || text.length > MAX_ZEICHEN) return hilfen.sendeJson(req, res, 400, { fehler: 'eingabe' });
    const r = await schreiber.auftrag(k.ziel, text);
    if (!r.ok) return fehler(req, res, r.code, null, hilfen);
    return erfolg(req, res, r.id, k.ziel, 'auftrag', hilfen);
  }

  /** POST /api/zustellung/:id/erneut {} – neuer Anstoß nur bei „nicht_erreicht“ (sonst 409 nicht_noetig). */
  async function erneutWeg(req, res, m, hilfen) {
    if (!(await leseKoerper(req, res, hilfen))) return;
    const e = zustellung.hole(m[1]);
    if (!e) return hilfen.sendeJson(req, res, 404, { fehler: 'nicht_gefunden' });
    if (e.status !== 'nicht_erreicht') return hilfen.sendeJson(req, res, 409, { fehler: 'nicht_noetig' });
    // Grenze (60 je Stunde), volle Warteschlange oder Ziel nicht mehr erlaubt: kein neuer Lauf.
    if (!bote.erneut(m[1])) return hilfen.sendeJson(req, res, 409, { fehler: 'nicht_moeglich' });
    return hilfen.sendeJson(req, res, 200, { ok: true });
  }

  // ───────── Einmal-Ticket ─────────
  // Vorgang → { id, ausgestellt, version, inhalt, ablauf }: was zur Challenge gehört (Inhalt = ticketInhalt zur Ausstellung).
  const vorgaenge = new Map();
  const jetzt = () => uhr();

  /** Ticket-Zustand eines rohen Eintrags (dieselbe Herleitung wie im Kern, mit den Schlüsseln der Passkeys). */
  const zustandVon = (roh) => reichereAn([roh], { ticketSchluessel: zustand ? ticketSchluessel(config, zustand) : null, jetzt: jetzt() })[0];
  /** Ticket-Inhalt eines Eintrags zu `ausgestellt` als Text; nicht bildbar → null. */
  const inhaltVon = (roh, ausgestellt) => { try { return T.ticketInhalt(ticketDaten(roh, ausgestellt)); } catch { return null; } };

  async function konflikt(req, res, id, fehlerCode, hilfen) {
    await index.scanne();
    return hilfen.sendeJson(req, res, 409, { fehler: fehlerCode, eintrag: eintragAus(id) });
  }

  /** POST /api/ticket/:id/challenge {} – nur für ein offenes Ticket; ausgestellt = jetzt. */
  async function challengeWeg(req, res, roh, hilfen) {
    const e = zustandVon(roh);
    if (roh.status !== 'offen' || roh.ticket.freigabe || e.ticket.zustand !== 'offen') return konflikt(req, res, roh.id, 'schon_beantwortet', hilfen);
    const ausgestellt = new Date(jetzt()).toISOString();
    const inhalt = inhaltVon(roh, ausgestellt);
    if (inhalt === null || !Number.isInteger(roh.version)) return hilfen.sendeJson(req, res, 400, { fehler: 'eingabe' });
    const { vorgang, optionen } = await passkeys.ticketOptionen(T.challengeBytes(ticketDaten(roh, ausgestellt)));
    for (const [k, v] of vorgaenge) if (v.ablauf < jetzt()) vorgaenge.delete(k);
    while (vorgaenge.size >= MAX_VORGAENGE) vorgaenge.delete(vorgaenge.keys().next().value);
    vorgaenge.set(vorgang, { id: roh.id, ausgestellt, version: roh.version, inhalt, ablauf: jetzt() + T.CHALLENGE_MIN * 60000 });
    log?.info('ticket', { weg: 'challenge' });
    return hilfen.sendeJson(req, res, 200, { vorgang, optionen, ausgestellt });
  }

  /**
   * POST /api/ticket/:id/freigabe { vorgang, antwort } – Reihenfolge: Vorgang (400 passkey_abgebrochen) · Passkey-Antwort
   * (403 passkey) · Ticket-Inhalt seit der Challenge unverändert (409 ticket_geaendert) · Unterschrift mit der
   * Schlüsseldatei wie die Wache (403 passkey) · erst dann freigegeben = jetzt (F4) und Schreiben (Version der Challenge).
   */
  async function freigabeWeg(req, res, roh, k, hilfen) {
    const schl = typeof k.vorgang === 'string' ? k.vorgang : '';
    const v = vorgaenge.get(schl);
    vorgaenge.delete(schl);
    if (!v || v.id !== roh.id || v.ablauf < jetzt()) { log?.warn('ticket', { weg: 'freigabe', grund: 'vorgang' }); return hilfen.sendeJson(req, res, 400, { fehler: 'passkey_abgebrochen' }); }
    const p = await passkeys.ticketPruefen(schl, k.antwort);
    if (!p.ok) {
      log?.warn('ticket', { weg: 'freigabe', grund: p.grund });
      return p.grund === 'vorgang_abgelaufen' ? hilfen.sendeJson(req, res, 400, { fehler: 'passkey_abgebrochen' }) : hilfen.sendeJson(req, res, 403, { fehler: 'passkey' });
    }
    const jetztRoh = liesRoh(config.inbox, roh.id);
    if (!jetztRoh || !jetztRoh.ticket || inhaltVon(jetztRoh, v.ausgestellt) !== v.inhalt) {
      log?.warn('ticket', { weg: 'freigabe', grund: 'geaendert' });
      return konflikt(req, res, roh.id, 'ticket_geaendert', hilfen);
    }
    const pruefung = T.pruefeUnterschrift(ticketDaten(jetztRoh, v.ausgestellt), p.unterschrift, liesTicketSchluessel(zustand));
    if (!pruefung.ok) { log?.warn('ticket', { weg: 'freigabe', grund: 'schluessel_' + pruefung.grund }); return hilfen.sendeJson(req, res, 403, { fehler: 'passkey' }); }
    const freigegeben = new Date(jetzt()).toISOString();
    const r = await schreiber.ticketFreigabe(roh.id, { ausgestellt: v.ausgestellt, freigegeben, version: v.version, unterschrift: p.unterschrift });
    if (!r.ok) return fehler(req, res, r.code, roh.id, hilfen);
    log?.info('ticket', { weg: 'freigabe', ergebnis: 'ok' });
    return erfolg(req, res, roh.id, ziel(liesRoh(config.inbox, roh.id), register()), 'ticket', hilfen);
  }

  /** POST /api/ticket/:id/ablehnung { grund } – nur für ein offenes Ticket; Grund höchstens MAX_ZEICHEN. */
  async function ablehnungWeg(req, res, roh, k, hilfen) {
    const grund = k.grund == null ? '' : k.grund;
    if (typeof grund !== 'string' || grund.length > MAX_ZEICHEN) return hilfen.sendeJson(req, res, 400, { fehler: 'eingabe' });
    if (roh.status !== 'offen' || zustandVon(roh).ticket.zustand !== 'offen') return konflikt(req, res, roh.id, 'schon_beantwortet', hilfen);
    const r = await schreiber.ticketAblehnung(roh.id, grund);
    if (!r.ok) return fehler(req, res, r.code, roh.id, hilfen);
    log?.info('ticket', { weg: 'ablehnung', ergebnis: 'ok' });
    return erfolg(req, res, roh.id, ziel(liesRoh(config.inbox, roh.id), register()), 'ticket', hilfen);
  }

  /** POST /api/ticket/:id/zurueckziehen {} – nur ein freigegebenes, noch nicht benutztes Ticket (sonst 409). */
  async function zurueckWeg(req, res, roh, hilfen) {
    if (zustandVon(roh).ticket.zustand !== 'freigegeben') return konflikt(req, res, roh.id, 'nicht_freigegeben', hilfen);
    const r = await schreiber.ticketZurueck(roh.id);
    if (!r.ok) return r.code === 'konflikt' ? konflikt(req, res, roh.id, 'nicht_freigegeben', hilfen) : fehler(req, res, r.code, roh.id, hilfen);
    log?.info('ticket', { weg: 'zurueckziehen', ergebnis: 'ok' });
    return erfolg(req, res, roh.id, ziel(liesRoh(config.inbox, roh.id), register()), 'ticket', hilfen);
  }

  async function ticketWeg(req, res, m, hilfen) {
    const k = await leseKoerper(req, res, hilfen);
    if (!k) return;
    const roh = liesRoh(config.inbox, m[1]);
    if (!roh) return hilfen.sendeJson(req, res, 404, { fehler: 'nicht_gefunden' });
    if (roh.art !== 'freigabe' || !roh.ticket || typeof roh.ticket !== 'object') return hilfen.sendeJson(req, res, 400, { fehler: 'eingabe' });
    if (m[2] === 'challenge') return challengeWeg(req, res, roh, hilfen);
    if (m[2] === 'freigabe') return freigabeWeg(req, res, roh, k, hilfen);
    if (m[2] === 'ablehnung') return ablehnungWeg(req, res, roh, k, hilfen);
    return zurueckWeg(req, res, roh, hilfen);
  }

  const echteWege = [
    ...(schreiber ? [{ muster: ANTWORT, fn: antwortWeg }, { muster: AUFTRAG, fn: auftragWeg }] : []),
    ...(bote && typeof bote.erneut === 'function' ? [{ muster: ERNEUT, fn: erneutWeg }] : []),
    ...(schreiber && passkeys && zustand ? [{ muster: TICKET, fn: ticketWeg }] : []),
  ];

  return {
    /** true = beantwortet; false = kein schreibender Weg (der Aufrufer antwortet dann selbst). */
    async behandle(req, res, pfad, ctx, hilfen) {
      const w = WEGE.find((x) => x.muster.test(pfad));
      if (!w) return false;
      const sperre = pruefeSchreibAnfrage(req, config, { art: w.art });
      if (sperre) { hilfen.sendeJson(req, res, sperre.status, { fehler: sperre.fehler }); return true; }
      if (!hilfen.rate(ctx.sitzung.id, 'schreiben', SCHREIBEN_PRO_MINUTE)) { hilfen.sendeJson(req, res, 429, { fehler: 'zu_oft' }, { 'Retry-After': '30' }); return true; }
      if (weg) { if (await weg(req, res, pfad, ctx, hilfen)) return true; }
      else {
        for (const e of echteWege) {
          const m = e.muster.exec(pfad);
          if (m) { await e.fn(req, res, m, hilfen); return true; }
        }
      }
      hilfen.sendeJson(req, res, 404, { fehler: 'nicht_gefunden' });
      return true;
    },
  };
}
