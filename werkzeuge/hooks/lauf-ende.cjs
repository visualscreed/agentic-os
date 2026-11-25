#!/usr/bin/env node
'use strict';
/*
 * Hook für Claude Code: SubagentStop (ohne Matcher). Schließt die offenen Laufmarken (werkzeuge/lauf.cjs) DIESER Sitzung,
 * deren Rolle zum beendeten Agent-Typ passt: general-purpose → coder, designer/researcher/librarian → gleichnamig, sonst
 * sonstiges. Leerer agent_type (interne Agenten von Claude Code, z. B. Vorschläge oder /btw) → nichts.
 *
 * Eingabe laut Doku Claude Code 2.1.311 (code.claude.com/docs/en/hooks, „SubagentStop input“): session_id, transcript_path, cwd,
 * permission_mode, hook_event_name, stop_hook_active, agent_id, agent_type, agent_transcript_path, last_assistant_message,
 * background_tasks, session_crons. Genutzt werden nur hook_event_name und agent_type; die Sitzung kommt nicht aus der Eingabe,
 * sondern aus der Elternkette (wie beim Werkzeug: der Hook ist Nachfahr des Claude-Prozesses).
 *
 * Harte Regeln: keine Ausgabe auf stdout (keine Entscheidung, hält den Subagent nie an), endet immer mit 0. Fehler stehen nur im
 * Protokoll <state>/agentic-os/hooks.log, ohne Inhalte.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const heim = process.env.HOME || os.homedir();
const zustand = path.join(process.env.XDG_STATE_HOME || path.join(heim, '.local', 'state'), 'agentic-os');
const MAX_EINGABE = 1024 * 1024;

function protokoll(text) {
  try {
    fs.mkdirSync(zustand, { recursive: true, mode: 0o700 });
    fs.appendFileSync(path.join(zustand, 'hooks.log'), `${new Date().toISOString()} lauf-ende ${text}\n`, { mode: 0o600 });
  } catch { /* Protokoll darf nie stören */ }
}

/** stdin in Blöcken lesen, höchstens 1 MB; mehr oder kaputt → null. */
function liesEingabe() {
  try {
    const teile = []; let n = 0; const puffer = Buffer.alloc(65536);
    for (;;) {
      let r;
      try { r = fs.readSync(0, puffer, 0, puffer.length, null); } catch (err) { if (err.code === 'EAGAIN') continue; if (err.code === 'EOF') break; throw err; }
      if (r === 0) break;
      n += r; if (n > MAX_EINGABE) return null;
      teile.push(Buffer.from(puffer.subarray(0, r)));
    }
    return JSON.parse(Buffer.concat(teile).toString('utf8'));
  } catch { return null; }
}

/** Liegt der Ort der Sitzung unter ~/finanzen (auch über Verweis)? Dann tut der Hook nichts, nicht einmal protokollieren. */
function finanzOrt(cwd) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return false;
  const echt = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
  const basis = path.join(heim, 'finanzen');
  return [path.resolve(cwd), echt(path.resolve(cwd))].some((o) => [basis, echt(basis)].some((b) => { const r = path.relative(b, o); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); }));
}

function haupt() {
  const e = liesEingabe();
  if (!e || typeof e !== 'object' || e.hook_event_name !== 'SubagentStop') return;
  if (finanzOrt(e.cwd)) return;
  const lauf = require(path.join(__dirname, '..', 'lauf.cjs'));
  const rolle = lauf.rolleVonAgent(e.agent_type);
  if (!rolle) return;
  const sitzung = lauf.findeSitzung();
  if (!sitzung) { protokoll('keine_sitzung'); return; }
  const n = lauf.schliesseFuerSitzung(sitzung, rolle);
  if (n) protokoll(`geschlossen ${n} ${rolle}`);
}

try { haupt(); } catch (err) { protokoll(`fehler ${err && (err.code || err.name)}`); }
process.exitCode = 0;
