// Adressen sind echte Pfade (/inbox/<id>). Der Server liefert für jede Seiten-Adresse dieselbe Hülle aus.
import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

export interface Route { path: string[]; q: URLSearchParams; raw: string }

const entschluesselt = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
function lies(): Route {
  return { path: location.pathname.split('/').filter(Boolean).map(entschluesselt), q: new URLSearchParams(location.search), raw: location.pathname + location.search };
}

let aktuell = lies();
const lauscher = new Set<() => void>();
function melde() { const n = lies(); if (n.raw !== aktuell.raw) aktuell = n; lauscher.forEach((f) => f()); }
window.addEventListener('popstate', melde);

export const href = (...p: string[]) => '/' + p.map((x) => encodeURIComponent(x)).join('/');
export function hrefQ(p: string[], q: Record<string, string | undefined | null>) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v) qs.set(k, v);
  const s = qs.toString();
  return href(...p) + (s ? '?' + s : '');
}
/** Zurück zur Liste, Filter bleiben erhalten. */
export const zurueckMitFilter = (r: Route, ...p: string[]) => { const q = new URLSearchParams(r.q); q.delete('datei'); q.delete('breite'); const s = q.toString(); return href(...p) + (s ? '?' + s : ''); };

type VT = (cb: () => void) => { finished: Promise<void> };
/** Navigation mit weichem Übergang (View Transition). Ohne Unterstützung oder bei reduzierter Bewegung: sofort. */
export function go(ziel: string, opt: { ersetzen?: boolean } = {}) {
  if (ziel === location.pathname + location.search) return;
  const wechsel = () => { history[opt.ersetzen ? 'replaceState' : 'pushState'](null, '', ziel); melde(); };
  const start = (document as unknown as { startViewTransition?: VT }).startViewTransition;
  if (!start || matchMedia('(prefers-reduced-motion: reduce)').matches) { wechsel(); return; }
  start.call(document, () => { flushSync(wechsel); });
}

export function useRoute(): Route {
  return useSyncExternalStore((f) => { lauscher.add(f); return () => { lauscher.delete(f); }; }, () => aktuell);
}

/** Fängt Klicks auf interne Links ab (kein Neuladen). Dateien (/f/…), Entwürfe und Links mit target bleiben beim Browser. */
export function fangeLinks() {
  const on = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || a.target || a.hasAttribute('download')) return;
    const h = a.getAttribute('href') || '';
    if (!h.startsWith('/') || h.startsWith('//') || h.startsWith('/f/') || h.startsWith('/entwurf/')) return;
    e.preventDefault(); go(h);
  };
  document.addEventListener('click', on);
  return () => document.removeEventListener('click', on);
}
