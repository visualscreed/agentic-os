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
  // Echter Ort des Zustandsordners (er selbst darf über einen Link erreicht werden). Alles darunter wird ohne Links geprüft.
  const echt = fs.realpathSync(ordner);
  const imEchten = (p) => p === echt || p.startsWith(echt + path.sep);

  /**
   * Relativer Pfad → absoluter Pfad im echten Zustandsordner. Kein absoluter Pfad, keine leeren, „.“- oder „..“-Teile,
   * und kein vorhandener Teilpfad (auch nicht das Ziel selbst) ist ein Symlink. Sonst Fehler, bevor etwas geschieht.
   */
  function innen(relpfad) {
    const teile = typeof relpfad === 'string' ? relpfad.split('/') : [];
    if (!teile.length || teile.some((t) => t === '' || t === '.' || t === '..' || t.includes('\\') || t.includes('\0'))) throw new Error('pfad ungültig');
    let p = echt;
    for (const t of teile) {
      p = path.join(p, t);
      let st;
      try { st = fs.lstatSync(p); } catch (err) { if (err.code === 'ENOENT') break; throw err; }
      if (st.isSymbolicLink()) throw new Error('pfad ungültig (Verweis)');
    }
    return path.join(echt, ...teile);
  }
  /** Der aufgelöste Ordner muss im echten Zustandsordner liegen (zweite Prüfung nach dem Anlegen). */
  function pruefeEcht(o) {
    if (!imEchten(fs.realpathSync(o))) throw new Error('pfad ungültig (außerhalb)');
  }
  /** Unterordner (700), wird bei Bedarf angelegt. */
  function ordnerFuer(name) {
    const o = innen(name);
    fs.mkdirSync(o, { recursive: true, mode: 0o700 });
    pruefeEcht(o);
    fs.chmodSync(o, 0o700);
    return o;
  }
  /** Rohe Datei (600), atomar über eine neu angelegte Zwischendatei im selben Ordner. Liefert den absoluten Pfad. */
  function schreibeRoh(relpfad, inhalt) {
    const ziel = innen(relpfad);
    const o = path.dirname(ziel);
    const unter = path.relative(echt, o);
    if (unter) ordnerFuer(unter.split(path.sep).join('/'));
    pruefeEcht(o);
    const tmp = path.join(o, `.${path.basename(ziel)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`);
    // „wx“: nur neu anlegen – folgt keinem vorhandenen Link und überschreibt nichts.
    fs.writeFileSync(tmp, inhalt, { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, ziel);
    return ziel;
  }
  /** Löscht eine Datei oder einen Unterordner im Zustandsordner; fehlt sie (oder ihr Elternordner) schon, ist das kein Fehler. */
  function loesche(relpfad) {
    const ziel = innen(relpfad);
    try { pruefeEcht(path.dirname(ziel)); } catch (err) { if (err.code === 'ENOENT') return; throw err; }
    fs.rmSync(ziel, { recursive: true, force: true });
  }
  return { ordner, lies, schreibe, instanzSchluessel, ordnerFuer, schreibeRoh, loesche };
}
