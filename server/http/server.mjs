// HTTP-Dienst des Cockpits. Hört nur auf 127.0.0.1. Phase 1: nur lesen (GET), dazu Anmeldung und die enge Gedächtnis-Suche.
// Phase 2: schreibende Wege (POST) nur über server/schreiben/routen.mjs mit Schreib-Tor (Schalter, Herkunft, Inhaltstyp, Häufigkeit).
// Regeln (PLAN 3.5/3.6): jede /api-Adresse verlangt eine Passkey-Sitzung (sonst 401), Dateien nur über Kennungen aus dem Index,
// HTML-Entwürfe nur auf eigenem Pfad mit Sandbox-CSP, Text-Filter auf allem, was angezeigt wird.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { erstelleZustand } from '../zustand.mjs';
import { erstellePfadWaechter, liegtIn, namenGesperrt } from '../sicherheit/pfade.mjs';
import { erstelleTextFilter } from '../sicherheit/text.mjs';
import { erstelleIndex } from '../index.mjs';
import { erstelleProtokoll } from '../protokoll.mjs';
import { erstelleSitzungen, MAX_MS } from '../auth/sitzungen.mjs';
import { erstellePasskeys } from '../auth/passkey.mjs';
import { pruefeEinladung, verbraucheEinladung } from '../auth/einladung.mjs';
import { erstelleIdentitaet } from '../auth/identitaet.mjs';
import { erstelleGedaechtnis, GedaechtnisFehler } from '../gedaechtnis.mjs';
import { suche as sucheImIndex, GRUPPEN } from '../suche.mjs';
import { bildMass, dateiRegel } from '../quellen/dateien.mjs';
import { diffFuer } from '../quellen/skills.mjs';
import { renderMarkdown } from '../markdown.mjs';
import { verteile, mitNeu, BUDGET_MAX } from '../orbit.mjs';
import { nurLaeuft } from '../laeufe.mjs';
import { urheberNamen } from '../urheber.mjs';
import { ladeStatisch } from './statisch.mjs';
import { grundKopfzeilen, CSP_APP, CSP_DATEI, CSP_PDF, cspEntwurf, MIME, anhangKopf, ladeName } from './kopfzeilen.mjs';
import { ausschlussGrund, ENDUNGEN, MAX_BYTES, leseRegister, markeZeit } from '../gemeinsam.mjs';
import { schreibenErlaubt } from '../schreiben/tor.mjs';
import { erstelleSchreibRouten } from '../schreiben/routen.mjs';
import { erstelleInboxSchreiber, echtListe, passkeyHinweisText, AUFTRAEGE_ECHT, ANTWORTEN_ECHT } from '../schreiben/inbox.mjs';
import { erstelleZustellung } from '../schreiben/zustellung.mjs';
import { erstelleBote, boteEinstellungen } from '../schreiben/bote.mjs';
import { reichereAn } from '../schreiben/kern.mjs';
import { schreibeTicketSchluessel, pruefSchluessel } from '../auth/ticket.mjs';
import { erstelleKind } from '../kind.mjs';
import { erstelleSprache } from '../sprache.mjs';

const REPO = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const VERSION = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')).version;
const ENTWURF_MS = 30 * 60 * 1000;
const SPERR_SEKUNDEN = [30, 60, 120, 300];
// Nebendateien eines HTML-Entwurfs (Stile, Skripte, Schriften) – nur über die Entwurfs-Adresse, nie in Listen.
const ENTWURF_NEBEN = new Set(['.css', '.js', '.mjs', '.json', '.woff', '.woff2', '.ttf', '.otf', '.ico', '.webmanifest']);
// Text-Arten auf dem Entwurfs-Pfad laufen vor dem Ausliefern durch den Text-Filter (Geheimnis-Muster, Wortsperre).
const ENTWURF_TEXT = new Set(['.html', '.css', '.js', '.mjs', '.json', '.webmanifest', '.svg']);
const ENTWURF_TEXT_MAX = 5 * 1024 * 1024;
// Herunterladen/Teilen (?download=1): PDF, Rasterbilder und Office-Dokumente. SVG (Text, gefiltert), Video, HTML und Markdown nicht.
const HERUNTERLADBAR = new Set(['pdf', 'bild', 'dokument']);
const PFAD_TRICK = /\.\.|\\|%2e|%2f|%5c|%00|%25|\/\/|[\x00-\x1f\x7f]/i;

