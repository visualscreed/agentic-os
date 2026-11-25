// Fokus-Ebene (D1j, SPEC 7): Inhalt des gewählten PROJEKTS in einer Glas-Ebene (Desktop: rechts, Handy: Blatt unten), solange die 3D-Szene steht.
// Kopf wie im Projekt-Blatt (ProjektKopf), Inhalt = Projekte → Detail (Baustein ProjektAbschnitte, nachgeladen mit der Projekte-Ansicht).
// Zeilen, die als Punkt im Orbit stehen (Commits, Dateien), tragen die Form ihrer Art; Überfahren und Auswahl wirken in beide Richtungen.
// Zurück: X, Esc, Tippen auf die leere Szene oder das Projekt in der Mini-Karte nochmal antippen. In der 2D-Fassung zeigt das Blatt dasselbe.
// Handy (Fehler 24.11.2026): Das Blatt hat zwei Stufen, halb (47 %) und voll. Ein Wisch nach oben zieht genau dieses Blatt auf, nach unten
// am Kopf (oder am Anfang des Inhalts) zurück auf halb; in halb schließt ein Wisch nach unten die Ebene (S2, 25.11.2026). Der Griff ist ein
// Knopf und wechselt die Stufe (S1). Keine Bewegung auf dem Blatt geht an die Seite dahinter (Regeln: lib/blatt-geste.ts).
import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useApp } from '../app/AppContext';
import { useKern } from '../data/Daten';
import { FAECHER_MAX_PROJEKT, fokusObjekteProjekt, type ProjektObj } from '../data/orbit-projekte';
import { ABSCHNITT_SUFFIX, projVariablen } from '../data/projekte';
import { href } from '../lib/router';
import { empfaenger, geschwindigkeit, richtung, stufeNachLoslassen, versatzBeimZiehen, type Empfaenger, type Stufe } from '../lib/blatt-geste';
import { Icon } from './Icon';
import { ProjektKopf } from './ProjektSheet';
import { ProjektArbeit } from './arbeiten/ProjektArbeit';

const Abschnitte = lazy(() => import('../views/Projekte').then((m) => ({ default: m.ProjektAbschnitte })));

