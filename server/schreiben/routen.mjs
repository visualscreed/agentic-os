// Verteiler der schreibenden Wege (POST unter /api). Jeder Weg läuft erst durch das Schreib-Tor (tor.mjs) und die
// Häufigkeit (20 je Minute und Sitzung). Danach: Antwort (POST /api/inbox/:id/antwort) und Auftrag (POST /api/auftrag)
// über den Inbox-Schreiber (inbox.mjs), „erneut anstoßen“ (POST /api/zustellung/:id/erneut) über den Boten (bote.mjs),
// Einmal-Ticket (POST /api/ticket/:id/challenge|freigabe|ablehnung|zurueckziehen, Aufgabe 7) über ticket-wege.mjs,
// Sprache (POST /api/sprache, Aufgabe 14: Ton → Text zum Prüfen) über server/sprache.mjs.
// Noch nicht belegte bekannte Wege antworten nach dem Tor mit 404; unbekannte Pfade
// gibt behandle() mit false zurück (der Server antwortet 405).
// Nach jedem Erfolg: Index neu einlesen (damit /api/kern die Änderung sofort zeigt), Ziel nach der gemeinsamen Regel
// zielSlug bestimmen, Zustellung „gespeichert“ und den Boten wecken – ohne Ziel sofort „nicht_erreicht“, kein Bote.
import { pruefeSchreibAnfrage } from './tor.mjs';
import { liesRoh } from './inbox.mjs';
import { erstelleTicketWege, TICKET_WEG } from './ticket-wege.mjs';
import { zielSlug, leseRegister, echtHash } from '../gemeinsam.mjs';
import { TON_TYPEN, MAX_TON, grundTyp } from '../sprache.mjs';

const KENNUNG = '[A-Za-z0-9_-]{1,120}';
const ANTWORT = new RegExp(`^/api/inbox/(${KENNUNG})/antwort$`);
const AUFTRAG = /^\/api\/auftrag$/;
const ERNEUT = new RegExp(`^/api/zustellung/(${KENNUNG})/erneut$`);
const SPRACHE = /^\/api\/sprache$/;
/** Bekannte schreibende Wege mit ihrer Inhaltsart (Sprache: Ton, sonst JSON). */
const WEGE = [
  { muster: ANTWORT, art: 'json' },
  { muster: AUFTRAG, art: 'json' },
  { muster: ERNEUT, art: 'json' },
  { muster: new RegExp(`^/api/ticket/${KENNUNG}/[a-z-]{1,20}$`), art: 'json' },
  { muster: SPRACHE, art: 'ton' },
];
export const SCHREIBEN_PRO_MINUTE = 20;
/** Kurzfeld (Antworttext, Auftrag): höchstens so viele Zeichen (SPEC). */
export const MAX_ZEICHEN = 600;
const MAX_KOERPER = 8 * 1024;
/** Sprache: höchstens so viele Umwandlungen je Minute und Sitzung, und je Sitzung nur eine gleichzeitig. */
export const SPRACHE_PRO_MINUTE = 6;

/**
 * abh: { config, weg?, index, schreiber, zustellung, bote, anreichern, passkeys?, zustand?, uhr?, log }.
 *   weg        (nur Tests) behandelt jede Anfrage nach Tor und Häufigkeit anstelle der echten Wege.
 *   anreichern (stand) → Inbox-Einträge mit zustellung, ergebnis, echt, ticket (server/schreiben/kern.mjs).
 *   bote       { wecke(id, slug, anlass), erneut(id): boolean } (server/schreiben/bote.mjs).
 *   passkeys, zustand  für das Einmal-Ticket (server/auth/passkey.mjs, Schlüsseldatei im Zustand).
 *   sprache    { wandle(ton, mime) } (server/sprache.mjs) oder null (ohne schreiben.sprache → 403 sprache_aus).
 * hilfen: { sendeJson, rate, leseJson, leseRoh } aus server/http/server.mjs.
 */
