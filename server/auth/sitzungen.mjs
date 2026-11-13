// Sitzungen: zufälliges Token im Cookie, im Zustand liegt nur dessen SHA-256. 12 Stunden gültig, 2 Stunden ohne Aktivität.
// Jede Sitzung merkt sich den Passkey, mit dem sie entstand: Wird er entfernt, endet sie (Befund G2).
import crypto from 'node:crypto';

export const MAX_MS = 12 * 3600 * 1000;
export const RUHE_MS = 2 * 3600 * 1000;
const hashVon = (token) => crypto.createHash('sha256').update(token).digest('hex');

export function erstelleSitzungen({ zustand, uhr = () => Date.now() }) {
  let alle = zustand.lies('sitzungen', {});
  let gespeichert = 0;
  const speichere = () => { zustand.schreibe('sitzungen', alle); gespeichert = uhr(); };
  const abgelaufen = (s, t) => t - s.erstellt > MAX_MS || t - s.gesehen > RUHE_MS;

  function neu(login, extra = {}) {
    const t = uhr();
    for (const [h, s] of Object.entries(alle)) if (abgelaufen(s, t)) delete alle[h];
    const token = crypto.randomBytes(32).toString('base64url');
    alle[hashVon(token)] = { erstellt: t, gesehen: t, login: login || null, registrieren_bis: extra.registrieren_bis || 0, passkey: extra.passkey || null };
    speichere();
    return token;
  }
  /** Liefert die Sitzung zum Token oder null. `grund` nennt, warum nicht (für die Anzeige „Sitzung abgelaufen“). */
  function pruefe(token) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 100) return { sitzung: null, grund: 'keine' };
    const h = hashVon(token);
    const s = alle[h];
    if (!s) return { sitzung: null, grund: 'keine' };
    const t = uhr();
    if (abgelaufen(s, t)) { delete alle[h]; speichere(); return { sitzung: null, grund: 'abgelaufen' }; }
    s.gesehen = t;
    if (t - gespeichert > 60000) speichere();
    return { sitzung: { ...s, id: h.slice(0, 16) }, grund: null };
  }
  const hashZu = (id) => (typeof id === 'string' && id.length === 16 ? Object.keys(alle).find((h) => h.startsWith(id)) : undefined);
  /** Lebt die Sitzung mit dieser Kennung noch? Zählt nicht als Aktivität (für Entwurfs-Links, Befund M6). */
  function lebt(id) {
    const h = hashZu(id);
    if (!h) return null;
    if (abgelaufen(alle[h], uhr())) { delete alle[h]; speichere(); return null; }
    return { ...alle[h], id };
  }
  /** Beendet die Sitzung zum Token und liefert ihre Kennung (oder null). */
  function ende(token) {
    if (typeof token !== 'string' || !alle[hashVon(token)]) return null;
    const h = hashVon(token);
    delete alle[h]; speichere();
    return h.slice(0, 16);
  }
  function endeId(id) { const h = hashZu(id); if (h) { delete alle[h]; speichere(); } }
  return { neu, pruefe, lebt, ende, endeId };
}
