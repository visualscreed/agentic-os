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

function liesEingabe() {
  try {
    const b = fs.readFileSync(0);
    return b.length > MAX_EINGABE ? null : JSON.parse(b.subarray(0, MAX_EINGABE).toString('utf8'));
  } catch { return null; }
}

function haupt() {
  const e = liesEingabe();
  if (!e || typeof e !== 'object' || e.hook_event_name !== 'SubagentStop') return;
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
