// Zugriff auf die Server-API. Lesen (GET); POST für Anmeldung, die enge Gedächtnis-Suche und (D1k) die Schreibwege in `schreiben`.
// Unveränderte Antworten kommen als 304 zurück (ETag) und behalten ihre Identität: kein neues Rendern ohne neue Daten.
import type { AuthenticationResponseJSON, PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import type { ArtefaktListe, Artefakt, AuthStatus, DateiText, EntwurfZugang, GedaechtnisAntwort, InboxEintrag, Kern, SkillDetail, SuchAntwort, SystemInfo } from './typen';

// Ohne Parameter-Eigenschaften geschrieben, damit Node die Datei in den Tests ohne Übersetzer laden kann (nur Typen entfernen).
export class ApiFehler extends Error {
  status: number; code: string; daten: Record<string, unknown>;
  constructor(status: number, code: string, daten: Record<string, unknown> = {}) { super(code); this.name = 'ApiFehler'; this.status = status; this.code = code; this.daten = daten; }
}
export const istAbbruch = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

export type AbmeldeGrund = 'abgelaufen' | 'keine' | 'konto';
let beiAbmeldung: (g: AbmeldeGrund) => void = () => {};
/** Die Datenschicht erfährt hier, wenn eine Anfrage ohne gültige Sitzung endet. */
export const setzeAbmeldeLauscher = (f: (g: AbmeldeGrund) => void) => { beiAbmeldung = f; };

const merker = new Map<string, { etag: string; daten: unknown }>();
export const leereMerker = () => merker.clear();

async function koerper(r: Response): Promise<Record<string, unknown>> {
  try { const j: unknown = await r.json(); return j && typeof j === 'object' ? (j as Record<string, unknown>) : {}; } catch { return {}; }
}
function fehlerAus(r: Response, j: Record<string, unknown>, geschuetzt: boolean): ApiFehler {
  const code = typeof j.fehler === 'string' ? j.fehler : 'http_' + r.status;
  if (geschuetzt && r.status === 401) beiAbmeldung(j.grund === 'abgelaufen' ? 'abgelaufen' : 'keine');
  if (r.status === 403 && (code === 'tailscale_konto_nicht_freigegeben' || code === 'zugang_nicht_freigegeben')) beiAbmeldung('konto');
  return new ApiFehler(r.status, code, j);
}

export async function hole<T>(pfad: string, signal?: AbortSignal): Promise<T> {
  const alt = merker.get(pfad);
  const r = await fetch(pfad, { credentials: 'same-origin', signal, headers: { Accept: 'application/json', ...(alt ? { 'If-None-Match': alt.etag } : {}) } });
  if (r.status === 304 && alt) return alt.daten as T;
  const j = await koerper(r);
  if (!r.ok) throw fehlerAus(r, j, pfad.startsWith('/api/'));
  const etag = r.headers.get('ETag');
  if (etag) { if (merker.size > 80) merker.delete(merker.keys().next().value as string); merker.set(pfad, { etag, daten: j }); }
  return j as T;
}
export async function sende<T>(pfad: string, daten: unknown, signal?: AbortSignal): Promise<T> {
  const r = await fetch(pfad, { method: 'POST', credentials: 'same-origin', signal, headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(daten) });
  const j = await koerper(r);
  if (!r.ok) throw fehlerAus(r, j, pfad.startsWith('/api/'));
  return j as T;
}

const qs = (o: Record<string, string | number | undefined | null>) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v)); const s = p.toString(); return s ? '?' + s : ''; };

export const pfade = {
  kern: '/api/kern',
  system: '/api/system',
  artefakte: (f: { projekt?: string; art?: string }) => '/api/artefakte' + qs(f),
  artefakt: (id: string) => '/api/artefakte/' + encodeURIComponent(id),
  dateiText: (id: string) => `/api/datei/${encodeURIComponent(id)}/text`,
  skill: (name: string) => '/api/skills/' + encodeURIComponent(name),
};
export const api = {
  status: (signal?: AbortSignal) => hole<AuthStatus>('/auth/status', signal),
  kern: (signal?: AbortSignal) => hole<Kern>(pfade.kern, signal),
  system: (signal?: AbortSignal) => hole<SystemInfo>(pfade.system, signal),
  artefakte: (f: { projekt?: string; art?: string }, signal?: AbortSignal) => hole<ArtefaktListe>(pfade.artefakte(f), signal),
  artefakt: (id: string, signal?: AbortSignal) => hole<Artefakt>(pfade.artefakt(id), signal),
  dateiText: (id: string, signal?: AbortSignal) => hole<DateiText>(pfade.dateiText(id), signal),
  skill: (name: string, signal?: AbortSignal) => hole<SkillDetail>(pfade.skill(name), signal),
  /** Zugang zu einem HTML-Entwurf (eigener Pfad mit Sandbox, 30 Minuten gültig). Jeder Aufruf erzeugt einen neuen Zugang. */
  entwurf: async (dateiId: string, signal?: AbortSignal) => { const r = await fetch('/api/entwurf/' + encodeURIComponent(dateiId), { credentials: 'same-origin', signal, headers: { Accept: 'application/json' } }); const j = await koerper(r); if (!r.ok) throw fehlerAus(r, j, true); return j as unknown as EntwurfZugang; },
  suche: (q: string, typ: string, limit: number, signal?: AbortSignal) => hole<SuchAntwort>('/api/suche' + qs({ q, typ, limit }), signal),
  gedaechtnis: (q: string, limit: number, signal?: AbortSignal) => sende<GedaechtnisAntwort>('/api/suche/gedaechtnis', { q, limit }, signal),
  abmelden: () => sende<{ ok: boolean }>('/auth/abmelden', {}),
};
/** D1k – Schreibwege (nur auf der Instanz mit `schreiben: true`; Passkey-Sitzung, Herkunft und Häufigkeit prüft der Server, SPEC 9).
 *  Antwort und Auftrag liefern den Eintrag mit `zustellung.status = 'gespeichert'`; den weiteren Stand der Zustellung bringt `/api/kern`
 *  (ZustellWache). Fehler kommen als ApiFehler (code = Fehlercode des Servers, daten.eintrag bei 409). */
