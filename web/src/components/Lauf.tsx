// D1l „in Arbeit“ (SPEC design-v12, Abschnitt 3 bis 6): Lauf-Ring, kleines Lauf-Zeichen, Kopf-Chip, Lauf-Liste im Projekt und Liste
// „In Arbeit“ in „Als Nächstes“. „läuft“ ist ein eigener Zustand neben „wartet auf dich“: Cyan (--s-arbeitet, wie K16 „ein Agent arbeitet“),
// Form = Komet (heller Kopf, auslaufender Schweif) statt geschlossenem Ring, Text „in Arbeit“. Nie eine Zahl in Signalfarbe.
import { useEffect, useRef, useState } from 'react';
import type { Lauf } from '../api/typen';
import { useDaten, useKern } from '../data/Daten';
import { IN_ARBEIT, kurzName, laufTexte, weitere } from '../data/projekte';
import { href } from '../lib/router';
import { Icon } from './Icon';
import { ZielMarke } from './arbeiten/basis';

/** Rückfall für das Ende eines Laufs, falls animationend nicht kommt (CSS-Übergang 600 ms, ein Bild Verzug) */
const RUECKFALL_MS = 700;

/**
 * Lauf-Ring: liegt um Scheibe bzw. Kern. Steht beim ersten Erscheinen sofort da (kein „Start“ beim Laden); wechselt `an` später,
 * blendet er ein (600 ms, Ring wächst von 86 % auf 100 %) bzw. aus (600 ms) und bleibt so lange im DOM. `phase` versetzt den Umlauf,
 * damit mehrere Ringe nicht im Gleichtakt drehen. Ruhefassung (prefers-reduced-motion): kein Umlauf, kein Übergang (CSS).
 */
export function LaufRing({ an, phase = 0, className = '' }: { an: boolean; phase?: number; className?: string }) {
  const erst = useRef(true);
  const [stufe, setStufe] = useState<'aus' | 'da' | 'ein' | 'weg'>(an ? 'da' : 'aus');
  useEffect(() => {
    if (erst.current) { erst.current = false; return; }
    if (an) { setStufe('ein'); return; }
    // Ruhefassung: sofort weg (kein Übergang, SPEC §7)
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { setStufe('aus'); return; }
    setStufe((s) => (s === 'aus' ? 'aus' : 'weg'));
    // Entfernt wird erst am Ende der Ausblendung (onAnimationEnd); der Rückfall greift, falls das Ereignis ausbleibt
    const t = window.setTimeout(() => setStufe((s) => (s === 'weg' ? 'aus' : s)), RUECKFALL_MS);
    return () => window.clearTimeout(t);
  }, [an]);
  if (stufe === 'aus') return null;
  return (
    <span className={`lauf-ring${stufe === 'ein' ? ' is-ein' : ''}${stufe === 'weg' ? ' is-weg' : ''}${className ? ' ' + className : ''}`} style={{ ['--lauf-phase' as string]: String(phase) }} aria-hidden="true"
      onAnimationEnd={(e) => { if (e.target === e.currentTarget && stufe === 'weg') setStufe('aus'); }}>
      <span className="lauf-ring__k" />
    </span>
  );
}

/** Kleines Lauf-Zeichen (Komet, 12 px, steht still) vor „N in Arbeit“ und im Kopf-Chip */
export function LaufZeichen({ size = 12 }: { size?: number }) {
  return (
    <svg className="lauf-z" viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="6" className="lauf-z__spur" />
      <path d="M8 2a6 6 0 0 1 6 6" className="lauf-z__kopf" />
    </svg>
  );
}

/** Kopf-Chip „in Arbeit“ neben dem Status (Aktiv / Pausiert) im Projektkopf. Beide Instanzen. */
export function LaufChip() {
  return <span className="chip lauf-chip"><LaufZeichen />{IN_ARBEIT}</span>;
}

