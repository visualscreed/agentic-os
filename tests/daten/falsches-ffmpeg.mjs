#!/usr/bin/env node
// Falsches „ffmpeg“ für npm test (Aufgabe 14): wandelt nichts um. Der Test kopiert diese Datei nach <ordner>/ffmpeg (erste Zeile
// #!<node>, Rechte 700). Schreibt seinen Aufruf nach <ordner>/protokoll.jsonl ({ programm: 'ffmpeg', args, env }) und legt die
// Ausgabedatei (letztes Argument) mit ein paar Bytes an – wie ffmpeg mit „-f f32le <roh>“. Nur eingebaute Module.
const fs = process.getBuiltinModule('node:fs');
const path = process.getBuiltinModule('node:path');

const ORT = path.dirname(fs.realpathSync(process.argv[1]));
const args = process.argv.slice(2);
fs.appendFileSync(path.join(ORT, 'protokoll.jsonl'), JSON.stringify({ programm: 'ffmpeg', args, env: { ...process.env } }) + '\n');
const ziel = args.at(-1);
if (!ziel || !fs.existsSync(args[args.indexOf('-i') + 1])) { process.stderr.write('falsches ffmpeg: Eingabe fehlt\n'); process.exit(1); }
fs.writeFileSync(ziel, Buffer.alloc(64000 * 4));
