// Einmal-Ticket, Seite des Passkeys (Aufgabe 7): öffentliche Schlüssel der hinterlegten Passkeys als JWK und die
// Schlüsseldatei für die Deploy-Wache (<zustand>/ticket-schluessel.json). Die Wache prüft damit die Unterschrift
// über den Ticket-Inhalt (werkzeuge/ticket.cjs, pruefeUnterschrift) – sie liest nie die Passkey-Datei selbst.
// Die Datei schreibt nur die schreibende Instanz (Schalter „schreiben“, Quelle tailscale): beim Start, nach jeder
// Registrierung und nach jedem Entfernen eines Passkeys (auch über das Kommando „passkeys --entfernen“).
// Zum Prüfen von Freigaben (Kern, Wege) nimmt die schreibende Instanz ihre eigenen Passkeys, die lesende die Schlüsseldatei
// der schreibenden aus `ticket_schluessel_datei`; ohne sie ist der Stand eines freigegebenen Tickets „unbekannt“.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { decodeCredentialPublicKey } from '@simplewebauthn/server/helpers';
import { schreibenErlaubt } from '../schreiben/tor.mjs';

export const TICKET_SCHLUESSEL = 'ticket-schluessel';
export const SCHLUESSEL_SCHEMA = 'cockpit.ticket-schluessel/1';

// COSE (RFC 9053): kty 1 = 2 (EC2), alg 3 = -7 (ES256), crv -1 = 1 (P-256), x -2, y -3
const COSE = { kty: 1, alg: 3, crv: -1, x: -2, y: -3 };

/** COSE-Schlüssel (base64url, wie in der Passkey-Datei) → JWK; nur EC2 mit P-256 und ES256, sonst null. */
export function coseZuJwk(oeffentlich) {
  try {
    if (typeof oeffentlich !== 'string' || !oeffentlich || !/^[A-Za-z0-9_-]+$/.test(oeffentlich)) return null;
    const k = decodeCredentialPublicKey(new Uint8Array(Buffer.from(oeffentlich, 'base64url')));
    if (!k || typeof k.get !== 'function') return null;
    if (k.get(COSE.kty) !== 2 || k.get(COSE.alg) !== -7 || k.get(COSE.crv) !== 1) return null;
    const x = k.get(COSE.x); const y = k.get(COSE.y);
    if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) return null;
    const jwk = { kty: 'EC', crv: 'P-256', x: Buffer.from(x).toString('base64url'), y: Buffer.from(y).toString('base64url') };
    crypto.createPublicKey({ key: jwk, format: 'jwk' }); // Punkt liegt auf der Kurve, sonst Fehler
    return jwk;
  } catch {
    return null;
  }
}

/** Inhalt der Schlüsseldatei aus den hinterlegten Passkeys (Schlüssel ohne passendes Format fallen weg). */
export function ticketSchluessel(config, zustand) {
  const daten = zustand.lies('passkeys', { schluessel: [] });
  const liste = daten && Array.isArray(daten.schluessel) ? daten.schluessel : [];
  return {
    schema: SCHLUESSEL_SCHEMA, rp_id: config.auth.rp_id, origin: config.auth.origin,
    schluessel: liste.map((s) => ({ id: s && s.id, jwk: coseZuJwk(s && s.oeffentlich) })).filter((s) => typeof s.id === 'string' && s.jwk),
  };
}

/** Schreibt die Schlüsseldatei (600, atomar über den Zustand) – nur auf der schreibenden Instanz. true = geschrieben. */
export function schreibeTicketSchluessel(config, zustand) {
  if (!schreibenErlaubt(config)) return false;
  zustand.schreibe(TICKET_SCHLUESSEL, ticketSchluessel(config, zustand));
  return true;
}

/** Schlüsseldatei lesen (dieselbe Datei, die die Wache liest); fehlt oder kaputt → null. */
export function liesTicketSchluessel(zustand) {
  const s = zustand.lies(TICKET_SCHLUESSEL, null);
  return s && typeof s === 'object' && Array.isArray(s.schluessel) ? s : null;
}

const MAX_DATEI = 64 * 1024;

/**
 * Schlüssel zum Prüfen von Ticket-Freigaben: schreibende Instanz → eigene Passkeys; lesende Instanz → Schlüsseldatei aus
 * `config.ticket_schluessel_datei` (nur lesen, höchstens 64 KB). Fehlt sie oder ist sie unlesbar → null (Stand unbekannt).
 */
export function pruefSchluessel(config, zustand) {
  if (schreibenErlaubt(config)) return ticketSchluessel(config, zustand);
  if (!config.ticket_schluessel_datei) return null;
  try {
    const st = fs.statSync(config.ticket_schluessel_datei);
    if (!st.isFile() || st.size > MAX_DATEI) return null;
    const s = JSON.parse(fs.readFileSync(config.ticket_schluessel_datei, 'utf8'));
    return s && typeof s === 'object' && Array.isArray(s.schluessel) ? s : null;
  } catch {
    return null;
  }
}
