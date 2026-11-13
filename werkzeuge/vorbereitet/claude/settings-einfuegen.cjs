#!/usr/bin/env node
'use strict';
/*
 * Fügt ein vorbereitetes Fragment in eine Claude-Code-settings.json ein.
 *   node settings-einfuegen.cjs --ziel <settings.json> --fragment <fragment.json> [--schreiben]
 * Ohne --schreiben wird nur angezeigt, was dazukäme. Vorhandenes bleibt erhalten, Doppeltes entsteht nicht.
 * Vor dem Schreiben entsteht eine Sicherung <ziel>.bak-<Zeit>. Es werden nie Werte der Zieldatei ausgegeben.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const heim = process.env.HOME || os.homedir();
const expandiere = (p) => (p && p.startsWith('~/') ? path.join(heim, p.slice(2)) : p);

function fuegeEin(ziel, fragment) {
  const neu = JSON.parse(JSON.stringify(ziel || {}));
  const dazu = [];
  for (const liste of ['allow', 'deny', 'ask']) {
    const f = fragment.permissions && fragment.permissions[liste];
    if (!Array.isArray(f)) continue;
    neu.permissions = neu.permissions || {};
    const vorhanden = Array.isArray(neu.permissions[liste]) ? neu.permissions[liste] : (neu.permissions[liste] = []);
    for (const regel of f) if (!vorhanden.includes(regel)) { vorhanden.push(regel); dazu.push(`permissions.${liste}: ${regel}`); }
  }
  for (const [ereignis, eintraege] of Object.entries(fragment.hooks || {})) {
    neu.hooks = neu.hooks || {};
    const vorhanden = Array.isArray(neu.hooks[ereignis]) ? neu.hooks[ereignis] : (neu.hooks[ereignis] = []);
    for (const e of eintraege) {
      const befehle = (e.hooks || []).map((h) => h.command);
      const gibtEs = vorhanden.some((v) => v.matcher === e.matcher && (v.hooks || []).some((h) => befehle.includes(h.command)));
      if (!gibtEs) { vorhanden.push(e); dazu.push(`hooks.${ereignis}: Matcher ${e.matcher}`); }
    }
  }
  return { neu, dazu };
}

function haupt(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i++) { if (argv[i] === '--schreiben') a.schreiben = true; else if (argv[i].startsWith('--')) a[argv[i].slice(2)] = argv[++i]; }
  if (!a.ziel || !a.fragment) { process.stderr.write('Aufruf: settings-einfuegen.cjs --ziel <settings.json> --fragment <fragment.json> [--schreiben]\n'); return 2; }
  const zielPfad = path.resolve(expandiere(a.ziel));
  const fragment = JSON.parse(fs.readFileSync(path.resolve(expandiere(a.fragment)), 'utf8'));
  let ziel = {};
  if (fs.existsSync(zielPfad)) {
    try { ziel = JSON.parse(fs.readFileSync(zielPfad, 'utf8')); } catch { process.stderr.write('Zieldatei ist kein gültiges JSON. Nichts geändert.\n'); return 1; }
  }
  const { neu, dazu } = fuegeEin(ziel, fragment);
  if (!dazu.length) { process.stdout.write('Alles schon vorhanden. Nichts zu tun.\n'); return 0; }
  process.stdout.write(`${a.schreiben ? 'Füge ein' : 'Würde einfügen'} (${dazu.length}):\n  ${dazu.join('\n  ')}\n`);
  if (!a.schreiben) { process.stdout.write('Nur Anzeige. Mit --schreiben wird eingefügt.\n'); return 0; }
  fs.mkdirSync(path.dirname(zielPfad), { recursive: true });
  if (fs.existsSync(zielPfad)) fs.copyFileSync(zielPfad, `${zielPfad}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  const tmp = `${zielPfad}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(neu, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, zielPfad);
  process.stdout.write('Geschrieben.\n');
  return 0;
}

module.exports = { fuegeEin };
if (require.main === module) process.exitCode = haupt(process.argv.slice(2));
