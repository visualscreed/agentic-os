// Hilfen für Ticket-Tests: Passkey-Antwort des Test-Geräts in das Format der Freigabe bringen, Schlüsseldatei bilden,
// eine Freigabe mit Ticket per Kommando anlegen und freigeben.
import { createRequire } from 'node:module';
import { inboxKommando, liesEintrag } from '../hilfen.mjs';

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

/**
 * Legt per Kommando eine Freigabe mit Ticket an (Aktion aus `bewacht`), unterschreibt die Challenge mit `geraet`
 * und ruft `ticket-freigabe`. `cwd` ist der Arbeitsordner des Agenten (für Skript-Befehle); `melde` geht an das Gerät
 * (z. B. `{ andererSchluessel: true }` für eine gefälschte Unterschrift). Gibt die Kennung zurück.
 */
export function freigabeMitTicket(heim, geraet, { befehl, projekt = 'alpha', ausgestellt, freigegeben, cwd, melde = {} }) {
  const aktion = T.bewacht(befehl)?.aktion;
  if (!aktion) throw new Error(`kein bewachter Befehl: ${befehl}`);
  const a = inboxKommando(heim, ['freigabe', '--agent', 'coder', '--projekt', projekt, '--titel', `Freigabe ${aktion}`, '--text', 'Bitte freigeben.',
    '--ticket', aktion, '--befehl', befehl], { cwd });
  if (a.code !== 0) throw new Error(`Anlegen fehlgeschlagen (${a.code}): ${a.fehler}`);
  const id = a.aus;
  const e = liesEintrag(heim, id);
  const t = { id, projekt: e.projekt, aktion: e.ticket.aktion, befehl: e.ticket.befehl, ausgestellt, skript_sha256: e.ticket.skript_sha256 };
  const f = inboxKommando(heim, ['ticket-freigabe', id, '--ausgestellt', ausgestellt, '--freigegeben', freigegeben], { eingabe: JSON.stringify(unterschriftVon(geraet, t, melde)) });
  if (f.code !== 0) throw new Error(`ticket-freigabe fehlgeschlagen (${f.code}): ${f.fehler}`);
  return id;
}
