#!/usr/bin/env node
'use strict';
/*
 * Spielt Werkzeug, Schema und vorbereitete Dateien in einen HQ-Ordner ein (wiederholbar, überschreibt nur eigene Dateien).
 *   node werkzeuge/installieren.cjs --hq <ordner> [--hooks] [--dienst-zustand <ordner>] [--trocken]
 * Angelegt wird: <hq>/inbox (700) mit SCHEMA.json und README.md, <hq>/tools/cockpit-inbox (mit cockpit-inbox.cjs, ticket.cjs und
 * befehl-erkennung.cjs), <hq>/tools/lauf (mit lauf.cjs; Laufmarken für „in Arbeit“, Release 0.5.0; den Ordner <hq>/laeufe legt erst
 * das Werkzeug beim ersten Lauf an),
 * <hq>/tools/daily-check-cockpit.sh,
 * <hq>/vorbereitet/claude/… und <hq>/vorbereitet/regeln/… (nur Vorlagen, nichts davon wird aktiviert; die Regel-Vorlagen
 * übernimmt der Release-Schritt in die Regeln von HQ und Projekt-Sitzungen). Das Projekt-Register wird nicht angefasst.
 * --hooks: zusätzlich alle werkzeuge/hooks/*.cjs nach <hq>/tools/hooks/ (700), u. a. die Deploy-Wache. Das ist ein
 *   Release-Schritt (docs/inbetriebnahme.md): Die Hooks wirken erst, wenn die settings.json auf sie zeigt (0.5.0: lauf-ende.cjs
 *   für SubagentStop).
 * --dienst-zustand <ordner>: schreibt <hq>/tools/hooks/cockpit-dienst.json (600) mit { "zustand": "<ordner>" };
 *   dort liest die Wache die Schlüsseldatei ticket-schluessel.json des Cockpit-Dienstes.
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
const LAUF_START = `#!/bin/sh
# lauf – Startdatei. Der Code liegt daneben in lauf.cjs (Quelle: Projekt agentic-os, werkzeuge/).
exec node "$(dirname -- "$(readlink -f -- "$0")")/lauf.cjs" "$@"
`;
const heim = process.env.HOME || os.homedir();

/**
 * Liste der Dateien. `optionen.hooks`: Hooks auch nach <hq>/tools/hooks/; `optionen.dienstZustand`: absoluter Ordner
 * für cockpit-dienst.json.
 */
