// Orbit-Bühne für „Heute“ (eingehängt über buehne.ts): zeigt sofort die 2D-Fassung und lädt die 3D-Szene nach, sobald die Seite steht
// und das Gerät sie trägt. three.js liegt in einem eigenen Chunk und kommt nie ins Hauptpaket.
// Rückfälle (bleibt 2D): Bewegung reduziert, Datensparen, kein WebGL, Software-Grafik, Akku unter 20 %, zu langsam, verlorener Kontext,
// Chunk nicht ladbar. Regeln dazu: fallback.ts.
import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp } from '../app/AppContext';
import { useKern } from '../data/Daten';
import { bereinigeFokus, projektObjekte, trefferProjekte, zeigeZielProjekt } from '../data/orbit-projekte';
import { Stage } from './Stage';
import { entscheideGrafik, entscheideSchnell, GRUND_2D, leseGrafik, leseSchnell, merkeZuLangsam, wennRuhig, type Entscheidung } from './fallback';
import type { OrbitProps } from './schnittstelle';

/** So oft wird die Szene nach einem verlorenen Grafikkontext von selbst neu aufgebaut */
const KONTEXT_VERSUCHE = 2;
let chunkGeladen = false; // beim Zurückkehren auf Heute ist der Chunk schon da: ohne Wartezeit starten
const Orbit3D = lazy(() => import('./orbit3d/Orbit3D').then((m) => { chunkGeladen = true; return m; }));

/** Lädt der Chunk nicht (offline, Ausfall) oder wirft die Szene einen Fehler, bleibt die 2D-Fassung stehen. */
class Fang3D extends Component<{ onError: (g: string) => void; children: ReactNode }, { err: boolean }> {
  state = { err: false };
  static getDerivedStateFromError() { return { err: true }; }
  componentDidCatch() { this.props.onError('3D-Szene konnte nicht geladen werden'); }
  render() { return this.state.err ? null : this.props.children; }
}

