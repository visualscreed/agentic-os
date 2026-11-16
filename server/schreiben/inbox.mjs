// Inbox-Schreiber: Der Server schreibt die Inbox nie selbst, sondern ruft das Werkzeug cockpit-inbox als Kindprozess
// (über das Tor server/kind.mjs: ohne Shell, eigene Umgebung, Zeitlimit). So gelten Schema, Geheimnis-Muster, Wortsperre,
// Versionsprüfung und Sperre genau wie beim Kommando. Benutzertext geht nur als eigenes Argument nach --text/--grund
// (nie als --text=…) und nie ins Protokoll.
// Nach jedem erfolgreichen Auftrag bzw. jeder Antwort merkt sich der Server Kennung und Prüfwert (echtHash) des frisch
// geschriebenen Eintrags in <zustand>/auftraege-echt.json bzw. antworten-echt.json ({ eintraege: [{ id, hash }] }, höchstens 500) –
// aber nur, wenn der nachgelesene Eintrag genau dem entspricht, was der Server geschickt hat (Fix-Runde 1: sonst könnte ein
// Agent die Datei zwischen Werkzeug-Lauf und Nachlesen ändern und seinen Text als „echt“ ausgeben). Weicht etwas ab, wird
// nichts gemerkt und nur „echt_abweichung“ mit der Art protokolliert (nie Text).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ID_MUSTER, echtHash, kurzTitel } from '../gemeinsam.mjs';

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
  if (r.code === 4 && /Frage wurde geändert/.test(t)) return 'frage_geaendert';
  if (r.code === 4) return 'konflikt';
  if (r.code === 1 && /Eintrag nicht gefunden/.test(t)) return 'nicht_gefunden';
  // Ticket schon abgelehnt, zurückgezogen, benutzt bzw. (beim Zurückziehen) nicht freigegeben: Stand hat sich geändert
  if (r.code === 1 && /Ticket/.test(t)) return 'konflikt';
  // Freigabe-Zeit außerhalb des Fensters (2-Minuten-Kante): der Weg antwortet wie bei abgelaufenem Vorgang
  if (r.code === 1 && /Freigabe-Zeit/.test(t)) return 'zeitfenster';
  if (r.code === 2) return 'eingabe';
  return 'werkzeug';
}

const falsch = (code) => ({ ok: false, code });
const versionOk = (v) => Number.isInteger(v) && v >= 1;

/** Merkt den Prüfwert nur, wenn der nachgelesene Eintrag dem Erwarteten gleicht (gleicher Prüfwert). */
function merkeWennGleich(zustand, log, name, art, roh, erwartet) {
  const hash = echtHash(roh, art);
  if (hash && erwartet && hash === echtHash(erwartet, art)) { merkeEcht(zustand, name, roh.id, hash); return true; }
  log?.warn('echt_abweichung', { art });
  return false;
}

/**
 * Abschluss 1 (H1b): Titel und Text des Hinweises zu einem neuen Passkey. Nur Name (vom Server bereinigt), Zeit (Ortszeit des
 * Servers), Zahl der Passkeys und die 8-stellige Kennung, die das Kommando `passkeys` zeigt – nie die volle Kennung, nie ein Token.
 */
export function passkeyHinweisText({ name, kennung, zeit, anzahl }) {
  const d = new Date(zeit);
  const p = (n) => String(n).padStart(2, '0');
  const tag = `${p(d.getDate())}.${p(d.getMonth() + 1)}.`;
  const uhr = `${p(d.getHours())}:${p(d.getMinutes())}`;
  return {
    titel: `Neuer Passkey registriert am ${tag} um ${uhr}`,
    text: `Neuer Passkey „${name}“ registriert am ${tag}${d.getFullYear()} um ${uhr} (jetzt ${anzahl} Passkeys). `
      + `Warst du das nicht, gib kein Ticket frei und entferne ihn am Server mit dem Kommando passkeys --entfernen (Kennung ${kennung}).`,
  };
}

/**
 * abh: { config, kind, zustand, log? }. Jede Methode liefert Promise<{ ok: true, id } | { ok: false, code }>;
 * code: geheimnis | gesperrt | konflikt | frage_geaendert | zeitfenster | nicht_gefunden | eingabe | werkzeug.
 */
