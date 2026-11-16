// D1k Spracheingabe (Weg 3, SPEC D1k 5): Aufnahme im Cockpit, Umwandlung nur auf dem eigenen Server (faster-whisper), Text zum Prüfen
// ins Feld – nie selbst gesendet. getUserMedia (Echo- und Rauschunterdrückung) + MediaRecorder im ersten Format aus aufnahmeTyp
// (iOS audio/mp4, sonst audio/webm;codecs=opus), Pegel über AnalyserNode (RMS alle 70 ms, 28 Balken), höchstens 120 s (dann
// automatisch „Fertig“). „Fertig“ gibt die Mikrofon-Spur sofort frei (iOS zeigt sonst den roten Balken weiter); „Abbrechen“ und das
// Verlassen der Seite (pagehide) stoppen und verwerfen den Ton im Browser. Endet die Aufnahme von selbst (Spur weg: Anruf, Kopfhörer,
// Erlaubnis entzogen; Recorder-Fehler), geht die Leiste mit „Die Aufnahme wurde unterbrochen …“ zurück. Werte und Texte: data/arbeiten.ts.
import { useCallback, useEffect, useRef, useState } from 'react';
import { istAbbruch, schreiben } from '../../api/client';
import { AUFNAHME_FEHLER, AUFNAHME_MAX_BYTES, AUFNAHME_MAX_S, PEGEL_BALKEN, PEGEL_TAKT_MS, aufnahmeFehlerVon, aufnahmeTyp, aufnahmeZeit, minSek, pegelAus, umwandelnFehlerVon } from '../../data/arbeiten';
import { Icon } from '../Icon';

export type AufnahmeZustand = 'bereit' | 'fragt' | 'nimmt_auf' | 'wandelt';
export interface Aufnahme { zustand: AufnahmeZustand; sek: number; pegel: number[]; fehler: string | null; starte: () => void; fertig: () => void; abbrechen: () => void }

const ruhe = () => Array<number>(PEGEL_BALKEN).fill(0.04);
/** Laufende Teile einer Aufnahme (nicht im State: ihr Wechsel braucht kein neues Zeichnen). `nr` macht alte Rückrufe ungültig. */
interface Lauf { nr: number; strom: MediaStream | null; rec: MediaRecorder | null; ctx: AudioContext | null; uhren: number[]; teile: Blob[]; typ: string | null; netz: AbortController | null }