export function OrbitStage({ daten, zustand, aktionen }: OrbitProps) {
  const k = useKern();
  const { orbitModus, setOrbitModus, setOrbit3d, projektSheet, setProjektSheet, buehneVerdeckt } = useApp();
  const [dec, setDec] = useState<Entscheidung | null>(null);
  const [laden, setLaden] = useState(false);
  const [bereit, setBereit] = useState(false);
  const [grund, setGrund] = useState('');
  const { setzeFokusProjekt, setzeAuswahl, oeffneProjekt } = aktionen;

  const slugs = useMemo(() => new Set(daten.projekte.map((p) => p.slug)), [daten.projekte]);
  // Szene-Objekte: nur die beschriebenen Felder der Server-Objekte (Gruppe ist ein Projekt im Orbit oder 'hq'), dazu „neu seit dem letzten Besuch“
  const objs = useMemo(() => projektObjekte(daten.objekte, k.system.letzter_besuch, slugs), [daten.objekte, k.system.letzter_besuch, slugs]);
  const leuchtet = useMemo(() => trefferProjekte(objs, zustand.treffer), [objs, zustand.treffer]);

  // Neue Daten: Fokus und Blatt eines Projekts, das nicht mehr im Orbit steht, gehen zurück auf die Übersicht
  const { fokusProjekt } = zustand;
  useEffect(() => {
    if (fokusProjekt && !bereinigeFokus(fokusProjekt, daten.projekte)) setzeFokusProjekt(null);
    if (projektSheet && !bereinigeFokus(projektSheet, daten.projekte)) setProjektSheet(null);
  }, [daten.projekte, fokusProjekt, projektSheet, setzeFokusProjekt, setProjektSheet]);

  useEffect(() => {
    let aus = false; window.clearTimeout(neuT.current); setLaden(false); setBereit(false); setGrund(''); setDec(null);
    const schnell = entscheideSchnell(orbitModus, leseSchnell());
    if (schnell) { setDec(schnell); setGrund(schnell.grund); return; }
    const los = async () => { // Grafikprüfung erst, wenn die Seite fertig und der Browser ruhig ist
      const d = entscheideGrafik(orbitModus, await leseGrafik()); if (aus) return;
      setDec(d); if (!d.ok) setGrund(d.grund); else setLaden(true);
    };
    if (chunkGeladen) void los(); else wennRuhig(() => { if (!aus) void los(); });
    return () => { aus = true; };
  }, [orbitModus]);

  // Die Hülle (Dock, Fokus-Ebene) richtet sich danach, ob die 3D-Szene steht
  useEffect(() => { setOrbit3d(bereit); }, [bereit, setOrbit3d]);
  useEffect(() => () => setOrbit3d(false), [setOrbit3d]);
  // Bleibt es bei 2D, gibt es keine Kamerafahrt: ein Fokus von vorher wird aufgehoben
  const fokusRef = useRef(fokusProjekt); fokusRef.current = fokusProjekt;
  useEffect(() => { if (dec && !dec.ok && fokusRef.current) setzeFokusProjekt(null); }, [dec, setzeFokusProjekt]);

  // Verlorener Grafikkontext (iOS räumt ihn im Hintergrund ab): Die Szene wird neu aufgebaut, mit neuer Leinwand, in der Stufe und Auflösung
  // des Geräts. Höchstens zweimal je Seitenaufruf; danach bleibt es bei 2D (vorher blieb es schon beim ersten Mal bis zum Neuladen bei 2D).
  const [aufbau, setAufbau] = useState(0); const neuT = useRef(0);
  const aufbauRef = useRef(aufbau); aufbauRef.current = aufbau;
  useEffect(() => () => window.clearTimeout(neuT.current), []);
  const rueckfall = useCallback((g: string) => {
    setBereit(false); setLaden(false); if (fokusRef.current) setzeFokusProjekt(null);
    if (/kontext/i.test(g) && aufbauRef.current < KONTEXT_VERSUCHE) { window.clearTimeout(neuT.current); neuT.current = window.setTimeout(() => { setAufbau((n) => n + 1); setLaden(true); }, 600); return; }
    setGrund(g);
  }, [setzeFokusProjekt]);
  const zuLangsam = useCallback((g: string) => { merkeZuLangsam(); rueckfall(g); }, [rueckfall]);

  // „Im Orbit zeigen“ aus der Suche: 3D fliegt zum Projekt und wählt den Punkt, 2D öffnet das Blatt des Projekts
  const bereitRef = useRef(bereit); bereitRef.current = bereit;
  const objsRef = useRef(objs); objsRef.current = objs;
  const letztes = useRef(0);
  useEffect(() => {
    const z = zustand.zeige; if (!z || z.n === letztes.current) return;
    const t = setTimeout(() => {
      letztes.current = z.n;
      const ziel = zeigeZielProjekt(objsRef.current, z.key, slugs); if (!ziel) return;
      if (bereitRef.current) { setzeFokusProjekt(ziel.projekt); if (ziel.objekt) setzeAuswahl(ziel.objekt); }
      else oeffneProjekt(ziel.projekt);
    }, 450);
    return () => clearTimeout(t);
  }, [zustand.zeige, slugs, setzeFokusProjekt, setzeAuswahl, oeffneProjekt]);

  const zeige3d = dec?.ok && laden;
  return (
    <>
      {!bereit && <Stage projekte={daten.projekte} wartet={daten.wartet} ueber={daten.ueberfaellig} hq={daten.hq} inArbeit={daten.inArbeit} treffer={leuchtet} aktiv={projektSheet} onProjekt={oeffneProjekt} onKern={aktionen.oeffneInbox} />}
      {zeige3d && (
        <Fang3D onError={rueckfall}><Suspense fallback={null}>
          <div className={`o3slot${bereit ? ' is-ready' : ''}`}>
            <Orbit3D key={orbitModus + aufbau} daten={daten} zustand={zustand} aktionen={aktionen} objs={objs} verdeckt={buehneVerdeckt} tier={dec!.tier} onReady={() => setBereit(true)} onFallback={rueckfall} onZuLangsam={zuLangsam} />
          </div>
        </Suspense></Fang3D>
      )}
      {!bereit && grund && orbitModus === 'auto' && <p className="o3note">Einfache 2D-Ansicht: {grund}. <button type="button" className="o3note__b" onClick={() => setOrbitModus('3d')}>3D trotzdem einschalten</button></p>}
      {!bereit && orbitModus === '2d' && grund === GRUND_2D && <p className="o3note">2D-Ansicht gewählt. <button type="button" className="o3note__b" onClick={() => setOrbitModus('auto')}>Wieder automatisch</button></p>}
      {!bereit && orbitModus === '3d' && grund && <p className="o3note">3D nicht möglich: {grund}. <button type="button" className="o3note__b" onClick={() => setOrbitModus('auto')}>Wieder automatisch</button></p>}
    </>
  );
}
