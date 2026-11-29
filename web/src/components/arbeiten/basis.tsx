// D1k „Im Cockpit arbeiten“ – gemeinsame Bausteine: Schreibrecht der Instanz, Ziel-Marke, Zustell-Zeile, Fehlerzeile, Zustell-Wache,
// Kurzfeld, Hinweis „Nur lesen“. SPEC D1k Abschnitte 3, 8 und 15.1. Texte und Regeln kommen aus data/arbeiten.ts (rein, getestet).
// Stile: styles/arbeiten.css. Das Mikrofon im Kurzfeld (SPEC 5, Aufnahme in Sprache.tsx) nur mit useSchreiben().sprache.
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useDaten, useKern } from '../../data/Daten';
import type { Zustellung } from '../../api/typen';
import { projektName } from '../../data/ableitungen';
import { MAX_ZEICHEN, TIPP_SPERRE_MS, WACHE_MAX_MS, WACHE_TAKT_MS, beobachtet, mitSprache, nochmalMoeglich, tippFrei, zeichenRest, zustellText, type SendeFehler } from '../../data/arbeiten';
import { time } from '../../lib/time';
import { Icon } from '../Icon';
import { ProjektMark } from '../ProjektMark';
import { AufnahmeLeiste, useAufnahme } from './Sprache';

export { MAX_ZEICHEN };
export { fehlerText, type SendeFehler } from '../../data/arbeiten';

/** Darf diese Instanz schreiben? Tailscale ja, Cloudflare nein (Schalter `schreiben` der Mandanten-Konfiguration, kommt mit /auth/status). */
/** Adresse der Entwürfe eines Projekts im Vorschau-Dienst (nur Tailscale-Instanz und nur mit design*-Ordner im Register), sonst null. */
export function useEntwuerfe(slug: string, ordner: string[] | undefined): string | null {
  const { status } = useDaten();
  const basis = status?.entwuerfe_url;
  if (!basis || !/^https:\/\/[^/]+$/.test(basis) || !(ordner ?? []).some((o) => /^design[A-Za-z0-9._-]*$/.test(o))) return null;
  return `${basis}/${encodeURIComponent(slug)}/`;
}

export function useSchreiben(): { darf: boolean; url: string | null; sprache: boolean } {
  const { status } = useDaten();
  const darf = status?.schreiben === true;
  return { darf, url: status?.schreib_url ?? null, sprache: darf && status?.sprache === true };
}

/** Tipp-Sperre für den Hauptknopf (tippFrei, TIPP_SPERRE_MS): Ändert sich der angezeigte Inhalt (`geaendert(alt, neu)`, eine feste
 *  Funktion außerhalb der Komponente), zählt ein Tipp erst nach TIPP_SPERRE_MS Ruhe. Der Wechsel wird vor dem ersten Zeichnen erkannt
 *  (Layout-Effekt). `abAufbau`: auch direkt nach dem Aufbau sperren (eine Karte erscheint unter dem Finger, z. B. nach „Weiter zur nächsten“).
 *  `darfTippen()` prüft der Handler selbst; `gesperrt` und `wechsel` (Zahl der Wechsel seit dem Aufbau) dienen der Anzeige;
 *  `neuStart()` beginnt die Sperre von vorn. */
export function useTippSperre<T>(wert: T, geaendert: (alt: T, neu: T) => boolean, { abAufbau = false }: { abAufbau?: boolean } = {}) {
  const [stand, setStand] = useState(() => ({ seit: abAufbau ? Date.now() : -Infinity, wechsel: 0 }));
  const vorher = useRef(wert);
  useLayoutEffect(() => {
    const alt = vorher.current; vorher.current = wert;
    if (alt !== wert && geaendert(alt, wert)) setStand((s) => ({ seit: Date.now(), wechsel: s.wechsel + 1 }));
  }, [wert, geaendert]);
  // Ende der Sperre neu zeichnen (Knopf wieder frei, Zeile weg)
  const [, weck] = useState(0);
  useEffect(() => {
    const rest = stand.seit + TIPP_SPERRE_MS - Date.now();
    if (!(rest > 0)) return;
    const id = setTimeout(() => weck((x) => x + 1), rest);
    return () => clearTimeout(id);
  }, [stand.seit]);
  /** Sperre neu starten (der Inhalt war z. B. hinter dem Systemdialog verdeckt). Mit `seitWechsel`: nur, wenn es seitdem einen Wechsel gab. */
  const neuStart = (seitWechsel?: number) => setStand((s) => (seitWechsel === undefined || s.wechsel > seitWechsel ? { ...s, seit: Date.now() } : s));
  return { gesperrt: !tippFrei(stand.seit, Date.now()), wechsel: stand.wechsel, darfTippen: () => tippFrei(stand.seit, Date.now()), neuStart };
}

/** Anzeigename und Marke des Ziels: 'hq' oder Projekt-Slug */
export function useZiel(ziel: string) {
  const k = useKern();
  const lage = ziel === 'hq' ? null : k.orbit.projekte.find((p) => p.slug === ziel) ?? null;
  return { name: projektName(k, ziel), lage };
}

