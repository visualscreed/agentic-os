// Grundlagen der Abbildung Index → Orbit: Fenster, Arten, Lage nach dem Alter, Prüfung von Text und Adresse. Reine Funktionen ohne
// Browser-Zugriff. Die Abbildung selbst (Objekte nach Projekt, Übersicht, Fächer, Aufleuchten, „Im Orbit zeigen“) steht in
// data/orbit-projekte.ts. Grundregel: Die Oberfläche fügt nichts hinzu, sie übernimmt nur die beschriebenen Felder (docs/orbit-schnittstelle.md).
import type { OrbitArt } from '../api/typen';

export type { OrbitArt };
/** Fenster des Orbits in Tagen (der Server liefert denselben Wert als `orbit.tage`) */
export const ORBIT_TAGE = 7;
export const ARTEN: readonly OrbitArt[] = ['entwurf', 'bild', 'pdf', 'bericht', 'commit', 'skill'];

/** Alter 0 … 1 (0 = gerade eben, 1 = Ende des Orbit-Fensters) */
export const alterNorm = (alter: number) => Math.min(1, Math.max(0, alter / ORBIT_TAGE));
/** Helligkeit 1 … 0,4: je neuer, desto heller */
export const helligkeit = (alter: number) => 1 - 0.6 * Math.pow(alterNorm(alter), 0.8);
/** Letzter Tag blendet aus (6 → 7 Tage) */
export const deckkraft = (alter: number) => (alter <= ORBIT_TAGE - 1 ? 1 : Math.max(0, ORBIT_TAGE - alter));
/** Abstand zum Projekt in der Übersicht (eng, ruhig): je neuer, desto näher */
export const abstandRuhig = (alter: number) => 0.92 + 0.42 * Math.pow(alterNorm(alter), 0.7);

export const istText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
/** Nur die drei Detailansichten der Oberfläche (/artefakte, /projekte, /skills): nie eine Datei-Adresse (/f/…), nie etwas Fremdes */
export const istZiel = (v: unknown): v is string => istText(v) && /^\/(artefakte|projekte|skills)(\/[^\\]*)?$/.test(v) && !v.includes('//') && !v.includes('..');
