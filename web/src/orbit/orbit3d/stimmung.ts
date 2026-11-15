// Stimmungswerte der 3D-Szene als eine Token-Schicht: alles, was sich zwischen „dunkel“ (Deep Space) und „hell“ (Tageslicht) unterscheidet
// und in Zahlen festliegt, steht hier und nur hier. Szene, Himmel und Körper lesen diese Werte und blenden stetig über.
//
// Stand: D1i (freigegeben). DUNKEL = D1g mit getöntem Nachtglas (D1i: Körperton im Glas, Innenleuchten, farbige Lichtkante);
// Himmel, Lichter, Rim-Mantel, Boden, Punkte, Nachbearbeitung und Kern sind in Dunkel unverändert D1g.
// HELL = D1h „Tageslicht“ (Morgendämmerung, farbiges Glas) mit D1i (Kern als Perle mit Innenlicht, Hochformat unten leichter und kühler).
// Das Gegenstück im DOM: styles/stimmung-hell.css. Die Farben der Agenten kommen aus der Identität (config/identitaeten.json bzw. Mandant).
// Nicht hier: Formwerte in den Shadern (Lage des Kontaktschattens, Breite der Punktkontur, Lage der Lichtbänder), die keine Farbe tragen.
// Felder, die in einer Stimmung keine Wirkung haben, stehen dort auf 0; eine Farbe neben einem Anteil 0 ist ohne Wirkung.

type RGB = readonly [number, number, number];

/** Himmel. Linearfarben, vorzeichenbehaftet (im Hellen darf der Nebel auch abdunkeln).
 *  a, b = zwei Nebelfarben, w = feine Adern, gain/wisp = Stärken, glow = weiches Licht links oben, lights = Softboxen der Umgebung.
 *  D1h: Verlauf quer über das Bild (cool links oben → pearl → warm rechts unten), gradK = Stärke; beam = Lichtbänder (Farbe addiert), beamK = Stärke.
 *  D1i: hoch = Hochformat (Handy). anteil = wie stark das Hochformat wirkt (0 … 1), warm = Farbe des unteren Verlaufsendes im Hochformat,
 *  schleier = um so viel wird die Nebelfarbe a (Pfirsichschleier) gesenkt, band = um so viel werden die Lichtbänder gesenkt. */
export interface SkyMood {
  top: number[]; bot: number[]; a: number[]; b: number[]; w: number[]; gain: number; wisp: number; glow: number[]; glowA: number; lights: number;
  cool: number[]; pearl: number[]; warm: number[]; gradK: number; beam: number[]; beamK: number;
  hoch: { anteil: number; warm: number[]; schleier: number; band: number };
}
/** Eine Materialfamilie. Farbe des Materials = c + Körperton der Identität (zu Weiß gemischt um tonWeiss) · ton.
 *  met = Metall, ro = Rauheit, cc/ccr = Klarlack und dessen Rauheit, env = Stärke des Umgebungsreflexes,
 *  innen = Innenleuchten im Glow-Ton der Identität, kante = Anteil des Glow-Tons an der feinen Lichtkante (Rest: `kante.licht`). */
export interface KoerperTon { c: RGB; ton: number; tonWeiss: number; met: number; ro: number; cc: number; ccr: number; env: number; innen: number; kante: number }

