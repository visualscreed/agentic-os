// Globale Suche „nach allem“. Handy: Blatt unten im Daumenbereich, Desktop: Feld oben, ⌘K oder „/“.
// Die Treffer kommen vom Server (Index über Inbox, Projekte, Artefakte, Skills, Commits). Das Gedächtnis ist ein eigener,
// enger Aufruf (nur wenn eingeschaltet, ab 3 Zeichen, verzögert), dessen Sperrliste der Server durchsetzt.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useApp } from '../app/AppContext';
import { useKern } from '../data/Daten';
import { projektName, wartet } from '../data/ableitungen';
import { api, ApiFehler, istAbbruch } from '../api/client';
import type { Gruppe, SuchAntwort, Treffer } from '../api/typen';
import { Icon } from './Icon';
import { DATEI_ICON } from './ui';
import { NAV } from './Chrome';
import { go, href } from '../lib/router';

type Chip = 'alle' | Gruppe;
const LABEL: Record<Chip, string> = { alle: 'Alles', inbox: 'Inbox', projekte: 'Projekte', artefakte: 'Artefakte', skills: 'Skills', commits: 'Commits', gedaechtnis: 'Gedächtnis' };
const ZULETZT = 'cockpit-suche-zuletzt';
const leseZuletzt = (): string[] => { try { const v: unknown = JSON.parse(localStorage.getItem(ZULETZT) || '[]'); if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string').slice(0, 6); } catch { /* egal */ } return []; };
const merkeZuletzt = (q: string) => { const t = q.trim(); if (t.length < 2) return; try { localStorage.setItem(ZULETZT, JSON.stringify([t, ...leseZuletzt().filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, 6))); } catch { /* egal */ } };

const flach = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** Hebt die Suchwörter im Text hervor (ohne HTML: nur Text und <mark>). */
function Mark({ text, q }: { text: string; q: string }) {
  const toks = flach(q).split(/\s+/).filter((t) => t.length > 1);
  if (!toks.length) return <>{text}</>;
  const f = flach(text);
  if (f.length !== text.length) return <>{text}</>; // Zeichen mit anderer Länge nach dem Vereinfachen: lieber nicht markieren als falsch
  const teile: ReactNode[] = []; let i = 0; let n = 0;
  while (i < text.length) {
    let naechst = -1; let len = 0;
    for (const t of toks) { const p = f.indexOf(t, i); if (p !== -1 && (naechst === -1 || p < naechst)) { naechst = p; len = t.length; } }
    if (naechst === -1) { teile.push(text.slice(i)); break; }
    if (naechst > i) teile.push(text.slice(i, naechst));
    teile.push(<mark key={n++}>{text.slice(naechst, naechst + len)}</mark>);
    i = naechst + len;
  }
  return <>{teile}</>;
}

function iconFuer(t: Treffer): string {
  if (t.gruppe === 'inbox') return t.art === 'freigabe' ? 'seal' : t.art === 'info' ? 'info' : 'msg';
  if (t.gruppe === 'projekte') return 'folder';
  if (t.gruppe === 'artefakte') return DATEI_ICON[t.art ?? ''] || 'file';
  if (t.gruppe === 'skills') return t.art === 'agent' ? 'agent' : 'skill';
  if (t.gruppe === 'commits') return 'commit';
  return 'brain';
}

interface Zeile { id: string; waehle: () => void; treffer?: Treffer; inhalt: ReactNode; klasse?: string }
interface Abschnitt { key: string; kopf: ReactNode; zeilen: Zeile[]; nach?: ReactNode }
type Mem = { st: 'leer' | 'laedt' | 'ok' | 'fehler' | 'pause' | 'zuviel'; items: Treffer[] };

export default function Suche({ onClose }: { onClose: () => void }) {
  const k = useKern();
  const { setTheme, setOrbitHits, zeigeImOrbit } = useApp();
  const [q, setQ] = useState('');
  const [chip, setChip] = useState<Chip>('alle');
  const [aktiv, setAktiv] = useState(0);
  const [zuletzt, setZuletzt] = useState<string[]>(leseZuletzt);
  const [alle, setAlle] = useState<SuchAntwort | null>(null);
  const [gruppe, setGruppe] = useState<SuchAntwort | null>(null);
  const [sucht, setSucht] = useState(false);
  const [fehler, setFehler] = useState(false);
  const [mem, setMem] = useState<Mem>({ st: 'leer', items: [] });
  const [nochmal, setNochmal] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const t = q.trim();
  const hatQ = t.length > 0;
  const mitGedaechtnis = k.system.gedaechtnis;

  // ---- Index-Suche (Server), kurz verzögert; ältere Anfragen werden abgebrochen ----
  useEffect(() => {
    if (!hatQ) { setAlle(null); setGruppe(null); setSucht(false); setFehler(false); return; }
    const ac = new AbortController(); setSucht(true);
    const id = setTimeout(() => {
      const eng = chip !== 'alle' && chip !== 'gedaechtnis';
      Promise.all([api.suche(t, 'alle', 4, ac.signal), eng ? api.suche(t, chip, 14, ac.signal) : Promise.resolve(null)])
        .then(([a, g]) => { setAlle(a); setGruppe(g); setFehler(false); setSucht(false); })
        .catch((e: unknown) => { if (istAbbruch(e)) return; setFehler(true); setSucht(false); });
    }, 140);
    return () => { clearTimeout(id); ac.abort(); };
  }, [t, chip, hatQ]);

  // ---- Gedächtnis: eigener Aufruf, nur eingeschaltet, ab 3 Zeichen, erst nach einer Tipp-Pause ----
  useEffect(() => {
    if (!mitGedaechtnis || t.length < 3 || (chip !== 'alle' && chip !== 'gedaechtnis')) { setMem({ st: 'leer', items: [] }); return; }
    setMem((m) => ({ st: 'laedt', items: m.items }));
    const ac = new AbortController();
    const id = setTimeout(() => {
      api.gedaechtnis(t, 8, ac.signal).then((r) => setMem({ st: 'ok', items: r.treffer }))
        .catch((e: unknown) => { if (istAbbruch(e)) return; const st = e instanceof ApiFehler && e.status === 503 ? 'pause' : e instanceof ApiFehler && e.status === 429 ? 'zuviel' : 'fehler'; setMem({ st, items: [] }); });
    }, 700);
    return () => { clearTimeout(id); ac.abort(); };
  }, [t, chip, mitGedaechtnis, nochmal]);

  // ---- Was im Orbit liegt (für „im Orbit zeigen“ und das Aufleuchten) ----
  // Projekte, die im Orbit stehen, und die Objekte, die an ihnen kreisen (Objekte im HQ-Ring führen zu keinem Projekt)
  const imOrbit = useMemo(() => {
    const slugs = new Set(k.orbit.projekte.map((p) => p.slug)); const s = new Set([...slugs].map((x) => 'projekt:' + x));
    for (const o of k.orbit.objekte) if (slugs.has(o.gruppe)) o.ids.forEach((i) => s.add(i));
    return s;
  }, [k]);
  const lokal = useMemo(() => (chip === 'gedaechtnis' ? [] : chip === 'alle' ? alle?.gruppen ?? [] : gruppe?.gruppen ?? []), [chip, alle, gruppe]);
  const memGezeigt = chip === 'gedaechtnis' ? mem.items : mem.items.slice(0, 3);
  const trefferIds = useMemo(() => { const ids = new Set<string>(); for (const g of lokal) for (const x of g.treffer) x.orbit_ids.forEach((i) => imOrbit.has(i) && ids.add(i)); for (const x of memGezeigt) x.orbit_ids.forEach((i) => imOrbit.has(i) && ids.add(i)); return [...ids]; }, [lokal, memGezeigt, imOrbit]);
  useEffect(() => { setOrbitHits(hatQ && trefferIds.length ? trefferIds : null); }, [hatQ, trefferIds, setOrbitHits]);
  useEffect(() => () => setOrbitHits(null), [setOrbitHits]);

  // ---- Fenster: Rest der Seite ruht, Escape schließt, Fokus kehrt zurück, am Handy bleibt das Blatt über der Tastatur ----
  useEffect(() => {
    const root = document.getElementById('root'); const vorher = document.activeElement as HTMLElement | null;
    root?.setAttribute('inert', ''); const html = document.documentElement; const sperre = matchMedia('(max-width: 899px)').matches; if (sperre) html.style.overflow = 'hidden';
    const vv = window.visualViewport;
    const kb = () => { if (vv) html.style.setProperty('--kb', Math.max(0, window.innerHeight - vv.height - vv.offsetTop) + 'px'); };
    kb(); vv?.addEventListener('resize', kb); vv?.addEventListener('scroll', kb);
    inputRef.current?.focus();
    return () => { vv?.removeEventListener('resize', kb); vv?.removeEventListener('scroll', kb); html.style.removeProperty('--kb'); root?.removeAttribute('inert'); if (sperre) html.style.overflow = ''; vorher?.focus?.(); };
  }, []);

  const schliesse = useCallback((dann?: () => void) => { onClose(); dann?.(); }, [onClose]);
  const oeffne = useCallback((x: Treffer) => { merkeZuletzt(q); schliesse(() => go(x.ziel)); }, [q, schliesse]);
  const zeige = useCallback((x: Treffer) => {
    const key = x.orbit_ids.find((i) => imOrbit.has(i)); if (!key) return;
    merkeZuletzt(q); const ids = trefferIds;
    schliesse(() => { go('/'); zeigeImOrbit(key); setTimeout(() => setOrbitHits(ids), 0); setTimeout(() => setOrbitHits(null), 4200); });
  }, [q, imOrbit, trefferIds, schliesse, zeigeImOrbit, setOrbitHits]);

  // ---- Befehle ----
  const befehle = useMemo(() => {
    const l: { id: string; label: string; icon: string; meta: string; fn: () => void; kw: string }[] = [];
    for (const n of NAV) l.push({ id: 'cmd:' + n.key, label: n.label, icon: n.icon, meta: 'Gehe zu', fn: () => go(n.ziel), kw: `gehe zu ${n.label}` });
    l.push({ id: 'cmd:system', label: 'System und Quellen', icon: 'pulse', meta: 'Gehe zu', fn: () => go(href('system')), kw: 'system quellen passkey abmelden' });
    l.push({ id: 'cmd:dunkel', label: 'Dunkle Ansicht', icon: 'moon', meta: 'Ansicht', fn: () => setTheme('dunkel'), kw: 'ansicht dunkel nacht deep space' });
    l.push({ id: 'cmd:hell', label: 'Helle Ansicht (bei Sonne)', icon: 'sun', meta: 'Ansicht', fn: () => setTheme('hell'), kw: 'ansicht hell sonne premium' });
    l.push({ id: 'cmd:geraet', label: 'Ansicht wie das Gerät', icon: 'layers', meta: 'Ansicht', fn: () => setTheme('system'), kw: 'ansicht system automatisch geraet' });
    for (const p of k.orbit.projekte) l.push({ id: 'cmd:projekt:' + p.slug, label: p.name, icon: 'folder', meta: 'Projekt · im Orbit zeigen', fn: () => { go('/'); zeigeImOrbit('projekt:' + p.slug); }, kw: `projekt orbit ${p.name} ${p.slug}` });
    return l;
  }, [setTheme, k.orbit.projekte, zeigeImOrbit]);
  const befehleTreffer = useMemo(() => { if (!hatQ) return befehle; const toks = flach(t).split(/\s+/).filter(Boolean); return befehle.filter((b) => { const s = flach(b.kw + ' ' + b.label); return toks.every((x) => s.includes(x)); }).slice(0, 4); }, [befehle, t, hatQ]);

  // ---- Abschnitte und flache Zeilenliste (für die Tastatur) ----
  const trefferZeile = (x: Treffer): Zeile => {
    const im = x.orbit_ids.some((i) => imOrbit.has(i));
    return { id: x.id, treffer: x, waehle: () => oeffne(x), inhalt: (
      <>
        <span className={`hit__ico hit__ico--${x.gruppe}`}><Icon name={iconFuer(x)} size={20} /></span>
        <span className="hit__body">
          <span className="hit__t"><Mark text={x.titel} q={q} /></span>
          <span className="hit__m">{x.meta}{im && <span className="hit__orbit"><Icon name="orbit" size={14} />im Orbit</span>}</span>
          {x.snippet && x.snippet !== x.titel && <span className="hit__s"><Mark text={x.snippet} q={q} /></span>}
        </span>
        <Icon name="chev" size={18} className="hit__c" />
      </>) };
  };
  const befehlZeile = (b: (typeof befehle)[number]): Zeile => ({ id: b.id, klasse: 'hit--cmd', waehle: () => schliesse(b.fn), inhalt: <><span className="hit__ico"><Icon name={b.icon} size={20} /></span><span className="hit__body"><span className="hit__t">{hatQ ? <Mark text={b.label} q={q} /> : b.label}</span><span className="hit__m">{b.meta}</span></span></> });
  const mehrZeile = (id: string, text: string, fn: () => void): Zeile => ({ id, klasse: 'hit--more', waehle: fn, inhalt: <><span className="hit__body"><span className="hit__t">{text}</span></span><Icon name="chev" size={18} className="hit__c" /></> });

  const abschnitte: Abschnitt[] = [];
  if (hatQ) {
    if (befehleTreffer.length && chip === 'alle') abschnitte.push({ key: 'befehle', kopf: 'Befehle', zeilen: befehleTreffer.map(befehlZeile) });
    for (const g of lokal) {
      const zeilen = g.treffer.map(trefferZeile);
      if (chip === 'alle' && g.gesamt > g.treffer.length) zeilen.push(mehrZeile('mehr:' + g.gruppe, `Alle ${g.gesamt} in „${LABEL[g.gruppe]}“ zeigen`, () => { setChip(g.gruppe); inputRef.current?.focus(); }));
      abschnitte.push({ key: g.gruppe, kopf: <>{LABEL[g.gruppe]}<span className="pal__cnt">{g.gesamt}</span></>, zeilen });
    }
    if (mitGedaechtnis && (chip === 'alle' || chip === 'gedaechtnis') && t.length >= 3) {
      const zeilen = memGezeigt.map(trefferZeile);
      if (chip === 'alle' && mem.st === 'ok' && mem.items.length > 3) zeilen.push(mehrZeile('mehr:gedaechtnis', `Alle ${mem.items.length} aus dem Gedächtnis zeigen`, () => { setChip('gedaechtnis'); inputRef.current?.focus(); }));
      const nach = (
        <>
          {mem.st === 'laedt' && memGezeigt.length === 0 && <div className="mem__skel" role="status"><span className="sr-only">Gedächtnis wird durchsucht</span><i /><i /></div>}
          {mem.st === 'laedt' && memGezeigt.length > 0 && <div className="mem__note" role="status">Gedächtnis aktualisiert …</div>}
          {mem.st === 'fehler' && <div className="mem__err" role="alert"><Icon name="wifi-off" size={18} /><span>Gedächtnis gerade nicht erreichbar. Die anderen Treffer sind vollständig.</span><button type="button" onClick={() => setNochmal((n) => n + 1)}>Erneut versuchen</button></div>}
          {mem.st === 'pause' && <div className="mem__note" role="status">Das Gedächtnis antwortet zurzeit zu langsam und pausiert einige Minuten. Die anderen Treffer sind vollständig.</div>}
          {mem.st === 'zuviel' && <div className="mem__note" role="status">Zu viele Anfragen an das Gedächtnis. Kurz warten.</div>}
          {mem.st === 'ok' && memGezeigt.length === 0 && <div className="mem__note">Dazu gibt es nichts im Gedächtnis.</div>}
        </>);
      abschnitte.push({ key: 'gedaechtnis', kopf: <>Aus dem Gedächtnis<span className="pal__cnt pal__cnt--src">Hindsight</span></>, zeilen, nach });
    }
  } else {
    if (zuletzt.length) abschnitte.push({ key: 'zuletzt', kopf: 'Zuletzt gesucht', zeilen: zuletzt.map((r) => ({ id: 'zuletzt:' + r, klasse: 'hit--recent', waehle: () => { setQ(r); inputRef.current?.focus(); }, inhalt: <><span className="hit__ico"><Icon name="clock" size={20} /></span><span className="hit__body"><span className="hit__t">{r}</span></span><Icon name="chev" size={18} className="hit__c" /></> })),
      nach: <button type="button" className="pal__clearall" onClick={() => { try { localStorage.removeItem(ZULETZT); } catch { /* egal */ } setZuletzt([]); }}><Icon name="trash" size={16} />Verlauf löschen</button> });
    const w = wartet(k).slice(0, 3);
    if (w.length) abschnitte.push({ key: 'wartet', kopf: 'Wartet auf dich', zeilen: w.map((e) => ({ id: 'w:' + e.id, waehle: () => schliesse(() => go(href('inbox', e.id))), inhalt: <><span className="hit__ico hit__ico--inbox"><Icon name={e.art === 'freigabe' ? 'seal' : 'msg'} size={20} /></span><span className="hit__body"><span className="hit__t">{e.titel}</span><span className="hit__m">{projektName(k, e.projekt)}</span></span></> })) });
    abschnitte.push({ key: 'befehle', kopf: 'Befehle', zeilen: befehle.filter((b) => !b.id.startsWith('cmd:projekt:')).map(befehlZeile) }); // Projekte erst beim Suchen
  }
  const zeilen = abschnitte.flatMap((a) => a.zeilen);
  const aktivIdx = Math.min(aktiv, Math.max(0, zeilen.length - 1));
  const aktivId = zeilen[aktivIdx]?.id;
  useEffect(() => { setAktiv(0); }, [t, chip]);
  useEffect(() => { listRef.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' }); }, [aktivId]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); if (zeilen.length) setAktiv((aktivIdx + 1) % zeilen.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (zeilen.length) setAktiv((aktivIdx - 1 + zeilen.length) % zeilen.length); }
    else if (e.key === 'Enter') {
      const z = zeilen[aktivIdx]; if (!z) return; e.preventDefault();
      if ((e.metaKey || e.ctrlKey || e.shiftKey) && z.treffer && z.treffer.orbit_ids.some((i) => imOrbit.has(i))) zeige(z.treffer); else z.waehle();
    }
  };

  const zaehl = (g: Gruppe) => alle?.gruppen.find((x) => x.gruppe === g)?.gesamt ?? 0;
  const gesamt = (alle?.gruppen.reduce((s, g) => s + g.gesamt, 0) ?? 0) + (mem.st === 'ok' ? mem.items.length : 0);
  const chipZahl = (c: Chip): number | string | null => (!hatQ || !alle ? null : c === 'alle' ? gesamt : c === 'gedaechtnis' ? (mem.st === 'ok' ? mem.items.length : mem.st === 'laedt' ? '…' : mem.st === 'leer' ? 0 : '!') : zaehl(c));
  const chips: Chip[] = ['alle', 'inbox', 'projekte', 'artefakte', 'skills', 'commits', ...(mitGedaechtnis ? ['gedaechtnis' as const] : [])];
  const leer = hatQ && !sucht && !fehler && alle !== null && zeilen.length === 0 && (mem.st === 'ok' || mem.st === 'leer');

  return createPortal(
    <>
      <div className="pal__scrim" onClick={onClose} aria-hidden="true" />
      <div className="pal__box" role="dialog" aria-modal="true" aria-label="Suche">
        <div className="pal" onKeyDown={onKey}>
          <div className="pal__in">
            <Icon name="search" size={20} />
            <input ref={inputRef} cmdk-input="" type="text" inputMode="search" enterKeyHint="search" autoComplete="off" autoCorrect="off" spellCheck={false} maxLength={120} value={q} onChange={(e) => setQ(e.target.value)}
              placeholder="Alles durchsuchen …" role="combobox" aria-expanded="true" aria-controls="such-liste" aria-activedescendant={aktivId ? 'such-' + aktivIdx : undefined}
              aria-label={`Suche in Inbox, Projekten, Artefakten, Skills, Commits${mitGedaechtnis ? ' und Gedächtnis' : ''}`} />
            {sucht && <span className="spinner" aria-hidden="true" />}
            {hatQ && <button type="button" className="pal__clear" onClick={() => { setQ(''); inputRef.current?.focus(); }} aria-label="Eingabe löschen"><Icon name="x" size={18} /></button>}
            <kbd className="pal__esc">Esc</kbd>
          </div>
          <div className="pal__chips" role="group" aria-label="Suche eingrenzen">
            {chips.map((c) => { const n = chipZahl(c); return (
              <button key={c} type="button" className="pchip" aria-pressed={chip === c} data-empty={n === 0 ? 'true' : undefined} onClick={() => { setChip(c); inputRef.current?.focus(); }}>
                {LABEL[c]}{n !== null && <span className="pchip__n">{n}</span>}
              </button>
            ); })}
          </div>
          <p className="sr-only" role="status">{hatQ && alle ? `${gesamt} Treffer${mem.st === 'laedt' ? ', Gedächtnis sucht noch' : ''}` : ''}</p>
          <div cmdk-list="" ref={listRef} id="such-liste" role="listbox" aria-label="Ergebnisse">
            {fehler && <div className="mem__err" role="alert"><Icon name="wifi-off" size={18} /><span>Die Suche ist gerade nicht erreichbar.</span></div>}
            {abschnitte.map((a) => (
              <div key={a.key} role="group" aria-labelledby={'such-kopf-' + a.key}>
                <div cmdk-group-heading="" id={'such-kopf-' + a.key}>{a.kopf}</div>
                {a.zeilen.map((z) => { const i = zeilen.indexOf(z); return (
                  <div key={z.id} id={'such-' + i} role="option" aria-selected={i === aktivIdx} data-selected={i === aktivIdx ? 'true' : undefined} className={`hit ${z.klasse ?? ''}`.trim()} onClick={z.waehle} onPointerMove={() => { if (i !== aktivIdx) setAktiv(i); }}>{z.inhalt}</div>
                ); })}
                {a.nach}
              </div>
            ))}
            {hatQ && mitGedaechtnis && t.length < 3 && chip === 'gedaechtnis' && <div className="mem__note">Für das Gedächtnis mindestens 3 Zeichen eingeben.</div>}
            {leer && <div className="pal__empty"><b>Nichts gefunden für „{t}“.</b><span>Prüfe die Schreibweise, nimm weniger Wörter oder wähle „Alles“.</span></div>}
          </div>
          <div className="pal__foot" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> wählen</span><span><kbd>↵</kbd> öffnen</span><span><kbd>⌘</kbd><kbd>↵</kbd> im Orbit zeigen</span><span><kbd>Esc</kbd> schließen</span></div>
        </div>
      </div>
    </>,
    document.body,
  );
}
