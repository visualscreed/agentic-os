// Spracheingabe (SPEC D1k 5, Aufgabe 14): Ton aus dem Cockpit → Text zum Prüfen. Alles bleibt auf diesem Rechner.
// Ablauf je Aufnahme:
//   1. Ton als Wegwerfdatei im Zustandsordner (zustand.schreibeRoh('sprache/<zufall>.bin'), 600).
//   2. ffmpeg (Kindprozess-Tor, ohne Shell, Zeitlimit 30 s): Demuxer fest nach dem Inhaltstyp, nur das Datei-Protokoll (keine
//      Playlists, keine Netzadressen), höchstens 120 s, 16 kHz mono als rohe f32-Daten daneben (sprache/<zufall>.f32).
//   3. <python> -I server/sprache/whisper.py <roh> <modell> <woerter> (faster-whisper, CPU, int8, 2 Threads), schwer: nie gleichzeitig
//      mit dem Boten; Umgebung nur HOME, PATH, HF_HUB_OFFLINE=1 (kein Download), OMP_NUM_THREADS=2.
//   4. Beide Dateien im finally löschen – auch bei Fehler und Zeitlimit.
// Protokoll nur { ereignis: 'sprache', dauer_ms, ergebnis: ok|leer|fehler } – nie Text, nie Ton, nie Wörter.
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
const MAX_WORT = 60; const MAX_WOERTER = 80; const MAX_TEXT = 4000;

/** Grundtyp eines Content-Type ohne Parameter, klein geschrieben. */
export const grundTyp = (mime) => String(mime || '').split(';')[0].trim().toLowerCase();

/** Wortliste für Whisper (initial_prompt): Namen aus dem Register (ohne fest gesperrte), „HQ“ und die Wörter aus der Konfiguration. */
export function wortliste(register, woerter = []) {
  const namen = (register && Array.isArray(register.projekte) ? register.projekte : [])
    .filter((p) => p && typeof p.name === 'string' && !(typeof p.slug === 'string' && festGesperrt(p.slug)))
    .map((p) => p.name);
  const alle = [...namen, 'HQ', ...(Array.isArray(woerter) ? woerter : [])]
    .filter((w) => typeof w === 'string').map((w) => w.replace(/[\s,]+/g, ' ').trim()).filter((w) => w && w.length <= MAX_WORT);
  return [...new Set(alle)].slice(0, MAX_WOERTER).join(', ');
}

/**
 * abh: { config, kind, zustand, register: () => register, log, zeitlimit_ms = 120000 }.
 * Liefert { wandle(ton: Buffer, mime: string): Promise<{ text, dauer_ms }> } – wirft bei jedem Fehler (Error mit code 'umwandeln').
 */
export function erstelleSprache({ config, kind, zustand, register, log = null, zeitlimit_ms = 120000 }) {
  const sp = config.schreiben.sprache;

  async function wandle(ton, mime) {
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
      ], { env: umgebung, zeitlimit_ms: FFMPEG_MS, max_ausgabe: 64 * 1024 });
      if (ff.code !== 0) throw Object.assign(new Error('ffmpeg'), { code: 'umwandeln' });
      const woerter = wortliste(register?.(), sp.woerter);
      const py = await kind.fuehreAus(sp.python, ['-I', SKRIPT, roh, sp.modell, woerter], {
        env: { ...umgebung, HF_HUB_OFFLINE: '1', OMP_NUM_THREADS: '2' }, zeitlimit_ms, schwer: true, max_ausgabe: 256 * 1024,
      });
      if (py.code !== 0) throw Object.assign(new Error('whisper'), { code: 'umwandeln' });
      const text = py.aus.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
      ergebnis = text ? 'ok' : 'leer';
      return { text, dauer_ms: Date.now() - t0 };
    } catch (err) {
      throw err && err.code === 'umwandeln' ? err : Object.assign(new Error('umwandeln'), { code: 'umwandeln' });
    } finally {
      for (const rel of [tonRel, rohRel]) { try { zustand.loesche(rel); } catch { /* Aufräumen darf nie stören */ } }
      log?.info('sprache', { dauer_ms: Date.now() - t0, ergebnis });
    }
  }
  return { wandle };
}
