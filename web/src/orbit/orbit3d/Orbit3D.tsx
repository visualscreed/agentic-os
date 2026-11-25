// Orbit in 3D: React-Hülle um die Szene (nachgeladener Chunk). Echte Schaltflächen (Projekte, HQ) liegen als DOM über dem Canvas,
// damit Tastatur, Screenreader und Fokus wie in der 2D-Fassung funktionieren; die Szene liefert nur die Bildschirmpositionen.
// Alles kommt über die Props der Schnittstelle (docs/orbit-schnittstelle.md); die Szene selbst kennt weder React noch die App.
// D1j: HQ in der Mitte mit der Zeile „HQ warten auf dich“ unter den Ringen, Projekte als Glaskugeln auf festen Plätzen (Szene: scene.ts).
// Etiketten nach Dichte (voll, kompakt, nur Marke; SPEC 3.3, J6), Zahl-Abzeichen nie doppelt zur Zeile (H1), Lichtpunkte für Neues (J7).
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useApp } from '../../app/AppContext';
import type { ProjektLage } from '../../api/typen';
import { FAECHER_MAX_PROJEKT, fokusObjekteProjekt, punkteFuerStufe, uebersichtMax, uebersichtProjekt, type ProjektObj } from '../../data/orbit-projekte';
import { abzeichenSichtbar, dichte, imUhrzeigersinn, IN_ARBEIT, segmentText, kurzName, laufSatz, laufSr, nurMarke, projektTippen, projVariablen, zeile } from '../../data/projekte';
import { LaufZeichen } from '../../components/Lauf';
import { useKern } from '../../data/Daten';
import { urheberVon } from '../../config/identitaeten';
import { ProjektMark } from '../../components/ProjektMark';
import { PlusKnopf } from '../../components/arbeiten/Auftrag';
import { abzeichenAusweichen } from './abzeichen';
import { useSchreiben } from '../../components/arbeiten/basis';
import { Zaehler } from '../Stage';
import type { OrbitProps } from '../schnittstelle';
import { OrbitScene, type LabelPos, type SceneProjekt, type Tier, type Tokens } from './scene';
import { OrbitMini } from './OrbitMini';
import { kapselKasten, kastenMitLage, ordneEtiketten, platziere, wunschOben, type Hindernis, type Kasten, type Lage, type Mass, type Rechteck } from '../etiketten';

/** Freier Bereich der Bühne am Handy (Koordinaten der Bühne): unter der Kopfzeile, über dem Griff; darunter liegen Suche und Navigation.
 *  Gelesen werden Lage-Werte des Layouts (nicht getBoundingClientRect): sie stimmen auch, während Leisten ein- und ausfahren. */
function messeFrei(h: HTMLElement): Rechteck | null {
  if (window.innerWidth >= 900) return null;
  const b = h.closest('.buehne'); if (!b) return null;
  const kopf = b.querySelector<HTMLElement>('.kopf'), griff = b.querySelector<HTMLElement>('.griff');
  const unten = griff ? parseFloat(getComputedStyle(griff).bottom) + griff.offsetHeight + 4 : NaN;
  return { l: 0, t: kopf ? kopf.offsetTop + kopf.offsetHeight + 6 : 74, r: h.clientWidth, b: h.clientHeight - (Number.isFinite(unten) ? unten : 206) };
}

/** Prüfschalter, nur im Belege-Build (ORBIT_PRUEF=1, siehe vite.config.ts) und im Entwicklungsserver; im ausgelieferten Paket fällt der Zweig weg.
 *  ?tier=hoch|mittel|niedrig legt die Stufe fest, ?adapt=0 schaltet die Automatik ab; window.__orbit gibt der Aufnahme Zugang zur Szene. */
const PRUEF = __ORBIT_PRUEF__ || import.meta.env.DEV;
function pruefung(): { tier: Tier | null; adaptiv: boolean } {
  if (!PRUEF) return { tier: null, adaptiv: true };
  const q = new URL(location.href).searchParams; const t = q.get('tier');
  return { tier: t === 'hoch' || t === 'mittel' || t === 'niedrig' ? t : null, adaptiv: q.get('adapt') !== '0' };
}

const cssv = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
/** Farben der Zustände und Arten: aus den CSS-Tokens (eine Quelle für DOM und Szene) */
function readTokens(stimmung: 'dunkel' | 'hell'): Tokens {
  const k = (n: string) => cssv('--k-' + n);
  return { wartet: cssv('--s-wartet'), arbeitet: cssv('--s-arbeitet'), fehler: cssv('--s-fehler'), bereit: cssv('--s-bereit'), still: cssv('--s-still'), ink: cssv('--ink'), dunkel: stimmung !== 'hell',
    kinds: { entwurf: k('entwurf'), pdf: k('pdf'), bild: k('bild'), bericht: k('bericht'), commit: k('commit'), skill: k('skill') } };
}

