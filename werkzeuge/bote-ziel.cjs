#!/usr/bin/env node
'use strict';
/*
 * Hook im Boten (claude -p nur mit ListAgents und SendMessage), eingetragen in <zustand>/bote/settings.json:
 *   PostToolUse „ListAgents“: stellt das Ziel fest – genau eine Sitzung, deren tmux-Name rc-<slug> ist – und merkt es in
 *                             <marke>/ziel. Keine oder mehrere passende Zeilen, gesperrter Slug oder Name: kein Ziel.
 *   PreToolUse „SendMessage“: `allow` nur an dieses Ziel, nur mit dem festen Text und nur einmal (<marke>/gesendet, „wx“);
 *                             sonst `deny` mit Grund kein_ziel | anderes_ziel | anderer_text | schon_gesendet | gesperrt.
 * Die Umgebung setzt nur der Server: COCKPIT_BOTE_SLUG, COCKPIT_BOTE_TEXT, COCKPIT_BOTE_MARKE (absoluter Ordner je Lauf).
 * Die feste Sperre (Finanz-Sitzung) kommt aus ./cockpit-inbox.cjs (festGesperrt), keine eigene Kopie.
 * Fehler schließen: Jeder Fehler und jede unlesbare Eingabe ergibt `deny` (Claude Code ließe einen stummen oder
 * abgestürzten Hook als „keine Entscheidung“ durch). Kein Protokoll: Sitzungsliste und Namen bleiben im Lauf.
 *
 * Form der Hook-Eingabe (echter Lauf, Step 0, 15.11.2026, claude 2.1.311; nur Schlüssel und Typen):
 *   {session_id:string,transcript_path:string,cwd:string,prompt_id:string,permission_mode:string,effort:object(1),
 *    hook_event_name:string,tool_name:string,tool_input:object(0),tool_response:object(3),tool_use_id:string,duration_ms:number}
 *   tool_response (ListAgents): {listing:string,sections:array(1),notes:array(0)}
 *     listing  – Text: Kopfzeilen („This session is <name> [<ref>] — …“, „Peer sessions (n):“), dann je Sitzung eine Zeile
 *                „  <name> [<ref>]  ·  interactive  ·  idle  ·  tmux rc-<slug>:@0.%0  ·  started 1d ago“.
 *                <name> kann Leerzeichen enthalten (umbenannte Sitzung); das tmux-Feld fehlt bei Sitzungen ohne tmux.
 *     sections – [{kind:'sessions', total, rows:[{name, ref, type, status}]}] (ohne tmux-Namen, darum zählt nur listing).
 *   tool_input (SendMessage, Probe 15.11.2026): {to:string, message:string, …}
 */
const fs = require('node:fs');
const path = require('node:path');

const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const REF = /^\s*(\S.*?) \[[0-9a-f]{4,64}\]((?:\s+·\s+[^·]*)+)$/;
const MAX_NAME = 200;
const istObjekt = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const festGesperrt = (name) => require(path.join(__dirname, 'cockpit-inbox.cjs')).festGesperrt(name);

/** Text der Sitzungsliste aus tool_response: Text, Objekt mit „listing“ oder Inhaltsblöcke mit „text“. */
function listenText(antwort) {
  if (typeof antwort === 'string') return antwort;
  if (Array.isArray(antwort)) return antwort.map((b) => (istObjekt(b) && typeof b.text === 'string' ? b.text : '')).join('\n');
  if (istObjekt(antwort)) {
    if (typeof antwort.listing === 'string') return antwort.listing;
    if (antwort.content !== undefined) return listenText(antwort.content);
  }
  return '';
}

/**
 * Name der einen Sitzung mit tmux-Namen rc-<slug> aus dem Text der Sitzungsliste, sonst null.
 * Eine Zeile zählt, wenn sie „tmux rc-<slug>:“, „tmux rc-<slug> “ enthält oder auf „tmux rc-<slug>“ endet; es muss genau
 * eine sein, und dort muss das tmux-Feld hinter „<name> [<ref>]“ stehen (nicht im Namen). Name = Text vor „ [<ref>]“.
 */
function zielAusListe(text, slug) {
  if (typeof text !== 'string' || typeof slug !== 'string' || !SLUG.test(slug) || festGesperrt(slug)) return null;
  const tmux = `tmux rc-${slug}`;
  if (festGesperrt(`rc-${slug}`)) return null;
  const zeilen = text.split(/\r?\n/).filter((z) => z.includes(`${tmux}:`) || z.includes(`${tmux} `) || z.trimEnd().endsWith(tmux));
  if (zeilen.length !== 1) return null;
  const m = REF.exec(zeilen[0].trimEnd());
  if (!m) return null;
  const felder = m[2].split('·').map((f) => f.trim());
  if (!felder.some((f) => f === tmux || f.startsWith(`${tmux}:`))) return null;
  const name = m[1];
  if (name.length > MAX_NAME || /[\x00-\x1f\x7f]/.test(name) || festGesperrt(name)) return null;
  return name;
}

/** Umgebung des Servers, geprüft; sonst null. */
function umgebung(env) {
  const slug = env && env.COCKPIT_BOTE_SLUG; const text = env && env.COCKPIT_BOTE_TEXT; const marke = env && env.COCKPIT_BOTE_MARKE;
  if (typeof slug !== 'string' || !SLUG.test(slug) || typeof text !== 'string' || !text || typeof marke !== 'string' || !path.isAbsolute(marke)) return null;
  return { slug, text, marke };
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
      const name = zielAusListe(listenText(eingabe.tool_response), u.slug);
      if (!name) return { entscheidung: null, grund: 'kein_ziel' };
      fs.writeFileSync(datei, name, { mode: 0o600, flag: 'wx' });
      return { entscheidung: null, grund: 'ziel_gemerkt' };
    }
    if (eingabe.hook_event_name !== 'PreToolUse' || eingabe.tool_name !== 'SendMessage') return { entscheidung: null, grund: 'nicht_zustaendig' };
    const ti = istObjekt(eingabe.tool_input) ? eingabe.tool_input : {};
    const an = typeof ti.to === 'string' ? ti.to : '';
    if (an && festGesperrt(an)) return nein('gesperrt');
    if (!u) return nein('kein_ziel');
    if (festGesperrt(u.slug)) return nein('gesperrt');
    const ziel = liesZiel(path.join(u.marke, 'ziel'));
    if (!ziel) return nein('kein_ziel');
    if (an !== ziel) return nein('anderes_ziel');
    if (ti.message !== u.text) return nein('anderer_text');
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