export interface Stimmung3D {
  himmel: SkyMood;
  /** Sterne (Deckkraft 0 … 1) */
  sterne: number;
  /** Funkelpunkte: Deckkraft, Größenfaktor */
  funkel: { deckkraft: number; groesse: number };
  /** Nachbearbeitung: Belichtung, Bloom (Stärke, Radius, Schwelle), Vignette (Stärke, Farbe), Korn, Farbsaum, Sättigung */
  nach: { exposure: number; bloom: number; bloomR: number; bloomT: number; vig: number; vigCol: RGB; grain: number; ca: number; sat: number };
  /** Lampen und Umgebungslicht */
  licht: { key: number; hemi: number; rim: number; env: number };
  /** Körper der Agenten: 'body' = Glas, 'trim' = Beschlag (Metall) */
  koerper: { body: KoerperTon; trim: KoerperTon };
  /** Kleine Einlagen (Ringmarken, Linie, Leiterbahnen). Grundton: Dunkel = Akzentfarbe der Identität (farbe[0]), Hell = Körperton (farbe[2]); weiss = Anteil Weiß darin */
  einlage: { weiss: number };
  /** Kante aller Körper (Fresnel im Material): additives Licht, multiplikative Abdunkelung, Potenz */
  kante: { licht: RGB; dunkel: number; potenz: number };
  /** Rim-Mantel in der Akzentfarbe: Stärke, Potenz, Ton (Akzent wird zu Weiß gemischt und/oder skaliert) */
  mantel: { staerke: number; potenz: number; weiss: number; faktor: number };
  /** Kern in der Mitte (D1j: Perle des HQ; den feinen Einzelring aus D1g ersetzt der HQ-Kreisel). innen = Innenlicht (Farbe, Stärke, Sockel am Rand, Potenz zur Mitte), rand = Randglanz (Farbe, Stärke, Potenz),
   *  hof = Lichthof (Farbe und ihr Anteil gegenüber der Zustandsfarbe, Deckkraft, Atmen, Größe) */
  kern: {
    c: RGB; met: number; ro: number; env: number;
    innen: { c: RGB; k: number; sockel: number; potenz: number };
    rand: { c: RGB; k: number; potenz: number };
    hof: { c: RGB; anteil: number; k: number; atem: number; groesse: number };
  };
  /** Boden: Schattenfarbe unter den Agenten; ton/tonK = farbiger Schatten des Farbglases (Helligkeit des Agententons, Mischanteil), lichtfleck = Kaustik */
  boden: { schatten: RGB; ton: number; tonK: number; lichtfleck: number };
  /** Satelliten-Punkte: Hof (0 … 1), Kontur (0 … 1), Größenfaktor */
  punkte: { hof: number; kontur: number; groesse: number };
}

const DUNKEL: Stimmung3D = {
  himmel: {
    top: [0.0022, 0.0038, 0.0095], bot: [0.0045, 0.0075, 0.0170],
    a: [0.0070, 0.0130, 0.0275], b: [0.0045, 0.0150, 0.0225], w: [0.030, 0.052, 0.085],
    gain: 1.0, wisp: 0.55, glow: [0.030, 0.058, 0.120], glowA: 0.8, lights: 0,
    cool: [0, 0, 0], pearl: [0, 0, 0], warm: [0, 0, 0], gradK: 0, beam: [0, 0, 0], beamK: 0,
    hoch: { anteil: 0, warm: [0.84, 0.84, 0.97], schleier: 0, band: 0 },
  },
  sterne: 1,
  funkel: { deckkraft: 1, groesse: 1 },
  nach: { exposure: 0.98, bloom: 0.2, bloomR: 0.4, bloomT: 1.7, vig: 0.55, vigCol: [0.0, 0.002, 0.006], grain: 0.012, ca: 0.35, sat: 1.0 },
  licht: { key: 0.03, hemi: 0.10, rim: 0.015, env: 1.0 },
  koerper: {
    // D1i: getöntes Nachtglas. Nicht wieder aufnehmen (geprüft): ton ≥ 0,30 und innen ≥ 0,30 (Designer wird Bonbon-Rosa, Würfel Neonblau).
    body: { c: [0.038, 0.048, 0.070], ton: 0.22, tonWeiss: 0, met: 0.60, ro: 0.27, cc: 1, ccr: 0.16, env: 1.05, innen: 0.22, kante: 0.66 },
    trim: { c: [0.24, 0.26, 0.31], ton: 0.16, tonWeiss: 0, met: 1, ro: 0.32, cc: 0.35, ccr: 0.16, env: 0.85, innen: 0, kante: 0.50 },
  },
  einlage: { weiss: 0 },
  kante: { licht: [0.26, 0.38, 0.58], dunkel: 0, potenz: 3.0 },
  mantel: { staerke: 0.95, potenz: 3.4, weiss: 0.5, faktor: 1.15 },
  kern: {
    c: [0.012, 0.014, 0.024], met: 0.85, ro: 0.3, env: 0.8,
    innen: { c: [0.62, 0.76, 1.0], k: 0, sockel: 0.10, potenz: 1.8 },
    rand: { c: [0.90, 0.92, 1.0], k: 0, potenz: 3.5 },
    hof: { c: [0.22, 0.40, 1.0], anteil: 0, k: 0.07, atem: 0.03, groesse: 3.0 },
  },
  boden: { schatten: [0.1, 0.12, 0.17], ton: 0, tonK: 0, lichtfleck: 0 },
  punkte: { hof: 1, kontur: 0, groesse: 1 },
};

