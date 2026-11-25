import { useCallback, useEffect, useRef, useState } from 'react';
import { dateiBlob, ladeUrl } from '../api/client';
import { Icon } from './Icon';

/** Arten, die geteilt bzw. heruntergeladen werden dürfen (wie HERUNTERLADBAR im Server). SVG, Video, HTML, Markdown nicht. */
const ARTEN = new Set(['pdf', 'bild', 'dokument']);
export const teilbar = (art: string | null | undefined, name: string) => Boolean(art && ARTEN.has(art)) && !/\.svg$/i.test(name);

/** Vorab-Laden nur bis zu dieser Größe; größere Dateien gehen über den Download (Speicher am Handy). */
const MAX_VORAB = 25 * 1024 * 1024;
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

type Zustand = 'pruefen' | 'laedt' | 'bereit' | 'fehler' | 'download';

/**
 * Knopf „Teilen“ für einen Anhang. Mit Web Share API (iPhone): die Datei wird beim Anzeigen vorab geholt (gleiche Herkunft, Cookie der
 * Passkey-Sitzung), damit navigator.share() beim Tippen ohne await davor läuft. Safari verlangt eine frische Nutzergeste; ein Netzabruf
 * zwischen Tippen und share() kann sie aufbrauchen (NotAllowedError). Ohne Share-API (Desktop) oder bei zu großen Dateien: Download-Link.
 * `variante`: „knopf“ mit Text (Aktionsleiste), „symbol“ als 44-px-Symbolknopf (Anhang-Zeile).
 */
export function DateiTeilen({ id, name, art, variante = 'knopf', bytes, primaer = false }: { id: string; name: string; art: string | null | undefined; variante?: 'knopf' | 'symbol'; bytes?: number; primaer?: boolean }) {
  const [zustand, setZustand] = useState<Zustand>('pruefen');
  const [meldung, setMeldung] = useState('');
  const datei = useRef<File | null>(null);
  const [runde, setRunde] = useState(0);
  const erlaubt = teilbar(art, name);

  useEffect(() => {
    if (!erlaubt) return;
    datei.current = null;
    // Vorprüfung mit leerer Datei desselben Typs: ohne Share-API gar nicht erst laden
    if (!kannTeilen(new File([''], name, { type: typVon(name) })) || (bytes !== undefined && bytes > MAX_VORAB)) { setZustand('download'); return; }
    const ac = new AbortController();
    setZustand('laedt'); setMeldung('');
    (async () => {
      try {
        const blob = await dateiBlob(id, MAX_VORAB, ac.signal);
        if (!blob) { setZustand('download'); return; }
        const f = new File([blob], name, { type: blob.type || typVon(name) });
        if (!kannTeilen(f)) { setZustand('download'); return; }
        datei.current = f; setZustand('bereit');
      } catch (e) {
        if (ac.signal.aborted) return;
        void e; setZustand('fehler'); setMeldung('Datei konnte nicht geladen werden');
      }
    })();
    return () => ac.abort();
  }, [id, name, bytes, erlaubt, runde]);

  const teile = useCallback(() => {
    const f = datei.current;
    if (!f) { setRunde((n) => n + 1); return; } // Fehler beim Laden: neu laden, danach noch einmal tippen
    setMeldung('');
    // share() direkt in der Nutzergeste, ohne await davor
    const scheitert = (e: unknown) => {
      const n = e instanceof DOMException ? e.name : '';
      if (n === 'AbortError') { setZustand('bereit'); return; } // Teilen-Menü geschlossen
      setZustand('fehler'); setMeldung(n === 'NotAllowedError' ? 'Teilen wurde blockiert, bitte noch einmal tippen' : 'Teilen hat nicht geklappt');
    };
    try { navigator.share({ files: [f], title: name }).then(() => setZustand('bereit'), scheitert); } catch (e) { scheitert(e); }
  }, [name]);

  if (!erlaubt) return null;
  const symbol = variante === 'symbol';
  const status = <span className="sr-only" role="status">{zustand === 'laedt' ? 'Teilen wird vorbereitet' : meldung}</span>;

  if (zustand === 'download' || zustand === 'pruefen') {
    return (
      <a className={`btn ${primaer ? 'btn-primary' : 'btn-secondary'} teilen${symbol ? ' teilen--symbol' : ''}`} href={ladeUrl(id)} download={name} aria-label={symbol ? `${name} herunterladen` : undefined}>
        <Icon name="download" size={symbol ? 20 : 18} />{!symbol && 'Herunterladen'}
      </a>
    );
  }
  const laedt = zustand === 'laedt';
  const fehler = zustand === 'fehler';
  const label = laedt ? `${name} teilen – wird vorbereitet` : fehler ? `${name} teilen – ${meldung || 'Fehler'}, noch einmal versuchen` : `${name} teilen`;
  return (
    <span className="teilen-wrap">
      <button type="button" className={`btn ${primaer ? 'btn-primary' : 'btn-secondary'} teilen${symbol ? ' teilen--symbol' : ''}${fehler ? ' teilen--fehler' : ''}`}
        onClick={laedt ? undefined : teile} aria-disabled={laedt ? 'true' : undefined} aria-busy={laedt ? 'true' : undefined} aria-label={symbol || fehler ? label : undefined}>
        {laedt ? <span className="spinner teilen__spinner" aria-hidden="true" /> : <Icon name={fehler ? 'retry' : 'share'} size={symbol ? 20 : 18} />}
        {!symbol && (fehler ? 'Erneut teilen' : 'Teilen')}
      </button>
      {status}
    </span>
  );
}
