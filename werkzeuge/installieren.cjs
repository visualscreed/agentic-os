#!/usr/bin/env node
'use strict';
/*
 * Spielt Werkzeug, Schema und vorbereitete Dateien in einen HQ-Ordner ein (wiederholbar, überschreibt nur eigene Dateien).
 *   node werkzeuge/installieren.cjs --hq <ordner> [--trocken]
 * Angelegt wird: <hq>/inbox (700) mit SCHEMA.json und README.md, <hq>/tools/cockpit-inbox (mit cockpit-inbox.cjs und ticket.cjs),
 * <hq>/tools/daily-check-cockpit.sh,
 * <hq>/vorbereitet/claude/… (nur Vorlagen, nichts davon wird aktiviert). Das Projekt-Register wird nicht angefasst.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const werkzeug = require('./cockpit-inbox.cjs');

const hier = __dirname;
const STARTDATEI = `#!/bin/sh
# cockpit-inbox – Startdatei. Der Code liegt daneben in cockpit-inbox.cjs (Quelle: Projekt agentic-os, werkzeuge/).
exec node "$(dirname -- "$(readlink -f -- "$0")")/cockpit-inbox.cjs" "$@"
`;
const heim = process.env.HOME || os.homedir();

function plan(hq) {
  const v = path.join(hier, 'vorbereitet', 'claude');
  const liste = [
    // Startdatei ohne Endung plus Code daneben: so läuft das Kommando unabhängig davon, ob ein package.json in der Nähe „module“ vorgibt.
    { inhalt: STARTDATEI, ziel: path.join(hq, 'tools', 'cockpit-inbox'), modus: 0o700 },
    { quelle: path.join(hier, 'cockpit-inbox.cjs'), ziel: path.join(hq, 'tools', 'cockpit-inbox.cjs'), modus: 0o600 },
    // Ticket-Regeln liegen immer daneben: cockpit-inbox.cjs lädt sie (F1).
    { quelle: path.join(hier, 'ticket.cjs'), ziel: path.join(hq, 'tools', 'ticket.cjs'), modus: 0o600 },
    { quelle: path.join(hier, 'daily-check-cockpit.sh'), ziel: path.join(hq, 'tools', 'daily-check-cockpit.sh'), modus: 0o700 },
    { inhalt: JSON.stringify(werkzeug.SCHEMA, null, 2) + '\n', ziel: path.join(hq, 'inbox', 'SCHEMA.json'), modus: 0o644 },
    { quelle: path.join(hier, 'inbox-README.md'), ziel: path.join(hq, 'inbox', 'README.md'), modus: 0o644 },
  ];
  for (const n of fs.readdirSync(v)) liste.push({ quelle: path.join(v, n), ziel: path.join(hq, 'vorbereitet', 'claude', n), modus: n.endsWith('.cjs') ? 0o700 : 0o644 });
  for (const n of fs.readdirSync(path.join(hier, 'hooks'))) liste.push({ quelle: path.join(hier, 'hooks', n), ziel: path.join(hq, 'vorbereitet', 'claude', 'hooks', n), modus: 0o700 });
  return liste;
}

function haupt(argv) {
  const i = argv.indexOf('--hq');
  if (i < 0 || !argv[i + 1]) { process.stderr.write('Aufruf: installieren.cjs --hq <ordner> [--trocken]\n'); return 2; }
  const roh = argv[i + 1];
  const hq = path.resolve(roh.startsWith('~/') ? path.join(heim, roh.slice(2)) : roh);
  const trocken = argv.includes('--trocken');
  if (!trocken) { fs.mkdirSync(path.join(hq, 'inbox'), { recursive: true, mode: 0o700 }); fs.chmodSync(path.join(hq, 'inbox'), 0o700); }
  for (const e of plan(hq)) {
    const neu = e.inhalt !== undefined ? Buffer.from(e.inhalt) : fs.readFileSync(e.quelle);
    let alt = null;
    try { alt = fs.readFileSync(e.ziel); } catch { /* neu */ }
    const stand = alt === null ? 'neu' : alt.equals(neu) ? 'gleich' : 'geändert';
    process.stdout.write(`${stand.padEnd(8)} ${e.ziel}\n`);
    if (trocken || stand === 'gleich') continue;
    fs.mkdirSync(path.dirname(e.ziel), { recursive: true });
    fs.writeFileSync(e.ziel, neu, { mode: e.modus });
    fs.chmodSync(e.ziel, e.modus);
  }
  return 0;
}

module.exports = { plan };
if (require.main === module) process.exitCode = haupt(process.argv.slice(2));