export function erstelleSchreibRouten(abh) {
  const { config, weg = null, index, schreiber, zustellung, bote, anreichern, passkeys = null, zustand = null, sprache = null, uhr = () => Date.now(), log } = abh;
  const spracheLaeuft = new Set(); // Sitzungen mit laufender Umwandlung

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
    if (code === 'frage_geaendert') return konflikt(req, res, id, 'frage_geaendert', hilfen);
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

  /**
   * POST /api/inbox/:id/antwort { option: string|null, text: string, version: number, frage_pruefwert: string }
   * frage_pruefwert = Prüfwert der angezeigten Frage (aus dem Kern). Weicht er von der Frage in der Datei ab, antwortet der Weg
   * 409 frage_geaendert mit dem aktuellen Eintrag. Geprüft wird vor allen Prüfungen gegen den Inhalt der Datei (z. B. „gewählte
   * Option gibt es“), im Werkzeug unter der Sperre (--erwartet-frage: nichts geschrieben) und beim Abgleich danach (Rest-Fenster
   * zwischen Werkzeug und Nachlesen: die Antwort gilt dann nicht als echt und wird nicht zugestellt).
   */
  async function antwortWeg(req, res, m, hilfen) {
    const id = m[1];
    const k = await leseKoerper(req, res, hilfen);
    if (!k) return;
    const roh = liesRoh(config.inbox, id);
    if (!roh) return hilfen.sendeJson(req, res, 404, { fehler: 'nicht_gefunden' });
    const option = k.option == null ? null : k.option;
    const text = k.text == null ? '' : k.text;
    const pruefwert = k.frage_pruefwert;
    const eingabe = (option !== null && typeof option !== 'string') || typeof text !== 'string' || !Number.isInteger(k.version) || k.version < 1
      || typeof pruefwert !== 'string' || !pruefwert
      || roh.art === 'auftrag' || Boolean(roh.ticket) || text.length > MAX_ZEICHEN || (!option && !text.trim());
    if (eingabe) return hilfen.sendeJson(req, res, 400, { fehler: 'eingabe' });
    if (roh.status !== 'offen') return schonBeantwortet(req, res, id, hilfen);
    // Erst die Frage, dann die Wahl: Fällt die gewählte Option weg, ist das eine geänderte Frage (409), kein Eingabefehler.
    if (echtHash(roh, 'frage') !== pruefwert) return konflikt(req, res, id, 'frage_geaendert', hilfen);
    if (option !== null && !(Array.isArray(roh.optionen) ? roh.optionen : []).some((o) => o && o.id === option)) return hilfen.sendeJson(req, res, 400, { fehler: 'eingabe' });
    const r = await schreiber.antwort(id, { option, text: text.trim() ? text : '', version: k.version, frage: pruefwert, vorher: roh });
    if (!r.ok) return fehler(req, res, r.code, id, hilfen);
    const danach = liesRoh(config.inbox, id);
    if (echtHash(danach, 'frage') !== pruefwert) {
      log?.warn('frage_geaendert', { weg: 'antwort' });
      return konflikt(req, res, id, 'frage_geaendert', hilfen);
    }
    return erfolg(req, res, id, ziel(danach, register()), 'antwort', hilfen);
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
    // Wartet oder läuft noch ein Bote (die 45-s-Uhr ist abgelaufen, der Lauf aber nicht zu Ende): kein zweites Wecken.
    if (e.status !== 'nicht_erreicht' || (typeof bote.laeuft === 'function' && bote.laeuft(m[1]))) return hilfen.sendeJson(req, res, 409, { fehler: 'nicht_noetig' });
    // Grenze (60 je Stunde), volle Warteschlange oder Ziel nicht mehr erlaubt: kein neuer Lauf.
    if (!bote.erneut(m[1])) return hilfen.sendeJson(req, res, 409, { fehler: 'nicht_moeglich' });
    return hilfen.sendeJson(req, res, 200, { ok: true });
  }

  /**
   * POST /api/sprache (Körper = Ton, Content-Type audio/webm|mp4|ogg|mpeg, auch mit Parametern) → 200 { text, dauer_ms }
   * (leerer Text = nichts verstanden). Reihenfolge nach dem Tor: 403 sprache_aus · 415 inhaltstyp · 413 zu_gross / 400 eingabe
   * (nach Content-Length, vor dem Zählen) · 429 zu_oft (schon eine Umwandlung dieser Sitzung, dann 6 je Minute) · Körper lesen ·
   * 500 umwandeln. Der Text wird nicht gespeichert und nicht protokolliert; er geht nur in dieser Antwort zurück. Bricht das Gerät ab
   * (Verbindung zu), endet die Umwandlung sofort (Protokoll „abgebrochen“), die Sitzung ist wieder frei.
   */
  async function spracheWeg(req, res, m, hilfen, ctx) {
    if (!sprache) return hilfen.sendeJson(req, res, 403, { fehler: 'sprache_aus' });
    const mime = String(req.headers['content-type'] || '');
    if (!Object.hasOwn(TON_TYPEN, grundTyp(mime))) return hilfen.sendeJson(req, res, 415, { fehler: 'inhaltstyp' });
    const laenge = req.headers['content-length'] === undefined ? null : Number(req.headers['content-length']);
    if (laenge !== null && laenge > MAX_TON) return hilfen.sendeJson(req, res, 413, { fehler: 'zu_gross' });
    if (laenge === 0) return hilfen.sendeJson(req, res, 400, { fehler: 'eingabe' });
    // Sitzung vor jedem await als laufend merken (zwei gleichzeitige Anfragen: die zweite sieht die erste sicher)
    const sid = ctx.sitzung.id;
    if (spracheLaeuft.has(sid)) return hilfen.sendeJson(req, res, 429, { fehler: 'zu_oft' }, { 'Retry-After': '10' });
    if (!hilfen.rate(sid, 'sprache', SPRACHE_PRO_MINUTE)) return hilfen.sendeJson(req, res, 429, { fehler: 'zu_oft' }, { 'Retry-After': '30' });
    spracheLaeuft.add(sid);
    try {
      let ton;
      try { ton = await hilfen.leseRoh(req, MAX_TON); } catch (err) { return hilfen.sendeJson(req, res, err.status === 413 ? 413 : 400, { fehler: err.status === 413 ? 'zu_gross' : 'eingabe' }); }
      if (!ton.length) return hilfen.sendeJson(req, res, 400, { fehler: 'eingabe' });
      // Geht die Verbindung vor der Antwort zu (Gerät bricht ab), wird die Umwandlung beendet – sie hielte sonst Boten und Rechner auf.
      const abbruch = new AbortController();
      const zu = () => { if (!res.writableEnded) abbruch.abort(); };
      res.on('close', zu);
      let r;
      try { r = await sprache.wandle(ton, mime, { signal: abbruch.signal }); }
      catch { return abbruch.signal.aborted ? undefined : hilfen.sendeJson(req, res, 500, { fehler: 'umwandeln' }); }
      finally { res.off('close', zu); }
      return hilfen.sendeJson(req, res, 200, { text: r.text, dauer_ms: r.dauer_ms });
    } finally { spracheLaeuft.delete(sid); }
  }

  /** 409 mit dem aktuellen Eintrag (nach frischem Einlesen). */
  async function konflikt(req, res, id, fehlerCode, hilfen) {
    await index.scanne();
    return hilfen.sendeJson(req, res, 409, { fehler: fehlerCode, eintrag: eintragAus(id) });
  }

  const ticketWeg = schreiber && passkeys && zustand ? erstelleTicketWege({ config, schreiber, passkeys, zustand, uhr, log, maxZeichen: MAX_ZEICHEN },
    { leseKoerper, konflikt, erfolg, fehler, zielVon: (id) => ziel(liesRoh(config.inbox, id), register()) }) : null;

  const echteWege = [
    ...(schreiber ? [{ muster: ANTWORT, fn: antwortWeg }, { muster: AUFTRAG, fn: auftragWeg }] : []),
    ...(bote && typeof bote.erneut === 'function' ? [{ muster: ERNEUT, fn: erneutWeg }] : []),
    ...(ticketWeg ? [{ muster: TICKET_WEG, fn: ticketWeg }] : []),
    { muster: SPRACHE, fn: spracheWeg },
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
          if (m) { await e.fn(req, res, m, hilfen, ctx); return true; }
        }
      }
      hilfen.sendeJson(req, res, 404, { fehler: 'nicht_gefunden' });
      return true;
    },
  };
}
