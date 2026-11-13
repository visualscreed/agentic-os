// Gemeinsame Hilfen der Quellen-Adapter.
import { execFile } from 'node:child_process';

/** Läuft ein Versprechen länger als `ms`, wird es mit einem Zeitfehler beendet (die Quelle gilt dann als ausgefallen). */
export function mitZeitlimit(versprechen, ms, name) {
  let t;
  const zeit = new Promise((_, ablehnen) => { t = setTimeout(() => ablehnen(Object.assign(new Error(`Zeitlimit ${name}`), { code: 'ZEITLIMIT' })), ms); });
  return Promise.race([versprechen, zeit]).finally(() => clearTimeout(t));
}

/** Git nur lesend, ohne Shell, mit Zeitlimit. Gibt stdout zurück oder wirft. */
export function git(ordner, args, ms = 5000) {
  return new Promise((ok, fehler) => {
    execFile('git', ['--no-pager', '-C', ordner, '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false', ...args], {
      timeout: Math.max(200, ms), maxBuffer: 8 * 1024 * 1024, encoding: 'utf8', windowsHide: true,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, LANG: 'C.UTF-8', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat', GIT_CONFIG_NOSYSTEM: '1' },
    }, (err, stdout) => (err ? fehler(err) : ok(stdout)));
  });
}

/** Ordnet einen Autor- oder Ordnernamen einem Agenten zu (Regeln aus der Konfiguration). */
export function agentAusRegeln(text, regeln, agenten) {
  const t = String(text || '').toLowerCase();
  if (!t) return null;
  for (const r of regeln) if (t.includes(r.enthaelt)) return r.agent;
  const direkt = agenten.find((a) => a.id === t || a.name.toLowerCase() === t);
  return direkt ? direkt.id : null;
}