const HELL: Stimmung3D = {
  himmel: {
    // Tageslicht (D1h): kühles Morgenblau links oben → Perlmutt → warmer Pfirsich rechts unten; Nebel als zarte Farbschleier, Dunstadern in Flieder
    top: [0.80, 0.86, 0.96], bot: [0.96, 0.88, 0.80],
    a: [0.110, 0.025, -0.075], b: [-0.110, -0.045, 0.035], w: [-0.100, -0.120, -0.035],
    gain: 1.0, wisp: 0.85, glow: [1.0, 0.985, 0.95], glowA: 0.55, lights: 1,
    cool: [0.50, 0.64, 0.92], pearl: [0.97, 0.93, 0.97], warm: [0.97, 0.64, 0.46], gradK: 1, beam: [0.130, 0.110, 0.085], beamK: 1.5,
    // D1i: im Hochformat unten Perlmutt-Flieder statt Pfirsich, Pfirsichschleier und Lichtbänder gesenkt
    hoch: { anteil: 1, warm: [0.84, 0.84, 0.97], schleier: 0.55, band: 0.4 },
  },
  sterne: 0,
  funkel: { deckkraft: 0.75, groesse: 1.6 }, // die Funkelpunkte bleiben als zarter Lichtstaub
  nach: { exposure: 0.97, bloom: 0.04, bloomR: 0.3, bloomT: 1.5, vig: 0.34, vigCol: [0.52, 0.50, 0.72], grain: 0.020, ca: 0.2, sat: 1.0 },
  licht: { key: 1.2, hemi: 0.3, rim: 0.4, env: 1.0 },
  koerper: {
    // D1h: farbiges Glas. body = lackiertes Farbglas (Dielektrikum, glatt, voller Klarlack), trim = eloxiertes Metall (Körperton aufgehellt)
    body: { c: [0, 0, 0], ton: 0.70, tonWeiss: 0, met: 0, ro: 0.12, cc: 1, ccr: 0.06, env: 1.7, innen: 0, kante: 0 },
    trim: { c: [0, 0, 0], ton: 0.95, tonWeiss: 0.6, met: 1, ro: 0.20, cc: 0.4, ccr: 0.14, env: 1.6, innen: 0, kante: 0 },
  },
  einlage: { weiss: 0.74 },
  kante: { licht: [0, 0, 0], dunkel: 0.72, potenz: 2.6 },
  mantel: { staerke: 0.85, potenz: 4.6, weiss: 0, faktor: 0.32 },
  kern: {
    // D1i: Perle mit Innenlicht in HQ-Blau (Mitte hell, zum Rand tiefer, perlweißer Randglanz) und weicher blauer Hof.
    // Nicht wieder aufnehmen (geprüft): flache Emission (blaue Scheibe), Samtglanz/Iridescence (neue Shadermerkmale).
    c: [0.06, 0.14, 0.62], met: 0.04, ro: 0.30, env: 0.55,
    innen: { c: [0.62, 0.76, 1.0], k: 1.0, sockel: 0.10, potenz: 1.8 },
    rand: { c: [0.90, 0.92, 1.0], k: 0.5, potenz: 3.5 },
    hof: { c: [0.22, 0.40, 1.0], anteil: 0.85, k: 0.9, atem: 0.06, groesse: 6.5 },
  },
  boden: { schatten: [0.17, 0.14, 0.26], ton: 0.45, tonK: 0.55, lichtfleck: 0.10 },
  punkte: { hof: 0, kontur: 1, groesse: 1.3 },
};

