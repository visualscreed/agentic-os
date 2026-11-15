// Verteiler der schreibenden Wege (POST unter /api). Jeder Weg läuft erst durch das Schreib-Tor (tor.mjs) und die
// Häufigkeit (20 je Minute und Sitzung). Die Wege selbst kommen in späteren Schritten dazu; bis dahin antwortet ein
// bekannter Weg nach dem Tor mit 404. Unbekannte Pfade gibt behandle() mit false zurück (der Server antwortet 405).
import { pruefeSchreibAnfrage } from './tor.mjs';

const KENNUNG = '[A-Za-z0-9_-]{1,120}';
/** Bekannte schreibende Wege mit ihrer Inhaltsart (Sprache: Ton, sonst JSON). */
const WEGE = [
  { muster: new RegExp(`^/api/inbox/${KENNUNG}/antwort$`), art: 'json' },
  { muster: /^\/api\/auftrag$/, art: 'json' },
  { muster: new RegExp(`^/api/zustellung/${KENNUNG}/erneut$`), art: 'json' },
  { muster: new RegExp(`^/api/ticket/${KENNUNG}/[a-z-]{1,20}$`), art: 'json' },
  { muster: /^\/api\/sprache$/, art: 'ton' },
];
export const SCHREIBEN_PRO_MINUTE = 20;

/**
 * abh: { config, weg?: (req, res, pfad, ctx, hilfen) => Promise<boolean> } – `weg` behandelt eine Anfrage nach Tor und
 * Häufigkeit (in Tests ein Stub). hilfen: { sendeJson, rate, leseJson } aus server/http/server.mjs.
 */
export function erstelleSchreibRouten(abh) {
  const { config, weg = null } = abh;
  return {
    /** true = beantwortet; false = kein schreibender Weg (der Aufrufer antwortet dann selbst). */
    async behandle(req, res, pfad, ctx, hilfen) {
      const w = WEGE.find((x) => x.muster.test(pfad));
      if (!w) return false;
      const sperre = pruefeSchreibAnfrage(req, config, { art: w.art });
      if (sperre) { hilfen.sendeJson(req, res, sperre.status, { fehler: sperre.fehler }); return true; }
      if (!hilfen.rate(ctx.sitzung.id, 'schreiben', SCHREIBEN_PRO_MINUTE)) { hilfen.sendeJson(req, res, 429, { fehler: 'zu_oft' }, { 'Retry-After': '30' }); return true; }
      if (weg && await weg(req, res, pfad, ctx, hilfen)) return true;
      hilfen.sendeJson(req, res, 404, { fehler: 'nicht_gefunden' });
      return true;
    },
  };
}
