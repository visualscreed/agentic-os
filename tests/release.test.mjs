// P1 Release mit einem Befehl (werkzeuge/release.cjs). Läuft nur im Test-Home: eigenes Repo mit nacktem origin, eigener
// Release-Ordner, falsches npm und falsches systemctl (tests/daten/falsches-*.mjs), ein kleiner HTTP-Dienst als „Mandant“.
// Nie gegen die laufenden Dienste.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { REPO, neuesHeim, aufraeumen, git, commit } from './hilfen.mjs';

const SKRIPT = path.join(REPO, 'werkzeuge', 'release.cjs');
let heim; let dienst; let antwort;
const bin = (...t) => path.join(heim, 'bin', ...t);
const repo = () => path.join(heim, 'projects', 'alpha');
const rel = () => path.join(heim, 'release');

function attrappe(name, ziel) {
  const quelle = fs.readFileSync(path.join(REPO, 'tests/daten', name), 'utf8').split('\n');
  quelle[0] = `#!${process.execPath}`;
  fs.writeFileSync(bin(ziel), quelle.join('\n'), { mode: 0o700 });
}
const protokoll = (datei) => { try { return fs.readFileSync(bin(datei), 'utf8').trim().split('\n').filter(Boolean).map((z) => JSON.parse(z)); } catch { return []; } };
const stand = (ordner) => git(ordner, ['describe', '--tags', '--always']).trim();

beforeEach(async () => {
  heim = neuesHeim('release');
  fs.mkdirSync(bin(), { recursive: true });
  attrappe('falsches-npm.mjs', 'npm');
  attrappe('falsches-systemctl.mjs', 'systemctl');
  fs.writeFileSync(bin('einheiten.txt'), 'agentic-os@alpha.service loaded active running Agentic OS Cockpit (alpha)\nagentic-os-vorschau@alpha.service loaded active running Vorschau\n');
  // nacktes origin, Repo auf main mit Tag v0.1.0, Release-Ordner als flacher Klon auf v0.1.0
  const nackt = path.join(heim, 'origin.git');
  fs.mkdirSync(nackt);
  git(nackt, ['init', '-q', '--bare', '-b', 'main']);
  fs.mkdirSync(repo(), { recursive: true });
  git(repo(), ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(repo(), 'a.txt'), 'eins\n');
  commit(repo(), 'Start');
  git(repo(), ['tag', '-a', 'v0.1.0', '-m', 'Release 0.1.0']);
  fs.writeFileSync(path.join(repo(), 'a.txt'), 'zwei\n');
  commit(repo(), 'Weiter');
  git(repo(), ['remote', 'add', 'origin', nackt]);
  git(repo(), ['push', '-q', 'origin', 'main', 'v0.1.0']);
  git(heim, ['clone', '-q', '--depth', '1', '--branch', 'v0.1.0', 'file://' + repo(), rel()]);
  // Mandant „alpha“: kleiner Dienst auf einem freien Port
  antwort = 200;
  dienst = http.createServer((q, r) => { r.writeHead(q.url === '/auth/status' ? antwort : 404); r.end('{}'); });
  await new Promise((ok) => dienst.listen(0, '127.0.0.1', ok));
  const cfg = path.join(heim, '.config', 'agentic-os');
  fs.mkdirSync(cfg, { recursive: true });
  fs.writeFileSync(path.join(cfg, 'alpha.json'), JSON.stringify({ mandant: 'alpha', port: dienst.address().port }));
});
afterEach(async () => { await new Promise((ok) => dienst.close(ok)); aufraeumen(heim); });

/** Startet das Skript ohne Blockieren (der Test-Dienst muss währenddessen antworten). */
function release(args, cwd = repo()) {
  return new Promise((ok) => {
    const k = spawn(process.execPath, [SKRIPT, ...args], {
      cwd,
      env: {
        PATH: [bin(), path.dirname(process.execPath), '/usr/bin', '/bin'].join(':'), HOME: heim,
        GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'tester', GIT_AUTHOR_EMAIL: 'tester@example.invalid', GIT_COMMITTER_NAME: 'tester', GIT_COMMITTER_EMAIL: 'tester@example.invalid',
      },
    });
    let aus = ''; let fehler = '';
    k.stdout.on('data', (d) => { aus += d; });
    k.stderr.on('data', (d) => { fehler += d; });
    k.on('close', (code) => ok({ code, aus, fehler }));
  });
}
const standard = ['--release-ordner', '~/release', '--warte-sekunden', '1'];
const tagImOrigin = (tag) => git(path.join(heim, 'origin.git'), ['tag', '--list', tag]).trim() === tag;