const k = encodeURIComponent;
export const schreiben = {
  /** frage_pruefwert: Prüfwert der angezeigten Frage aus dem Kern; weicht die Frage inzwischen ab, antwortet der Server 409 frage_geaendert. */
  antwort: (id: string, d: { option: string | null; text: string; version: number; frage_pruefwert: string }) => sende<{ eintrag: InboxEintrag }>(`/api/inbox/${k(id)}/antwort`, d),
  auftrag: (d: { ziel: string; text: string }) => sende<{ eintrag: InboxEintrag }>('/api/auftrag', d),
  /** Wecken wiederholen (nur bei „nicht erreicht“) */
  erneut: (id: string) => sende<{ ok: boolean }>(`/api/zustellung/${k(id)}/erneut`, {}),
  /** Challenge für die Freigabe; version und befehl = das Ticket, wie es angezeigt wird (sonst 409 ticket_geaendert) */
  ticketChallenge: (id: string, d: { version: number; befehl: string }) => sende<{ vorgang: string; optionen: PublicKeyCredentialRequestOptionsJSON; ausgestellt: string }>(`/api/ticket/${k(id)}/challenge`, d),
  /** Freigabe mit der Passkey-Antwort auf die Challenge (api/passkey.ts, unterschreibeTicket) */
  ticketFreigabe: (id: string, d: { vorgang: string; antwort: AuthenticationResponseJSON }) => sende<{ eintrag: InboxEintrag }>(`/api/ticket/${k(id)}/freigabe`, d),
  ticketAblehnung: (id: string, grund: string) => sende<{ eintrag: InboxEintrag }>(`/api/ticket/${k(id)}/ablehnung`, { grund }),
  ticketZurueck: (id: string) => sende<{ eintrag: InboxEintrag }>(`/api/ticket/${k(id)}/zurueckziehen`, {}),
  /** Ton → Text zum Prüfen (SPEC 5). Körper = Ton mit eigenem Content-Type (audio/mp4, audio/webm;codecs=opus …), höchstens 5 MB.
   *  Leerer Text = nichts verstanden. Der Server löscht den Ton nach dem Umwandeln. */
  sprache: async (ton: Blob, signal?: AbortSignal) => {
    const r = await fetch('/api/sprache', { method: 'POST', credentials: 'same-origin', signal, headers: { 'Content-Type': ton.type || 'audio/webm', Accept: 'application/json' }, body: ton });
    const j = await koerper(r);
    if (!r.ok) throw fehlerAus(r, j, true);
    return j as { text: string; dauer_ms: number };
  },
};
/** Adresse einer Datei aus dem Index (Bild, PDF, Video, Dokument). HTML und Markdown gibt es hier bewusst nicht. */
export const dateiUrl = (id: string) => '/f/' + encodeURIComponent(id);
/** Dieselbe Datei als Download (Content-Disposition: attachment); der Server erlaubt das nur für PDF, Rasterbilder und Office. */
export const ladeUrl = (id: string) => dateiUrl(id) + '?download=1';
/** Datei aus dem Index als Blob (zum Teilen). Gleiche Herkunft, Cookie der Passkey-Sitzung. `null`: größer als `max` Bytes (laut Kopfzeile). */
export async function dateiBlob(id: string, max: number, signal?: AbortSignal): Promise<Blob | null> {
  const r = await fetch(dateiUrl(id), { credentials: 'same-origin', signal });
  if (!r.ok) throw new Error('status ' + r.status);
  if (Number(r.headers.get('content-length') || 0) > max) { r.body?.cancel().catch(() => {}); return null; }
  return r.blob();
}
