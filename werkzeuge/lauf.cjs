#!/usr/bin/env node
'use strict';
/*
 * Laufmarken (Plan docs/plaene/2026-11-24-arbeitet-gerade.md, Q2; Release 0.5.0): Das HQ oder ein Reiter meldet, dass ein Subagent
 * gerade an einem Projekt arbeitet. Das Cockpit zeigt daraus „in Arbeit“ (server/laeufe.mjs prüft die Herkunft).
 *
 *   lauf start --projekt <slug|hq> --rolle <designer|researcher|coder|librarian|sonstiges>   → druckt die Kennung
 *   lauf ende <kennung>
 *
 * Ablage: <hq>/laeufe/<kennung>.json (Ordner 700, Datei 600, höchstens 2 KB). Inhalt nur projekt, rolle, start, ende, pid und
 * procStart der aufrufenden Claude-Sitzung; nie Auftragstext, Ort, Chat-Name oder Sitzungs-ID.
 *
 * Welche Sitzung ruft? Das Werkzeug läuft als Nachfahr des Claude-Prozesses (Bash-Werkzeug: claude → bash → node lauf.cjs; Hook:
 * claude → sh → node). Es geht die Elternkette hoch (höchstens 16 Stufen) und nimmt den ersten Vorfahr, für den Claude Code eine
 * Registerdatei <HOME>/.claude/sessions/<pid>.json führt, deren pid und procStart zur echten Startzeit aus /proc passen. Begründung:
 * Genau dieser Prozess steht im Sitzungsregister, das der Server mit Herkunftsprüfung liest (tmux-Name aus /proc, Ort, Doppel);
 * die Marke erbt damit dessen Nachweis. Umgebungsvariablen (CLAUDE_CODE_SESSION_ID u. a.) wären fälschbar und nennen keine PID.
 * Ohne passenden Vorfahr schreibt das Werkzeug nichts (Ausgang 3).
 *
 * Aufräumen: Beim Start werden eigene Marken (Namensmuster) gelöscht, die älter als 24 Stunden sind.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const ROLLEN = Object.freeze(['designer', 'researcher', 'coder', 'librarian', 'sonstiges']);
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const KENNUNG = /^[0-9]{8}-[0-9]{6}_[a-z0-9][a-z0-9-]{0,39}_(designer|researcher|coder|librarian|sonstiges)_[0-9a-f]{6}$/;
const DATEI = new RegExp(`^${KENNUNG.source.slice(1, -1)}\\.json$`);
const MAX_BYTES = 2048;
const MAX_TIEFE = 16;
const MAX_DATEIEN = 500;
const AUFRAEUMEN_MS = 24 * 3600 * 1000;

class Abbruch extends Error { constructor(text, code = 1) { super(text); this.code = code; } }

const heim = () => process.env.HOME || os.homedir();

/** Regeln des Inbox-Werkzeugs (Sperren, Register-Ort) liegen daneben (installiert: <hq>/tools/cockpit-inbox.cjs). */
const regeln = () => require(path.join(__dirname, 'cockpit-inbox.cjs'));

/** Ordner der Marken: <hq>/laeufe; <hq> wie beim Inbox-Werkzeug (COCKPIT_HQ oder zwei Ebenen über dem Werkzeug). */
function ordner() {
  return path.join(regeln().orte().hq, 'laeufe');
}