test('Release: Tag, Push, Release-Ordner auf dem Tag, gebaut und getestet, Dienst neu gestartet, Rauchprobe 200', async () => {
  const r = await release(['0.2.0', ...standard]);
  assert.equal(r.code, 0, r.aus + r.fehler);
  assert.match(r.aus, /Release 0\.2\.0 läuft \(alpha\)/);
  assert.equal(stand(rel()), 'v0.2.0');
  assert.ok(tagImOrigin('v0.2.0'), 'Tag im origin');
  assert.equal(git(repo(), ['cat-file', '-t', 'v0.2.0']).trim(), 'tag', 'annotierter Tag');
  const npm = protokoll('npm.jsonl').map((x) => [x.cwd === repo() ? 'repo' : x.cwd === rel() ? 'rel' : x.cwd, x.args.join(' '), x.cwd === rel() ? x.stand : '-']);
  assert.deepEqual(npm, [
    ['repo', 'test', '-'],
    ['rel', 'ci --ignore-scripts', 'v0.2.0'],
    ['rel', '--prefix web ci --ignore-scripts', 'v0.2.0'],
    ['rel', 'run build', 'v0.2.0'],
    ['rel', 'test', 'v0.2.0'],
  ]);
  const sc = protokoll('systemctl.jsonl').map((x) => x.args.join(' '));
  assert.deepEqual(sc, [
    '--user list-units --all --plain --no-legend agentic-os@*', '--user list-units --plain --no-legend agentic-os-vorschau@*',
    '--user restart agentic-os@alpha.service agentic-os-vorschau@alpha.service',
  ]);
  assert.equal(git(rel(), ['rev-parse', '--is-shallow-repository']).trim(), 'true', 'flacher Release-Ordner bleibt flach');
});

test('Release --trocken: zeigt die Schritte, ändert nichts', async () => {
  const r = await release(['0.2.0', '--trocken', ...standard]);
  assert.equal(r.code, 0, r.fehler);
  assert.match(r.aus, /Trockenlauf release 0\.2\.0/);
  assert.match(r.aus, /systemctl --user restart agentic-os@alpha\.service/);
  assert.match(r.aus, /zurück auf v0\.1\.0/);
  assert.equal(git(repo(), ['tag', '--list', 'v0.2.0']).trim(), '');
  assert.equal(stand(rel()), 'v0.1.0');
  assert.deepEqual(protokoll('npm.jsonl'), []);
  assert.ok(!protokoll('systemctl.jsonl').some((x) => x.args.includes('restart')));
});

test('Release bricht vor Tag und Push ab: nicht auf main, unsauberer Stand, Tag vorhanden, Tests rot, falsche Version', async () => {
  git(repo(), ['checkout', '-q', '-b', 'feat/x']);
  let r = await release(['0.2.0', ...standard]);
  assert.equal(r.code, 1); assert.match(r.fehler, /Nicht auf main/);
  git(repo(), ['checkout', '-q', 'main']);
  fs.writeFileSync(path.join(repo(), 'a.txt'), 'schmutzig\n');
  r = await release(['0.2.0', ...standard]);
  assert.equal(r.code, 1); assert.match(r.fehler, /nicht sauber/);
  git(repo(), ['checkout', '-q', '--', 'a.txt']);
  r = await release(['0.1.0', ...standard]);
  assert.equal(r.code, 1); assert.match(r.fehler, /Tag v0\.1\.0 gibt es schon/);
  fs.writeFileSync(bin('npm-fehler.json'), JSON.stringify([{ befehl: 'test', ordner: repo() }]));
  r = await release(['0.2.0', ...standard]);
  assert.equal(r.code, 1); assert.match(r.fehler, /npm test im Repo fehlgeschlagen/);
  r = await release(['0.2', ...standard]);
  assert.equal(r.code, 1); assert.match(r.fehler, /Form 1\.2\.3/);
  assert.equal(git(repo(), ['tag', '--list', 'v0.2.0']).trim(), '');
  assert.ok(!tagImOrigin('v0.2.0'));
  assert.equal(stand(rel()), 'v0.1.0');
  assert.ok(!protokoll('systemctl.jsonl').some((x) => x.args.includes('restart')));
});

