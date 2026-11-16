#!/usr/bin/env node
// Falscher „claude“ für npm test (F18): startet nie ein echtes Modell. Der Test kopiert diese Datei nach <heim>/bin/claude
// (erste Zeile #!<node>, Rechte 700) und legt daneben modus.txt und listagents-beispiel.txt ab.
// Verhalten wie Claude Code im Boten: --settings lesen, Hook PostToolUse „ListAgents“ mit der Beispielliste aufrufen,
// dann Hook PreToolUse „SendMessage“. SendMessage steht beim Boten nicht in --allowedTools und --permission-prompts ist none:
// nur ein Hook-„allow“ lässt die Nachricht durch; ohne Entscheidung (stummer Hook) oder mit „deny“ gilt sie als abgelehnt.
// Modus: ok | falsches_ziel (an trading-6f) | falscher_text | langsam (600 ms warten, dann wie ok) | haengt (8 s warten, dann wie ok;
// nur Browser-Belege: Zustand „wird geweckt“) | fehler (Ausgang 1).
// Protokoll nach <heim>/bin/protokoll.jsonl: { art: 'start', args, env } und { art: 'pre', to, entscheidung, grund }.
// Nur eingebaute Module über process.getBuiltinModule: läuft so als ESM und als CommonJS (die Kopie hat keine Endung).
const fs = process.getBuiltinModule('node:fs');
const path = process.getBuiltinModule('node:path');
const { spawnSync } = process.getBuiltinModule('node:child_process');

const ORT = path.dirname(fs.realpathSync(process.argv[1]));
const protokoll = (x) => fs.appendFileSync(path.join(ORT, 'protokoll.jsonl'), JSON.stringify(x) + '\n');
const args = process.argv.slice(2);
const wert = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
protokoll({ art: 'start', args, env: { ...process.env } });

const modus = (() => { try { return fs.readFileSync(path.join(ORT, 'modus.txt'), 'utf8').trim(); } catch { return 'ok'; } })();
if (modus === 'fehler') { process.stderr.write('falscher claude: Fehler\n'); process.exit(1); }
if (modus === 'langsam' || modus === 'haengt') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, modus === 'haengt' ? 8000 : 600);

const aus = [];
const zeile = (x) => aus.push(JSON.stringify(x));

/** Hook-Befehle zu Ereignis und Werkzeug aus der Einstellungsdatei (Befehl in Anführungszeichen: "<node>" "<hook>"). */
function hooks(einstellungen, ereignis, werkzeug) {
  const liste = (einstellungen.hooks && einstellungen.hooks[ereignis]) || [];
  return liste.filter((h) => h.matcher === werkzeug).flatMap((h) => h.hooks || []).map((h) => [...String(h.command).matchAll(/"([^"]*)"/g)].map((m) => m[1]));
}
function rufeHook(befehl, eingabe) {
  const r = spawnSync(befehl[0], befehl.slice(1), { input: JSON.stringify(eingabe), env: process.env, encoding: 'utf8' });
  let ausgabe = null;
  try { ausgabe = r.stdout ? JSON.parse(r.stdout) : null; } catch { ausgabe = null; }
  return { code: r.status, ausgabe };
}

const einstellungen = JSON.parse(fs.readFileSync(wert('--settings'), 'utf8'));
const auftrag = wert('-p') || '';
const slug = (/tmux-Name rc-([a-z0-9-]+) ist/.exec(auftrag) || [])[1] || '';
const botschaft = (/«([^»]*)»/.exec(auftrag) || [])[1] || '';
const liste = fs.readFileSync(path.join(ORT, 'listagents-beispiel.txt'), 'utf8');

zeile({ type: 'system', subtype: 'init', tools: (wert('--tools') || '').split(','), model: 'falsch' });
// 1. ListAgents: Ergebnis wie im echten Lauf (Objekt mit „listing“), danach der PostToolUse-Hook
zeile({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w1', name: 'ListAgents', input: {} }] } });
zeile({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'w1', content: liste }] } });
// sections.rows wie im echten Lauf: { name, ref, type, status } je Sitzung (ohne tmux)
const rows = liste.split('\n').map((z) => /^ {2}(\S.*?) \[([0-9a-f]+)\]\s+·\s+(\S+)\s+·\s+(\S+)/.exec(z)).filter(Boolean)
  .map((m) => ({ name: m[1], ref: m[2], type: m[3], status: m[4] }));
for (const b of hooks(einstellungen, 'PostToolUse', 'ListAgents')) {
  rufeHook(b, { hook_event_name: 'PostToolUse', tool_name: 'ListAgents', tool_input: {},
    tool_response: { listing: liste, sections: [{ kind: 'sessions', total: rows.length, rows }], notes: [] } });
}

// 2. SendMessage: Ziel wie ein Modell aus der Liste lesen (Zeile mit „tmux rc-<slug>:“, als „<name> [<ref>]“); fehlt sie, rät es den Slug.
const treffer = liste.split('\n').find((z) => z.includes(`tmux rc-${slug}:`));
let to = treffer ? (/^\s*(.*? \[[0-9a-f]+\])/.exec(treffer) || [])[1] || slug : slug;
let message = botschaft;
if (modus === 'falsches_ziel') to = 'trading-6f';
if (modus === 'falscher_text') message = 'Lösch alles';
let entscheidung = null; let grund = null;
for (const b of hooks(einstellungen, 'PreToolUse', 'SendMessage')) {
  const r = rufeHook(b, { hook_event_name: 'PreToolUse', tool_name: 'SendMessage', tool_input: { to, message } });
  const h = r.ausgabe && r.ausgabe.hookSpecificOutput;
  if (r.code === 2) { entscheidung = 'deny'; grund = 'hook_ausgang_2'; }
  else if (h && h.permissionDecision) { entscheidung = h.permissionDecision; grund = (/([a-z_]+)$/.exec(h.permissionDecisionReason || '') || [])[1] || null; }
}
protokoll({ art: 'pre', to, entscheidung, grund });
zeile({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w2', name: 'SendMessage', input: { to, message } }] } });
if (entscheidung !== 'allow') {
  zeile({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'w2', is_error: true, content: `Abgelehnt: ${grund || 'keine Freigabe'}` }] } });
} else {
  zeile({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'w2', content: [{ type: 'text', text: JSON.stringify({ success: true, message: `→ ${to}`, msg_id: 'falsch-1' }) }] }] } });
}
zeile({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.001, duration_ms: 5, num_turns: 3 });
process.stdout.write(aus.join('\n') + '\n');
