// D1j: Etiketten und Reihenfolge der Projekte im Orbit. Reine Funktionen; Platz, Farbe und Zeichen rechnet der Server
// (server/projekte.mjs), hier steht nur, wie die Oberfläche sie zeigt. Kein JSON-Import (läuft auch unter node --test).
import type { Kern, Lauf, ProjektLage } from '../api/typen';

/** Dichte der Etiketten: voll (Marke, Name, Zeile), kompakt (Marke, Name), zeichen (nur Marke mit Zahl) */
export type Dichte = 'voll' | 'kompakt' | 'zeichen';
/** Nach Menge und Breite: breit (ab 900 px) bis 10 Projekte voll, darüber kompakt; schmal bis 6 voll, 7 kompakt, ab 8 nur Zeichen
 *  (J6a, Abweichung von SPEC J6 „ab 11“: „kompakt“ überdeckte sich bei 390 px ab 8 Projekten, gemessen 28 Paare bei 10) */
export const dichte = (n: number, breite: number): Dichte =>
  breite >= 900 ? (n <= 10 ? 'voll' : 'kompakt') : n <= 6 ? 'voll' : n <= 7 ? 'kompakt' : 'zeichen';
/** 2D-Scheiben (Stage): bis 6 voll, bis 10 kompakt, darüber nur Zeichen; J6a gilt nur für die Etiketten der 3D-Szene am Handy */
export const dichte2D = (n: number): Dichte => (n <= 6 ? 'voll' : n <= 10 ? 'kompakt' : 'zeichen');

/** Etikett zeigt nur die Marke: Dichte „zeichen“, äußere Bahn bei mehr als 10 Projekten oder ein anderes Projekt im Fokus */
export const nurMarke = (l: ProjektLage, n: number, d: Dichte, fokus: string | null): boolean =>
  (d === 'zeichen' || (n > 10 && l.platz.bahn > 0) || !!fokus) && fokus !== l.slug;

/** Zahl-Abzeichen (offene Fragen): nie doppelt zur Zeile (H1). Bei Dichte „voll“ nur, wenn das Etikett ohne Zeile steht (nurMarke, B10). */
export const abzeichenSichtbar = (l: ProjektLage, d: Dichte, nurMarke: boolean): boolean => l.offen > 0 && (d !== 'voll' || nurMarke);

/** Tippen auf ein Projekt in 3D (Etikett oder Körper): erstes Tippen fliegt hin („fokus“); zweites Tippen auf das Projekt im Fokus öffnet
 *  nur am Handy das Projekt-Blatt („blatt“, SPEC 7). Am Desktop steht der Inhalt schon in der Fokus-Ebene, sie bleibt („bleibt“). */
export const projektTippen = (fokus: string | null, slug: string, handy: boolean): 'fokus' | 'blatt' | 'bleibt' =>
  fokus !== slug ? 'fokus' : handy ? 'blatt' : 'bleibt';

/** Zeile unter dem Namen: überfällig vor allem, sonst gedämpfter Status mit offenen Fragen, sonst „N offen“ oder „ruhig“ */
export const zeile = (l: ProjektLage): string =>
  l.ueberfaellig ? 'überfällig'
    : l.gedaempft ? (l.status === 'pausiert' ? 'pausiert' : 'abgeschlossen') + (l.offen ? ` · ${l.offen} offen` : l.laeuft ? ` · ${IN_ARBEIT}` : '')
      : l.offen ? `${l.offen} offen` : l.laeuft ? IN_ARBEIT : 'ruhig';
// D1l: Rangfolge der Zeile: überfällig > offen > in Arbeit > ruhig. „in Arbeit“ ersetzt nur „ruhig“ (bzw. hängt an „pausiert“);
// bei Offenem trägt der Lauf-Ring das „läuft“ allein, die Zahl bleibt das Hauptsignal (Brief D1l, Aufgabe 1).

