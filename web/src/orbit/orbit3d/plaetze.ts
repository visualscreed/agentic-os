// Plätze und Bewegung der Körper im 3D-Orbit (D1j). Rein, ohne three.js: die Szene (scene.ts) und die Tests rechnen mit denselben Funktionen.
// Platz eines Projekts (bahn, winkel) vergibt der Server (data/projekte.ts, SPEC 5); hier steht nur, wo er im Raum liegt und wie Körper
// dorthin kommen (aufwachsen, gleiten, schrumpfen).

/** Radius der inneren Bahn (Szeneneinheiten) und Zuschlag je weiterer Bahn (+45 %) */
export const RING = 4.9, BAHN_K = 0.45;
/** Radius der Bahn `bahn` (0 = innen) */
export const bahnRadius = (bahn: number): number => RING * (1 + BAHN_K * bahn);

/** Fester Wert 0 … 1 aus einem Text (FNV-1a). Die einzige Fassung dieser Funktion (Szene und Körper nutzen sie). */
export const hashS = (s: string): number => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; };

/** Höhe über der Ebene: fest je Projekt (aus der Kennung), damit die Bahn nicht wie ein Lineal wirkt; äußere Bahn etwas höher */
export const projektHoehe = (slug: string, bahn: number): number => (hashS(slug + 'h') - 0.5) * 0.56 + 0.2 * bahn;

/** Gleiten zum Ziel: exponentiell, ohne Überschwingen (Rate 2,6/s: ≈ 1,2 s bis 95 %) */
export const gleite = (ist: number, ziel: number, dt: number, rate = 2.6): number => ist + (ziel - ist) * (1 - Math.exp(-rate * dt));

const anteil = (t: number, dauer: number) => Math.min(1, Math.max(0, t / dauer));
/** Aufwachsen eines neuen Körpers: 0 … 1 in `dauer` Sekunden, ease-out kubisch */
export const wachse = (t: number, dauer = 0.9): number => 1 - Math.pow(1 - anteil(t, dauer), 3);
/** Schrumpfen eines wegfallenden Körpers: 1 … 0 in `dauer` Sekunden (Spiegel von wachse: erst langsam, dann rasch) */
export const schrumpfe = (t: number, dauer = 0.6): number => 1 - Math.pow(anteil(t, dauer), 3);

/** Radius des HQ-Rings (Objekte ohne Projekt) nach normiertem Alter 0 … 1: eng um das HQ, Älteres etwas weiter außen */
export const hqRingRadius = (alterNorm: number): number => 1.18 + 0.32 * Math.pow(alterNorm, 0.7);
