// Pfad-Wächter (PLAN 3.6): Positivliste, Sperrliste und Prüfung mit realpath nach dem Auflösen von Symlinks.
// Liegt das Ziel außerhalb der erlaubten Wurzel oder in einem gesperrten Ordner, gibt es die Datei für das Cockpit nicht.
import fs from 'node:fs';
import path from 'node:path';
import { SPERR_ORDNERNAMEN, SPERR_DATEIMUSTER } from '../gemeinsam.mjs';

export const liegtIn = (kind, eltern) => kind === eltern || kind.startsWith(eltern.endsWith(path.sep) ? eltern : eltern + path.sep);
export const echt = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

/** Namensregeln ohne Blick auf die Dateiart: nichts Verstecktes, keine gesperrten Ordner, keine gesperrten Dateimuster. */
export function namenGesperrt(segmente, name, { ordnerAusnahmen = [] } = {}) {
  if (!name || name.startsWith('.') || SPERR_DATEIMUSTER.some((m) => m.test(name))) return true;
  return segmente.some((s) => !s || s.startsWith('.') || (SPERR_ORDNERNAMEN.includes(s.toLowerCase()) && !ordnerAusnahmen.includes(s.toLowerCase())));
}

/**
 * Mindest-Sperrliste (PLAN 3.6, Befund M2): Diese Orte im Home erscheinen nie – gleich, was in der Konfiguration oder im
 * Register steht. Die Liste gilt zusätzlich zu `sperren` aus der Konfiguration und lässt sich dort nicht abschalten.
 */
export const MINDEST_SPERREN = ['finanzen', '.hermes', '.hindsight', '.ssh', '.gnupg', '.config', '.aws', '.kube', '.docker', '.password-store', '.netrc', '.npmrc', '.git-credentials'];
/** Der Claude-Ordner ist ebenfalls gesperrt. Ausgenommen sind allein diese Unterordner, und nur, wenn sie als Skill-Ordner konfiguriert sind. */
const CLAUDE_ORDNER = '.claude';
const CLAUDE_AUSNAHMEN = ['skills', 'agents'];

export function erstellePfadWaechter(config) {
  // Wörtlicher Pfad und (falls vorhanden) das echte Ziel.
  const beide = (p) => { const w = path.resolve(p); const e = echt(w); return e && e !== w ? [w, e] : [w]; };
  const sperren = [];
  for (const s of config.sperren) sperren.push(...beide(s));
  for (const s of MINDEST_SPERREN) sperren.push(...beide(path.join(config.home, s)));
  // Der eigene Zustand (Passkeys, Sitzungen) ist nie eine Quelle.
  sperren.push(path.resolve(config.zustand));
  const claude = beide(path.join(config.home, CLAUDE_ORDNER));
  const claudeFrei = [];
  for (const n of CLAUDE_AUSNAHMEN) {
    const o = path.join(path.resolve(config.home), CLAUDE_ORDNER, n);
    if ((config.skills || []).some((s) => path.resolve(s) === o)) claudeFrei.push(...beide(o));
  }
  // Zusätzliche Sperren aus dem Projekt-Register (sperr_ordner), bei jedem Scan neu gesetzt.
  let registerSperren = [];

  const istGesperrt = (abs) => sperren.some((s) => liegtIn(abs, s)) || registerSperren.some((s) => liegtIn(abs, s))
    || (claude.some((c) => liegtIn(abs, c)) && !claudeFrei.some((f) => liegtIn(abs, f)));

  function setzeRegisterSperren(liste) {
    registerSperren = [];
    for (const s of Array.isArray(liste) ? liste : []) if (typeof s === 'string' && s) registerSperren.push(...beide(config.expandiere(s)));
  }

  /** Versteckt = ein Ordnername beginnt mit einem Punkt. Innerhalb des Homes zählt der Pfad ab dem Home. */
  const heim = beide(config.home);
  function istVersteckt(abs) {
    const basis = heim.find((h) => liegtIn(abs, h));
    const teile = (basis ? path.relative(basis, abs) : abs).split(path.sep);
    return teile.some((t) => t.startsWith('.') && t !== '.' && t !== '..');
  }
  /** Enthält der Ordner das Home (ist er das Home selbst oder liegt er darüber)? */
  const enthaeltHeim = (abs) => heim.some((h) => liegtIn(h, abs));

  /** Liefert den echten Pfad, wenn `abs` (nach Symlinks) in `wurzel` liegt und nichts davon gesperrt ist; sonst null. */
  function pruefeInWurzel(abs, wurzel) {
    const a = path.resolve(abs); const w = path.resolve(wurzel);
    if (!liegtIn(a, w) || istGesperrt(a) || istGesperrt(w)) return null;
    const we = echt(w); const ae = echt(a);
    if (!we || !ae || !liegtIn(ae, we) || istGesperrt(ae) || istGesperrt(we)) return null;
    return ae;
  }

  /**
   * Wie pruefeInWurzel, zusätzlich muss das echte Ziel (nach Symlinks, relativ zur echten Wurzel) die Regel
   * `regel(segmente, name)` erfüllen. Sonst ließe sich mit „bild.png → .env“ jede Datei-Regel umgehen.
   */
  function pruefeDateiZiel(abs, wurzel, regel) {
    const ae = pruefeInWurzel(abs, wurzel);
    if (!ae) return null;
    const we = echt(path.resolve(wurzel));
    const teile = path.relative(we, ae).split(path.sep);
    const name = teile.pop();
    return regel(teile, name) ? ae : null;
  }

  /**
   * Prüft eine Wurzel (Ordner aus Register oder Konfiguration): existiert, ist Ordner, nicht gesperrt, nicht das Home
   * oder ein Ordner darüber, und nicht versteckt. `versteckt: true` erlaubt versteckte Ordner – nur für Orte, die in der
   * Konfigurationsdatei selbst stehen (Skill-Ordner, Inbox), nie für Einträge aus dem Register.
   */
  function pruefeWurzel(abs, { versteckt = false } = {}) {
    const w = path.resolve(abs);
    if (istGesperrt(w) || enthaeltHeim(w) || (!versteckt && istVersteckt(w))) return null;
    const e = echt(w);
    if (!e || istGesperrt(e) || enthaeltHeim(e) || (!versteckt && istVersteckt(e))) return null;
    try { if (!fs.statSync(e).isDirectory()) return null; } catch { return null; }
    return e;
  }

  const kuerze = (p) => (p === config.home ? '~' : liegtIn(p, config.home) ? '~/' + p.slice(config.home.length + 1) : p);

  return { istGesperrt, istVersteckt, setzeRegisterSperren, pruefeInWurzel, pruefeDateiZiel, pruefeWurzel, kuerze, expandiere: config.expandiere };
}