export function FokusKarte({ objs }: { objs: ProjektObj[] }) {
  const k = useKern();
  const { fokusProjekt, setFokusProjekt, fokusSel, setFokusSel, orbit3d, orbitKinds, setOrbitHover } = useApp();
  const ebene = useRef<HTMLElement>(null);
  const [stufe, setStufe] = useState<Stufe>('halb');
  const stufeJetzt = useRef(stufe); stufeJetzt.current = stufe;
  useEffect(() => { setStufe('halb'); }, [fokusProjekt]); // jedes Projekt beginnt halb
  const da = !!fokusProjekt && orbit3d && k.register.projekte.some((x) => x.slug === fokusProjekt) && k.orbit.projekte.some((x) => x.slug === fokusProjekt);
  const zuJetzt = useRef(() => {}); // schließt wie das X (aktuelles setFokusProjekt)
  const fokusJetzt = useRef(fokusProjekt); fokusJetzt.current = fokusProjekt;
  zuJetzt.current = () => setFokusProjekt(null);
  const gezogenUm = useRef(-1e9); // Zeitpunkt des letzten Zugs: Der Klick danach ist kein Tippen auf den Griff
  useEffect(() => { // Wischgeste am Handy; native Touch-Ereignisse, weil nur ein nicht passives touchmove das Scrollen der Seite verhindert
    const el = ebene.current; if (!da || !el) return;
    const handy = matchMedia('(max-width: 899.98px)');
    const ruhig = matchMedia('(prefers-reduced-motion: reduce)');
    // S3: Das Blatt hat immer volle Höhe und liegt in halb um `halb` px nach unten verschoben (transform, kein Layout je Bild).
    // y: Versatz in px (0 = voll); `start` ist die Lage beim Aufsetzen, auch mitten im Einrasten (unterbrechbar wie iOS).
    type Geste = { y0: number; x0: number; punkte: { t: number; y: number }[]; dy: number; wer: Empfaenger | null; imInhalt: boolean; start: number; halb: number; max: number };
    let g: Geste | null = null;
    let zuTimer = 0;
    const liste = () => el.querySelector<HTMLElement>('.fokus__liste');
    const an = (e: TouchEvent) => {
      g = null; if (!handy.matches || e.touches.length !== 1 || !el.contains(e.target as Node) || el.classList.contains('is-zu')) return;
      const t = e.touches[0]; const h = el.parentElement?.clientHeight ?? innerHeight; const hoch = el.offsetHeight;
      const tr = getComputedStyle(el).transform; const start = tr && tr !== 'none' ? new DOMMatrix(tr).m42 : 0;
      g = { y0: t.clientY, x0: t.clientX, punkte: [{ t: e.timeStamp, y: t.clientY }], dy: 0, wer: null, imInhalt: !!liste()?.contains(e.target as Node), start, halb: hoch - h * 0.47, max: hoch };
    };
    const zieh = (e: TouchEvent) => {
      if (!g) return;
      const t = e.touches[0]; const dy = t.clientY - g.y0; const dx = t.clientX - g.x0;
      if (!g.wer) {
        const r = richtung(dx, dy);
        if (!r) return; // Totzone (K3): Zittern beim Tippen startet keinen Zug
        if (r === 'waagrecht') { g = null; return; } // waagrecht (z. B. Chips): nicht unser
        const l = liste();
        g.wer = empfaenger({ stufe: stufeJetzt.current, imInhalt: g.imInhalt, liste: l ? { oben: l.scrollTop, hoehe: l.scrollHeight, sicht: l.clientHeight } : { oben: 0, hoehe: 0, sicht: 0 }, dy });
        if (g.wer === 'blatt') el.classList.add('is-drag');
      }
      if (g.wer === 'inhalt') return; // der Inhalt scrollt selbst (overscroll-behavior hält die Seite fest)
      if (e.cancelable) e.preventDefault(); // Blatt oder Sperre: nie an die Seite
      if (g.wer !== 'blatt') return;
      g.punkte.push({ t: e.timeStamp, y: t.clientY }); if (g.punkte.length > 12) g.punkte.shift();
      g.dy = dy;
      el.style.transform = `translateY(${Math.round(Math.min(g.max, versatzBeimZiehen(g.start, dy)))}px)`;
    };
    const los = (e: TouchEvent) => {
      const d = g; g = null; if (!d || d.wer !== 'blatt') return;
      gezogenUm.current = e.timeStamp;
      el.classList.remove('is-drag'); el.style.transform = '';
      const stufe = stufeJetzt.current;
      // Weg ab der Lage der Stufe (nicht ab dem Aufsetzen), falls der Zug ein Einrasten unterbrochen hat
      const weg = d.start + d.dy - (stufe === 'voll' ? 0 : d.halb);
      const ziel = stufeNachLoslassen({ stufe, dy: weg, v: e.type === 'touchcancel' ? 0 : geschwindigkeit(d.punkte, e.timeStamp), halbAbstand: d.halb });
      if (ziel !== 'zu') { setStufe(ziel); return; }
      // S2: schließen wie das X; das Blatt fährt vorher nach unten weg (ruhig: sofort)
      const slug = fokusJetzt.current;
      const zu = () => { if (fokusJetzt.current === slug) zuJetzt.current(); };
      if (ruhig.matches) { zu(); return; }
      el.classList.add('is-zu'); zuTimer = window.setTimeout(zu, 260);
    };
    // Am Dokument statt am Blatt (nur solange die Ebene offen ist): Chromium schickte nach einem Wechsel der Stufe Berührungen im
    // gescrollten Inhalt nicht mehr an einen Hörer am Blatt (veraltete Trefferfläche, im Browser-Test nachgestellt) und scrollte direkt.
    document.addEventListener('touchstart', an, { passive: true });
    document.addEventListener('touchmove', zieh, { passive: false });
    document.addEventListener('touchend', los); document.addEventListener('touchcancel', los);
    return () => { clearTimeout(zuTimer); document.removeEventListener('touchstart', an); document.removeEventListener('touchmove', zieh); document.removeEventListener('touchend', los); document.removeEventListener('touchcancel', los); };
  }, [da]);
  // S1: Griff antippen (oder Enter/Leertaste) wechselt die Stufe; ein Klick direkt nach einem Zug zählt nicht als Tippen
  const griff = (e: React.MouseEvent) => { if (e.timeStamp - gezogenUm.current < 400) return; setStufe((s) => (s === 'voll' ? 'halb' : 'voll')); };
  // Tastatur im Inhalt: In halb liegt der untere Teil außerhalb des Bildes, also beim ersten Tab hinein ganz öffnen
  const fokusRein = (e: React.FocusEvent) => {
    if (stufeJetzt.current === 'halb' && matchMedia('(max-width: 899.98px)').matches && (e.target as HTMLElement).matches?.(':focus-visible')) setStufe('voll');
  };
  if (!fokusProjekt || !orbit3d) return null;
  const p = k.register.projekte.find((x) => x.slug === fokusProjekt);
  const l = k.orbit.projekte.find((x) => x.slug === fokusProjekt);
  if (!p || !l) return null;
  // Punkte des Projekts wie im Fächer der Szene (neueste zuerst, Art-Filter, höchstens 8): nur diese Zeilen sind mit einem Punkt verbunden
  const punkte = fokusObjekteProjekt(objs, fokusProjekt, orbitKinds, FAECHER_MAX_PROJEKT);
  // D1k: Die Eingabe „Aufgabe an …“ liegt nur am Desktop in der Fokus-Ebene; am Handy immer im Projekt-Blatt (Tastatur, SPEC K7)
  const breit = matchMedia('(min-width: 900px)').matches;
  return (
    <section ref={ebene} className={`fokus fokus--projekt idc${stufe === 'voll' ? ' is-voll' : ''}`} style={projVariablen(l) as CSSProperties} aria-labelledby="fokus-t" data-z={l.zustand}>
      {/* S1: Griff als Knopf (wie der iOS-Grabber), nur am Handy sichtbar */}
      <button type="button" className="fokus__grip" aria-expanded={stufe === 'voll'} aria-label={stufe === 'voll' ? 'Blatt verkleinern' : 'Blatt ganz öffnen'} onClick={griff}><span className="fokus__strich" aria-hidden="true" /></button>
      <ProjektKopf p={p} l={l} neu={l.neu} size={40} idName="fokus-t">
        <button type="button" className="fokus__x" aria-label="Zurück zum Überblick (Esc)" onClick={() => setFokusProjekt(null)}><Icon name="x" size={20} /></button>
      </ProjektKopf>
      <div className="fokus__liste fokus__inhalt" onFocus={fokusRein} role="group" aria-label={`Projekt ${p.name}`}>
        {/* D1k: Arbeitsteil (Eingabe, erste wartende Frage bzw. Ticket, Unterwegs) ersetzt den Hinweis auf wartende Fragen */}
        <ProjektArbeit slug={p.slug} mitAuftrag={breit} />
        <Suspense fallback={<p className="fokus__leer">Lädt …</p>}>
          <Abschnitte k={k} p={p} dichter idSuffix={ABSCHNITT_SUFFIX.fokus} sat={{ objs: punkte, sel: fokusSel, onHover: setOrbitHover, onSel: setFokusSel }} />
        </Suspense>
        <a className="fokus__seite" href={href('projekte', p.slug)}>Projektseite öffnen<Icon name="chev" size={16} /></a>
      </div>
    </section>
  );
}
