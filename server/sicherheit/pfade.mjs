// Pfad-Wächter (PLAN 3.6): Positivliste, Sperrliste und Prüfung mit realpath nach dem Auflösen von Symlinks.
// Liegt das Ziel außerhalb der erlaubten Wurzel oder in einem gesperrten Ordner, gibt es die Datei für das Cockpit nicht.
import fs from 'node:fs';
import path from 'node:path';

export const liegtIn = (kind, eltern) => kind === eltern || kind.startsWith(eltern.endsWith(path.sep) ? eltern : eltern + path.sep);
export const echt = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

export function erstellePfadWaechter(config) {
  // Sperren einmal auflösen: wörtlicher Pfad und (falls vorhanden) das echte Ziel.
  const sperren = [];
  for (const s of config.sperren) { const w = path.resolve(s); sperren.push(w); const e = echt(w); if (e && e !== w) sperren.push(e); }
  // Der eigene Zustand (Passkeys, Sitzungen) ist nie eine Quelle.
  sperren.push(path.resolve(config.zustand));

  const istGesperrt = (abs) => sperren.some((s) => liegtIn(abs, s));

  /** Liefert den echten Pfad, wenn `abs` (nach Symlinks) in `wurzel` liegt und nichts davon gesperrt ist; sonst null. */
  function pruefeInWurzel(abs, wurzel) {
    const a = path.resolve(abs); const w = path.resolve(wurzel);
    if (!liegtIn(a, w) || istGesperrt(a) || istGesperrt(w)) return null;
    const we = echt(w); const ae = echt(a);
    if (!we || !ae || !liegtIn(ae, we) || istGesperrt(ae) || istGesperrt(we)) return null;
    return ae;
  }

  /** Prüft eine Wurzel (Ordner aus Register oder Konfiguration): existiert, ist Ordner, nicht gesperrt. */
  function pruefeWurzel(abs) {
    const w = path.resolve(abs);
    if (istGesperrt(w)) return null;
    const e = echt(w);
    if (!e || istGesperrt(e)) return null;
    try { if (!fs.statSync(e).isDirectory()) return null; } catch { return null; }
    return e;
  }

  const kuerze = (p) => (p === config.home ? '~' : liegtIn(p, config.home) ? '~/' + p.slice(config.home.length + 1) : p);

  return { istGesperrt, pruefeInWurzel, pruefeWurzel, kuerze, expandiere: config.expandiere };
}
