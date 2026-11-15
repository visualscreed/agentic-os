// Inbox-Schreiber: Der Server schreibt die Inbox nie selbst, sondern ruft das Werkzeug cockpit-inbox als Kindprozess
// (über das Tor server/kind.mjs: ohne Shell, eigene Umgebung, Zeitlimit). So gelten Schema, Geheimnis-Muster, Wortsperre,
// Versionsprüfung und Sperre genau wie beim Kommando. Benutzertext geht nur als eigenes Argument nach --text/--grund
// (nie als --text=…) und nie ins Protokoll.
// Nach jedem erfolgreichen Auftrag bzw. jeder Antwort merkt sich der Server Kennung und Prüfwert (echtHash) des frisch
// geschriebenen Eintrags in <zustand>/auftraege-echt.json bzw. antworten-echt.json ({ eintraege: [{ id, hash }] }, höchstens 500).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ID_MUSTER, echtHash } from '../gemeinsam.mjs';

const REPO = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const WERKZEUG = path.join(REPO, 'werkzeuge', 'cockpit-inbox.cjs');
const ZEITLIMIT_MS = 10000;
const MAX_ROH = 256 * 1024;
/** Höchstzahl der gemerkten echten Aufträge bzw. Antworten; die ältesten fallen weg. */
export const ECHT_MAX = 500;
export const AUFTRAEGE_ECHT = 'auftraege-echt';
export const ANTWORTEN_ECHT = 'antworten-echt';

const KENNUNG = new RegExp(ID_MUSTER);
const OPTION = /^[a-z0-9][a-z0-9-]{0,11}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,59}$/;
const HASH = /^[0-9a-f]{64}$/;
const istKennung = (id) => typeof id === 'string' && id.length <= 120 && KENNUNG.test(id);

/** Liest einen Inbox-Eintrag roh (nur reguläre Datei, kein Link, höchstens 256 KB). Sonst null. */
export function liesRoh(inbox, id) {
  if (!istKennung(id)) return null;
  const datei = path.join(inbox, id + '.json');
  try {
    const st = fs.lstatSync(datei);
    if (!st.isFile() || st.size > MAX_ROH) return null;
    const e = JSON.parse(fs.readFileSync(datei, 'utf8'));
    return e && typeof e === 'object' && !Array.isArray(e) && e.id === id ? e : null;
  } catch { return null; }
}

/** Gemerkte echte Aufträge bzw. Antworten als Map Kennung → Prüfwert. */
export function echtListe(zustand, name) {
  const roh = zustand.lies(name, { eintraege: [] });
  const liste = roh && Array.isArray(roh.eintraege) ? roh.eintraege : [];
  return new Map(liste.filter((x) => x && typeof x.id === 'string' && typeof x.hash === 'string' && HASH.test(x.hash)).map((x) => [x.id, x.hash]));
}

function merkeEcht(zustand, name, id, hash) {
  if (!hash) return;
  const roh = zustand.lies(name, { eintraege: [] });
  const liste = (roh && Array.isArray(roh.eintraege) ? roh.eintraege : []).filter((x) => x && x.id !== id);
  liste.push({ id, hash });
  zustand.schreibe(name, { eintraege: liste.slice(-ECHT_MAX) });
}

/** Rückgabewert und Fehlertext des Werkzeugs → Fehlercode (null = Erfolg). Der Fehlertext enthält nie den Wert eines Geheimnisses. */
function fehlerCode(r) {
  if (r.code === 0) return null;
  const t = String(r.fehler || '');
  if (r.code === 3 && /Geheimnis-Muster/.test(t)) return 'geheimnis';
  if (r.code === 3 && /Gesperrtes Thema/.test(t)) return 'gesperrt';
  if (r.code === 4) return 'konflikt';
  if (r.code === 1 && /Eintrag nicht gefunden/.test(t)) return 'nicht_gefunden';
  if (r.code === 2) return 'eingabe';
  return 'werkzeug';
}