export const STIMMUNG: { readonly dunkel: Stimmung3D; readonly hell: Stimmung3D } = { dunkel: DUNKEL, hell: HELL };

/** Glow-Ton einer Identität (D1i): Farbton und Sättigung des Körpertons, einheitliche Helligkeit, damit jede Rolle gleich hell leuchtet.
 *  l = Helligkeit (HSL), sMin = Mindestsättigung. Gilt für beide Stimmungen (in Hell ist sein Anteil 0). */
export const GLUT = { l: 0.56, sMin: 0.55 } as const;

// ---------- D1j: Projekte im Orbit ----------
/** Zustand und Dämpfung der Projektkörper (gelten in beiden Stimmungen).
 *  innerK = Anteil des Innenleuchtens der Kugel gegenüber den Agenten-Körpern (große Fläche zur Kamera: sonst wirkt sie wie eine Lampe),
 *  ringBereit/ringWartet = Deckkraft des Zustandsrings, gedaempftKoerper/gedaempftRing = Faktoren für pausierte/abgeschlossene Projekte
 *  mit Offenem, nachbarFokus = Nachbarn im Fokus eines Projekts, hqFokus = HQ-Kreisel im Fokus eines Projekts. */
export const PROJEKT = { innerK: 0.5, ringBereit: 0.10, ringWartet: 0.95, gedaempftKoerper: 0.46, gedaempftRing: 0.6, nachbarFokus: 0.34, hqFokus: 0.5 } as const;

/** Zeichen auf der Kugel (H3: mindestens 3 : 1 gegen die gezeichnete Kugel). weiss/tinte = die beiden neutralen Zeichenfarben,
 *  konturPx/konturDeckkraft = Kontur der Buchstaben in der Textur (128 px).
 *  Kugelton, gegen den gerechnet wird (gemessen im Bild, Software-WebGL, 1440 × 900, 14.11.2026, Bericht Aufgabe 6):
 *  dunkel = Nachtglas grund mit Anteil `anteil` Körperton; hell = Körperton farbe[2] mit Anteil `weiss` Weiß, gedämpft mit `weissGedaempft`
 *  (die gedämpfte Kugel ist zu 54 % durchsichtig, der helle Himmel scheint durch: gemessen ≈ Körperton zur Hälfte mit Weiß gemischt). */
export const ZEICHEN = {
  dunkel: { grund: '#060a12', anteil: 0.42 }, hell: { weiss: 0, weissGedaempft: 0.5 },
  weiss: '#ffffff', tinte: '#0b0f18', min: 3, konturPx: 5, konturDeckkraft: 0.45,
} as const;

