// Anmeldung mit Passkey (WebAuthn). Die Prüfung macht der Server; hier läuft nur die Abfrage am Gerät.
import { browserSupportsWebAuthn, startAuthentication, startRegistration, WebAuthnError, type AuthenticationResponseJSON } from '@simplewebauthn/browser';
import { ApiFehler, sende } from './client.ts';

type AnmeldeOptionen = Parameters<typeof startAuthentication>[0]['optionsJSON'];
type RegistrierOptionen = Parameters<typeof startRegistration>[0]['optionsJSON'];
export interface Vorbereitung<T> { vorgang: string; optionen: T; geholt: number }
export interface RegistrierVorbereitung extends Vorbereitung<RegistrierOptionen> { ablauf: string }

export const passkeysMoeglich = () => browserSupportsWebAuthn();

/** Holt die Abfrage vorab. So startet die Geräte-Abfrage direkt beim Tippen (Safari verlangt die Nutzergeste). */
export async function bereiteAnmeldungVor(): Promise<Vorbereitung<AnmeldeOptionen>> {
  const o = await sende<{ vorgang: string; optionen: AnmeldeOptionen }>('/auth/anmeldung/optionen', {});
  return { ...o, geholt: Date.now() };
}
export async function bereiteRegistrierungVor(einladung: string | null): Promise<RegistrierVorbereitung> {
  const o = await sende<{ vorgang: string; optionen: RegistrierOptionen; ablauf: string }>('/auth/registrierung/optionen', einladung ? { einladung } : {});
  return { ...o, geholt: Date.now() };
}
/** Der Server hält einen Vorgang 5 Minuten; nach 4 Minuten holen wir lieber neu. */
export const nochFrisch = (v: { geholt: number } | null): v is { geholt: number } => !!v && Date.now() - v.geholt < 4 * 60 * 1000;

export async function meldeAn(v: Vorbereitung<AnmeldeOptionen>): Promise<void> {
  const antwort = await startAuthentication({ optionsJSON: v.optionen });
  await sende('/auth/anmeldung/pruefen', { vorgang: v.vorgang, antwort });
}
export async function registriere(v: RegistrierVorbereitung, einladung: string | null, name: string): Promise<{ anzahl: number }> {
  const antwort = await startRegistration({ optionsJSON: v.optionen });
  return sende<{ ok: boolean; anzahl: number }>('/auth/registrierung/pruefen', { ...(einladung ? { einladung } : {}), vorgang: v.vorgang, antwort, name });
}

/** D1k – Einmal-Ticket: Unterschrift am Gerät über die Challenge des Servers (schreiben.ticketChallenge). Abbruch am Gerät
 *  (NotAllowedError, auch Zeitablauf des Systemdialogs, oder AbortError) wird zu ApiFehler 400 „passkey_abgebrochen“ wie beim Server. */
export async function unterschreibeTicket(optionen: AnmeldeOptionen): Promise<AuthenticationResponseJSON> {
  try { return await startAuthentication({ optionsJSON: optionen }); } catch (e) {
    const name = (e as { name?: unknown })?.name;
    if (name === 'NotAllowedError' || name === 'AbortError') throw new ApiFehler(400, 'passkey_abgebrochen');
    throw e;
  }
}

export type AuthFehler = 'abgebrochen' | 'fehlgeschlagen' | 'gesperrt' | 'nicht-freigegeben' | 'nicht-eingerichtet' | 'einladung-abgelaufen' | 'einladung-benutzt' | 'einladung-ungueltig' | 'schon-vorhanden' | 'verbindung';
/** Übersetzt Fehler des Geräts und des Servers in die Zustände der Anmeldeseite. */
export function deuteFehler(e: unknown): { art: AuthFehler; warten_s?: number } {
  if (e instanceof ApiFehler) {
    if (e.status === 429 || e.code === 'gesperrt') return { art: 'gesperrt', warten_s: Number(e.daten.warten_s) || 300 };
    if (e.code === 'tailscale_konto_nicht_freigegeben' || e.code === 'zugang_nicht_freigegeben') return { art: 'nicht-freigegeben' };
    if (e.code === 'nicht_eingerichtet') return { art: 'nicht-eingerichtet' };
    if (e.code === 'einladung_abgelaufen') return { art: 'einladung-abgelaufen' };
    if (e.code === 'einladung_benutzt') return { art: 'einladung-benutzt' };
    if (e.code.startsWith('einladung_')) return { art: 'einladung-ungueltig' };
    const s = Number(e.daten.gesperrt_s) || 0;
    return s > 0 ? { art: 'gesperrt', warten_s: s } : { art: 'fehlgeschlagen' };
  }
  if (e instanceof WebAuthnError) return { art: e.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED' ? 'schon-vorhanden' : 'abgebrochen' };
  if (e instanceof DOMException) return { art: e.name === 'InvalidStateError' ? 'schon-vorhanden' : 'abgebrochen' };
  return { art: 'verbindung' };
}
