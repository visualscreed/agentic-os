// Schnittstelle der Orbit-Bühne. Beschreibung und Regeln: docs/orbit-schnittstelle.md.
// Jede Bühne (2D- und 3D-Orbit, Platzhalter) ist eine React-Komponente mit genau diesen Props. D1j: HQ in der Mitte, Projekte im Orbit.
import type { HqLauf, OrbitArt, OrbitObjekt, ProjektLage } from '../api/typen';

export type OrbitLage = 'ruhig' | 'wartet' | 'dringend';

export interface OrbitDaten {
  /** Projekte im Orbit (nur sichtbare Teilnehmer) in Register-Reihenfolge, mit Platz, Farbe, Zeichen und Zahlen; Server: server/projekte.mjs */
  projekte: readonly ProjektLage[];
  /** Objekte der letzten `tage` Tage, vom Server gebündelt, nach Gruppe (Projekt oder 'hq') verteilt und mit Rang (Budget 60), neueste zuerst */
  objekte: readonly OrbitObjekt[];
  tage: number;
  /** Zahl am HQ: offene Fragen und Freigaben aller Projekte und des HQ (Infos zählen nicht) */
  wartet: number;
  ueberfaellig: number;
  lage: OrbitLage;
  /** false: Zustände stammen nur aus den fünf Quellen (kein Live-Status) */
  live: boolean;
  /** D1l: Das HQ arbeitet selbst (Lauf-Ring am Kern) und Laufzeilen des HQ (nur schreibende Instanz) */
  hq: HqLauf;
  /** D1l: Orte mit Lauf-Ring (Projekte im Orbit, die laufen, plus HQ) – Zahl hinter „alles ruhig ·“ */
  inArbeit: number;
}

export interface OrbitZustand {
  /** Art-Filter aus der Liste; null = alle Arten */
  artFilter: ReadonlySet<OrbitArt> | null;
  /** Kennungen, die wegen eines Suchtreffers aufleuchten (projekt:<slug>, Kennungen aus OrbitObjekt.ids); null = keine */
  treffer: readonly string[] | null;
  /** Projekt, auf das die Bühne gerichtet ist (Slug); null = Überblick */
  fokusProjekt: string | null;
  /** Gewähltes Objekt (OrbitObjekt.id) im Fokus; null = keines */
  auswahl: string | null;
  /** Objekt, über dem der Zeiger in der Liste steht */
  hover: string | null;
  /** „Im Orbit zeigen“ aus der Suche: Kennung wie bei `treffer`; `n` zählt hoch, damit dieselbe Kennung erneut auslöst */
  zeige: { key: string; n: number } | null;
  stimmung: 'dunkel' | 'hell';
}

export interface OrbitAktionen {
  /** Fokus auf ein Projekt (Kamerafahrt in 3D) oder zurück zum Überblick */
  setzeFokusProjekt: (slug: string | null) => void;
  setzeAuswahl: (id: string | null) => void;
  /** Detailansicht eines Objekts öffnen (Adresse aus OrbitObjekt.ziel) */
  oeffne: (objekt: OrbitObjekt) => void;
  /** Tippen auf das HQ: Desktop öffnet die Ebene „Als Nächstes“, Handy scrollt dorthin */
  oeffneInbox: () => void;
  /** Blatt eines Projekts öffnen (2D: Antippen; 3D: zweites Tippen, nur am Handy – am Desktop bleibt die Fokus-Ebene) */
  oeffneProjekt: (slug: string) => void;
}

export interface OrbitProps { daten: OrbitDaten; zustand: OrbitZustand; aktionen: OrbitAktionen }
