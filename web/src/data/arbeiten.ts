// D1k „Im Cockpit arbeiten“ – reine UI-Logik (ohne React, ohne Netz), geprüft in tests/arbeiten.test.mjs (F10):
// Ziel von „+“, wer antworten darf, Eingabe prüfen, Fehler- und Konflikt-Texte, Zustell-Zeile, Restzeit, Gerätename, Zustell-Wache.
// Texte nach SPEC D1k 3.3 und 15.2 (Du-Form).
import type { InboxEintrag, Zustellung } from '../api/typen';
import { time } from '../lib/time.ts';

/** Kurzfeld: höchstens so viele Zeichen (SPEC 3.2, gleicher Wert im Server) */
export const MAX_ZEICHEN = 600;

/** Wo „+“ gedrückt wurde: HQ-Knopf, „+ Aufgabe“ im Projekt, Taste A (im Fokus eines Projekts oder ohne). */
export type AuftragOrt = { art: 'hq' } | { art: 'projekt'; slug: string } | { art: 'taste'; fokus: string | null };
/** Ziel eines Auftrags folgt fest aus dem Ort (K3, K-H2): Projekt → dieses Projekt, Taste A → Projekt im Fokus, sonst 'hq'. */
export function auftragZiel(ort: AuftragOrt): string {
  if (ort.art === 'projekt') return ort.slug;
  if (ort.art === 'taste') return ort.fokus ?? 'hq';
  return 'hq';
}

/** F12: Antwortfeld nur bei offenen Fragen, Freigaben und Infos ohne Ticket; Aufträge bekommen keine Antwort. */
export const kannAntworten = (e: InboxEintrag): boolean => e.status === 'offen' && !e.ticket && e.art !== 'auftrag';

/** Eingabe vor dem Senden: ohne Wahl ist Text Pflicht, mit Wahl optional; höchstens MAX_ZEICHEN. */
export function pruefeEingabe({ option, text }: { option: string | null; text: string }): null | 'leer' | 'zu_lang' {
  if (text.length > MAX_ZEICHEN) return 'zu_lang';
  if (!option && !text.trim()) return 'leer';
  return null;
}

/** Fehler beim Senden (nichts gespeichert bzw. nichts freigegeben). Der Text im Feld bleibt stehen. */
export type SendeFehlerArt = 'netz' | 'geheimnis' | 'gesperrt' | 'zu_oft' | 'nur_lesen' | 'geaendert' | 'abgebrochen' | 'passkey' | 'sonst';
export interface SendeFehler { art: SendeFehlerArt; text: string }

const codeVon = (e: unknown) => { const c = (e as { code?: unknown } | null)?.code; return typeof c === 'string' ? c : ''; };
const statusVon = (e: unknown) => { const s = (e as { status?: unknown } | null)?.status; return typeof s === 'number' ? s : 0; };

const TEXT_FRAGE_GEAENDERT = 'Die Frage wurde inzwischen geändert. Bitte lies sie neu.';
const TEXT_TICKET_GEAENDERT = 'Das Ticket wurde inzwischen geändert. Bitte lies es neu. Nichts wurde freigegeben.';

/** Fehlercode des Servers (ApiFehler) oder Netzfehler → Art und Text. `geraet` = „Face ID“, „Touch ID“ oder „Passkey“ (passkeyName). */
export function fehlerText(e: unknown, geraet = 'Passkey'): SendeFehler {
  const code = codeVon(e);
  if (code === 'geheimnis') return { art: 'geheimnis', text: 'Nicht gesendet: Der Text sieht aus wie ein Passwort oder Schlüssel. Bitte ohne ihn senden.' };
  if (code === 'gesperrt') return { art: 'gesperrt', text: 'Nicht gesendet: Der Text enthält ein gesperrtes Thema.' };
  if (code === 'zu_oft' || statusVon(e) === 429) return { art: 'zu_oft', text: 'Nicht gesendet: zu viele Anfragen. Bitte in einer halben Minute erneut senden.' };
  if (code === 'nur_lesen') return { art: 'nur_lesen', text: 'Nicht gesendet: Diese Adresse ist nur zum Lesen. Antworten geht nur über Tailscale.' };
  if (code === 'frage_geaendert') return { art: 'geaendert', text: TEXT_FRAGE_GEAENDERT };
  if (code === 'ticket_geaendert') return { art: 'geaendert', text: TEXT_TICKET_GEAENDERT };
  if (code === 'schon_verbraucht') return { art: 'geaendert', text: 'Das Ticket ist schon benutzt. Nichts wurde freigegeben.' };
  if (code === 'passkey_abgebrochen') return { art: 'abgebrochen', text: `${geraet} abgebrochen. Nichts wurde freigegeben.` };
  if (code === 'passkey') return { art: 'passkey', text: `Die Bestätigung mit ${geraet} hat nicht geklappt. Nichts wurde freigegeben.` };
  if (e instanceof TypeError) return { art: 'netz', text: 'Nicht gesendet: keine Verbindung zum Cockpit. Dein Text ist noch da.' };
  return { art: 'sonst', text: 'Nicht gesendet: Das Cockpit hat die Anfrage abgelehnt. Dein Text ist noch da.' };
}

