// Kommandos des Dienstes: Einladung, Prüfung, Start (nur 127.0.0.1) und die systemd-Vorlage.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { REPO, aufraeumen, MUSTER } from './hilfen.mjs';
import { baueHeim, schreibeOberflaeche, starteHindsight, LOGIN, ORIGIN } from './fixture.mjs';
import { pruefeEinladung } from '../server/auth/einladung.mjs';
import { erstelleZustand } from '../server/zustand.mjs';

const CLI = path.join(REPO, 'server/cli.mjs');
let f, hs, datei, port, zustand;

const freierPort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

before(async () => {
  f = baueHeim('cli'); schreibeOberflaeche(f.heim);
  hs = await starteHindsight();
  port = await freierPort();
  zustand = path.join(f.heim, '.local/share/agentic-os/cli');
  datei = path.join(f.heim, '.config/agentic-os/cli.json');
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  fs.writeFileSync(datei, JSON.stringify({
    mandant: 'cli', anzeige_name: 'CLI-Test', home: f.heim, register: '~/hq/cockpit/projekte.json', inbox: '~/hq/inbox', projekte_ordner: '~/projects',
    skills: ['~/.claude/skills', '~/.claude/agents'], hindsight: { url: hs.url, bank: 'testbank' }, sperren: ['~/finanzen', '~/.claude/projects', '~/.claude/.credentials.json', '~/.config'],
    sperrworte: ['finanzen', 'trading', 'ledger'], agenten: [{ id: 'hq', name: 'HQ' }], auth: { rp_id: 'cockpit.test.example', origin: ORIGIN, tailscale_logins: [LOGIN], tailscale_proxy_uid: process.getuid() }, port, web: '~/webdist',
  }), { mode: 0o600 });
});
after(async () => { await hs.stopp(); aufraeumen(f.heim); });

const cli = (args, env = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: f.heim, ...env } });

