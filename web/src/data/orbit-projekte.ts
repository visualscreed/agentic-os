// D1j: Abbildung Index → Orbit nach PROJEKT (bis D1i: nach Agent). Objekte kreisen um ihr Projekt (`gruppe`)
// oder im HQ-Ring (`gruppe` = 'hq'); der Urheber (`agent`) bleibt nur als Marke am Objekt. Reine Funktionen ohne Browser-Zugriff.
// Grundregel wie bisher: Die Oberfläche fügt nichts hinzu. Welche Objekte Punkte sind (`rang`) und was zu „N ältere …“ (`sammel`)
// zusammengefasst ist, hat der Server entschieden (server/orbit.mjs, verteile); hier wird nur geprüft, übernommen und gekürzt.
import type { OrbitArt, OrbitObjekt, ProjektLage } from '../api/typen';
import { ARTEN, ORBIT_TAGE, istText, istZiel } from './orbit.ts';

/** Objekt der Szene nach Projekt: Server-Objekt mit Pflichtfeldern `gruppe` und `rang` plus „neu seit dem letzten Besuch“ (E1). */
export interface ProjektObj extends OrbitObjekt { gruppe: string; sammel?: true; rang: number; neu: boolean }

/** Höchstens so viele Punkte je Projekt im Fokus (der Server liefert schon höchstens 8 je Projekt) */
export const FAECHER_MAX_PROJEKT = 8;
/** Kennung eines Urhebers (wie in der Konfiguration): klein, Ziffern, _ und -, höchstens 40 Zeichen */
const URHEBER = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const HQ = 'hq';

/** Punkt in der Szene: kein Sammelobjekt und ein gültiger Rang vom Server */
const istPunkt = (o: ProjektObj) => !o.sammel && Number.isFinite(o.rang);
const neuesteZuerst = (a: ProjektObj, b: ProjektObj) => a.alter - b.alter;

/**
 * Szene-Objekte nach Projekt (die einzige Stelle, die die Felder der Server-Objekte übernimmt). Verworfen wird ein Objekt mit unbekannter
 * Art, Adresse außerhalb der Oberfläche, Alter außerhalb des Fensters oder doppelter Kennung, dazu: `gruppe` ist 'hq' oder ein Projekt
 * aus `gruppen`, der Urheber ist eine gültige Kennung (jede, nicht nur Agenten der Konfiguration), `sammel` gilt nur bei true,
 * Sammelobjekte sind nie neu, `rang` kommt vom Server (ungültig oder fehlend: Infinity, dann kein Punkt, aber in der Liste).
 */
export function projektObjekte(objekte: readonly OrbitObjekt[], seit: string | null | undefined, gruppen: ReadonlySet<string>): ProjektObj[] {
  const t = seit ? Date.parse(seit) : NaN;
  const out: ProjektObj[] = []; const gesehen = new Set<string>();
  for (const o of Array.isArray(objekte) ? objekte : []) {
    if (!o || !istText(o.id) || gesehen.has(o.id) || !ARTEN.includes(o.art) || !istZiel(o.ziel)) continue;
    if (typeof o.agent !== 'string' || !URHEBER.test(o.agent)) continue;
    if (!istText(o.gruppe) || (o.gruppe !== HQ && !gruppen.has(o.gruppe))) continue;
    const alter = Number(o.alter); const zeit = Date.parse(o.zeit);
    if (!Number.isFinite(alter) || alter < 0 || alter > ORBIT_TAGE || Number.isNaN(zeit)) continue;
    gesehen.add(o.id);
    const sammel = o.sammel === true;
    const rang = typeof o.rang === 'number' && Number.isInteger(o.rang) && o.rang >= 0 ? o.rang : Infinity;
    const obj: ProjektObj = {
      id: o.id, art: o.art, agent: o.agent, gruppe: o.gruppe, zeit: o.zeit, alter, titel: typeof o.titel === 'string' ? o.titel : '',
      n: Number.isFinite(Number(o.n)) && Number(o.n) > 0 ? Math.floor(Number(o.n)) : 1, projekt: istText(o.projekt) ? o.projekt : null, ziel: o.ziel,
      ids: Array.isArray(o.ids) ? o.ids.filter(istText) : [], rang, neu: !sammel && !Number.isNaN(t) && zeit > t,
    };
    if (sammel) obj.sammel = true;
    if (o.status === 'neu' || o.status === 'geändert') obj.status = o.status;
    out.push(obj);
  }
  return out;
}