function plan(hq, optionen = {}) {
  const v = path.join(hier, 'vorbereitet', 'claude');
  const liste = [
    // Startdatei ohne Endung plus Code daneben: so läuft das Kommando unabhängig davon, ob ein package.json in der Nähe „module“ vorgibt.
    { inhalt: STARTDATEI, ziel: path.join(hq, 'tools', 'cockpit-inbox'), modus: 0o700 },
    { quelle: path.join(hier, 'cockpit-inbox.cjs'), ziel: path.join(hq, 'tools', 'cockpit-inbox.cjs'), modus: 0o600 },
    // Ticket-Regeln liegen immer daneben: cockpit-inbox.cjs lädt sie (F1); ticket.cjs lädt die Befehlserkennung daneben (Aufgabe 13b).
    { quelle: path.join(hier, 'ticket.cjs'), ziel: path.join(hq, 'tools', 'ticket.cjs'), modus: 0o600 },
    { quelle: path.join(hier, 'befehl-erkennung.cjs'), ziel: path.join(hq, 'tools', 'befehl-erkennung.cjs'), modus: 0o600 },
    // 0.5.0 „in Arbeit“: Laufmarken; lauf.cjs lädt cockpit-inbox.cjs daneben (Sperren, Register).
    { inhalt: LAUF_START, ziel: path.join(hq, 'tools', 'lauf'), modus: 0o700 },
    { quelle: path.join(hier, 'lauf.cjs'), ziel: path.join(hq, 'tools', 'lauf.cjs'), modus: 0o600 },
    { quelle: path.join(hier, 'daily-check-cockpit.sh'), ziel: path.join(hq, 'tools', 'daily-check-cockpit.sh'), modus: 0o700 },
    { inhalt: JSON.stringify(werkzeug.SCHEMA, null, 2) + '\n', ziel: path.join(hq, 'inbox', 'SCHEMA.json'), modus: 0o644 },
    { quelle: path.join(hier, 'inbox-README.md'), ziel: path.join(hq, 'inbox', 'README.md'), modus: 0o644 },
  ];
  for (const n of fs.readdirSync(v)) liste.push({ quelle: path.join(v, n), ziel: path.join(hq, 'vorbereitet', 'claude', n), modus: n.endsWith('.cjs') ? 0o700 : 0o644 });
  const regeln = path.join(hier, 'vorbereitet', 'regeln');
  for (const n of fs.readdirSync(regeln)) liste.push({ quelle: path.join(regeln, n), ziel: path.join(hq, 'vorbereitet', 'regeln', n), modus: 0o644 });
  for (const n of fs.readdirSync(path.join(hier, 'hooks'))) liste.push({ quelle: path.join(hier, 'hooks', n), ziel: path.join(hq, 'vorbereitet', 'claude', 'hooks', n), modus: 0o700 });
  const hooks = path.join(hq, 'tools', 'hooks');
  if (optionen.hooks) {
    for (const n of fs.readdirSync(path.join(hier, 'hooks')).filter((x) => x.endsWith('.cjs'))) {
      liste.push({ quelle: path.join(hier, 'hooks', n), ziel: path.join(hooks, n), modus: 0o700, ordnerModus: 0o700 });
    }
  }
  if (optionen.dienstZustand) {
    liste.push({ inhalt: JSON.stringify({ zustand: optionen.dienstZustand }, null, 2) + '\n', ziel: path.join(hooks, 'cockpit-dienst.json'), modus: 0o600, ordnerModus: 0o700 });
  }
  return liste;
}

const AUFRUF = 'Aufruf: installieren.cjs --hq <ordner> [--hooks] [--dienst-zustand <ordner>] [--trocken]\n';
const absolut = (roh) => path.resolve(roh.startsWith('~/') ? path.join(heim, roh.slice(2)) : roh);

function haupt(argv) {
  const i = argv.indexOf('--hq');
  if (i < 0 || !argv[i + 1]) { process.stderr.write(AUFRUF); return 2; }
  const hq = absolut(argv[i + 1]);
  const d = argv.indexOf('--dienst-zustand');
  if (d >= 0 && (!argv[d + 1] || argv[d + 1].startsWith('--'))) { process.stderr.write(AUFRUF); return 2; }
  const optionen = { hooks: argv.includes('--hooks'), dienstZustand: d >= 0 ? absolut(argv[d + 1]) : null };
  const trocken = argv.includes('--trocken');
  if (!trocken) { fs.mkdirSync(path.join(hq, 'inbox'), { recursive: true, mode: 0o700 }); fs.chmodSync(path.join(hq, 'inbox'), 0o700); }
  for (const e of plan(hq, optionen)) {
    const neu = e.inhalt !== undefined ? Buffer.from(e.inhalt) : fs.readFileSync(e.quelle);
    let alt = null;
    try { alt = fs.readFileSync(e.ziel); } catch { /* neu */ }
    const stand = alt === null ? 'neu' : alt.equals(neu) ? 'gleich' : 'geändert';
    process.stdout.write(`${stand.padEnd(8)} ${e.ziel}\n`);
    if (trocken || stand === 'gleich') continue;
    fs.mkdirSync(path.dirname(e.ziel), { recursive: true, ...(e.ordnerModus ? { mode: e.ordnerModus } : {}) });
    fs.writeFileSync(e.ziel, neu, { mode: e.modus });
    fs.chmodSync(e.ziel, e.modus);
  }
  return 0;
}

module.exports = { plan };
if (require.main === module) process.exitCode = haupt(process.argv.slice(2));
