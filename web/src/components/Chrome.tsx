// Leiste und Menü (freigegeben, D1d): Tabs unten am Handy, schwebende Glas-Säule links ab 900 px, Suchfeld oben bzw. im Daumenbereich.
import { lazy, Suspense, useEffect, useState } from 'react';
import { useApp } from '../app/AppContext';
import { useDaten, useKern } from '../data/Daten';
import { wartet } from '../data/ableitungen';
import { Icon } from './Icon';
import { href } from '../lib/router';
import { sekundenSeit } from '../lib/time';

const Suche = lazy(() => import('./Suche'));
export const preloadPalette = () => { void import('./Suche'); };

export const NAV = [
  { key: 'heute', label: 'Heute', icon: 'home', ziel: '/' },
  { key: 'inbox', label: 'Inbox', icon: 'inbox', ziel: href('inbox') },
  { key: 'artefakte', label: 'Artefakte', icon: 'image', ziel: href('artefakte') },
  { key: 'projekte', label: 'Projekte', icon: 'folder', ziel: href('projekte') },
  { key: 'skills', label: 'Skills', icon: 'skill', ziel: href('skills') },
] as const;

export function Brand() {
  const k = useKern();
  return <a className="brand" href="/" aria-label={`${k.system.anzeige_name}, zu Heute`}><span className="logo" aria-hidden="true" /><span className="brand__name">{k.system.anzeige_name}</span></a>;
}

export function SysButton() {
  const k = useKern(); const { veraltet } = useDaten();
  const bad = k.system.quellen.filter((q) => !q.ok).length;
  const warn = k.fehler.length > 0 || veraltet;
  const kind = bad ? 'err' : warn ? 'warn' : 'ok';
  const text = bad ? 'Quelle ausgefallen' : veraltet ? 'Keine Verbindung' : warn ? 'Hinweis' : 'Alles erreichbar';
  return <a className={`sysbtn sysbtn--${kind}`} href={href('system')}><span className="dot" aria-hidden="true" />{text}</a>;
}

export function Nav({ active }: { active: string }) {
  const k = useKern();
  const open = wartet(k).length;
  return (
    <nav className="nav" aria-label="Hauptnavigation">
      <div className="nav__brand"><Brand /></div>
      <ul className="nav__list">
        {NAV.map((n) => (
          <li key={n.key}>
            <a className="nav__a" href={n.ziel} aria-current={active === n.key ? 'page' : undefined}>
              {/* A9: am Inbox-Tab nur ein Punkt; die Zahl nennt die Bühne, Screenreader bekommen sie als Text */}
              <span className="nav__ico"><Icon name={n.icon} />{n.key === 'inbox' && open > 0 && <span className="nav__dot" aria-hidden="true" />}{n.key === 'inbox' && open > 0 && <span className="sr-only">, {open} offen</span>}</span>
              <span className="nav__t">{n.label}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function SysLine() {
  const k = useKern(); const { takt, veraltet } = useDaten();
  void takt;
  const bad = k.system.quellen.filter((q) => !q.ok);
  const ok = k.system.quellen.length - bad.length;
  return (
    <p className={`syszeile${bad.length ? ' syszeile--bad' : k.fehler.length || veraltet ? ' syszeile--warn' : ''}`}>
      <span className="dot" aria-hidden="true" />
      <span>{veraltet ? 'Keine Verbindung zum Cockpit · letzter Stand ' : 'Index '}vor {sekundenSeit(k.system.index_zeit)} Sek. · {bad.length ? `${bad.map((b) => b.label).join(', ')}: nicht erreichbar · ${ok} Quellen ok` : `alle ${ok} Quellen ok`}</span>
    </p>
  );
}

/** Stimmung wechseln: Deep Space (dunkel) ↔ Premium (hell). */
export function MoodToggle() {
  const { theme, toggleMood } = useApp();
  const [hell, setHell] = useState(false);
  useEffect(() => { const f = () => setHell(document.documentElement.dataset.theme === 'hell'); f(); const mo = new MutationObserver(f); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); return () => mo.disconnect(); }, [theme]);
  return (
    <button type="button" className="mood" onClick={toggleMood} aria-label={hell ? 'Stimmung: Premium hell. Zu Deep Space wechseln' : 'Stimmung: Deep Space. Zu Premium hell wechseln'}>
      <Icon name={hell ? 'sun' : 'moon'} size={18} /><span className="mood__t" aria-hidden="true">{hell ? 'Premium' : 'Deep Space'}</span>
    </button>
  );
}

const suchText = (gedaechtnis: boolean) => `Alles durchsuchen: Inbox, Projekte, Artefakte, Skills, Commits${gedaechtnis ? ', Gedächtnis' : ''}`;

/** Obere Leiste (ab 900 px): Suchfeld immer erreichbar, dazu Stimmung und Systemzustand. */
export function TopBar() {
  const { setPalette } = useApp(); const k = useKern();
  return (
    <div className="topbar">
      <button type="button" className="topbar__search" onClick={() => setPalette(true)} onPointerEnter={preloadPalette} onFocus={preloadPalette} aria-label="Suche öffnen">
        <Icon name="search" size={18} /><span>{suchText(k.system.gedaechtnis)}</span><kbd>⌘K</kbd>
      </button>
      <MoodToggle />
      <SysButton />
    </div>
  );
}

/** Untere Leiste am Handy: Suchfeld im Daumenbereich, schrumpft beim Abwärtsscrollen. */
export function Dock() {
  const { setPalette } = useApp();
  const [kompakt, setKompakt] = useState(false);
  useEffect(() => {
    let last = 0;
    const on = () => { const y = window.scrollY; document.documentElement.dataset.scrolled = y > 24 ? '1' : '0'; if (Math.abs(y - last) > 6) { setKompakt(y > 80 && y > last); last = y; } };
    // Erste Abfrage im nächsten Bild: direkt nach dem Aufbau erzwingt das Lesen der Scroll-Lage ein vorgezogenes Layout der ganzen Seite
    const erst = requestAnimationFrame(() => { last = window.scrollY; on(); });
    window.addEventListener('scroll', on, { passive: true }); return () => { cancelAnimationFrame(erst); window.removeEventListener('scroll', on); };
  }, []);
  return (
    <div className={`dock${kompakt ? ' is-kompakt' : ''}`}>
      <button type="button" className="dock__search" onClick={() => setPalette(true)} onPointerDown={preloadPalette} aria-label="Suche öffnen">
        <Icon name="search" size={20} /><span>Alles durchsuchen</span>
      </button>
    </div>
  );
}

export function Overlays() {
  const { palette, setPalette } = useApp();
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const imFeld = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); preloadPalette(); setPalette(!palette); }
      else if (e.key === '/' && !imFeld && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); preloadPalette(); setPalette(true); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [palette, setPalette]);
  return palette ? <Suspense fallback={null}><Suche onClose={() => setPalette(false)} /></Suspense> : null;
}
