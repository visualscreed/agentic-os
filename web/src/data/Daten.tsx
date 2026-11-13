// Datenschicht: Anmeldestatus, Kern-Daten und deren Aktualisierung. Alles kommt vom Server; hier wird nichts gespeichert.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, hole, istAbbruch, leereMerker, setzeAbmeldeLauscher, ApiFehler, type AbmeldeGrund } from '../api/client';
import type { AuthStatus, Kern } from '../api/typen';

export type Phase = 'start' | 'anmeldung' | 'bereit' | 'verbindung';
interface Ctx {
  phase: Phase; status: AuthStatus | null; abmeldeGrund: AbmeldeGrund | null;
  kern: Kern | null;
  /** Die letzte Aktualisierung ist fehlgeschlagen (Netz weg); gezeigt wird der letzte bekannte Stand. */
  veraltet: boolean;
  /** Zählt bei jeder Aktualisierung und alle 30 Sekunden hoch: relative Zeiten rechnen neu. */
  takt: number;
  neuLaden: () => void;
  /** Nach erfolgreicher Anmeldung oder Registrierung aufrufen. */
  nachAnmeldung: () => Promise<void>;
  abmelden: () => Promise<void>;
}
const C = createContext<Ctx>(null as unknown as Ctx);
export const useDaten = () => useContext(C);
/** Kern-Daten in Ansichten, die nur angemeldet erscheinen. */
export const useKern = () => useContext(C).kern as Kern;

export function DatenProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('start');
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [abmeldeGrund, setGrund] = useState<AbmeldeGrund | null>(null);
  const [kern, setKern] = useState<Kern | null>(null);
  const [veraltet, setVeraltet] = useState(false);
  const [takt, setTakt] = useState(0);
  const laeuft = useRef<Promise<void> | null>(null);
  const phaseRef = useRef<Phase>('start'); phaseRef.current = phase;

  const ladeKern = useCallback((): Promise<void> => {
    if (laeuft.current) return laeuft.current;
    const p = api.kern().then((k) => { setKern((alt) => (alt === k ? alt : k)); setVeraltet(false); setPhase('bereit'); setTakt((x) => x + 1); })
      .catch((e: unknown) => { if (istAbbruch(e)) return; if (e instanceof ApiFehler && (e.status === 401 || e.status === 403)) return; setVeraltet(true); if (phaseRef.current === 'start') setPhase('verbindung'); })
      .finally(() => { laeuft.current = null; });
    laeuft.current = p; return p;
  }, []);

  const start = useCallback(async () => {
    try {
      const s = await api.status();
      setStatus(s);
      if (s.angemeldet) await ladeKern(); else { setGrund(s.tailscale === 'nicht_freigegeben' ? 'konto' : s.sitzung_grund === 'abgelaufen' ? 'abgelaufen' : null); setPhase('anmeldung'); }
    } catch { setPhase('verbindung'); }
  }, [ladeKern]);

  // Abmeldung durch den Server (Sitzung abgelaufen, Konto nicht freigegeben): Daten verwerfen, Anmeldeseite zeigen.
  useEffect(() => {
    setzeAbmeldeLauscher((g) => {
      leereMerker(); setKern(null); setGrund(g); setPhase('anmeldung');
      void hole<AuthStatus>('/auth/status').then(setStatus).catch(() => {});
    });
    void start();
    return () => setzeAbmeldeLauscher(() => {});
  }, [start]);

  // Aktualisieren: im Takt des Server-Scans, nur solange die Seite sichtbar ist; sofort beim Zurückkehren.
  const sek = kern?.system.scan_sekunden ?? 30;
  useEffect(() => {
    if (phase !== 'bereit') return;
    const lauf = () => { if (document.visibilityState === 'visible') void ladeKern(); };
    const id = setInterval(lauf, Math.max(10, sek) * 1000);
    const sicht = () => { if (document.visibilityState === 'visible') { setTakt((x) => x + 1); void ladeKern(); } };
    document.addEventListener('visibilitychange', sicht); window.addEventListener('online', lauf);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', sicht); window.removeEventListener('online', lauf); };
  }, [phase, sek, ladeKern]);

  const nachAnmeldung = useCallback(async () => { leereMerker(); setGrund(null); await start(); }, [start]);
  const abmelden = useCallback(async () => {
    try { await api.abmelden(); } catch { /* Sitzung war schon beendet */ }
    leereMerker(); setKern(null); setGrund(null); setPhase('start'); await start();
  }, [start]);
  const neuLaden = useCallback(() => { if (phaseRef.current === 'bereit') void ladeKern(); else { setPhase('start'); void start(); } }, [ladeKern, start]);

  const wert = useMemo(() => ({ phase, status, abmeldeGrund, kern, veraltet, takt, neuLaden, nachAnmeldung, abmelden }), [phase, status, abmeldeGrund, kern, veraltet, takt, neuLaden, nachAnmeldung, abmelden]);
  return <C.Provider value={wert}>{children}</C.Provider>;
}

export type Abruf<T> = { daten: T | null; laedt: boolean; fehler: 'nicht_gefunden' | 'ausfall' | null };
/** Lädt eine Detail-Adresse und hält sie mit dem Index aktuell (neuer Scan → neu fragen; unverändert → 304, gleiche Daten). */
export function useAbruf<T>(pfad: string | null): Abruf<T> {
  const { kern } = useDaten();
  const generation = kern?.system.generation ?? 0;
  const [z, setZ] = useState<{ pfad: string | null; daten: T | null; fehler: Abruf<T>['fehler'] }>({ pfad: null, daten: null, fehler: null });
  useEffect(() => {
    if (!pfad) return;
    const ac = new AbortController();
    hole<T>(pfad, ac.signal).then((d) => setZ((alt) => (alt.pfad === pfad && alt.daten === d && !alt.fehler ? alt : { pfad, daten: d, fehler: null })))
      .catch((e: unknown) => {
        if (istAbbruch(e)) return;
        const nichtDa = e instanceof ApiFehler && e.status === 404;
        // Netzfehler bei schon geladenen Daten: Anzeige behalten
        setZ((alt) => (alt.pfad === pfad && alt.daten && !nichtDa ? alt : { pfad, daten: null, fehler: nichtDa ? 'nicht_gefunden' : 'ausfall' }));
      });
    return () => ac.abort();
  }, [pfad, generation]);
  if (!pfad) return { daten: null, laedt: false, fehler: null };
  if (z.pfad !== pfad) return { daten: null, laedt: true, fehler: null };
  return { daten: z.daten, laedt: false, fehler: z.fehler };
}
