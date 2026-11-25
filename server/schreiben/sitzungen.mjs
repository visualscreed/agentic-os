// Release 0.4.1 (Spike docs/spike-bote-ziel.md, Weg A): Welcher Chat eines Reiters wird geweckt?
// Claude Code führt ein Register der laufenden Sitzungen unter <home>/.claude/sessions/<pid>.json (Felder u. a. pid, sessionId,
// tmux, messagingSocketPath, name, status, statusUpdatedAt, startedAt, procStart, cwd). Im Remote-Control-Reiter läuft jeder in der
// App geöffnete Chat als eigener Prozess (Kind von „claude remote-control“, der selbst nicht im Register steht); alle Chats teilen
// sich den tmux-Namen rc-<slug>. Eindeutig sind Socket-Pfad und sessionId.
//
// Lesen: nur Dateien „<Ziffern>.json“ direkt im Ordner sessions (der selbst kein Verweis sein darf; nie *.key, nie andere Dateien
// unter ~/.claude), ohne Verweise (O_NOFOLLOW, echte Datei), höchstens 8 KB je Datei (es werden nie mehr Bytes gelesen) und
// 500 Dateien, nur die nötigen Felder mit Typprüfung; Kaputtes wird übersprungen.
// Ein Eintrag zählt nur mit Herkunft, denn die Registerdateien kann jeder Prozess des Kontos schreiben:
//   - der Prozess lebt (kill(pid, 0)), ist kein Zombie, und seine Startzeit (Feld 22 von /proc/<pid>/stat) ist gleich procStart;
//   - der Socket ist genau /run/user/<eigene uid>/cc-socks/<pid>.sock (pid = Dateiname);
//   - die Elternkette des Prozesses (Feld 4 von /proc/<pid>/stat) führt zu einem tmux-Server (argv[0] „tmux“) mit „-L rc-<slug>“
//     (oder „-S …/rc-<slug>“), und dieser Name ist gleich dem tmux-Namen im Register. Ohne diesen Nachweis fällt der Eintrag weg.
//     Der tmux-Name des Ergebnisses kommt aus /proc, nicht aus der Datei; darauf greift auch die Finanz-Sperre;
//   - kein anderer Eintrag hat denselben Socket oder dieselbe sessionId (sonst fallen alle betroffenen weg).
// Zeiten in der Zukunft gelten als „jetzt“.
// Wahl (waehleZiel): Antwort → der fragende Chat (sessionId des Eintrags), sonst und für Auftrag/Ticket der zuletzt aktive Chat
// des Reiters (neueste Statusänderung, bei Gleichstand neuester Start). Nie: tmux rc-finanzen, gesperrte Namen (festGesperrt),
// Chats ohne Ort oder mit gesperrtem Ort.
// Ref: ListAgents zeigt eine Sitzung als „<name> [<ref>]“ mit ref = sha256("session:" + Socket-Pfad) (6 Hex, bei Kollision länger);
// hinter einem Server-Flag sha256("session:sid:" + sessionId). refKandidaten liefert beide (je 12 Hex); der Hook bote-ziel.cjs
// nimmt nur die eine Zeile, deren Ref Präfix eines Kandidaten ist.
// Nichts davon gelangt ins Protokoll: Der Bote meldet höchstens die Art des Ziels (fragender | zuletzt_aktiv | keins).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { festGesperrt } from '../gemeinsam.mjs';

const DATEI = /^[1-9][0-9]{0,9}\.json$/;
const MAX_DATEI = 8 * 1024;
const MAX_DATEIEN = 500;
const MAX_ORDNEREINTRAEGE = 5000;
const MAX_CMDLINE = 4096;
const MAX_TIEFE = 16;
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SESSION_ID = /^[A-Za-z0-9_-]{1,120}$/;
const TMUX_NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const TMUX = /^([A-Za-z0-9_.-]{1,100})(?::[^\x00-\x1f\x7f]{0,100})?$/;
const STEUER = /[\x00-\x1f\x7f]/;

/** sha256 als Hex, die ersten 12 Zeichen (ListAgents nutzt davon 6, bei Kollision mehr). */
export const refVon = (wert) => crypto.createHash('sha256').update(String(wert)).digest('hex').slice(0, 12);

const sockGueltig = (s) => typeof s === 'string' && s.length <= 300 && path.isAbsolute(s) && s.endsWith('.sock') && !STEUER.test(s);

