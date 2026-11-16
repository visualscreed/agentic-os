// D1k „Im Cockpit arbeiten“ – reine UI-Logik (ohne React, ohne Netz), geprüft in tests/arbeiten.test.mjs (F10):
// Ziel von „+“, wer antworten darf, Eingabe prüfen, Fehler- und Konflikt-Texte, Zustell-Zeile, Restzeit, Gerätename, Zustell-Wache.
// Texte nach SPEC D1k 3.3 und 15.2 (Du-Form).
import type { InboxEintrag, Kern, Ticket, VerlaufSchritt, Zustellung } from '../api/typen';
import { dayTime, time } from '../lib/time.ts';
import { agentName, istInhaber, wartet } from './ableitungen.ts';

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

/** Auftrag ohne Cockpit-Nachweis (Server: `echt` fehlt oder ist nicht true) → Chip „Ohne Cockpit-Nachweis“ */
export const auftragOhneNachweis = (e: InboxEintrag): boolean => e.art === 'auftrag' && e.echt !== true;
/** Antwort über den Kanal cockpit, die der Server nicht als echt bestätigt (`antwort_echt === false`) → Chip „Ohne Cockpit-Nachweis“ */
export const antwortOhneNachweis = (e: InboxEintrag): boolean => e.antwort?.kanal === 'cockpit' && e.antwort_echt === false;

/** Abschluss 6 (Texttabelle Design-Review): Chip für Antwort und Auftrag ohne Nachweis – dasselbe Wort für dieselbe Sache (S10). */
export const CHIP_OHNE_NACHWEIS = 'Ohne Cockpit-Nachweis';
/** Listenzeile eines Auftrags: „von dir“ nur mit Nachweis. */
export const auftragListenText = (e: Pick<InboxEintrag, 'echt'>): string => (e.echt === true ? 'Auftrag von dir' : 'Auftrag ohne Nachweis');
const STATUS_TEXT: Record<string, string> = { offen: 'Offen', beantwortet: 'Beantwortet', erledigt: 'Erledigt', zurueckgezogen: 'Zurückgezogen' };
/** Status-Chip im Detail: Ein laufender Auftrag heißt „Läuft“ (K5: „Offen“ heißt im Cockpit „wartet auf dich“). */
export const statusText = (e: Pick<InboxEintrag, 'art' | 'status'>): string => (e.art === 'auftrag' && e.status === 'offen' ? 'Läuft' : STATUS_TEXT[e.status] ?? e.status);
/** Kasten über einem Ergebnis: „deinem Auftrag“ nur mit Nachweis (K10); ohne den Auftrag nur „Ergebnis zum Auftrag“. */
export function bezugText(a: Pick<InboxEintrag, 'echt' | 'erstellt'> | null | undefined): string {
  if (!a) return 'Ergebnis zum Auftrag';
  return `${a.echt === true ? 'Ergebnis zu deinem Auftrag' : 'Ergebnis zum Auftrag'} vom ${dayTime(a.erstellt)}`;
}
/** Esc mit Text in der Auftrag-Eingabe: die Knöpfe sagen, was passiert. */
export const VERWERFEN = { frage: 'Entwurf verwerfen?', ja: 'Verwerfen', nein: 'Weiter schreiben' } as const;

/** Abschluss 4 (Design-Review B1): Der Inhaber heißt „Du“ bzw. „dir“ nur mit Nachweis, sonst „unbestätigt“. */
export const UNBESTAETIGT = 'unbestätigt';
/** Ticket mit geprüfter Freigabe: Der Server entfernt eine Freigabe mit falscher Unterschrift (dann fehlt `freigegeben`, Zustand offen);
 *  `unbekannt` heißt, die Instanz konnte sie nicht prüfen. */
const freigabeGeprueft = (t: Ticket): boolean => !!t.freigegeben && t.zustand !== 'offen' && t.zustand !== 'unbekannt';
/** Belegt der Verlauf-Schritt `v` (vom Inhaber), dass der Inhaber ihn getan hat? Auftrag: Anlage mit `echt`; Antwort: genau der
 *  Antwort-Schritt mit `antwort_echt`; Ticket: genau der Schritt der geprüften Freigabe. Ablehnen, Zurückziehen, Erledigen: nie belegt. */