/** Punkte einer Gerätestufe mit Budget `budget` (60/48/24): die Reihenfolge des Servers, früher abgebrochen. Keine eigene Regel (B12). */
export function punkteFuerStufe(objs: readonly ProjektObj[], budget: number): ProjektObj[] {
  return objs.filter((o) => !o.sammel && o.rang < budget).sort((a, b) => a.rang - b.rang);
}

/** Übersicht: höchstens 4 neue Lichtpunkte je Projekt bis 10 Projekte, ab 11 nur 2 */
export const uebersichtMax = (n: number): 4 | 2 => (n <= 10 ? 4 : 2);

/** Übersicht eines Projekts: neue Punkte (neueste zuerst, höchstens `max`); `gesamt` zählt Sammelobjekte mit ihrem n, `rest` = gesamt − sichtbar. */
export function uebersichtProjekt(objs: readonly ProjektObj[], gruppe: string, max: number): { sichtbar: ProjektObj[]; neu: number; rest: number; gesamt: number } {
  const mine = objs.filter((o) => o.gruppe === gruppe);
  const sichtbar = mine.filter((o) => o.neu && istPunkt(o)).sort(neuesteZuerst).slice(0, max);
  const gesamt = mine.reduce((s, o) => s + (o.sammel ? o.n : 1), 0);
  return { sichtbar, neu: mine.filter((o) => o.neu).length, rest: gesamt - sichtbar.length, gesamt };
}

/** Fokus: die Punkte eines Projekts (oder des HQ-Rings), neueste zuerst, nach Art gefiltert. `max` kürzt. */
export function fokusObjekteProjekt(objs: readonly ProjektObj[], gruppe: string | null, artFilter: ReadonlySet<OrbitArt> | null, max = Infinity): ProjektObj[] {
  if (!gruppe) return [];
  return objs.filter((o) => o.gruppe === gruppe && istPunkt(o) && (!artFilter || artFilter.has(o.art))).sort(neuesteZuerst).slice(0, max);
}

/** Suche: Projekte, die aufleuchten (Kennung projekt:<slug> oder ein Objekt des Projekts unter den Treffern). Der HQ-Ring leuchtet nie. */
export function trefferProjekte(objs: readonly ProjektObj[], treffer: readonly string[] | null): Set<string> {
  const out = new Set<string>(); if (!treffer || !treffer.length) return out;
  const t = new Set(treffer);
  for (const k of t) if (k.startsWith('projekt:') && k.length > 8) out.add(k.slice(8));
  for (const o of objs) if (o.ids.some((i) => t.has(i))) out.add(o.gruppe);
  out.delete(HQ);
  return out;
}

/** „Im Orbit zeigen“: zu welchem Projekt und welchem Punkt führt die Kennung? null = nichts im Orbit (auch Objekte im HQ-Ring). */
export function zeigeZielProjekt(objs: readonly ProjektObj[], key: string, projekte: ReadonlySet<string>): { projekt: string; objekt: string | null } | null {
  const o = objs.find((x) => x.ids.includes(key));
  if (o) return o.gruppe !== HQ && projekte.has(o.gruppe) ? { projekt: o.gruppe, objekt: istPunkt(o) ? o.id : null } : null;
  if (key.startsWith('projekt:') && projekte.has(key.slice(8))) return { projekt: key.slice(8), objekt: null };
  return null;
}

/** Fokus auf ein Projekt, das nicht mehr im Orbit steht, wird aufgehoben. */
export const bereinigeFokus = (fokus: string | null, projekte: readonly ProjektLage[]): string | null =>
  fokus && projekte.some((p) => p.slug === fokus) ? fokus : null;