/** Mögliche Refs eines Chats: [aus dem Socket-Pfad, aus der sessionId]; ungültige Angaben → []. */
export function refKandidaten({ sock, sessionId } = {}) {
  if (!sockGueltig(sock) || typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return [];
  return [refVon(`session:${sock}`), refVon(`session:sid:${sessionId}`)];
}

/** Höchstens `max` Bytes einer Datei lesen (ohne Verweise); Buffer oder null (unlesbar, keine echte Datei, zu groß). */
export function liesBegrenzt(datei, max) {
  let fd = null;
  try {
    fd = fs.openSync(datei, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    if (!fs.fstatSync(fd).isFile()) return null;
    const puffer = Buffer.alloc(max + 1);
    let n = 0;
    for (;;) {
      const r = fs.readSync(fd, puffer, n, puffer.length - n, null);
      if (r === 0) break;
      n += r;
      if (n > max) return null;
    }
    return puffer.subarray(0, n);
  } catch { return null; } finally { if (fd !== null) try { fs.closeSync(fd); } catch { /* egal */ } }
}

/** Felder von /proc/<pid>/stat ab Feld 3 (Zustand), sonst null. f[0] = Zustand, f[1] = Elternprozess, f[19] = Startzeit. */
function statVon(pid) {
  const b = liesBegrenzt(`/proc/${pid}/stat`, 4096);
  if (!b) return null;
  const s = b.toString('utf8');
  const i = s.lastIndexOf(')');
  return i > 0 ? s.slice(i + 2).split(' ') : null;
}

/** Startzeit eines laufenden Prozesses (Feld 22 von /proc/<pid>/stat) als Text; beendet (Zombie) oder unlesbar → null. */
function procStart(pid) {
  const f = statVon(pid);
  if (!f || f[0] === 'Z' || f[0] === 'X') return null;
  return /^[0-9]{1,20}$/.test(f[19] || '') ? f[19] : null;
}

/** Lebt der Prozess pid, und ist es noch derselbe (Startzeit = start)? */
export function lebt(pid, start) {
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid > 2 ** 31) return false;
  const soll = typeof start === 'number' && Number.isSafeInteger(start) && start >= 0 ? String(start) : start;
  if (typeof soll !== 'string' || !/^[0-9]{1,20}$/.test(soll)) return false;
  try { process.kill(pid, 0); } catch { return false; }
  return procStart(pid) === soll;
}

/** tmux-Socket-Name aus der Kommandozeile eines tmux-Prozesses (-L <name>, -L<name>, -S <pfad>), sonst null. */
function tmuxSocketName(argv) {
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    let name = null;
    if (a === '-L') name = argv[i + 1];
    else if (a.startsWith('-L') && a.length > 2) name = a.slice(2);
    else if (a === '-S' && typeof argv[i + 1] === 'string') name = path.basename(argv[i + 1]);
    if (name !== null) return typeof name === 'string' && TMUX_NAME.test(name) ? name : null;
  }
  return null;
}

/**
 * Herkunft eines Prozesses: Name des tmux-Servers, unter dem er läuft (erster Vorfahr mit argv[0] „tmux“), sonst null.
 * Liest nur /proc/<pid>/stat (Elternprozess) und /proc/<vorfahr>/cmdline (höchstens 4 KB), nie die Umgebung.
 */
export function tmuxHerkunft(pid) {
  let p = pid;
  for (let i = 0; i < MAX_TIEFE; i++) {
    const f = statVon(p);
    const eltern = f ? Number(f[1]) : NaN;
    if (!Number.isSafeInteger(eltern) || eltern <= 1) return null;
    const roh = liesBegrenzt(`/proc/${eltern}/cmdline`, MAX_CMDLINE);
    if (!roh) return null;
    const argv = roh.toString('utf8').split('\0');
    if (argv.length && argv[argv.length - 1] === '') argv.pop();
    if (argv.length && path.basename(argv[0]) === 'tmux') return tmuxSocketName(argv);
    p = eltern;
  }
  return null;
}

/** Zeitangabe (ms-Zahl oder ISO-Text) → ms, höchstens `jetzt`; fehlend → 0, ungültig → undefined. */
function zeit(v, jetzt) {
  if (v === undefined || v === null) return 0;
  let t;
  if (typeof v === 'number') t = Number.isFinite(v) && v >= 0 ? v : undefined;
  else if (typeof v === 'string' && v.length <= 40) { t = Date.parse(v); if (!Number.isFinite(t)) t = undefined; }
  return t === undefined ? undefined : Math.min(t, jetzt);
}
const textOderNull = (v, max) => (v === undefined || v === null ? null : typeof v === 'string' && v.length <= max && !STEUER.test(v) ? v : undefined);

/** Eine Registerdatei lesen (begrenzt); Rohobjekt oder null. */
function liesDatei(datei) {
  const b = liesBegrenzt(datei, MAX_DATEI);
  if (!b) return null;
  try {
    const roh = JSON.parse(b.toString('utf8'));
    return roh && typeof roh === 'object' && !Array.isArray(roh) ? roh : null;
  } catch { return null; }
}

