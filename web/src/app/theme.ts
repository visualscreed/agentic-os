// Stimmung (Deep Space dunkel, Premium hell oder wie das Gerät). Gespeichert wird nur die Wahl, im Browser dieses Geräts.
export type Theme = 'dunkel' | 'hell' | 'system';
const KEY = 'cockpit-theme';

export function leseTheme(): Theme {
  try { const t = localStorage.getItem(KEY); if (t === 'hell' || t === 'dunkel' || t === 'system') return t; } catch { /* privater Modus */ }
  return 'system';
}
export function merkeTheme(t: Theme) { try { localStorage.setItem(KEY, t); } catch { /* egal */ } }
export const wirksam = (t: Theme): 'hell' | 'dunkel' => (t === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'hell' : 'dunkel') : t);
export function wendeThemeAn(t: Theme) {
  const eff = wirksam(t);
  document.documentElement.dataset.theme = eff;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', eff === 'hell' ? '#E9E4EE' : '#05070C');
}