function inhaberBelegt(e: InboxEintrag, v: VerlaufSchritt): boolean {
  if (e.art === 'auftrag') return v.status === 'offen' && e.echt === true;
  if (v.status !== 'beantwortet' || v.notiz) return false;
  if (e.ticket) return freigabeGeprueft(e.ticket) && v.zeit === e.ticket.freigegeben;
  return e.antwort_echt === true && !!e.antwort && v.zeit === e.antwort.zeit;
}
/** Wer: Inhaber → „Du“ nur mit Nachweis, sonst „unbestätigt“; jeder andere mit seinem Namen. */
const werText = (k: Kern, id: string, belegt: boolean): string => (istInhaber(k, id) ? (belegt ? 'Du' : UNBESTAETIGT) : agentName(k, id));
/** Zeile „Von“ im Detail: echter Auftrag → „dir, aus dem Cockpit“; der Inhaber ohne Nachweis → „unbestätigt“; sonst der Name. */
export function vonText(k: Kern, e: InboxEintrag): string {
  if (e.art === 'auftrag' && e.echt === true) return 'dir, aus dem Cockpit';
  return werText(k, e.von.agent, false);
}
/** Zeile im Verlauf: Status (Auftrag offen = „Läuft“, K5; Ticket: Freigegeben, Abgelehnt, Zurückgezogen, Ausgeführt, K2) und wer. */
export function verlaufZeile(k: Kern, e: InboxEintrag, v: VerlaufSchritt): { status: string; wer: string } {
  let status = STATUS_TEXT[v.status] ?? v.status;
  if (e.art === 'auftrag' && v.status === 'offen') status = 'Läuft';
  const t = e.ticket;
  if (t) {
    if (v.von === 'wache' && v.notiz === 'Ticket benutzt') status = 'Ausgeführt';
    else if (v.notiz === 'Ticket zurückgezogen') status = 'Zurückgezogen';
    else if (v.status === 'beantwortet' && t.abgelehnt && v.zeit === t.abgelehnt) status = 'Abgelehnt';
    else if (v.status === 'beantwortet' && t.freigegeben && v.zeit === t.freigegeben) status = 'Freigegeben';
  }
  return { status, wer: werText(k, v.von, inhaberBelegt(e, v)) };
}

/** Entwurf nach einer geänderten Frage: Der Text bleibt. Die Wahl bleibt nur, wenn die neue Frage dieselbe Option hat – gleiche
 *  Kennung, Beschriftung und Beschreibung wie in der Frage, auf die gewählt wurde (`alt`). Lautet die Option anders, wird abgewählt:
 *  Sonst ginge ein Tipp auf „Antwort senden“ mit dem neuen Prüfwert auf eine andere Bedeutung durch. */
export function nachGeaendert(entwurf: { option: string | null; text: string }, neu: Pick<InboxEintrag, 'optionen'>, alt: Pick<InboxEintrag, 'optionen'>): { option: string | null; text: string } {
  const vorher = alt.optionen.find((o) => o.id === entwurf.option);
  const jetzt = neu.optionen.find((o) => o.id === entwurf.option);
  const gleich = !!vorher && !!jetzt && vorher.label === jetzt.label && (vorher.beschreibung ?? '') === (jetzt.beschreibung ?? '');
  return { option: gleich ? entwurf.option : null, text: entwurf.text };
}

/** Tipp-Sperre: Nach einem Wechsel des Inhalts gilt ein Tipp auf den Hauptknopf (Freigeben, Antwort senden) erst nach so viel Ruhe.
 *  Zwischen Entschluss und Loslassen des Fingers vergehen 0,3–1 s; ein Tipp in diesem Fenster gälte sonst einem Inhalt, den niemand gesehen hat. */
