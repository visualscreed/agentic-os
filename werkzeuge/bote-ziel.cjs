#!/usr/bin/env node
'use strict';
/*
 * Hook im Boten (claude -p nur mit ListAgents und SendMessage), eingetragen in <zustand>/bote/settings.json:
 *   PostToolUse „ListAgents“: stellt das Ziel fest und merkt es als „<name> [<ref>]“ in <marke>/ziel (die Ref ist eindeutig,
 *                             Namen sind es nicht und können selbst gewählt werden).
 *   PreToolUse „SendMessage“: `allow` nur, wenn `to` genau „<name> [<ref>]“ ist, nur mit dem festen Text und nur einmal
 *                             (<marke>/gesendet, „wx“), ohne andere Felder als to, message und summary (Text ≤ 200) und die
 *                             vier von Claude Code ergänzten Felder in genau ihrer Form (0.4.2, siehe ERGAENZT);
 *                             sonst `deny` mit Grund kein_ziel | anderes_ziel | anderer_text | zusatzfelder |
 *                             ergaenzt_abweichend | schon_gesendet | gesperrt. Der Bote hat SendMessage nicht in --allowedTools: ohne dieses `allow`
 *                             (auch bei stummem oder abgestürztem Hook) lehnt Claude Code die Sendung ab.
 * Die Umgebung setzt nur der Server: COCKPIT_BOTE_SLUG, COCKPIT_BOTE_TEXT, COCKPIT_BOTE_MARKE (absoluter Ordner je Lauf) und
 * COCKPIT_BOTE_REF (0.4.1): 1–4 erwartete Refs des Ziel-Chats, je 12–64 Hex, durch Komma getrennt (server/schreiben/sitzungen.mjs:
 * sha256("session:" + Socket-Pfad) und sha256("session:sid:" + sessionId)). Ohne gültige Ref gibt es kein Ziel.
 * Die feste Sperre (Finanz-Sitzung) kommt aus ./cockpit-inbox.cjs (festGesperrt), keine eigene Kopie.
 * Fehler schließen: Jeder Fehler und jede unlesbare Eingabe ergibt `deny`. Kein Protokoll: Sitzungsliste und Namen bleiben im Lauf.
 *
 * Form der Hook-Eingabe (echter Lauf, Step 0, 15.11.2026, claude 2.1.311; nur Schlüssel und Typen):
 *   {session_id:string,transcript_path:string,cwd:string,prompt_id:string,permission_mode:string,effort:object(1),
 *    hook_event_name:string,tool_name:string,tool_input:object(0),tool_response:object(3),tool_use_id:string,duration_ms:number}
 *   tool_response (ListAgents): {listing:string,sections:array(1),notes:array(0)}
 *     listing  – Text: „This session is <name> [<ref>] — …“, „Peer sessions (n):“, dann je Sitzung eine Zeile
 *                „  <name> [<ref>]  ·  <typ>  ·  <status>  ·  tmux rc-<slug>:@0.%0  ·  started 1d ago“
 *                (tmux-Feld fehlt bei Sitzungen ohne tmux; <name> kann Leerzeichen enthalten).
 *     sections – [{kind:'sessions', total, rows:[{name, ref, type, status}]}] (ohne tmux-Namen).
 *   tool_input (SendMessage, Probe 15.11.2026): {to:string, message:string, …}; laut Werkzeug-Schema (16.11.2026) zusätzlich
 *     optional summary:string (nur lokale Beschriftung) und notify_when_idle:boolean (wird abgelehnt).
 *     Echter Lauf 17.11.2026 (v0.4.1, claude 2.1.311): Claude Code ergänzt im Hook selbst type:'message', recipient (= to),
 *     recipient_kind:'name' und content (Vorschau: bei langem Text die ersten 49 Zeichen von message plus „…“, bei kurzem
 *     gleich message). Das Schema des Modells kennt sie nicht (additionalProperties: false). Zugelassen (Entscheidung des
 *     Inhabers 17.11.2026, Inbox 20261117-190824): jedes darf fehlen; ist es da, nur genau so – content gleich message oder
 *     (mindestens 10 Zeichen, endet auf „…“, der Rest ist Anfang von message); message bleibt genau der feste Text.
 *
 * Zielerkennung (Review 6, 0.4.1), von hinten verankert: Eine Zeile zählt nur in genau der Form oben – Felder von hinten
 * „started …“ (optional), dann „tmux rc-<slug>[:<fenster>]“, davor genau <typ> und <status>; die Ref ist das [hex] direkt
 * vor diesen Feldern. Der Namensteil darf weder „·“, „[“, „]“, „tmux“ noch Steuerzeichen enthalten. Im Reiter rc-<slug> laufen
 * alle App-Chats unter demselben tmux-Namen; welcher gemeint ist, sagt nur die Ref des Servers. Kein Ziel, wenn
 *   - nicht genau eine Zeile irgendwo ein [ref] trägt, das (mit mindestens 6 Zeichen) Präfix einer erwarteten Ref ist
 *     (auch unlesbare Zeilen und „This session is …“ zählen mit),
 *   - diese Zeile nicht lesbar ist oder nicht tmux rc-<slug> trägt,
 *   - derselbe Name auf einer anderen Zeile steht (auch „This session is …“, auch mit gesperrtem tmux-Namen),
 *   - Slug oder Name die feste Sperre trifft,
 *   - in der Objekt-Form sections.rows fehlt, nicht genau eine Reihe mit passender Ref hat (mit diesem Namen und genau dieser Ref)
 *     oder den Namen nicht genau einmal enthält (fängt Namen mit Zeilenumbruch ab, die eine ganze Zeile vortäuschen).
 */