export function useAufnahme({ onText }: { onText: (t: string) => void }): Aufnahme {
  const [zustand, setZustand] = useState<AufnahmeZustand>('bereit');
  const [sek, setSek] = useState(0);
  const [pegel, setPegel] = useState<number[]>(ruhe);
  const [fehler, setFehler] = useState<string | null>(null);
  const textRef = useRef(onText); textRef.current = onText;
  const lauf = useRef<Lauf>({ nr: 0, strom: null, rec: null, ctx: null, uhren: [], teile: [], typ: null, netz: null });

  /** Mikrofon und Pegel freigeben: Uhren aus, Spuren stoppen, Audio-Kontext schließen. */
  const freigeben = useCallback(() => {
    const l = lauf.current;
    l.uhren.forEach((u) => clearInterval(u)); l.uhren = [];
    l.strom?.getTracks().forEach((t) => { t.onended = null; t.stop(); }); l.strom = null;
    if (l.ctx) { void l.ctx.close().catch(() => {}); l.ctx = null; }
  }, []);

  /** Alles verwerfen (Aufnahme oder Umwandeln): Ton im Browser weg, Anfrage abbrechen, zurück zu „bereit“. */
  const abbrechen = useCallback(() => {
    const l = lauf.current; l.nr++;
    if (l.rec) {
      l.rec.ondataavailable = null; l.rec.onstop = null; l.rec.onerror = null;
      if (l.rec.state !== 'inactive') { try { l.rec.stop(); } catch { /* schon gestoppt */ } }
      l.rec = null;
    }
    l.teile = [];
    l.netz?.abort(); l.netz = null;
    freigeben();
    setZustand('bereit'); setSek(0); setPegel(ruhe());
  }, [freigeben]);

  /** Ton an den Server; Text (getrimmt) an onText, sonst Fehlertext. */
  const sende = useCallback(async (ton: Blob, nr: number) => {
    const l = lauf.current;
    const t0 = Date.now(); setSek(0);
    const uhr = window.setInterval(() => setSek(Math.floor((Date.now() - t0) / 1000)), 250); l.uhren.push(uhr);
    const netz = new AbortController(); l.netz = netz;
    try {
      if (!ton.size || ton.size > AUFNAHME_MAX_BYTES) throw new Error('ton');
      const r = await schreiben.sprache(ton, netz.signal);
      if (nr !== l.nr) return;
      const t = typeof r.text === 'string' ? r.text.trim() : '';
      if (t) textRef.current(t); else setFehler(AUFNAHME_FEHLER.leer);
    } catch (e) {
      if (nr === l.nr && !istAbbruch(e)) setFehler(umwandelnFehlerVon(e));
    } finally {
      clearInterval(uhr);
      if (nr === l.nr) { l.uhren = l.uhren.filter((u) => u !== uhr); l.netz = null; setZustand('bereit'); setSek(0); }
    }
  }, []);

  const fertig = useCallback(() => {
    const l = lauf.current; const rec = l.rec;
    if (!rec || rec.state === 'inactive') return;
    const nr = l.nr;
    rec.onerror = null;
    rec.onstop = () => {
      const ton = new Blob(l.teile, { type: rec.mimeType || l.typ || 'audio/webm' });
      l.teile = []; if (l.rec === rec) l.rec = null;
      if (nr === l.nr) void sende(ton, nr);
    };
    try { rec.stop(); } catch { /* schon gestoppt */ }
    freigeben(); // Spur sofort frei, nicht erst nach dem Umwandeln
    setZustand('wandelt'); setSek(0); setPegel(ruhe());
  }, [freigeben, sende]);
  const fertigRef = useRef(fertig); fertigRef.current = fertig;

  const starte = useCallback(async () => {
    const l = lauf.current;
    if (l.rec || l.strom) return;
    const nr = ++l.nr;
    setFehler(null); setZustand('fragt');
    // Audio-Kontext noch im Tippen anlegen (iOS startet ihn sonst angehalten); ohne ihn gibt es nur keinen Pegel.
    let ctx: AudioContext | null = null;
    try { ctx = typeof AudioContext === 'function' ? new AudioContext() : null; } catch { ctx = null; }
    let strom: MediaStream;
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder !== 'function') throw Object.assign(new Error('fehlt'), { name: 'fehlt' });
      strom = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      void ctx?.close().catch(() => {});
      if (nr === l.nr) { setZustand('bereit'); setFehler(aufnahmeFehlerVon((e as { name?: string } | null)?.name)); }
      return;
    }
    if (nr !== l.nr) { strom.getTracks().forEach((t) => t.stop()); void ctx?.close().catch(() => {}); return; } // abgebrochen, während das System fragte
    l.strom = strom; l.ctx = ctx;
    const typ = aufnahmeTyp((t) => MediaRecorder.isTypeSupported(t));
    let rec: MediaRecorder;
    try { rec = typ ? new MediaRecorder(strom, { mimeType: typ }) : new MediaRecorder(strom); }
    catch { freigeben(); setZustand('bereit'); setFehler(AUFNAHME_FEHLER.browser); return; }
    l.rec = rec; l.typ = typ; l.teile = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) l.teile.push(e.data); };
    // Endet die Aufnahme von selbst (nicht über „Fertig“ oder „Abbrechen“): verwerfen und sagen, was passiert ist.
    // „Fertig“ ersetzt onstop, „Abbrechen“ entfernt beide; track.stop() aus freigeben() löst „ended“ nicht aus.
    const unterbrochen = () => { if (nr !== l.nr) return; abbrechen(); setFehler(AUFNAHME_FEHLER.unterbrochen); };
    rec.onstop = unterbrochen;
    rec.onerror = unterbrochen;
    strom.getAudioTracks().forEach((t) => { t.onended = unterbrochen; });
    rec.start();
    if (ctx) {
      try {
        void ctx.resume().catch(() => {});
        const an = ctx.createAnalyser(); an.fftSize = 1024;
        ctx.createMediaStreamSource(strom).connect(an);
        const puffer = new Float32Array(an.fftSize);
        l.uhren.push(window.setInterval(() => {
          an.getFloatTimeDomainData(puffer);
          let q = 0; for (let i = 0; i < puffer.length; i++) q += puffer[i] * puffer[i];
          const v = pegelAus(Math.sqrt(q / puffer.length));
          setPegel((p) => [...p.slice(1), v]);
        }, PEGEL_TAKT_MS));
      } catch { /* ohne Pegel weiter */ }
    }
    const t0 = Date.now(); setSek(0); setZustand('nimmt_auf');
    l.uhren.push(window.setInterval(() => {
      const s = Math.floor((Date.now() - t0) / 1000);
      setSek(s);
      if (s >= AUFNAHME_MAX_S) fertigRef.current();
    }, 250));
  }, [freigeben, abbrechen]);

  // Seite verlassen während Aufnahme oder Umwandeln: stoppen und verwerfen; beim Abbau ebenso.
  useEffect(() => {
    if (zustand === 'bereit') return;
    window.addEventListener('pagehide', abbrechen);
    return () => window.removeEventListener('pagehide', abbrechen);
  }, [zustand, abbrechen]);
  const abbrechenRef = useRef(abbrechen); abbrechenRef.current = abbrechen;
  useEffect(() => () => abbrechenRef.current(), []);

  return { zustand, sek, pegel, fehler, starte: () => { void starte(); }, fertig, abbrechen };
}