export const TIPP_SPERRE_MS = 1500;
/** Darf ein Tipp jetzt zählen? `stabilSeit` = Zeit des letzten Inhaltswechsels (ms; -Infinity = nie). */
/** Abschluss 5 (S4): Tipp auf „Senden“ während Aufnahme oder Umwandeln – der Knopf weist ab und sagt, was fehlt. */
export const SPERRE_AUFNAHME = 'Erst die Aufnahme beenden.';
/** Abschluss 5 (S3/S4): Zeile unter einem gesperrten Hauptknopf (ⓘ, Bernstein). Tipp-Sperre nach einem Inhaltswechsel vor Aufnahme. */
export function sperrZeile({ tippSperre, aufnahmeTipp }: { tippSperre: boolean; aufnahmeTipp: boolean }, was: 'senden' | 'freigeben'): string | null {
  if (tippSperre) return `Bitte erst prüfen, dann ${was}.`;
  return aufnahmeTipp ? SPERRE_AUFNAHME : null;
}
export const tippFrei = (stabilSeit: number, jetzt: number, ms = TIPP_SPERRE_MS): boolean => jetzt - stabilSeit >= ms;
/** Wechsel einer Frage für die Tipp-Sperre im Antwortfeld: Titel, Text, Optionen (Kennung, Beschriftung, Beschreibung), Empfehlung
 *  (Option und Grund) oder Anhänge (Name, Datei, Artefakt, Art). */
