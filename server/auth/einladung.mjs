// Einmal-Einladung für die Passkey-Registrierung: 10 Minuten gültig, nur einmal verwendbar.
// Das Kommando „agentic-os einladung <mandant>“ erzeugt sie am Server; im Zustand liegt nur der SHA-256 des Tokens.
import crypto from 'node:crypto';

export const GUELTIG_MS = 10 * 60 * 1000;
const hashVon = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

export function erzeugeEinladung(zustand, uhr = () => Date.now()) {
  const t = uhr();
  const alle = zustand.lies('einladungen', {});
  for (const [h, e] of Object.entries(alle)) if (t - e.erstellt > 24 * 3600 * 1000) delete alle[h];
  const token = crypto.randomBytes(32).toString('base64url');
  alle[hashVon(token)] = { erstellt: t, ablauf: t + GUELTIG_MS, benutzt: null };
  zustand.schreibe('einladungen', alle);
  return { token, ablauf: t + GUELTIG_MS };
}

/** Liefert { ok, ablauf } – ok nur, wenn die Einladung existiert, nicht abgelaufen und unbenutzt ist. */
export function pruefeEinladung(zustand, token, uhr = () => Date.now()) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return { ok: false, grund: 'ungueltig' };
  const e = zustand.lies('einladungen', {})[hashVon(token)];
  if (!e) return { ok: false, grund: 'ungueltig' };
  if (e.benutzt) return { ok: false, grund: 'benutzt' };
  if (uhr() > e.ablauf) return { ok: false, grund: 'abgelaufen' };
  return { ok: true, ablauf: e.ablauf };
}

export function verbraucheEinladung(zustand, token, uhr = () => Date.now()) {
  const alle = zustand.lies('einladungen', {});
  const e = alle[hashVon(token)];
  if (!e || e.benutzt || uhr() > e.ablauf) return false;
  e.benutzt = uhr();
  zustand.schreibe('einladungen', alle);
  return true;
}
