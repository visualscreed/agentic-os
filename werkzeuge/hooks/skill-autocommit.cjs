#!/usr/bin/env node
'use strict';
/*
 * Hook für Claude Code: PostToolUse mit Matcher „Write|Edit“.
 * Liegt die geänderte Datei in einem Skill- oder Subagent-Ordner mit eigenem Git, wird sie dort eingecheckt:
 *   skill(<name>): geändert durch <agent>, Sitzung <id>
 * Damit sieht das Cockpit, wer wann was geändert hat, und kann den Unterschied zeigen.
 *
 * Harte Regeln: blockiert nie, gibt nichts auf stdout aus, endet immer mit 0. Fehler nur im Protokoll.
 * Ordner: $COCKPIT_SKILL_ORDNER (mit „:“ getrennt) oder ~/.claude/skills und ~/.claude/agents.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const heim = process.env.HOME || os.homedir();
const zustand = path.join(process.env.XDG_STATE_HOME || path.join(heim, '.local', 'state'), 'agentic-os');

function protokoll(text) {
  try {
    fs.mkdirSync(zustand, { recursive: true, mode: 0o700 });
    fs.appendFileSync(path.join(zustand, 'hooks.log'), `${new Date().toISOString()} skill-autocommit ${text}\n`, { mode: 0o600 });
  } catch { /* Protokoll darf nie stören */ }
}

function git(ordner, args) {
  return execFileSync('git', ['-C', ordner, ...args], {
    encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
  });
}

function lauf(eingabe) {
  const datei = eingabe.tool_input && (eingabe.tool_input.file_path || eingabe.tool_input.path);
  if (!datei || !['Write', 'Edit', 'MultiEdit'].includes(eingabe.tool_name)) return;
  const ordnerListe = (process.env.COCKPIT_SKILL_ORDNER ? process.env.COCKPIT_SKILL_ORDNER.split(':') : [path.join(heim, '.claude', 'skills'), path.join(heim, '.claude', 'agents')]).filter(Boolean);
  const abs = path.resolve(eingabe.cwd || process.cwd(), datei);
  let ziel;
  try { ziel = fs.realpathSync(path.dirname(abs)); } catch { return; }
  for (const o of ordnerListe) {
    let wurzel;
    try { wurzel = fs.realpathSync(o); } catch { continue; }
    if (ziel !== wurzel && !ziel.startsWith(wurzel + path.sep)) continue;
    if (!fs.existsSync(path.join(wurzel, '.git'))) { protokoll('kein Git im Ordner, nichts eingecheckt'); return; }
    const rel = path.relative(wurzel, path.join(ziel, path.basename(abs)));
    const erstes = rel.split(path.sep)[0];
    if (!erstes || erstes.startsWith('.')) return;
    const name = erstes.replace(/\.md$/, '').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 64);
    const agent = (String(eingabe.agent_type || eingabe.agent_name || process.env.COCKPIT_AGENT || 'hq').toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/^-+/, '') || 'hq').slice(0, 40);
    const sitzung = String(eingabe.session_id || process.env.CLAUDE_CODE_SESSION_ID || 'unbekannt').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'unbekannt';
    git(wurzel, ['add', '-A', '--', erstes]);
    const offen = git(wurzel, ['status', '--porcelain', '--', erstes]).trim();
    if (!offen) return;
    const ident = [];
    try { git(wurzel, ['config', 'user.email']); } catch { ident.push('-c', `user.name=${agent}`, '-c', 'user.email=agent@cockpit.invalid'); }
    execFileSync('git', ['-C', wurzel, ...ident, 'commit', '-q', '--no-verify', '-m', `skill(${name}): geändert durch ${agent}, Sitzung ${sitzung}`, '--', erstes], {
      timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
    protokoll('Commit angelegt');
    return;
  }
}

let roh = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { roh += d; });
process.stdin.on('end', () => {
  try { lauf(JSON.parse(roh || '{}')); } catch (err) { protokoll(`Fehler ${err && (err.code || err.status || err.name)}`); }
  process.exitCode = 0;
});
process.stdin.on('error', () => { process.exitCode = 0; });