/** Höchstens `max` Bytes einer echten Datei (ohne Verweise); Buffer oder null. */
function liesBegrenzt(datei, max) {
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

/** [Zustand, Elternprozess, Startzeit] aus /proc/<pid>/stat oder null. */
function statVon(pid) {
  const b = liesBegrenzt(`/proc/${pid}/stat`, 4096);
  if (!b) return null;
  const s = b.toString('utf8');
  const i = s.lastIndexOf(')');
  if (i < 0) return null;
  const f = s.slice(i + 2).split(' ');
  return { zustand: f[0], eltern: Number(f[1]), start: /^[0-9]{1,20}$/.test(f[19] || '') ? f[19] : null };
}

/**
 * Die aufrufende Claude-Sitzung: erster Vorfahr ab `abPid` mit passender Registerdatei. { pid, procStart } oder null.
 * `home`: Ordner mit .claude/sessions.
 */
function findeSitzung(abPid = process.ppid, home = heim()) {
  const sessions = path.join(home, '.claude', 'sessions');
  try { if (!fs.lstatSync(sessions).isDirectory()) return null; } catch { return null; }
  let p = abPid;
  for (let i = 0; i < MAX_TIEFE && Number.isSafeInteger(p) && p > 1; i++) {
    const st = statVon(p);
    if (!st) return null;
    const b = liesBegrenzt(path.join(sessions, `${p}.json`), 8192);
    if (b && st.start && st.zustand !== 'Z') {
      try {
        const roh = JSON.parse(b.toString('utf8'));
        if (roh && roh.pid === p && String(roh.procStart) === st.start) return { pid: p, procStart: st.start };
      } catch { /* kaputt: weiter oben suchen */ }
    }
    p = st.eltern;
  }
  return null;
}

const zweistellig = (n) => String(n).padStart(2, '0');
function stempel(d) {
  return `${d.getUTCFullYear()}${zweistellig(d.getUTCMonth() + 1)}${zweistellig(d.getUTCDate())}-${zweistellig(d.getUTCHours())}${zweistellig(d.getUTCMinutes())}${zweistellig(d.getUTCSeconds())}`;
}
const iso = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const jetzt = () => new Date(process.env.LAUF_JETZT || Date.now());

/** Ordner anlegen bzw. prüfen: echter Ordner (kein Verweis), Rechte 700. */
function sichereOrdner(o) {
  fs.mkdirSync(o, { recursive: true, mode: 0o700 });
  const st = fs.lstatSync(o);
  if (!st.isDirectory()) throw new Abbruch('Ordner der Läufe ist kein echter Ordner', 1);
  if ((st.mode & 0o777) !== 0o700) fs.chmodSync(o, 0o700);
}

function schreibeAtomar(datei, obj) {
  const text = JSON.stringify(obj) + '\n';
  if (Buffer.byteLength(text) > MAX_BYTES) throw new Abbruch('Marke wäre größer als 2 KB', 1);
  const tmp = path.join(path.dirname(datei), `.${path.basename(datei)}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`);
  fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, datei);
}

/** Marke lesen (nur eigenes Schema); Objekt oder null. */
function liesMarke(datei) {
  const b = liesBegrenzt(datei, MAX_BYTES);
  if (!b) return null;
  try {
    const m = JSON.parse(b.toString('utf8'));
    return m && typeof m === 'object' && !Array.isArray(m) && m.schema === 1 ? m : null;
  } catch { return null; }
}

function eigeneDateien(o) {
  let namen = [];
  try { namen = fs.readdirSync(o); } catch { return []; }
  return namen.filter((n) => DATEI.test(n)).slice(0, MAX_DATEIEN);
}

/** Eigene Marken älter als 24 Stunden löschen (nach dem Zeitstempel im Namen, sonst nach mtime). */
function raeumeAuf(o, t) {
  for (const n of eigeneDateien(o)) {
    const datei = path.join(o, n);
    try {
      const st = fs.lstatSync(datei);
      if (st.isFile() && t - st.mtimeMs > AUFRAEUMEN_MS) fs.unlinkSync(datei);
    } catch { /* egal */ }
  }
}

/** Ist `slug` als Ziel erlaubt? 'hq' oder ein Register-Slug, nie gesperrt. */
function zielErlaubt(slug) {
  const r = regeln();
  if (slug !== 'hq' && (typeof slug !== 'string' || !SLUG.test(slug))) return false;
  if (r.festGesperrt(slug)) return false;
  if (slug === 'hq') return true;
  let reg;
  try { reg = r.leseRegister(r.orte().register); } catch { return false; }
  return reg.projekte.some((p) => p && p.slug === slug);
}

