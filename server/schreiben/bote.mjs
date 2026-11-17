// Bote (SPEC 9, Design 10): stößt nach einer Antwort, einem Auftrag oder einem Ticket den Reiter des Ziels an.
// Ein kurzer Lauf „claude -p“ über das Kindprozess-Tor (schwer: einer nach dem anderen) mit genau zwei Werkzeugen,
// ListAgents und SendMessage. Welcher Chat des Reiters gemeint ist, bestimmt der Server vorher aus dem Register der laufenden
// Sitzungen (0.4.1, sitzungen.mjs): Antwort → der fragende Chat (von.session_id des Eintrags), ist er beendet, der zuletzt aktive;
// Auftrag und Ticket → der zuletzt aktive. Ohne lebenden Chat startet kein Lauf („nicht_erreicht“). Die Wahl gilt erst beim
// echten Start des Laufs (kind: vorbereiten, nach der Warteschlange); die Prüfung beim Anstoß spart nur Läufe ohne Chat. Der Server übergibt die
// erwarteten Refs (COCKPIT_BOTE_REF); der Hook werkzeuge/bote-ziel.cjs nagelt das Ziel fest: genau die eine Zeile mit tmux-Namen
// rc-<slug> und dieser Ref (als „<name> [<ref>]“), nur der feste Text, nur einmal, die Finanz-Sitzung nie. SendMessage steht bewusst
// nicht in --allowedTools: Mit --permission-prompts none geht es nur durch das allow des Hooks – ein stummer oder
// abgestürzter Hook lässt nichts durch (Review 6). Die Botschaft nennt nur Kennung und Slug (F17).
// Zustellung: gespeichert → angekommen (tool_result von SendMessage mit "success":true) | nicht_erreicht (Fehler, kein Ziel,
// oder nach zustellMs ohne Bestätigung; ein späterer Erfolg setzt noch „angekommen“). Die zustellMs zählen erst ab dem echten Start
// des Laufs (beimStart): Wartet der Bote hinter einem schweren Lauf (Spracherkennung), bleibt es bei „gespeichert“.
// Solange ein Lauf für eine Kennung wartet oder läuft (laeuft), gibt es keinen zweiten (erneut → false).
// Grenzen: höchstens 60 Anstöße je Stunde, höchstens 10 wartende schwere Läufe. Protokoll nur Anlass, Ergebnis, Art des Ziels
// (fragender | zuletzt_aktiv | keins), Code, Dauer und Kosten – nie Kennung, Text, Sitzungsliste, Sitzungsnamen oder etwas aus dem Register.
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { erstelleZustand } from '../zustand.mjs';
import { ID_MUSTER, festGesperrt, zielSlug } from '../gemeinsam.mjs';
import { liesRoh } from './inbox.mjs';
import { leseSitzungen, waehleZiel, refKandidaten } from './sitzungen.mjs';

const REPO = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const HOOK = path.join(REPO, 'werkzeuge', 'bote-ziel.cjs');
const KENNUNG = new RegExp(ID_MUSTER);
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const PRO_STUNDE = 60;
const MAX_WARTEND = 10;
const STUNDE_MS = 3600000;
const ANLAESSE = Object.freeze({
  antwort: (id) => `Cockpit: Inbox-Eintrag ${id} wurde beantwortet.`,
  auftrag: (id) => `Cockpit: neuer Auftrag in der Inbox (${id}).`,
  ticket: (id) => `Cockpit: Ticket ${id} wurde entschieden.`,
});
const istAnlass = (a) => typeof a === 'string' && Object.hasOwn(ANLAESSE, a);

/** Feste Botschaft: nur Kennung und Slug (beide vorher gegen ihre Muster geprüft). */
export const botschaft = (id, slug, anlass) => `${ANLAESSE[anlass](id)} Bitte lies ihn mit: cockpit-inbox offen --projekt ${slug}`;