/** Nur die nötigen Felder, geprüft; sonst null. `sockSoll`: der einzig zulässige Socket-Pfad für diese PID. */
function eintragVon(roh, pidAusName, sockSoll, jetzt) {
  if (roh.pid !== pidAusName) return null;
  const { sessionId, tmux, messagingSocketPath: sock, cwd } = roh;
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId) || sock !== sockSoll || typeof tmux !== 'string') return null;
  if (typeof cwd !== 'string' || !cwd || cwd.length > 4096 || STEUER.test(cwd) || !path.isAbsolute(cwd)) return null;
  const t = TMUX.exec(tmux);
  const name = textOderNull(roh.name, 200); const status = textOderNull(roh.status, 40);
  const statusZeit = zeit(roh.statusUpdatedAt, jetzt); const startZeit = zeit(roh.startedAt, jetzt);
  if (!t || name === undefined || status === undefined || statusZeit === undefined || startZeit === undefined) return null;
  const ps = roh.procStart;
  if (!(typeof ps === 'string' || (typeof ps === 'number' && Number.isSafeInteger(ps)))) return null;
  return { pid: pidAusName, sessionId, sock, tmux: t[1], name, cwd, status, statusZeit, startZeit, procStart: String(ps) };
}

/** Bis zu MAX_DATEIEN Registerdateien im Ordner (der kein Verweis sein darf); Fehler → []. */
function registerDateien(ordner) {
  let dir = null;
  const out = [];
  try {
    if (!fs.lstatSync(ordner).isDirectory()) return [];
    dir = fs.opendirSync(ordner);
    for (let i = 0; i < MAX_ORDNEREINTRAEGE && out.length < MAX_DATEIEN; i++) {
      const d = dir.readSync();
      if (!d) break;
      if (DATEI.test(d.name)) out.push(d.name);
    }
  } catch { return out; } finally { if (dir) try { dir.closeSync(); } catch { /* egal */ } }
  return out;
}

/**
 * Lebende Einträge mit Herkunft unter <home>/.claude/sessions: [{ pid, sessionId, sock, tmux (Name aus /proc), name, cwd,
 * status, statusZeit, startZeit }]. Fehlender Ordner oder jeder Fehler → weniger Einträge, nie eine Ausnahme.
 * opts (nur Tests): lebt(pid, procStart), herkunft(pid) → tmux-Name | null, jetzt() → ms, uid.
 */
export function leseSitzungen(home, { lebt: istLebendig = lebt, herkunft = tmuxHerkunft, jetzt = () => Date.now(), uid = process.getuid() } = {}) {
  if (typeof home !== 'string' || !path.isAbsolute(home)) return [];
  const ordner = path.join(home, '.claude', 'sessions');
  const jetztMs = jetzt();
  const gueltig = [];
  for (const n of registerDateien(ordner)) {
    const pid = Number(n.slice(0, -5));
    const roh = liesDatei(path.join(ordner, n));
    const e = roh && eintragVon(roh, pid, `/run/user/${uid}/cc-socks/${pid}.sock`, jetztMs);
    if (!e || !istLebendig(e.pid, e.procStart)) continue;
    const echt = herkunft(e.pid);
    if (typeof echt !== 'string' || echt !== e.tmux) continue;
    const { procStart: _p, ...rest } = e;
    gueltig.push({ ...rest, tmux: echt });
  }
  // Doppelte Sockets oder sessionIds: alle betroffenen Einträge verwerfen.
  const zaehle = (feld) => gueltig.reduce((m, e) => m.set(e[feld], (m.get(e[feld]) || 0) + 1), new Map());
  const socks = zaehle('sock'); const ids = zaehle('sessionId');
  return gueltig.filter((e) => socks.get(e.sock) === 1 && ids.get(e.sessionId) === 1);
}

/** Neueste Statusänderung zuerst, bei Gleichstand neuester Start, dann höhere PID. */
const aktiver = (a, b) => b.statusZeit - a.statusZeit || b.startZeit - a.startZeit || b.pid - a.pid;

/**
 * Wahl des Chats im Reiter rc-<slug>. opts: { slug, anlass, sessionId (fragender Chat, nur bei Antwort), ortOk(cwd) → bool }.
 * Liefert { sitzung, ziel: 'fragender' | 'zuletzt_aktiv' } oder { sitzung: null, ziel: 'keins' }.
 */
export function waehleZiel(sitzungen, { slug, anlass, sessionId = null, ortOk = () => true } = {}) {
  const keins = { sitzung: null, ziel: 'keins' };
  if (typeof slug !== 'string' || !SLUG.test(slug) || festGesperrt(slug) || festGesperrt(`rc-${slug}`) || !Array.isArray(sitzungen)) return keins;
  const tmux = `rc-${slug}`;
  const imReiter = sitzungen.filter((s) => s && s.tmux === tmux && !festGesperrt(s.tmux)
    && !(typeof s.name === 'string' && festGesperrt(s.name)) && typeof s.cwd === 'string' && s.cwd && ortOk(s.cwd));
  if (!imReiter.length) return keins;
  if (anlass === 'antwort' && typeof sessionId === 'string' && sessionId) {
    const fragend = imReiter.filter((s) => s.sessionId === sessionId).sort(aktiver);
    if (fragend.length) return { sitzung: fragend[0], ziel: 'fragender' };
  }
  return { sitzung: [...imReiter].sort(aktiver)[0], ziel: 'zuletzt_aktiv' };
}