/** Neue Marke. Liefert die Kennung. `sitzung` (Tests): { pid, procStart } statt der Suche über die Elternkette. */
function start({ projekt, rolle, sitzung = findeSitzung() } = {}) {
  if (!ROLLEN.includes(rolle)) throw new Abbruch(`--rolle muss eine von ${ROLLEN.join(', ')} sein`, 2);
  if (!zielErlaubt(projekt)) throw new Abbruch('--projekt: unbekannt oder gesperrt (erlaubt: hq oder ein Slug aus dem Register)', 2);
  if (!sitzung) throw new Abbruch('keine aufrufende Claude-Sitzung gefunden (nur aus einer Claude-Sitzung aufrufen)', 3);
  const o = ordner();
  sichereOrdner(o);
  const t = jetzt();
  raeumeAuf(o, t.getTime());
  const kennung = `${stempel(t)}_${projekt}_${rolle}_${crypto.randomBytes(3).toString('hex')}`;
  schreibeAtomar(path.join(o, `${kennung}.json`), {
    schema: 1, projekt, rolle, start: iso(t), ende: null, pid: sitzung.pid, procStart: String(sitzung.procStart),
  });
  return kennung;
}

/** Marke schließen (ende = jetzt). Unbekannt → Abbruch; schon geschlossen → nichts. */
function ende(kennung) {
  if (typeof kennung !== 'string' || !KENNUNG.test(kennung)) throw new Abbruch('Kennung ungültig', 2);
  const o = ordner();
  const datei = path.join(o, `${kennung}.json`);
  const m = liesMarke(datei);
  if (!m) throw new Abbruch('Lauf nicht gefunden', 1);
  if (m.ende) return false;
  schreibeAtomar(datei, { ...m, ende: iso(jetzt()) });
  return true;
}

/**
 * Hook SubagentStop: alle offenen Marken dieser Sitzung mit dieser Rolle schließen. Liefert die Zahl.
 * Nur Marken, die genau diese Sitzung (pid und procStart) geschrieben hat.
 */
function schliesseFuerSitzung(sitzung, rolle) {
  if (!sitzung || !ROLLEN.includes(rolle)) return 0;
  const o = ordner();
  let n = 0;
  for (const name of eigeneDateien(o)) {
    const datei = path.join(o, name);
    const m = liesMarke(datei);
    if (!m || m.ende || m.rolle !== rolle || m.pid !== sitzung.pid || String(m.procStart) !== String(sitzung.procStart)) continue;
    try { schreibeAtomar(datei, { ...m, ende: iso(jetzt()) }); n++; } catch { /* nächste */ }
  }
  return n;
}

/** Agent-Typ des Hooks → Rolle der Marke. Leerer Typ (interne Agenten von Claude Code) → null. */
function rolleVonAgent(typ) {
  if (typeof typ !== 'string' || !typ.trim()) return null;
  const t = typ.trim().toLowerCase();
  if (t === 'general-purpose' || t === 'coder') return 'coder';
  if (['designer', 'researcher', 'librarian'].includes(t)) return t;
  return 'sonstiges';
}

const HILFE = `Aufruf:
  lauf start --projekt <slug|hq> --rolle <${ROLLEN.join('|')}>
  lauf ende <kennung>`;

function hauptprogramm(argv) {
  const [befehl, ...rest] = argv;
  if (befehl === 'start') {
    const opt = {};
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '--projekt' || rest[i] === '--rolle') { opt[rest[i].slice(2)] = rest[i + 1]; i++; } else throw new Abbruch(`unbekannte Angabe\n${HILFE}`, 2);
    }
    return { text: start(opt), code: 0 };
  }
  if (befehl === 'ende' && rest.length === 1) {
    return { text: ende(rest[0]) ? 'beendet' : 'war schon beendet', code: 0 };
  }
  throw new Abbruch(HILFE, 2);
}

module.exports = { ROLLEN, KENNUNG, DATEI, MAX_BYTES, findeSitzung, start, ende, schliesseFuerSitzung, rolleVonAgent, ordner, hauptprogramm, Abbruch };

if (require.main === module) {
  try {
    const r = hauptprogramm(process.argv.slice(2));
    if (r.text) process.stdout.write(r.text + '\n');
    process.exitCode = r.code;
  } catch (err) {
    if (err instanceof Abbruch) { process.stderr.write(`lauf: ${err.message}\n`); process.exitCode = err.code; }
    else { process.stderr.write(`lauf: unerwarteter Fehler (${err && err.code ? err.code : err && err.name})\n`); process.exitCode = 1; }
  }
}