/** Kleine Marke des Ziels: Projekt-Marke in Projektfarbe bzw. HQ-Marke (neutral, wie die HQ-Perle) */
export function ZielMarke({ ziel, size = 22 }: { ziel: string; size?: number }) {
  const { lage } = useZiel(ziel);
  if (lage) return <ProjektMark l={lage} size={size} />;
  return <span className="zmark-hq" style={{ '--sz': size + 'px' } as CSSProperties} aria-hidden="true">HQ</span>;
}

/** „an HQ“ / „an <Projekt>“ als Kapsel mit Marke. Steht über jedem Schreibfeld, damit das Ziel nie verwechselt wird (K3). */
export function ZielKapsel({ ziel, vorsatz = 'an' }: { ziel: string; vorsatz?: string }) {
  const { name } = useZiel(ziel);
  return <span className="zkap"><span className="zkap__v">{vorsatz}</span><ZielMarke ziel={ziel} size={20} /><b className="zkap__n">{name}</b></span>;
}

/** Zustell-Zeile: Gesendet → wird geweckt → angekommen (bzw. nicht erreicht). Text trägt die Aussage, Farbe nur zusätzlich (K4).
 *  „Erneut anstoßen“ nur mit `onErneut` (also nur, wenn geschrieben werden darf). */
export function ZustellZeile({ z, onErneut, rc, kurz = false }: { z: Zustellung; onErneut?: () => void; rc?: string | null; kurz?: boolean }) {
  const t = zustellText(z);
  if (t.stufe === 'nicht_erreicht') {
    return (
      <div className="zust zust--warn" role="status">
        <Icon name="alert" size={18} />
        <div className="zust__t">
          <b>{t.haupt}</b>
          {!kurz && t.zusatz && <span>{t.zusatz}</span>}
          {(onErneut || (rc && !kurz)) && (
            <span className="zust__aktionen">
              {onErneut && <button type="button" className="btn btn-glass zust__btn" onClick={onErneut}><Icon name="retry" size={18} />Erneut anstoßen</button>}
              {rc && !kurz && <a className="btn btn-glass zust__btn" href={'https://claude.ai/code/' + encodeURIComponent(rc)} target="_blank" rel="noopener noreferrer">In Claude öffnen<Icon name="ext" size={16} /></a>}
            </span>
          )}
        </div>
      </div>
    );
  }
  const da = t.stufe === 'angekommen';
  // Die Uhrzeit steht in zustellText am Ende von `haupt`; hier bekommt sie ihr eigenes Element (Mono, gedämpft).
  const zeit = time(z.zeit);
  const ohneZeit = da && t.haupt.endsWith(' ' + zeit) ? t.haupt.slice(0, -(zeit.length + 1)) : t.haupt;
  return (
    <div className={`zust${da ? ' zust--ok' : ''}`} role="status" aria-live="polite">
      <span className="zust__schritt is-fertig"><Icon name="check" size={16} />Gesendet</span>
      <span className="zust__linie" aria-hidden="true" />
      <span className={`zust__schritt${da ? ' is-fertig' : ' is-laeuft'}`}>
        {da ? <Icon name="check" size={16} /> : <span className="zust__spin" aria-hidden="true" />}
        {ohneZeit}{da && ohneZeit !== t.haupt && <time className="zust__zeit" dateTime={z.zeit}>{zeit}</time>}
      </span>
    </div>
  );
}

/** Fehler beim Senden (nichts gespeichert). Der Text bleibt im Feld stehen; „Erneut senden“ nur, wo ein zweiter Versuch hilft. */
export function FehlerZeile({ f, onErneut }: { f: SendeFehler; onErneut?: () => void }) {
  return (
    <div className="zust zust--err" role="alert">
      <Icon name="alert" size={18} />
      <div className="zust__t"><b>{f.text}</b>
        {onErneut && nochmalMoeglich(f) && <span className="zust__aktionen"><button type="button" className="btn btn-glass zust__btn" onClick={onErneut}><Icon name="retry" size={18} />Erneut senden</button></span>}
      </div>
    </div>
  );
}

/** Nach dem Senden schneller nachladen, solange eine Zustellung „gespeichert“ ist oder ein Ticket „freigegeben“ (alle 1,2 s,
 *  höchstens 60 s je neuem Fall). Einmal in der Hülle (App.tsx). */
export function ZustellWache() {
  const k = useKern(); const { neuLaden } = useDaten();
  const schluessel = beobachtet(k.inbox);
  useEffect(() => {
    if (!schluessel) return;
    const seit = Date.now();
    const id = setInterval(() => { if (Date.now() - seit < WACHE_MAX_MS) neuLaden(); else clearInterval(id); }, WACHE_TAKT_MS);
    return () => clearInterval(id);
  }, [schluessel, neuLaden]);
  return null;
}