const fs = require('node:fs');
const path = require('node:path');

const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const NAME = '([^·\\[\\]\\r\\n]+?)';
const ZEILE = new RegExp(`^ {2}${NAME} \\[([0-9a-f]{4,64})\\]((?:\\s+·\\s+[^·\\[\\]]*)+)$`);
const SELBST = new RegExp(`^This session is ${NAME} \\[([0-9a-f]{4,64})\\]`);
const FELD = /^[a-z][a-z0-9_-]{0,30}$/; // Typ und Status, z. B. „interactive“, „requires_action“ (Fix-Welle 3)
const TMUX = /^tmux (\S+?)(?::\S*)?$/;
const REF_SERVER = /^[0-9a-f]{12,64}$/;
const REF_ZEILE = /^[0-9a-f]{6,64}$/;
const MAX_REFS = 4;
const MAX_NAME = 200;
/** Felder, die SendMessage in tool_input tragen darf. `summary` ist laut Werkzeug-Schema nur die Beschriftung im eigenen
 *  Verlauf (wird nicht übertragen, höchstens 200 Zeichen). Dazu die vier Felder, die Claude Code 2.1.311 selbst ergänzt
 *  (0.4.2, ERGAENZT); alles andere (z. B. notify_when_idle) → deny zusatzfelder. */
const FELDER_SENDMESSAGE = new Set(['to', 'message', 'summary', 'type', 'recipient', 'recipient_kind', 'content']);
const MAX_SUMMARY = 200;
const MAX_CONTENT = 4000;
const MIN_VORSCHAU = 10;
/** `content` ist bei Claude Code 2.1.311 eine Vorschau von message: gleich message oder ein Anfang von message plus „…“
 *  (U+2026; echt: 49 Zeichen + „…“), mindestens 10 Zeichen. message selbst ist dann schon als fester Text geprüft. */
const vorschauPasst = (v, message) => typeof v === 'string' && typeof message === 'string' && v.length <= MAX_CONTENT
  && (v === message || (v.length >= MIN_VORSCHAU && v.endsWith('\u2026') && message.startsWith(v.slice(0, -1))));
/** Von Claude Code ergänzte Felder (nicht im Schema des Modells, additionalProperties: false): jedes darf fehlen; ist es da,
 *  dann nur in genau dieser Form, sonst deny ergaenzt_abweichend. */
const ERGAENZT = {
  type: (v) => v === 'message',
  recipient: (v, ti) => typeof v === 'string' && v === ti.to,
  recipient_kind: (v) => v === 'name',
  content: (v, ti) => vorschauPasst(v, ti.message),
};
const ergaenztPasst = (ti) => Object.entries(ERGAENZT).every(([k, ok]) => !(k in ti) || ok(ti[k], ti));
const istObjekt = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const festGesperrt = (name) => require(path.join(__dirname, 'cockpit-inbox.cjs')).festGesperrt(name);
const nameGueltig = (n) => n.length <= MAX_NAME && !/[\x00-\x1f\x7f·[\]]/.test(n) && !/tmux/i.test(n) && n.trim() === n;

