#!/usr/bin/env node
// Vorbedingung des Release Phase 2 (docs/inbetriebnahme.md): Besteht die Erkennung dieses Zweigs (werkzeuge/ticket.cjs, bewacht())
// die Prüffälle der HQ-Wache? Liest die Testdatei nur als Text (kein eval, kein require, keine festen Zeilennummern): die Arrays
// `const HARMLOS = [ … ];` und `const TREFFER = [ … ];`, darin nur Zeichenketten-Literale ('…', "…", `…` ohne ${}); Kommentarzeilen fallen weg.
// Aufruf:  node tests/hq-wache-vergleich.mjs [~/hq/tools/hooks/deploy-wache.test.cjs]
// Ausgabe: Zahl der Fehlalarme (harmlos, aber bewacht) und der verpassten Treffer, je mit den Befehlen. Ausgang 0 nur bei 0 und 0.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const T = createRequire(import.meta.url)('../werkzeuge/ticket.cjs');
const datei = path.resolve((process.argv[2] || '~/hq/tools/hooks/deploy-wache.test.cjs').replace(/^~(?=\/)/, os.homedir()));
const text = fs.readFileSync(datei, 'utf8');

/** Escapes einer JavaScript-Zeichenkette auflösen (\n, \t, \r, \uXXXX, sonst das Zeichen selbst) */
function entschluesseln(roh) {
  let aus = '';
  for (let i = 0; i < roh.length; i++) {
    if (roh[i] !== '\\') { aus += roh[i]; continue; }
    const z = roh[++i];
    if (z === 'u') { aus += String.fromCharCode(parseInt(roh.slice(i + 1, i + 5), 16)); i += 4; } else aus += { n: '\n', t: '\t', r: '\r' }[z] ?? z;
  }
  return aus;
}

/** Zeichenketten-Literale eines Arrays `const <name> = [ … ];` (Ende: erste Zeile, die nur „];“ ist). */
function liste(name) {
  const start = text.indexOf(`const ${name} = [`);
  if (start < 0) throw new Error(`Array ${name} nicht gefunden in ${datei}`);
  const ende = text.indexOf('\n];', start);
  const koerper = text.slice(text.indexOf('[', start) + 1, ende).split('\n').filter((z) => !/^\s*\/\//.test(z)).join('\n');
  const werte = [];
  const muster = /'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\$]|\\.)*)`/g;
  for (const m of koerper.matchAll(muster)) {
    const roh = m[1] ?? m[2] ?? m[3];
    werte.push(entschluesseln(roh));
  }
  return werte;
}

const harmlos = liste('HARMLOS');
const treffer = liste('TREFFER');
const fehlalarme = harmlos.filter((b) => T.bewacht(b));
const verpasst = treffer.filter((b) => !T.bewacht(b));
console.log(`Prüffälle: ${harmlos.length} harmlos, ${treffer.length} Treffer (${datei})`);
console.log(`Fehlalarme ${fehlalarme.length} verpasst ${verpasst.length}`);
for (const b of fehlalarme) console.log('  Fehlalarm: ' + JSON.stringify(b));
for (const b of verpasst) console.log('  verpasst:  ' + JSON.stringify(b));
process.exit(fehlalarme.length || verpasst.length ? 1 : 0);