export function erstelleInboxSchreiber({ config, kind, zustand, log = null }) {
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
    /**
     * `vorher`: der Eintrag, wie der Aufrufer ihn vor dem Schreiben gelesen hat. Die Frage (Titel, Text, Optionen, Anhänge)
     * muss danach gleich sein, damit die Antwort als echt gilt; ohne `vorher` gilt die nachgelesene Frage.
     * `frage`: Prüfwert der angezeigten Frage (Pflicht); das Werkzeug vergleicht ihn unter der Sperre (--erwartet-frage).
     */
    async antwort(id, { option = null, text = '', version, frage: pruefwert, vorher = null } = {}) {
      if (!istKennung(id) || (option !== null && (typeof option !== 'string' || !OPTION.test(option))) || typeof text !== 'string' || !versionOk(version)
        || typeof pruefwert !== 'string' || !HASH.test(pruefwert)) return falsch('eingabe');
      const r = await rufe(['antwort', id, '--kanal', 'cockpit', '--erwartet-version', String(version), '--erwartet-frage', pruefwert,
        ...(option ? ['--option', option] : []), ...(text ? ['--text', text] : [])]);
      if (r.code) return falsch(r.code);
      const roh = liesRoh(config.inbox, id);
      const frage = vorher && vorher.id === id ? vorher : roh;
      const gewaehlt = (frage && Array.isArray(frage.optionen) ? frage.optionen : []).find((o) => o && o.id === option);
      const erwartet = roh && roh.antwort && frage ? {
        ...frage, antwort: { option: option || null, text: text.trim() ? text : gewaehlt ? gewaehlt.label : null, zeit: roh.antwort.zeit, kanal: 'cockpit' },
      } : null;
      merkeWennGleich(zustand, log, ANTWORTEN_ECHT, 'antwort', roh, erwartet);
      return { ok: true, id };
    },

    async auftrag(ziel, text) {
      if (typeof ziel !== 'string' || !SLUG.test(ziel) || typeof text !== 'string' || !text.trim()) return falsch('eingabe');
      const r = await rufe(['auftrag', '--projekt', ziel, '--quelle', 'cockpit', '--text', text]);
      if (r.code) return falsch(r.code);
      if (!istKennung(r.aus)) return falsch('werkzeug');
      const roh = liesRoh(config.inbox, r.aus);
      // So legt das Werkzeug einen Auftrag aus dem Cockpit an (auftragAnlegen): Text getrimmt, Titel gekürzt, ohne Anhang und Frist.
      const t = text.trim();
      const erwartet = roh ? { id: r.aus, art: 'auftrag', projekt: ziel, quelle: 'cockpit', titel: kurzTitel(t), frage: t, erstellt: roh.erstellt, dringlichkeit: 'normal', anhaenge: [], frist: null } : null;
      merkeWennGleich(zustand, log, AUFTRAEGE_ECHT, 'auftrag', roh, erwartet);
      return { ok: true, id: r.aus };
    },

    /** Freigabe eines Einmal-Tickets (Aufgabe 7): Unterschrift als JSON auf stdin; `ersetzen` ersetzt eine vorhandene Freigabe. */
    async ticketFreigabe(id, { ausgestellt, freigegeben, version, unterschrift, ersetzen = false } = {}) {
      if (!istKennung(id) || typeof ausgestellt !== 'string' || typeof freigegeben !== 'string' || !versionOk(version) || !unterschrift || typeof unterschrift !== 'object') return falsch('eingabe');
      const r = await rufe(['ticket-freigabe', id, '--ausgestellt', ausgestellt, '--freigegeben', freigegeben, '--erwartet-version', String(version),
        ...(ersetzen === true ? ['--ersetzen'] : [])], JSON.stringify(unterschrift));
      return r.code ? falsch(r.code) : { ok: true, id };
    },

    async ticketAblehnung(id, grund) {
      if (!istKennung(id) || (grund != null && typeof grund !== 'string')) return falsch('eingabe');
      const g = typeof grund === 'string' ? grund.trim() : '';
      const r = await rufe(['ticket-ablehnung', id, ...(g ? ['--grund', g] : [])]);
      return r.code ? falsch(r.code) : { ok: true, id };
    },

    /**
     * Abschluss 1 (H1b): Hinweis „Neuer Passkey registriert“ als info im Projekt hq (Quelle server, Absender cockpit), damit der
     * Inhaber eine fremde Registrierung sofort sieht. `titel` und `text` baut passkeyHinweisText (nur Name, Zeit, Zahl, Kurzkennung).
     */
    async passkeyHinweis({ titel, text }) {
      if (typeof titel !== 'string' || !titel || typeof text !== 'string' || !text) return falsch('eingabe');
      const r = await rufe(['info', '--agent', 'cockpit', '--projekt', 'hq', '--quelle', 'server', '--kurz', 'neuer-passkey', '--titel', titel, '--text', text]);
      if (r.code) return falsch(r.code);
      return istKennung(r.aus) ? { ok: true, id: r.aus } : falsch('werkzeug');
    },

    async ticketZurueck(id) {
      if (!istKennung(id)) return falsch('eingabe');
      const r = await rufe(['ticket-zurueck', id]);
      return r.code ? falsch(r.code) : { ok: true, id };
    },
  };
}