/** Punkte je Gerätestufe: so viel vom Rang des Servers wird gezeichnet (einziger Ort dieser Zahlen in der Oberfläche) */
const BUDGET: Record<Tier, number> = { hoch: 60, mittel: 48, niedrig: 24 };
/** Überdeckungen der Etiketten höchstens so oft neu rechnen (liest Maße aus dem DOM) */
const UEBERDECKUNG_MS = 240;
/** Inhalt der Fokus-Ebene (Projekte-Chunk) so lange nach dem Start der Szene vorab laden: kein „Lädt …“ beim ersten Antippen (SPEC 7) */
const VORLADEN_MS = 1500;
/** Bildrand eines Rechtecks, bezogen auf die Bühne */
const relativ = (b: DOMRect, h: DOMRect): Rechteck => ({ l: b.left - h.left, t: b.top - h.top, r: b.right - h.left, b: b.bottom - h.top });
/** Desktop: Flächen der Hülle über der Bühne, unter die kein Etikett geraten soll (Navigation, Suche, Kopf, Kapseln, offene Ebenen, Mini-Karte) */
const HUELLE = '.nav, .topbar__search, .kopf__titel, .mood, .topbar .sysbtn, .kopf .sysbtn, .hdl, .panel-projekte, .panel-next, .fokus, .omini, .zurueck';
/** So weit darf eine Kapsel seitlich ausrücken, wenn beide Seiten ihres Körpers belegt sind (Pixel; am Handy nur im freien Bereich) */
const AUSRUECKEN_MAX = { desktop: 120, handy: 70 } as const;
/** Desktop: bis zu so vielen Projekten tragen die Etiketten Unschärfe (Budget 13 Flächen mit backdrop-filter, gezählt in docs/belege/hq-mitte) */
const KAPSELN_GLAS_MAX = 5;
const huelle = (hb: DOMRect): Rechteck[] => [...document.querySelectorAll<HTMLElement>(HUELLE)].filter((e) => { if (!e.getClientRects().length) return false; const c = getComputedStyle(e); return c.visibility !== 'hidden' && c.display !== 'none' && Number(c.opacity) > .05; }).map((e) => relativ(e.getBoundingClientRect(), hb));

interface Props extends OrbitProps {
  /** Szene-Objekte (aus daten.objekte, mit „neu seit dem letzten Besuch“) */
  objs: ProjektObj[];
  /** Die Bühne ist ganz verdeckt (am Handy liegt das Blatt darüber): die Schleife steht so lange */
  verdeckt: boolean;
  tier: Tier; onReady: () => void; onFallback: (g: string) => void; onZuLangsam: (g: string) => void;
}

