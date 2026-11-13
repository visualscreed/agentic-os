// Passkey-Anmeldung (WebAuthn) mit @simplewebauthn/server. Ein Mandant = ein Nutzer mit einem oder mehreren Passkeys.
// Registrierung nur mit gültiger Einmal-Einladung (oder direkt danach für den Ersatz-Passkey), siehe server/http/auth.mjs.
import crypto from 'node:crypto';
import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';

const VORGANG_MS = 5 * 60 * 1000;

export function erstellePasskeys({ config, zustand, uhr = () => Date.now() }) {
  const vorgaenge = new Map(); // id → { challenge, art, ablauf }
  const lies = () => zustand.lies('passkeys', { nutzer: null, schluessel: [] });
  const nutzerId = (daten) => { if (!daten.nutzer) { daten.nutzer = crypto.randomBytes(16).toString('base64url'); zustand.schreibe('passkeys', daten); } return daten.nutzer; };

  function merke(challenge, art) {
    const t = uhr();
    for (const [k, v] of vorgaenge) if (v.ablauf < t) vorgaenge.delete(k);
    // Bei sehr vielen offenen Vorgängen fällt nur der älteste weg, nie alle auf einmal (Befund G3).
    while (vorgaenge.size >= 200) vorgaenge.delete(vorgaenge.keys().next().value);
    const id = crypto.randomBytes(16).toString('base64url');
    vorgaenge.set(id, { challenge, art, ablauf: t + VORGANG_MS });
    return id;
  }
  function nimm(id, art) {
    const v = vorgaenge.get(id);
    vorgaenge.delete(id);
    return v && v.art === art && v.ablauf >= uhr() ? v.challenge : null;
  }

  const anzahl = () => lies().schluessel.length;
  /** Gibt es diesen Passkey noch? Liest den Zustand jedes Mal neu: Das Kommando „passkeys --entfernen“ läuft in einem anderen Prozess. */
  const kennt = (id) => typeof id === 'string' && id.length > 0 && lies().schluessel.some((s) => s.id === id);

  async function registrierungOptionen() {
    const daten = lies();
    const optionen = await generateRegistrationOptions({
      rpName: config.auth.rp_name, rpID: config.auth.rp_id,
      userName: config.anzeige_name, userDisplayName: config.anzeige_name, userID: Buffer.from(nutzerId(daten), 'base64url'),
      attestationType: 'none',
      excludeCredentials: daten.schluessel.map((s) => ({ id: s.id, transports: s.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    return { vorgang: merke(optionen.challenge, 'registrierung'), optionen };
  }

  async function registrierungPruefen(vorgang, antwort, name) {
    const challenge = nimm(vorgang, 'registrierung');
    if (!challenge) return { ok: false, grund: 'vorgang_abgelaufen' };
    let r;
    try { r = await verifyRegistrationResponse({ response: antwort, expectedChallenge: challenge, expectedOrigin: config.auth.origin, expectedRPID: config.auth.rp_id, requireUserVerification: true }); }
    catch { return { ok: false, grund: 'pruefung_fehlgeschlagen' }; }
    if (!r.verified || !r.registrationInfo) return { ok: false, grund: 'pruefung_fehlgeschlagen' };
    const c = r.registrationInfo.credential;
    const daten = lies();
    if (daten.schluessel.some((s) => s.id === c.id)) return { ok: false, grund: 'schon_vorhanden' };
    daten.schluessel.push({
      id: c.id, oeffentlich: Buffer.from(c.publicKey).toString('base64url'), zaehler: c.counter, transports: c.transports || [],
      name: String(name || 'Passkey').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 40) || 'Passkey',
      erstellt: new Date(uhr()).toISOString(), zuletzt: null, gesichert: r.registrationInfo.credentialBackedUp === true,
    });
    zustand.schreibe('passkeys', daten);
    return { ok: true, anzahl: daten.schluessel.length, id: c.id };
  }

  function entferne(id) {
    const daten = lies();
    const vorher = daten.schluessel.length;
    daten.schluessel = daten.schluessel.filter((s) => s.id !== id);
    if (daten.schluessel.length !== vorher) zustand.schreibe('passkeys', daten);
    return vorher - daten.schluessel.length;
  }
  const liste = () => lies().schluessel.map((s) => ({ name: s.name, erstellt: s.erstellt, zuletzt: s.zuletzt, gesichert: s.gesichert, kennung: s.id.slice(0, 8) }));

  async function anmeldungOptionen() {
    // Nur die hier hinterlegten Passkeys anbieten: Liegt auf dem Gerät noch ein alter Passkey für dieselbe Adresse
    // (z. B. nach neuer Einrichtung), wird er gar nicht erst zur Auswahl gestellt.
    const allowCredentials = lies().schluessel.map((s) => ({ id: s.id, transports: s.transports }));
    const optionen = await generateAuthenticationOptions({ rpID: config.auth.rp_id, userVerification: 'required', allowCredentials });
    return { vorgang: merke(optionen.challenge, 'anmeldung'), optionen };
  }

  async function anmeldungPruefen(vorgang, antwort) {
    const challenge = nimm(vorgang, 'anmeldung');
    if (!challenge) return { ok: false, grund: 'vorgang_abgelaufen' };
    const daten = lies();
    const s = daten.schluessel.find((x) => antwort && x.id === antwort.id);
    if (!s) return { ok: false, grund: 'passkey_unbekannt' };
    let r;
    try {
      r = await verifyAuthenticationResponse({
        response: antwort, expectedChallenge: challenge, expectedOrigin: config.auth.origin, expectedRPID: config.auth.rp_id, requireUserVerification: true,
        credential: { id: s.id, publicKey: new Uint8Array(Buffer.from(s.oeffentlich, 'base64url')), counter: s.zaehler, transports: s.transports },
      });
    } catch { return { ok: false, grund: 'pruefung_fehlgeschlagen' }; }
    if (!r.verified) return { ok: false, grund: 'pruefung_fehlgeschlagen' };
    s.zaehler = r.authenticationInfo.newCounter;
    s.zuletzt = new Date(uhr()).toISOString();
    zustand.schreibe('passkeys', daten);
    return { ok: true, id: s.id };
  }

  return { anzahl, kennt, liste, entferne, registrierungOptionen, registrierungPruefen, anmeldungOptionen, anmeldungPruefen };
}