/** Leiste anstelle des Feldes: Aufnahme (Punkt, Zeit, Pegel, Abbrechen, Fertig) bzw. Umwandeln (Kreisel, Zeit, Abbrechen);
 *  darunter, wo der Ton bleibt. */
export function AufnahmeLeiste({ a }: { a: Aufnahme }) {
  const zeit = aufnahmeZeit(a.sek);
  const ok = useRef<HTMLButtonElement>(null);
  // Tastatur: Der Mikrofon-Knopf verschwindet mit der Aufnahme – der Fokus geht auf „Fertig“.
  useEffect(() => { if (a.zustand === 'nimmt_auf') ok.current?.focus({ preventScroll: true }); }, [a.zustand]);
  return (
    <div className="aufn-w">
      <div className={`aufn aufn--${a.zustand}`}>
        {a.zustand === 'wandelt' ? (
          <>
            <span className="zust__spin" aria-hidden="true" />
            <span className="aufn__txt" role="status">Wird umgewandelt …<span className="aufn__zeit mono">{minSek(a.sek)}</span></span>
            <button type="button" className="aufn__ab" onClick={a.abbrechen}>Abbrechen</button>
          </>
        ) : a.zustand === 'fragt' ? (
          <span className="aufn__txt" role="status"><Icon name="mic" size={18} />Mikrofon wird geöffnet …</span>
        ) : (
          <>
            <span className="aufn__punkt" aria-hidden="true" />
            <span className={`aufn__zeit mono${zeit.knapp ? ' is-knapp' : ''}`} role="timer" aria-label={`Aufnahme läuft, ${a.sek} Sekunden`}>{zeit.text}</span>
            <span className="aufn__pegel" aria-hidden="true">{a.pegel.map((v, i) => <i key={i} style={{ transform: `scaleY(${Math.max(0.08, v).toFixed(3)})` }} />)}</span>
            <button type="button" className="aufn__ab" onClick={a.abbrechen} aria-label="Aufnahme abbrechen"><Icon name="x" size={18} className="aufn__abi" /><span className="aufn__abt">Abbrechen</span></button>
            <button ref={ok} type="button" className="aufn__ok" onClick={a.fertig}><Icon name="stop" size={16} />Fertig</button>
          </>
        )}
      </div>
      <p className="aufn__ort"><Icon name="server" size={16} /><span>Wird nur auf deinem Server umgewandelt. Der Ton wird danach gelöscht.</span></p>
    </div>
  );
}
