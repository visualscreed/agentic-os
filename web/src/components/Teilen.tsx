import { useEffect, useReducer, useRef } from 'react';
import { dateiBlob, ladeUrl } from '../api/client';
import { TeilenSteuerung, VORAB_ANSICHT, type Meldung } from '../lib/teilen';
import { Icon } from './Icon';

/** Arten, die geteilt bzw. heruntergeladen werden dürfen (wie HERUNTERLADBAR im Server). SVG, Video, HTML, Markdown nicht. */
const ARTEN = new Set(['pdf', 'bild', 'dokument']);
export const teilbar = (art: string | null | undefined, name: string) => Boolean(art && ARTEN.has(art)) && !/\.svg$/i.test(name);

const TYP: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
const typVon = (name: string) => TYP[(name.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';

/** Kann dieses Gerät Dateien dieses Typs über das Teilen-Menü weitergeben? (iPhone/iPad, Android; Desktop meist nicht) */
function kannTeilen(f: File): boolean {
  try { return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [f] }); } catch { return false; }
}
const datenSparen = () => Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);

/**
 * Knopf „Teilen“ für einen Anhang (Ablauf: lib/teilen.ts). Ohne Share-API (Desktop) oder über 25 MB: Download-Link.
 * `variante`: „knopf“ mit Text (Aktionsleiste; unter 520 px dort nur Symbol, siehe CSS), „symbol“ als 44-px-Symbolknopf (Anhang-Zeile).
 * `vorab`: bis zu dieser Größe beim Anzeigen vorab laden (Liste 5 MB, Ansicht 25 MB). `onMeldung`: sichtbare Meldung beim Aufrufer
 * (z. B. unter dem Dateinamen); ohne sie steht die Meldung nur für Screenreader da.
 */
export function DateiTeilen({ id, name, art, variante = 'knopf', bytes, primaer = false, vorab = VORAB_ANSICHT, onMeldung }: {
  id: string; name: string; art: string | null | undefined; variante?: 'knopf' | 'symbol'; bytes?: number | null; primaer?: boolean; vorab?: number;
  onMeldung?: (m: Meldung) => void;
}) {
  const [, neuZeichnen] = useReducer((n: number) => n + 1, 0);
  const meldungRef = useRef(onMeldung);
  meldungRef.current = onMeldung;
  const st = useRef<TeilenSteuerung | null>(null);
  const erlaubt = teilbar(art, name);

  useEffect(() => {
    if (!erlaubt) return;
    const s: TeilenSteuerung = new TeilenSteuerung({
      hole: (max, signal) => dateiBlob(id, max, signal), kannTeilen, datenSparen: datenSparen(),
      teile: (f) => navigator.share({ files: [f], title: name }),
    }, name, typVon(name), () => { if (st.current === s) { meldungRef.current?.(s.meldung); neuZeichnen(); } });
    st.current = s;
    s.start(bytes, vorab);
    return () => { s.ende(); if (st.current === s) st.current = null; meldungRef.current?.(null); };
  }, [id, name, bytes, vorab, erlaubt]);

  if (!erlaubt) return null;
  const s = st.current;
  const zustand = s ? s.zustand : 'pruefen';
  const symbol = variante === 'symbol';
  const knopf = `btn ${primaer ? 'btn-primary' : 'btn-secondary'} teilen${symbol ? ' teilen--symbol' : ''}`;
  const groesse = symbol ? 20 : 18;

  if (zustand === 'download' || zustand === 'pruefen') {
    return (
      <a className={knopf} href={ladeUrl(id)} download={name} aria-label={`Herunterladen: ${name}`}>
        <Icon name="download" size={groesse} /><span className="teilen__text">Herunterladen</span>
      </a>
    );
  }
  const laedt = zustand === 'laedt';
  const teilt = zustand === 'teilt';
  const fehler = zustand === 'fehler';
  const vorbereiten = zustand === 'vorbereiten';
  const text = laedt || teilt ? 'Teilen' : vorbereiten ? 'Vorbereiten'
    : fehler ? (s?.hatDatei ? 'Erneut teilen' : 'Erneut laden') : s?.aufTippen ? 'Jetzt teilen' : 'Teilen';
  const zusatz = laedt ? ', wird vorbereitet' : vorbereiten ? ', danach noch einmal tippen zum Teilen' : s?.meldung ? ', ' + s.meldung.text : '';
  return (
    <span className="teilen-wrap">
      <button type="button" className={`${knopf}${fehler ? ' teilen--fehler' : ''}`} onClick={() => st.current?.tippe()}
        aria-disabled={laedt || teilt ? 'true' : undefined} aria-busy={laedt ? 'true' : undefined} aria-label={`${text}: ${name}${zusatz}`}>
        {laedt ? <span className="spinner teilen__spinner" aria-hidden="true" /> : <Icon name={fehler ? 'retry' : vorbereiten ? 'download' : 'share'} size={groesse} />}
        <span className="teilen__text">{text}</span>
      </button>
      {!onMeldung && <span className="sr-only" role="status">{laedt ? 'Teilen wird vorbereitet' : s?.meldung?.text ?? ''}</span>}
    </span>
  );
}

/** Sichtbare Meldung zum Knopf (unter dem Dateinamen bzw. unter den Angaben der Datei-Ansicht); Statusmeldung für Screenreader */
export function TeilenMeldung({ m }: { m: Meldung }) {
  return <span className={`teilen__meldung${m?.ton === 'fehler' ? ' teilen__meldung--fehler' : ''}`} role="status">{m?.text ?? ''}</span>;
}
