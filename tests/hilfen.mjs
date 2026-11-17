// Gemeinsame Hilfen für die Tests: Test-Home unter .tmp/ im Repo (nie im System-Temp, nie in fremden Ordnern).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';

export const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const WERKZEUG = path.join(REPO, 'werkzeuge', 'cockpit-inbox.cjs');
const TMP = path.join(REPO, '.tmp');

export function neuesHeim(name = 'heim') {
  fs.mkdirSync(TMP, { recursive: true });
  const heim = fs.mkdtempSync(path.join(TMP, `${name}-`));
  return fs.realpathSync(heim);
}
export const aufraeumen = (ordner) => { if (ordner && ordner.startsWith(TMP + path.sep)) fs.rmSync(ordner, { recursive: true, force: true }); };

export function schreibe(datei, inhalt, mtime) {
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  fs.writeFileSync(datei, inhalt);
  if (mtime) { const t = new Date(mtime); fs.utimesSync(datei, t, t); }
  return datei;
}

export function git(ordner, args, env = {}) {
  return execFileSync('git', ['-C', ordner, '-c', 'user.name=tester', '-c', 'user.email=tester@example.invalid', '-c', 'commit.gpgsign=false', ...args], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...env },
  });
}
export function commit(ordner, text, zeit, autor = 'coder') {
  const env = zeit ? { GIT_AUTHOR_DATE: zeit, GIT_COMMITTER_DATE: zeit } : {};
  git(ordner, ['add', '-A']);
  git(ordner, ['-c', `user.name=${autor}`, 'commit', '-q', '--allow-empty', '-m', text], env);
}

/** Kleines PNG (1×1) als Testbild. */
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/** Legt ein HQ mit Register und Inbox in einem Test-Home an. */
export function neuesHq(heim, extra = {}) {
  const hq = path.join(heim, 'hq');
  fs.mkdirSync(path.join(hq, 'inbox'), { recursive: true });
  fs.mkdirSync(path.join(hq, 'cockpit'), { recursive: true });
  const register = {
    schema: 'cockpit.projekte/1',
    projekte: [
      { slug: 'alpha', name: 'ALPHA', status: 'aktiv', repo: '~/projects/alpha', worktrees: true, artefakt_ordner: ['design', 'docs'], research_stichworte: ['alpha'], hindsight_stand: 'stand:alpha', angelegt: '2026-01-10' },
      { slug: 'beta', name: 'Beta Tours', status: 'pausiert', repo: '~/projects/beta', artefakt_ordner: ['design'], research_stichworte: ['beta'], hindsight_stand: 'stand:beta', angelegt: '2026-01-10' },
      { slug: 'gamma', name: 'Gamma', status: 'aktiv', repo: null, artefakt_ordner: [], research_stichworte: ['gamma'], hindsight_stand: 'stand:gamma', angelegt: '2026-01-10' },
    ],
    research_ordner: '~/research',
    weitere_ordner: [{ pfad: '~/ideen', projekt: 'gamma' }],
    sperr_ordner: ['~/finanzen'],
    sperr_worte: ['finanzen', 'trading', 'ledger'],
    nutzer: 'inhaber',
    ...extra,
  };
  fs.writeFileSync(path.join(hq, 'cockpit', 'projekte.json'), JSON.stringify(register, null, 2));
  return { hq, inbox: path.join(hq, 'inbox'), register: path.join(hq, 'cockpit', 'projekte.json') };
}

/** Ruft das Kommando cockpit-inbox in einem Test-Home auf. `opts.eingabe` geht als stdin an das Kommando. */
export function inboxKommando(heim, args, opts = {}) {
  const r = spawnSync(process.execPath, [WERKZEUG, ...args], {
    encoding: 'utf8', cwd: opts.cwd || heim, ...(opts.eingabe !== undefined ? { input: opts.eingabe } : {}),
    env: { PATH: process.env.PATH, HOME: heim, COCKPIT_HQ: path.join(heim, 'hq'), ...(opts.env || {}) },
  });
  return { code: r.status, aus: r.stdout.trim(), fehler: r.stderr.trim() };
}

/** Liest einen Inbox-Eintrag aus `~/hq/inbox/<id>.json` des Test-Homes. */
export const liesEintrag = (heim, id) => JSON.parse(fs.readFileSync(path.join(heim, 'hq', 'inbox', id + '.json'), 'utf8'));

export const zufall = (n = 8) => crypto.randomBytes(n).toString('hex');
/** Baut Test-Geheimnisse erst zur Laufzeit zusammen, damit im Repo selbst kein Muster steht. */
export const GEHEIM = {
  anthropic: ['sk', 'ant', 'api03', 'TESTTESTTESTTESTTEST1234'].join('-'),
  github: 'gh' + 'p_' + 'TESTTESTTESTTESTTESTTEST1234567890ab',
  schluessel: '-----BEGIN ' + 'PRIVATE KEY-----\nMIIEvTESTTESTTEST\n-----END ' + 'PRIVATE KEY-----',
  passwort: 'pass' + 'word=' + 'SuperGeheim123',
};
export const MUSTER = [/sk-ant-/, /ghp_/, /BEGIN [A-Z ]*PRIVATE KEY/, /password=/i];

