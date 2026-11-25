// 2D-Fassung der Orbit-Bühne (D1j, SPEC 2 und 9): sofort da, ohne Canvas. Sie ist der Stand beim Laden und der Rückfall (Bewegung reduziert,
// Datensparen, kein WebGL, Software-Grafik, Akku, zu langsam). HQ in der Mitte, Projekte als Scheiben in ihrer Farbe auf ihren Plätzen
// (eine oder zwei Bahnen). HQ und Projekte sind echte Schaltflächen: HQ führt zu „Als Nächstes“, ein Projekt öffnet sein Blatt.
import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { HqLauf, ProjektLage } from '../api/typen';
import { abzeichenSichtbar, bahn2d, bahnenVon, CY_2D, dichte2D, IN_ARBEIT, kurzName, laufSatz, laufSr, pos2d, projVariablen, zeile } from '../data/projekte';
import { LaufRing, LaufZeichen } from '../components/Lauf';
import { Icon } from '../components/Icon';
import { ProjektMark } from '../components/ProjektMark';
import { PlusKnopf } from '../components/arbeiten/Auftrag';
import { useSchreiben } from '../components/arbeiten/basis';

/** Zahl am Kern: zählt beim ersten Erscheinen hoch (700 ms). Schreibt nur den Text dieses einen Elements, die Bühne wird dabei
 *  nicht neu aufgebaut (sonst kostet jedes Bild der Animation einen Durchlauf über alle Projekte). Ruhefassung: sofort der Endwert. */
export function Zaehler({ ziel, ms = 700 }: { ziel: number; ms?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || ziel === 0) { el.textContent = String(ziel); return; }
    let raf = 0; let alt = 0; const t0 = performance.now(); el.textContent = '0';
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / ms); const v = Math.round(ziel * (1 - Math.pow(1 - p, 3)));
      if (v !== alt) { alt = v; el.textContent = String(v); }
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); el.textContent = String(ziel); };
  }, [ziel, ms]);
  return <span ref={ref} />;
}

/** Engerer Ring um das HQ (Objekte ohne Projekt kreisen in 3D dort; in 2D nur angedeutet) */
const HQ_RING = { rx: 11, ry: 9.5 };

interface Props { projekte: readonly ProjektLage[]; wartet: number; ueber: number; hq: HqLauf; inArbeit: number; treffer: ReadonlySet<string>; aktiv: string | null; onProjekt: (slug: string) => void; onKern: () => void }

