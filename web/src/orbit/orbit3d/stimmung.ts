// Stimmungswerte der 3D-Szene als eine Token-Schicht: alles, was sich zwischen „dunkel“ (Deep Space) und „hell“ unterscheidet
// und in Zahlen festliegt, steht hier und nur hier. Szene, Himmel und Körper lesen diese Werte und blenden stetig über.
//
// DUNKEL ist freigegeben (D1g) und bleibt, wie es ist.
// HELL ist ein PLATZHALTER mit den Werten aus D1g (Porzellan). Die helle Fassung wird überarbeitet; für die neue Fassung
// werden nur die Werte in `HELL` getauscht (gleiche Felder, gleiche Einheiten). Das Gegenstück im DOM: styles/stimmung-hell.css.
// Nicht hier: Formwerte in den Shadern (Lage des Kontaktschattens, Breite der Punktkontur), die keine Farbe tragen.

type RGB = readonly [number, number, number];

/** Himmel. Linearfarben, vorzeichenbehaftet (im Hellen darf der Nebel auch abdunkeln).
 *  a, b = zwei Nebelfarben, w = feine Adern, gain/wisp = Stärken, glow = weiches Licht links oben, lights = Softboxen der Umgebung. */
export interface SkyMood { top: number[]; bot: number[]; a: number[]; b: number[]; w: number[]; gain: number; wisp: number; glow: number[]; glowA: number; lights: number }
/** Eine Materialfamilie: Farbe, Metall, Rauheit, Klarlack, Stärke des Umgebungsreflexes */
export interface KoerperTon { c: RGB; met: number; ro: number; cc: number; env: number }

export interface Stimmung3D {
  himmel: SkyMood;
  /** Sterne und Funkelsterne (Deckkraft 0 … 1) */
  sterne: number;
  /** Nachbearbeitung: Belichtung, Bloom (Stärke, Radius, Schwelle), Vignette (Stärke, Farbe), Korn, Farbsaum, Sättigung */
  nach: { exposure: number; bloom: number; bloomR: number; bloomT: number; vig: number; vigCol: RGB; grain: number; ca: number; sat: number };
  /** Lampen und Umgebungslicht */
  licht: { key: number; hemi: number; rim: number; env: number };
  /** Körper der Agenten: 'body' = Glas-Metall bzw. Porzellan, 'trim' = Beschlag */
  koerper: { body: KoerperTon; trim: KoerperTon };
  /** Kante aller Körper (Fresnel im Material): additives Licht, multiplikative Abdunkelung, Potenz */
  kante: { licht: RGB; dunkel: number; potenz: number };
  /** Rim-Mantel in der Akzentfarbe: Stärke, Potenz, Ton (Akzent wird zu Weiß gemischt und/oder skaliert) */
  mantel: { staerke: number; potenz: number; weiss: number; faktor: number };
  /** Kern in der Mitte */
  kern: { c: RGB; met: number; ro: number; env: number; ringe: number };
  /** Boden: Schattenfarbe unter den Agenten */
  boden: { schatten: RGB };
  /** Satelliten-Punkte: Hof (0 … 1), Kontur (0 … 1), Größenfaktor */
  punkte: { hof: number; kontur: number; groesse: number };
}

const DUNKEL: Stimmung3D = {
  himmel: {
    top: [0.0022, 0.0038, 0.0095], bot: [0.0045, 0.0075, 0.0170],
    a: [0.0070, 0.0130, 0.0275], b: [0.0045, 0.0150, 0.0225], w: [0.030, 0.052, 0.085],
    gain: 1.0, wisp: 0.55, glow: [0.030, 0.058, 0.120], glowA: 0.8, lights: 0,
  },
  sterne: 1,
  nach: { exposure: 0.98, bloom: 0.2, bloomR: 0.4, bloomT: 1.7, vig: 0.55, vigCol: [0.0, 0.002, 0.006], grain: 0.012, ca: 0.35, sat: 1.0 },
  licht: { key: 0.03, hemi: 0.10, rim: 0.015, env: 1.0 },
  koerper: {
    body: { c: [0.038, 0.048, 0.070], met: 0.85, ro: 0.27, cc: 1, env: 1.05 },
    trim: { c: [0.24, 0.26, 0.31], met: 1, ro: 0.32, cc: 0.35, env: 0.85 },
  },
  kante: { licht: [0.26, 0.38, 0.58], dunkel: 0, potenz: 3.0 },
  mantel: { staerke: 0.95, potenz: 3.4, weiss: 0.5, faktor: 1.15 },
  kern: { c: [0.012, 0.014, 0.024], met: 0.85, ro: 0.3, env: 0.8, ringe: 0.26 },
  boden: { schatten: [0.1, 0.12, 0.17] },
  punkte: { hof: 1, kontur: 0, groesse: 1 },
};

/** PLATZHALTER (Werte aus D1g). Beim Tausch gegen die neue helle Fassung nur diese Werte ändern. */
const HELL: Stimmung3D = {
  himmel: {
    top: [0.92, 0.91, 0.89], bot: [0.80, 0.79, 0.76],
    a: [0.090, 0.072, 0.020], b: [-0.066, -0.058, -0.032], w: [-0.066, -0.060, -0.040],
    gain: 1.0, wisp: 0.7, glow: [1.0, 0.985, 0.95], glowA: 0.55, lights: 1,
  },
  sterne: 0,
  nach: { exposure: 0.97, bloom: 0.04, bloomR: 0.3, bloomT: 1.5, vig: 0.16, vigCol: [0.50, 0.48, 0.45], grain: 0.010, ca: 0.2, sat: 1.0 },
  licht: { key: 2.5, hemi: 0.5, rim: 0.4, env: 1.0 },
  koerper: {
    body: { c: [0.50, 0.49, 0.47], met: 0.04, ro: 0.5, cc: 0.6, env: 0.55 },
    trim: { c: [0.34, 0.35, 0.38], met: 1, ro: 0.32, cc: 0.1, env: 0.9 },
  },
  kante: { licht: [0, 0, 0], dunkel: 0.72, potenz: 2.6 },
  mantel: { staerke: 0.85, potenz: 4.6, weiss: 0, faktor: 0.32 },
  kern: { c: [0.72, 0.71, 0.69], met: 0.04, ro: 0.45, env: 0.55, ringe: 0 },
  boden: { schatten: [0.20, 0.18, 0.16] },
  punkte: { hof: 0, kontur: 1, groesse: 1.3 },
};

export const STIMMUNG: { readonly dunkel: Stimmung3D; readonly hell: Stimmung3D } = { dunkel: DUNKEL, hell: HELL };
