// Hilfen für Ticket-Tests: Passkey-Antwort des Test-Geräts in das Format der Freigabe bringen, Schlüsseldatei bilden.
import { createRequire } from 'node:module';

const T = createRequire(import.meta.url)('../../werkzeuge/ticket.cjs');

/** Unterschreibt die Challenge des Tickets `t` mit dem Test-Gerät; `opts` gehen an `geraet.melde` (Abweichungen für Tests). */
export function unterschriftVon(geraet, t, opts = {}) {
  const a = geraet.melde({ challenge: T.ticketChallenge(t) }, opts);
  return { id: a.id, authenticator_data: a.response.authenticatorData, client_data_json: a.response.clientDataJSON, signatur: a.response.signature };
}

/** Schlüsseldatei mit genau dem Schlüssel dieses Geräts. */
export function schluesselVon(geraet) {
  return { rp_id: geraet.rpId, origin: geraet.origin, schluessel: [{ id: geraet.id, jwk: geraet.jwk }] };
}
