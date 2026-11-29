#!/usr/bin/env node
// Falsches „systemctl“ für den Release-Test: startet keinen Dienst. Kopie nach <heim>/bin/systemctl (wie falsches-npm.mjs).
// list-units: gibt <heim>/bin/einheiten.txt aus. restart: Protokoll nach <heim>/bin/systemctl.jsonl ({ args }).
// <heim>/bin/systemctl-fehler.txt vorhanden → restart endet mit Ausgang 1.
const fs = process.getBuiltinModule('node:fs');
const path = process.getBuiltinModule('node:path');
const ORT = path.dirname(fs.realpathSync(process.argv[1]));
const args = process.argv.slice(2);
fs.appendFileSync(path.join(ORT, 'systemctl.jsonl'), JSON.stringify({ args }) + '\n');
if (args.includes('list-units')) { try { process.stdout.write(fs.readFileSync(path.join(ORT, 'einheiten.txt'), 'utf8')); } catch {} process.exit(0); }
if (args.includes('restart') && fs.existsSync(path.join(ORT, 'systemctl-fehler.txt'))) { process.stderr.write('falsches systemctl: Fehler\n'); process.exit(1); }
