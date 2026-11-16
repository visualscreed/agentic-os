// Zustand der Oberfläche (kein Server-Zustand): Stimmung, Suche offen, Auswahl und Filter der Orbit-Bühne.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { OrbitArt } from '../api/typen';
import { go } from '../lib/router';
import { entwurfVon, mitEntwurf } from '../data/arbeiten';
import { leseTheme, merkeTheme, wendeThemeAn, type Theme } from './theme';
import { vergissZuLangsam, type OrbitModus } from '../orbit/fallback';

interface Ctx {
  theme: Theme; setTheme: (t: Theme) => void; toggleMood: () => void;
  palette: boolean; setPalette: (b: boolean) => void;
  /** Orbit: Art-Filter (gilt für Liste und Bühne), Suchtreffer (leuchten auf), „im Orbit zeigen“, Hover aus der Liste */
  orbitKinds: ReadonlySet<OrbitArt> | null; toggleKind: (k: OrbitArt) => void; clearKinds: () => void;
  orbitHits: readonly string[] | null; setOrbitHits: (ids: readonly string[] | null) => void;
  orbitZeige: { key: string; n: number } | null; zeigeImOrbit: (key: string) => void;
  orbitHover: string | null; setOrbitHover: (id: string | null) => void;
  /** Orbit: Darstellung (Automatik, 3D von Hand, 2D von Hand). Gilt bis zum Neuladen; es wird nichts im Browser gespeichert. */
  orbitModus: OrbitModus; setOrbitModus: (m: OrbitModus) => void;
  /** Die 3D-Szene steht gerade (nur dann gibt es Kamerafahrt, Fokus-Ebene und Mini-Karte) */
  orbit3d: boolean; setOrbit3d: (b: boolean) => void;
  /** Die Bühne auf „Heute“ ist ganz verdeckt (am Handy liegt das Blatt darüber): der Orbit ruht so lange */
  buehneVerdeckt: boolean; setBuehneVerdeckt: (b: boolean) => void;
  /** Blatt eines Projekts (2D: Antippen; 3D am Handy: zweites Tippen auf das Projekt im Fokus) */
  projektSheet: string | null; setProjektSheet: (slug: string | null) => void;
  /** Orbit: Projekt im Fokus und gewähltes Objekt */
  fokusProjekt: string | null; setFokusProjekt: (slug: string | null) => void;
  fokusSel: string | null; setFokusSel: (id: string | null) => void;
  /** Objekt öffnen: die Karte wird zum Kopf der Detailansicht (View Transition, gemeinsames Element „obj“) */
  openObj: (ziel: string) => void;
  /** HQ angetippt: Zähler, auf den „Heute“ reagiert (Desktop: Ebene „Als Nächstes“, Handy: dorthin scrollen) */
  inboxRuf: number; rufeInbox: () => void;
  /** D1k: offene Eingabe „Aufgabe an …“ (Ziel 'hq' oder Projekt-Slug, immer aus auftragZiel). n zählt bei jedem „+“ hoch,
   *  „Heute“ reagiert darauf wie auf inboxRuf (Ebene bzw. Blatt öffnen, Fokus ins Feld). */
  auftrag: { ziel: string; n: number } | null; auftragAn: (ziel: string) => void; schliesseAuftrag: () => void;
  /** D1k: Entwürfe der Eingabe je Ziel (bleiben beim Schließen des Orts und bei erneutem „+“; nach dem Senden bzw. „Verwerfen“ leer).
   *  Gehalten in einem Ref, nicht im Zustand: Tippen soll nicht die ganze App (samt Orbit) neu rendern. Gelesen beim Aufbau der Eingabe. */
  leseEntwurf: (ziel: string) => string; setzeEntwurf: (ziel: string, text: string) => void;
}
const C = createContext<Ctx>(null as unknown as Ctx);
export const useApp = () => useContext(C);

