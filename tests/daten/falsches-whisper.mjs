#!/usr/bin/env node
// Falsches „python“ mit whisper.py für npm test (Aufgabe 14): startet nie ein Modell. Der Test kopiert diese Datei nach
// <ordner>/python (erste Zeile #!<node>, Rechte 700). Aufruf wie beim echten: python -I <whisper.py> <roh> <modell> <woerter>.
// Schreibt den Aufruf nach <ordner>/protokoll.jsonl ({ programm: 'python', args, env, roh_da }) und antwortet nach <ordner>/modus.txt:
// ok → „Prüf bitte die Vorschau“ · leer → nichts · fehler → Ausgang 1 · langsam → 2 s warten, dann wie ok · haengt → 8 s warten, dann
// wie ok (nur Browser-Belege: Zustand „Wird umgewandelt“). Nur eingebaute Module.
const fs = process.getBuiltinModule('node:fs');
const path = process.getBuiltinModule('node:path');

const ORT = path.dirname(fs.realpathSync(process.argv[1]));
const args = process.argv.slice(2);
fs.appendFileSync(path.join(ORT, 'protokoll.jsonl'), JSON.stringify({ programm: 'python', args, env: { ...process.env }, roh_da: fs.existsSync(args[2] || '') }) + '\n');
const modus = (() => { try { return fs.readFileSync(path.join(ORT, 'modus.txt'), 'utf8').trim(); } catch { return 'ok'; } })();
if (modus === 'fehler') { process.stderr.write('falsches whisper: Fehler\n'); process.exit(1); }
if (modus === 'langsam' || modus === 'haengt') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, modus === 'haengt' ? 8000 : 2000);
process.stdout.write(modus === 'leer' ? '\n' : 'Prüf bitte die Vorschau\n');
