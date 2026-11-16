#!/usr/bin/env node
'use strict';
/*
 * Fügt ein vorbereitetes Fragment in eine Claude-Code-settings.json ein.
 *   node settings-einfuegen.cjs --ziel <settings.json> --fragment <fragment.json> [--schreiben]
 * Ohne --schreiben wird nur angezeigt, was dazukäme und was wegfiele. Vorhandenes bleibt erhalten, Doppeltes entsteht nicht.
 * `permissions_entfernen` im Fragment nennt Regeln, die aus der Zieldatei entfernt werden (z. B. die festen ask-Regeln,
 * deren Aufgabe die Deploy-Wache übernimmt); der Schlüssel selbst wird nie übernommen.
 * Gäbe es danach neben der Deploy-Wache noch einen PreToolUse-Hook, dessen Matcher „Bash“ trifft: Warnung und Ausgang 1,
 * auch mit --schreiben (dann wird nichts geschrieben). Grund: Ein `ask` eines zweiten Hooks schlägt das `allow` der Wache.
 * Ebenso, wenn nach dem Einfügen noch eine `ask`-Regel für Bash steht, die Push, Merge, Deploy oder Upload betrifft (z. B. eine
 * Regel, die das Fragment nicht kennt): Sie schlägt jedes Einmal-Ticket für diese Befehle. Genannt wird nur die Zahl.
 * Vor dem Schreiben entsteht eine Sicherung <ziel>.bak-<Zeit>. Es werden nie Werte der Zieldatei ausgegeben.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const heim = process.env.HOME || os.homedir();
const expandiere = (p) => (p && p.startsWith('~/') ? path.join(heim, p.slice(2)) : p);

/** Erkennt den Hook-Befehl der Deploy-Wache (Pfad endet auf hooks/deploy-wache.cjs, mit oder ohne Anführungszeichen). */
const istWache = (befehl) => typeof befehl === 'string' && /(^|\/)hooks\/deploy-wache\.cjs"?$/.test(befehl.trim());

/** Trifft ein Matcher das Werkzeug Bash? Leer oder „*“ trifft alles; sonst als regulärer Ausdruck (im Zweifel: trifft). */
function trifftBash(matcher) {
  if (matcher === undefined || matcher === null || matcher === '' || matcher === '*') return true;
  if (typeof matcher !== 'string') return true;
  try { return new RegExp(matcher).test('Bash'); } catch { return matcher.includes('Bash'); }
}

/** Befehle aller PreToolUse-Hooks außer der Wache, deren Matcher Bash trifft (Hooks ohne Befehl als „(typ)“). */
function zweiteBashHooks(settings) {
  const liste = settings && settings.hooks && Array.isArray(settings.hooks.PreToolUse) ? settings.hooks.PreToolUse : [];
  const befehle = [];
  for (const e of liste) {
    if (!e || !trifftBash(e.matcher)) continue;
    for (const h of Array.isArray(e.hooks) ? e.hooks : []) {
      const befehl = h && typeof h.command === 'string' ? h.command : `(${(h && h.type) || 'unbekannt'})`;
      if (!istWache(befehl)) befehle.push(befehl);
    }
  }
  return befehle;
}

/** Begriffe, an denen eine ask-Regel für Push, Merge, Deploy oder Upload zu erkennen ist (wie die Wache sie bewacht). */
const FREIGABE_BEGRIFFE = /push|merge|deploy|ftp|netlify|vercel|wrangler|firebase|rsync|scp|upload/i;

/** ask-Regeln für Bash, die nach dem Einfügen noch Push, Merge oder Deploy betreffen (auch `Bash` ohne Muster und `Bash(*)`). */
function askFuerFreigaben(settings) {
  const ask = settings && settings.permissions && Array.isArray(settings.permissions.ask) ? settings.permissions.ask : [];
  return ask.filter((r) => typeof r === 'string' && /^Bash(\(|$)/.test(r.trim())
    && (/^Bash(\(\s*\*?\s*\))?$/.test(r.trim()) || FREIGABE_BEGRIFFE.test(r)));
}

function fuegeEin(ziel, fragment) {
  const neu = JSON.parse(JSON.stringify(ziel || {}));
  const dazu = [];
  const weg = [];
  for (const [liste, regeln] of Object.entries(fragment.permissions_entfernen || {})) {
    const vorhanden = neu.permissions && neu.permissions[liste];
    if (!Array.isArray(regeln) || !Array.isArray(vorhanden)) continue;
    neu.permissions[liste] = vorhanden.filter((r) => {
      if (!regeln.includes(r)) return true;
      weg.push(`permissions.${liste}: ${r}`);
      return false;
    });
  }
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
  return { neu, dazu, weg };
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
  const { neu, dazu, weg } = fuegeEin(ziel, fragment);
  const zweite = zweiteBashHooks(neu);
  const askRest = askFuerFreigaben(neu);
  if (zweite.length) {
    process.stderr.write(`Warnung: ${zweite.length} weiterer Hook für Bash neben der Deploy-Wache (PreToolUse). Gibt er „ask“ zurück, `
      + 'nützt kein Einmal-Ticket. Bitte erst entfernen oder einen anderen Matcher wählen. Nichts geändert.\n');
  }
  if (askRest.length) {
    process.stderr.write(`Warnung: ${askRest.length} ask-Regel${askRest.length === 1 ? ' betrifft' : 'n betreffen'} nach dem Einfügen noch Push, Merge `
      + 'oder Deploy (permissions.ask der Zieldatei). Ein ask schlägt das allow eines Einmal-Tickets. Bitte prüfen und entfernen, '
      + 'wenn die Wache sie ersetzen soll. Nichts geändert.\n');
  }
  if (zweite.length || askRest.length) return 1;
  if (!dazu.length && !weg.length) { process.stdout.write('Alles schon vorhanden. Nichts zu tun.\n'); return 0; }
  if (dazu.length) process.stdout.write(`${a.schreiben ? 'Füge ein' : 'Würde einfügen'} (${dazu.length}):\n  ${dazu.join('\n  ')}\n`);
  if (weg.length) process.stdout.write(`${a.schreiben ? 'Entferne' : 'Würde entfernen'} (${weg.length}):\n  ${weg.join('\n  ')}\n`);
  if (!a.schreiben) { process.stdout.write('Nur Anzeige. Mit --schreiben wird geändert.\n'); return 0; }
  fs.mkdirSync(path.dirname(zielPfad), { recursive: true });
  if (fs.existsSync(zielPfad)) fs.copyFileSync(zielPfad, `${zielPfad}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  const tmp = `${zielPfad}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(neu, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, zielPfad);
  process.stdout.write('Geschrieben.\n');
  return 0;
}

module.exports = { fuegeEin, zweiteBashHooks, askFuerFreigaben };
if (require.main === module) process.exitCode = haupt(process.argv.slice(2));