// ───── Register der laufenden Claude-Sitzungen (<heim>/.claude/sessions/<pid>.json) für den Boten (0.4.1) ─────

/** Feld 22 von /proc/<pid>/stat (Startzeit des Prozesses), wie es Claude Code als procStart ins Register schreibt. */
export function procStartVon(pid) {
  const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
  return s.slice(s.lastIndexOf(')') + 2).split(' ')[19];
}

const warteSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Kind-PIDs eines Prozesses (/proc/<pid>/task/<pid>/children). */
const kinderVon = (pid) => { try { return fs.readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(/\s+/).filter(Boolean).map(Number); } catch { return []; } };

/**
 * Kleiner Hilfsprozess, der bis zum Beenden lebt (steht für einen Chat-Prozess). Beenden nur über seine PID.
 * Mit `tmux: 'rc-<slug>'` läuft er unter einem Elternprozess, dessen Kommandozeile wie ein tmux-Server aussieht
 * (argv[0] „tmux“, dazu „-L rc-<slug>“) – so wie ein App-Chat im Reiter (Chat → claude remote-control → bash → tmux -L rc-<slug>).
 * `zwischen`: Zahl zusätzlicher Zwischenprozesse (wie claude remote-control und bash).
 */
export function hilfsProzess({ tmux = null, zwischen = 0 } = {}) {
  if (!tmux) {
    const k = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' });
    return { pid: k.pid, procStart: procStartVon(k.pid), beende: () => { try { process.kill(k.pid); } catch { /* schon weg */ } } };
  }
  // Jede Stufe startet die nächste und lebt weiter; die letzte ist der „Chat“.
  const stufe = (n) => (n <= 0 ? 'setInterval(() => {}, 1e9)'
    : `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(stufe(n - 1))}], { stdio: 'ignore' }); setInterval(() => {}, 1e9)`);
  const w = spawn(process.execPath, ['-e', stufe(zwischen + 1), '--', '-L', tmux], { argv0: 'tmux', stdio: 'ignore' });
  const kette = [w.pid];
  for (let i = 0; i < zwischen + 1; i++) {
    let k = [];
    for (let t = 0; t < 300 && !k.length; t++) { k = kinderVon(kette[kette.length - 1]); if (!k.length) warteSync(10); }
    if (!k.length) throw new Error('Hilfsprozess: Kind nicht gefunden');
    kette.push(k[0]);
  }
  const pid = kette[kette.length - 1];
  return {
    pid, procStart: procStartVon(pid), tmuxPid: w.pid,
    beende: () => { for (const p of [...kette].reverse()) { try { process.kill(p); } catch { /* schon weg */ } } },
  };
}

const SESSIONS = (heim) => path.join(heim, '.claude', 'sessions');

/**
 * Schreibt einen Registereintrag wie Claude Code 2.1.311 (Felder laut Spike B2) und daneben eine <pid>.<hash>.key-Datei,
 * die der Server nie öffnen darf. `p`: { pid, procStart, slug | tmux, name, sessionId, status, statusUpdatedAt, startedAt, cwd, sock }.
 * Liefert den Eintrag samt Socket-Pfad.
 */
export function registerEintrag(heim, p) {
  fs.mkdirSync(SESSIONS(heim), { recursive: true });
  const sock = p.sock || `/run/user/${process.getuid()}/cc-socks/${p.pid}.sock`;
  const e = {
    pid: p.pid, sessionId: p.sessionId || crypto.randomUUID(), cwd: p.cwd || heim, startedAt: p.startedAt ?? Date.now() - 3600000,
    procStart: p.procStart, version: '2.1.311', kind: 'interactive', entrypoint: 'sdk-cli', pidDomain: 'host',
    tmux: p.tmux || `rc-${p.slug}:@0.%0`, messagingSocketPath: sock, name: p.name || `chat-${p.pid}`, nameSource: 'auto', nameSince: Date.now(),
    bridgeSessionId: 'cse_' + zufall(6), updatedAt: Date.now(), status: p.status || 'idle', statusUpdatedAt: p.statusUpdatedAt ?? Date.now() - 60000,
    ...(p.extra || {}),
  };
  fs.writeFileSync(path.join(SESSIONS(heim), `${p.pid}.json`), JSON.stringify(e));
  fs.writeFileSync(path.join(SESSIONS(heim), `${p.pid}.${zufall(8)}.key`), 'nie-lesen', { mode: 0o600 });
  return e;
}
/** Entfernt den Registereintrag einer PID (Chat beendet). */
export const registerWeg = (heim, pid) => fs.rmSync(path.join(SESSIONS(heim), `${pid}.json`), { force: true });
