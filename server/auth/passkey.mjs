// Passkey-Anmeldung (WebAuthn) mit @simplewebauthn/server. Ein Mandant = ein Nutzer mit einem oder mehreren Passkeys.
// Registrierung nur mit gültiger Einmal-Einladung (oder direkt danach für den Ersatz-Passkey), siehe server/http/auth.mjs.
// Phase 2: Unterschrift eines Einmal-Tickets (ticketOptionen/ticketPruefen) – die Challenge sind die Bytes des
// Ticket-Inhalts (werkzeuge/ticket.cjs, challengeBytes), der Vorgang gilt CHALLENGE_MIN Minuten. Nach jeder Änderung der
// Passkeys wird die Schlüsseldatei für die Deploy-Wache neu geschrieben (server/auth/ticket.mjs).
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';
import { schreibeTicketSchluessel, coseZuJwk } from './ticket.mjs';

const { CHALLENGE_MIN } = createRequire(import.meta.url)('../../werkzeuge/ticket.cjs');
const VORGANG_MS = 5 * 60 * 1000;
const TICKET_VORGANG_MS = CHALLENGE_MIN * 60 * 1000;

export function erstellePasskeys({ config, zustand, uhr = () => Date.now() }) {
  const vorgaenge = new Map(); // id → { challenge, art, ablauf }
  const lies = () => zustand.lies('passkeys', { nutzer: null, schluessel: [] });
  const nutzerId = (daten) => { if (!daten.nutzer) { daten.nutzer = crypto.randomBytes(16).toString('base64url'); zustand.schreibe('passkeys', daten); } return daten.nutzer; };

  function merke(challenge, art, dauer = VORGANG_MS) {
    const t = uhr();
    for (const [k, v] of vorgaenge) if (v.ablauf < t) vorgaenge.delete(k);
    // Bei sehr vielen offenen Vorgängen fällt nur der älteste weg, nie alle auf einmal (Befund G3).
    while (vorgaenge.size >= 200) vorgaenge.delete(vorgaenge.keys().next().value);
    const id = crypto.randomBytes(16).toString('base64url');
    vorgaenge.set(id, { challenge, art, ablauf: t + dauer });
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
    schreibeTicketSchluessel(config, zustand);
    return { ok: true, anzahl: daten.schluessel.length, id: c.id };
  }

  function entferne(id) {
    const daten = lies();
    const vorher = daten.schluessel.length;
    daten.schluessel = daten.schluessel.filter((s) => s.id !== id);
    if (daten.schluessel.length !== vorher) { zustand.schreibe('passkeys', daten); schreibeTicketSchluessel(config, zustand); }
    return vorher - daten.schluessel.length;
  }
  const liste = () => lies().schluessel.map((s) => ({ name: s.name, erstellt: s.erstellt, zuletzt: s.zuletzt, gesichert: s.gesichert, kennung: s.id.slice(0, 8) }));

  /**
   * Nur die hier hinterlegten Passkeys anbieten (ein alter Passkey für dieselbe Adresse steht nicht zur Auswahl).
   * `nurEs256`: für Tickets nur Passkeys, die die Wache prüfen kann (EC2/P-256/ES256, coseZuJwk).
   */
  const erlaubte = (nurEs256 = false) => lies().schluessel.filter((s) => !nurEs256 || coseZuJwk(s.oeffentlich) !== null).map((s) => ({ id: s.id, transports: s.transports }));

  async function anmeldungOptionen() {
    const optionen = await generateAuthenticationOptions({ rpID: config.auth.rp_id, userVerification: 'required', allowCredentials: erlaubte() });
    return { vorgang: merke(optionen.challenge, 'anmeldung'), optionen };
  }

  /** Prüft eine Antwort von navigator.credentials.get() gegen die gemerkte Challenge; Zähler und „zuletzt“ werden aktualisiert. */
  async function pruefeAntwort(challenge, antwort) {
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

  async function anmeldungPruefen(vorgang, antwort) {
    const challenge = nimm(vorgang, 'anmeldung');
    if (!challenge) return { ok: false, grund: 'vorgang_abgelaufen' };
    return pruefeAntwort(challenge, antwort);
  }

  /**
   * Optionen für die Unterschrift eines Einmal-Tickets. `challenge` sind die Bytes aus challengeBytes(t) (F5: Bytes, nicht
   * der Text); in den Optionen steht sie als base64url, also genau ticketChallenge(t). Vorgang: CHALLENGE_MIN Minuten.
   */
  async function ticketOptionen(challenge) {
    if (!(challenge instanceof Uint8Array) || challenge.length !== 32) throw new TypeError('Ticket-Challenge fehlt');
    const optionen = await generateAuthenticationOptions({ rpID: config.auth.rp_id, userVerification: 'required', allowCredentials: erlaubte(true), challenge: new Uint8Array(challenge) });
    return { vorgang: merke(optionen.challenge, 'ticket', TICKET_VORGANG_MS), optionen };
  }

  /**
   * Prüft die Unterschrift über die Ticket-Challenge des Vorgangs (= ticketChallenge(t)), Nutzerprüfung Pflicht.
   * Liefert die Unterschrift im Format der Freigabe ({ id, authenticator_data, client_data_json, signatur }).
   */
  async function ticketPruefen(vorgang, antwort) {
    const challenge = nimm(vorgang, 'ticket');
    if (!challenge) return { ok: false, grund: 'vorgang_abgelaufen' };
    const r = await pruefeAntwort(challenge, antwort);
    if (!r.ok) return r;
    // Felder ohne Auffüll-Zeichen (so verlangt sie das Schema der Freigabe); geprüft sind sie oben schon.
    const a = antwort.response;
    const roh = (x) => String(x).replace(/=+$/, '');
    return { ok: true, unterschrift: { id: r.id, authenticator_data: roh(a.authenticatorData), client_data_json: roh(a.clientDataJSON), signatur: roh(a.signature) } };
  }

  return { anzahl, kennt, liste, entferne, registrierungOptionen, registrierungPruefen, anmeldungOptionen, anmeldungPruefen, ticketOptionen, ticketPruefen };
}
