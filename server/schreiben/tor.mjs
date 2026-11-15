// Schreib-Tor: Jede schreibende Anfrage (Antwort, Auftrag, Ticket, Sprache) muss hier durch, bevor ein Weg sie sieht.
// Die Passkey-Sitzung und die Identität prüft der Verteiler in server/http/server.mjs schon vorher (sonst 401/403).
// Hier: Schalter „schreiben“ der Instanz, Herkunft (Origin Pflicht, Sec-Fetch-Site falls gesendet) und Inhaltstyp.
// Die Häufigkeit prüft server/schreiben/routen.mjs, weil sie die Sitzung braucht.

/** Identitätsquellen, mit denen geschrieben werden darf (Erlaubt-Liste): Tailscale, „keine“ nur für lokale Tests. */
const SCHREIB_QUELLEN = ['tailscale', 'keine'];

/** Darf diese Instanz schreiben? Nur mit eingeschaltetem Schalter und erlaubter Quelle – nie mit Cloudflare Access (zweite Sperre zur Laufzeit). */
export function schreibenErlaubt(config) {
  return config?.schreiben?.aktiv === true && SCHREIB_QUELLEN.includes(config.auth?.quelle);
}

const TYP = {
  json: /^application\/json\s*(;|$)/i,
  ton: /^audio\/[a-z0-9.+-]+\s*(;|$)/i,
};

/**
 * Prüft eine schreibende Anfrage. Liefert null (durchlassen) oder { status, fehler }.
 * Reihenfolge: nur_lesen 403 · Origin fehlt oder fremd 403 herkunft · Sec-Fetch-Site nicht same-origin 403 herkunft · Inhaltstyp 415.
 */
export function pruefeSchreibAnfrage(req, config, { art = 'json' } = {}) {
  if (!schreibenErlaubt(config)) return { status: 403, fehler: 'nur_lesen' };
  if (req.headers.origin !== config.auth.origin) return { status: 403, fehler: 'herkunft' };
  const seite = req.headers['sec-fetch-site'];
  if (seite !== undefined && seite !== 'same-origin') return { status: 403, fehler: 'herkunft' };
  const muster = TYP[art];
  if (!muster || !muster.test(String(req.headers['content-type'] || ''))) return { status: 415, fehler: 'inhaltstyp' };
  return null;
}
