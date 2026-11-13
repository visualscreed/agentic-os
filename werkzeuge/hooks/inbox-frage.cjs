#!/usr/bin/env node
'use strict';
/*
 * Hook für Claude Code: PreToolUse und PostToolUse mit Matcher „AskUserQuestion“.
 * Pre:  legt je Auswahl-Frage einen Inbox-Eintrag an (zweite Schicht neben der Regel im CLAUDE.md).
 * Post: setzt die Einträge auf „erledigt“, mit Antwort, falls sie in tool_response steht.
 *
 * Harte Regeln: gibt NIE eine Entscheidung zurück (keine Ausgabe auf stdout), blockiert nie, endet immer mit 0.
 * Fehler stehen nur im Protokoll <state>/agentic-os/hooks.log – ohne Inhalte der Frage.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const heim = process.env.HOME || os.homedir();
const zustand = path.join(process.env.XDG_STATE_HOME || path.join(heim, '.local', 'state'), 'agentic-os');
const werkzeugPfad = process.env.COCKPIT_INBOX_TOOL || path.join(__dirname, '..', 'cockpit-inbox.cjs');

function protokoll(text) {
  try {
    fs.mkdirSync(zustand, { recursive: true, mode: 0o700 });
    fs.appendFileSync(path.join(zustand, 'hooks.log'), `${new Date().toISOString()} inbox-frage ${text}\n`, { mode: 0o600 });
  } catch { /* Protokoll darf nie stören */ }
}

const kuerzen = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const kennung = (s) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);

/** Nur die Form eines Werts (Schlüssel der obersten Ebene und Typen), nie Inhalte: dokumentiert tool_response. */
function form(v) {
  if (v === null || typeof v !== 'object') return typeof v;
  if (Array.isArray(v)) return `array(${v.length})`;
  return '{' + Object.entries(v).map(([k, x]) => `${/^[a-z_]{1,24}$/i.test(k) ? k : '<schluessel>'}:${x && typeof x === 'object' ? (Array.isArray(x) ? `array(${x.length})` : `object(${Object.keys(x).length})`) : typeof x}`).join(',') + '}';
}

function projektAusOrdner(cwd, werkzeugOrte) {
  try {
    const reg = JSON.parse(fs.readFileSync(werkzeugOrte.register, 'utf8'));
    const ort = fs.realpathSync(cwd);
    for (const p of reg.projekte || []) {
      if (!p.repo) continue;
      const repo = p.repo.startsWith('~/') ? path.join(heim, p.repo.slice(2)) : p.repo;
      let echt; try { echt = fs.realpathSync(repo); } catch { continue; }
      if (ort === echt || ort.startsWith(echt + path.sep)) return p.slug;
    }
  } catch { /* ohne Register: hq */ }
  return 'hq';
}