/** Eine Sitzungszeile → { name, ref, tmux } (tmux null, wenn das Feld fehlt), sonst null (Form nicht erkannt). */
function zeileLesen(zeile) {
  const m = ZEILE.exec(zeile.trimEnd());
  if (!m) return null;
  const felder = m[3].split('·').slice(1).map((f) => f.trim());
  if (felder.length && felder[felder.length - 1].startsWith('started ')) felder.pop();
  let tmux = null;
  if (felder.length && felder[felder.length - 1].startsWith('tmux ')) {
    const t = TMUX.exec(felder.pop());
    if (!t) return null;
    tmux = t[1];
  }
  if (felder.length !== 2 || !felder.every((f) => FELD.test(f))) return null;
  return { name: m[1], ref: m[2], tmux };
}

/** Erwartete Refs: Array mit 1–4 Texten aus 12–64 Hex-Kleinbuchstaben, sonst null. */
const refsGueltig = (refs) => Array.isArray(refs) && refs.length >= 1 && refs.length <= MAX_REFS && refs.every((r) => typeof r === 'string' && REF_SERVER.test(r));

/**
 * Ziel „<name> [<ref>]“ des einen Chats mit tmux-Namen rc-<slug> und einer der erwarteten Refs, sonst null (Regeln oben).
 * `refs`: erwartete Refs des Servers (COCKPIT_BOTE_REF). `rows` (optional): sections.rows der echten Antwort; undefined = kein
 * Abgleich (nur Text), alles andere als ein Array = kein Ziel.
 */
function zielAusListe(text, slug, refs, rows) {
  if (typeof text !== 'string' || typeof slug !== 'string' || !SLUG.test(slug) || festGesperrt(slug) || festGesperrt(`rc-${slug}`)) return null;
  if (!refsGueltig(refs) || (rows !== undefined && !Array.isArray(rows))) return null;
  const passt = (ref) => typeof ref === 'string' && REF_ZEILE.test(ref) && refs.some((k) => k.startsWith(ref));
  const tmux = `rc-${slug}`;
  const zeilen = text.split(/\r?\n/);
  // Präfix-Vergleich nur, wenn eindeutig: genau eine Zeile trägt irgendwo ein passendes [ref].
  const treffer = zeilen.map((z, i) => i).filter((i) => [...zeilen[i].matchAll(/\[([0-9a-f]{1,64})\]/g)].some((m) => passt(m[1])));
  if (treffer.length !== 1) return null;
  const nr = treffer[0];
  const gelesen = zeilen.map((z) => zeileLesen(z));
  const selbst = zeilen.map((z) => SELBST.exec(z)).filter(Boolean).map((m) => m[1]);
  const t = gelesen[nr];
  if (!t || !passt(t.ref) || t.tmux !== tmux || !nameGueltig(t.name) || festGesperrt(t.name)) return null;
  // Name eindeutig: keine andere gelesene Zeile, keine „This session is“-Zeile, keine andere Zeile, die mit „<name> [“ beginnt.
  if (gelesen.some((g, i) => g && i !== nr && g.name === t.name) || selbst.includes(t.name)) return null;
  if (zeilen.some((z, i) => i !== nr && z.trimStart().startsWith(`${t.name} [`))) return null;
  if (rows !== undefined) {
    const mitRef = rows.filter((r) => istObjekt(r) && passt(r.ref));
    const gleich = rows.filter((r) => istObjekt(r) && r.name === t.name);
    if (mitRef.length !== 1 || mitRef[0].name !== t.name || mitRef[0].ref !== t.ref || gleich.length !== 1) return null;
  }
  return `${t.name} [${t.ref}]`;
}

/** Text und rows aus tool_response: Text (nur Tests) oder die echte Objekt-Form { listing, sections }. */
function listeAus(antwort) {
  if (typeof antwort === 'string') return { text: antwort, rows: undefined };
  if (istObjekt(antwort) && typeof antwort.listing === 'string') {
    const s = Array.isArray(antwort.sections) ? antwort.sections.filter((x) => istObjekt(x) && x.kind === 'sessions' && Array.isArray(x.rows)) : [];
    return { text: antwort.listing, rows: s.length ? s.flatMap((x) => x.rows) : null };
  }
  return { text: null, rows: null };
}