function LaufZeilen({ laeufe }: { laeufe: readonly Lauf[] }) {
  const { takt } = useDaten(); void takt; // Dauer rechnet mit jedem Abruf (und alle 30 s) neu
  const jetzt = Date.now();
  return (
    <ul className="laufl__l">
      {laeufe.slice(0, 3).map((x, i) => { const t = laufTexte(x, jetzt); return (
        <li key={i} className="laufl__z"><span className="laufl__ic" aria-hidden="true"><LaufZeichen size={16} /></span><span className="laufl__b"><span className="laufl__t">{t.t}</span><span className="laufl__m">{t.m}</span></span></li>
      ); })}
      {laeufe.length > 3 && <li className="laufl__z laufl__z--mehr"><span className="laufl__m">und {weitere(laeufe.length - 3)}</span></li>}
    </ul>
  );
}

/**
 * Projekt-Detail (Fokus-Ebene, Blatt): Abschnitt „In Arbeit“ mit einer Zeile je Lauf. Nur auf der schreibenden Instanz gibt es Zeilen;
 * auf der Cloudflare-Instanz steht nur der Kopf-Chip (der Server liefert dort keine `laeufe`). Nichts zum Antippen: reine Anzeige.
 */
export function LaufListe({ slug }: { slug: string }) {
  const k = useKern();
  const l = slug === 'hq' ? k.orbit.hq : k.orbit.projekte.find((p) => p.slug === slug);
  if (!l?.laeuft || !l.laeufe?.length) return null;
  return (
    <section className="laufl" aria-labelledby={'laufl-' + slug}>
      <h3 className="laufl__h" id={'laufl-' + slug}>In Arbeit<span className="sr-only">: </span><span className="laufl__n">{l.laeufe.length}</span></h3>
      <LaufZeilen laeufe={l.laeufe} />
    </section>
  );
}

/**
 * „Als Nächstes“ (Ebene am Desktop, Blatt am Handy): Liste „In Arbeit“ unter „Unterwegs“: je Ort eine Zeile mit Marke, Name und dem
 * ersten Lauf („Designer · vom HQ · seit 14 Min.“, bei mehreren „+1“). Projekte führen zur Projektseite. Cloudflare: nur Marke und Name.
 */
export function InArbeitListe() {
  const k = useKern();
  const { takt } = useDaten(); void takt;
  const jetzt = Date.now();
  const orte = [
    ...(k.orbit.hq?.laeuft ? [{ slug: 'hq', name: 'HQ', laeufe: k.orbit.hq.laeufe }] : []),
    ...k.orbit.projekte.filter((p) => p.laeuft).map((p) => ({ slug: p.slug, name: kurzName(p.name), laeufe: p.laeufe })),
  ];
  if (!orte.length) return null;
  return (
    <section className="unterw inarb" aria-labelledby="inarb-h">
      <h3 className="unterw__h inarb__h" id="inarb-h"><LaufZeichen size={14} />In Arbeit<span className="sr-only">: </span><span className="mono">{orte.length}</span></h3>
      <div className="unterw__l">
        {orte.map((o) => {
          const erster = o.laeufe?.[0]; const t = erster ? laufTexte(erster, jetzt) : null;
          const mehr = o.laeufe && o.laeufe.length > 1 ? o.laeufe.length - 1 : 0;
          // „+1 weiterer“ bricht nie allein um (Design-Review 5)
          const meta = t ? <>{`${t.t} · ${t.m}`}{mehr > 0 && <>{' · '}<span className="inarb__mehr">+{weitere(mehr)}</span></>}</> : IN_ARBEIT;
          const innen = <><ZielMarke ziel={o.slug} size={28} /><span className="unterw__b"><span className="unterw__t">{o.name}</span><span className="unterw__m">{meta}</span></span></>;
          return o.slug === 'hq'
            ? <div key={o.slug} className="unterw__z inarb__z">{innen}</div>
            : <a key={o.slug} className="unterw__z inarb__z" href={href('projekte', o.slug)}>{innen}<Icon name="chev" size={16} /></a>;
        })}
      </div>
    </section>
  );
}
