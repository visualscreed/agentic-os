// Entscheidet, ob die 3D-Szene überhaupt geladen wird (Ruhefassung, schwache Grafik, Sparmodus, kein WebGL) und in welcher Stufe.
// Bewusst klein und ohne three.js: liegt im Hauptpaket. Die Entscheidung selbst ist eine reine Funktion über die „Umgebung“,
// damit sie ohne Browser geprüft werden kann; das Ablesen der Umgebung steht getrennt darunter.
export type OrbitModus = 'auto' | '3d' | '2d';
export type Tier = 'hoch' | 'mittel' | 'niedrig';
export interface Entscheidung { ok: boolean; grund: string; tier: Tier }

/** Was sofort bekannt ist (ohne Grafikzugriff) */
export interface UmgebungSchnell { bewegungReduziert: boolean; datensparen: boolean }
/** Was die gründliche Prüfung ergibt */
export interface UmgebungGrafik {
  webgl2: boolean;
  /** Name des Grafik-Treibers (leer, wenn der Browser ihn nicht nennt) */
  renderer: string;
  /** Akku: Stand 0 … 1 und ob geladen wird; null = kein Zugriff */
  akku: { stand: number; laedt: boolean } | null;
  /** Die Szene war in dieser Sitzung schon einmal zu langsam */
  warZuLangsam: boolean;
  kerne: number; speicherGb: number; grobZeiger: boolean;
}

export const SOFTWARE = /swiftshader|llvmpipe|software|softpipe|basic render|microsoft basic/i;
export const GRUND_2D = 'Eingestellt: 2D';

/** Schnelle Prüfung (läuft sofort): eingestellt 2D, Bewegung reduziert, Datensparen. null = weiter mit der Grafikprüfung. */
export function entscheideSchnell(modus: OrbitModus, u: UmgebungSchnell): Entscheidung | null {
  if (modus === '2d') return { ok: false, grund: GRUND_2D, tier: 'niedrig' };
  if (modus === '3d') return null;
  if (u.bewegungReduziert) return { ok: false, grund: 'Bewegung reduziert', tier: 'niedrig' };
  if (u.datensparen) return { ok: false, grund: 'Datensparen', tier: 'niedrig' };
  return null;
}

/** Stufe nach Gerät: wenige Kerne oder wenig Speicher → niedrig, Touch-Gerät → mittel, sonst hoch */
export const stufe = (u: Pick<UmgebungGrafik, 'kerne' | 'speicherGb' | 'grobZeiger'>): Tier => (u.kerne <= 2 || u.speicherGb <= 2 ? 'niedrig' : u.grobZeiger ? 'mittel' : 'hoch');

/** Gründliche Prüfung: WebGL2 vorhanden? Software-Grafik? Akku? War es schon zu langsam? „3D“ von Hand übergeht alles außer fehlendem WebGL. */
export function entscheideGrafik(modus: OrbitModus, u: UmgebungGrafik): Entscheidung {
  if (modus === '2d') return { ok: false, grund: GRUND_2D, tier: 'niedrig' };
  if (!u.webgl2) return { ok: false, grund: 'Kein WebGL', tier: 'niedrig' };
  const erzwungen = modus === '3d';
  if (!erzwungen) {
    if (SOFTWARE.test(u.renderer)) return { ok: false, grund: 'schwache Grafik (Software-Rendering)', tier: 'niedrig' };
    if (u.akku && !u.akku.laedt && u.akku.stand < 0.2) return { ok: false, grund: 'Akku unter 20 %', tier: 'niedrig' };
    if (u.warZuLangsam) return { ok: false, grund: 'war vorher zu langsam', tier: 'niedrig' };
  }
  return { ok: true, grund: erzwungen ? 'Eingestellt: 3D' : 'Auto', tier: stufe(u) };
}

/** Beide Schritte zusammen (für Prüfungen): erst schnell, dann Grafik */
export const entscheide = (modus: OrbitModus, schnell: UmgebungSchnell, grafik: UmgebungGrafik): Entscheidung => entscheideSchnell(modus, schnell) ?? entscheideGrafik(modus, grafik);

// ---------- Ablesen im Browser ----------
let zuLangsam = false; // gilt bis zum Neuladen der Seite; bewusst kein Speicher im Browser
/** Die Szene meldet, dass sie die Bildrate nicht hält: bis zum Neuladen bleibt es bei 2D (außer „3D“ von Hand). */
export const merkeZuLangsam = () => { zuLangsam = true; };
export const vergissZuLangsam = () => { zuLangsam = false; };

export function leseSchnell(): UmgebungSchnell {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean } };
  return { bewegungReduziert: matchMedia('(prefers-reduced-motion: reduce)').matches, datensparen: !!nav.connection?.saveData || matchMedia('(prefers-reduced-data: reduce)').matches };
}

export async function leseGrafik(): Promise<UmgebungGrafik> {
  const nav = navigator as Navigator & { deviceMemory?: number; getBattery?: () => Promise<{ level: number; charging: boolean }> };
  let webgl2 = false; let renderer = '';
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2', { powerPreference: 'default' });
    if (gl) {
      webgl2 = true;
      const e = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = e ? String(gl.getParameter(e.UNMASKED_RENDERER_WEBGL)) : '';
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch { webgl2 = false; }
  let akku: UmgebungGrafik['akku'] = null;
  try { const b = await nav.getBattery?.(); if (b) akku = { stand: b.level, laedt: b.charging }; } catch { /* kein Akku-Zugriff (Safari) */ }
  return { webgl2, renderer, akku, warZuLangsam: zuLangsam, kerne: navigator.hardwareConcurrency || 4, speicherGb: nav.deviceMemory ?? 4, grobZeiger: matchMedia('(pointer: coarse)').matches };
}

/** Lädt die Szene erst, wenn die Seite fertig ist und der Browser Luft hat (Hauptpaket bleibt klein, Listen und Suche sofort benutzbar). */
export function wennRuhig(fn: () => void, minMs = 700) {
  const los = () => { const ric = (window as unknown as { requestIdleCallback?: (f: () => void, o: { timeout: number }) => number }).requestIdleCallback; if (ric) ric(fn, { timeout: 2500 }); else setTimeout(fn, 200); };
  const danach = () => setTimeout(los, minMs);
  if (document.readyState === 'complete') danach(); else window.addEventListener('load', danach, { once: true });
}