/** D1l: Wort für den Zustand „läuft“ (überall gleich: Etikett, HQ-Zeile, Kopf-Chip, Liste) */
export const IN_ARBEIT = 'in Arbeit';
/** Anzeigename der Rolle einer Laufmarke: wie die Urheber-Marken (identitaeten.json; coder = „Umsetzung“, K-H3), sonstiges = „Helfer“ */
const ROLLE: Record<string, string> = { designer: 'Designer', researcher: 'Researcher', coder: 'Umsetzung', librarian: 'Librarian', sonstiges: 'Helfer' };
export const rolleName = (r: string | null): string => (r && ROLLE[r]) || ROLLE.sonstiges;
/** Dauer seit dem Start: „gerade gestartet“ (< 1 Min.), „seit 14 Min.“, „seit 1 Std. 5 Min.“ (Marken verfallen nach 4 Std.) */
export function seitText(seit: string, jetzt = Date.now()): string {
  const m = Math.floor((jetzt - Date.parse(seit)) / 60000);
  if (!Number.isFinite(m) || m < 1) return 'gerade gestartet';
  if (m < 60) return `seit ${m} Min.`;
  const h = Math.floor(m / 60); const r = m % 60;
  return `seit ${h} Std.${r ? ` ${r} Min.` : ''}`;
}
/** Eine Zeile je Lauf: Titel („Designer“ bzw. „Reiter arbeitet“) und Meta („vom HQ · seit 14 Min.“) */
export function laufTexte(x: Lauf, jetzt = Date.now()): { t: string; m: string } {
  if (x.quelle === 'reiter') return { t: 'Reiter arbeitet', m: seitText(x.seit, jetzt) };
  const von = x.von === 'hq' ? 'vom HQ' : x.von === 'reiter' ? 'vom Reiter' : '';
  return { t: rolleName(x.rolle), m: [von, seitText(x.seit, jetzt)].filter(Boolean).join(' · ') };
}
/** Screenreader-Satz zu den Läufen eines Projekts bzw. des HQ (ohne Rolle/Dauer, wenn die Instanz sie nicht liefert) */
export function laufSatz(laeuft: boolean | undefined, laeufe: readonly Lauf[] | undefined, jetzt = Date.now()): string {
  if (!laeuft) return '';
  if (!laeufe?.length) return 'In Arbeit.';
  return 'In Arbeit: ' + laeufe.map((x) => { const t = laufTexte(x, jetzt); return `${t.t}, ${t.m.replace(/ · /g, ', ')}`; }).join('; ').replace(/\.$/, '') + '.'; // „Min.“ am Ende: kein doppelter Punkt
}
/** Screenreader-Zusatz an einer Projekt-Schaltfläche. zeileGelesen: die sichtbare Zeile wird mitgelesen (sie sagt dann schon „in Arbeit“) */
export function laufSr(l: Pick<ProjektLage, 'laeuft' | 'laeufe' | 'offen' | 'ueberfaellig'>, zeileGelesen: boolean, jetzt = Date.now()): string {
  if (!l.laeuft) return '';
  const satz = laufSatz(true, l.laeufe, jetzt);
  const schonGesagt = zeileGelesen && !l.offen && !l.ueberfaellig;
  if (!schonGesagt) return ' ' + satz;
  const rest = satz.replace(/^In Arbeit[.:]\s*/, '');
  return rest ? ' ' + rest[0].toUpperCase() + rest.slice(1) : '';
}
/** Endung zu „N weitere(r)“: 1 → „weiterer“ (ein weiterer Lauf), sonst „weitere“ */
export const weitere = (n: number): string => `${n} ${n === 1 ? 'weiterer' : 'weitere'}`;
/** D1l (Design-Review 1): Ab dieser Zahl von Projekten im Orbit zeigt die HQ-Kapsel am Desktop nur „◔ N“ statt „◔ N in Arbeit“,
 *  sonst verdeckt ein Zahl-Abzeichen das „HQ“. Der Screenreader-Text bleibt vollständig. */
export const SEGMENT_KURZ_AB = 11;
export const segmentText = (inArbeit: number, projekte: number): string => (projekte >= SEGMENT_KURZ_AB ? String(inArbeit) : `${inArbeit} ${IN_ARBEIT}`);
/** Zahl hinter „alles ruhig ·“: Orte mit Lauf-Ring im Bild = Projekte im Orbit, die laufen, plus das HQ selbst */
export const inArbeitZahl = (k: Pick<Kern, 'orbit'>): number => k.orbit.projekte.filter((p) => p.laeuft).length + (k.orbit.hq?.laeuft ? 1 : 0);

/** Name im Etikett ohne Klammerzusatz („Name (Zusatz)“ → „Name“); Seiten und Listen zeigen den vollen Namen */
export const kurzName = (name: string): string => name.replace(/\s*\(.*?\)\s*/g, ' ').trim() || name;

/** Reihenfolge im Bild: im Uhrzeigersinn ab oben, innen vor außen (Pfeiltasten, Mini-Karte, Leiste) */
export const imUhrzeigersinn = (l: readonly ProjektLage[]): ProjektLage[] =>
  [...l].sort((a, b) => a.platz.bahn - b.platz.bahn || ((a.platz.winkel + 450) % 360) - ((b.platz.winkel + 450) % 360));

/** Zahl der Bahnen: größte Bahn + 1, mindestens 1 */
export const bahnenVon = (l: readonly ProjektLage[]): number => l.reduce((m, x) => Math.max(m, x.platz.bahn + 1), 1);

/** 2D: Platz einer Scheibe in Prozent der Bühne. Eine Bahn als Ellipse RX 37 / RY 33 wie D1i; zwei Bahnen innen 27 / 24, außen 42,5 / 38,5 (SPEC 5) */
export const CY_2D = 47;
const BAHN_2D = { eine: { rx: 37, ry: 33 }, zwei: [{ rx: 27, ry: 24 }, { rx: 42.5, ry: 38.5 }] } as const;
export const bahn2d = (bahn: number, bahnen: number): { rx: number; ry: number } => (bahnen > 1 ? BAHN_2D.zwei[Math.min(1, Math.max(0, bahn))] : BAHN_2D.eine);
export const pos2d = (platz: ProjektLage['platz'], bahnen: number): { x: number; y: number } => {
  const a = (platz.winkel * Math.PI) / 180; const b = bahn2d(platz.bahn, bahnen);
  return { x: 50 + b.rx * Math.cos(a), y: CY_2D + b.ry * Math.sin(a) };
};

/** Farben eines Projekts als CSS-Variablen (gleiche Namen wie bei den Agenten): --id-d dunkel, --id-h hell, --id-k Körper */
export const projVariablen = (l: Pick<ProjektLage, 'farbe'>): Record<'--id-d' | '--id-h' | '--id-k', string> =>
  ({ '--id-d': l.farbe[0], '--id-h': l.farbe[1], '--id-k': l.farbe[2] });

/** Suffix der Abschnitts-Kennungen von ProjektAbschnitte je Ort. Blatt und Fokus-Ebene können am Handy gleichzeitig stehen (SPEC 7),
 *  deshalb hängt die Kennung am Ort und nicht an „dichter“ (sonst doppelte IDs für aria-labelledby). */
export const ABSCHNITT_SUFFIX = { seite: '', fokus: '-e', blatt: '-b' } as const;
/** Kennung eines Abschnitts: <teil>-<slug><suffix>, z. B. h-stand-alpha-b */
export const abschnittId = (teil: string, slug: string, idSuffix: string): string => `${teil}-${slug}${idSuffix}`;
