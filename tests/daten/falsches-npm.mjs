#!/usr/bin/env node
// Falsches „npm“ für den Release-Test: baut, installiert und testet nichts. Der Test kopiert diese Datei nach <heim>/bin/npm
// (erste Zeile #!<node>, Rechte 700). Protokoll nach <heim>/bin/npm.jsonl: { args, cwd, stand } (stand = git describe im Ordner).
// Fehler: <heim>/bin/npm-fehler.json = [{ "befehl": "test", "ordner": "<abs>" }] → Ausgang 1 für diesen Befehl in diesem Ordner.
const fs = process.getBuiltinModule('node:fs');
const path = process.getBuiltinModule('node:path');
const { spawnSync } = process.getBuiltinModule('node:child_process');
const ORT = path.dirname(fs.realpathSync(process.argv[1]));
const args = process.argv.slice(2);
const cwd = process.cwd();
const d = spawnSync('git', ['-C', cwd, 'describe', '--tags', '--always'], { encoding: 'utf8' });
fs.appendFileSync(path.join(ORT, 'npm.jsonl'), JSON.stringify({ args, cwd, stand: (d.stdout || '').trim() }) + '\n');
let regeln = [];
try { regeln = JSON.parse(fs.readFileSync(path.join(ORT, 'npm-fehler.json'), 'utf8')); } catch { regeln = []; }
const befehl = args[0] === '--prefix' ? args[2] : args[0] === 'run' ? args[1] : args[0];
if (regeln.some((r) => r.befehl === befehl && r.ordner === cwd)) { process.stderr.write(`falsches npm: ${befehl} schlägt fehl\n`); process.exit(1); }
