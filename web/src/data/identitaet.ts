// Agenten-Identitäten: Form, Glyphe, Bewegung und Farbe je Agent. Reine Funktionen ohne Zugriff auf Browser oder Bündel.
// Die Werte kommen aus einer Konfiguration: dem Standard-Satz (config/identitaeten.json) und, für die Farben, aus der
// Konfiguration des Mandanten (agenten[].farbe, vom Server geprüft und mit den Agenten ausgeliefert).
// Unbekannte Agenten bekommen der Reihe nach einen Eintrag aus „reserve“, damit jede neue Rolle sofort unterscheidbar ist.

export type Form = 'kreisel' | 'knoten' | 'kubus' | 'linse' | 'stapel' | 'kapsel' | 'kristall';
export type BewegungArt = 'kreisel' | 'schweben' | 'puls' | 'scan' | 'kreisen' | 'ruhig';
export type Form2d = 'rund' | 'blatt' | 'quadrat' | 'sechseck' | 'pille' | 'tropfen' | 'raute';
export interface Identitaet {
  id: string; name: string; rolle: string; form: Form;
  /** [dunkel, hell] */
  farbe: [string, string]; glyphe: string; form2d: Form2d;
  bewegung: { art: BewegungArt; tempo: number };
}
export interface IdentRoh { form?: string; farbe?: readonly string[]; glyphe?: string; form2d?: string; bewegung?: { art?: string; tempo?: number } }
export interface IdentKonfig { rollen?: Record<string, IdentRoh>; reserve?: readonly IdentRoh[] }
/** Agent, wie ihn der Server liefert (nur die Felder, die hier zählen) */
export interface AgentKurz { id: string; name?: string; rolle?: string; farbe?: readonly string[] | null }

const FORMEN: readonly Form[] = ['kreisel', 'knoten', 'kubus', 'linse', 'stapel', 'kapsel', 'kristall'];
const FORMEN_2D: readonly Form2d[] = ['rund', 'blatt', 'quadrat', 'sechseck', 'pille', 'tropfen', 'raute'];
const BEWEGUNGEN: readonly BewegungArt[] = ['kreisel', 'schweben', 'puls', 'scan', 'kreisen', 'ruhig'];
const HEX = /^#[0-9a-f]{6}$/i;
/** SVG-Pfad: nur Pfad-Befehle, Zahlen und Trenner (die Glyphe landet als Attribut im DOM) */
const PFAD = /^[MmLlHhVvCcSsQqTtAaZz0-9 .,-]{1,400}$/;
const NOTFALL: Identitaet = { id: '', name: '', rolle: '', form: 'kapsel', farbe: ['#c3ccd6', '#3b3a40'], glyphe: 'M12 3v6 M12 15v6 M3 12h6 M15 12h6', form2d: 'tropfen', bewegung: { art: 'ruhig', tempo: 1 } };

/** Zwei gültige Farben (#rrggbb) als [dunkel, hell], sonst null */
export function farbPaar(f: unknown): [string, string] | null {
  return Array.isArray(f) && f.length === 2 && typeof f[0] === 'string' && typeof f[1] === 'string' && HEX.test(f[0]) && HEX.test(f[1]) ? [f[0].toLowerCase(), f[1].toLowerCase()] : null;
}
const eine = <T extends string>(liste: readonly T[], v: unknown, ersatz: T): T => (liste as readonly unknown[]).includes(v) ? (v as T) : ersatz;

function ausRoh(a: AgentKurz, r: IdentRoh | undefined): Identitaet {
  const tempo = Number(r?.bewegung?.tempo);
  return {
    id: a.id, name: a.name || a.id, rolle: a.rolle || '',
    form: eine(FORMEN, r?.form, NOTFALL.form), form2d: eine(FORMEN_2D, r?.form2d, NOTFALL.form2d),
    farbe: farbPaar(a.farbe) ?? farbPaar(r?.farbe) ?? [NOTFALL.farbe[0], NOTFALL.farbe[1]],
    glyphe: typeof r?.glyphe === 'string' && PFAD.test(r.glyphe) ? r.glyphe : NOTFALL.glyphe,
    bewegung: { art: eine(BEWEGUNGEN, r?.bewegung?.art, NOTFALL.bewegung.art), tempo: Number.isFinite(tempo) && tempo > 0 && tempo <= 3 ? tempo : 1 },
  };
}

/** Identität je Agent, in der Reihenfolge der Agentenliste. Gleiche Liste und gleiche Konfiguration ergeben immer dasselbe. */
export function identitaetenAus(cfg: IdentKonfig, agenten: readonly AgentKurz[]): Map<string, Identitaet> {
  const rollen = cfg.rollen ?? {}; const reserve = cfg.reserve ?? [];
  const out = new Map<string, Identitaet>(); let n = 0;
  for (const a of agenten) {
    if (!a || typeof a.id !== 'string' || out.has(a.id)) continue;
    const r = Object.prototype.hasOwnProperty.call(rollen, a.id) ? rollen[a.id] : reserve.length ? reserve[n++ % reserve.length] : undefined;
    out.set(a.id, ausRoh(a, r));
  }
  return out;
}
/** Identität für eine Kennung, die nicht in der Agentenliste steht (sollte nicht vorkommen): neutral, aber gültig */
export const notfallIdentitaet = (id: string): Identitaet => ({ ...NOTFALL, id, name: id, farbe: [NOTFALL.farbe[0], NOTFALL.farbe[1]], bewegung: { ...NOTFALL.bewegung } });
