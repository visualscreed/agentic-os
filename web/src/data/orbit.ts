// Abbildung Index → Orbit: aus den Objekten und der Inbox, die der Server liefert, wird das Bild der Bühne (Satelliten, Fächer, Aufleuchten).
// Reine Funktionen ohne Browser-Zugriff. Grundregel: Die Oberfläche fügt nichts hinzu. Sie übernimmt nur die beschriebenen Felder
// der Server-Objekte (docs/orbit-schnittstelle.md), verwirft alles Unbekannte und kürzt höchstens.
import type { InboxEintrag, OrbitArt, OrbitObjekt } from '../api/typen';

export type { OrbitArt };
/** Fenster des Orbits in Tagen (der Server liefert denselben Wert als `orbit.tage`) */
export const ORBIT_TAGE = 7;
export const ARTEN: readonly OrbitArt[] = ['entwurf', 'bild', 'pdf', 'bericht', 'commit', 'skill'];

/** Objekt der Szene: das Server-Objekt plus „neu seit dem letzten Besuch“ (E1). Kein Lesestatus. */
export interface OrbitObj extends OrbitObjekt { neu: boolean }

/** Alter 0 … 1 (0 = gerade eben, 1 = Ende des Orbit-Fensters) */
export const alterNorm = (alter: number) => Math.min(1, Math.max(0, alter / ORBIT_TAGE));
/** Helligkeit 1 … 0,4: je neuer, desto heller */
export const helligkeit = (alter: number) => 1 - 0.6 * Math.pow(alterNorm(alter), 0.8);
/** Letzter Tag blendet aus (6 → 7 Tage) */
export const deckkraft = (alter: number) => (alter <= ORBIT_TAGE - 1 ? 1 : Math.max(0, ORBIT_TAGE - alter));
/** Abstand zum Agenten in der Übersicht (eng, ruhig): je neuer, desto näher */
export const abstandRuhig = (alter: number) => 0.92 + 0.42 * Math.pow(alterNorm(alter), 0.7);

export const istText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
/** Nur die drei Detailansichten der Oberfläche (/artefakte, /projekte, /skills): nie eine Datei-Adresse (/f/…), nie etwas Fremdes */
export const istZiel = (v: unknown): v is string => istText(v) && /^\/(artefakte|projekte|skills)(\/[^\\]*)?$/.test(v) && !v.includes('//') && !v.includes('..');

/**
 * Szene-Objekte aus den Server-Objekten. Übernommen werden genau die Felder der Schnittstelle; ein Objekt mit unbekannter Art,
 * fremdem Agenten, Adresse außerhalb der Oberfläche oder Alter außerhalb des Fensters entfällt. `seit` = system.letzter_besuch.
 */
export function szeneObjekte(objekte: readonly OrbitObjekt[], seit: string | null | undefined, agenten?: ReadonlySet<string>): OrbitObj[] {
  const t = seit ? Date.parse(seit) : NaN;
  const out: OrbitObj[] = []; const gesehen = new Set<string>();
  for (const o of Array.isArray(objekte) ? objekte : []) {
    if (!o || !istText(o.id) || gesehen.has(o.id) || !ARTEN.includes(o.art) || !istText(o.agent) || !istZiel(o.ziel)) continue;
    if (agenten && !agenten.has(o.agent)) continue;
    const alter = Number(o.alter); const zeit = Date.parse(o.zeit);
    if (!Number.isFinite(alter) || alter < 0 || alter > ORBIT_TAGE || Number.isNaN(zeit)) continue;
    gesehen.add(o.id);
    const obj: OrbitObj = {
      id: o.id, art: o.art, agent: o.agent, zeit: o.zeit, alter, titel: typeof o.titel === 'string' ? o.titel : '',
      n: Number.isFinite(Number(o.n)) && Number(o.n) > 0 ? Math.floor(Number(o.n)) : 1, projekt: istText(o.projekt) ? o.projekt : null, ziel: o.ziel,
      ids: Array.isArray(o.ids) ? o.ids.filter(istText) : [], neu: !Number.isNaN(t) && zeit > t,
    };
    if (o.status === 'neu' || o.status === 'geändert') obj.status = o.status;
    out.push(obj);
  }
  return out;
}

/** Übersicht: Höchstens so viele neue Objekte je Agent sind als Lichtpunkt sichtbar; der Rest steht als Zähler („+12“) am Agenten. */
export const UEBERSICHT_MAX = 4;
export function uebersicht(objs: readonly OrbitObj[], agent: string): { sichtbar: OrbitObj[]; rest: number; gesamt: number } {
  const mine = objs.filter((o) => o.agent === agent).sort((a, b) => a.alter - b.alter);
  const sichtbar = mine.filter((o) => o.neu).slice(0, UEBERSICHT_MAX);
  return { sichtbar, rest: mine.length - sichtbar.length, gesamt: mine.length };
}

/** Fokus: die Objekte eines Agenten, neueste zuerst, nach Art gefiltert. `max` kürzt (Fächer in der Szene). */
export const FAECHER_MAX = 12;
export function fokusObjekte(objs: readonly OrbitObj[], agent: string | null, artFilter: ReadonlySet<OrbitArt> | null, max = Infinity): OrbitObj[] {
  if (!agent) return [];
  return objs.filter((o) => o.agent === agent && (!artFilter || artFilter.has(o.art))).sort((a, b) => a.alter - b.alter).slice(0, max);
}

/** Agenten, bei denen eine offene Frage oder Freigabe überfällig ist (Infos zählen nicht). */
export function ueberfaelligeAgenten(inbox: readonly Pick<InboxEintrag, 'von' | 'status' | 'art' | 'frist'>[], jetzt = Date.now()): Set<string> {
  const out = new Set<string>();
  for (const e of inbox) {
    if (e.status !== 'offen' || e.art === 'info' || !e.frist) continue;
    const f = Date.parse(e.frist);
    if (!Number.isNaN(f) && f < jetzt && e.von?.agent) out.add(e.von.agent);
  }
  return out;
}

/** Suche: Agenten, die aufleuchten (Kennung agent:<id> oder ein Objekt des Agenten unter den Treffern). Für die 2D-Fassung. */
export function trefferAgenten(objs: readonly OrbitObj[], treffer: readonly string[] | null): Set<string> {
  const out = new Set<string>(); if (!treffer || !treffer.length) return out;
  const t = new Set(treffer);
  for (const k of t) if (k.startsWith('agent:')) out.add(k.slice(6));
  for (const o of objs) if (o.ids.some((i) => t.has(i)) || (o.projekt && t.has('projekt:' + o.projekt))) out.add(o.agent);
  return out;
}

/** „Im Orbit zeigen“: zu welchem Agenten und welchem Objekt führt die Kennung? null = nichts im Orbit. */
export function zeigeZiel(objs: readonly OrbitObj[], key: string, agenten: ReadonlySet<string>): { agent: string; objekt: string | null } | null {
  const o = objs.find((x) => x.ids.includes(key));
  if (o) return { agent: o.agent, objekt: o.id };
  if (key.startsWith('agent:') && agenten.has(key.slice(6))) return { agent: key.slice(6), objekt: null };
  if (key.startsWith('projekt:')) { const p = objs.filter((x) => x.projekt === key.slice(8)).sort((a, b) => a.alter - b.alter)[0]; if (p) return { agent: p.agent, objekt: null }; }
  return null;
}
