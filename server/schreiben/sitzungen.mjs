// Release 0.4.1 (Spike docs/spike-bote-ziel.md, Weg A): Welcher Chat eines Reiters wird geweckt?
// Claude Code führt ein Register der laufenden Sitzungen unter <home>/.claude/sessions/<pid>.json (Felder u. a. pid, sessionId,
// tmux, messagingSocketPath, name, status, statusUpdatedAt, startedAt, procStart, cwd). Im Remote-Control-Reiter teilen sich der
// Grundprozess und jeder in der App geöffnete Chat den tmux-Namen rc-<slug>; eindeutig sind Socket-Pfad und sessionId.
//
// Lesen: nur Dateien „<Ziffern>.json“ direkt in diesem Ordner (nie *.key, nie andere Dateien unter ~/.claude), ohne Verweise
// (O_NOFOLLOW, echte Datei), höchstens 8 KB je Datei und 500 Dateien, nur die nötigen Felder mit Typprüfung; Kaputtes wird
// übersprungen. Ein Eintrag zählt nur, wenn sein Prozess lebt (kill(pid, 0)) und dessen Startzeit (Feld 22 von /proc/<pid>/stat)
// gleich procStart ist – so zählt eine wiederverwendete PID nicht.
// Wahl (waehleZiel): Antwort → der fragende Chat (sessionId des Eintrags), sonst und für Auftrag/Ticket der zuletzt aktive Chat
// des Reiters (neueste Statusänderung, bei Gleichstand neuester Start). Der Grundprozess (der am längsten laufende Chat des Reiters)
// zählt dabei nur, wenn es keinen anderen gibt. Nie: tmux rc-finanzen, gesperrte Namen (festGesperrt), gesperrter Ort.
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
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SESSION_ID = /^[A-Za-z0-9_-]{1,120}$/;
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

/** Startzeit eines laufenden Prozesses (Feld 22 von /proc/<pid>/stat) als Text; beendet (Zombie) oder unlesbar → null. */
function procStart(pid) {
  try {
    const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const f = s.slice(s.lastIndexOf(')') + 2).split(' ');
    if (f[0] === 'Z' || f[0] === 'X') return null;
    return /^[0-9]{1,20}$/.test(f[19] || '') ? f[19] : null;
  } catch { return null; }
}

/** Lebt der Prozess pid, und ist es noch derselbe (Startzeit = start)? */
export function lebt(pid, start) {
  if (!Number.isSafeInteger(pid) || pid <= 1 || pid > 2 ** 31) return false;
  const soll = typeof start === 'number' && Number.isSafeInteger(start) && start >= 0 ? String(start) : start;
  if (typeof soll !== 'string' || !/^[0-9]{1,20}$/.test(soll)) return false;
  try { process.kill(pid, 0); } catch { return false; }
  return procStart(pid) === soll;
}

/** Zeitangabe (ms-Zahl oder ISO-Text) → ms, fehlend → 0, ungültig → undefined. */
function zeit(v) {
  if (v === undefined || v === null) return 0;
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : undefined;
  if (typeof v === 'string' && v.length <= 40) { const t = Date.parse(v); return Number.isFinite(t) ? t : undefined; }
  return undefined;
}
const textOderNull = (v, max) => (v === undefined || v === null ? null : typeof v === 'string' && v.length <= max && !STEUER.test(v) ? v : undefined);

/** Eine Registerdatei lesen (ohne Verweise, echte Datei, Größe begrenzt); Rohobjekt oder null. */
function liesDatei(datei) {
  let fd = null;
  try {
    fd = fs.openSync(datei, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size > MAX_DATEI) return null;
    const roh = JSON.parse(fs.readFileSync(fd, 'utf8'));
    return roh && typeof roh === 'object' && !Array.isArray(roh) ? roh : null;
  } catch { return null; } finally { if (fd !== null) try { fs.closeSync(fd); } catch { /* egal */ } }
}

/** Nur die nötigen Felder, geprüft; sonst null. */
function eintragVon(roh, pidAusName) {
  if (roh.pid !== pidAusName) return null;
  const { sessionId, tmux, messagingSocketPath: sock } = roh;
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId) || !sockGueltig(sock) || typeof tmux !== 'string') return null;
  const t = TMUX.exec(tmux);
  const name = textOderNull(roh.name, 200); const cwd = textOderNull(roh.cwd, 4096); const status = textOderNull(roh.status, 40);
  const statusZeit = zeit(roh.statusUpdatedAt); const startZeit = zeit(roh.startedAt);
  if (!t || name === undefined || cwd === undefined || status === undefined || statusZeit === undefined || startZeit === undefined) return null;
  const ps = roh.procStart;
  if (!(typeof ps === 'string' || (typeof ps === 'number' && Number.isSafeInteger(ps)))) return null;
  return { pid: pidAusName, sessionId, sock, tmux: t[1], name, cwd, status, statusZeit, startZeit, procStart: String(ps) };
}

/**
 * Lebende Einträge des Registers unter <home>/.claude/sessions: [{ pid, sessionId, sock, tmux (nur der Name vor „:“), name, cwd,
 * status, statusZeit, startZeit }]. Fehlender Ordner oder jeder Fehler → weniger Einträge, nie eine Ausnahme.
 * opts.lebt (nur Tests): Prüfung „Prozess lebt“.
 */
export function leseSitzungen(home, { lebt: istLebendig = lebt } = {}) {
  if (typeof home !== 'string' || !path.isAbsolute(home)) return [];
  const ordner = path.join(home, '.claude', 'sessions');
  let namen;
  try { namen = fs.readdirSync(ordner); } catch { return []; }
  const out = [];
  for (const n of namen.filter((x) => DATEI.test(x)).slice(0, MAX_DATEIEN)) {
    const roh = liesDatei(path.join(ordner, n));
    const e = roh && eintragVon(roh, Number(n.slice(0, -5)));
    if (!e || !istLebendig(e.pid, e.procStart)) continue;
    const { procStart: _p, ...rest } = e;
    out.push(rest);
  }
  return out;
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
    && !(typeof s.name === 'string' && festGesperrt(s.name)) && ortOk(s.cwd));
  if (!imReiter.length) return keins;
  if (anlass === 'antwort' && typeof sessionId === 'string' && sessionId) {
    const fragend = imReiter.filter((s) => s.sessionId === sessionId).sort(aktiver);
    if (fragend.length) return { sitzung: fragend[0], ziel: 'fragender' };
  }
  // Grundprozess = der am längsten laufende Chat des Reiters; er zählt nur, wenn es keinen anderen gibt.
  const grund = imReiter.length > 1 ? [...imReiter].sort((a, b) => a.startZeit - b.startZeit || a.pid - b.pid)[0] : null;
  const wahl = imReiter.filter((s) => s !== grund).sort(aktiver);
  return { sitzung: wahl[0], ziel: 'zuletzt_aktiv' };
}
