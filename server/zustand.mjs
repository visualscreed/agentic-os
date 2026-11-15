// Eigener Zustand des Cockpits (Passkeys, Sitzungen, Einladungen, Besuchszeiten, Skill-Prüfwerte):
// JSON-Dateien im Zustandsordner des Mandanten, Ordner 700, Dateien 600, Schreiben atomar.
// Phase 2: dazu Unterordner (Arbeitsordner der Kindprozesse) und rohe Dateien (z. B. Wegwerf-Ton). Das ist die einzige
// Stelle, an der der Server schreibt (Code-Regel); alle Pfade bleiben im Zustandsordner.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function erstelleZustand(ordner) {
  fs.mkdirSync(ordner, { recursive: true, mode: 0o700 });
  fs.chmodSync(ordner, 0o700);
  const datei = (name) => path.join(ordner, name + '.json');

  function lies(name, standard) {
    try { return JSON.parse(fs.readFileSync(datei(name), 'utf8')); } catch (err) { if (err.code === 'ENOENT') return standard; if (err instanceof SyntaxError) return standard; throw err; }
  }
  function schreibe(name, wert) {
    const ziel = datei(name);
    const tmp = path.join(ordner, `.${name}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(wert, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, ziel);
  }
  /** Geheimer Schlüssel der Instanz (für Datei-Kennungen): wird einmal erzeugt und bleibt. */
  function instanzSchluessel() {
    let g = lies('instanz', null);
    if (!g || typeof g.schluessel !== 'string') { g = { schluessel: crypto.randomBytes(32).toString('base64url'), erstellt: new Date().toISOString() }; schreibe('instanz', g); }
    return Buffer.from(g.schluessel, 'base64url');
  }
  /** Relativer Pfad → absoluter Pfad im Zustandsordner. Kein absoluter Pfad, keine leeren, „.“- oder „..“-Teile. */
  function innen(relpfad) {
    const teile = typeof relpfad === 'string' ? relpfad.split('/') : [];
    if (!teile.length || teile.some((t) => t === '' || t === '.' || t === '..' || t.includes('\\') || t.includes('\0'))) throw new Error('pfad ungültig');
    return path.join(ordner, ...teile);
  }
  /** Unterordner (700), wird bei Bedarf angelegt. */
  function ordnerFuer(name) {
    const o = innen(name);
    fs.mkdirSync(o, { recursive: true, mode: 0o700 });
    fs.chmodSync(o, 0o700);
    return o;
  }
  /** Rohe Datei (600), atomar über eine Zwischendatei im selben Ordner. Liefert den absoluten Pfad. */
  function schreibeRoh(relpfad, inhalt) {
    const ziel = innen(relpfad);
    const o = path.dirname(ziel);
    const unter = path.relative(ordner, o);
    if (unter) ordnerFuer(unter.split(path.sep).join('/'));
    const tmp = path.join(o, `.${path.basename(ziel)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    fs.writeFileSync(tmp, inhalt, { mode: 0o600 });
    fs.renameSync(tmp, ziel);
    return ziel;
  }
  /** Löscht eine Datei oder einen Unterordner im Zustandsordner; fehlt sie schon, ist das kein Fehler. */
  function loesche(relpfad) {
    fs.rmSync(innen(relpfad), { recursive: true, force: true });
  }
  return { ordner, lies, schreibe, instanzSchluessel, ordnerFuer, schreibeRoh, loesche };
}
