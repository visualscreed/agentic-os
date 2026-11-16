// Spracheingabe (SPEC D1k 5, Aufgabe 14): Ton aus dem Cockpit → Text zum Prüfen. Alles bleibt auf diesem Rechner.
// Ablauf je Aufnahme:
//   1. Ton als Wegwerfdatei im Zustandsordner (zustand.schreibeRoh('sprache/<zufall>.bin'), 600).
//   2. ffmpeg (Kindprozess-Tor, ohne Shell, Zeitlimit 30 s): Demuxer fest nach dem Inhaltstyp, nur das Datei-Protokoll (keine
//      Playlists, keine Netzadressen), höchstens 120 s, 16 kHz mono als rohe f32-Daten daneben (sprache/<zufall>.f32).
//   3. <python> -I server/sprache/whisper.py <roh> <modell> <woerter> (faster-whisper, CPU, int8, 2 Threads), schwer: nie gleichzeitig
//      mit dem Boten; Umgebung nur HOME, PATH, HF_HUB_OFFLINE=1 (kein Download), OMP_NUM_THREADS=2.
//   4. Beide Dateien im finally löschen – auch bei Fehler, Zeitlimit und Abbruch durch das Gerät (signal: Prozesse werden beendet,
//      ein noch wartender Whisper-Lauf startet nie). Reste eines Neustarts mitten im Umwandeln löscht der Server beim Start (server.mjs).
// Protokoll nur { ereignis: 'sprache', dauer_ms, ergebnis: ok|leer|fehler|abgebrochen } – nie Text, nie Ton, nie Wörter.
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { festGesperrt } from './gemeinsam.mjs';

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SKRIPT = path.join(REPO, 'server', 'sprache', 'whisper.py');
/** Erlaubte Inhaltstypen (ohne Parameter wie „;codecs=opus“) → ffmpeg-Demuxer. */
export const TON_TYPEN = Object.freeze({ 'audio/webm': 'matroska', 'audio/mp4': 'mov', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3' });
export const MAX_TON = 5 * 1024 * 1024;
export const MAX_SEKUNDEN = 120;
const FFMPEG_MS = 30000;
const MAX_WORT = 60; const MAX_TEXT = 4000;
/** Wortliste höchstens so lang (Zeichen): faster-whisper nimmt rund 224 Token Vorgabe und kürzt vorn – darum bleibt sie darunter. */
export const MAX_WORTLISTE = 600;
const STEUER = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

/** Grundtyp eines Content-Type ohne Parameter, klein geschrieben. */
export const grundTyp = (mime) => String(mime || '').split(';')[0].trim().toLowerCase();

/**
 * Wortliste für Whisper (initial_prompt): Namen aus dem Register (ohne fest gesperrte), „HQ“ und die Wörter aus der Konfiguration.
 * Steuerzeichen (auch NUL, das spawn ablehnen würde) werden zu Leerzeichen. Vorrang bei Überlänge: Register-Namen, dann „HQ“, dann die
 * Wörter der Konfiguration. Die Register-Namen stehen am Ende, weil faster-whisper eine zu lange Vorgabe vorn kürzt.
 */
export function wortliste(register, woerter = []) {
  const sauber = (w) => (typeof w === 'string' ? w.replace(STEUER, ' ').replace(/[\s,]+/g, ' ').trim() : '');
  const gut = (w) => w && w.length <= MAX_WORT;
  const namen = (register && Array.isArray(register.projekte) ? register.projekte : [])
    .filter((p) => p && typeof p.name === 'string' && !(typeof p.slug === 'string' && festGesperrt(p.slug)))
    .map((p) => sauber(p.name)).filter(gut);
  const extra = (Array.isArray(woerter) ? woerter : []).map(sauber).filter(gut);
  const gewaehlt = []; const gesehen = new Set(); let laenge = 0;
  for (const w of [...namen, 'HQ', ...extra]) { // in Vorrang-Reihenfolge aufnehmen, solange Platz ist
    if (gesehen.has(w)) continue;
    const plus = w.length + (gewaehlt.length ? 2 : 0);
    if (laenge + plus > MAX_WORTLISTE) continue;
    gesehen.add(w); gewaehlt.push(w); laenge += plus;
  }
  // Ausgabe: Wörter der Konfiguration, „HQ“, Register-Namen (die wichtigsten zuletzt)
  const vorn = gewaehlt.filter((w) => !namen.includes(w) && w !== 'HQ');
  const hq = gesehen.has('HQ') && !namen.includes('HQ') ? ['HQ'] : [];
  return [...vorn, ...hq, ...namen.filter((w) => gesehen.has(w))].join(', ');
}

/**
 * abh: { config, kind, zustand, register: () => register, log, zeitlimit_ms = 120000 }.
 * Liefert { wandle(ton: Buffer, mime: string, { signal }?): Promise<{ text, dauer_ms }> } – wirft bei jedem Fehler (Error mit code
 * 'umwandeln') bzw. beim Abbruch (code 'abgebrochen').
 */
export function erstelleSprache({ config, kind, zustand, register, log = null, zeitlimit_ms = 120000 }) {
  const sp = config.schreiben.sprache;

  async function wandle(ton, mime, { signal = null } = {}) {
    const t0 = Date.now();
    const name = crypto.randomBytes(12).toString('hex');
    const tonRel = `sprache/${name}.bin`; const rohRel = `sprache/${name}.f32`;
    let ergebnis = 'fehler';
    try {
      const demuxer = TON_TYPEN[grundTyp(mime)];
      if (!demuxer || !Buffer.isBuffer(ton) || !ton.length) throw Object.assign(new Error('eingabe'), { code: 'umwandeln' });
      const tonDatei = zustand.schreibeRoh(tonRel, ton);
      const roh = path.join(path.dirname(tonDatei), `${name}.f32`);
      const umgebung = { HOME: config.home, PATH: process.env.PATH || '/usr/bin:/bin' };
      const ff = await kind.fuehreAus(sp.ffmpeg, [
        '-nostdin', '-loglevel', 'error', '-y', '-protocol_whitelist', 'file', '-f', demuxer, '-i', tonDatei,
        '-t', String(MAX_SEKUNDEN), '-vn', '-ar', '16000', '-ac', '1', '-f', 'f32le', roh,
      ], { env: umgebung, zeitlimit_ms: FFMPEG_MS, max_ausgabe: 64 * 1024, signal });
      if (signal?.aborted) throw Object.assign(new Error('abgebrochen'), { code: 'abgebrochen' });
      if (ff.code !== 0) throw Object.assign(new Error('ffmpeg'), { code: 'umwandeln' });
      const woerter = wortliste(register?.(), sp.woerter);
      const py = await kind.fuehreAus(sp.python, ['-I', SKRIPT, roh, sp.modell, woerter], {
        env: { ...umgebung, HF_HUB_OFFLINE: '1', OMP_NUM_THREADS: '2' }, zeitlimit_ms, schwer: true, max_ausgabe: 256 * 1024, signal,
      });
      if (signal?.aborted) throw Object.assign(new Error('abgebrochen'), { code: 'abgebrochen' });
      if (py.code !== 0) throw Object.assign(new Error('whisper'), { code: 'umwandeln' });
      const text = py.aus.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
      ergebnis = text ? 'ok' : 'leer';
      return { text, dauer_ms: Date.now() - t0 };
    } catch (err) {
      if (signal?.aborted) { ergebnis = 'abgebrochen'; throw Object.assign(new Error('abgebrochen'), { code: 'abgebrochen' }); }
      throw err && err.code === 'umwandeln' ? err : Object.assign(new Error('umwandeln'), { code: 'umwandeln' });
    } finally {
      for (const rel of [tonRel, rohRel]) { try { zustand.loesche(rel); } catch { /* Aufräumen darf nie stören */ } }
      log?.info('sprache', { dauer_ms: Date.now() - t0, ergebnis });
    }
  }
  return { wandle };
}