export default function Orbit3D({ daten, zustand, aktionen, objs, verdeckt, tier, onReady, onFallback, onZuLangsam }: Props) {
  const { palette } = useApp();
  const { darf } = useSchreiben();
  const hqIdt = urheberVon(useKern().agenten, 'hq'); // HQ-Kreisel in der Mitte und Farbe des HQ-Rings (Mandanten-Farbe, sonst Standard-Satz)
  const hqRef = useRef(hqIdt); hqRef.current = hqIdt;
  const lage = daten.projekte; const wartet = daten.wartet; const ueber = daten.ueberfaellig; const hqLauf = !!daten.hq.laeuft; const inArbeit = daten.inArbeit;
  const { fokusProjekt, auswahl: fokusSel, artFilter, treffer, hover, stimmung } = zustand;
  const { setzeFokusProjekt, setzeAuswahl, oeffneProjekt } = aktionen;
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sc = useRef<OrbitScene | null>(null);
  const tags = useRef(new Map<string, HTMLElement>());
  const mass = useRef(new Map<string, Mass>());   // Größe der Etikett-Kapseln (gemessen, nicht je Bild)
  const frei = useRef<Rechteck | null>(null);     // freier Bereich der Bühne am Handy
  const kollT = useRef(0);
  const abzT = useRef(0); // Takt für abzeichenAusweichen
  const lageD = useRef(new Map<string, Lage>()); // Seite und seitlicher Versatz je Etikett nach der Auflösung der Überdeckungen (ordneEtiketten)
  const [tierNow, setTierNow] = useState<Tier>(tier);
  const [hint, setHint] = useState(false);
  const ruhig = wartet === 0;
  const punkte = useMemo(() => punkteFuerStufe(objs, BUDGET[tierNow]), [objs, tierNow]);
  const objsRef = useRef(punkte); objsRef.current = punkte;
  const fokusRef = useRef(fokusProjekt); fokusRef.current = fokusProjekt;
  const selRef = useRef(fokusSel); selRef.current = fokusSel;
  const oeffneRef = useRef(aktionen.oeffne); oeffneRef.current = aktionen.oeffne;
  const stimmungRef = useRef(stimmung); stimmungRef.current = stimmung;
  const verdecktRef = useRef(verdeckt); verdecktRef.current = verdeckt;
  const sichtRef = useRef<() => void>(() => {});
  const cb = useRef({ onReady, onFallback, onZuLangsam }); cb.current = { onReady, onFallback, onZuLangsam };

  const sceneProjekte = useMemo<SceneProjekt[]>(() => lage.map((l) => ({ id: l.slug, zeichen: l.zeichen, zustand: l.zustand, offen: l.offen, ueber: l.ueberfaellig > 0, gedaempft: l.gedaempft, laeuft: !!l.laeuft, farbe: l.farbe, platz: { bahn: l.platz.bahn, winkel: l.platz.winkel } })), [lage]);
  const reihe = useMemo(() => imUhrzeigersinn(lage), [lage]); // Pfeiltasten: im Uhrzeigersinn wie im Bild

  // Punkte des Projekts im Fokus, neueste zuerst: Reihenfolge des Fächers (entspricht den Zeilen in der Fokus-Ebene)
  const fan = useMemo(() => fokusObjekteProjekt(punkte, fokusProjekt, artFilter, FAECHER_MAX_PROJEKT), [punkte, fokusProjekt, artFilter]);
  const fanRef = useRef<string[]>([]); fanRef.current = fan.map((x) => x.id);
  // Screenreader „Weitere N Objekte“: nur echte Punkte dieser Gerätestufe, die nicht im Fächer stehen (keine Sammelobjekte)
  const fanRest = fokusProjekt ? fokusObjekteProjekt(punkte, fokusProjekt, artFilter).length - fan.length : 0;
  const [breite, setBreite] = useState(() => window.innerWidth);
  useEffect(() => { const on = () => setBreite(window.innerWidth); window.addEventListener('resize', on); return () => window.removeEventListener('resize', on); }, []);
  const d = dichte(lage.length, breite); const handy = breite < 900;

  const applyInsets = useCallback(() => {
    const s = sc.current; if (!s) return;
    const desk = matchMedia('(min-width: 900px)').matches; const wide = matchMedia('(min-width: 1200px)').matches;
    if (desk) { const r = wide ? 400 : 372; s.setInsets({ l: 84, t: 92, r: 84, b: 112 }, { l: 64, t: 72, r, b: 100 }); } // Bühne ohne feste Spalten: Übersicht mittig, im Fokus Platz rechts für die Glas-Ebene
    else { // Handy: Übersicht zwischen Kopfzeile und Griff (gemessen), im Fokus liegt das Blatt mit der Liste im unteren Teil
      const hh = host.current?.clientHeight ?? window.innerHeight; const f = host.current ? messeFrei(host.current) : null;
      s.setInsets({ l: 0, t: Math.max(74, f ? f.t + 8 : 0), r: 0, b: f ? Math.max(120, hh - f.b + 8) : 206 }, { l: 0, t: 56, r: 0, b: Math.round(hh * .47) });
    }
    frei.current = host.current && !desk ? messeFrei(host.current) : null;
  }, []);

  // ---- Szene anlegen ----
  useEffect(() => {
    const h = host.current, c = canvas.current; if (!h || !c) return;
    let dead = false; let io: IntersectionObserver | null = null; let scene: OrbitScene | null = null; let hintT = 0; let ladeT = 0;
    const inView = { current: true };
    // Pausieren: Tab im Hintergrund, Bühne nicht im Bild oder ganz verdeckt (Blatt darüber) → die Schleife steht
    const vis = () => { if (!scene) return; if (document.hidden || !inView.current || verdecktRef.current) scene.stop(); else scene.start(); };
    sichtRef.current = vis;
    const lbl = (l: LabelPos[]) => {
      const core = l.find((q) => q.id === 'core'); const mobil = window.innerWidth < 900; const fok = fokusRef.current;
      const W = h.clientWidth, H = h.clientHeight;
      const basis: Kasten[] = []; const gegen = new Map<string, Kasten>(); // Kästen der Etiketten auf ihrer Seite und auf der Gegenseite (für die Überdeckungen)
      for (const p of l) {
        const el = tags.current.get(p.id); if (!el) continue;
        const projekt = p.id !== 'core' && !p.id.startsWith('sat:');
        // Handy im Fokus: Etiketten der Nachbarn nicht unter die Schaltfläche „Orbit“ (oben links) und die Mini-Karte (oben rechts) schieben lassen
        const ty = fok && p.id !== fok && projekt && mobil ? Math.max(p.y, 112) : p.y;
        el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
        el.style.zIndex = String(Math.round((1 - p.z) * 1000));
        if (p.k !== undefined) el.style.opacity = String(Math.min(1, Math.max(0, (p.k - .3) / .5)));
        if (p.r > 0) { const old = Number(el.dataset.r || 0); if (Math.abs(old - p.r) > .6) { el.dataset.r = String(p.r); el.style.setProperty('--r', p.r.toFixed(1) + 'px'); } }
        if (!projekt || !core) continue;
        const r = Number(el.dataset.r) || p.r;
        // Seite: über dem Körper, wenn er über dem Kern steht oder unten kein Platz ist (Dock, Griff). Handy im Fokus: Etiketten, die oben unter
        // „Orbit“ oder die Mini-Karte geraten würden, stehen unter dem Punkt.
        let up = ty === p.y && wunschOben({ x: p.x, y: p.y, r }, core.y, H, !mobil) && !(fok && mobil && p.y - p.r - 46 < 104);
        const m = mass.current.get(p.id); const f = frei.current;
        if (mobil && !fok && f && m) {
          // Handy, Übersicht: Etikett im freien Bereich halten (nie unter Kopfzeile, Griff, Suche, Navigation), notfalls auf der anderen Seite des Körpers.
          // Überdeckt es ein anderes Etikett, wechselt es auf eine Gegenseite, die platziere ebenfalls im freien Bereich hält, oder rückt seitlich aus (ordneEtiketten, Rahmen = freier Bereich).
          const q = { x: p.x, y: ty, r };
          const lage = platziere(q, m, f, up, el.dataset.pl ? el.dataset.pl === '1' : undefined); el.dataset.pl = lage.oben ? '1' : '0';
          const andere = platziere(q, m, f, !lage.oben);
          basis.push({ id: p.id, ...kastenMitLage(q, m, lage), z: p.z });
          if (andere.oben !== lage.oben) gegen.set(p.id, { id: p.id, ...kastenMitLage(q, m, andere), z: p.z });
          const v = lageD.current.get(p.id);
          const wahl = andere.oben !== lage.oben && v?.seite ? andere : lage;
          up = wahl.oben;
          const sx = (wahl.sx + (v?.dx ?? 0)).toFixed(1) + 'px', sy = wahl.sy.toFixed(1) + 'px';
          if (el.dataset.sxv !== sx) { el.dataset.sxv = sx; el.style.setProperty('--sx', sx); el.dataset.sx = wahl.sx ? '1' : ''; }
          if (el.dataset.syv !== sy) { el.dataset.syv = sy; el.style.setProperty('--sy', sy); }
        } else {
          if (el.dataset.syv) { delete el.dataset.syv; delete el.dataset.sxv; delete el.dataset.pl; el.style.removeProperty('--sy'); }
          // seitlich ganz im Bild, Rand nach der echten Breite des Etiketts
          const halb = Math.max(30, (m?.w ?? 132) / 2 + 6); const sh = Math.min(Math.max(p.x, halb), W - halb) - p.x;
          let dx = 0;
          if (!mobil && m && p.id !== fok) { // das Etikett im Fokus zeigt keine Kapsel
            // Kästen aus den gemessenen Maßen der Kapsel (ResizeObserver) und der Lage-Regel aus orbit3d.css (kapselKasten; im Browser nachgemessen: 0 px Abweichung)
            const q = { x: p.x + sh, y: p.y, r };
            basis.push({ id: p.id, ...kapselKasten(q, m, up), z: p.z }); gegen.set(p.id, { id: p.id, ...kapselKasten(q, m, !up), z: p.z });
            const v = lageD.current.get(p.id); if (v) { if (v.seite) up = !up; dx = v.dx; }
          }
          const sx = sh + dx;
          if (Math.abs(sx) > .5 || el.dataset.sx) { el.style.setProperty('--sx', sx.toFixed(1) + 'px'); el.dataset.sx = sx ? '1' : ''; }
        }
        if (el.dataset.up !== (up ? '1' : '0')) { el.dataset.up = up ? '1' : '0'; el.classList.toggle('o3tag--up', up); }
      }
      // Überdeckungen auflösen (in der Übersicht, am Desktop auch im Fokus). Hindernisse: die HQ-Zeile (nur in der Übersicht sichtbar) und die
      // sichtbaren Zahl-Abzeichen. Am Handy im Fokus bleibt es bei der festen Regel oben (keine Kästen).
      const jetzt = performance.now();
      // 0.5.0 (Design-Review 1): Ein Zahl-Abzeichen, das auf der HQ-Kapsel läge, wechselt auf die linke Seite des Körpers (nur wenn es dort
      // frei ist). Eigener Takt, weil es auch ohne Etiketten-Kästen gilt (Dichte „nur Marke“); vor der Etiketten-Regel, die Abzeichen als Hindernis liest.
      if (jetzt - abzT.current > UEBERDECKUNG_MS) {
        abzT.current = jetzt; const hqK = tags.current.get('core')?.querySelector('.o3hq');
        abzeichenAusweichen(h, hqK && !fok ? hqK.getBoundingClientRect() : null);
      }
      if (!core || !basis.length) { if (lageD.current.size) lageD.current = new Map(); }
      else if (jetzt - kollT.current > UEBERDECKUNG_MS) {
        kollT.current = jetzt; const hb = h.getBoundingClientRect(); const fest: Hindernis[] = [];
        const hq = tags.current.get('core')?.querySelector('.o3hq'); if (hq && !fok) fest.push(relativ(hq.getBoundingClientRect(), hb));
        h.querySelectorAll<HTMLElement>('.o3tag--projekt .o3tag__badge').forEach((b) => { fest.push({ ...relativ(b.getBoundingClientRect(), hb), id: b.closest<HTMLElement>('.o3tag')?.dataset.id }); });
        // Handy: Rahmen = freier Bereich (Kopfzeile, Griff, Suche und Navigation liegen außerhalb); Desktop: ganze Bühne, die Hülle als Hindernis
        if (mobil) lageD.current = ordneEtiketten(basis, gegen, fest, frei.current ?? { l: 0, t: 0, r: W, b: H }, AUSRUECKEN_MAX.handy);
        else { // Desktop mit 2 px Luft je Seite (Rundung zwischen Regel und Layout; sonst berühren sich Kapseln um einen Pixel)
          const luft = (k: Kasten): Kasten => ({ ...k, l: k.l - 2, t: k.t - 2, r: k.r + 2, b: k.b + 2 });
          lageD.current = ordneEtiketten(basis.map(luft), new Map([...gegen].map(([id, k]) => [id, luft(k)])), [...fest, ...huelle(hb)], { l: -2, t: -2, r: W + 2, b: H + 2 }, AUSRUECKEN_MAX.desktop);
        }
      }
    };
    (async () => {
      try { await document.fonts.load('500 70px "Geist Variable"'); } catch { /* Schrift fehlt: Buchstabe im Ersatz */ }
      if (dead) return;
      const pruef = pruefung();
      try {
        scene = new OrbitScene(c, h, readTokens(stimmungRef.current), {
          tier: pruef.tier ?? tier, adaptiv: pruef.adaptiv, debug: false,
          onLabels: lbl,
          // Nach dem Abbau meldet die Szene noch den (selbst ausgelösten) Kontextverlust: der zählt nicht, sonst überschriebe er den echten Grund
          onFallback: (g) => { if (dead) return; if (/kontext/i.test(g)) cb.current.onFallback(g); else cb.current.onZuLangsam(g); },
          onStufe: (i) => { h.dataset.stufe = String(i); }, // Stufe der Qualitätsregelung (0 = voll), für Diagnose und Prüfung
          onReady: () => {
            cb.current.onReady(); setHint(true); hintT = window.setTimeout(() => setHint(false), 6000);
            ladeT = window.setTimeout(() => { void import('../../views/Projekte'); }, VORLADEN_MS); // Inhalt der Fokus-Ebene vorab laden
          },
          hq: hqRef.current,
        });
      } catch { cb.current.onFallback('Szene nicht startbar'); return; }
      sc.current = scene;
      h.dataset.stufe = String(scene.qualitaet().stufe);
      if (pruef.tier) setTierNow(pruef.tier);
      scene.setData(sceneProjekte, objsRef.current, { wartet, ueber, hqLauf });
      applyInsets();
      if (fokusRef.current) scene.setFocus(fokusRef.current, fanRef.current);
      vis();
      if (PRUEF) (window as unknown as { __orbit: unknown }).__orbit = scene; // Prüfzugang: nie im ausgelieferten Paket
      io = new IntersectionObserver(([en]) => { inView.current = en.isIntersecting; vis(); }, { threshold: 0 });
      io.observe(h);
      document.addEventListener('visibilitychange', vis);
    })();
    const mq = [matchMedia('(min-width: 900px)'), matchMedia('(min-width: 1200px)')]; const onMq = () => applyInsets(); mq.forEach((q) => q.addEventListener('change', onMq));
    // Größe der Bühne geändert (Drehen, Fenster): freien Bereich und Bildausschnitt neu bestimmen
    const ro = new ResizeObserver(() => applyInsets()); ro.observe(h);
    return () => { dead = true; ro.disconnect(); window.clearTimeout(hintT); window.clearTimeout(ladeT); io?.disconnect(); document.removeEventListener('visibilitychange', vis); mq.forEach((q) => q.removeEventListener('change', onMq)); scene?.dispose(); sc.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Größe der Etikett-Kapseln merken (ändert sich mit Name, Zustand, Zähler): die Platzierung rechnet damit, ohne je Bild zu messen ----
  const agentIds = lage.map((l) => l.slug).join(' ');
  useEffect(() => {
    const h = host.current; if (!h) return;
    const ro = new ResizeObserver((es) => { for (const e of es) { const q = e.target as HTMLElement; const id = q.closest<HTMLElement>('.o3tag')?.dataset.id; if (id) mass.current.set(id, { w: q.offsetWidth, h: q.offsetHeight }); } sc.current?.kick(.2); });
    h.querySelectorAll('.o3tag__pill').forEach((q) => ro.observe(q));
    return () => ro.disconnect();
  }, [agentIds]);

  // ---- Daten, Stimmung, Filter, Treffer, Fokus ----
  useEffect(() => { sc.current?.setData(sceneProjekte, punkte, { wartet, ueber, hqLauf }); }, [sceneProjekte, punkte, wartet, ueber, hqLauf]);
  useEffect(() => { const id = requestAnimationFrame(() => sc.current?.applyTokens(readTokens(stimmung))); return () => cancelAnimationFrame(id); }, [stimmung]);
  useEffect(() => { sc.current?.setKinds(artFilter ? new Set(artFilter) : null); }, [artFilter]);
  useEffect(() => { sc.current?.setHighlight(treffer ? new Set(treffer) : null); }, [treffer]);
  useEffect(() => { sc.current?.hoverSet(hover); }, [hover]);
  useEffect(() => { sc.current?.setFocus(fokusProjekt, fan.map((o) => o.id)); }, [fokusProjekt, fan]);
  useEffect(() => { sc.current?.select(fokusSel); }, [fokusSel]);
  useEffect(() => { sichtRef.current(); }, [verdeckt]);
  useEffect(() => { // Tastatur: Esc zurück, Pfeile wechseln das Projekt (im Uhrzeigersinn). Ruht, solange die Suche offen ist.
    const on = (e: KeyboardEvent) => {
      if (!fokusRef.current || palette || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null; if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (e.key === 'Escape') { if (selRef.current) setzeAuswahl(null); else setzeFokusProjekt(null); }
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const i = reihe.findIndex((l) => l.slug === fokusRef.current); if (i < 0) return; const j = (i + (e.key === 'ArrowRight' ? 1 : -1) + reihe.length) % reihe.length; setzeAuswahl(null); setzeFokusProjekt(reihe[j].slug); }
    };
    window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on);
  }, [reihe, palette, setzeFokusProjekt, setzeAuswahl]);

  // ---- Zeiger: Drehen mit Trägheit, Tippen, Mausrad ----
  const st = useRef<{ x: number; y: number; lx: number; ly: number; lt: number; drag: boolean; id: number; touch: boolean } | null>(null);
  const rel = (e: React.PointerEvent | React.MouseEvent) => { const r = host.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height }; };
  const interactive = (e: React.PointerEvent) => !!(e.target as HTMLElement).closest('button, a');
  const tap = (x: number, y: number, touch: boolean) => {
    const id = sc.current?.pick(x, y, touch ? 34 : 20) ?? null;
    const o = id ? objsRef.current.find((q) => q.id === id) ?? null : null;
    if (o && o.gruppe === 'hq') { oeffneRef.current(o); return; } // HQ-Ring: ein Punkt öffnet direkt (kein Fächer, kein Fokus)
    if (o) { if (fokusRef.current !== o.gruppe) { setzeFokusProjekt(o.gruppe); setzeAuswahl(o.id); } else if (selRef.current === o.id) oeffneRef.current(o); else setzeAuswahl(o.id); return; }
    if (fokusRef.current) { if (selRef.current) setzeAuswahl(null); else setzeFokusProjekt(null); }
  };
  const onDown = (e: React.PointerEvent) => { if (interactive(e)) return; const p = rel(e); st.current = { x: p.x, y: p.y, lx: p.x, ly: p.y, lt: e.timeStamp, drag: false, id: e.pointerId, touch: e.pointerType !== 'mouse' }; };
  const onMove = (e: React.PointerEvent) => {
    const p = rel(e);
    if (e.pointerType === 'mouse' && !st.current) { if (!(e.target as HTMLElement).closest('button, a')) { sc.current?.pointer((p.x / p.w - .5) * 2, (p.y / p.h - .5) * 2, !fokusRef.current); const id = sc.current?.pick(p.x, p.y, 20) ?? null; sc.current?.hoverSet(id); host.current!.style.cursor = id ? 'pointer' : 'grab'; } }
    const s = st.current; if (!s) return;
    const dx = p.x - s.x, dy = p.y - s.y;
    if (!s.drag && s.touch && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.3) { s.drag = true; try { host.current!.setPointerCapture(e.pointerId); } catch { /* egal */ } setHint(false); }
    if (!s.touch && !s.drag && Math.hypot(dx, dy) > 6) { s.drag = true; try { host.current!.setPointerCapture(e.pointerId); } catch { /* egal */ } }
    if (s.drag) { const dt = Math.max(.008, (e.timeStamp - s.lt) / 1000); sc.current?.drag(p.x - s.lx, s.touch ? 0 : p.y - s.ly, dt); s.lx = p.x; s.ly = p.y; s.lt = e.timeStamp; host.current!.classList.add('is-drag'); }
  };
  const onUp = (e: React.PointerEvent) => { const s = st.current; st.current = null; host.current?.classList.remove('is-drag'); if (!s) return; if (!s.drag) { const p = rel(e); tap(p.x, p.y, s.touch); } else { sc.current?.dragEnd(); try { host.current!.releasePointerCapture(s.id); } catch { /* egal */ } } };
  const onLeave = (e: React.PointerEvent) => { if (e.pointerType === 'mouse') { sc.current?.pointer(0, 0, false); sc.current?.hoverSet(null); } };
  const onWheel = (e: React.WheelEvent) => { if (!fokusRef.current) sc.current?.wheel(e.deltaY); };
  const setTag = (id: string) => (el: HTMLElement | null) => { if (el) tags.current.set(id, el); else tags.current.delete(id); };

  // Erstes Tippen: Kamera fliegt zum Projekt; zweites Tippen auf das Projekt im Fokus öffnet am Handy sein Blatt, am Desktop bleibt die Fokus-Ebene
  const projektClick = (e: React.MouseEvent, slug: string) => {
    if (e.detail > 0) { const p = rel(e); if (!fokusRef.current && sc.current?.pick(p.x, p.y, 22)) { tap(p.x, p.y, true); return; } }
    const was = projektTippen(fokusRef.current, slug, window.innerWidth < 900);
    if (was === 'fokus') { setzeAuswahl(null); setzeFokusProjekt(slug); } else if (was === 'blatt') oeffneProjekt(slug);
  };
  // Screenreader: voller Name, Lage, Neues und was das Tippen tut (die sichtbare Kapsel ist aria-hidden, bei „nur Marke“ ohne Text)
  const sprich = (l: ProjektLage, gesamt: number) => {
    const status = l.gedaempft ? (l.status === 'pausiert' ? 'Pausiert. ' : 'Abgeschlossen. ') : '';
    const offen = l.offen ? `${l.offen} offen${l.ueberfaellig ? `, ${l.ueberfaellig} überfällig` : ''}` : 'nichts offen';
    const tun = fokusProjekt !== l.slug ? 'Fliegt zu diesem Projekt' : handy ? 'Projekt öffnen' : 'Im Fokus, Inhalt in der Ebene';
    return `${l.name}. ${status}${offen}.${laufSr(l, false)}${l.neu ? ` ${l.neu} neu seit deinem letzten Besuch.` : ''}${gesamt ? ` ${gesamt} Objekte im Orbit.` : ''} ${tun}`;
  };
  const nMax = uebersichtMax(lage.length);
  return (
    <div className={`o3${lage.length > 10 ? ' o3--viele' : ''}${lage.length > KAPSELN_GLAS_MAX ? ' o3--kapseln-dicht' : ''}${ueber ? ' o3--dringend' : ''}${ruhig ? ' o3--ruhig' : ''}${fokusProjekt ? ' is-focus' : ''}`} data-dichte={d} data-menge={lage.length} ref={host} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { st.current = null; host.current?.classList.remove('is-drag'); }} onPointerLeave={onLeave} onWheel={onWheel} data-tier={tierNow}>
      <canvas ref={canvas} className="o3__canvas" aria-hidden="true" />
      <div className="o3__layer" role="group" aria-label="HQ und Projekte, Lage auf einen Blick">
        {/* D1k (SPEC 4.1): HQ als Gruppe (Tag 'core'): Perle mit Zahl (öffnet „Als Nächstes“) und darunter die geteilte Kapsel
            „HQ warten auf dich │ ⊕“. Der linke Teil wirkt wie die Perle (für Screenreader doppelt, daher verborgen), „⊕“ öffnet die
            Eingabe „Aufgabe an HQ“ (nur auf der schreibenden Instanz). Die Kapsel ist Hindernis für die Etiketten. */}
        <div ref={setTag('core')} className="o3core-w">
          <button type="button" className={`o3core o3core--hq${ruhig ? ' o3core--ruhig' : ''}`} onClick={aktionen.oeffneInbox} tabIndex={fokusProjekt ? -1 : 0}>
            <span className="o3core__num">{ruhig ? <svg viewBox="0 0 24 24" width="40" height="40" className="ic" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> : <Zaehler ziel={wartet} />}</span>
            <span className="sr-only"> HQ {ruhig ? 'alles ruhig' : wartet === 1 ? 'wartet auf dich' : 'warten auf dich'}{ueber ? `, ${ueber} überfällig` : ''}{hqLauf ? `. HQ arbeitet gerade${daten.hq.laeufe?.length ? ': ' + laufSatz(true, daten.hq.laeufe).replace(/^In Arbeit:\s*/, '').replace(/\.$/, '') : ''}` : ''}{inArbeit ? `. ${inArbeit} ${IN_ARBEIT}` : ''}. HQ: Inbox zeigen</span>
          </button>
          {/* D1l: hinter der Zeile „· N in Arbeit“ (Cyan-Zeichen, Text --ink-2). Bei Offenem bleibt die Zahl Hauptsignal: am Handy entfällt das Segment
              dann (CSS .o3hq__lauf--neben), am Desktop steht es leiser. Das HQ selbst trägt den Lauf-Ring in der Szene (scene.ts). */}
          <span className={`o3hq${darf ? ' o3hq--plus' : ''}`}>
            <span className="o3core__label o3hq__l" aria-hidden="true" onClick={aktionen.oeffneInbox}><b className="o3core__hq">HQ</b>{ruhig ? 'alles ruhig' : wartet === 1 ? 'wartet auf dich' : 'warten auf dich'}{ueber > 0 && <span className="o3core__over">{ueber === 1 ? '1 überfällig' : `${ueber} überfällig`}</span>}{inArbeit > 0 && <span className={`o3hq__lauf${ruhig ? '' : ' o3hq__lauf--neben'}`}><LaufZeichen />{segmentText(inArbeit, lage.length)}</span>}</span>
            <PlusKnopf art="hq" className="o3hq__plus" tabIndex={fokusProjekt ? -1 : 0} />
          </span>
        </div>
        {lage.map((l) => { const u = uebersichtProjekt(punkte, l.slug, nMax); const nm = nurMarke(l, lage.length, d, fokusProjekt); return (
          <button key={l.slug} ref={setTag(l.slug)} type="button" style={projVariablen(l) as CSSProperties} className={`o3tag o3tag--projekt orb--${l.zustand}${l.ueberfaellig ? ' orb--ueber' : ''}${l.gedaempft ? ' o3tag--ged' : ''}${l.laeuft ? ' o3tag--laeuft' : ''}${nm ? ' o3tag--z' : ''}${fokusProjekt === l.slug ? ' is-on' : ''}${fokusProjekt && fokusProjekt !== l.slug ? ' is-dim' : ''}`} data-id={l.slug} data-bahn={l.platz.bahn} onClick={(e) => projektClick(e, l.slug)} aria-pressed={fokusProjekt === l.slug}>
            <span className="o3tag__hit" aria-hidden="true">{abzeichenSichtbar(l, d, nm) && <span className="o3tag__badge">{l.offen}</span>}</span>
            <span className="o3tag__pill" aria-hidden="true"><ProjektMark l={l} size={l.platz.bahn > 0 ? 22 : 26} className="o3tag__mark" /><span className="o3tag__txt"><span className="o3tag__name">{kurzName(l.name)}</span><span className="o3tag__state">{zeile(l)}</span></span>{l.neu > 0 && <span className="o3tag__neu">{Array.from({ length: Math.min(3, l.neu) }, (_, i) => <i key={i} />)}{l.neu > 3 && <b>+{l.neu - 3}</b>}</span>}</span>
            <span className="sr-only">{sprich(l, u.gesamt)}</span>
          </button>); })}
        {fokusProjekt && fanRest > 0 && <span className="sr-only">Weitere {fanRest} Objekte stehen in der Liste Im Orbit.</span>}
      </div>
      {fokusProjekt && <OrbitMini lage={lage} aktiv={fokusProjekt} onPick={(slug) => { setzeAuswahl(null); setzeFokusProjekt(slug); }} onBack={() => { setzeAuswahl(null); setzeFokusProjekt(null); }} />}
      {hint && !fokusProjekt && <p className="o3__hint" aria-hidden="true">{matchMedia('(pointer: coarse)').matches ? 'Projekt antippen · Kamera fliegt hin' : 'Projekt anklicken: Kamera fliegt hin · Ziehen dreht'}</p>}
    </div>
  );
}
