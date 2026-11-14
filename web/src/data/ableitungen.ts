// Abgeleitete Werte aus den Kern-Daten (reine Funktionen).
import type { AgentZustand, InboxEintrag, Kern } from '../api/typen';

export const projektName = (k: Kern, slug: string | null | undefined) => (slug ? k.register.projekte.find((p) => p.slug === slug)?.name ?? slug : 'Ohne Projekt');
/** Name eines Urhebers: fertig vom Server (kern.urheber, D1j), sonst aus der Agentenliste, sonst die Kennung mit großem Anfangsbuchstaben */
/** Nur eigene Einträge mit Text gelten: `constructor` oder `toString` sind keine Namen, auch wenn sie an jedem Objekt hängen. */
export const agentName = (k: Kern, id: string | null | undefined) => { if (!id) return 'unbekannt'; const u = k.urheber && Object.hasOwn(k.urheber, id) ? k.urheber[id] : undefined; if (typeof u === 'string' && u) return u; const a = k.agenten.find((l) => l.agent.id === id); return a ? a.agent.name : id.charAt(0).toUpperCase() + id.slice(1); };
export const byId = (k: Kern, id: string) => k.inbox.find((e) => e.id === id);

const fristMs = (e: InboxEintrag) => (e.frist ? Date.parse(e.frist) : NaN);
/** Reihenfolge „wartet auf dich“: überfällig, dann mit Frist (nächste zuerst), dann dringend, dann die ältesten. */
export function sortWartet(a: InboxEintrag, b: InboxEintrag) {
  const jetzt = Date.now();
  const rang = (e: InboxEintrag) => { const f = fristMs(e); return !Number.isNaN(f) && f < jetzt ? 0 : !Number.isNaN(f) ? 1 : e.dringlichkeit === 'hoch' ? 2 : 3; };
  const ra = rang(a), rb = rang(b);
  if (ra !== rb) return ra - rb;
  if (ra <= 1) return fristMs(a) - fristMs(b);
  return Date.parse(a.erstellt) - Date.parse(b.erstellt);
}
/** Offene Fragen und Freigaben. Infos zählen nicht als „wartet auf dich“. */
export const wartet = (k: Kern) => k.inbox.filter((e) => e.status === 'offen' && e.art !== 'info').sort(sortWartet);
export const infos = (k: Kern) => k.inbox.filter((e) => e.status === 'offen' && e.art === 'info').sort((a, b) => Date.parse(b.erstellt) - Date.parse(a.erstellt));
export const ueberfaellig = (k: Kern) => wartet(k).filter((e) => e.frist && Date.parse(e.frist) < Date.now());
export const offenFuer = (k: Kern, slug: string) => wartet(k).filter((e) => e.projekt === slug);
export type Lage = 'ruhig' | 'wartet' | 'dringend';
export const lageVon = (k: Kern): Lage => (ueberfaellig(k).length ? 'dringend' : wartet(k).length ? 'wartet' : 'ruhig');

export function ersterSatz(t: string) { const m = /^(.+?[.!?])(\s|$)/.exec(t.trim()); return m ? m[1] : t.trim(); }
export const ZUSTAND_TEXT: Record<AgentZustand, string> = { arbeitet: 'arbeitet', wartet: 'wartet auf dich', bereit: 'bereit', still: 'still', fehler: 'Fehler' };
/** D1j: Status eines Projekts als Chip (Text, Art). Projektseite und Projekt-Blatt nutzen dieselben Werte. */
export const STATUS_CHIP: Record<string, [string, 'ok' | 'warn' | '']> = { aktiv: ['Aktiv', 'ok'], pausiert: ['Pausiert', 'warn'], abgeschlossen: ['Abgeschlossen', ''] };
/** D1j: Vorschau-Adresse aus dem Stand (nur http/https), sonst null */
export const vorschauVon = (k: Kern, slug: string): string | null => { const st = k.stand[slug]; return st && st.status === 'ok' && /^https?:\/\//.test(st.live) ? st.live : null; };
export const ZUSTAND_KURZ: Record<AgentZustand, string> = { arbeitet: 'arbeitet', wartet: 'wartet', bereit: 'bereit', still: 'still', fehler: 'Fehler' };
