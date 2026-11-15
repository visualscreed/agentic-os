// Tor für Kindprozesse (außer Git, das liest server/quellen/hilfen.mjs). Jeder Start läuft hier durch:
// - ohne Shell (spawn mit shell: false), Argumente als Liste – kein Text wird je als Befehl gedeutet;
// - eigene Umgebung: `env` ersetzt die Umgebung des Servers ganz (keine Schlüssel oder Pfade wandern ungewollt mit);
// - stdin wird immer geschlossen (mit `eingabe` nach dem Schreiben), damit ein Kind, das bis EOF liest, nie hängt;
// - Zeitlimit: SIGTERM, nach 2 s SIGKILL; das Versprechen löst immer auf, auch wenn das Kind SIGTERM übergeht;
// - Ausgabe höchstens `max_ausgabe` Bytes je Strom (Standard 1 MB), der Rest wird verworfen;
// - `schwer: true` reiht ein: höchstens ein schwerer Prozess gleichzeitig (Bote, Spracherkennung);
// - Protokoll nur Basisname des Programms, Code und Dauer – nie Argumente, Umgebung oder Ausgabe.
import { spawn } from 'node:child_process';
import path from 'node:path';

const MAX_AUSGABE = 1024 * 1024;
const NACHFRIST_MS = 2000; // SIGTERM → SIGKILL
const SCHLUSS_MS = 1000; // nach SIGKILL bzw. Prozessende: so lange warten, bis die Ströme zu sind

/** Sammelt einen Ausgabestrom bis zur Grenze; danach wird weitergelesen (damit das Kind nicht blockiert), aber nichts behalten. */
function sammler(max) {
  const teile = []; let n = 0;
  return {
    nimm(d) { if (n >= max) return; const rest = max - n; const t = d.length > rest ? d.subarray(0, rest) : d; teile.push(t); n += t.length; },
    text() { return Buffer.concat(teile).toString('utf8'); },
  };
}

export function erstelleKind({ log }) {
  let schwereKette = Promise.resolve();

  function lauf(programm, args, { cwd, env, eingabe, zeitlimit_ms, max_ausgabe = MAX_AUSGABE }) {
    return new Promise((ok) => {
      const t0 = Date.now();
      const aus = sammler(max_ausgabe); const fehler = sammler(max_ausgabe);
      let abgebrochen = false; let fertig = false; let startFehler = null;
      const uhren = [];
      const spaeter = (fn, ms) => { const u = setTimeout(fn, ms); uhren.push(u); return u; };
      let kind;

      function ende(code) {
        if (fertig) return;
        fertig = true;
        for (const u of uhren) clearTimeout(u);
        if (kind) { kind.stdout?.destroy(); kind.stderr?.destroy(); kind.stdin?.destroy(); }
        const ms = Date.now() - t0;
        const c = abgebrochen || startFehler ? null : code;
        (abgebrochen || startFehler ? log.warn : log.info)('kindprozess', { programm: path.basename(programm), code: c, ms });
        ok({ code: c, aus: aus.text(), fehler: startFehler || fehler.text(), ms, abgebrochen });
      }

      try {
        kind = spawn(programm, args, { cwd, env: { ...(env || {}) }, shell: false, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      } catch (err) {
        startFehler = (err && err.code) || 'start';
        return ende(null);
      }
      kind.on('error', (err) => { if (kind.pid === undefined) { startFehler = (err && err.code) || 'start'; ende(null); } });
      kind.stdout.on('data', (d) => aus.nimm(d));
      kind.stderr.on('data', (d) => fehler.nimm(d));
      kind.stdin.on('error', () => {}); // Kind hat stdin schon zu (EPIPE): unerheblich
      if (eingabe !== undefined && eingabe !== null) kind.stdin.end(eingabe); else kind.stdin.end();

      // Normalfall: „close“ (Prozess zu Ende und Ströme zu). Hält ein Enkel die Ströme offen, beendet „exit“ nach kurzer Frist.
      kind.on('close', (code) => ende(code));
      kind.on('exit', (code) => spaeter(() => ende(code), SCHLUSS_MS));

      spaeter(() => {
        abgebrochen = true;
        kind.kill('SIGTERM');
        spaeter(() => {
          kind.kill('SIGKILL');
          spaeter(() => ende(null), SCHLUSS_MS); // letzte Sicherung: auflösen, auch wenn kein Ereignis mehr kommt
        }, NACHFRIST_MS);
      }, Math.max(1, Number(zeitlimit_ms) || 0));
    });
  }

  return {
    /** Startet `programm` mit `args` (ohne Shell). Lehnt nie ab; Fehler stehen im Ergebnis (code null, fehler = Fehlercode). */
    fuehreAus(programm, args, opts = {}) {
      if (!opts.schwer) return lauf(programm, args, opts);
      // Warteschlange: der nächste schwere Lauf startet, sobald der vorige aufgelöst hat – auch nach Fehler oder Zeitlimit.
      const p = schwereKette.then(() => lauf(programm, args, opts));
      schwereKette = p.then(() => {}, () => {});
      return p;
    },
  };
}