const kanal = (hex: string, i: number) => parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
const linear = (v: number) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
const leuchtdichte = (hex: string) => 0.2126 * linear(kanal(hex, 0)) + 0.7152 * linear(kanal(hex, 1)) + 0.0722 * linear(kanal(hex, 2));
/** Kontrast zweier Farben (#rrggbb) nach WCAG 2 (1 … 21) */
export function kontrast(a: string, b: string): number { const x = leuchtdichte(a), y = leuchtdichte(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
export const misch = (a: string, b: string, t: number): string => '#' + [0, 1, 2].map((i) => Math.round(kanal(a, i) * (1 - t) + kanal(b, i) * t).toString(16).padStart(2, '0')).join('');

/** Gezeichneter Kugelton (siehe ZEICHEN), gegen den das Zeichen 3 : 1 erreichen muss */
export function kugelTon(farbe: readonly [string, string, string], stimmung: 'dunkel' | 'hell', gedaempft = false): string {
  return stimmung === 'dunkel' ? misch(ZEICHEN.dunkel.grund, farbe[2], ZEICHEN.dunkel.anteil) : misch(farbe[2], ZEICHEN.weiss, gedaempft ? ZEICHEN.hell.weissGedaempft : ZEICHEN.hell.weiss);
}
/** Gilt für das Zeichen gerade der gedämpfte Kugelton? Nur wenn das Projekt gedämpft ist UND der Körper auch so gezeichnet wird:
 *  im Fokus hebt die Szene die Dämpfung auf (dim → 1), dann gilt der ungedämpfte Ton. Schwelle = Mitte zwischen voll und gedämpft. */
export const zeichenGedaempft = (gedaempft: boolean, dim: number): boolean => gedaempft && dim < (1 + PROJEKT.gedaempftKoerper) / 2;
/** Farbe des Zeichens auf der Kugel je Stimmung (farbe = [dunkel, hell, Körper] des Projekts; gedaempft = pausiert/abgeschlossen mit Offenem).
 *  Dunkel: immer Weiß. Abweichung von SPEC 3.1 (Akzentton farbe[0]), weil H3 (≥ 3 : 1 im Bild) vorgeht: Im Fokus liegt je nach Platz ein
 *  Glanzlicht des Nachtglases unter dem Zeichen (Kugel L ≈ 0,2); der Akzentton fiel dort auf 2,45 : 1. Weiß gemessen (Belege D1j, Smaragd im
 *  Fokus an Platz 4, gedämpft und ungedämpft gleich): Strichkern 3,6 : 1, Median aller Glyphen-Pixel 3,3 : 1 (1440) bzw. 2,8 : 1 (390).
 *  H3b: H3 gilt im Fokus und in der Nahsicht, Maß Strichkern (Zeichenfarbe gegen den gezeichneten Kugelton): 3,24 bis 5,94 : 1 Dunkel, 3,68 bis
 *  5,44 : 1 Hell. Zweitmaß Median aller Glyphen-Pixel dort 2,0 bis 4,1 : 1 (mischt Kantenglättung und Kontur ein, unterschätzt). In der Übersicht ist das
 *  Zeichen wenige Pixel groß und Dekor (Canvas aria-hidden, dort je nach Farbe und Größe 1,0 bis 6 : 1), die Identität tragen die Marken im DOM (AA).
 *  Hell: Weiß oder Tinte, je nachdem, was gegen den Kugelton mehr Kontrast hat (Gravur im Farbglas).
 *  kontur = die andere der beiden neutralen Farben (die mit mehr Kontrast zur Füllung). In Dunkel also Tinte um Weiß: Sie trennt das Zeichen
 *  gerade dort vom Glanzlicht, wo Weiß auf Weiß träfe; die Identität trägt weiter die Kugel und die Marke im DOM. */
export function zeichenFarbe(farbe: readonly [string, string, string], stimmung: 'dunkel' | 'hell', gedaempft = false): { fill: string; kontur: string } {
  const Z = ZEICHEN; const kugel = kugelTon(farbe, stimmung, gedaempft);
  const fill = stimmung === 'dunkel' ? Z.weiss : kontrast(Z.weiss, kugel) >= kontrast(Z.tinte, kugel) ? Z.weiss : Z.tinte;
  return { fill, kontur: kontrast(Z.weiss, fill) >= kontrast(Z.tinte, fill) ? Z.weiss : Z.tinte };
}