test('einladung: gibt einen Einmal-Link aus, im Zustand liegt nur der Prüfwert (10 Minuten gültig)', () => {
  const r = cli(['einladung', 'cli']); // Standardort ~/.config/agentic-os/<mandant>.json
  assert.equal(r.status, 0, r.stderr);
  const m = r.stdout.match(/https:\/\/cockpit\.test\.example\/einladung#t=([A-Za-z0-9_-]{43})/);
  assert.ok(m, r.stdout);
  assert.match(r.stdout, /gültig 10 Minuten, nur einmal verwendbar/);
  const z = erstelleZustand(zustand);
  const p = pruefeEinladung(z, m[1]);
  assert.equal(p.ok, true);
  assert.ok(p.ablauf - Date.now() > 9 * 60 * 1000 && p.ablauf - Date.now() <= 10 * 60 * 1000);
  assert.ok(!fs.readFileSync(path.join(zustand, 'einladungen.json'), 'utf8').includes(m[1]), 'Token nicht im Klartext gespeichert');
  assert.equal(fs.statSync(path.join(zustand, 'einladungen.json')).mode & 0o777, 0o600);
  assert.equal(fs.statSync(zustand).mode & 0o777, 0o700);
  assert.equal(pruefeEinladung(z, m[1], () => Date.now() + 11 * 60 * 1000).grund, 'abgelaufen');
});

test('pruefe: liest alle Quellen einmal und nennt nur Zahlen', async () => {
  // nicht blockierend starten: die Hindsight-Attrappe läuft in diesem Testprozess und muss antworten können
  const r = await new Promise((ok) => {
    const k = spawn(process.execPath, [CLI, 'pruefe', '--config', datei], { env: { PATH: process.env.PATH, HOME: f.heim }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    k.stdout.on('data', (d) => { stdout += d; }); k.stderr.on('data', (d) => { stderr += d; });
    k.on('exit', (status) => ok({ status, stdout, stderr }));
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Konfiguration ok: Mandant cli, Port \d+ \(nur 127\.0\.0\.1\)/);
  for (const q of ['Projekt-Register', 'Git', 'Dateien', 'Hindsight', 'Skills', 'Inbox']) assert.match(r.stdout, new RegExp(`ok\\s+${q}`), q);
  assert.match(r.stdout, /Projekte 3 · Inbox 4 \(fehlerhaft 2\)/);
  for (const m of MUSTER) assert.ok(!m.test(r.stdout));
  assert.ok(!/Farbwahl|kalender-a/.test(r.stdout), 'keine Inhalte');
});

test('Fehlbedienung: ohne Befehl, unbekannter Mandant, kaputte Konfiguration', () => {
  assert.equal(cli([]).status, 2);
  assert.equal(cli(['start', 'gibt-es-nicht']).status, 1);
  assert.match(cli(['start', 'gibt-es-nicht']).stderr, /Konfiguration nicht lesbar/);
  assert.equal(cli(['start', '../../etc/passwd']).status, 1);
  const kaputt = path.join(f.heim, 'kaputt.json');
  fs.writeFileSync(kaputt, JSON.stringify({ mandant: 'x', home: f.heim, register: 'r', inbox: 'i', port: 22, auth: {} }));
  const r = cli(['start', '--config', kaputt]);
  assert.equal(r.status, 1); assert.match(r.stderr, /port muss zwischen 1024 und 65535/); assert.match(r.stderr, /auth\.rp_id fehlt/);
  assert.equal(cli(['unsinn', '--config', datei]).status, 2);
});

test('start: Dienst hört ausschließlich auf 127.0.0.1 (Prüfung mit ss), antwortet 401 ohne Sitzung, endet sauber', async () => {
  const kind = spawn(process.execPath, [CLI, 'start', '--config', datei], { env: { PATH: process.env.PATH, HOME: f.heim }, stdio: ['ignore', 'pipe', 'pipe'] });
  let aus = '';
  kind.stdout.on('data', (d) => { aus += d; });
  try {
    for (let i = 0; i < 100 && !aus.includes('"gestartet"'); i++) await new Promise((r) => setTimeout(r, 50));
    assert.match(aus, new RegExp(`"ereignis":"gestartet","adresse":"127\\.0\\.0\\.1:${port}"`));
    const ss = execFileSync('ss', ['-ltnH', `sport = :${port}`], { encoding: 'utf8' }).trim().split('\n');
    assert.equal(ss.length, 1, 'genau ein lauschender Socket');
    assert.match(ss[0], new RegExp(`\\s127\\.0\\.0\\.1:${port}\\s`), 'nicht 0.0.0.0, nicht [::]');
    const r = await fetch(`http://127.0.0.1:${port}/api/kern`, { headers: { 'tailscale-user-login': LOGIN } });
    assert.equal(r.status, 401);
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200);
    for (const zeile of aus.trim().split('\n')) assert.doesNotThrow(() => JSON.parse(zeile), 'Protokoll ist JSON je Zeile');
  } finally {
    kind.kill('SIGTERM');
    await new Promise((r) => kind.on('exit', r));
  }
  await assert.rejects(fetch(`http://127.0.0.1:${port}/`), 'nach dem Ende lauscht nichts mehr');
});

test('systemd-Vorlage: Mandant als %i, Neustart immer, Protokoll im Zustandsordner, kein fester Pfad', () => {
  const u = fs.readFileSync(path.join(REPO, 'systemd/agentic-os@.service'), 'utf8');
  assert.match(u, /^ExecStart=\/usr\/bin\/node %h\/\.local\/lib\/agentic-os\/release\/server\/cli\.mjs start %i$/m); // Release-Ordner, siehe Befund M4
  assert.match(u, /^Restart=always$/m);
  assert.match(u, /^StandardOutput=append:%h\/\.local\/state\/agentic-os\/%i\.log$/m);
  assert.match(u, /^WantedBy=default\.target$/m);
  assert.ok(!/\/home\//.test(u));
});
