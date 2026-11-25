// Release 0.5.0 „in Arbeit“ (Plan docs/plaene/2026-11-24-arbeitet-gerade.md, Stufe 1 + 2; design-v12/SPEC.md §12).
// Zwei Quellen, beide nur mit Herkunft:
//   Q1 Reiter beschäftigt: Einträge aus leseSitzungen (server/schreiben/sitzungen.mjs: Prozess lebt, Startzeit, Socket, tmux-Name aus
//      /proc, keine Doppel) mit status „busy“. tmux rc-hq → HQ-Kern, rc-<slug> → Projekt, wenn der Slug im Register steht.
//   Q2 Laufmarken (werkzeuge/lauf.cjs) in <hq>/laeufe: echte Datei (kein Verweis), höchstens 2 KB, Schema genau, Slug im Register
//      oder „hq“, nicht gesperrt, offen (ende null), höchstens 4 Stunden alt; die in der Marke genannte Sitzung (pid, procStart) lebt
//      und ist selbst eine geprüfte Sitzung unter tmux rc-hq (von: hq) oder rc-<projekt der Marke> (von: reiter). Wer die Datei
//      geschrieben hat, lässt sich nicht prüfen (jeder Prozess des Kontos kann das); eine Fälschung zeigt höchstens ein falsches „in Arbeit“.
// Finanz-Sperre: Sitzungen mit gesperrtem tmux-Namen (festGesperrt, rc-finanzen), gesperrtem Chat-Namen oder gesperrtem Ort (unter
// ~/finanzen bzw. allen Sperren) werden vor beiden Quellen verworfen; Marken mit gesperrtem Slug zählen nicht.
// Ergebnis enthält nur Slug, Quelle, Rolle, Herkunft (hq|reiter) und Startzeit – nie Sitzungs-ID, PID, Socket, Chat-Name, Ort, Text.
import fs from 'node:fs';
import path from 'node:path';
import { festGesperrt } from './gemeinsam.mjs';
import { liesBegrenzt, lebt as lebtStandard } from './schreiben/sitzungen.mjs';

