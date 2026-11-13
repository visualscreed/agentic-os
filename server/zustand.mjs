// Eigener Zustand des Cockpits (Passkeys, Sitzungen, Einladungen, Besuchszeiten, Skill-Prüfwerte):
// JSON-Dateien im Zustandsordner des Mandanten, Ordner 700, Dateien 600, Schreiben atomar.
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
  return { ordner, lies, schreibe, instanzSchluessel };
}
