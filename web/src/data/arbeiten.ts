// D1k „Im Cockpit arbeiten“ – reine UI-Logik (ohne React, ohne Netz), geprüft in tests/arbeiten.test.mjs (F10):
// Ziel von „+“, wer antworten darf, Eingabe prüfen, Fehler- und Konflikt-Texte, Zustell-Zeile, Restzeit, Gerätename, Zustell-Wache.
// Texte nach SPEC D1k 3.3 und 15.2 (Du-Form).
import type { InboxEintrag, Kern, Zustellung } from '../api/typen';
import { time } from '../lib/time.ts';
import { wartet } from './ableitungen.ts';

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

/** Ruf von „+“ (App-Zustand `auftrag`, n zählt bei jedem „+“ hoch): „Heute“ merkt sich beim Aufbau den aktuellen Zähler
 *  (auftragRufStart), damit eine noch offene Eingabe beim Zurückkommen nicht von selbst Ebene oder Blatt öffnet; nur ein neues „+“ zählt. */
export const auftragRufStart = (auftrag: { n: number } | null): number => auftrag?.n ?? 0;
export const auftragRufNeu = (auftrag: { n: number } | null, gesehen: number): boolean => !!auftrag && auftrag.n !== gesehen;

/** Entwurf einer Aufgabe je Ziel ('hq' oder Projekt-Slug), im App-Zustand gehalten: Schließen von Blatt oder Fokus-Ebene, Projektwechsel
 *  und ein erneutes „+“ verlieren ihn nicht. Leerer Text löscht den Eintrag; die Map wird nie verändert, nur ersetzt. */
export const entwurfVon = (entwuerfe: ReadonlyMap<string, string>, ziel: string): string => entwuerfe.get(ziel) ?? '';
export function mitEntwurf(entwuerfe: ReadonlyMap<string, string>, ziel: string, text: string): ReadonlyMap<string, string> {
  if (entwurfVon(entwuerfe, ziel) === text) return entwuerfe;
  const neu = new Map(entwuerfe);
  if (text) neu.set(ziel, text); else neu.delete(ziel);
  return neu;
}

/** „Als Nächstes“ bzw. „Wartet auf dich“ im Projekt (optional nur dieses Projekt): erste Karte. Die Karte, die gerade bearbeitet wird
 *  (`gehalten`), bleibt vorn, auch wenn sie nach dem Senden nicht mehr wartet – bis „Weiter zur nächsten“; sonst die erste aus `wartet`
 *  (offenes Ticket vor Überfälligem). Aufträge stehen hier nie, auch nicht gehalten. */
export function naechsteKarte(k: Kern, gehalten: string | null, projekt?: string): InboxEintrag | null {
  const h = gehalten ? k.inbox.find((e) => e.id === gehalten && e.art !== 'auftrag' && (!projekt || e.projekt === projekt)) : undefined;
  return h ?? wartet(k).find((e) => !projekt || e.projekt === projekt) ?? null;
}
/** Wie viele warten außer der ersten Karte („Weiter zur nächsten (N)“, „N weitere in der Inbox“) */
export function weitereAnzahl(k: Kern, gehalten: string | null, projekt?: string): number {
  const erste = naechsteKarte(k, gehalten, projekt);
  return wartet(k).filter((e) => e.id !== erste?.id && (!projekt || e.projekt === projekt)).length;
}

/** Inbox-Segmente (SPEC 7): Offen · Aufträge · Beantwortet · Erledigt. Aufträge stehen in jedem Status nur unter „Aufträge“
 *  (sie warten nie auf den Nutzer); „Erledigt“ umfasst auch Zurückgezogenes. */
export type InboxGruppe = 'offen' | 'auftraege' | 'beantwortet' | 'erledigt';
const GRUPPE_STATUS: Record<string, readonly string[]> = { offen: ['offen'], beantwortet: ['beantwortet'], erledigt: ['erledigt', 'zurueckgezogen'] };
export function inGruppe(e: InboxEintrag, gruppe: InboxGruppe | string): boolean {
  if (gruppe === 'auftraege') return e.art === 'auftrag';
  return e.art !== 'auftrag' && Object.hasOwn(GRUPPE_STATUS, gruppe) && GRUPPE_STATUS[gruppe].includes(e.status);
}
/** Zahl am Segment „Aufträge“: laufende Aufträge (Status offen) */
export const laufendeAuftraege = (liste: InboxEintrag[]): number => liste.filter((e) => e.art === 'auftrag' && e.status === 'offen').length;

/** Auftrag ohne Cockpit-Nachweis (Server: `echt` fehlt oder ist nicht true) → Chip „Nicht aus dem Cockpit“ */
export const auftragOhneNachweis = (e: InboxEintrag): boolean => e.art === 'auftrag' && e.echt !== true;
/** Antwort über den Kanal cockpit, die der Server nicht als echt bestätigt (`antwort_echt === false`) → Chip „Nicht aus dem Cockpit bestätigt“ */
export const antwortOhneNachweis = (e: InboxEintrag): boolean => e.antwort?.kanal === 'cockpit' && e.antwort_echt === false;

