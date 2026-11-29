#!/usr/bin/env node
// Release mit einem Befehl: release <version> [--trocken] [--release-ordner <ordner>] [--mandant <name> …]
//   [--config-ordner <ordner>] [--remote <name>] [--warte-sekunden <n>]
// Auszuführen im Haupt-Checkout auf main. Ablauf:
//   1. Prüfen: auf main, sauberer Stand, Tag frei, `npm test` grün.
//   2. Tag v<version> (annotiert) setzen, main und Tag normal nach origin pushen (nie --force).
//   3. Release-Ordner (Standard ~/.local/lib/agentic-os/release) per fetch/checkout auf den Tag (immer von dessen origin), `npm ci --ignore-scripts`
//      (Server und web), bauen, dort `npm test`.
//   4. Dienste agentic-os@<mandant> neu starten (Mandanten als Parameter, sonst aus `systemctl --user list-units`), dazu laufende
//      agentic-os-vorschau@<mandant> (gleicher Release-Ordner; ohne Rauchprobe).
//   5. Rauchprobe: GET http://127.0.0.1:<port>/auth/status antwortet 200 (Port aus ~/.config/agentic-os/<mandant>.json).
// Schlägt ab dem Checkout etwas fehl, geht der Release-Ordner auf den vorherigen Stand zurück, wird gebaut und neu gestartet;
// der Fehler wird gemeldet (Ausgang 1). Der Tag bleibt stehen (Tags auf dem Remote werden nie gelöscht).
// Nichts verlässt diesen Server außer dem normalen Push. --trocken zeigt nur die Schritte und ändert nichts.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');

class Fehler extends Error {}

const heim = () => process.env.HOME || require('node:os').homedir();
const expandiere = (p) => (p === '~' ? heim() : p.startsWith('~/') ? path.join(heim(), p.slice(2)) : p);

function leseArgumente(argv) {
  const o = { mandanten: [], trocken: false, remote: 'origin', warte: 30 };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const wert = () => { const v = argv[++i]; if (v === undefined || v.startsWith('--')) throw new Fehler(`${a} braucht einen Wert`); return v; };
    if (a === '--trocken') o.trocken = true;
    else if (a === '--release-ordner') o.release = wert();
    else if (a === '--config-ordner') o.config = wert();
    else if (a === '--mandant') o.mandanten.push(wert());
    else if (a === '--remote') o.remote = wert();
    else if (a === '--warte-sekunden') o.warte = Number(wert());
    else if (a === '--hilfe' || a === '-h') o.hilfe = true;
    else if (a.startsWith('--')) throw new Fehler(`Unbekannte Option ${a}`);
    else rest.push(a);
  }
  if (o.hilfe) return o;
  if (rest.length !== 1) throw new Fehler('Aufruf: release <version> (z. B. release 0.5.2) [--trocken]');
  if (!/^\d+\.\d+\.\d+$/.test(rest[0])) throw new Fehler(`Version „${rest[0]}“ hat nicht die Form 1.2.3`);
  if (!Number.isFinite(o.warte) || o.warte < 0) throw new Fehler('--warte-sekunden braucht eine Zahl ab 0');
  for (const m of o.mandanten) if (!/^[a-z0-9][a-z0-9-]*$/.test(m)) throw new Fehler(`Mandant „${m}“ ist kein gültiger Name`);
  if (!/^[A-Za-z0-9._-]+$/.test(o.remote)) throw new Fehler('--remote ungültig');
  o.version = rest[0];
  o.tag = 'v' + rest[0];
  o.release = path.resolve(expandiere(o.release || '~/.local/lib/agentic-os/release'));
  o.config = path.resolve(expandiere(o.config || '~/.config/agentic-os'));
  return o;
}

const melde = (t) => process.stdout.write(t + '\n');

/** Führt ein Programm ohne Shell aus. Ausgabe geht durch; Ergebnis: Ausgangscode. `lesen`: stdout als Text zurück. */
function lauf(befehl, args, { cwd, lesen = false } = {}) {
  const r = spawnSync(befehl, args, { cwd, encoding: 'utf8', stdio: ['ignore', lesen ? 'pipe' : 'inherit', lesen ? 'pipe' : 'inherit'], shell: false });
  if (r.error) return { code: 127, aus: '', fehler: String(r.error.code || r.error.message) };
  return { code: r.status === null ? 1 : r.status, aus: lesen ? r.stdout : '', fehler: lesen ? r.stderr : '' };
}
function muss(befehl, args, opts, was) {
  const r = lauf(befehl, args, opts);
  if (r.code !== 0) throw new Fehler(`${was} fehlgeschlagen (Ausgang ${r.code}${r.fehler ? ': ' + r.fehler.trim().split('\n').pop() : ''})`);
  return r.aus;
}
const git = (ordner, args, lesen = true) => lauf('git', ['-C', ordner, ...args], { lesen });