const falsch = (code) => ({ ok: false, code });
const versionOk = (v) => Number.isInteger(v) && v >= 1;

/**
 * abh: { config, kind, zustand }. Jede Methode liefert Promise<{ ok: true, id } | { ok: false, code }>;
 * code: geheimnis | gesperrt | konflikt | nicht_gefunden | eingabe | werkzeug.
 */
export function erstelleInboxSchreiber({ config, kind, zustand }) {
  const env = {
    PATH: '/usr/bin:/bin', HOME: config.home,
    COCKPIT_HQ: config.schreiben.hq_ordner, COCKPIT_INBOX: config.inbox, COCKPIT_REGISTER: config.register,
  };

  async function rufe(args, eingabe) {
    const r = await kind.fuehreAus(process.execPath, [WERKZEUG, ...args], {
      cwd: zustand.ordnerFuer('kind'), env: { ...env }, zeitlimit_ms: ZEITLIMIT_MS, ...(eingabe !== undefined ? { eingabe } : {}),
    });
    return { code: fehlerCode(r), aus: String(r.aus || '').trim() };
  }

  return {
    async antwort(id, { option = null, text = '', version } = {}) {
      if (!istKennung(id) || (option !== null && (typeof option !== 'string' || !OPTION.test(option))) || typeof text !== 'string' || !versionOk(version)) return falsch('eingabe');
      const r = await rufe(['antwort', id, '--kanal', 'cockpit', '--erwartet-version', String(version),
        ...(option ? ['--option', option] : []), ...(text ? ['--text', text] : [])]);
      if (r.code) return falsch(r.code);
      merkeEcht(zustand, ANTWORTEN_ECHT, id, echtHash(liesRoh(config.inbox, id), 'antwort'));
      return { ok: true, id };
    },

    async auftrag(ziel, text) {
      if (typeof ziel !== 'string' || !SLUG.test(ziel) || typeof text !== 'string' || !text.trim()) return falsch('eingabe');
      const r = await rufe(['auftrag', '--projekt', ziel, '--quelle', 'cockpit', '--text', text]);
      if (r.code) return falsch(r.code);
      if (!istKennung(r.aus)) return falsch('werkzeug');
      const roh = liesRoh(config.inbox, r.aus);
      if (roh && roh.art === 'auftrag' && roh.quelle === 'cockpit') merkeEcht(zustand, AUFTRAEGE_ECHT, r.aus, echtHash(roh, 'auftrag'));
      return { ok: true, id: r.aus };
    },

    /** Freigabe eines Einmal-Tickets (Aufgabe 7): Unterschrift als JSON auf stdin. */
    async ticketFreigabe(id, { ausgestellt, freigegeben, version, unterschrift } = {}) {
      if (!istKennung(id) || typeof ausgestellt !== 'string' || typeof freigegeben !== 'string' || !versionOk(version) || !unterschrift || typeof unterschrift !== 'object') return falsch('eingabe');
      const r = await rufe(['ticket-freigabe', id, '--ausgestellt', ausgestellt, '--freigegeben', freigegeben, '--erwartet-version', String(version)], JSON.stringify(unterschrift));
      return r.code ? falsch(r.code) : { ok: true, id };
    },

    async ticketAblehnung(id, grund) {
      if (!istKennung(id) || (grund != null && typeof grund !== 'string')) return falsch('eingabe');
      const g = typeof grund === 'string' ? grund.trim() : '';
      const r = await rufe(['ticket-ablehnung', id, ...(g ? ['--grund', g] : [])]);
      return r.code ? falsch(r.code) : { ok: true, id };
    },

    async ticketZurueck(id) {
      if (!istKennung(id)) return falsch('eingabe');
      const r = await rufe(['ticket-zurueck', id]);
      return r.code ? falsch(r.code) : { ok: true, id };
    },
  };
}
