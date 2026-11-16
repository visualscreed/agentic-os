// Abgeleitete Werte aus den Kern-Daten (reine Funktionen).
import type { InboxEintrag, Kern } from '../api/typen';

export const projektName = (k: Kern, slug: string | null | undefined) => (slug === 'hq' ? 'HQ' : slug ? k.register.projekte.find((p) => p.slug === slug)?.name ?? slug : 'Ohne Projekt');
/** D1k: Kennung in der Schreibweise des Inbox-Werkzeugs (klein, Bindestriche) – so steht der Inhaber in `von.agent` eines Auftrags */
const kennung = (s: string) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
/** D1k: Ist diese Kennung der Inhaber (register.nutzer, als Name oder als Kennung)? */
export const istInhaber = (k: Kern, id: string) => { const n = k.register?.nutzer; return typeof n === 'string' && n !== '' && (id === n || id === kennung(n)); };
/** Name eines Urhebers: fertig vom Server (kern.urheber, D1j), sonst aus der Agentenliste, sonst die Kennung mit großem Anfangsbuchstaben */
/** Nur eigene Einträge mit Text gelten: `constructor` oder `toString` sind keine Namen, auch wenn sie an jedem Objekt hängen. */
export const agentName = (k: Kern, id: string | null | undefined) => { if (!id) return 'unbekannt'; if (istInhaber(k, id)) return 'Du'; const u = k.urheber && Object.hasOwn(k.urheber, id) ? k.urheber[id] : undefined; if (typeof u === 'string' && u) return u; const a = k.agenten.find((l) => l.agent.id === id); return a ? a.agent.name : id.charAt(0).toUpperCase() + id.slice(1); };
export const byId = (k: Kern, id: string) => k.inbox.find((e) => e.id === id);

const fristMs = (e: InboxEintrag) => (e.frist ? Date.parse(e.frist) : NaN);
/** Reihenfolge „wartet auf dich“: offenes Einmal-Ticket (D1k, K14: ein Agent wartet blockiert), überfällig, dann mit Frist
 *  (nächste zuerst), dann dringend, dann die ältesten. */
export function sortWartet(a: InboxEintrag, b: InboxEintrag) {
  const jetzt = Date.now();
  const rang = (e: InboxEintrag) => { if (e.ticket?.zustand === 'offen') return -1; const f = fristMs(e); return !Number.isNaN(f) && f < jetzt ? 0 : !Number.isNaN(f) ? 1 : e.dringlichkeit === 'hoch' ? 2 : 3; };
  const ra = rang(a), rb = rang(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0 || ra === 1) return fristMs(a) - fristMs(b);
  return Date.parse(a.erstellt) - Date.parse(b.erstellt);
}
/** Offene Fragen und Freigaben. Infos zählen nicht als „wartet auf dich“, Aufträge (D1k: vom Inhaber an einen Agenten) nie. */
export const wartet = (k: Kern) => k.inbox.filter((e) => e.status === 'offen' && e.art !== 'info' && e.art !== 'auftrag').sort(sortWartet);
/** D1k: was gerade für dich läuft – offene Aufträge und freigegebene Tickets, jeweils ohne Ergebnis; neueste zuerst;
 *  optional nur für ein Ziel ('hq' oder Projekt-Slug). */
export const unterwegs = (k: Kern, ziel?: string) => k.inbox
  .filter((e) => ((e.art === 'auftrag' && e.status === 'offen') || e.ticket?.zustand === 'freigegeben') && !e.ergebnis && (!ziel || e.projekt === ziel))
  .sort((a, b) => Date.parse(b.erstellt) - Date.parse(a.erstellt));
export const infos = (k: Kern) => k.inbox.filter((e) => e.status === 'offen' && e.art === 'info').sort((a, b) => Date.parse(b.erstellt) - Date.parse(a.erstellt));
export const ueberfaellig = (k: Kern) => wartet(k).filter((e) => e.frist && Date.parse(e.frist) < Date.now());
export const offenFuer = (k: Kern, slug: string) => wartet(k).filter((e) => e.projekt === slug);
export type Lage = 'ruhig' | 'wartet' | 'dringend';
export const lageVon = (k: Kern): Lage => (ueberfaellig(k).length ? 'dringend' : wartet(k).length ? 'wartet' : 'ruhig');

export function ersterSatz(t: string) { const m = /^(.+?[.!?])(\s|$)/.exec(t.trim()); return m ? m[1] : t.trim(); }
/** D1j: Status eines Projekts als Chip (Text, Art). Projektseite und Projekt-Blatt nutzen dieselben Werte. */
export const STATUS_CHIP: Record<string, [string, 'ok' | 'warn' | '']> = { aktiv: ['Aktiv', 'ok'], pausiert: ['Pausiert', 'warn'], abgeschlossen: ['Abgeschlossen', ''] };
/** D1j: Vorschau-Adresse aus dem Stand (nur http/https), sonst null */
export const vorschauVon = (k: Kern, slug: string): string | null => { const st = k.stand[slug]; return st && st.status === 'ok' && /^https?:\/\//.test(st.live) ? st.live : null; };