/** Entwurf nach einer geänderten Frage: Der Text bleibt. Die Wahl bleibt nur, wenn die neue Frage dieselbe Option hat – gleiche
 *  Kennung, Beschriftung und Beschreibung wie in der Frage, auf die gewählt wurde (`alt`). Lautet die Option anders, wird abgewählt:
 *  Sonst ginge ein Tipp auf „Antwort senden“ mit dem neuen Prüfwert auf eine andere Bedeutung durch. */
export function nachGeaendert(entwurf: { option: string | null; text: string }, neu: Pick<InboxEintrag, 'optionen'>, alt: Pick<InboxEintrag, 'optionen'>): { option: string | null; text: string } {
  const vorher = alt.optionen.find((o) => o.id === entwurf.option);
  const jetzt = neu.optionen.find((o) => o.id === entwurf.option);
  const gleich = !!vorher && !!jetzt && vorher.label === jetzt.label && (vorher.beschreibung ?? '') === (jetzt.beschreibung ?? '');
  return { option: gleich ? entwurf.option : null, text: entwurf.text };
}

/** Eingabe vor dem Senden: ohne Wahl ist Text Pflicht, mit Wahl optional; höchstens MAX_ZEICHEN. */
export function pruefeEingabe({ option, text }: { option: string | null; text: string }): null | 'leer' | 'zu_lang' {
  if (text.length > MAX_ZEICHEN) return 'zu_lang';
  if (!option && !text.trim()) return 'leer';
  return null;
}

/** Fehler beim Senden (nichts gespeichert bzw. nichts freigegeben). Der Text im Feld bleibt stehen. */
export type SendeFehlerArt = 'netz' | 'geheimnis' | 'gesperrt' | 'ziel' | 'zu_oft' | 'nur_lesen' | 'geaendert' | 'abgebrochen' | 'passkey' | 'sonst';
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
  // Auftrag an ein Ziel, das der Server nicht annimmt (nicht im Register oder gesperrt, etwa die Finanz-Sitzung): kein zweiter Versuch
  if (code === 'ziel') return { art: 'ziel', text: 'Nicht gesendet: An dieses Ziel kann das Cockpit keine Aufträge schicken. Dein Text ist noch da.' };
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
  return `Schon beantwortet, ${a.kanal === 'cockpit' ? 'im Cockpit' : 'in der Claude-App'} um ${time(a.zeit)}. ${nicht}`;
}

/** Eigener Entwurf als ein Text („Variante B – Bitte bis Freitag“): Beschriftung der gewählten Option und Text (getrimmt). */
export const entwurfText = (e: Pick<InboxEintrag, 'optionen'>, d: { option: string | null; text: string }): string =>
  [e.optionen.find((o) => o.id === d.option)?.label, d.text.trim()].filter(Boolean).join(' – ');

/** Was das Antwortfeld nach einer abgelehnten Sendung zeigt (Eingabe: sendeErgebnis des Fehlers):
 *  neu_lesen   – der Eintrag ist noch offen, lautet aber anders (409 frage_geaendert) oder hat eine neue Version
 *                (409 schon_beantwortet mit offenem Eintrag): der neue Eintrag ersetzt die Anzeige, der Entwurf bleibt (nachGeaendert)
 *  beantwortet – schon beantwortet: vorhandene Antwort mit Warnzeile, der Entwurf wurde nicht gesendet
 *  fehler      – Fehlerzeile, der Text bleibt im Feld */
export type AntwortAblehnung =
  | { art: 'neu_lesen'; eintrag: InboxEintrag; warnung: string; entwurf: { option: string | null; text: string } }
  | { art: 'beantwortet'; eintrag: InboxEintrag; warnung: string }
  | { art: 'fehler'; fehler: SendeFehler };
export function nachAblehnung(r: SendeErgebnis, alt: Pick<InboxEintrag, 'optionen'>, entwurf: { option: string | null; text: string }): AntwortAblehnung {
  if (r.art === 'fehler') return r;
  if (r.art === 'geaendert') return { art: 'neu_lesen', eintrag: r.eintrag, warnung: r.text, entwurf: nachGeaendert(entwurf, r.eintrag, alt) };
  const warnung = konfliktText(r.eintrag, entwurfText(alt, entwurf));
  if (kannAntworten(r.eintrag)) return { art: 'neu_lesen', eintrag: r.eintrag, warnung, entwurf: nachGeaendert(entwurf, r.eintrag, alt) };
  return { art: 'beantwortet', eintrag: r.eintrag, warnung };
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