function lauf(eingabe) {
  const ereignis = eingabe.hook_event_name;
  if (eingabe.tool_name !== 'AskUserQuestion') return;
  const nutzung = kennung(eingabe.tool_use_id) || kennung(eingabe.session_id) || 'ohne-kennung';
  const merk = path.join(zustand, 'hooks', `frage-${nutzung}.json`);
  if (eingabe.session_id && !process.env.CLAUDE_CODE_SESSION_ID) process.env.CLAUDE_CODE_SESSION_ID = String(eingabe.session_id);
  if (eingabe.cwd) { try { process.chdir(eingabe.cwd); } catch { /* Ordner fehlt: egal */ } }
  const werkzeug = require(werkzeugPfad);
  const agent = (String(eingabe.agent_type || eingabe.agent_name || process.env.COCKPIT_AGENT || 'hq').toLowerCase().replace(/[^a-z0-9_-]/g, '-').replace(/^-+/, '') || 'hq').slice(0, 40);
  const hq = process.env.COCKPIT_HQ || path.dirname(path.dirname(werkzeugPfad));
  const orte = { register: process.env.COCKPIT_REGISTER || path.join(hq, 'cockpit', 'projekte.json') };
  const fragen = (eingabe.tool_input && Array.isArray(eingabe.tool_input.questions) ? eingabe.tool_input.questions : []).slice(0, 4);

  if (ereignis === 'PreToolUse') {
    const projekt = projektAusOrdner(process.cwd(), orte);
    const ids = [];
    for (const f of fragen) {
      const argumente = ['frage', '--agent', agent, '--projekt', projekt, '--quelle', 'AskUserQuestion',
        '--titel', kuerzen(f.header && f.header.length > 8 ? f.header : f.question, 80), '--text', String(f.question || '').slice(0, 2000) || '(ohne Text)'];
      (Array.isArray(f.options) ? f.options : []).slice(0, 8).forEach((o, i) => {
        const id = String.fromCharCode(97 + i);
        argumente.push('--option', `${id}=${kuerzen(o.label, 120)}`);
        if (o.description) argumente.push('--option-text', `${id}=${kuerzen(o.description, 400)}`);
      });
      try {
        const r = werkzeug.hauptprogramm(argumente);
        if (r.code === 0) ids.push(r.text.trim()); else protokoll(`Pre nicht angelegt (Code ${r.code})`);
      } catch (err) { protokoll(`Pre abgelehnt (Code ${err && err.code !== undefined ? err.code : 'unbekannt'})`); }
    }
    if (ids.length) {
      fs.mkdirSync(path.dirname(merk), { recursive: true, mode: 0o700 });
      fs.writeFileSync(merk, JSON.stringify({ ids, zeit: new Date().toISOString() }), { mode: 0o600 });
    }
    protokoll(`Pre ok, ${ids.length} von ${fragen.length} Einträgen angelegt`);
    return;
  }

  if (ereignis === 'PostToolUse') {
    let ids = [];
    try { ids = JSON.parse(fs.readFileSync(merk, 'utf8')).ids || []; } catch { protokoll('Post ohne Merkdatei'); return; }
    const antwortTeil = eingabe.tool_response;
    protokoll(`Post Form von tool_response: ${form(antwortTeil)}`);
    const antworten = antwortTeil && typeof antwortTeil === 'object' && antwortTeil.answers && typeof antwortTeil.answers === 'object' ? antwortTeil.answers : null;
    ids.forEach((id, i) => {
      const f = fragen[i] || {};
      let wert = antworten ? antworten[f.question] ?? (Array.isArray(antworten) ? antworten[i] : undefined) : undefined;
      if (Array.isArray(wert)) wert = wert.join(', ');
      let mitAntwort = false;
      if (typeof wert === 'string' && wert.trim()) {
        try {
          const nr = (Array.isArray(f.options) ? f.options : []).findIndex((o) => o.label === wert);
          const a = ['antwort', id, '--text', wert.slice(0, 2000), '--kanal', 'app'];
          if (nr >= 0) a.push('--option', String.fromCharCode(97 + nr));
          werkzeug.hauptprogramm(a);
          mitAntwort = true;
        } catch (err) { protokoll(`Post Antwort nicht eingetragen (Code ${err && err.code !== undefined ? err.code : 'unbekannt'})`); }
      }
      try { werkzeug.hauptprogramm(['erledigt', id, '--agent', agent, '--notiz', mitAntwort ? 'In der App beantwortet' : 'In der App beantwortet, Antwort nicht übermittelt']); }
      catch (err) { protokoll(`Post nicht geschlossen (Code ${err && err.code !== undefined ? err.code : 'unbekannt'})`); }
    });
    try { fs.unlinkSync(merk); } catch { /* egal */ }
    protokoll(`Post ok, ${ids.length} Einträge geschlossen`);
  }
}

let roh = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { roh += d; });
process.stdin.on('end', () => {
  try { lauf(JSON.parse(roh || '{}')); } catch (err) { protokoll(`Fehler ${err && (err.code || err.name)}`); }
  process.exitCode = 0;
});
process.stdin.on('error', () => { process.exitCode = 0; });
