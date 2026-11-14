// Agenten-Identitäten: Form, Glyphe, Bewegung und Farbe je Agent. Reine Funktionen ohne Zugriff auf Browser oder Bündel.
// Die Werte kommen aus einer Konfiguration: dem Standard-Satz (config/identitaeten.json) und, für die Farben, aus der
// Konfiguration des Mandanten (agenten[].farbe, vom Server geprüft und mit den Agenten ausgeliefert).
// Unbekannte Agenten bekommen der Reihe nach einen Eintrag aus „reserve“, damit jede neue Rolle sofort unterscheidbar ist.

/** 'planet' = Glaskugel eines Projekts (D1j). Nur die Szene setzt sie; in der Konfiguration (identitaeten.json) ist sie nicht wählbar (fehlt in FORMEN). */
export type Form = 'kreisel' | 'knoten' | 'kubus' | 'linse' | 'stapel' | 'kapsel' | 'kristall' | 'planet';
export type BewegungArt = 'kreisel' | 'schweben' | 'puls' | 'scan' | 'kreisen' | 'ruhig';
export type Form2d = 'rund' | 'blatt' | 'quadrat' | 'sechseck' | 'pille' | 'tropfen' | 'raute';
export interface Identitaet {
  id: string; name: string; rolle: string; form: Form;
  /** [dunkel, hell (Glyphe und Text auf hellem Glas), Körper (satter Ton der Fläche: Glas der 3D-Körper, 2D-Scheiben)] */
  farbe: [string, string, string]; glyphe: string; form2d: Form2d;
  bewegung: { art: BewegungArt; tempo: number };
}
export interface IdentRoh { name?: string; form?: string; farbe?: readonly string[]; glyphe?: string; form2d?: string; bewegung?: { art?: string; tempo?: number } }
export interface IdentKonfig { rollen?: Record<string, IdentRoh>; reserve?: readonly IdentRoh[] }
/** Agent, wie ihn der Server liefert (nur die Felder, die hier zählen) */
export interface AgentKurz { id: string; name?: string; rolle?: string; farbe?: readonly string[] | null }

const FORMEN: readonly Form[] = ['kreisel', 'knoten', 'kubus', 'linse', 'stapel', 'kapsel', 'kristall'];
const FORMEN_2D: readonly Form2d[] = ['rund', 'blatt', 'quadrat', 'sechseck', 'pille', 'tropfen', 'raute'];
const BEWEGUNGEN: readonly BewegungArt[] = ['kreisel', 'schweben', 'puls', 'scan', 'kreisen', 'ruhig'];
const HEX = /^#[0-9a-f]{6}$/i;
/** SVG-Pfad: nur Pfad-Befehle, Zahlen und Trenner (die Glyphe landet als Attribut im DOM) */
const PFAD = /^[MmLlHhVvCcSsQqTtAaZz0-9 .,-]{1,400}$/;
const NOTFALL: Identitaet = { id: '', name: '', rolle: '', form: 'kapsel', farbe: ['#c3ccd6', '#3b3a40', '#7d8794'], glyphe: 'M12 3v6 M12 15v6 M3 12h6 M15 12h6', form2d: 'tropfen', bewegung: { art: 'ruhig', tempo: 1 } };

/** Zwei oder drei gültige Farben (#rrggbb) als [dunkel, hell, Körper], sonst null. Fehlt der Körperton (Index 2), gilt der helle Ton (Index 1). */
export function farbSatz(f: unknown): [string, string, string] | null {
  if (!Array.isArray(f) || (f.length !== 2 && f.length !== 3) || !f.every((w) => typeof w === 'string' && HEX.test(w))) return null;
  const [d, h, k = h] = (f as string[]).map((w) => w.toLowerCase());
  return [d, h, k];
}
const eine = <T extends string>(liste: readonly T[], v: unknown, ersatz: T): T => (liste as readonly unknown[]).includes(v) ? (v as T) : ersatz;

function ausRoh(a: AgentKurz, r: IdentRoh | undefined): Identitaet {
  const tempo = Number(r?.bewegung?.tempo);
  return {
    id: a.id, name: a.name || a.id, rolle: a.rolle || '',
    form: eine(FORMEN, r?.form, NOTFALL.form), form2d: eine(FORMEN_2D, r?.form2d, NOTFALL.form2d),
    farbe: farbSatz(a.farbe) ?? farbSatz(r?.farbe) ?? [...NOTFALL.farbe],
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
/**
 * D1j: Identität eines Urhebers (Marke an Objekten, Commits, Inbox): Agent aus der Agentenliste (mit Mandanten-Farbe und Reserve wie
 * identitaetenAus) → Eintrag `rollen[id]` des Standard-Satzes (z. B. ein Urheber, der nicht mehr in der Konfiguration steht) → Notfall.
 */
export function urheberAus(cfg: IdentKonfig, agenten: readonly AgentKurz[], id: string): Identitaet {
  const aus = identitaetenAus(cfg, agenten).get(id);
  if (aus) return aus;
  const rollen = cfg.rollen ?? {};
  if (!Object.prototype.hasOwnProperty.call(rollen, id)) return notfallIdentitaet(id);
  const r = rollen[id];
  return ausRoh({ id, name: typeof r?.name === 'string' && r.name ? r.name : id }, r);
}
/** Farben einer Identität als CSS-Variablen für das DOM: --id-d (dunkel), --id-h (hell, Text und Glyphe), --id-k (Körperton, nur Flächen) */
export const idVariablen = (i: Identitaet): Record<'--id-d' | '--id-h' | '--id-k', string> => ({ '--id-d': i.farbe[0], '--id-h': i.farbe[1], '--id-k': i.farbe[2] });
/** Identität für eine Kennung, die nicht in der Agentenliste steht (sollte nicht vorkommen): neutral, aber gültig */
export const notfallIdentitaet = (id: string): Identitaet => ({ ...NOTFALL, id, name: id, farbe: [...NOTFALL.farbe], bewegung: { ...NOTFALL.bewegung } });
