// Zugriff auf die Server-API. Nur lesen (GET); POST gibt es für Anmeldung und die enge Gedächtnis-Suche.
// Unveränderte Antworten kommen als 304 zurück (ETag) und behalten ihre Identität: kein neues Rendern ohne neue Daten.
import type { ArtefaktListe, Artefakt, AuthStatus, DateiText, EntwurfZugang, GedaechtnisAntwort, Kern, SkillDetail, SuchAntwort, SystemInfo } from './typen';

export class ApiFehler extends Error {
  constructor(public status: number, public code: string, public daten: Record<string, unknown> = {}) { super(code); this.name = 'ApiFehler'; }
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
/** Adresse einer Datei aus dem Index (Bild, PDF, Video, Dokument). HTML und Markdown gibt es hier bewusst nicht. */
export const dateiUrl = (id: string) => '/f/' + encodeURIComponent(id);
