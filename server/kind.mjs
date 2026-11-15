// Tor für Kindprozesse (außer Git, das liest server/quellen/hilfen.mjs). Jeder Start läuft hier durch:
// - ohne Shell (spawn mit shell: false), Argumente als Liste – kein Text wird je als Befehl gedeutet;
// - eigene Umgebung: `env` ersetzt die Umgebung des Servers ganz (keine Schlüssel oder Pfade wandern ungewollt mit);
// - stdin wird immer geschlossen (mit `eingabe` nach dem Schreiben), damit ein Kind, das bis EOF liest, nie hängt;
// - Zeitlimit (`zeitlimit_ms`, Pflicht): SIGTERM an die ganze Prozessgruppe (das Kind startet als eigene Gruppe, so enden
//   auch Enkel), nach 2 s SIGKILL an die Gruppe; das Versprechen löst immer auf, auch wenn das Kind SIGTERM übergeht;
// - Ausgabe höchstens `max_ausgabe` Bytes je Strom (positive Zahl, sonst Standard 1 MB), der Rest wird verworfen;
// - falsche Aufrufe (Zeitlimit fehlt, `eingabe` weder Text noch Buffer) werfen vor dem Start – es entsteht kein Kind;
// - `schwer: true` reiht ein: höchstens ein schwerer Prozess gleichzeitig (Bote, Spracherkennung); `wartend()` zählt,
//   wie viele schwere Läufe noch nicht begonnen haben;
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

const positiv = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;

/** Prüft die Optionen vor dem Start (wirft TypeError). */
function pruefe({ zeitlimit_ms, eingabe }) {
  if (!positiv(zeitlimit_ms)) throw new TypeError('kind: zeitlimit_ms muss eine positive Zahl sein');
  if (eingabe !== undefined && eingabe !== null && typeof eingabe !== 'string' && !Buffer.isBuffer(eingabe)) throw new TypeError('kind: eingabe muss Text oder Buffer sein');
}

/** Signal an die Prozessgruppe des Kindes (eigene Gruppe durch detached); ist sie schon weg, an das Kind selbst. */
function signal(kind, sig) {
  try { process.kill(-kind.pid, sig); } catch { try { kind.kill(sig); } catch { /* schon beendet */ } }
}

export function erstelleKind({ log }) {
  let schwereKette = Promise.resolve();
  let wartend = 0;

  function lauf(programm, args, { cwd, env, eingabe, zeitlimit_ms, max_ausgabe }) {
    return new Promise((ok) => {
      const t0 = Date.now();
      const max = positiv(max_ausgabe) && max_ausgabe !== Infinity ? max_ausgabe : MAX_AUSGABE;
      const aus = sammler(max); const fehler = sammler(max);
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
        // detached: eigene Prozessgruppe (kein eigenes Terminal, die Ströme bleiben angebunden) – das Zeitlimit trifft so die ganze Gruppe.
        kind = spawn(programm, args, { cwd, env: { ...(env || {}) }, shell: false, detached: true, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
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
        signal(kind, 'SIGTERM');
        spaeter(() => {
          signal(kind, 'SIGKILL');
          spaeter(() => ende(null), SCHLUSS_MS); // letzte Sicherung: auflösen, auch wenn kein Ereignis mehr kommt
        }, NACHFRIST_MS);
      }, zeitlimit_ms);
    });
  }

  return {
    /**
     * Startet `programm` mit `args` (ohne Shell). Falsche Optionen werfen sofort (vor dem Start); sonst lehnt das Versprechen
     * nie ab, Fehler stehen im Ergebnis (code null, fehler = Fehlercode).
     */
    fuehreAus(programm, args, opts = {}) {
      pruefe(opts);
      if (!opts.schwer) return lauf(programm, args, opts);
      // Warteschlange: der nächste schwere Lauf startet, sobald der vorige aufgelöst hat – auch nach Fehler oder Zeitlimit.
      wartend++;
      const p = schwereKette.then(() => { wartend--; return lauf(programm, args, opts); });
      schwereKette = p.then(() => {}, () => {});
      return p;
    },
    /** Anzahl schwerer Läufe in der Warteschlange, die noch nicht begonnen haben. */
    wartend: () => wartend,
  };
}
