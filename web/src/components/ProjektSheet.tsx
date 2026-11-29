// D1j: Blatt eines Projekts (ersetzt das Blatt des Agenten). Öffnet im 2D-Rückfall beim Antippen eines Projekts und am Handy
// beim zweiten Tippen im Fokus. Inhalt = Projekte → Detail (derselbe Baustein wie die Fokus-Ebene, nachgeladen mit dem Projekte-Chunk).
// Handy: untere Ablage, Desktop: seitliche Ablage. Wischen nach unten, Esc, X und Tippen auf den Hintergrund schließen. SPEC 7.
import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useKern } from '../data/Daten';
import { STATUS_CHIP, vorschauVon } from '../data/ableitungen';
import { ABSCHNITT_SUFFIX, projVariablen } from '../data/projekte';
import type { Projekt, ProjektLage } from '../api/typen';
import { href } from '../lib/router';
import { SCHWELLE_PX, SCHWELLE_V, geschwindigkeit } from '../lib/blatt-geste';
import { Chip } from './ui';
import { Icon } from './Icon';
import { ProjektMark } from './ProjektMark';
import { ERSATZ_ID, PlusKnopf, imAuftrag } from './arbeiten/Auftrag';
import { ProjektArbeit } from './arbeiten/ProjektArbeit';
import { useEntwuerfe, useSchreiben } from './arbeiten/basis';
import { LaufChip } from './Lauf';

const Abschnitte = lazy(() => import('../views/Projekte').then((m) => ({ default: m.ProjektAbschnitte })));

/** Zahlen im Kopf: „N offen · N überfällig“ bzw. „nichts offen“, dazu „N neu“ (seit dem letzten Besuch) */
const zahlen = (l: ProjektLage | undefined, neu: number) =>
  `${!l || !l.offen ? 'nichts offen' : `${l.offen} offen${l.ueberfaellig ? ` · ${l.ueberfaellig} überfällig` : ''}`}${neu ? ` · ${neu} neu` : ''}`;

/** Kopf eines Projekts (Blatt und Fokus-Ebene): Marke in der 2D-Scheibe, Name, Status-Chip, Zahlen, rechts `children` (X).
 *  Aktionszeile (D1k, K6): „+ Aufgabe“ an genau dieses Projekt (nur schreibende Instanz) und „Vorschau öffnen ↗“ als ruhiger
 *  Glas-Knopf, wenn im Stand eine Vorschau-Adresse steht. */
export function ProjektKopf({ p, l, neu, size, idName, children }: { p: Projekt; l: ProjektLage | undefined; neu: number; size: number; idName: string; children?: ReactNode }) {
  const k = useKern();
  const { darf } = useSchreiben();
  const live = vorschauVon(k, p.slug);
  const entwuerfe = useEntwuerfe(p.slug, p.artefakt_ordner);
  const [sl, sk] = STATUS_CHIP[p.status] ?? [p.status, ''];
  return (
    <>
      <header className="fokus__kopf">
        {l && <span className={`orb-mini orb-mini--${l.zustand}${l.laeuft ? ' orb-mini--laeuft' : ''}`} style={projVariablen(l) as CSSProperties} aria-hidden="true"><ProjektMark l={l} size={size} /></span>}
        <div className="fokus__text">
          <h2 className="fokus__name" id={idName}>{p.name}</h2>
          <p className="fokus__state"><Chip kind={sk}>{sl}</Chip>{l?.laeuft && <LaufChip />}<span className="fokus__detail">{zahlen(l, neu)}</span></p>
        </div>
        {children}
      </header>
      {(live || darf || entwuerfe) && (
        <div className="fokus__aktionen">
          <PlusKnopf ziel={p.slug} art="projekt" />
          {live && <a className="btn btn-glass fokus__vorschau" href={live} target="_blank" rel="noopener noreferrer">Vorschau öffnen<Icon name="ext" size={16} /></a>}
          {entwuerfe && <a className="btn btn-glass fokus__vorschau" href={entwuerfe} target="_blank" rel="noopener noreferrer">Entwürfe<Icon name="ext" size={16} /></a>}
        </div>
      )}
    </>
  );
}

