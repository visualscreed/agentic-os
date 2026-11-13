// Schnittstelle der Orbit-Bühne. Beschreibung und Regeln: docs/orbit-schnittstelle.md.
// Jede Bühne (Platzhalter heute, später 2D- und 3D-Orbit) ist eine React-Komponente mit genau diesen Props.
import type { AgentLage, OrbitArt, OrbitObjekt } from '../api/typen';

export type OrbitLage = 'ruhig' | 'wartet' | 'dringend';

export interface OrbitDaten {
  /** Agenten in der Reihenfolge der Konfiguration, mit Zustand, Zahl offener Fragen und letztem Lebenszeichen */
  agenten: readonly AgentLage[];
  /** Objekte der letzten `tage` Tage, vom Server gebündelt und begrenzt (12 je Agent, 48 gesamt), neueste zuerst */
  objekte: readonly OrbitObjekt[];
  tage: number;
  /** Zahl am Kern: offene Fragen und Freigaben (Infos zählen nicht) */
  wartet: number;
  ueberfaellig: number;
  lage: OrbitLage;
  /** false: Zustände stammen nur aus den fünf Quellen (kein Live-Status „arbeitet“/„still“/„fehler“) */
  live: boolean;
}

export interface OrbitZustand {
  /** Art-Filter aus der Liste; null = alle Arten */
  artFilter: ReadonlySet<OrbitArt> | null;
  /** Kennungen, die wegen eines Suchtreffers aufleuchten (agent:<id>, projekt:<slug>, Kennungen aus OrbitObjekt.ids); null = keine */
  treffer: readonly string[] | null;
  /** Agent, auf den die Bühne gerichtet ist; null = Überblick */
  fokusAgent: string | null;
  /** Gewähltes Objekt (OrbitObjekt.id) im Fokus; null = keines */
  auswahl: string | null;
  /** Objekt, über dem der Zeiger in der Liste steht */
  hover: string | null;
  /** „Im Orbit zeigen“ aus der Suche: Kennung wie bei `treffer`; `n` zählt hoch, damit dieselbe Kennung erneut auslöst */
  zeige: { key: string; n: number } | null;
  stimmung: 'dunkel' | 'hell';
}

export interface OrbitAktionen {
  setzeFokusAgent: (id: string | null) => void;
  setzeAuswahl: (id: string | null) => void;
  /** Detailansicht eines Objekts öffnen (Adresse aus OrbitObjekt.ziel) */
  oeffne: (objekt: OrbitObjekt) => void;
  /** Tippen auf den Kern: zur Inbox */
  oeffneInbox: () => void;
}

export interface OrbitProps { daten: OrbitDaten; zustand: OrbitZustand; aktionen: OrbitAktionen }