export const ROLLEN = Object.freeze(['designer', 'researcher', 'coder', 'librarian', 'sonstiges']);
export const MAX_DAUER_MS = 4 * 3600 * 1000;
export const MAX_LAEUFE = 5;
const MAX_BYTES = 2048;
const MAX_DATEIEN = 200;
const MAX_KANDIDATEN = 2000;
const MAX_ORDNEREINTRAEGE = 5000;
const ZUKUNFT_MS = 60 * 1000;
const DATEI = /^[0-9]{8}-[0-9]{6}_[a-z0-9][a-z0-9-]{0,39}_(designer|researcher|coder|librarian|sonstiges)_[0-9a-f]{6}\.json$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/;
const FELDER = ['ende', 'pid', 'procStart', 'projekt', 'rolle', 'schema', 'start'];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** Liegt `ort` in `basis` (oder ist es)? Beide absolut. */
const liegtIn = (ort, basis) => { const r = path.relative(basis, ort); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

/**
 * Sitzungen, die für „in Arbeit“ zählen dürfen: ohne gesperrten tmux- oder Chat-Namen, mit Ort, der nicht gesperrt ist.
 * `ortGesperrt(cwd)` prüft die Sperren der Instanz; zusätzlich gilt immer <home>/finanzen (auch über den echten Pfad).
 */
export function erlaubteSitzungen(sitzungen, { home, ortGesperrt = () => false } = {}) {
  const finanzen = typeof home === 'string' ? path.join(home, 'finanzen') : null;
  const gesperrterOrt = (cwd) => {
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return true;
    let echt = null;
    try { echt = fs.realpathSync(cwd); } catch { /* fehlt */ }
    for (const o of [path.resolve(cwd), echt].filter(Boolean)) {
      if (finanzen && liegtIn(o, finanzen)) return true;
      if (/(^|\/)finanzen(\/|$)/i.test(o)) return true;
      try { if (ortGesperrt(o)) return true; } catch { return true; }
    }
    return false;
  };
  return (Array.isArray(sitzungen) ? sitzungen : []).filter((s) => s && typeof s.tmux === 'string' && !festGesperrt(s.tmux)
    && !(typeof s.name === 'string' && festGesperrt(s.name)) && !gesperrterOrt(s.cwd));
}

/** Ort einer Sitzung im Cockpit aus dem tmux-Namen (aus /proc): 'hq', ein Register-Slug oder null. */
function ortVonTmux(tmux, slugs) {
  if (tmux === 'rc-hq') return 'hq';
  const m = /^rc-([a-z0-9][a-z0-9-]{0,39})$/.exec(tmux || '');
  if (!m || m[1] === 'hq' || festGesperrt(m[1]) || !slugs.has(m[1])) return null;
  return m[1];
}

/** Bis zu MAX_KANDIDATEN Dateinamen im Ordner (der ein echter Ordner sein muss); Fehler → []. */
function markenDateien(ordner) {
  let dir = null; const out = [];
  try {
    if (!fs.lstatSync(ordner).isDirectory()) return [];
    dir = fs.opendirSync(ordner);
    for (let i = 0; i < MAX_ORDNEREINTRAEGE && out.length < MAX_KANDIDATEN; i++) {
      const d = dir.readSync();
      if (!d) break;
      if (DATEI.test(d.name)) out.push(d.name);
    }
  } catch { return out; } finally { if (dir) try { dir.closeSync(); } catch { /* egal */ } }
  return out;
}

/** Marke prüfen (Schema genau); { projekt, rolle, startMs, pid, procStart } oder null. */
function markeVon(roh, jetzt) {
  if (!roh || typeof roh !== 'object' || Array.isArray(roh)) return null;
  if (Object.keys(roh).sort().join(',') !== FELDER.join(',')) return null;
  const { schema, projekt, rolle, start, ende, pid, procStart } = roh;
  if (schema !== 1 || typeof projekt !== 'string' || !SLUG.test(projekt) || !ROLLEN.includes(rolle)) return null;
  if (ende !== null && (typeof ende !== 'string' || !ISO.test(ende))) return null;
  if (typeof start !== 'string' || !ISO.test(start)) return null;
  const startMs = Date.parse(start);
  if (!Number.isFinite(startMs) || startMs > jetzt + ZUKUNFT_MS) return null;
  if (!Number.isSafeInteger(pid) || pid <= 1) return null;
  if (typeof procStart !== 'string' || !/^[0-9]{1,20}$/.test(procStart)) return null;
  return { projekt, rolle, startMs: Math.min(startMs, jetzt), offen: ende === null, pid, procStart };
}

/**
 * Offene, gültige Laufmarken: [{ ort: 'hq'|slug, rolle, von: 'hq'|'reiter', seitMs }].
 * `sitzungen`: schon gefilterte Sitzungen (erlaubteSitzungen). opts (Tests): lebt(pid, procStart).
 */
export function leseLaufmarken(ordner, { sitzungen, slugs, jetzt, lebt = lebtStandard }) {
  if (typeof ordner !== 'string' || !path.isAbsolute(ordner)) return [];
  const out = [];
  // neueste zuerst (Zeitstempel im Namen), damit bei vielen alten Dateien keine offene Marke hinter die Grenze fällt
  for (const n of markenDateien(ordner).sort().reverse().slice(0, MAX_DATEIEN)) {
    const b = liesBegrenzt(path.join(ordner, n), MAX_BYTES);
    if (!b) continue;
    let roh;
    try { roh = JSON.parse(b.toString('utf8')); } catch { continue; }
    const m = markeVon(roh, jetzt);
    if (!m || !m.offen || jetzt - m.startMs > MAX_DAUER_MS) continue;
    if (festGesperrt(m.projekt) || (m.projekt !== 'hq' && !slugs.has(m.projekt))) continue;
    if (!lebt(m.pid, m.procStart)) continue;
    const s = sitzungen.find((x) => x.pid === m.pid);
    if (!s) continue;
    let von = null;
    if (s.tmux === 'rc-hq') von = 'hq';
    else if (m.projekt !== 'hq' && s.tmux === `rc-${m.projekt}`) von = 'reiter';
    if (!von) continue;
    out.push({ ort: m.projekt, rolle: m.rolle, von, seitMs: m.startMs });
  }
  return out;
}

/**
 * „in Arbeit“ je Ort. Liefert { hq: { laeuft, laeufe }, projekte: Map<slug, { laeuft, laeufe }> } mit höchstens 5 Läufen je Ort,
 * älteste zuerst. Ein Reiter (Q1) ergibt einen Eintrag (seit = früheste Statusänderung seiner beschäftigten Chats).
 */
export function inArbeit({ sitzungen, marken, slugs, jetzt }) {
  const je = new Map();
  const dazu = (ort, lauf) => { if (!je.has(ort)) je.set(ort, []); je.get(ort).push(lauf); };
  const reiter = new Map();
  for (const s of sitzungen) {
    if (s.status !== 'busy') continue;
    const ort = ortVonTmux(s.tmux, slugs);
    if (!ort) continue;
    const t = Number.isFinite(s.statusZeit) && s.statusZeit > 0 ? Math.min(s.statusZeit, jetzt) : jetzt;
    reiter.set(ort, Math.min(reiter.get(ort) ?? Infinity, t));
  }
  for (const [ort, t] of reiter) dazu(ort, { quelle: 'reiter', rolle: null, von: null, seitMs: t });
  for (const m of marken) dazu(m.ort, { quelle: 'lauf', rolle: m.rolle, von: m.von, seitMs: m.seitMs });
  const fertig = (liste) => {
    const l = (liste || []).sort((a, b) => a.seitMs - b.seitMs).slice(0, MAX_LAEUFE)
      .map(({ seitMs, ...rest }) => ({ ...rest, seit: new Date(seitMs).toISOString() }));
    return { laeuft: l.length > 0, laeufe: l };
  };
  const projekte = new Map();
  for (const [ort, liste] of je) if (ort !== 'hq') projekte.set(ort, fertig(liste));
  return { hq: fertig(je.get('hq')), projekte };
}

/** Lesende Instanz (Cloudflare): nur `laeuft`, keine Rolle, keine Zeiten, kein `laeufe`. */
export const nurLaeuft = (x) => { const { laeufe: _l, ...rest } = x || {}; return { ...rest, laeuft: Boolean(x && x.laeuft) }; };
