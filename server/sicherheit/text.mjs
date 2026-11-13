// Text-Filter für alles, was angezeigt wird (Commits, Markdown, Inbox, Stand, Namen, Pfade):
// Geheimnis-Muster (PLAN 3.6) und Wortsperre (Kriterium E6). Treffer werden ersetzt und nur gezählt, nie protokolliert.
import { maskiere, MASKE } from '../gemeinsam.mjs';

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function erstelleTextFilter(config) {
  const zaehler = { geheimnis: 0, sperrwort: 0, schlussfilter: 0 };
  const worte = config.sperrworte;
  // Ganzes „Wort“ samt Pfadzeichen ersetzen, damit von einem Pfad oder Namen nichts übrig bleibt.
  const wortRe = worte.length ? new RegExp(`[\\p{L}\\p{N}_\\-./~]*(?:${worte.map(escape).join('|')})[\\p{L}\\p{N}_\\-./~]*`, 'giu') : null;

  const hatSperrwort = (text) => {
    if (!wortRe || typeof text !== 'string') return false;
    const t = text.toLowerCase();
    return worte.some((w) => t.includes(w));
  };

  /** Bereinigt einen Text für die Anzeige. */
  function rein(text) {
    if (text === null || text === undefined) return '';
    const m = maskiere(String(text));
    zaehler.geheimnis += m.treffer;
    let out = m.text;
    if (wortRe && hatSperrwort(out)) out = out.replace(wortRe, () => { zaehler.sperrwort++; return MASKE; });
    return out;
  }

  /** Letzte Sicherung auf fertigem JSON: Wortsperre noch einmal (das Muster kann keine Anführungszeichen überspringen). */
  function schlussfilter(json) {
    if (!wortRe || !hatSperrwort(json)) return json;
    return json.replace(wortRe, () => { zaehler.schlussfilter++; return MASKE; });
  }

  return { rein, hatSperrwort, schlussfilter, zaehler };
}