/** Umgebung des Servers, geprüft; sonst null. `refs` ist null, wenn COCKPIT_BOTE_REF fehlt oder ungültig ist (→ kein Ziel). */
function umgebung(env) {
  const slug = env && env.COCKPIT_BOTE_SLUG; const text = env && env.COCKPIT_BOTE_TEXT; const marke = env && env.COCKPIT_BOTE_MARKE;
  if (typeof slug !== 'string' || !SLUG.test(slug) || typeof text !== 'string' || !text || typeof marke !== 'string' || !path.isAbsolute(marke)) return null;
  const roh = env.COCKPIT_BOTE_REF;
  const refs = typeof roh === 'string' && roh.length <= 300 ? roh.split(',') : null;
  return { slug, text, marke, refs: refsGueltig(refs) ? refs : null };
}

/** Gemerktes Ziel: nur eine echte Datei (kein Verweis), sonst null. */
function liesZiel(datei) {
  try {
    if (!fs.lstatSync(datei).isFile()) return null;
    return fs.readFileSync(datei, 'utf8') || null;
  } catch { return null; }
}

/**
 * Entscheidung für eine Hook-Eingabe. Liefert { entscheidung: 'allow'|'deny'|null, grund }.
 * null = keine Ausgabe (PostToolUse und fremde Ereignisse).
 */
function entscheide(eingabe, env) {
  const nein = (grund) => ({ entscheidung: 'deny', grund });
  try {
    if (!istObjekt(eingabe)) return nein('eingabe');
    const u = umgebung(env);
    if (eingabe.hook_event_name === 'PostToolUse' && eingabe.tool_name === 'ListAgents') {
      if (!u) return { entscheidung: null, grund: 'kein_ziel' };
      const datei = path.join(u.marke, 'ziel');
      fs.rmSync(datei, { force: true });
      const { text, rows } = listeAus(eingabe.tool_response);
      const name = u.refs ? zielAusListe(text, u.slug, u.refs, rows) : null;
      if (!name) return { entscheidung: null, grund: 'kein_ziel' };
      fs.writeFileSync(datei, name, { mode: 0o600, flag: 'wx' });
      return { entscheidung: null, grund: 'ziel_gemerkt' };
    }
    if (eingabe.hook_event_name !== 'PreToolUse' || eingabe.tool_name !== 'SendMessage') return { entscheidung: null, grund: 'nicht_zustaendig' };
    const ti = istObjekt(eingabe.tool_input) ? eingabe.tool_input : {};
    const an = typeof ti.to === 'string' ? ti.to : '';
    if (an && festGesperrt(an)) return nein('gesperrt');
    // Nur bekannte Felder (Fix-Welle 2): ein Zusatzfeld könnte mehr tun als den festen Text zustellen.
    if (Object.keys(ti).some((k) => !FELDER_SENDMESSAGE.has(k))) return nein('zusatzfelder');
    if ('summary' in ti && (typeof ti.summary !== 'string' || ti.summary.length > MAX_SUMMARY)) return nein('zusatzfelder');
    if (!u) return nein('kein_ziel');
    if (festGesperrt(u.slug)) return nein('gesperrt');
    const ziel = liesZiel(path.join(u.marke, 'ziel'));
    if (!ziel) return nein('kein_ziel');
    if (an !== ziel) return nein('anderes_ziel');
    if (ti.message !== u.text) return nein('anderer_text');
    if (!ergaenztPasst(ti)) return nein('ergaenzt_abweichend');
    try { fs.writeFileSync(path.join(u.marke, 'gesendet'), '', { mode: 0o600, flag: 'wx' }); } catch { return nein('schon_gesendet'); }
    return { entscheidung: 'allow', grund: 'ziel' };
  } catch {
    return nein('fehler');
  }
}

function ausgabe(entscheidung, grund) {
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: entscheidung, permissionDecisionReason: `Bote-Ziel: ${grund}` } }));
}

function haupt() {
  let eingabe;
  try { eingabe = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { eingabe = undefined; }
  const r = eingabe === undefined ? { entscheidung: 'deny', grund: 'eingabe' } : entscheide(eingabe, process.env);
  if (r.entscheidung) ausgabe(r.entscheidung, r.grund);
}

module.exports = { zielAusListe, entscheide };
if (require.main === module) {
  try { haupt(); process.exitCode = 0; } catch {
    // Lieber ablehnen als schweigen; gelingt nicht einmal das, blockiert Ausgang 2 den Aufruf.
    try { ausgabe('deny', 'fehler'); process.exitCode = 0; } catch { process.exitCode = 2; }
  }
}