type FrageInhalt = Pick<InboxEintrag, 'titel' | 'frage' | 'optionen'> & Partial<Pick<InboxEintrag, 'empfehlung' | 'anhaenge'>>;
export function frageGeaendert(alt: FrageInhalt, neu: FrageInhalt): boolean {
  const inhalt = (e: FrageInhalt) => JSON.stringify([
    e.titel, e.frage, e.optionen.map((x) => [x.id, x.label, x.beschreibung ?? '']),
    e.empfehlung ? [e.empfehlung.option ?? null, e.empfehlung.grund ?? ''] : null,
    (e.anhaenge ?? []).map((a) => [a.name, a.datei ?? null, a.artefakt ?? null, a.art ?? null]),
  ]);
  return inhalt(alt) !== inhalt(neu);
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
  if (code === 'schon_verbraucht') return { art: 'geaendert', text: 'Das Ticket wurde schon benutzt. Nichts wurde freigegeben.' };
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

// ---------- Einmal-Ticket (SPEC D1k 6.1, Aufgabe 12) ----------
// Alle Zeit- und Gültigkeitswerte kommen vom Server (gueltig_min, zustand, gueltig_bis; F16); hier wird nur angezeigt.

type Angabe = { k: string; v: string; mono?: boolean };
const AKTION: Record<string, string> = { deploy: 'Deploy', push: 'Push', merge: 'Merge' };
/** „Deploy“, „Push“, „Merge“ (Kopf „Einmal-Ticket · …“ und Zeile „Aktion“) */
export const ticketAktion = (aktion: string): string => AKTION[aktion] ?? aktion;
/** Zeilen der vollen Karte ohne „Projekt“: Aktion aus `aktion`, dann die Angaben des Agenten. Zeilen „Aktion“ und „Projekt“ des Agenten
 *  fallen weg – beides setzt die Karte selbst (Projekt mit Marke aus dem Eintrag), damit keine Angabe ihnen widersprechen kann. */
export const ticketAngaben = (t: Pick<Ticket, 'aktion' | 'angaben'>): Angabe[] =>
  [{ k: 'Aktion', v: ticketAktion(t.aktion) }, ...(t.angaben ?? []).filter((a) => a.k !== 'Aktion' && a.k !== 'Projekt')];
/** Kompakte Karte (K-H1): nur Aktion und Commit; der Rest unter „Details“. */
export function ticketKurzAngaben(t: Pick<Ticket, 'aktion' | 'angaben'>): Angabe[] {
  const commit = (t.angaben ?? []).find((a) => a.k === 'Commit');
  return [{ k: 'Aktion', v: ticketAktion(t.aktion) }, ...(commit ? [commit] : [])];
}
/** Kompakte Karte unter „Details“: Angaben ohne Aktion und ohne den oben gezeigten (ersten) Commit. */
export function ticketMehrAngaben(t: Pick<Ticket, 'aktion' | 'angaben'>): Angabe[] {
  const rest = ticketAngaben(t).slice(1);
  const i = rest.findIndex((a) => a.k === 'Commit');
  return i < 0 ? rest : [...rest.slice(0, i), ...rest.slice(i + 1)];
}
/** Hinweis, wenn sich der Inhalt eines offenen Tickets ändert, während die Karte zu sehen ist (ohne 409). */
export const TEXT_TICKET_NEU = 'Das Ticket wurde inzwischen geändert. Bitte lies es neu.';
/** Hat sich geändert, was freigegeben würde – Befehl, Aktion, Projekt, Angaben oder der Titel der Karte (`kurz`)?
 *  Version, Titel des Eintrags und Zustand zählen nicht. */
export function ticketGeaendert(alt: Pick<InboxEintrag, 'projekt' | 'ticket'>, neu: Pick<InboxEintrag, 'projekt' | 'ticket'>): boolean {
  const a = alt.ticket, b = neu.ticket;
  if (!a || !b) return !!a !== !!b;
  const angaben = (t: Ticket) => JSON.stringify((t.angaben ?? []).map((x) => [x.k, x.v, !!x.mono]));
  return a.befehl !== b.befehl || a.aktion !== b.aktion || a.kurz !== b.kurz || alt.projekt !== neu.projekt || angaben(a) !== angaben(b);
}
/** Zählt für die Tipp-Sperre: Ein offenes Ticket hat neuen Inhalt (ticketGeaendert). */
export const ticketNeuZuPruefen = (alt: Pick<InboxEintrag, 'projekt' | 'ticket'>, neu: Pick<InboxEintrag, 'projekt' | 'ticket'>): boolean =>
  neu.ticket?.zustand === 'offen' && ticketGeaendert(alt, neu);
/** Ansage für Screenreader nach einem gelungenen Schritt (Live-Region der Karte). */
export function ticketAnsage(weg: TicketWeg, t: Pick<Ticket, 'gueltig_bis'> | null | undefined): string {
  if (weg === 'ablehnung') return 'Abgelehnt.';
  if (weg === 'zurueckziehen') return 'Zurückgezogen. Das Ticket gilt nicht mehr.';
  return t?.gueltig_bis ? `Freigegeben. Gültig bis ${time(t.gueltig_bis)}, genau einmal.` : 'Freigegeben.';
}
/** Keine Antwort auf die gesendete Unterschrift (Netzfehler im letzten Schritt): Sie kann angekommen sein. Bis der Kern neu geladen
 *  ist, „unklar“; danach zeigt die Karte den Stand – noch offen heißt: nicht angekommen. */
export function ticketUnklar(geladen: boolean, zustand: Ticket['zustand']): string | null {
  if (!geladen) return 'Unklar, ob die Freigabe angekommen ist. Der Stand wird geladen …';
  // „noch nicht“: Ein Laden, das vor der Ankunft beim Server begann, kann den alten Stand bringen; das nächste Laden zeigt den neuen
  return zustand === 'offen' ? 'Noch nicht freigegeben. Du kannst es erneut versuchen.' : null;
}
/** Zeile „Gültig“: offen „<N> min ab deiner Freigabe, genau einmal“, freigegeben „bis 14:27, genau einmal“, sonst keine. */
export function ticketGueltig(t: Pick<Ticket, 'zustand' | 'gueltig_min' | 'gueltig_bis'>): string | null {
  if (t.zustand === 'offen') return `${t.gueltig_min} min ab deiner Freigabe, genau einmal`;
  if (t.zustand === 'freigegeben' && t.gueltig_bis) return `bis ${time(t.gueltig_bis)}, genau einmal`;
  return null;
}
/** Restzeit eines freigegebenen Tickets für Text und Balken: ganze Minuten (restMinuten) und Anteil an gueltig_min (0…1). */
export function ticketRest(t: Pick<Ticket, 'gueltig_min' | 'gueltig_bis'>, jetzt: number): { min: number; anteil: number } {
  const min = t.gueltig_bis ? restMinuten(t.gueltig_bis, jetzt) : 0;
  return { min, anteil: t.gueltig_min > 0 ? Math.min(1, min / t.gueltig_min) : 0 };
}
/** Unterteil der Endzustände (SPEC 6.1) als fetter Hauptsatz und Zusatz; dazu „Stand unbekannt“ der lesenden Instanz ohne Schlüssel.
 *  Offen und freigegeben: null (dort stehen Knöpfe bzw. Restzeit). */
export function ticketEnde(t: Pick<Ticket, 'zustand'> & Partial<Pick<Ticket, 'verbraucht' | 'gueltig_bis' | 'abgelehnt' | 'grund' | 'zurueckgezogen'>>): { haupt: string; zusatz: string | null } | null {
  const um = (z: string | null | undefined) => (z ? ` um ${time(z)}` : '');
  if (t.zustand === 'ausgefuehrt') return { haupt: `Ausgeführt${um(t.verbraucht)}.`, zusatz: 'Das Ticket ist verbraucht und gilt nicht noch einmal.' };
  if (t.zustand === 'abgelaufen') return { haupt: `Abgelaufen${um(t.gueltig_bis)}, nicht ausgeführt.`, zusatz: 'Braucht der Agent die Aktion noch, fragt er neu.' };
  if (t.zustand === 'abgelehnt' && t.zurueckgezogen) return { haupt: `Zurückgezogen${um(t.abgelehnt)}, bevor es benutzt wurde.`, zusatz: null };
  if (t.zustand === 'abgelehnt') return { haupt: `Abgelehnt${um(t.abgelehnt)}.`, zusatz: t.grund ? `Grund: ${t.grund}` : 'Ohne Grund.' };
  if (t.zustand === 'unbekannt') return { haupt: 'Stand nur im Tailnet prüfbar.', zusatz: 'Diese Adresse kann die Freigabe nicht prüfen.' };
  return null;
}
/** Endtext als ein Satz (ticketEnde zusammengesetzt); null außerhalb der Endzustände. */
export function ticketEndText(t: Parameters<typeof ticketEnde>[0]): string | null {
  const e = ticketEnde(t);
  return e ? [e.haupt, e.zusatz].filter(Boolean).join(' ') : null;
}

/** Was die Karte nach einem abgelehnten Schritt zeigt:
 *  abgebrochen – Systemdialog abgebrochen (bzw. Vorgang abgelaufen): ruhiger Hinweis, nichts freigegeben
 *  stand       – 409 mit aktuellem Eintrag: die Karte zeigt ihn (neuer Befehl, schon benutzt, anderer Stand), der Hinweis steht darüber.
 *                Ein geänderter Befehl wird nie von selbst freigegeben; es braucht einen neuen Tipp.
 *                `pruefen`: Inhalt hat sich geändert (409 ticket_geaendert) – die Karte klappt den Befehl auf.
 *  unklar      – Netzfehler nach dem Senden der Unterschrift (`gesendet`): Freigabe kann angekommen sein, Stand laden (ticketUnklar)
 *  fehler      – Fehlerzeile; der Hauptknopf bleibt für einen neuen Versuch */
export type TicketWeg = 'freigabe' | 'ablehnung' | 'zurueckziehen';
export type TicketFolge =
  | { art: 'abgebrochen' } | { art: 'unklar' }
  | { art: 'stand'; eintrag: InboxEintrag; hinweis: string; pruefen: boolean }
  | { art: 'fehler'; fehler: SendeFehler };
const TICKET_BENUTZT: Record<TicketWeg, string> = {
  freigabe: 'Das Ticket wurde schon benutzt. Nichts wurde freigegeben.',
  ablehnung: 'Das Ticket wurde schon benutzt. Ablehnen geht nicht mehr.',
  zurueckziehen: 'Das Ticket wurde schon benutzt. Zurückziehen geht nicht mehr.',
};
/** Folge eines fehlgeschlagenen Schritts bei Freigabe und Zurückziehen (ohne Text im Feld); Ablehnen behält die Texte von fehlerText. */
const TICKET_FOLGE: Partial<Record<TicketWeg, string>> = { freigabe: 'Nichts wurde freigegeben.', zurueckziehen: 'Das Ticket gilt weiter.' };
export function nachTicketFehler(x: unknown, weg: TicketWeg, geraet: string, { gesendet = false }: { gesendet?: boolean } = {}): TicketFolge {
  const code = codeVon(x);
  if (code === 'passkey_abgebrochen') return { art: 'abgebrochen' };
  // Ohne Antwort des Cockpits (Netzfehler, 502–504 eines Proxys ohne eigenen Fehlercode) kann die Freigabe angekommen sein
  const ohneAntwort = x instanceof TypeError || ([502, 503, 504].includes(statusVon(x)) && code.startsWith('http_'));
  if (weg === 'freigabe' && gesendet && ohneAntwort) return { art: 'unklar' };
  const r = sendeErgebnis(x, geraet);
  if (r.art === 'geaendert') return { art: 'stand', eintrag: r.eintrag, hinweis: r.text, pruefen: true };
  if (r.art === 'konflikt' && code === 'schon_verbraucht') return { art: 'stand', eintrag: r.eintrag, hinweis: TICKET_BENUTZT[weg], pruefen: false };
  const daten = (x as { daten?: { eintrag?: unknown } } | null)?.daten;
  const eintrag = statusVon(x) === 409 && daten?.eintrag && typeof daten.eintrag === 'object' ? (daten.eintrag as InboxEintrag) : null;
  if (eintrag) return { art: 'stand', eintrag, hinweis: 'Das Ticket hat inzwischen einen anderen Stand. Nichts wurde geändert.', pruefen: false };
  const f = r.art === 'fehler' ? r.fehler : fehlerText(x, geraet);
  // Fehler am Gerät, der kein Abbruch ist (kein Status vom Server, kein Netzfehler): Bestätigung hat nicht geklappt
  if (weg === 'freigabe' && f.art === 'sonst' && !statusVon(x)) return { art: 'fehler', fehler: fehlerText({ code: 'passkey' }, geraet) };
  const folge = TICKET_FOLGE[weg];
  if (folge && f.art === 'netz') return { art: 'fehler', fehler: { art: 'netz', text: `Keine Verbindung zum Cockpit. ${folge}` } };
  if (folge && f.art === 'sonst') return { art: 'fehler', fehler: { art: 'sonst', text: `Das Cockpit hat die Anfrage nicht angenommen. ${folge}` } };
  return { art: 'fehler', fehler: f };
}

/** Zustell-Wache: Takt und Höchstdauer des schnellen Nachladens von /api/kern (SPEC 9). */
export const WACHE_TAKT_MS = 1200;
export const WACHE_MAX_MS = 60000;
/** Was die Wache beobachtet: Kennungen mit Zustellung „gespeichert“ oder freigegebenem Ticket ('' = nichts).
 *  Ändert sich der Wert (neuer Fall), beginnen die 60 s neu. */
export const beobachtet = (inbox: InboxEintrag[]): string =>
  inbox.filter((e) => e.zustellung?.status === 'gespeichert' || e.ticket?.zustand === 'freigegeben').map((e) => e.id).sort().join(' ');

// ───────── Spracheingabe (SPEC D1k 5, Aufgabe 14) ─────────
/** Aufnahme höchstens so lange (danach automatisch „Fertig“); gleicher Wert im Server (ffmpeg -t 120). */
export const AUFNAHME_MAX_S = 120;
/** Ab dieser Sekunde zeigt die Uhr „noch N s“ (in Bernstein). */
export const AUFNAHME_KNAPP_S = 105;
/** Ton höchstens so groß (gleicher Wert im Server, sonst 413). */
export const AUFNAHME_MAX_BYTES = 5 * 1024 * 1024;
/** Pegel: so viele Balken, so oft gemessen. */
export const PEGEL_BALKEN = 28;
export const PEGEL_TAKT_MS = 70;
/** Aufnahme-Formate in dieser Reihenfolge: iOS kann nur mp4, sonst webm mit Opus. */
export const AUFNAHME_TYPEN = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'] as const;
/** Erstes Format, das der Browser aufnehmen kann (MediaRecorder.isTypeSupported), sonst null (dann wählt der Browser selbst). */
export function aufnahmeTyp(unterstuetzt: (t: string) => boolean): string | null {
  for (const t of AUFNAHME_TYPEN) { try { if (unterstuetzt(t)) return t; } catch { /* nächstes Format */ } }
  return null;
}
/** Fehlertexte der Aufnahme: erlaubnis, leer, umwandeln wörtlich SPEC 5; die übrigen ergänzt (Review Aufgabe 14), damit kein Fall einen
 *  falschen Grund nennt (kein Mikrofon ≠ nicht erlaubt; „zu oft“ ≠ Umwandeln gescheitert). */
export const AUFNAHME_FEHLER = {
  erlaubnis: 'Mikrofon nicht erlaubt. Erlaube es in den Einstellungen deines Geräts für diese Seite, oder tippe den Text.',
  leer: 'Nichts verstanden. Bitte noch einmal und etwas näher am Mikrofon sprechen.',
  umwandeln: 'Umwandeln hat nicht geklappt. Der Ton ist gelöscht. Bitte noch einmal aufnehmen oder tippen.',
  kein_mikrofon: 'Kein Mikrofon gefunden. Schließ eines an oder tippe den Text.',
  belegt: 'Das Mikrofon ist gerade belegt oder gestört. Bitte noch einmal versuchen oder tippen.',
  browser: 'Dieser Browser kann hier keinen Ton aufnehmen. Bitte tippe den Text.',
  unterbrochen: 'Die Aufnahme wurde unterbrochen. Der Ton ist gelöscht. Bitte noch einmal aufnehmen oder tippen.',
  zu_oft: 'Es läuft noch eine Umwandlung oder es waren zu viele Aufnahmen. Bitte kurz warten und noch einmal aufnehmen.',
} as const;
/** Fehler beim Öffnen des Mikrofons (Name der DOMException von getUserMedia, „fehlt“ = Browser ohne getUserMedia/MediaRecorder) → Text. */
export function aufnahmeFehlerVon(name: string | null | undefined): string {
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return AUFNAHME_FEHLER.kein_mikrofon;
  if (name === 'NotReadableError' || name === 'AbortError') return AUFNAHME_FEHLER.belegt;
  if (name === 'fehlt' || name === 'NotSupportedError') return AUFNAHME_FEHLER.browser;
  return AUFNAHME_FEHLER.erlaubnis;
}
/** Fehler beim Umwandeln (ApiFehler des Servers oder Netz) → Text; 429 zu_oft hat einen eigenen Text, alles andere „Umwandeln …“. */
export function umwandelnFehlerVon(e: unknown): string {
  return statusVon(e) === 429 || codeVon(e) === 'zu_oft' ? AUFNAHME_FEHLER.zu_oft : AUFNAHME_FEHLER.umwandeln;
}
/** Sekunden als „m:ss“ (Umwandeln: „0:04“). */
export const minSek = (sek: number): string => { const s = Math.max(0, Math.floor(sek)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
/** Zeit der Aufnahme: „0:07“, ab 1:45 „noch 15 s“ (knapp). */
export function aufnahmeZeit(sek: number): { text: string; knapp: boolean } {
  const s = Math.max(0, Math.floor(sek));
  if (s >= AUFNAHME_KNAPP_S) return { text: `noch ${Math.max(0, AUFNAHME_MAX_S - s)} s`, knapp: true };
  return { text: minSek(s), knapp: false };
}
/** Höhe eines Pegel-Balkens (0,04 bis 1) aus dem RMS der letzten Messung (Wurzel, damit leise Sprache sichtbar ist). */
export const pegelAus = (rms: number): number => (Number.isFinite(rms) && rms > 0 ? Math.min(1, Math.max(0.04, Math.sqrt(rms) * 2)) : 0.04);
/** Umgewandelten Text an das Feld hängen (mit Leerzeichen). Nie still gekürzt: Ist er länger als MAX_ZEICHEN, zeigt das Feld „zu lang“
 *  (zeichenRest) und Senden geht erst nach dem Kürzen (pruefeEingabe). Der Text wird geprüft, nie selbst gesendet. */
export function mitSprache(alt: string, neu: string): string {
  const n = neu.trim();
  if (!n) return alt;
  const a = alt.trimEnd();
  return a ? `${a} ${n}` : n;
}
/** Zeichen-Zeile unter dem Kurzfeld: ab 500 Zeichen „noch N Zeichen“, ab 580 knapp (Bernstein); über MAX_ZEICHEN „N Zeichen zu viel“. */
export function zeichenRest(laenge: number): { text: string; knapp: boolean; zuLang: boolean } | null {
  const rest = MAX_ZEICHEN - laenge;
  if (rest >= 100) return null;
  if (rest < 0) return { text: `${-rest} Zeichen zu viel – bitte kürzen`, knapp: true, zuLang: true };
  return { text: `noch ${rest} Zeichen`, knapp: rest < 20, zuLang: false };
}