export function Stage({ projekte, wartet, ueber, hq, inArbeit, treffer, aktiv, onProjekt, onKern }: Props) {
  const { darf } = useSchreiben();
  const ruhig = wartet === 0;
  const bahnen = bahnenVon(projekte);
  // 2D richtet sich nur nach der Menge (Regel der schmalen Bühne): Scheibe 58 px mit Zeile bis 6, 46 px ohne Zeile bis 10, darüber 36 px nur Marke
  const d = dichte2D(projekte.length);
  return (
    <div className={`stage stage--projekte${ruhig ? ' stage--ruhig' : ''}${ueber ? ' stage--dringend' : ''}`} data-dichte={d} data-bahnen={bahnen} role="group" aria-label="HQ und Projekte, Lage auf einen Blick">
      <div className="stage__sweep" aria-hidden="true" />
      <svg className="stage__svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        {Array.from({ length: bahnen }, (_, b) => { const e = bahn2d(b, bahnen); return <ellipse key={b} className="stage__orbit" cx="50" cy={CY_2D} rx={e.rx} ry={e.ry} />; })}
        <ellipse className="stage__orbit stage__orbit--in" cx="50" cy={CY_2D} rx={HQ_RING.rx} ry={HQ_RING.ry} />
        {projekte.map((l) => {
          if (!l.offen) return null; // Verbindung zum HQ nur bei offenen Fragen
          const p = pos2d(l.platz, bahnen);
          return <line key={l.slug} className={`stage__beam${l.ueberfaellig ? ' stage__beam--ueber' : ''}`} x1={p.x} y1={p.y} x2="50" y2={CY_2D} vectorEffect="non-scaling-stroke" />;
        })}
      </svg>
      <button type="button" className={`core core--hq${ruhig ? ' core--ruhig' : ''}${hq.laeuft ? ' core--laeuft' : ''}`} onClick={onKern}>
        <span className="core__glow" aria-hidden="true" />
        {/* D1l: Lauf-Ring um den Kern, wenn das HQ selbst arbeitet (gleiches Zeichen wie an den Projekten) */}
        <LaufRing an={!!hq.laeuft} phase={0} className="core__lauf-ring" />
        <span className="core__hq" aria-hidden="true">HQ</span>
        <span className="core__num">{ruhig ? <Icon name="check" size={40} /> : <Zaehler ziel={wartet} />}</span>
        <span className="core__label">{ruhig ? 'alles ruhig' : wartet === 1 ? 'wartet auf dich' : 'warten auf dich'}</span>
        {/* D1l: „N in Arbeit“ unter der Zeile; bei Offenem leiser und am Handy ausgeblendet (die Zahl bleibt das Hauptsignal) */}
        {inArbeit > 0 && <span className={`core__lauf${ruhig ? '' : ' core__lauf--neben'}${ueber > 0 ? ' core__lauf--unter' : ''}`} aria-hidden="true"><LaufZeichen />{inArbeit} {IN_ARBEIT}</span>}
        {ueber > 0 && <span className="core__over" aria-hidden="true">{ueber} überfällig</span>}
        <span className="sr-only">{ueber ? `, ${ueber} überfällig` : ''}{hq.laeuft ? `. HQ arbeitet gerade${hq.laeufe?.length ? ': ' + laufSatz(true, hq.laeufe).replace(/^In Arbeit:\s*/, '').replace(/\.$/, '') : ''}` : ''}{inArbeit ? `. ${inArbeit} ${IN_ARBEIT}` : ''}. HQ: Inbox zeigen</span>
      </button>
      {/* D1k (SPEC 4.1): „⊕“ am Rand des HQ-Kerns unten rechts, nur auf der schreibenden Instanz. Der Kasten hat Lage und Größe des Kerns
          und lässt Klicks durch; nur der Knopf nimmt sie an. */}
      {darf && <div className="core-plus-box"><PlusKnopf art="hq" className="core-plus" /></div>}
      {projekte.map((l) => {
        const p = pos2d(l.platz, bahnen);
        const oben = p.y < CY_2D - 18; // obere Hälfte: Name und Zeile über der Scheibe (sonst stoßen sie an den Kern)
        return (
          <div key={l.slug} className="orbslot" style={{ left: `${p.x}%`, top: `${p.y}%`, '--i': l.platz.index } as CSSProperties}>
            <button type="button" className={`orb orb--projekt orb--${l.zustand}${oben ? ' orb--oben' : ''}${l.ueberfaellig ? ' orb--ueber' : ''}${l.gedaempft ? ' orb--ged' : ''}${l.laeuft ? ' orb--laeuft' : ''}${treffer.has(l.slug) ? ' is-treffer' : ''}`}
              data-id={l.slug} aria-pressed={aktiv === l.slug} onClick={() => onProjekt(l.slug)} style={projVariablen(l) as CSSProperties}>
              {/* Zahl und Lichtpunkte hängen an der Scheibe, auch wenn Name und Zeile über ihr stehen (obere Hälfte) */}
              <span className="orb__koerper" aria-hidden="true">
                <span className="orb__disc">
                  <span className="orb__glow" /><span className="orb__ring" /><span className="orb__pulse" />
                  {/* D1l: Lauf-Ring außerhalb des Zustandsrings: Komet (Form) in Cyan, dreht langsam; Ruhefassung steht still */}
                  <LaufRing an={!!l.laeuft} phase={l.platz.index} className="orb__lauf" />
                  <ProjektMark l={l} size={40} className="orb__mark" />
                </span>
                {/* H1: Zeigt die Zeile „N offen“ (Dichte voll), entfällt die Zahl an der Scheibe. Kompakt blendet die Zeile aus (auch für Screenreader), Zeichen nur sichtbar. */}
                {abzeichenSichtbar(l, d, false) && <span className="orb__badge">{l.offen}</span>}
                {l.neu > 0 && <span className="orb__neu">{Array.from({ length: Math.min(3, l.neu) }, (_, i) => <i key={i} />)}</span>}
              </span>
              <span className="orb__name">{kurzName(l.name)}</span>
              <span className="orb__state">{zeile(l)}</span>
              <span className="sr-only">{d === 'kompakt' ? `, ${zeile(l)}` : ''}{laufSr(l, d !== 'zeichen')}{l.neu ? `, ${l.neu} neu seit deinem letzten Besuch` : ''}. Projekt öffnen</span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