/** Hilft ein zweiter Versuch mit demselben Inhalt? Nicht bei Geheimnis, Sperre, nur lesen und geändertem Eintrag. */
export const nochmalMoeglich = (f: SendeFehler) => f.art === 'netz' || f.art === 'zu_oft' || f.art === 'abgebrochen' || f.art === 'passkey' || f.art === 'sonst';

/** Ausgang einer Sendung, die nicht geklappt hat:
 *  konflikt  – schon beantwortet bzw. Ticket schon benutzt: der aktuelle Eintrag ersetzt die Anzeige (konfliktText)
 *  geaendert – die angezeigte Frage bzw. das Ticket lautet inzwischen anders: neu lesen, nichts wurde gesendet bzw. freigegeben
 *  fehler    – alles andere (Fehlerzeile, fehlerText) */
export type SendeErgebnis =
  | { art: 'konflikt'; eintrag: InboxEintrag }
  | { art: 'geaendert'; eintrag: InboxEintrag; text: string }
  | { art: 'fehler'; fehler: SendeFehler };
export function sendeErgebnis(e: unknown, geraet = 'Passkey'): SendeErgebnis {
  const code = codeVon(e);
  const daten = (e as { daten?: unknown } | null)?.daten;
  const roh = daten && typeof daten === 'object' ? (daten as { eintrag?: unknown }).eintrag : null;
  const eintrag = roh && typeof roh === 'object' ? (roh as InboxEintrag) : null;
  if (statusVon(e) === 409 && eintrag) {
    if (code === 'schon_beantwortet' || code === 'schon_verbraucht') return { art: 'konflikt', eintrag };
    if (code === 'frage_geaendert') return { art: 'geaendert', eintrag, text: TEXT_FRAGE_GEAENDERT };
    if (code === 'ticket_geaendert') return { art: 'geaendert', eintrag, text: TEXT_TICKET_GEAENDERT };
  }
  return { art: 'fehler', fehler: fehlerText(e, geraet) };
}

/** Warnzeile bei 409 „schon beantwortet“: wo und wann, und der eigene Entwurf, der nicht gesendet wurde (SPEC 3.3). */
export function konfliktText(vorhanden: Pick<InboxEintrag, 'antwort'>, entwurf: string): string {
  const e = entwurf.trim();
  const nicht = `Deine Antwort wurde nicht gesendet${e ? `: „${e}“` : ''}.`;
  const a = vorhanden.antwort;
  if (!a) return `Der Eintrag wurde inzwischen geändert. ${nicht}`;
  return `Schon beantwortet, ${a.kanal === 'cockpit' ? 'im Cockpit auf einem anderen Gerät' : 'in der Claude-App'} um ${time(a.zeit)}. ${nicht}`;
}

/** Zustell-Zeile: Gesendet → wird geweckt → angekommen bzw. nicht erreicht (K4). Ohne Ziel (sitzung null) wurde niemand geweckt. */
export function zustellText(z: Zustellung): { stufe: 'weckt' | 'angekommen' | 'nicht_erreicht'; haupt: string; zusatz: string | null } {
  const s = z.sitzung || 'die Sitzung';
  if (z.status === 'angekommen') return { stufe: 'angekommen', haupt: `Angekommen bei ${s} ${time(z.zeit)}`, zusatz: null };
  if (z.status === 'nicht_erreicht') return { stufe: 'nicht_erreicht', haupt: z.sitzung ? `Gespeichert, aber ${z.sitzung} hat nicht reagiert.` : 'Gespeichert, aber keine Sitzung erreicht.', zusatz: 'Die Sitzung sieht es beim nächsten Start. Nichts ist verloren.' };
  return { stufe: 'weckt', haupt: `${s} wird geweckt …`, zusatz: null };
}

/** Restzeit eines freigegebenen Tickets in ganzen Minuten (aufgerundet, nie negativ; ungültige Zeit → 0). */
export const restMinuten = (gueltig_bis: string, jetzt: number): number => { const m = Math.ceil((Date.parse(gueltig_bis) - jetzt) / 60000); return Number.isFinite(m) ? Math.max(0, m) : 0; };

/** Name der Bestätigung am Gerät (K12): iPhone/iPad (auch iPad im Desktop-Modus) „Face ID“, Mac „Touch ID“, sonst „Passkey“. */
export function passkeyName(ua: string, maxTouchPoints: number): 'Face ID' | 'Touch ID' | 'Passkey' {
  if (/iPhone|iPad/.test(ua) || (maxTouchPoints > 1 && /Macintosh/.test(ua))) return 'Face ID';
  return /Macintosh/.test(ua) ? 'Touch ID' : 'Passkey';
}

/** Zustell-Wache: Takt und Höchstdauer des schnellen Nachladens von /api/kern (SPEC 9). */
export const WACHE_TAKT_MS = 1200;
export const WACHE_MAX_MS = 60000;
/** Was die Wache beobachtet: Kennungen mit Zustellung „gespeichert“ oder freigegebenem Ticket ('' = nichts).
 *  Ändert sich der Wert (neuer Fall), beginnen die 60 s neu. */
export const beobachtet = (inbox: InboxEintrag[]): string =>
  inbox.filter((e) => e.zustellung?.status === 'gespeichert' || e.ticket?.zustand === 'freigegeben').map((e) => e.id).sort().join(' ');