export function AppProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(leseTheme);
  const [palette, setPalette] = useState(false);
  const [orbitKinds, setKinds] = useState<ReadonlySet<OrbitArt> | null>(null);
  const toggleKind = useCallback((k: OrbitArt) => setKinds((c) => { const n = new Set(c ?? []); if (n.has(k)) n.delete(k); else n.add(k); return n.size ? n : null; }), []);
  const clearKinds = useCallback(() => setKinds(null), []);
  const [orbitHits, setOrbitHits] = useState<readonly string[] | null>(null);
  const [orbitZeige, setZeige] = useState<{ key: string; n: number } | null>(null);
  const zeigeN = useRef(0);
  const zeigeImOrbit = useCallback((key: string) => setZeige({ key, n: ++zeigeN.current }), []);
  const [orbitHover, setOrbitHover] = useState<string | null>(null);
  const [orbitModus, setOrbitModusState] = useState<OrbitModus>('auto');
  const setOrbitModus = useCallback((m: OrbitModus) => { vergissZuLangsam(); setOrbitModusState(m); }, []);
  const [orbit3d, setOrbit3d] = useState(false);
  const [buehneVerdeckt, setBuehneVerdeckt] = useState(false);
  const [projektSheet, setProjektSheet] = useState<string | null>(null);
  const [fokusProjekt, setFokusProjektState] = useState<string | null>(null);
  const [fokusSel, setFokusSel] = useState<string | null>(null);
  const setFokusProjekt = useCallback((slug: string | null) => { setFokusProjektState(slug); if (!slug) setFokusSel(null); }, []);
  const [inboxRuf, setInboxRuf] = useState(0);
  const rufeInbox = useCallback(() => setInboxRuf((n) => n + 1), []);
  const [auftrag, setAuftrag] = useState<{ ziel: string; n: number } | null>(null);
  const auftragN = useRef(0);
  const auftragAn = useCallback((ziel: string) => setAuftrag({ ziel, n: ++auftragN.current }), []);
  const schliesseAuftrag = useCallback(() => setAuftrag(null), []);
  const entwuerfe = useRef<ReadonlyMap<string, string>>(new Map());
  const leseEntwurf = useCallback((ziel: string) => entwurfVon(entwuerfe.current, ziel), []);
  const setzeEntwurf = useCallback((ziel: string, text: string) => { entwuerfe.current = mitEntwurf(entwuerfe.current, ziel, text); }, []);
  const openObj = useCallback((ziel: string) => {
    document.documentElement.dataset.morph = 'obj';
    go(ziel);
    setTimeout(() => { delete document.documentElement.dataset.morph; }, 900);
  }, []);

  useEffect(() => {
    wendeThemeAn(theme);
    if (theme !== 'system') return;
    const m = matchMedia('(prefers-color-scheme: light)'); const on = () => wendeThemeAn('system');
    m.addEventListener('change', on); return () => m.removeEventListener('change', on);
  }, [theme]);
  const setTheme = useCallback((t: Theme) => { setThemeState(t); merkeTheme(t); }, []);
  const toggleMood = useCallback(() => {
    const el = document.documentElement; const next: Theme = el.dataset.theme === 'hell' ? 'dunkel' : 'hell';
    const vt = (document as unknown as { startViewTransition?: (cb: () => void) => { finished: Promise<void> } }).startViewTransition;
    if (!vt || matchMedia('(prefers-reduced-motion: reduce)').matches) { setTheme(next); return; }
    el.dataset.vt = 'mood';
    const t = vt.call(document, () => { flushSync(() => setTheme(next)); wendeThemeAn(next); });
    void t.finished.finally(() => { delete el.dataset.vt; });
  }, [setTheme]);

  const value = useMemo(() => ({ theme, setTheme, toggleMood, palette, setPalette, orbitKinds, toggleKind, clearKinds, orbitHits, setOrbitHits, orbitZeige, zeigeImOrbit, orbitHover, setOrbitHover, orbitModus, setOrbitModus, orbit3d, setOrbit3d, buehneVerdeckt, setBuehneVerdeckt, projektSheet, setProjektSheet, fokusProjekt, setFokusProjekt, fokusSel, setFokusSel, openObj, inboxRuf, rufeInbox, auftrag, auftragAn, schliesseAuftrag, leseEntwurf, setzeEntwurf }),
    [theme, setTheme, toggleMood, palette, orbitKinds, toggleKind, clearKinds, orbitHits, orbitZeige, zeigeImOrbit, orbitHover, orbitModus, setOrbitModus, orbit3d, buehneVerdeckt, projektSheet, fokusProjekt, setFokusProjekt, fokusSel, openObj, inboxRuf, rufeInbox, auftrag, auftragAn, schliesseAuftrag, leseEntwurf, setzeEntwurf]);
  return <C.Provider value={value}>{children}</C.Provider>;
}