export function erstelleApp(config, opts = {}) {
  const uhr = opts.uhr || (() => Date.now());
  const log = opts.log || erstelleProtokoll(config.mandant, process.stdout, opts.still === true);
  const zustand = erstelleZustand(config.zustand);
  const pfade = erstellePfadWaechter(config);
  const text = erstelleTextFilter(config);
  const index = erstelleIndex({ config, pfade, text, zustand, log, abruf: opts.abruf, uhr });
  const sitzungen = erstelleSitzungen({ zustand, uhr });
  const passkeys = erstellePasskeys({ config, zustand, uhr });
  // Schlüsseldatei für die Deploy-Wache bei jedem Start neu (nur die schreibende Instanz); danach bei jeder Änderung der Passkeys.
  schreibeTicketSchluessel(config, zustand);
  const identitaet = erstelleIdentitaet({ config, abruf: opts.abruf, uhr, log });
  const gedaechtnis = erstelleGedaechtnis({ config, text, log, abruf: opts.abruf, uhr, projekte: () => ((index.aktuell() || {}).register || { projekte: [] }).projekte.map((p) => p.slug) });
  // Phase 2: Schreiben über das Werkzeug cockpit-inbox (Kindprozess), Zustellung an den Reiter des Ziels.
  // opts.kind: nur Tests – Haken zwischen Werkzeug-Lauf und Nachlesen (z. B. eine Datei fälschen).
  const kind = opts.kind || erstelleKind({ log });
  const schreiber = erstelleInboxSchreiber({ config, kind, zustand, log });
  const zustellung = erstelleZustellung({ zustand, uhr });
  zustellung.beimStart(); // nach einem Neustart bestätigt kein Bote mehr: „gespeichert“ wird „nicht_erreicht“
  // Bote: Einstellungen (Hooks auf dieses Release) bei jedem Start neu schreiben. opts.bote / opts.boteZustellMs: nur Tests.
  if (schreibenErlaubt(config)) zustand.schreibeRoh('bote/settings.json', JSON.stringify(boteEinstellungen(), null, 1));
  const bote = opts.bote || erstelleBote({
    config, kind, zustellung, zustand, log, uhr, register: () => { try { return leseRegister(config.register); } catch { return null; } },
    ...(opts.boteZustellMs ? { zustellMs: opts.boteZustellMs } : {}),
  });
  /** Inbox des Stands mit zustellung, ergebnis, echt und antwort_echt (server/schreiben/kern.mjs). */
  const anreichern = (s) => reichereAn(s.inbox, {
    zustellung: zustellung.alle(), auftraegeEcht: echtListe(zustand, AUFTRAEGE_ECHT), antwortenEcht: echtListe(zustand, ANTWORTEN_ECHT),
    pruefwerte: s.inboxPruefwerte, ticketSchluessel: pruefSchluessel(config, zustand), marke: (id) => markeZeit(config.home, id), jetzt: uhr(),
  });
  // Sprache (Aufgabe 14): nur mit schreiben.sprache. opts.spracheZeitlimitMs: nur Tests (Zeitlimit der Umwandlung).
  // Beim Start immer leeren: Endete ein früherer Lauf mitten im Umwandeln (Neustart, Absturz), lägen Ton und Rohdaten sonst für immer da.
  zustand.loesche('sprache');
  const sprache = config.schreiben.sprache ? erstelleSprache({
    config, kind, zustand, log, register: () => { try { return leseRegister(config.register); } catch { return null; } },
    ...(opts.spracheZeitlimitMs ? { zeitlimit_ms: opts.spracheZeitlimitMs } : {}),
  }) : null;
  // opts.schreibRouten: nur Tests – ein Weg, der nach Tor und Häufigkeit antwortet (anstelle der echten Wege).
  const routen = erstelleSchreibRouten({ config, weg: opts.schreibRouten || null, index, schreiber, zustellung, bote, anreichern, passkeys, zustand, sprache, uhr, log });
  const statisch = ladeStatisch(config.web || path.join(REPO, 'web', 'dist'));
  const cookieName = `__Host-aos-${config.mandant}`;
  const basis = grundKopfzeilen(config);
  const ursprung = new URL(config.auth.origin);
  const erlaubteHosts = new Set([ursprung.host.toLowerCase(), `127.0.0.1:${config.port}`, `localhost:${config.port}`]);
  const entwuerfe = new Map(); // Token → { ordner, wurzel, ablauf, sitzung }
  const fehlversuche = []; let gesperrtBis = 0; let sperrStufe = 0; let letzteSperre = -Infinity;
  const raten = new Map(); // Sitzung → Zähler für die Suche
  let letzteAnfrage = 0;

  // ───────── Antworten ─────────
  function sende(req, res, status, kopf, inhalt) {
    const k = { ...basis, 'X-Frame-Options': 'DENY', 'Cross-Origin-Resource-Policy': 'same-origin', 'Content-Security-Policy': CSP_APP, 'Cache-Control': 'no-store', ...kopf };
    for (const [n, w] of Object.entries(k)) if (w === null) delete k[n];
    let body = inhalt === undefined || inhalt === null ? Buffer.alloc(0) : Buffer.isBuffer(inhalt) ? inhalt : Buffer.from(inhalt);
    const annahme = String(req.headers['accept-encoding'] || '');
    if (!k['Content-Encoding'] && body.length > 1024 && /\bgzip\b/.test(annahme) && /^(text\/|application\/(json|manifest))/.test(k['Content-Type'] || '')) {
      body = zlib.gzipSync(body, { level: 6 }); k['Content-Encoding'] = 'gzip'; k.Vary = 'Accept-Encoding';
    }
    k['Content-Length'] = body.length;
    res.writeHead(status, k);
    res.end(req.method === 'HEAD' ? undefined : body);
    return status;
  }
  function sendeJson(req, res, status, obj, kopf = {}) {
    const json = text.schlussfilter(JSON.stringify(obj));
    const etag = 'W/"' + crypto.createHash('sha1').update(json).digest('base64url') + '"';
    if (status === 200 && req.method === 'GET' && req.headers['if-none-match'] === etag) return sende(req, res, 304, { ETag: etag, ...kopf });
    return sende(req, res, status, { 'Content-Type': 'application/json; charset=utf-8', ...(status === 200 && req.method === 'GET' ? { ETag: etag } : {}), ...kopf }, json);
  }
  const nichtGefunden = (req, res) => sendeJson(req, res, 404, { fehler: 'nicht_gefunden' });

  function leseCookie(req) {
    for (const teil of String(req.headers.cookie || '').split(';')) {
      const i = teil.indexOf('=');
      if (i > 0 && teil.slice(0, i).trim() === cookieName) return teil.slice(i + 1).trim();
    }
    return null;
  }
  const cookie = (wert, sek) => `${cookieName}=${wert}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${sek}`;

  // JSON-Körper sind klein: höchstens 30 s zum Hochladen (das Zeitlimit des Dienstes ist wegen des Tons länger). opts.jsonZeitlimitMs: nur Tests.
  const JSON_MS = opts.jsonZeitlimitMs || 30000;
  function leseJson(req, max = 64 * 1024) {
    return new Promise((ok, fehler) => {
      if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return fehler(Object.assign(new Error('typ'), { status: 415 }));
      const uhr0 = setTimeout(() => fehler(Object.assign(new Error('zeit'), { status: 408 })), JSON_MS);
      uhr0.unref();
      req.on('close', () => clearTimeout(uhr0));
      const teile = []; let n = 0;
      // Zu große Eingaben werden nicht gesammelt; die Antwort 413 geht trotzdem sauber hinaus. Ab 1 MB wird die Verbindung getrennt.
      req.on('data', (d) => { n += d.length; if (n > 1024 * 1024) req.destroy(); else if (n <= max) teile.push(d); });
      req.on('end', () => {
        clearTimeout(uhr0);
        if (n > max) return fehler(Object.assign(new Error('gross'), { status: 413 }));
        try { const j = JSON.parse(Buffer.concat(teile).toString('utf8') || '{}'); ok(j && typeof j === 'object' && !Array.isArray(j) ? j : {}); } catch { fehler(Object.assign(new Error('json'), { status: 400 })); }
      });
      req.on('error', () => fehler(Object.assign(new Error('abbruch'), { status: 400 })));
    });
  }

  /** Roher Körper (Ton für /api/sprache) als Buffer, höchstens `max` Bytes; größer → Fehler 413 (die Antwort geht noch sauber hinaus,
   *  ab dem Doppelten wird die Verbindung getrennt). Den Inhaltstyp prüft vorher das Schreib-Tor. */
  function leseRoh(req, max) {
    return new Promise((ok, fehler) => {
      const teile = []; let n = 0;
      req.on('data', (d) => { n += d.length; if (n > 2 * max) req.destroy(); else if (n <= max) teile.push(d); });
      req.on('end', () => (n > max ? fehler(Object.assign(new Error('gross'), { status: 413 })) : ok(Buffer.concat(teile))));
      req.on('error', () => fehler(Object.assign(new Error('abbruch'), { status: 400 })));
      // getrennt (zu groß oder vom Gerät abgebrochen): ohne „end“ – das Versprechen muss trotzdem enden (sonst bliebe die Sitzung „laufend“)
      req.on('close', () => fehler(Object.assign(new Error('abbruch'), { status: 400 })));
    });
  }

  /** Liefert eine Datei aus (mit Range für Videos). `abs` ist bereits geprüft. */
  function sendeDatei(req, res, abs, st, kopf) {
    const etag = `"${Math.floor(st.mtimeMs).toString(36)}-${st.size.toString(36)}"`;
    const k = { ...basis, 'Cross-Origin-Resource-Policy': 'same-origin', 'Cache-Control': 'private, max-age=300', 'Accept-Ranges': 'bytes', ETag: etag, ...kopf };
    for (const [n, w] of Object.entries(k)) if (w === null) delete k[n];
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, k); res.end(); return 304; }
    let start = 0; let ende = st.size - 1; let status = 200;
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
    if (m && (m[1] || m[2])) {
      if (m[1]) { start = Number(m[1]); if (m[2]) ende = Math.min(ende, Number(m[2])); } else { start = Math.max(0, st.size - Number(m[2])); }
      if (start > ende || start >= st.size) { res.writeHead(416, { ...k, 'Content-Range': `bytes */${st.size}` }); res.end(); return 416; }
      status = 206; k['Content-Range'] = `bytes ${start}-${ende}/${st.size}`;
    }
    k['Content-Length'] = st.size === 0 ? 0 : ende - start + 1;
    res.writeHead(status, k);
    if (req.method === 'HEAD' || st.size === 0) { res.end(); return status; }
    const strom = fs.createReadStream(abs, { start, end: ende });
    strom.on('error', () => res.destroy());
    strom.pipe(res);
    return status;
  }

  // ───────── Anmeldung ─────────
  function gesperrtSek() { return gesperrtBis > uhr() ? Math.ceil((gesperrtBis - uhr()) / 1000) : 0; }
  function merkeFehlversuch() {
    const t = uhr();
    fehlversuche.push(t);
    while (fehlversuche.length && t - fehlversuche[0] > 10 * 60 * 1000) fehlversuche.shift();
    if (fehlversuche.length >= 5) {
      // Wachsende Wartezeit statt fester 5 Minuten (Befund M1): 30 s, 1 min, 2 min, höchstens 5 min.
      // Nach einer guten Anmeldung oder 30 ruhigen Minuten beginnt es wieder bei 30 s.
      if (t - letzteSperre > 30 * 60 * 1000) sperrStufe = 0;
      const sekunden = SPERR_SEKUNDEN[Math.min(sperrStufe, SPERR_SEKUNDEN.length - 1)];
      sperrStufe++; letzteSperre = t; gesperrtBis = t + sekunden * 1000; fehlversuche.length = 0;
      log.warn('anmeldung_gesperrt', { sekunden });
    }
  }
  function merkeErfolg() { sperrStufe = 0; }
  function merkeBesuch() {
    const b = zustand.lies('besuch', { aktuell: null, davor: null });
    zustand.schreibe('besuch', { aktuell: new Date(uhr()).toISOString(), davor: b.aktuell });
  }

  async function auth(req, res, pfad, ctx) {
    if (pfad === '/auth/status' && req.method === 'GET') {
      const s = ctx.sitzung;
      // Ohne geprüfte Identität gibt es nur die Auskunft „nicht freigegeben“ – keinen Namen, keinen Stand der Einrichtung, keine Sperrzeit (Befund G1).
      if (!ctx.tsOk) return sendeJson(req, res, 200, { angemeldet: false, quelle: identitaet.quelle, tailscale: 'nicht_freigegeben', eingerichtet: false, sitzung_grund: null, darf_registrieren: false, gesperrt_s: 0 });
      return sendeJson(req, res, 200, {
        name: config.anzeige_name, angemeldet: Boolean(s) && ctx.tsOk, quelle: identitaet.quelle,
        // „tailscale“ heißt aus Verträglichkeit mit der Oberfläche so; es ist der Stand der Identitätsprüfung, gleich welcher Quelle.
        tailscale: identitaet.quelle === 'keine' && ctx.tsOk ? 'aus' : ctx.tsOk ? 'ok' : 'nicht_freigegeben',
        eingerichtet: passkeys.anzahl() > 0, sitzung_grund: s ? null : ctx.sitzungGrund,
        darf_registrieren: Boolean(s) && s.registrieren_bis > uhr(), gesperrt_s: gesperrtSek(),
        ...(s && ctx.tsOk ? { passkeys: passkeys.anzahl(), sitzung_bis: new Date(s.erstellt + MAX_MS).toISOString() } : {}),
        // 0.5.2: Adresse des Vorschau-Dienstes für Entwürfe (eigener Ursprung im Tailnet), nur angemeldet und nur auf der Tailscale-Instanz
        entwuerfe_url: s && ctx.tsOk && identitaet.quelle === 'tailscale' && config.vorschau?.url ? config.vorschau.url : null,
        // Phase 2: Darf diese Instanz schreiben? Sonst der Verweis auf die schreibende Instanz im Tailnet (falls eingetragen).
        schreiben: schreibenErlaubt(config), schreib_url: schreibenErlaubt(config) ? null : config.tailnet_url,
        sprache: schreibenErlaubt(config) && config.schreiben.sprache !== null,
      });
    }
    if (req.method !== 'POST') return sendeJson(req, res, 405, { fehler: 'methode' }, { Allow: 'POST' });
    if (!ctx.tsOk) return sendeJson(req, res, 403, { fehler: identitaet.fehlerCode });
    if (req.headers.origin !== config.auth.origin) return sendeJson(req, res, 403, { fehler: 'herkunft' });
    let k;
    try { k = await leseJson(req); } catch (err) { return sendeJson(req, res, err.status || 400, { fehler: 'eingabe' }); }

    if (pfad === '/auth/abmelden') {
      const beendet = sitzungen.ende(leseCookie(req));
      // Entwurfs-Links dieser Sitzung gelten ab sofort nicht mehr (Befund M6)
      if (beendet) for (const [k, v] of entwuerfe) if (v.sitzung === beendet) entwuerfe.delete(k);
      return sendeJson(req, res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
    }
    if (pfad === '/auth/anmeldung/optionen') {
      if (gesperrtSek()) return sendeJson(req, res, 429, { fehler: 'gesperrt', warten_s: gesperrtSek() }, { 'Retry-After': String(gesperrtSek()) });
      if (passkeys.anzahl() === 0) return sendeJson(req, res, 409, { fehler: 'nicht_eingerichtet' });
      return sendeJson(req, res, 200, await passkeys.anmeldungOptionen());
    }
    if (pfad === '/auth/anmeldung/pruefen') {
      if (gesperrtSek()) return sendeJson(req, res, 429, { fehler: 'gesperrt', warten_s: gesperrtSek() }, { 'Retry-After': String(gesperrtSek()) });
      const r = await passkeys.anmeldungPruefen(String(k.vorgang || ''), k.antwort);
      if (!r.ok) { merkeFehlversuch(); log.warn('anmeldung_abgelehnt', { grund: r.grund }); return sendeJson(req, res, 401, { fehler: r.grund, gesperrt_s: gesperrtSek() }); }
      merkeErfolg(); merkeBesuch();
      log.info('anmeldung_ok', {});
      return sendeJson(req, res, 200, { ok: true }, { 'Set-Cookie': cookie(sitzungen.neu(ctx.login, { passkey: r.id }), MAX_MS / 1000) });
    }
    if (pfad === '/auth/registrierung/optionen' || pfad === '/auth/registrierung/pruefen') {
      // Registrieren darf nur, wer eine gültige Einmal-Einladung hat – oder direkt danach für den Ersatz-Passkey.
      const mitEinladung = typeof k.einladung === 'string' && k.einladung ? pruefeEinladung(zustand, k.einladung, uhr) : { ok: false, grund: 'fehlt' };
      const mitSitzung = Boolean(ctx.sitzung) && ctx.sitzung.registrieren_bis > uhr();
      if (!mitEinladung.ok && !mitSitzung) return sendeJson(req, res, 403, { fehler: 'einladung_' + mitEinladung.grund });
      if (pfad.endsWith('/optionen')) {
        const o = await passkeys.registrierungOptionen();
        return sendeJson(req, res, 200, { ...o, ablauf: new Date(mitEinladung.ok ? mitEinladung.ablauf : ctx.sitzung.registrieren_bis).toISOString() });
      }
      const r = await passkeys.registrierungPruefen(String(k.vorgang || ''), k.antwort, k.name);
      if (!r.ok) { log.warn('registrierung_abgelehnt', { grund: r.grund }); return sendeJson(req, res, 400, { fehler: r.grund }); }
      if (mitEinladung.ok && !mitSitzung && !verbraucheEinladung(zustand, k.einladung, uhr)) { passkeys.entferne(r.id); return sendeJson(req, res, 403, { fehler: 'einladung_benutzt' }); }
      log.info('passkey_angelegt', { anzahl: r.anzahl });
      // Abschluss 1 (H1b): Kommt ein Passkey zu vorhandenen hinzu, steht das sofort in der Inbox (nur die schreibende Instanz;
      // die allererste Einrichtung ist der Inhaber selbst). Ein Fehler dabei hält die Registrierung nicht auf, steht aber im Protokoll.
      if (r.anzahl > 1 && schreibenErlaubt(config)) {
        const p = passkeys.liste().find((x) => x.kennung === r.id.slice(0, 8));
        const h = p ? await schreiber.passkeyHinweis(passkeyHinweisText({ name: p.name, kennung: p.kennung, zeit: uhr(), anzahl: r.anzahl })) : { ok: false, code: 'fehlt' };
        log[h.ok ? 'info' : 'warn']('passkey_hinweis', { ergebnis: h.ok ? 'ok' : h.code });
      }
      if (mitSitzung) return sendeJson(req, res, 200, { ok: true, anzahl: r.anzahl });
      merkeBesuch();
      const token = sitzungen.neu(ctx.login, { registrieren_bis: uhr() + 10 * 60 * 1000, passkey: r.id });
      return sendeJson(req, res, 200, { ok: true, anzahl: r.anzahl }, { 'Set-Cookie': cookie(token, MAX_MS / 1000) });
    }
    return nichtGefunden(req, res);
  }

  // ───────── Dateien und Entwürfe ─────────
  /** Prüft eine Datei aus dem Index unmittelbar vor dem Ausliefern noch einmal (Symlink könnte inzwischen getauscht sein). */
  function pruefeIndexDatei(d) {
    const real = pfade.pruefeDateiZiel(d.abs, d.wurzel, dateiRegel(d.name, text));
    if (!real) return null;
    const rel = path.relative(d.wurzel, d.abs).split(path.sep);
    const name = rel.pop();
    if (ausschlussGrund(rel, name)) return null;
    let st;
    try { st = fs.statSync(real); } catch { return null; }
    if (!st.isFile() || st.size > MAX_BYTES) return null;
    return { real, st };
  }

  /** `laden`: ?download=1 – dieselbe Datei als „attachment“ (Teilen/Herunterladen), nur für HERUNTERLADBAR und nie für SVG. */
  async function datei(req, res, id, s, laden = false) {
    const d = s.dateien.get(id);
    if (!d || d.art === 'entwurf' || d.art === 'text' || d.art === 'bericht' || d.art === 'plan') return nichtGefunden(req, res); // HTML nur als Entwurf, Markdown nur gerendert
    const endung = path.extname(d.name).toLowerCase();
    if (laden && (!HERUNTERLADBAR.has(d.art) || endung === '.svg')) return nichtGefunden(req, res);
    const p = pruefeIndexDatei(d);
    if (!p) return nichtGefunden(req, res);
    const kopf = { 'Content-Type': MIME[endung] || 'application/octet-stream', 'Content-Security-Policy': endung === '.pdf' ? CSP_PDF : CSP_DATEI, 'X-Frame-Options': endung === '.pdf' ? 'SAMEORIGIN' : 'DENY' };
    if (laden || d.art === 'dokument') kopf['Content-Disposition'] = anhangKopf(ladeName(d.name, text.rein));
    if (endung !== '.svg') return sendeDatei(req, res, p.real, p.st, kopf);
    // SVG ist Text: wie alles Angezeigte durch den Text-Filter (Befund G4). PDF und Rasterbilder sind binär und bleiben, wie sie sind.
    if (p.st.size > ENTWURF_TEXT_MAX) return nichtGefunden(req, res);
    let roh;
    try { roh = await fs.promises.readFile(p.real, 'utf8'); } catch { return nichtGefunden(req, res); }
    return sende(req, res, 200, { ...kopf, 'Cache-Control': 'private, max-age=300' }, text.rein(roh));
  }

  /** Eine Sitzung gilt nur, solange ihr Passkey hinterlegt ist (Befund G2). */
  const passkeyDa = (s) => Boolean(s) && passkeys.kennt(s.passkey);

  function entwurfZugang(id, s, sitzung) {
    const d = s.dateien.get(id);
    if (!d || d.art !== 'entwurf' || !pruefeIndexDatei(d)) return null;
    const t = uhr();
    for (const [k, v] of entwuerfe) if (v.ablauf < t) entwuerfe.delete(k);
    if (entwuerfe.size > 300) entwuerfe.delete(entwuerfe.keys().next().value);
    const token = crypto.randomBytes(24).toString('base64url');
    entwuerfe.set(token, { ordner: path.dirname(d.abs), wurzel: d.wurzel, ablauf: t + ENTWURF_MS, sitzung: sitzung.id });
    return { url: `/entwurf/${token}/${encodeURIComponent(d.name)}`, ablauf: new Date(t + ENTWURF_MS).toISOString() };
  }

  /** Regel für Pfade unter einem Entwurf: Entwurfs- und Nebenarten, nichts Verstecktes oder Gesperrtes, kein gesperrtes Thema. */
  function entwurfRegel(segmente, name) {
    const endung = path.extname(name).toLowerCase();
    const art = ENDUNGEN[endung];
    const artOk = ENTWURF_NEBEN.has(endung) || (art && art !== 'text' && art !== 'dokument'); // Markdown nur gerendert, Office nur als Download
    return artOk && !namenGesperrt(segmente, name, { ordnerAusnahmen: ['fonts'] }) && !text.hatSperrwort(name) && !segmente.some((x) => text.hatSperrwort(x));
  }

  async function entwurf(req, res, pfad) {
    const teile = pfad.split('/').slice(2); // ['', 'entwurf', token, …]
    const token = teile.shift() || '';
    const z = entwuerfe.get(token);
    const fehlt = () => sende(req, res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Nicht gefunden');
    if (!z || z.ablauf < uhr() || !teile.length) return fehlt();
    // Der Entwurf selbst schickt kein Cookie (Sandbox, fremder Ursprung). Deshalb hängt der Link an der Sitzung, aus der er
    // stammt: abgemeldet, abgelaufen oder Passkey entfernt → der Link ist sofort ungültig (Befund M6).
    if (!passkeyDa(sitzungen.lebt(z.sitzung))) { entwuerfe.delete(token); return fehlt(); }
    const name = teile[teile.length - 1];
    const segmente = teile.slice(0, -1);
    if (!entwurfRegel(segmente, name)) return fehlt();
    const abs = path.join(z.ordner, ...segmente, name);
    if (!liegtIn(abs, z.ordner)) return fehlt();
    // Das echte Ziel muss im echten Entwurfs-Ordner liegen und selbst die Regel erfüllen (Symlink „neben.css → .env“).
    const ordnerEcht = pfade.pruefeInWurzel(z.ordner, z.wurzel);
    const real = ordnerEcht ? pfade.pruefeInWurzel(abs, z.wurzel) : null;
    let st = null;
    try {
      if (real && liegtIn(real, ordnerEcht)) {
        const rel = path.relative(ordnerEcht, real).split(path.sep);
        const n = rel.pop();
        if (entwurfRegel(rel, n)) st = fs.statSync(real);
      }
    } catch { st = null; }
    if (!st || !st.isFile() || st.size > MAX_BYTES) return fehlt();
    const endung = path.extname(name).toLowerCase();
    const kopf = {
      'Content-Type': MIME[endung] || 'application/octet-stream', 'Content-Security-Policy': cspEntwurf(`${config.auth.origin}/entwurf/${token}/`), 'Cache-Control': 'no-store',
      'Cross-Origin-Resource-Policy': null, 'Access-Control-Allow-Origin': '*', 'X-Frame-Options': null,
    };
    if (!ENTWURF_TEXT.has(endung)) return sendeDatei(req, res, real, st, kopf);
    if (st.size > ENTWURF_TEXT_MAX) return fehlt();
    let roh;
    try { roh = await fs.promises.readFile(real, 'utf8'); } catch { return fehlt(); }
    return sende(req, res, 200, kopf, text.rein(roh));
  }

  // ───────── API ─────────
  function rate(sitzungId, art, proMinute) {
    const t = uhr();
    const k = `${sitzungId}:${art}`;
    const r = raten.get(k) || { fenster: t, n: 0 };
    if (t - r.fenster > 60000) { r.fenster = t; r.n = 0; }
    r.n++;
    if (raten.size > 500) raten.clear();
    raten.set(k, r);
    return r.n <= proMinute;
  }
  const laufend = new Set();

  async function api(req, res, pfad, url, ctx) {
    const s = await index.hole();
    const teile = pfad.split('/').slice(2).map((x) => x); // nach /api
    const [a, b, c] = teile;

    if (req.method === 'POST') {
      if (pfad !== '/api/suche/gedaechtnis') {
        if (await routen.behandle(req, res, pfad, ctx, { sendeJson, rate, leseJson, leseRoh })) return res.statusCode;
        return sendeJson(req, res, 405, { fehler: 'methode' }, { Allow: 'GET' });
      }
      if (req.headers.origin !== config.auth.origin) return sendeJson(req, res, 403, { fehler: 'herkunft' });
      if (!gedaechtnis.aktiv) return sendeJson(req, res, 404, { fehler: 'gedaechtnis_aus' });
      let k;
      try { k = await leseJson(req, 4096); } catch (err) { return sendeJson(req, res, err.status || 400, { fehler: 'eingabe' }); }
      if (!rate(ctx.sitzung.id, 'gedaechtnis', 30)) return sendeJson(req, res, 429, { fehler: 'zu_viele_anfragen' }, { 'Retry-After': '30' });
      if (laufend.has(ctx.sitzung.id)) return sendeJson(req, res, 429, { fehler: 'laeuft_bereits' }, { 'Retry-After': '1' });
      laufend.add(ctx.sitzung.id);
      try { return sendeJson(req, res, 200, await gedaechtnis.suche(k.q, k.limit)); }
      catch (err) { const st = err instanceof GedaechtnisFehler ? err.status : 502; return sendeJson(req, res, st, { fehler: err instanceof GedaechtnisFehler ? err.code : 'ausfall' }); }
      finally { laufend.delete(ctx.sitzung.id); }
    }

    if (a === 'kern' && !b) {
      const besuch = zustand.lies('besuch', { aktuell: null, davor: null });
      const seit = besuch.davor || besuch.aktuell || new Date(s.zeit).toISOString();
      const t = Date.parse(seit);
      const neu = {
        seit,
        artefakte: s.artefakte.filter((x) => Date.parse(x.zeit) > t).length,
        commits: Object.values(s.commits).reduce((n, x) => n + (x.main || []).filter((y) => Date.parse(y.zeit) > t).length, 0),
        skills: s.skills.filter((x) => x.status !== 'unverändert' && x.zeit && Date.parse(x.zeit) > t).length,
      };
      const letzte = {};
      for (const p of s.register.projekte) letzte[p.slug] = s.artefakte.filter((x) => x.projekt === p.slug).slice(0, 4).map(kurz);
      // D1j: Verteilung für die höchste Stufe (die Bühne kürzt nach `rang`), `neu` je Projekt seit dem letzten Besuch
      const orbit = { tage: s.orbit.tage, projekte: mitNeu(s.orbit.projekte, s.orbit.objekte, t), objekte: verteile(s.orbit.objekte, BUDGET_MAX, t), hq: s.orbit.hq || { laeuft: false, laeufe: [] } };
      // D1l (L11): Die lesende Instanz (Cloudflare) bekommt nur `laeuft` – ohne Rolle, Herkunft und Zeiten (Filter im Server).
      if (!schreibenErlaubt(config)) { orbit.projekte = orbit.projekte.map(nurLaeuft); orbit.hq = nurLaeuft(orbit.hq); }
      // Urheber-Namen für jede Kennung, die in dieser Antwort vorkommt (B12: die Oberfläche zeigt Namen nur aus dieser Liste)
      const ids = new Set(s.agenten.map((l) => l.agent.id));
      for (const c of Object.values(s.commits)) for (const x of [...(c.main || []), ...(c.branches || [])]) ids.add(x.agent);
      for (const l of Object.values(letzte)) for (const x of l) ids.add(x.von);
      for (const x of s.skills) ids.add(x.agent);
      for (const e of s.inbox) ids.add(e.von.agent);
      for (const o of orbit.objekte) ids.add(o.agent);
      return sendeJson(req, res, 200, {
        system: { anzeige_name: config.anzeige_name, version: VERSION, index_zeit: new Date(s.zeit).toISOString(), generation: s.generation, scan_sekunden: config.scan_sekunden, letzter_besuch: seit, quellen: s.quellen, gedaechtnis: gedaechtnis.aktiv, agenten_live: false },
        register: s.register, inbox: anreichern(s), fehler: s.fehler, stand: s.stand, commits: s.commits, skills: s.skills, erkannt: s.erkannt,
        agenten: s.agenten, orbit, neu, artefakte_anzahl: s.artefakte.length, artefakte_letzte: letzte, urheber: urheberNamen(ids, config),
      });
    }
    if (a === 'artefakte' && !b) {
      const projekt = url.searchParams.get('projekt'); const art = url.searchParams.get('art');
      const liste = s.artefakte.filter((x) => (!projekt || (projekt === '-' ? x.projekt === null : x.projekt === projekt)) && (!art || x.art === art));
      return sendeJson(req, res, 200, { gesamt: s.artefakte.length, artefakte: liste.slice(0, 500).map(kurz), arten: [...new Set(s.artefakte.map((x) => x.art))], projekte: [...new Set(s.artefakte.map((x) => x.projekt))] });
    }
    if (a === 'artefakte' && b && !c) {
      const x = s.artefakte.find((y) => y.id === b);
      if (!x) return nichtGefunden(req, res);
      const dateien = await Promise.all(x.dateien.slice(0, 400).map(async (f) => {
        if (f.art !== 'bild') return f;
        const d = s.dateien.get(f.id);
        const mass = d && path.extname(d.name).toLowerCase() !== '.svg' ? await bildMass(d.abs, d.mtimeMs) : null;
        return mass ? { ...f, bild: mass } : f;
      }));
      return sendeJson(req, res, 200, { ...x, dateien });
    }
    if (a === 'datei' && b && c === 'text') {
      const d = s.dateien.get(b);
      if (!d || !['text', 'bericht', 'plan'].includes(d.art)) return nichtGefunden(req, res);
      const p = pruefeIndexDatei(d);
      if (!p) return nichtGefunden(req, res);
      let roh;
      try { roh = await fs.promises.readFile(p.real, 'utf8'); } catch { return nichtGefunden(req, res); }
      return sendeJson(req, res, 200, { id: d.id, name: text.rein(d.name), ...renderMarkdown(roh, text) });
    }
    if (a === 'entwurf' && b && !c) {
      const z = entwurfZugang(b, s, ctx.sitzung);
      return z ? sendeJson(req, res, 200, z) : nichtGefunden(req, res);
    }
    if (a === 'skills' && b && !c) {
      const k = s.skills.find((x) => x.name === b);
      if (!k) return nichtGefunden(req, res);
      return sendeJson(req, res, 200, { ...k, diff: k.status === 'gelöscht' ? [] : await diffFuer(s.skillsIntern.get(b), text) });
    }
    if (a === 'suche' && !b) {
      const q = String(url.searchParams.get('q') || '').trim();
      const typ = url.searchParams.get('typ') || 'alle';
      if (q.length < 1 || q.length > 120 || (typ !== 'alle' && !GRUPPEN.includes(typ))) return sendeJson(req, res, 400, { fehler: 'eingabe' });
      if (!rate(ctx.sitzung.id, 'suche', 600)) return sendeJson(req, res, 429, { fehler: 'zu_viele_anfragen' }, { 'Retry-After': '5' });
      const limit = Math.min(14, Math.max(1, Number(url.searchParams.get('limit')) || 4));
      const t0 = Date.now();
      const gruppen = sucheImIndex(s.suchIndex, q, typ, limit);
      return sendeJson(req, res, 200, { q: text.rein(q), dauer_ms: Date.now() - t0, index_alter_s: Math.round((uhr() - s.zeit) / 1000), gruppen });
    }
    if (a === 'system' && !b) {
      return sendeJson(req, res, 200, {
        anzeige_name: config.anzeige_name, version: VERSION, index_zeit: new Date(s.zeit).toISOString(), scan_ms: s.dauer_ms, scan_sekunden: config.scan_sekunden,
        quellen: s.quellen, ausgeblendet: { geheimnis: text.zaehler.geheimnis, thema: text.zaehler.sperrwort + text.zaehler.schlussfilter },
        passkeys: passkeys.anzahl(), gedaechtnis: gedaechtnis.aktiv, sitzung_bis: new Date(ctx.sitzung.erstellt + MAX_MS).toISOString(),
      });
    }
    return nichtGefunden(req, res);
  }
  /** Kurzform eines Artefakts für Listen: höchstens 4 Dateien (Vorschaubilder), dazu die Gesamtzahl. */
  const kurz = (x) => ({ ...x, dateien: x.dateien.slice(0, 4) });

  // ───────── Verteiler ─────────
  async function behandle(req, res) {
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) return ['methode', sende(req, res, 405, { Allow: 'GET, HEAD, POST', 'Content-Type': 'text/plain; charset=utf-8' }, 'Methode nicht erlaubt')];
    if (!erlaubteHosts.has(String(req.headers.host || '').toLowerCase())) return ['host', sende(req, res, 421, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Unbekannte Adresse')];
    const roh = req.url || '/';
    const ohneFrage = roh.split('?')[0];
    let url; let pfad;
    try {
      if (roh.length > 2048 || !ohneFrage.startsWith('/') || PFAD_TRICK.test(ohneFrage)) throw new Error('trick');
      url = new URL(roh, 'http://lokal');
      pfad = decodeURIComponent(url.pathname);
      if (PFAD_TRICK.test(pfad)) throw new Error('trick');
    } catch { return ['pfadtrick', pfadAntwort(req, res, ohneFrage)]; }

    // Erste Schicht: Identität aus genau einer Quelle (Tailscale oder Cloudflare Access, siehe auth/identitaet.mjs).
    const id = await identitaet.pruefe(req);
    const login = id.ok ? id.login : '';
    const tsOk = id.ok;
    let { sitzung: roheSitzung, grund } = sitzungen.pruefe(leseCookie(req));
    if (roheSitzung && !passkeyDa(roheSitzung)) { sitzungen.endeId(roheSitzung.id); roheSitzung = null; grund = 'keine'; }
    // Eine Sitzung gilt nur für das Konto (Tailscale-Login bzw. Access-E-Mail), mit dem sie entstanden ist.
    const sitzung = roheSitzung && tsOk && (identitaet.quelle === 'keine' || roheSitzung.login === login) ? roheSitzung : null;
    const ctx = { login, tsOk, sitzung, sitzungGrund: grund };

    if (pfad.startsWith('/entwurf/')) {
      if (req.method === 'POST') return ['entwurf', sende(req, res, 405, { Allow: 'GET', 'Content-Type': 'text/plain; charset=utf-8' }, 'Methode nicht erlaubt')];
      if (!tsOk) return ['entwurf', sende(req, res, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Nicht freigegeben')];
      return ['entwurf', await entwurf(req, res, pfad)];
    }
    if (pfad.startsWith('/auth/')) return ['auth', await auth(req, res, pfad, ctx)];

    if (pfad.startsWith('/api/') || pfad === '/api' || pfad.startsWith('/f/')) {
      if (!sitzung) return ['geschuetzt', sendeJson(req, res, 401, { fehler: 'nicht_angemeldet', grund: grund === 'abgelaufen' ? 'abgelaufen' : 'keine' })];
      if (!tsOk) return ['geschuetzt', sendeJson(req, res, 403, { fehler: identitaet.fehlerCode })];
      const herkunft = req.headers['sec-fetch-site'];
      if (herkunft && herkunft !== 'same-origin' && !(herkunft === 'none' && pfad.startsWith('/f/'))) return ['geschuetzt', sendeJson(req, res, 403, { fehler: 'herkunft' })];
      const t = uhr();
      if (letzteAnfrage && t - letzteAnfrage > 30 * 60 * 1000) merkeBesuch(); // nach einer Pause beginnt ein neuer Besuch
      letzteAnfrage = t;
      if (pfad.startsWith('/f/')) {
        if (req.method === 'POST') return ['datei', sendeJson(req, res, 405, { fehler: 'methode' }, { Allow: 'GET' })];
        const id = pfad.slice(3);
        if (!/^f[0-9a-f]{20}$/.test(id)) return ['datei', nichtGefunden(req, res)];
        return ['datei', await datei(req, res, id, await index.hole(), url.searchParams.get('download') === '1')];
      }
      return ['api', await api(req, res, pfad, url, ctx)];
    }

    if (req.method === 'POST') return ['statisch', sende(req, res, 405, { Allow: 'GET', 'Content-Type': 'text/plain; charset=utf-8' }, 'Methode nicht erlaubt')];
    const d = statisch.hole(pfad);
    if (d) return ['statisch', sendeStatisch(req, res, d)];
    if (/\.[A-Za-z0-9]{1,8}$/.test(pfad)) return ['statisch', sende(req, res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Nicht gefunden')];
    const start = statisch.index();
    if (!start) return ['statisch', sende(req, res, 503, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Die Oberfläche ist noch nicht gebaut (npm run build).')];
    return ['seite', sendeStatisch(req, res, start)];
  }
  /** Pfad-Tricks liefern immer 404 – in der Form, die zum Bereich passt. */
  function pfadAntwort(req, res, ohneFrage) {
    return /^\/+(api|f)(\/|$)/i.test(ohneFrage) ? sendeJson(req, res, 404, { fehler: 'nicht_gefunden' }) : sende(req, res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Nicht gefunden');
  }
  function sendeStatisch(req, res, d) {
    const kopf = { 'Content-Type': d.typ, ETag: d.etag, 'Cache-Control': d.fest ? 'public, max-age=31536000, immutable' : 'no-cache' };
    if (req.headers['if-none-match'] === d.etag) return sende(req, res, 304, kopf);
    if (d.gzip && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) return sende(req, res, 200, { ...kopf, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' }, d.gzip);
    return sende(req, res, 200, kopf, d.inhalt);
  }

  const server = http.createServer((req, res) => {
    const t0 = Date.now();
    behandle(req, res).then(([bereich, status]) => {
      if (bereich !== 'statisch') log.info('anfrage', { methode: req.method, bereich, status, ms: Date.now() - t0 });
    }).catch((err) => {
      log.fehler('anfrage_fehler', { grund: err && (err.code || err.name) });
      if (!res.headersSent) sendeJson(req, res, 500, { fehler: 'intern' }); else res.destroy();
    });
  });
  // Ganze Anfrage: höchstens 130 s – ein Ton von 2 min (bis 5 MB) braucht über eine langsame Leitung länger als 30 s; JSON-Körper begrenzt
  // leseJson selbst auf 30 s, Kopfzeilen bleiben bei 10 s.
  server.requestTimeout = 130000; server.headersTimeout = 10000; server.maxHeadersCount = 60;

  let takt = null;
  return {
    server, index, config, text, zustand,
    /** Startet den Dienst – ausschließlich auf 127.0.0.1. */
    lausche(port = config.port) {
      return new Promise((ok, fehler) => {
        server.once('error', fehler);
        server.listen(port, '127.0.0.1', () => {
          const p = server.address().port;
          if (p !== config.port) { erlaubteHosts.add(`127.0.0.1:${p}`); erlaubteHosts.add(`localhost:${p}`); }
          // Hintergrund-Scan nur, solange jemand das Cockpit nutzt (letzte Anfrage jünger als 10 Minuten)
          takt = setInterval(() => { if (uhr() - letzteAnfrage < 10 * 60 * 1000) index.hole().catch(() => {}); }, config.scan_sekunden * 1000);
          takt.unref();
          log.info('gestartet', { adresse: `127.0.0.1:${p}`, oberflaeche_dateien: statisch.anzahl, version: VERSION });
          ok(p);
        });
      });
    },
    schliesse() { clearInterval(takt); return new Promise((ok) => { server.close(() => ok()); server.closeAllConnections(); }); },
  };
}