/** Inhalt von <zustand>/bote/settings.json: PreToolUse SendMessage und PostToolUse ListAgents → Hook bote-ziel.cjs. */
export function boteEinstellungen() {
  if (/["\r\n]/.test(process.execPath + HOOK)) throw new Error('bote: Pfad mit Anführungszeichen oder Zeilenumbruch');
  const befehl = `"${process.execPath}" "${HOOK}"`;
  const hook = (matcher) => [{ matcher, hooks: [{ type: 'command', command: befehl }] }];
  return { hooks: { PreToolUse: hook('SendMessage'), PostToolUse: hook('ListAgents') } };
}

/** Zeilen von stream-json als Objekte (unlesbare Zeilen fallen weg). */
function zeilenVon(aus) {
  const out = [];
  for (const z of String(aus || '').split('\n')) { try { const x = JSON.parse(z); if (x && typeof x === 'object') out.push(x); } catch { /* keine JSON-Zeile */ } }
  return out;
}
const textVon = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n') : '');

/** Erfolg: ein tool_result zu einem SendMessage-Aufruf, ohne is_error, dessen Text "success":true enthält. */
export function zugestellt(aus) {
  const senden = new Set();
  for (const x of zeilenVon(aus)) {
    const inhalt = x.message && Array.isArray(x.message.content) ? x.message.content : [];
    for (const c of inhalt) {
      if (!c || typeof c !== 'object') continue;
      if (x.type === 'assistant' && c.type === 'tool_use' && c.name === 'SendMessage') senden.add(c.id);
      if (x.type === 'user' && c.type === 'tool_result' && senden.has(c.tool_use_id) && !c.is_error && textVon(c.content).includes('"success":true')) return true;
    }
  }
  return false;
}
/** Kosten des Laufs (USD) aus der result-Zeile, sonst null. */
function kostenVon(aus) {
  const r = zeilenVon(aus).filter((x) => x.type === 'result').pop();
  return r && typeof r.total_cost_usd === 'number' ? Math.round(r.total_cost_usd * 10000) / 10000 : null;
}

/**
 * abh: { config, kind, zustellung, register: () => register, log, uhr, zustellMs = 45000, laufMs = 90000, zustand?,
 *        sitzungen?: () => Liste lebender Chats (Standard: leseSitzungen(config.home)) }.
 * Liefert { wecke(id, slug, anlass), erneut(id): boolean, laeuft(id): boolean }.
 */
export function erstelleBote({ config, kind, zustellung, register, log = null, uhr = () => Date.now(), zustellMs = 45000, laufMs = 90000, zustand = null,
  sitzungen = () => leseSitzungen(config.home) }) {
  const z = zustand || erstelleZustand(config.zustand);
  const starts = []; // Zeitpunkte der Anstöße der letzten Stunde
  const versuch = new Map(); // Kennung → Nummer des jüngsten Versuchs (ältere Zeitgeber und Fehlschläge zählen nicht mehr)
  const aktiv = new Map(); // Kennung → Zahl wartender oder laufender Läufe

  /** Setzt den Status, wenn es den Eintrag gibt und sein Status in `nurAus` steht. */
  function setze(id, status, nurAus) {
    const e = zustellung.hole(id);
    if (!e || !nurAus.includes(e.status)) return;
    zustellung.setze(id, { status, sitzung: e.sitzung, slug: e.slug, anlass: e.anlass });
  }
  function bekannt(slug) {
    if (slug === 'hq') return true;
    try { const r = register(); return Boolean(r && Array.isArray(r.projekte) && r.projekte.some((p) => p && p.slug === slug)); } catch { return false; }
  }
  /** Grund, warum jetzt kein Lauf starten darf, sonst null. */
  function hindernis(id, slug, anlass) {
    if (typeof id !== 'string' || !KENNUNG.test(id) || !istAnlass(anlass) || typeof slug !== 'string' || !SLUG.test(slug)
      || festGesperrt(slug) || !bekannt(slug) || !config.schreiben || !config.schreiben.claude) return 'bote_abgelehnt';
    const jetzt = uhr();
    while (starts.length && jetzt - starts[0] >= STUNDE_MS) starts.shift();
    if (starts.length >= PRO_STUNDE) return 'bote_grenze';
    if ((typeof kind.wartend === 'function' ? kind.wartend() : 0) >= MAX_WARTEND) return 'bote_voll';
    return null;
  }

  /**
   * Chat des Reiters für diesen Anstoß: { refs, ziel } oder { refs: null, ziel: 'keins' }. Bei einer Antwort zählt die Kennung des
   * fragenden Chats aus dem Eintrag (von.session_id). Chats, deren Ort gesperrt ist, zählen nie (gleiche Regel wie zielSlug).
   */
  function chatFuer(id, slug, anlass) {
    try {
      const reg = register();
      if (!reg || !Array.isArray(reg.projekte)) return { refs: null, ziel: 'keins' };
      const e = anlass === 'antwort' ? liesRoh(config.inbox, id) : null;
      const sessionId = e && e.von && typeof e.von === 'object' && typeof e.von.session_id === 'string' ? e.von.session_id : null;
      const ortOk = (cwd) => typeof cwd === 'string' && zielSlug({ projekt: slug, von: { cwd } }, reg, config.schreiben.hq_ordner, config.home) !== null;
      const w = waehleZiel(sitzungen(), { slug, anlass, sessionId, ortOk });
      const refs = w.sitzung ? refKandidaten(w.sitzung) : [];
      return refs.length ? { refs, ziel: w.ziel } : { refs: null, ziel: 'keins' };
    } catch { return { refs: null, ziel: 'keins' }; }
  }

  async function lauf(id, slug, anlass, nr, chat) {
    const text = botschaft(id, slug, anlass);
    const name = crypto.randomBytes(8).toString('hex');
    let uhrwerk = null;
    let gewaehlt = chat; // Wahl beim Anstoß; vorbereiten ersetzt sie beim echten Start
    // Die Uhr startet erst, wenn claude wirklich läuft – nicht schon beim Einreihen hinter einem schweren Lauf.
    const beimStart = () => {
      uhrwerk = setTimeout(() => { if (versuch.get(id) === nr) setze(id, 'nicht_erreicht', ['gespeichert']); }, zustellMs);
      uhrwerk.unref();
    };
    try {
      const einstellungen = path.join(z.ordnerFuer('bote'), 'settings.json');
      const ort = z.ordnerFuer(`bote/${name}`);
      const marke = z.ordnerFuer(`bote/${name}/marke`);
      const modell = config.schreiben.bote_modell;
      /** Argumente und Umgebung für einen Chat (feste Reihenfolge; nur Slug, Text und die Ref-Präfixe sind variabel). */
      const aufbau = (c) => {
        const [r1, r2] = c.refs.map((r) => r.slice(0, 6));
        const auftrag = `Rufe ListAgents auf. Sende dann mit SendMessage an die Sitzung, deren tmux-Name rc-${slug} ist und deren Kennung in eckigen Klammern mit ${r1} oder ${r2} beginnt, genau diesen Text: «${text}». Tu sonst nichts.`;
        const env = {
          HOME: config.home, PATH: process.env.PATH || '/usr/bin:/bin',
          ...(process.env.XDG_RUNTIME_DIR ? { XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR } : {}),
          COCKPIT_BOTE_SLUG: slug, COCKPIT_BOTE_TEXT: text, COCKPIT_BOTE_MARKE: marke, COCKPIT_BOTE_REF: c.refs.join(','),
        };
        return { args: [
          '-p', auftrag, '--tools', 'ListAgents,SendMessage', '--allowedTools', 'ListAgents', '--permission-prompts', 'none',
          '--setting-sources', 'project', '--settings', einstellungen, '--strict-mcp-config', '--no-session-persistence',
          '--max-budget-usd', '0.2', '--output-format', 'stream-json', '--verbose', ...(modell ? ['--model', modell] : []),
        ], env };
      };
      // Wahl erneut unmittelbar vor dem Start (nach der Warteschlange): Der Chat kann inzwischen beendet sein oder ein anderer aktiv.
      const vorbereiten = () => { gewaehlt = chatFuer(id, slug, anlass); return gewaehlt.refs ? aufbau(gewaehlt) : null; };
      const erst = aufbau(chat);
      const r = await kind.fuehreAus(config.schreiben.claude, erst.args, { cwd: ort, env: erst.env, zeitlimit_ms: laufMs, schwer: true, beimStart, vorbereiten });
      if (r.nichtGestartet) {
        if (versuch.get(id) === nr) setze(id, 'nicht_erreicht', ['gespeichert']);
        log?.warn('bote_kein_ziel', { anlass, ziel: 'keins' });
        return;
      }
      const ok = zugestellt(r.aus);
      if (ok) setze(id, 'angekommen', ['gespeichert', 'nicht_erreicht']);
      else if (versuch.get(id) === nr) setze(id, 'nicht_erreicht', ['gespeichert']);
      log?.info('bote_lauf', { anlass, ziel: gewaehlt.ziel, ergebnis: ok ? 'angekommen' : 'nicht_erreicht', code: r.code, abgebrochen: r.abgebrochen, ms: r.ms, kosten: kostenVon(r.aus) });
    } catch (err) {
      if (versuch.get(id) === nr) setze(id, 'nicht_erreicht', ['gespeichert']);
      log?.warn('bote_fehler', { anlass, grund: (err && (err.code || err.name)) || 'unbekannt' });
    } finally {
      if (uhrwerk) clearTimeout(uhrwerk);
      const n = (aktiv.get(id) || 1) - 1; if (n > 0) aktiv.set(id, n); else aktiv.delete(id);
      try { z.loesche(`bote/${name}`); } catch { /* Aufräumen darf nie stören */ }
    }
  }

  function starte(id, slug, anlass, chat) {
    starts.push(uhr());
    const nr = (versuch.get(id) || 0) + 1;
    versuch.set(id, nr);
    aktiv.set(id, (aktiv.get(id) || 0) + 1);
    lauf(id, slug, anlass, nr, chat);
  }

  return {
    /** Weckt den Reiter von `slug` (Zustellung steht schon auf „gespeichert“). Ohne Lauf sofort „nicht_erreicht“. */
    wecke(id, slug, anlass) {
      const h = hindernis(id, slug, anlass);
      if (h) {
        log?.warn(h, { anlass: istAnlass(anlass) ? anlass : null });
        if (typeof id === 'string' && KENNUNG.test(id)) setze(id, 'nicht_erreicht', ['gespeichert']);
        return;
      }
      const chat = chatFuer(id, slug, anlass);
      if (!chat.refs) {
        log?.warn('bote_kein_ziel', { anlass, ziel: 'keins' });
        setze(id, 'nicht_erreicht', ['gespeichert']);
        return;
      }
      starte(id, slug, anlass, chat);
    },
    /** Neuer Anstoß, nur bei Status „nicht_erreicht“ und innerhalb der Grenzen. true = Lauf gestartet. */
    erneut(id) {
      const e = typeof id === 'string' ? zustellung.hole(id) : null;
      if (!e || e.status !== 'nicht_erreicht' || aktiv.has(id)) return false;
      const h = hindernis(id, e.slug, e.anlass);
      if (h) { log?.warn(h, { anlass: istAnlass(e.anlass) ? e.anlass : null }); return false; }
      const chat = chatFuer(id, e.slug, e.anlass);
      if (!chat.refs) { log?.warn('bote_kein_ziel', { anlass: e.anlass, ziel: 'keins' }); return false; }
      zustellung.setze(id, { status: 'gespeichert', sitzung: e.sitzung, slug: e.slug, anlass: e.anlass });
      starte(id, e.slug, e.anlass, chat);
      return true;
    },
    /** Wartet oder läuft für diese Kennung gerade ein Bote? */
    laeuft: (id) => aktiv.has(id),
  };
}