/** Kurzfeld: sichtbares Label, Textfeld (wächst bis 148 px, kompakt 120 px), höchstens MAX_ZEICHEN; ab 500 Zeichen „noch N Zeichen“,
 *  ab 580 in Bernstein. ⌘/Strg + Enter sendet (onEnter).
 *  Mikrofon (SPEC 5) rechts im Feld nur, wenn die Instanz Sprache hat (useSchreiben().sprache) und `mitMic` nicht aus ist: Während der
 *  Aufnahme steht die AufnahmeLeiste an Stelle des Feldes; der umgewandelte Text wird angehängt (mitSprache), der Rand wird Bernstein
 *  mit „Aus Sprache umgewandelt · bitte prüfen“, bis zur ersten Änderung oder zum Senden. Gesendet wird nie von selbst.
 *  `onAufnahme(laeuft)`: meldet, ob gerade aufgenommen bzw. umgewandelt wird – der Aufrufer sperrt so lange das Senden.
 *  Ist der Text länger als MAX_ZEICHEN (nur nach dem Umwandeln möglich), steht „N Zeichen zu viel – bitte kürzen“ darunter. */
export function KurzFeld({ label, wert, setWert, platzhalter, kompakt = false, onEnter, autoFocus = false, hinweis, gesperrt = false, mitMic = true, onAufnahme }: {
  label: string; wert: string; setWert: (s: string) => void; platzhalter: string; kompakt?: boolean;
  onEnter?: () => void; autoFocus?: boolean; hinweis?: ReactNode; gesperrt?: boolean; mitMic?: boolean; onAufnahme?: (laeuft: boolean) => void;
}) {
  const id = useId();
  const ta = useRef<HTMLTextAreaElement>(null);
  const { sprache } = useSchreiben();
  const mic = mitMic && sprache && !gesperrt;
  // Text, wie er nach dem Umwandeln im Feld stand: Solange das Feld genau das zeigt, gilt „bitte prüfen“.
  const [gesprochen, setGesprochen] = useState<string | null>(null);
  const a = useAufnahme({ onText: (t) => {
    const neu = mitSprache(wert, t); setWert(neu); setGesprochen(neu);
    requestAnimationFrame(() => { const el = ta.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
  } });
  useEffect(() => { if (gesperrt) setGesprochen(null); }, [gesperrt]);
  const ausSprache = gesprochen !== null && gesprochen === wert;
  const leiste = a.zustand !== 'bereit';
  useEffect(() => { onAufnahme?.(leiste); }, [leiste, onAufnahme]);
  useEffect(() => { const el = ta.current; if (!el) return; el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, kompakt ? 120 : 148) + 'px'; }, [wert, kompakt, leiste]);
  useEffect(() => { if (autoFocus) ta.current?.focus({ preventScroll: true }); }, [autoFocus]);
  const rest = zeichenRest(wert.length);
  return (
    <div className={`kfeld${kompakt ? ' kfeld--kompakt' : ''}${ausSprache ? ' kfeld--sprache' : ''}`} data-aufnahme={a.zustand}>
      <label className="kfeld__label" htmlFor={id}>{label}</label>
      {leiste ? <AufnahmeLeiste a={a} /> : (
        <div className="kfeld__box">
          <textarea id={id} ref={ta} className="kfeld__ta" rows={1} maxLength={MAX_ZEICHEN} value={wert} placeholder={platzhalter} enterKeyHint="send" disabled={gesperrt}
            onChange={(e) => setWert(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && onEnter) { e.preventDefault(); setGesprochen(null); onEnter(); } }} />
          {mic && <button type="button" className="kfeld__mic" onClick={a.starte} aria-label="Sprechen statt tippen"><Icon name="mic" size={22} /></button>}
        </div>
      )}
      {a.fehler && !leiste && <p className="kfeld__fehler" role="alert"><Icon name="alert" size={16} />{a.fehler}</p>}
      {!leiste && (ausSprache || rest || hinweis) && (
        <p className="kfeld__fuss">
          {ausSprache ? <span className="kfeld__sprache"><Icon name="mic" size={14} />Aus Sprache umgewandelt · bitte prüfen</span> : hinweis ? <span>{hinweis}</span> : <span />}
          {rest && <span className={`kfeld__rest${rest.knapp ? ' is-knapp' : ''}`} role={rest.zuLang ? 'alert' : undefined}>{rest.text}</span>}
        </p>
      )}
    </div>
  );
}

/** Hinweis der lesenden Instanz (Cloudflare, K15): ruhig, eine Zeile; Link „Im Tailnet öffnen“ nur mit eingetragener Tailnet-Adresse.
 *  `was`: „Antworten“ (Standard) bzw. „Freigeben“ beim Ticket. */
export function NurLesen({ was = 'Antworten' }: { was?: string }) {
  const { url } = useSchreiben();
  return (
    <p className="nurlesen">
      <Icon name="lock" size={16} />
      <span>{was} geht nur über Tailscale. Hier kannst du lesen.</span>
      {url && <a className="nurlesen__a" href={url} target="_blank" rel="noopener noreferrer">Im Tailnet öffnen<Icon name="ext" size={14} /></a>}
    </p>
  );
}