function mandantenListe(o) {
  if (o.mandanten.length) return o.mandanten;
  const r = lauf('systemctl', ['--user', 'list-units', '--all', '--plain', '--no-legend', 'agentic-os@*'], { lesen: true });
  if (r.code !== 0) throw new Fehler('systemctl --user list-units fehlgeschlagen; Mandanten mit --mandant angeben');
  const namen = [];
  for (const zeile of r.aus.split('\n')) {
    const m = /^\s*agentic-os@([a-z0-9][a-z0-9-]*)\.service\s/.exec(zeile);
    if (m && !namen.includes(m[1])) namen.push(m[1]);
  }
  if (!namen.length) throw new Fehler('Keine Dienste agentic-os@<mandant> gefunden; Mandanten mit --mandant angeben');
  return namen;
}

/** Laufen Vorschau-Dienste (agentic-os-vorschau@<mandant>) aus demselben Release-Ordner, starten sie mit neu (ohne Rauchprobe). */
function vorschauDienste() {
  const r = lauf('systemctl', ['--user', 'list-units', '--plain', '--no-legend', 'agentic-os-vorschau@*'], { lesen: true });
  if (r.code !== 0) return [];
  const namen = [];
  for (const zeile of r.aus.split('\n')) {
    const m = /^\s*(agentic-os-vorschau@[a-z0-9][a-z0-9-]*\.service)\s/.exec(zeile);
    if (m && !namen.includes(m[1])) namen.push(m[1]);
  }
  return namen;
}

function portVon(o, mandant) {
  const datei = path.join(o.config, mandant + '.json');
  let c;
  try { c = JSON.parse(fs.readFileSync(datei, 'utf8')); } catch (err) { throw new Fehler(`Konfiguration für ${mandant} nicht lesbar (${err.code || 'kein JSON'})`); }
  if (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535) throw new Fehler(`Konfiguration für ${mandant} hat keinen gültigen Port`);
  return c.port;
}