export function ProjektSheet({ slug, onClose }: { slug: string | null; onClose: () => void }) {
  const k = useKern();
  const p = slug ? k.register.projekte.find((x) => x.slug === slug) : undefined;
  const l = slug ? k.orbit.projekte.find((x) => x.slug === slug) : undefined;
  const offen = !!p;
  const [shown, setShown] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);
  const schliessen = useRef(onClose);
  useEffect(() => { schliessen.current = onClose; });

  useEffect(() => {
    if (!offen) { setShown(false); return; }
    // D1k: Öffnet das Blatt über „+ Aufgabe“, hält das Ersatzfeld den Fokus (iOS-Tastatur) und gibt ihn an die Eingabe weiter:
    // dann weder den Schließen-Knopf fokussieren noch später ins unsichtbare Ersatzfeld zurückkehren.
    const ersatz = document.activeElement?.id === ERSATZ_ID;
    opener.current = ersatz ? null : document.activeElement;
    const id = requestAnimationFrame(() => requestAnimationFrame(() => { setShown(true); if (document.activeElement?.id !== ERSATZ_ID && !imAuftrag(document.activeElement)) closeBtn.current?.focus(); }));
    // Esc in der Eingabe „Aufgabe an …“ behandelt die Eingabe selbst (mit Text: „Entwurf verwerfen?“)
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !imAuftrag(e.target)) { e.stopImmediatePropagation(); schliessen.current(); } };
    document.addEventListener('keydown', key, true);
    return () => { cancelAnimationFrame(id); document.removeEventListener('keydown', key, true); (opener.current as HTMLElement | null)?.focus?.(); };
  }, [offen, slug]);

  // Wischen: nur am Griff-Bereich, damit der Inhalt scrollbar bleibt. Schwellen und Geschwindigkeit wie im Fokus-Blatt (K7, lib/blatt-geste.ts)
  const drag = useRef<{ y0: number; dy: number; punkte: { t: number; y: number }[] } | null>(null);
  const onDown = (e: React.PointerEvent) => { drag.current = { y0: e.clientY, dy: 0, punkte: [{ t: e.timeStamp, y: e.clientY }] }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); panel.current?.classList.add('is-drag'); };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    d.dy = Math.max(0, e.clientY - d.y0); d.punkte.push({ t: e.timeStamp, y: e.clientY }); if (d.punkte.length > 12) d.punkte.shift();
    if (panel.current) panel.current.style.transform = `translateY(${d.dy}px)`;
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current; drag.current = null; if (!d) return;
    panel.current?.classList.remove('is-drag'); if (panel.current) panel.current.style.transform = '';
    if (d.dy >= SCHWELLE_PX || (d.dy > 0 && geschwindigkeit(d.punkte, e.timeStamp) >= SCHWELLE_V)) onClose();
  };

  if (!p) return null;
  return (
    <div className={`sheet sheet--projekt${shown ? ' is-open' : ''}`} data-z={l?.zustand}>
      <button type="button" className="sheet__scrim" tabIndex={-1} aria-hidden="true" onClick={onClose} />
      <div className="sheet__panel idc" style={l ? projVariablen(l) as CSSProperties : undefined} ref={panel} role="dialog" aria-modal="true" aria-labelledby="psheet-t">
        <div className="sheet__grab" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}><span className="sheet__handle" /></div>
        <ProjektKopf p={p} l={l} neu={l?.neu ?? 0} size={46} idName="psheet-t">
          <button ref={closeBtn} type="button" className="sheet__close" onClick={onClose} aria-label="Schließen"><Icon name="x" /></button>
        </ProjektKopf>
        <div className="sheet__body fokus__inhalt">
          <ProjektArbeit slug={p.slug} mitAuftrag />
          <Suspense fallback={<p className="muted">Lädt …</p>}><Abschnitte k={k} p={p} dichter idSuffix={ABSCHNITT_SUFFIX.blatt} /></Suspense>
          <a className="fokus__seite" href={href('projekte', p.slug)} onClick={onClose}>Projektseite öffnen<Icon name="chev" size={16} /></a>
        </div>
      </div>
    </div>
  );
}