test('Release: Tests im Release-Ordner rot → zurück auf den vorherigen Tag, gebaut, neu gestartet, Fehler gemeldet', async () => {
  fs.writeFileSync(bin('npm-fehler.json'), JSON.stringify([{ befehl: 'test', ordner: rel() }]));
  const r = await release(['0.2.0', ...standard]);
  assert.equal(r.code, 1);
  assert.match(r.fehler, /Release 0\.2\.0 nicht ausgerollt: npm test im Release-Ordner fehlgeschlagen/);
  assert.match(r.aus, /Rückweg fertig: v0\.1\.0 läuft wieder/);
  assert.equal(stand(rel()), 'v0.1.0');
  const zurueck = protokoll('npm.jsonl').filter((x) => x.cwd === rel()).slice(-3).map((x) => [x.args.join(' '), x.stand]);
  assert.deepEqual(zurueck, [['ci --ignore-scripts', 'v0.1.0'], ['--prefix web ci --ignore-scripts', 'v0.1.0'], ['run build', 'v0.1.0']]);
  assert.deepEqual(protokoll('systemctl.jsonl').filter((x) => x.args.includes('restart')).length, 1);
});

test('Release: Rauchprobe ohne 200 → Rückweg; Neustart schlägt fehl → Rückweg wird als fehlgeschlagen gemeldet', async () => {
  antwort = 500;
  let r = await release(['0.2.0', '--mandant', 'alpha', ...standard]);
  assert.equal(r.code, 1);
  assert.match(r.fehler, /Rauchprobe ohne 200: alpha \(Port \d+\)/);
  assert.equal(stand(rel()), 'v0.1.0');
  assert.equal(protokoll('systemctl.jsonl').filter((x) => x.args.includes('restart')).length, 2);
  assert.ok(!protokoll('systemctl.jsonl').some((x) => x.args.includes('agentic-os@*')), '--mandant ersetzt die Liste');

  antwort = 200;
  fs.writeFileSync(bin('systemctl-fehler.txt'), '');
  r = await release(['0.3.0', ...standard]);
  assert.equal(r.code, 1);
  assert.match(r.fehler, /systemctl restart fehlgeschlagen/);
  assert.match(r.aus, /Rückweg FEHLGESCHLAGEN/);
  assert.equal(stand(rel()), 'v0.1.0');
});

test('Release: ohne Dienste und ohne lesbare Mandanten-Konfiguration kein Start', async () => {
  fs.writeFileSync(bin('einheiten.txt'), '');
  let r = await release(['0.2.0', ...standard]);
  assert.equal(r.code, 1); assert.match(r.fehler, /Keine Dienste agentic-os@/);
  r = await release(['0.2.0', '--mandant', 'beta', ...standard]);
  assert.equal(r.code, 1); assert.match(r.fehler, /Konfiguration für beta nicht lesbar/);
  r = await release(['0.2.0', '--mandant', '../x', ...standard]);
  assert.equal(r.code, 1); assert.match(r.fehler, /kein gültiger Name/);
  assert.deepEqual(protokoll('npm.jsonl'), []);
});

test('Release: Push schlägt fehl → der eben gesetzte Tag wird lokal entfernt, Release-Ordner unverändert', async () => {
  git(repo(), ['remote', 'set-url', 'origin', path.join(heim, 'gibt-es-nicht.git')]);
  const r = await release(['0.2.0', ...standard]);
  assert.equal(r.code, 1); assert.match(r.fehler, /git push fehlgeschlagen/);
  assert.equal(git(repo(), ['tag', '--list', 'v0.2.0']).trim(), '');
  assert.equal(stand(rel()), 'v0.1.0');
  assert.ok(!protokoll('systemctl.jsonl').some((x) => x.args.includes('restart')));
});