function abfrage(port) {
  return new Promise((ok) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/auth/status', timeout: 3000 }, (res) => { res.resume(); ok(res.statusCode); });
    req.on('timeout', () => req.destroy());
    req.on('error', () => ok(0));
  });
}
async function rauchprobe(ziele, warteSek) {
  const ende = Date.now() + warteSek * 1000;
  const offen = new Map(ziele);
  for (;;) {
    for (const [m, port] of [...offen]) if ((await abfrage(port)) === 200) offen.delete(m);
    if (!offen.size) return [];
    if (Date.now() >= ende) return [...offen].map(([m, p]) => `${m} (Port ${p})`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

function bauen(ordner) {
  muss('npm', ['ci', '--ignore-scripts'], { cwd: ordner }, 'npm ci (Server)');
  muss('npm', ['--prefix', 'web', 'ci', '--ignore-scripts'], { cwd: ordner }, 'npm ci (web)');
  muss('npm', ['run', 'build'], { cwd: ordner }, 'npm run build');
}
function aufStand(ordner, remote, ref, istTag) {
  // flacher Release-Ordner bleibt flach; ein voller Klon wird nicht flach gemacht
  const flach = git(ordner, ['rev-parse', '--is-shallow-repository']).aus.trim() === 'true';
  if (istTag) muss('git', ['-C', ordner, 'fetch', ...(flach ? ['--depth', '1'] : []), remote, 'tag', ref], {}, `git fetch ${ref}`);
  muss('git', ['-C', ordner, 'checkout', '--detach', '-q', ref], {}, `git checkout ${ref}`);
}
const neuStarten = (mandanten, weitere) => muss('systemctl', ['--user', 'restart', ...mandanten.map((m) => `agentic-os@${m}.service`), ...weitere], {}, 'systemctl restart');

async function hauptprogramm(argv) {
  const o = leseArgumente(argv);
  if (o.hilfe) { melde('Aufruf: release <version> [--trocken] [--release-ordner <ordner>] [--mandant <name> …] [--config-ordner <ordner>] [--remote <name>] [--warte-sekunden <n>]'); return 0; }

  const wurzel = git(process.cwd(), ['rev-parse', '--show-toplevel']);
  if (wurzel.code !== 0) throw new Fehler('Kein git-Repo hier');
  const repo = wurzel.aus.trim();
  if (!fs.existsSync(path.join(o.release, '.git'))) throw new Fehler(`Release-Ordner ${o.release} ist kein git-Checkout`);
  if (path.resolve(o.release) === path.resolve(repo)) throw new Fehler('Release-Ordner und Arbeits-Repo sind derselbe Ordner');
  const mandanten = mandantenListe(o);
  const ziele = mandanten.map((m) => [m, portVon(o, m)]);
  const weitere = vorschauDienste();
  const vorher = git(o.release, ['describe', '--tags', '--exact-match', 'HEAD']);
  const vorherRef = vorher.code === 0 ? vorher.aus.trim() : git(o.release, ['rev-parse', 'HEAD']).aus.trim();
  if (!vorherRef) throw new Fehler('Stand des Release-Ordners nicht lesbar');

  const schritte = [
    `Prüfen: Zweig main, sauberer Stand, Tag ${o.tag} frei, npm test in ${repo}`,
    `git tag -a ${o.tag}; git push ${o.remote} main ${o.tag}`,
    `Release-Ordner ${o.release}: git fetch --depth 1 origin tag ${o.tag}; git checkout --detach ${o.tag}`,
    'npm ci --ignore-scripts (Server und web), npm run build, npm test',
    `systemctl --user restart ${[...mandanten.map((m) => `agentic-os@${m}.service`), ...weitere].join(' ')}`,
    `Rauchprobe: ${ziele.map(([m, p]) => `${m} → http://127.0.0.1:${p}/auth/status = 200`).join(', ')}`,
    `Bei Fehler ab Checkout: zurück auf ${vorherRef}, bauen, neu starten`,
  ];
  if (o.trocken) { melde(`Trockenlauf release ${o.version} (nichts wird geändert):`); schritte.forEach((s, i) => melde(`  ${i + 1}. ${s}`)); return 0; }

  // 1. Prüfen
  melde(`1/6 Prüfen (${repo})`);
  const zweig = git(repo, ['symbolic-ref', '--short', 'HEAD']).aus.trim();
  if (zweig !== 'main') throw new Fehler(`Nicht auf main (aktuell: ${zweig || 'losgelöst'})`);
  const status = git(repo, ['status', '--porcelain', '--untracked-files=no']);
  if (status.code !== 0 || status.aus.trim()) throw new Fehler('Arbeitsstand nicht sauber (geänderte Dateien unter Versionskontrolle)');
  if (git(repo, ['rev-parse', '-q', '--verify', `refs/tags/${o.tag}`]).code === 0) throw new Fehler(`Tag ${o.tag} gibt es schon`);
  muss('npm', ['test'], { cwd: repo }, 'npm test im Repo');

  // 2. Tag und Push
  melde(`2/6 Tag ${o.tag} und Push nach ${o.remote}`);
  muss('git', ['-C', repo, 'tag', '-a', o.tag, '-m', `Release ${o.version}`], {}, 'git tag');
  try {
    muss('git', ['-C', repo, 'push', o.remote, 'main', `refs/tags/${o.tag}`], {}, 'git push');
  } catch (err) {
    // Nur den eben selbst gesetzten Tag lokal entfernen (nie auf dem Remote), damit ein neuer Lauf möglich ist.
    git(repo, ['tag', '-d', o.tag]);
    throw err;
  }

  // 3.–5. ab hier mit Rückweg
  try {
    melde(`3/6 Release-Ordner auf ${o.tag}`);
    aufStand(o.release, 'origin', o.tag, true);
    melde('4/6 Bauen und testen');
    bauen(o.release);
    muss('npm', ['test'], { cwd: o.release }, 'npm test im Release-Ordner');
    melde(`5/6 Neustart: ${mandanten.join(', ')}`);
    neuStarten(mandanten, weitere);
    melde('6/6 Rauchprobe');
    const fehlt = await rauchprobe(ziele, o.warte);
    if (fehlt.length) throw new Fehler(`Rauchprobe ohne 200: ${fehlt.join(', ')}`);
  } catch (err) {
    melde(`FEHLER: ${err.message}`);
    melde(`Rückweg: Release-Ordner zurück auf ${vorherRef}`);
    try {
      aufStand(o.release, 'origin', vorherRef, false);
      bauen(o.release);
      neuStarten(mandanten, weitere);
      const fehlt = await rauchprobe(ziele, o.warte);
      melde(fehlt.length ? `Rückweg: Rauchprobe ohne 200: ${fehlt.join(', ')}` : `Rückweg fertig: ${vorherRef} läuft wieder.`);
    } catch (err2) {
      melde(`Rückweg FEHLGESCHLAGEN: ${err2.message}. Bitte von Hand prüfen.`);
    }
    throw new Fehler(`Release ${o.version} nicht ausgerollt: ${err.message}`);
  }
  melde(`Release ${o.version} läuft (${mandanten.join(', ')}).`);
  return 0;
}

if (require.main === module) {
  hauptprogramm(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (err) => {
    process.stderr.write((err instanceof Fehler ? err.message : String(err && err.stack || err)) + '\n');
    process.exitCode = 1;
  });
}
module.exports = { leseArgumente };
