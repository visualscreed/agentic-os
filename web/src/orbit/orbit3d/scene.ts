// Orbit in 3D, Fassung D1f „Zurückhaltung“ (Three.js, ohne React). Wird als eigener Chunk nachgeladen.
// Gegenüber D1e: eine Materialfamilie (agenten.ts), ruhiger Himmel (sky.ts), weite Bahnen und kleiner Kern, Satelliten nur noch als Lichtpunkte
// (Übersicht: nur Neues; Fokus: alle Objekte des Agenten als Punkte mit Verbindung), Fokus mit mäßigem Heranfahren und gedimmten Nachbarn.
import {
  AdditiveBlending, BufferGeometry, CanvasTexture, Color, DirectionalLight, DoubleSide, Float32BufferAttribute, Group,
  HemisphereLight, LineSegments, MathUtils, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, NormalBlending, NoToneMapping, Object3D, PerspectiveCamera, PlaneGeometry,
  Points, QuadraticBezierCurve3, Scene, ShaderChunk, ShaderMaterial, SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace, TorusGeometry, TubeGeometry,
  Vector2, Vector3, Vector4, WebGLRenderer, type Material, type Texture, type WebGLRenderTarget,
} from 'three';
import { abstandRuhig, deckkraft, helligkeit, type OrbitArt } from '../../data/orbit';
import { uebersichtMax, type ProjektObj as OrbitObj } from '../../data/orbit-projekte';
import { buildEnv, buildNoiseTile, pointLayer, skyDome, SKY_DUNKEL, SKY_HELL, type PointLayer } from './sky';
import { STIMMUNG } from './stimmung';
import { makePost, type Post } from './post';
import { buildAgentForm, famEdge, FORM_SCALE, type AgentForm } from './agenten';
import { schuetzeMaterial } from './schutz';
import { leiter, Qualitaet, type Ereignis, type Stufe } from './qualitaet';
import type { Identitaet } from '../../data/identitaet';

export type Tier = 'hoch' | 'mittel' | 'niedrig';
export type ZustandS = 'arbeitet' | 'wartet' | 'bereit' | 'still' | 'fehler';
export interface SceneAgent { id: string; kuerzel: string; zustand: ZustandS; offen: number; ueber: boolean; idt: Identitaet }
export interface Tokens { wartet: string; arbeitet: string; fehler: string; bereit: string; still: string; ink: string; kinds: Record<OrbitArt, string>; dunkel: boolean }
export interface LabelPos { id: string; x: number; y: number; z: number; r: number; k?: number }
export interface Insets { l: number; t: number; r: number; b: number }
export interface SceneOpts {
  tier: Tier; adaptiv: boolean; debug: boolean;
  onLabels: (l: LabelPos[]) => void;
  onFallback: (grund: string) => void;
  /** Die Qualitätsregelung hat die Stufe gewechselt (0 = volle Qualität der Geräteklasse), siehe qualitaet.ts */
  onStufe?: (stufe: number, s: Stufe, grund: string) => void;
  onReady: () => void;
}
export interface Stats { fps: number; tier: Tier; stufe: number; calls: number; tris: number; dpr: number; frameMs: number; bootMs: number; renderMs: number; stepMs: number; subMs: number; gpu: string; post: boolean }

// Geräteklassen (fallback.ts wählt sie beim Start): was fest aufgebaut wird (Sterne, Objektzahl, Güte der Tiefenunschärfe) und die Obergrenzen.
// Im Betrieb regelt qualitaet.ts innerhalb der Klasse: erst Effekte weg, zuletzt Pixeldichte (nie unter 1,5 auf Retina) und Bildrate; jede Stufe kann
// sich erholen. Alle Klassen zeichnen über das Render-Ziel mit Kantenglättung (MSAA): Die frühere Klasse „niedrig“ zeichnete direkt, ohne
// Kantenglättung und mit Pixeldichte 1; dorthin fiel die Szene am iPhone und blieb grob gerastert (Befund 14.11.2026).
const TIERS: Record<Tier, { dpr: number; stars: number; fps: number; ruhe: number; bloom: boolean; maxObj: number; bloomScale: number; dof: number; tile: number }> = {
  hoch: { dpr: 2, stars: 1500, fps: 60, ruhe: 30, bloom: true, maxObj: 60, bloomScale: .5, dof: 2, tile: 256 },
  mittel: { dpr: 1.5, stars: 700, fps: 60, ruhe: 30, bloom: true, maxObj: 48, bloomScale: .35, dof: 1, tile: 256 },
  niedrig: { dpr: 1.5, stars: 300, fps: 30, ruhe: 24, bloom: false, maxObj: 24, bloomScale: .25, dof: 0, tile: 256 },
};
// Feste Hilfsgrößen: in der Bildschleife wird nichts neu angelegt (jedes „new“ je Bild ist Arbeit für die Speicherbereinigung und kann haken)
const WEISS = new Color(1, 1, 1), GLUTROT = new Color(1, .36, .1), NULLPUNKT = new Vector3(0, 0, 0), OBEN = new Vector3(0, 1, 0);

// Stimmungen (0 = Deep Space, 1 = Porzellan hell): alles, was sich zwischen den Fassungen unterscheidet und stetig überblendbar ist
const L = (a: number, b: number, m: number) => a + (b - a) * m;
// Die Werte selbst stehen in stimmung.ts (Token-Schicht); hier nur als Paare [dunkel, hell] zum Überblenden.
const SD = STIMMUNG.dunkel, SH = STIMMUNG.hell;
const MOOD = {
  exposure: [SD.nach.exposure, SH.nach.exposure], bloom: [SD.nach.bloom, SH.nach.bloom], bloomR: [SD.nach.bloomR, SH.nach.bloomR], bloomT: [SD.nach.bloomT, SH.nach.bloomT],
  vig: [SD.nach.vig, SH.nach.vig], grain: [SD.nach.grain, SH.nach.grain], ca: [SD.nach.ca, SH.nach.ca], sat: [SD.nach.sat, SH.nach.sat],
  key: [SD.licht.key, SH.licht.key], hemi: [SD.licht.hemi, SH.licht.hemi], rim: [SD.licht.rim, SH.licht.rim], env: [SD.licht.env, SH.licht.env],
};
// Maße: Bahnen weit, Mitte frei, Kern klein (D1e: RING 3,55, Kern 1,12)
export const RING = 4.9, AGENT_R = FORM_SCALE * .78, CORE_R = .46, GROUND_Y = -1.15;
/** Fokus am Desktop: Zielpunkt der Kamera zwischen Kern (0) und Agent (1); Abstandszuschlag auf die „alles im Bild“-Rechnung */
const FOCUS_MIX = .5, FOCUS_PAD = 1.0, FOCUS_FOV = 44, PANEL_GAP = 44, MAX_SHARE = .2, ZOOM_MOBIL = 1.6; // PANEL_GAP: Luft zwischen der Szene und der Glas-Liste rechts (px)
const WINKEL = [-90, -18, 54, 126, 198];
const HOEHE = [0.32, -0.12, 0.24, -0.3, 0.1];
/** Winkel des Agenten auf der Bahn (Grad, 0 = rechts, −90 = oben/hinten): für die Mini-Karte im DOM */
export const agentWinkel = (i: number) => WINKEL[i % 5];
const agentPos = (i: number, zs: number) => { const a = (WINKEL[i % 5] * Math.PI) / 180; const xs = MathUtils.lerp(1, .84, MathUtils.clamp((zs - .9) / .32, 0, 1)); return new Vector3(RING * xs * Math.cos(a), HOEHE[i % 5], RING * zs * Math.sin(a)); };
const FAN_R = [1.18, 1.52]; // Fächer im Fokus: Ringe um den Agenten (Szeneneinheiten)

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967295; };
const damp = (cur: number, target: number, rate: number, dt: number) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
const angDiff = (a: number, b: number) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const SHAPE: Record<OrbitArt, number> = { commit: 0, skill: 1, entwurf: 2, pdf: 3, bild: 4, bericht: 5 };

// ---------- Texturen (aus Canvas, keine Dateien) ----------
function glowTex(): CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!; const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.18, 'rgba(255,255,255,.55)'); gr.addColorStop(.45, 'rgba(255,255,255,.16)'); gr.addColorStop(.75, 'rgba(255,255,255,.04)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; return t;
}
function ringTex(): CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!; const gr = g.createRadialGradient(64, 64, 40, 64, 64, 62);
  gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(.72, 'rgba(255,255,255,.9)'); gr.addColorStop(.86, 'rgba(255,255,255,.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; return t;
}

// ---------- Shader ----------
const FIN = `
#include <tonemapping_fragment>
#include <colorspace_fragment>`;

const RIM_V = `varying vec3 vN; varying vec3 vV;
void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); vN = normalize(normalMatrix*normal); vV = -mv.xyz; gl_Position = projectionMatrix*mv; }`;
const RIM_F = `uniform vec3 uC; uniform float uK; uniform float uP; varying vec3 vN; varying vec3 vV;
// Basis der Potenz auf 0 … 1 begrenzen: Das Skalarprodukt zweier normierter Vektoren kann durch Rundung knapp über 1 liegen; pow mit negativer
// Basis ist in GLSL nicht definiert (je nach Grafiktreiber NaN) und würde über die additive Mischung ein ungültiges Pixel ins Bild tragen.
void main(){ float ndv = clamp(dot(normalize(vN), normalize(vV)), 0.0, 1.0); float f = pow(1.0-ndv, uP); gl_FragColor = vec4(uC, clamp(f*uK, 0.0, 4.0)); ${FIN} }`;

const RING_V = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;
const RING_F = `uniform vec3 uC; uniform float uArc; uniform float uSpin; uniform float uDash; uniform float uA; varying vec2 vUv;
void main(){ float u = fract(vUv.x + uSpin); float a = 1.0;
  if (uArc < 0.999) { a = u < uArc ? pow(u/uArc, 1.6) : 0.0; a = max(a, 0.16); }
  if (uDash > 0.5) { a *= step(fract(u*uDash), .52); }
  float edge = 1.0 - pow(abs(vUv.y-.5)*2.0, 2.0);
  gl_FragColor = vec4(uC, a*uA*(0.35+0.65*edge)); ${FIN} }`;
const BEAM_F = `uniform vec3 uC; uniform float uTime; uniform float uA; varying vec2 vUv;
void main(){ float u = vUv.x; float core = 1.0 - pow(abs(vUv.y-.5)*2.0, 1.5);
  float a = (.18 + .30*smoothstep(.2,.7,fract(u*5.0 - uTime*.5))) * core * (0.3 + 0.7*u) * uA;
  gl_FragColor = vec4(uC*1.3, a); ${FIN} }`;

const GROUND_V = `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;
// Boden: nur eine Haarlinie als Bahn (und eine ferne), im Dunkel kühle Lichtpfützen, im Hellen weiche Schatten (Schatten statt Glühen)
const GROUND_F = `uniform vec3 uInk; uniform float uK; uniform float uMood; uniform vec3 uAg[5]; uniform vec3 uAc[5]; uniform vec3 uShade; uniform float uFade; uniform float uTintS; uniform float uTintK; uniform float uPool; varying vec3 vP;
float ring(float r, float R, float w){ float d = abs(r-R); return 1.0 - smoothstep(w, w + fwidth(r)*1.3 + 0.002, d); }
void main(){ vec2 p = vP.xy; float r = length(p);
  float l = ring(r,RING_R,.005)*.085;
  vec3 col = uInk * l; float a = l;
  for (int i=0;i<5;i++){ float dd = length(p - uAg[i].xy - uMood*vec2(.32,.32)); float g = exp(-dd*dd*1.5) * uAg[i].z;
    col += mix(uAc[i]*g*.28, uShade*g, uMood); a += mix(g*.20, g*.70, uMood);
    float dc = length(p - uAg[i].xy - vec2(.10,.10)); float g2 = exp(-dc*dc*5.0) * uAg[i].z * uMood;   // Kontaktschatten (hell): eng und dunkler
    col += uShade*.55*g2; a += g2*.28; }
  float gc = exp(-dot(p - uMood*vec2(.4,.4), p - uMood*vec2(.4,.4))*1.1); col += mix(vec3(.1,.14,.22)*gc*.5, uShade*gc, uMood); a += mix(gc*.16, gc*.6, uMood);
  float fade = 1.0 - smoothstep(uFade*.55, uFade, r);
  if (uMood > 0.001) {   // D1h Hell: farbiger Schatten des Farbglases (Farbe = tiefer Ton des Agenten, nach Deckkraft gewichtet); bei uMood = 0 (Dunkel) läuft nur der Zweig unten
    vec3 cs = uInk*l; float aH = l;
    for (int i=0;i<5;i++){ vec3 sc = mix(uShade, uAc[i]*uTintS, uTintK);
      float dd = length(p - uAg[i].xy - vec2(.32,.32)); float g = exp(-dd*dd*1.5) * uAg[i].z * .70; cs += sc*g; aH += g;
      float dc = length(p - uAg[i].xy - vec2(.10,.10)); float g2 = exp(-dc*dc*5.0) * uAg[i].z * .28; cs += sc*.55*g2; aH += g2;
      float dl = length(p - uAg[i].xy - vec2(.62,.58)); float g3 = exp(-dl*dl*2.6) * uAg[i].z * uPool; cs += uAc[i]*g3; aH += g3; }   // zarter Lichtfleck des Farbglases (Kaustik)
    vec2 pc = p - vec2(.4,.4); float gc2 = exp(-dot(pc,pc)*1.1)*.6; cs += uShade*gc2; aH += gc2;
    col = mix(col, cs / max(aH, 1e-4), uMood); a = mix(a, min(1.0, aH), uMood);
    gl_FragColor = vec4(col*uK, min(1.0,a)*fade*uK); ${FIN}
  } else gl_FragColor = vec4(col*uK, min(1.0,a)*fade*uK); ${FIN} }`.replace(/RING_R/g, RING.toFixed(2));

// Punkte der Satelliten: Lichtpunkt mit Mini-Form (Kreis, Raute, Quadrat, Hochformat, Ring, Dreieck), Größe in Bildschirm-Pixeln
const DOT_V = `attribute float aSize; attribute float aAlpha; attribute vec3 aCol; attribute float aShape; uniform float uPx; uniform float uGlow; uniform float uOut; varying float vA; varying vec3 vC; varying float vS; varying float vCore;
void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*mv; float k = 1.0 + uGlow*1.6 + uOut*.5; vCore = 1.0/k; gl_PointSize = max(2.0, aSize*uPx*2.0*k); vA = aAlpha; vC = aCol; vS = aShape; }`;
const DOT_F = `varying float vA; varying vec3 vC; varying float vS; varying float vCore; uniform float uGlow; uniform float uOut;
float sdf(vec2 q, float s){
  if (s < .5) return length(q);                                       // Kreis (Commit)
  if (s < 1.5) return abs(q.x) + abs(q.y);                            // Raute (Skill)
  if (s < 2.5) return max(abs(q.x), abs(q.y)) * 1.15;                 // Quadrat (Entwurf)
  if (s < 3.5) return max(abs(q.x)*1.5, abs(q.y)*.95);                // Hochformat (PDF)
  if (s < 4.5) return abs(length(q) - .62) * 2.2 + .0;                // Ring (Screenshots)
  return max(abs(q.x)*.866 + abs(q.y)*.5, abs(q.y)) * 1.1;            // Sechseck (Bericht)
}
void main(){ vec2 p = (gl_PointCoord - .5) * 2.0; vec2 q = p / vCore; float sd = sdf(q, vS);
  float core = vS > 3.5 && vS < 4.5 ? 1.0 - smoothstep(.34, .52, sd) : 1.0 - smoothstep(.72, 1.0, sd);
  float glow = exp(-dot(q,q)*.9) * uGlow * .5 * (1.0 - smoothstep(.9, 1.0, length(p)));
  float a = clamp(core + glow, 0.0, 1.0);
  // Hell: feine dunkle Kontur um den Punkt (Kontakt zum Porzellan), damit er auf Hell nicht verschwindet
  float rim = uOut * (1.0 - smoothstep(1.0, 1.35, sd)) * (1.0 - core) * smoothstep(.55, .95, sd);
  vec3 cc = mix(vC, vC*.28, clamp(rim*1.4, 0.0, 1.0));
  a = max(a, rim * .85);
  gl_FragColor = vec4(cc, a * vA); ${FIN} }`;
const LINE_V = `attribute float aAlpha; attribute vec3 aCol; varying float vA; varying vec3 vC; void main(){ vA = aAlpha; vC = aCol; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;
const LINE_F = `varying float vA; varying vec3 vC; void main(){ gl_FragColor = vec4(vC, vA); ${FIN} }`;

// ---------- Objekte ----------
interface Sat {
  o: OrbitObj; col: Color; agentIdx: number; phase: number; tilt: number; node: number; r: number; omega: number;
  vis: number; zielVis: number; dim: number; puls: number; spawn: number; sel: number; hover: number; weg: boolean; fan: number; fanIdx: number; fanRate: number;
  sx: number; sy: number; sr: number; sz: number; wp: Vector3; rankNeu: number;
}
interface AgentObj {
  a: SceneAgent; idx: number; g: Group; form: AgentForm; heart: Mesh | null; heartMat: MeshBasicMaterial;
  rimMat: ShaderMaterial; ring: Mesh; ringMat: ShaderMaterial; ring2: Mesh; ring2Mat: ShaderMaterial; halo: Sprite; ping: Sprite;
  pos: Vector3; c: Color; cur: Color; k: number; pulse: number; pingT: number; slow: number; hl: number; dim: number; idc: Color; arb: number; beat: number;
  /** Akzentfarbe und Körperton der Identität (einmal gelesen statt in jedem Bild aus dem Text) */
  fD: Color; fH: Color;
}
interface Beam { agent: number; mesh: Mesh; mat: ShaderMaterial; sparks: Sprite[]; curve: QuadraticBezierCurve3; over: boolean }
interface Fit { D: number; dx: number; dy: number }
interface PtAttr { pos: Float32BufferAttribute; col: Float32BufferAttribute; size: Float32BufferAttribute; alpha: Float32BufferAttribute; shape?: Float32BufferAttribute }

export class OrbitScene {
  readonly canvas: HTMLCanvasElement;
  private host: HTMLElement;
  private o: SceneOpts;
  private renderer!: WebGLRenderer;
  private scene = new Scene();
  private cam = new PerspectiveCamera(30, 1, .1, 200);
  private tier: Tier;
  private tok!: Tokens;
  private glow = glowTex(); private ringT = ringTex();
  private core!: { group: Group; mesh: Mesh; mat: MeshPhysicalMaterial; rimMat: ShaderMaterial; halo: Sprite; gyro: Mesh[]; ringsMat: MeshBasicMaterial; c: Color; k: number; form: { mood: (m: number) => void } };
  private ground!: ShaderMaterial; private groundMesh!: Mesh;
  private agents: AgentObj[] = [];
  private sats = new Map<string, Sat>();
  private beams: Beam[] = [];
  private beamsGroup = new Group();
  private lamps: { key: DirectionalLight; hemi: HemisphereLight; rim: DirectionalLight };
  private additive: (SpriteMaterial | ShaderMaterial | MeshBasicMaterial)[] = [];
  private lage: { wartet: number; ueber: number } = { wartet: 0, ueber: 0 };
  /** Neue Lichtpunkte je Projekt in der Übersicht (J7) */
  private get nMax() { return uebersichtMax(this.agents.length); }
  private hl: Set<string> | null = null;
  private kinds: Set<OrbitArt> | null = null;
  private selId: string | null = null; private hoverId: string | null = null;
  private running = false; private raf = 0; private last = 0; private t = 0; private lastDraw = 0;
  private w = 1; private h = 1; private dpr = 1;
  private post!: Post;
  private quali!: Qualitaet; private devDpr = 1; private gezeichnet = false; private groesse = '';
  // Himmel
  private dome!: { mesh: Mesh; mat: ShaderMaterial }; private tile!: WebGLRenderTarget; private env: Record<'d' | 'h', Texture | null> = { d: null, h: null };
  private stars!: PointLayer;
  private mood = 0; private moodT = 0; private envMood = -1;
  private stars2!: PointLayer; private skyT = 0; skyK = 1; private hofC = new Color();
  // Kamera
  private yaw = 0; private yawV = 0; private pitchU = 0; private zoom = 1; private zoomT = 1; private lastInput = -99;
  private ptr = { x: 0, y: 0, active: false };
  private fcs = { agent: -1, last: 0, amt: 0, vel: 0, want: 0 };
  private fanIds: string[] = [];
  private flightSpeed = 0; private focusPt = { x: .5, y: .5 };
  private insetsO: Insets = { l: 0, t: 0, r: 0, b: 0 }; private insetsF: Insets = { l: 0, t: 0, r: 0, b: 0 };
  private zs = .9; private calm = false;
  private aktiv = 0; private frames: number[] = [];
  private lastLabels = 0; private frameMs = 0; private gpu = '';
  private ro: ResizeObserver;
  private dotMat!: ShaderMaterial; private dotPts!: Points; private dotA!: PtAttr;
  private pingMat!: ShaderMaterial; private pingPts!: Points; private pingA!: PtAttr;
  private lineMat!: ShaderMaterial; private lineSeg!: LineSegments; private lineA!: { pos: Float32BufferAttribute; col: Float32BufferAttribute; alpha: Float32BufferAttribute };
  private skala = 1;
  private lost = false;
  private compiled = false; private bootMs = 0; private born = performance.now();
  private ready = false; private renderMs = 0; private stepMs = 0; private subMs = 0;
  private fwd = new Vector3(); private rgt = new Vector3(); private upv = new Vector3();
  private cA = new Color(); private vA = new Vector3(); private vB = new Vector3(); private lab: LabelPos[] = []; private tgt0 = new Vector3(); private tgtN = new Vector3();
  private camPose = { pos: new Vector3(), tgt: new Vector3() };
  private fPose = { yaw: 0, pitch: .3, D: 14, tgt: new Vector3(), dx: 0, dy: 0, init: false };

  constructor(canvas: HTMLCanvasElement, host: HTMLElement, tok: Tokens, opts: SceneOpts) {
    this.canvas = canvas; this.host = host; this.o = opts; this.tier = opts.tier; this.tok = tok;
    const cfg = TIERS[this.tier];
    this.calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'default' });
    this.renderer.setClearColor(0x05070c, 1);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = NoToneMapping; this.renderer.toneMappingExposure = 1; // die Tonwertkurve liegt im Abschluss-Shader (post.ts)
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    this.gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unbekannt';
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; this.o.onFallback('Grafikkontext verloren'); });
    this.mood = this.moodT = tok.dunkel ? 0 : 1;
    this.lamps = { key: new DirectionalLight(0xe6efff, 2.1), hemi: new HemisphereLight(0x9fb8e8, 0x1a1e28, .25), rim: new DirectionalLight(0x8fb4ff, 1.0) };
    this.lamps.key.position.set(-6, 9, 7); this.lamps.rim.position.set(7, 2, -8);
    this.scene.add(this.lamps.key, this.lamps.hemi, this.lamps.rim, this.beamsGroup, this.cam);
    this.buildSky(); this.buildPoints(); this.buildCore(); this.buildGround(); this.buildStars();
    this.post = makePost(this.renderer, this.scene, this.cam, { bloomScale: cfg.bloomScale, dof: cfg.dof });
    this.neueLeiter(window.devicePixelRatio || 1);
    this.applyTokens(tok);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
  }

  // ---------- Aufbau ----------
  private sprite(color: number | string, size: number, op: number, tex: Texture = this.glow): Sprite {
    const m = new SpriteMaterial({ map: tex, color: new Color(color), transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: op });
    this.additive.push(m);
    const s = new Sprite(m); s.scale.setScalar(size); return s;
  }

  private buildSky() {
    const cfg = TIERS[this.tier];
    this.tile = buildNoiseTile(this.renderer, cfg.tile);
    this.dome = skyDome(this.tile, this.tier === 'niedrig'); this.dome.mesh.renderOrder = -100; this.dome.mesh.frustumCulled = false; this.scene.add(this.dome.mesh);
    this.env.d = buildEnv(this.renderer, SKY_DUNKEL); this.env.h = buildEnv(this.renderer, SKY_HELL);
    this.scene.environment = this.mood < .5 ? this.env.d : this.env.h; this.envMood = this.mood < .5 ? 0 : 1; this.scene.environmentIntensity = 1;
  }
  ensureOtherMood() { /* beide Umgebungslichter sind bereits gebacken (D1f) */ }

  /** Sternenstaub: sehr feine, schwache Punkte, kaum funkelnd. Kein Staub im Raum, keine Bokeh-Scheiben mehr. */
  private buildStars() {
    const cfg = TIERS[this.tier];
    this.stars = pointLayer(cfg.stars, (_i, o) => {
      const u = Math.random() * 2 - 1, a = Math.random() * 6.2832, r = 80 + Math.random() * 30, s = Math.sqrt(1 - u * u); o.p.set(r * s * Math.cos(a), r * u, r * s * Math.sin(a));
      const m = Math.pow(Math.random(), 4); o.size = .06 + m * .14; const tp = Math.random(); const k = 1.0 + m * 1.4;
      o.col.setRGB(L(.78, 1, tp) * k, L(.86, .92, tp) * k, L(1, .78, tp) * k); o.ph = Math.random();
    }, { additive: false, tw: .32, alpha: 1 });
    this.stars.points.renderOrder = -99.6; this.scene.add(this.stars.points);
    // Funkelsterne: wenige, etwas hellere Punkte mit kräftigem, langsamem Funkeln (feines Funkeln im Hintergrund, ohne Beugungsspitzen)
    this.stars2 = pointLayer(this.tier === 'niedrig' ? 0 : this.tier === 'mittel' ? 40 : 70, (_i, o) => {
      const u = Math.random() * 1.2 - 1, a = Math.random() * 6.2832, r = 80 + Math.random() * 30, s = Math.sqrt(1 - u * u); o.p.set(r * s * Math.cos(a), r * u, r * s * Math.sin(a));
      o.size = .13 + Math.random() * .07; o.col.setRGB(.82 * 1.5, .9 * 1.5, 1.0 * 1.5); o.ph = Math.random();
    }, { additive: false, tw: .55, alpha: 1 });
    this.stars2.points.renderOrder = -99.5; this.scene.add(this.stars2.points);
  }

  /** Satelliten als Punkte (ein Zeichenaufruf), Verbindungslinien im Fokus (ein Zeichenaufruf), Ping-Ringe */
  private buildPoints() {
    const n = 64;
    const mkA = (shape: boolean): PtAttr => ({ pos: new Float32BufferAttribute(new Float32Array(n * 3), 3), col: new Float32BufferAttribute(new Float32Array(n * 3), 3), size: new Float32BufferAttribute(new Float32Array(n), 1), alpha: new Float32BufferAttribute(new Float32Array(n), 1), shape: shape ? new Float32BufferAttribute(new Float32Array(n), 1) : undefined });
    const mk = (a: PtAttr) => {
      const g = new BufferGeometry(); g.setAttribute('position', a.pos); g.setAttribute('aCol', a.col); g.setAttribute('aSize', a.size); g.setAttribute('aAlpha', a.alpha); if (a.shape) g.setAttribute('aShape', a.shape);
      const m = new ShaderMaterial({ vertexShader: DOT_V, fragmentShader: DOT_F, transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { uPx: { value: 1 }, uGlow: { value: 1 }, uOut: { value: 0 } } });
      const p = new Points(g, m); p.frustumCulled = false; this.scene.add(p); return { m, p };
    };
    this.dotA = mkA(true); const d = mk(this.dotA); this.dotMat = d.m; this.dotPts = d.p; this.dotPts.renderOrder = 3;
    this.pingA = mkA(true); const p = mk(this.pingA); this.pingMat = p.m; this.pingPts = p.p; this.pingPts.renderOrder = 2.5; p.m.uniforms.uGlow.value = 0;
    // Ping als Ring
    for (let i = 0; i < n; i++) this.pingA.shape!.setX(i, 4);
    const lg = new BufferGeometry(); this.lineA = { pos: new Float32BufferAttribute(new Float32Array(n * 6), 3), col: new Float32BufferAttribute(new Float32Array(n * 6), 3), alpha: new Float32BufferAttribute(new Float32Array(n * 2), 1) };
    lg.setAttribute('position', this.lineA.pos); lg.setAttribute('aCol', this.lineA.col); lg.setAttribute('aAlpha', this.lineA.alpha);
    this.lineMat = new ShaderMaterial({ vertexShader: LINE_V, fragmentShader: LINE_F, transparent: true, depthWrite: false, blending: AdditiveBlending });
    this.lineSeg = new LineSegments(lg, this.lineMat); this.lineSeg.frustumCulled = false; this.lineSeg.renderOrder = 2.6; this.scene.add(this.lineSeg);
  }

  /** Kern: kleine Perle aus derselben Materialfamilie (dunkles Glas-Metall bzw. Porzellan), Zustand als dünne Lichtkante, die Zahl liegt als Text darüber */
  private buildCore() {
    const group = new Group(); const hi = this.tier !== 'niedrig';
    const mat = new MeshPhysicalMaterial({ color: 0x080a10, metalness: .85, roughness: .3, clearcoat: 1, clearcoatRoughness: .3, anisotropy: .3, envMapIntensity: .8 });
    // D1i Hell: Innenlicht der Perle (Mitte hell, zum Rand tiefer) und perlweißer Randglanz; Dunkel: beide 0 (Werte: stimmung.ts, kern.innen und kern.rand)
    const cInner = { value: new Color() }, cRim = { value: new Color() }, cP = { value: new Vector3(SD.kern.innen.sockel, SD.kern.innen.potenz, SD.kern.rand.potenz) };
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uCI = cInner; sh.uniforms.uCR = cRim; sh.uniforms.uCP = cP;
      sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform vec3 uCI; uniform vec3 uCR; uniform vec3 uCP;\nvoid main() {')
        .replace('#include <opaque_fragment>', 'float cv = saturate(dot(normal, normalize(vViewPosition)));\n  outgoingLight += uCI * (uCP.x + (1.0 - uCP.x) * pow(cv, uCP.y)) + uCR * pow(1.0 - cv, uCP.z);\n#include <opaque_fragment>');
      sh.fragmentShader = schuetzeMaterial(sh.fragmentShader, ShaderChunk.envmap_physical_pars_fragment); // gebürstete Kugel: an den Polen entartet der Tangentenrahmen (schutz.ts)
    };
    const mesh = new Mesh(new SphereGeometry(CORE_R, hi ? 64 : 32, hi ? 40 : 20), mat); group.add(mesh);
    const rimMat = new ShaderMaterial({ vertexShader: RIM_V, fragmentShader: RIM_F, transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { uC: { value: new Color() }, uK: { value: 1.1 }, uP: { value: 3.4 } } });
    this.additive.push(rimMat); group.add(new Mesh(new SphereGeometry(CORE_R * 1.045, hi ? 40 : 20, hi ? 28 : 14), rimMat));
    const halo = this.sprite(0xffb454, 3.0, .16); group.add(halo);
    const ringsMat = new MeshBasicMaterial({ color: 0xffd39a, transparent: true, opacity: .28, blending: AdditiveBlending, depthWrite: false });
    this.additive.push(ringsMat);
    const gyro: Mesh[] = [];
    for (const [rad, rx, rz] of [[.78, 1.15, .2]] as const) { const t = new Mesh(new TorusGeometry(rad, .0045, 6, 140), ringsMat); t.rotation.set(rx, 0, rz); group.add(t); gyro.push(t); }
    this.scene.add(group);
    const K = { cD: SD.kern.c, cH: SH.kern.c };
    const form = { mood: (m: number) => { mat.color.setRGB(L(K.cD[0], K.cH[0], m), L(K.cD[1], K.cH[1], m), L(K.cD[2], K.cH[2], m)); mat.metalness = L(SD.kern.met, SH.kern.met, m); mat.roughness = L(SD.kern.ro, SH.kern.ro, m); mat.clearcoat = 1; mat.envMapIntensity = L(SD.kern.env, SH.kern.env, m);
      const iD = SD.kern.innen, iH = SH.kern.innen, rD = SD.kern.rand, rH = SH.kern.rand;
      cP.value.set(L(iD.sockel, iH.sockel, m), L(iD.potenz, iH.potenz, m), L(rD.potenz, rH.potenz, m));
      cInner.value.setRGB(L(iD.c[0] * iD.k, iH.c[0] * iH.k, m), L(iD.c[1] * iD.k, iH.c[1] * iH.k, m), L(iD.c[2] * iD.k, iH.c[2] * iH.k, m));
      cRim.value.setRGB(L(rD.c[0] * rD.k, rH.c[0] * rH.k, m), L(rD.c[1] * rD.k, rH.c[1] * rH.k, m), L(rD.c[2] * rD.k, rH.c[2] * rH.k, m)); } };
    this.core = { group, mesh, mat, rimMat, halo, gyro, ringsMat, c: new Color(0xffb454), k: 1, form };
  }

  private buildGround() {
    const uAg = Array.from({ length: 5 }, () => new Vector3()); const uAc = Array.from({ length: 5 }, () => new Color());
    this.ground = new ShaderMaterial({
      vertexShader: GROUND_V, fragmentShader: GROUND_F, transparent: true, depthWrite: false, side: DoubleSide,
      uniforms: { uInk: { value: new Color(0xf2f5f3) }, uK: { value: 1 }, uMood: { value: 0 }, uAg: { value: uAg }, uAc: { value: uAc }, uShade: { value: new Color(.16, .13, .10) }, uFade: { value: 13 }, uTintS: { value: SD.boden.ton }, uTintK: { value: SD.boden.tonK }, uPool: { value: SD.boden.lichtfleck } },
    });
    this.groundMesh = new Mesh(new PlaneGeometry(34, 34, 1, 1), this.ground);
    this.groundMesh.rotation.x = -Math.PI / 2; this.groundMesh.position.y = GROUND_Y; this.groundMesh.renderOrder = -2;
    this.scene.add(this.groundMesh);
  }

  // ---------- Tokens und Stimmung ----------
  applyTokens(tok: Tokens) {
    this.tok = tok; const dark = tok.dunkel;
    this.moodT = dark ? 0 : 1; if (this.t < .1) this.mood = this.moodT;
    (this.ground.uniforms.uInk.value as Color).set(tok.ink);
    for (const a of this.agents) this.tintAgent(a, true);
    this.kick(2);
  }
  /** Stetig überblendete Größen der Stimmung (m = 0 … 1) auf Szene, Nachbearbeitung und Mischmodi anwenden */
  private applyMood(m: number) {
    const dark = m < .5; const M = MOOD;
    const blend = dark ? AdditiveBlending : NormalBlending;
    for (const mt of this.additive) { if (mt.blending !== blend) { mt.blending = blend; mt.needsUpdate = true; } }
    for (const mt of [this.dotMat, this.pingMat, this.lineMat]) { if (mt.blending !== blend) { mt.blending = blend; mt.needsUpdate = true; } }
    if (this.ground.blending !== blend) { this.ground.blending = blend; this.ground.needsUpdate = true; }
    this.ground.uniforms.uMood.value = m; this.ground.uniforms.uK.value = L(1, 1, m);
    this.dotMat.uniforms.uGlow.value = L(SD.punkte.hof, SH.punkte.hof, m); this.dotMat.uniforms.uOut.value = L(SD.punkte.kontur, SH.punkte.kontur, m);
    this.lamps.hemi.intensity = L(M.hemi[0], M.hemi[1], m); this.lamps.key.intensity = L(M.key[0], M.key[1], m); this.lamps.rim.intensity = L(M.rim[0], M.rim[1], m);
    this.scene.environmentIntensity = L(M.env[0], M.env[1], m);
    // Himmel: Verlauf, zwei Nebelschichten, Funkeln und ein weiches Licht, stetig überblendet
    const u = this.dome.mat.uniforms; const a = SKY_DUNKEL, b = SKY_HELL;
    const mc = (k: 'top' | 'bot' | 'glow', t: Color) => t.setRGB(L(a[k][0], b[k][0], m), L(a[k][1], b[k][1], m), L(a[k][2], b[k][2], m));
    const mv = (k: 'a' | 'b' | 'w', t: Vector3) => t.set(L(a[k][0], b[k][0], m), L(a[k][1], b[k][1], m), L(a[k][2], b[k][2], m));
    mc('top', u.uTop.value as Color); mc('bot', u.uBot.value as Color); mc('glow', u.uGlow.value as Color); u.uGlowA.value = L(a.glowA, b.glowA, m);
    mv('a', u.uA.value as Vector3); mv('b', u.uB.value as Vector3); mv('w', u.uW.value as Vector3);
    u.uGain.value = L(a.gain, b.gain, m); u.uWisp.value = L(a.wisp, b.wisp, m);
    { // D1h: Verlauf der Morgendämmerung und Lichtbänder (Dunkel: Stärke 0)
      const mc2 = (k: 'cool' | 'pearl' | 'warm' | 'beam', t: Color) => t.setRGB(L(a[k][0], b[k][0], m), L(a[k][1], b[k][1], m), L(a[k][2], b[k][2], m));
      mc2('cool', u.uCool.value as Color); mc2('pearl', u.uPearl.value as Color); mc2('warm', u.uWarm.value as Color); mc2('beam', u.uBeam.value as Color); u.uGradK.value = L(a.gradK, b.gradK, m); u.uBeamK.value = L(a.beamK, b.beamK, m);
      // D1i: Hochformat (Handy): unten leichter und kühler, weniger Pfirsich. 0 ab Seitenverhältnis 1,05 (quer), 1 ab 0,55 (390 × 844)
      const hoch = MathUtils.clamp((1.05 - this.w / Math.max(1, this.h)) / .5, 0, 1);
      u.uPort.value = hoch * L(a.hoch.anteil, b.hoch.anteil, m); (u.uWarmP.value as Color).setRGB(L(a.hoch.warm[0], b.hoch.warm[0], m), L(a.hoch.warm[1], b.hoch.warm[1], m), L(a.hoch.warm[2], b.hoch.warm[2], m));
      (u.uA.value as Vector3).multiplyScalar(1 - L(a.hoch.schleier, b.hoch.schleier, m) * hoch); (u.uBeam.value as Color).multiplyScalar(1 - L(a.hoch.band, b.hoch.band, m) * hoch); }
    const want = m < .5 ? 'd' : 'h';
    if (this.env[want] && this.envMood !== (m < .5 ? 0 : 1)) { this.scene.environment = this.env[want]; this.envMood = m < .5 ? 0 : 1; }
    const fin = this.post.fin.uniforms;
    {
      fin.uExp.value = L(M.exposure[0], M.exposure[1], m); fin.uMood.value = m; fin.uVig.value = L(M.vig[0], M.vig[1], m); fin.uGrain.value = L(M.grain[0], M.grain[1], m); fin.uCA.value = L(M.ca[0], M.ca[1], m); fin.uSat.value = L(M.sat[0], M.sat[1], m);
      (fin.uVigCol.value as Color).setRGB(L(SD.nach.vigCol[0], SH.nach.vigCol[0], m), L(SD.nach.vigCol[1], SH.nach.vigCol[1], m), L(SD.nach.vigCol[2], SH.nach.vigCol[2], m));
      this.post.bloom.strength = L(M.bloom[0], M.bloom[1], m); this.post.bloom.radius = L(M.bloomR[0], M.bloomR[1], m); this.post.bloom.threshold = L(M.bloomT[0], M.bloomT[1], m);
    }
    const stern = L(SD.sterne, SH.sterne, m);
    this.stars.points.visible = stern > .03; this.stars.mat.uniforms.uAlpha.value = stern;
    const funkel = L(SD.funkel.deckkraft, SH.funkel.deckkraft, m); // D1h: in Hell bleiben die Funkelpunkte als zarter Lichtstaub (größer, siehe step)
    this.stars2.points.visible = funkel > .03; this.stars2.mat.uniforms.uAlpha.value = funkel;
    famEdge.light.value.setRGB(L(SD.kante.licht[0], SH.kante.licht[0], m), L(SD.kante.licht[1], SH.kante.licht[1], m), L(SD.kante.licht[2], SH.kante.licht[2], m)); famEdge.dark.value = L(SD.kante.dunkel, SH.kante.dunkel, m); famEdge.pw.value = L(SD.kante.potenz, SH.kante.potenz, m);
    for (const a2 of this.agents) this.moodAgent(a2, m);
    this.core.form.mood(m);
    this.core.ringsMat.opacity = L(SD.kern.ringe, SH.kern.ringe, m);
    this.core.halo.visible = true; // D1i: auch in Hell (Hof des Innenlichts)
    this.groundMesh.visible = true;
    (this.ground.uniforms.uShade.value as Color).setRGB(L(SD.boden.schatten[0], SH.boden.schatten[0], m), L(SD.boden.schatten[1], SH.boden.schatten[1], m), L(SD.boden.schatten[2], SH.boden.schatten[2], m));
    this.ground.uniforms.uTintS.value = L(SD.boden.ton, SH.boden.ton, m); this.ground.uniforms.uTintK.value = L(SD.boden.tonK, SH.boden.tonK, m); this.ground.uniforms.uPool.value = L(SD.boden.lichtfleck, SH.boden.lichtfleck, m);
  }
  private moodAgent(a: AgentObj, m: number) {
    a.form.mood(m);
    a.idc.copy(a.fD).lerp(a.fH, m); // D1h: hell = satter Körperton der Identität (Dunkel: Akzentfarbe, unverändert)
    const mt = m < .5 ? SD.mantel : SH.mantel;
    a.rimMat.uniforms.uK.value = L(SD.mantel.staerke, SH.mantel.staerke, m); a.rimMat.uniforms.uP.value = L(SD.mantel.potenz, SH.mantel.potenz, m); (a.rimMat.uniforms.uC.value as Color).copy(a.idc).lerp(WEISS, mt.weiss).multiplyScalar(mt.faktor);
    const blend = m < .5 ? AdditiveBlending : NormalBlending; if (a.rimMat.blending !== blend) { a.rimMat.blending = blend; a.rimMat.needsUpdate = true; }
  }
  /** Zustandsfarbe: nur „wartet“ (Bernstein) und „Fehler“ (Rot) haben eine eigene Farbe; „arbeitet“ trägt die Akzentfarbe des Agenten; bereit und still sind neutral */
  private stateColor(ao: AgentObj, z: ZustandS, over = false) {
    if (z === 'wartet') return new Color(over ? this.tok.fehler : this.tok.wartet);
    if (z === 'fehler') return new Color(this.tok.fehler);
    if (z === 'arbeitet') return ao.idc.clone();
    return new Color(this.tok.ink);
  }

  // ---------- Daten ----------
  setData(agents: SceneAgent[], objs: OrbitObj[], lage: { wartet: number; ueber: number }) {
    this.lage = lage;
    if (this.agents.length !== agents.length) { for (const a of this.agents) this.scene.remove(a.g); this.agents = []; this.buildAgents(agents); this.buildBeams(agents); }
    agents.forEach((a, i) => { const ao = this.agents[i]; const prev = ao.a; ao.a = a; ao.fD.set(a.idt.farbe[0]); ao.fH.set(a.idt.farbe[2]); if (prev.zustand !== a.zustand || prev.ueber !== a.ueber) this.tintAgent(ao, false); if (prev.offen !== a.offen) this.buildBeams(agents); });
    const idx = new Map(agents.map((a, i) => [a.id, i]));
    const list = objs.slice(0, TIERS[this.tier].maxObj);
    const want = new Set(list.map((o) => o.id));
    for (const [id, s] of this.sats) if (!want.has(id)) s.weg = true;
    const rank = new Map<string, number>(); const cnt = new Map<string, number>();
    // D1j-Übergang: Punkte kreisen um ihr Projekt (gruppe); der HQ-Ring kommt mit Aufgabe 6, bis dahin bleiben Punkte ohne Projekt nur in der Liste
    for (const o of [...list].sort((a, b) => a.alter - b.alter)) { if (!o.neu) continue; const c = cnt.get(o.gruppe) ?? 0; rank.set(o.id, c); cnt.set(o.gruppe, c + 1); }
    for (const o of list) {
      const ai = idx.get(o.gruppe); if (ai === undefined) { const alt = this.sats.get(o.id); if (alt) alt.weg = true; continue; }
      const ex = this.sats.get(o.id);
      if (ex) { ex.o = o; ex.weg = false; ex.agentIdx = ai; ex.rankNeu = rank.get(o.id) ?? 99; this.placeSat(ex); continue; }
      this.addSat(o, ai, rank.get(o.id) ?? 99);
    }
    this.kick(1.2);
  }

  private buildAgents(list: SceneAgent[]) {
    const hi = this.tier !== 'niedrig';
    list.forEach((a, i) => {
      const pos = agentPos(i, this.zs);
      const g = new Group(); g.position.copy(pos);
      const rimMat = new ShaderMaterial({ vertexShader: RIM_V, fragmentShader: RIM_F, transparent: true, depthWrite: false, blending: AdditiveBlending, uniforms: { uC: { value: new Color(.7, .85, 1) }, uK: { value: .5 }, uP: { value: 4.2 } } });
      this.additive.push(rimMat);
      const form = buildAgentForm(a.idt, { hi, rimMat });
      const heartMat = new MeshBasicMaterial({ color: 0xffffff }); const heart = new Mesh(new SphereGeometry(AGENT_R * .1, 16, 12), heartMat); heart.visible = form.herz > 0;
      const mkRing = (rad: number, tube: number) => {
        const m = new ShaderMaterial({ vertexShader: RING_V, fragmentShader: RING_F, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, uniforms: { uC: { value: new Color() }, uArc: { value: 1 }, uSpin: { value: 0 }, uDash: { value: 0 }, uA: { value: 1 } } });
        this.additive.push(m);
        const mesh = new Mesh(new TorusGeometry(rad, tube, 8, 128), m); mesh.rotation.x = .92; mesh.rotation.y = .1; return { mesh, m };
      };
      const r1 = mkRing(AGENT_R * 1.62, .0075); const r2 = mkRing(AGENT_R * 1.62, .0055);
      const halo = this.sprite(0xffffff, 2.2, .1); const ping = this.sprite(0xffffff, 1.4, 0, this.ringT); ping.visible = false;
      g.add(form.group, heart, r1.mesh, r2.mesh, halo, ping); this.scene.add(g);
      this.agents.push({ a, idx: i, g, form, heart, heartMat, rimMat, ring: r1.mesh, ringMat: r1.m, ring2: r2.mesh, ring2Mat: r2.m, halo, ping, pos, c: new Color(), cur: new Color(), k: 1, pulse: 0, pingT: -1, slow: 1, hl: 0, dim: 1, idc: new Color(), arb: 0, beat: 0, fD: new Color(a.idt.farbe[0]), fH: new Color(a.idt.farbe[2]) });
      this.moodAgent(this.agents[i], this.mood); this.tintAgent(this.agents[i], true);
    });
  }

  private tintAgent(ao: AgentObj, jump: boolean) {
    const z = ao.a.zustand; const c = this.stateColor(ao, z, ao.a.ueber);
    ao.c.copy(c); if (jump) ao.cur.copy(c);
    const rm = ao.ringMat, r2 = ao.ring2Mat;
    (rm.uniforms.uC.value as Color).copy(c); (r2.uniforms.uC.value as Color).copy(c);
    rm.uniforms.uArc.value = z === 'arbeitet' ? .42 : 1; rm.uniforms.uDash.value = z === 'still' ? 26 : 0;
    r2.uniforms.uArc.value = 1; r2.uniforms.uDash.value = 0;
    ao.k = z === 'wartet' || z === 'fehler' ? 1 : z === 'arbeitet' ? .75 : z === 'bereit' ? .4 : .22;
    (ao.halo.material as SpriteMaterial).color.copy(ao.idc); (ao.ping.material as SpriteMaterial).color.copy(c);
    this.core.c.set(this.lage.ueber ? this.tok.fehler : this.lage.wartet ? this.tok.wartet : this.tok.ink);
  }

  private buildBeams(agents: SceneAgent[]) {
    // Neuaufbau (Hochformat, Zahl offener Fragen): alte Materialien aus der Liste der Mischmodi nehmen und freigeben, sonst wächst sie mit jedem Aufbau
    const alt = new Set<Material>();
    for (const b of this.beams) { this.beamsGroup.remove(b.mesh); b.mesh.geometry.dispose(); alt.add(b.mat); for (const s of b.sparks) { this.beamsGroup.remove(s); alt.add(s.material); } }
    if (alt.size) { this.additive = this.additive.filter((m) => !alt.has(m)); for (const m of alt) m.dispose(); }
    this.beams = [];
    agents.forEach((a, i) => {
      if (a.offen <= 0 || !this.agents[i]) return;
      const p = this.agents[i].pos; const from = p.clone(); const to = new Vector3(0, 0, 0);
      const dir = to.clone().sub(from).normalize(); from.addScaledVector(dir, AGENT_R * 1.7); to.addScaledVector(dir, -CORE_R * 1.25);
      const mid = from.clone().lerp(to, .5); mid.y += .7;
      const curve = new QuadraticBezierCurve3(from, mid, to);
      const mat = new ShaderMaterial({ vertexShader: RING_V, fragmentShader: BEAM_F, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, uniforms: { uC: { value: new Color(a.ueber ? this.tok.fehler : this.tok.wartet) }, uTime: { value: 0 }, uA: { value: 1 } } });
      this.additive.push(mat);
      const mesh = new Mesh(new TubeGeometry(curve, 56, .009, 6, false), mat);
      this.beamsGroup.add(mesh);
      const sparks = [0].map(() => { const s = this.sprite(a.ueber ? this.tok.fehler : this.tok.wartet, .22, .8); this.beamsGroup.add(s); return s; });
      this.beams.push({ agent: i, mesh, mat, sparks, curve, over: a.ueber });
    });
  }

  private addSat(o: OrbitObj, ai: number, rank: number) {
    const sat: Sat = { o, col: new Color(), agentIdx: ai, phase: hash(o.id) * 6.283, tilt: (hash(o.id + 't') - .5) * 1.2, node: hash(o.id + 'n') * 6.283, r: 1, omega: 0, vis: 0, zielVis: 1, dim: 1, puls: 0, spawn: 0, sel: 0, hover: 0, weg: false, fan: 0, fanIdx: -1, fanRate: 3.4 + hash(o.id + 'f') * 1.8, sx: -99, sy: -99, sr: 0, sz: 0, wp: new Vector3(), rankNeu: rank };
    this.placeSat(sat); this.sats.set(o.id, sat);
    sat.spawn = this.t > 0.5 ? 1e-3 : 1;
    if (this.t > .5) sat.puls = 1.2;
  }
  private placeSat(s: Sat) { s.r = abstandRuhig(s.o.alter); s.omega = .34 * Math.pow(1.0 / s.r, 1.5) * (hash(s.o.id + 'd') > .5 ? 1 : -1); }

  // ---------- Steuerung von außen ----------
  setHighlight(ids: Set<string> | null) { this.hl = ids && ids.size ? ids : null; this.kick(3); }
  setKinds(k: Set<OrbitArt> | null) { this.kinds = k && k.size ? k : null; this.kick(1); }
  select(id: string | null) { this.selId = id; this.kick(4); }
  hoverSet(id: string | null) { if (id !== this.hoverId) { this.hoverId = id; this.kick(2); } }
  /** Kamera fährt mäßig zu einem Agenten, seine Objekte erscheinen als Punkte mit Verbindung (ids, geordnet). null = zurück in die Übersicht. */
  setFocus(agentId: string | null, fanIds: string[] = []) {
    this.fanIds = fanIds;
    if (agentId === null) { this.fcs.want = 0; this.kick(3); return; }
    const i = this.agents.findIndex((a) => a.a.id === agentId); if (i < 0) return;
    if (this.fcs.agent !== i && this.fcs.amt > .05) { this.fcs.last = i; } // Wechsel zwischen Agenten: Fahrt geht weiter
    this.fcs.agent = i; this.fcs.want = 1; this.kick(4);
  }
  setFan(ids: string[]) { this.fanIds = ids; }
  focusObj(id: string) { const s = this.sats.get(id); if (!s) return; this.setFocus(this.agents[s.agentIdx]?.a.id ?? null, this.fanIds); s.puls = 3; }
  pingAgent(id: string) { const a = this.agents.find((x) => x.a.id === id); if (a) { a.pingT = 0; this.kick(2.5); } }
  setInsets(overview: Insets, focus: Insets) { this.fitCache.clear(); this.mixCache.clear(); this.insetsO = overview; this.insetsF = focus; this.updateCam(0, true); this.kick(.6); }
  /** Ziehen (CSS-Pixel seit dem letzten Aufruf): Trägheit entsteht aus der Geschwindigkeit beim Loslassen */
  drag(dx: number, dy: number, dt: number) {
    if (this.fcs.want > 0) return;
    const k = .0062; this.yaw = MathUtils.clamp(this.yaw + dx * k * this.softLimit(this.yaw, .95, dx), -1.1, 1.1); this.pitchU = MathUtils.clamp(this.pitchU - dy * k * .35, -.2, .22);
    const inst = dx * k / Math.max(.008, dt); this.yawV = this.yawV * .55 + inst * .45; this.lastInput = this.t; this.kick(3);
  }
  dragEnd() { this.lastInput = this.t; this.kick(5); }
  wheel(dy: number) { this.zoomT = MathUtils.clamp(this.zoomT * Math.exp(dy * .0012), .8, 1.18); this.lastInput = this.t; this.kick(2); }
  private softLimit(y: number, lim: number, dx: number) { const out = Math.abs(y) / lim; return (Math.sign(y) === Math.sign(dx) && out > .6) ? Math.max(.15, 1 - (out - .6) * 2.2) : 1; }
  pointer(x: number, y: number, active: boolean) { this.ptr.x = x; this.ptr.y = y; this.ptr.active = active; this.kick(2); }
  pick(x: number, y: number, radius: number): string | null {
    let best: string | null = null; let bd = radius;
    for (const s of this.sats.values()) {
      if (s.weg || s.vis < .3 || s.dim < .2) continue;
      const d = Math.hypot(s.sx - x, s.sy - y) - 3;
      if (d < bd) { bd = d; best = s.o.id; }
    }
    return best;
  }
  agentOfSat(id: string): string | null { const s = this.sats.get(id); return s ? this.agents[s.agentIdx]?.a.id ?? null : null; }
  satScreen(id: string) { const s = this.sats.get(id); return s ? { x: s.sx, y: s.sy } : null; }
  ids(): string[] { return [...this.sats.keys()]; }
  focusAmt() { return this.fcs.amt; }
  /** Bildschirmanteil des Agenten im Fokus (Durchmesser / kleinere Seite des Bildes), nur zur Prüfung */
  focusShare() { const a = this.fcs.agent >= 0 ? this.agents[this.fcs.agent] : null; if (!a) return 0; const r = this.pxR(a.g.position, AGENT_R * 1.0); return (2 * r) / Math.min(this.w, this.h); }
  stats(): Stats { const nowT = performance.now(); return { fps: this.frames.filter((t) => nowT - t < 1000).length, tier: this.tier, stufe: this.quali.stufe, calls: this.renderer.info.render.calls, tris: this.renderer.info.render.triangles, dpr: this.dpr, frameMs: this.frameMs, bootMs: this.bootMs, renderMs: this.renderMs, stepMs: this.stepMs, subMs: this.subMs, gpu: this.gpu, post: true }; }
  kick(sec: number) { this.aktiv = Math.max(this.aktiv, sec); this.wake(); }
  /** Stimmung sofort (Aufnahme/Screenshots) statt weich */
  snapMood() { this.mood = this.moodT; this.kick(1); }

  // ---------- Größe, Schleife ----------
  /** Leiter der Qualitätsstufen für dieses Gerät (neu, wenn sich die Pixeldichte des Bildschirms ändert: anderer Monitor, Zoom) */
  private neueLeiter(dev: number) {
    const cfg = TIERS[this.tier]; const alt = this.quali?.stufe ?? 0; this.devDpr = dev;
    this.quali = new Qualitaet(leiter({ geraetDpr: dev, dprMax: cfg.dpr, bloom: cfg.bloom, dof: cfg.dof > 0, fps: cfg.fps }));
    if (alt) this.quali.setze(alt);
    this.post.setEffekte(this.quali.aktuell.bloom, this.quali.aktuell.dof);
  }
  resize() {
    const r = this.host.getBoundingClientRect(); const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    const dev = window.devicePixelRatio || 1; if (dev !== this.devDpr) this.neueLeiter(dev);
    const dpr = this.quali.aktuell.dpr * this.skala;
    // Nichts geändert (der ResizeObserver meldet sich auch ohne Änderung): Leinwand nicht anfassen. setSize leert sie, und bis zum nächsten
    // gezeichneten Bild stünde sie schwarz da.
    const groesse = `${w}x${h}@${dpr}`; if (groesse === this.groesse) return; this.groesse = groesse;
    this.w = w; this.h = h; this.dpr = dpr;
    this.fitCache.clear(); this.mixCache.clear();
    this.renderer.setPixelRatio(this.dpr); this.renderer.setSize(this.w, this.h, false);
    this.post.setSize(this.w, this.h, this.dpr);
    this.quali.unterbrich();
    this.cam.aspect = this.w / this.h;
    const portrait = MathUtils.clamp((1.15 - this.w / this.h) / .6, 0, 1);
    const zs = MathUtils.lerp(.9, 1.22, portrait);
    if (Math.abs(zs - this.zs) > .01) { this.zs = zs; this.agents.forEach((a, i) => { a.pos.copy(agentPos(i, zs)); }); if (this.agents.length) this.buildBeams(this.agents.map((a) => a.a)); }
    this.updateCam(0, true); this.kick(.5);
    this.zeichneSofort();
  }
  /** Nach einer Größenänderung sofort neu zeichnen: Die Leinwand ist nach setSize leer (schwarz), und der Browser zeigt sie noch in diesem Bild.
   *  Der ResizeObserver läuft nach der Bildschleife; ohne dies bliebe die Szene ein Bild lang schwarz, bei gedrosselter Schleife (Ruhe) länger. */
  private zeichneSofort() {
    if (!this.ready || this.lost) return;
    this.step(0); this.post.render(0);
  }
  private free(f: number) { // freier Bildausschnitt (CSS-Pixel) zwischen Übersicht und Fokus
    const a = this.insetsO, b = this.insetsF; const m = (x: number, y: number) => x + (y - x) * f;
    const l = m(a.l, b.l), t = m(a.t, b.t), r = m(a.r, b.r), bo = m(a.b, b.b);
    return { l, t, w: Math.max(80, this.w - l - r), h: Math.max(80, this.h - t - bo) };
  }
  private fitOverview(): number {
    const f = this.free(0); const tf = Math.tan(MathUtils.degToRad(30) / 2);
    const portrait = MathUtils.clamp((1.15 - this.w / this.h) / .6, 0, 1);
    const halfW = RING * MathUtils.lerp(1, .84, portrait) + MathUtils.lerp(1.15, .95, portrait), halfH = RING * this.zs * Math.sin(MathUtils.lerp(.55, .92, portrait)) + 1.7;
    return Math.max(halfW / (tf * f.w / this.h), halfH / (tf * f.h / this.h));
  }
  private pitchNow = .6;
  closeUp = false;
  /** Kameraabstand im Fokus (D1f): Erst wird so weit weg gerechnet, dass die ganze Bahn ins (schmalere) freie Rechteck passt, dann nur MÄSSIG heran
   *  (Desktop 1,55-fach, Handy 2-fach). So bleibt der Agent höchstens etwa ein Fünftel bis ein Viertel der kleineren Bildseite groß und die Nachbarn bleiben im Bild. */
  private fitFocus(): number {
    const f = this.free(1); const tf = Math.tan(MathUtils.degToRad(30) / 2);
    const portrait = MathUtils.clamp((1.15 - this.w / this.h) / .6, 0, 1);
    const halfW = RING * MathUtils.lerp(1, .84, portrait) + MathUtils.lerp(1.15, .95, portrait), halfH = RING * this.zs * Math.sin(MathUtils.lerp(.42, .46, portrait)) + 1.7;
    const Dfit = Math.max(halfW / (tf * f.w / this.h), halfH / (tf * f.h / this.h));
    if (this.closeUp) return this.fitOverview() / 6;
    return Dfit / MathUtils.lerp(1.55, ZOOM_MOBIL, portrait);
  }
  /** Desktop (D1g): kleinster Kameraabstand, bei dem ALLE Agenten samt Zustandsring und Etikett im freien Rechteck des Fokus liegen (nichts am Rand abgeschnitten).
   *  Rechnet mit einer Hilfskamera und Bisektion; Ergebnis wird je Agent und Bildgröße zwischengespeichert. */
  private fitCam = new PerspectiveCamera(30, 1, .1, 200); private fitCache = new Map<string, Fit>(); private mixCache = new Map<string, Fit & { mix: number }>(); private fitV = new Vector3();
  /** Liefert Abstand D und die Bildverschiebung (dx, dy in Pixeln), mit der die Ausdehnung aller Agenten mittig im freien Rechteck liegt. */
  private fitAll(yaw: number, pitch: number, tgt: Vector3, key: string, idx: number): Fit {
    const hit = this.fitCache.get(key); if (hit) return hit;
    const f = this.free(1); const cam = this.fitCam; cam.fov = FOCUS_FOV; const gap = PANEL_GAP; cam.aspect = this.w / this.h; cam.updateProjectionMatrix();
    const ringU = AGENT_R * 1.7; let lo = 4, hi = 80; let res: Fit = { D: 80, dx: 0, dy: 0 };
    const ext = (D: number): Fit & { ok: boolean } => {
      cam.position.set(tgt.x + D * Math.sin(yaw) * Math.cos(pitch), tgt.y + D * Math.sin(pitch), tgt.z + D * Math.cos(yaw) * Math.cos(pitch)); cam.up.set(0, 1, 0); cam.lookAt(tgt); cam.updateMatrixWorld();
      const k = cam.projectionMatrix.elements[5] * this.h * .5; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (const a of this.agents) {
        const p = this.fitV.copy(a.pos).project(cam); const dist = cam.position.distanceTo(a.pos); const rp = (k * ringU) / dist;
        const mx = Math.max(rp, 66) + 8; const sx = p.x * this.w * .5, sy = -p.y * this.h * .5;
        x0 = Math.min(x0, sx - mx); x1 = Math.max(x1, sx + mx); y0 = Math.min(y0, sy - rp * .7 - 30); y1 = Math.max(y1, sy + rp * .7 + 48);
      }
      return { ok: x1 - x0 <= f.w - gap && y1 - y0 <= f.h, D, dx: -(x0 + x1) / 2 - gap / 2, dy: -(y0 + y1) / 2 };
    };
    for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; const r = ext(mid); if (r.ok) { hi = mid; res = r; } else lo = mid; }
    // Obergrenze: der Agent im Fokus soll auf großen Bildern nicht über MAX_SHARE der kleineren Bildseite wachsen (moderater Fokus)
    for (let i = 0; i < 8; i++) {
      const r = ext(hi); const k = cam.projectionMatrix.elements[5] * this.h * .5; const share = (2 * k * AGENT_R) / cam.position.distanceTo(this.agents[idx].pos) / Math.min(this.w, this.h);
      res = r; if (share <= MAX_SHARE) break; hi *= Math.max(1.02, share / MAX_SHARE);
    }
    this.fitCache.set(key, res); return res;
  }
  /** Zielpose der Fokusfahrt: Kamera steht außen, schaut zwischen Agent und Kern; Desktop: alle Nachbarn bleiben vollständig im Bild */
  private focusPose(i: number) {
    const ag = this.agents[i]; const p = ag.pos; const out = Math.atan2(p.x, p.z);
    const yaw1 = out + (Math.abs(p.x) < .2 ? .35 : Math.sign(p.x) * -.35);
    const portrait = MathUtils.clamp((1.15 - this.w / this.h) / .6, 0, 1);
    const pitch = MathUtils.lerp(.34, .46, portrait) + (p.z < -1 ? .06 : 0);
    const mk = (mix: number) => new Vector3(p.x * mix, 0.1 + (ag.g.position.y - .1) * mix, p.z * mix);
    let D: number; let tgt: Vector3; let dx = 0, dy = 0;
    if (this.closeUp || portrait > .5) { tgt = mk(this.closeUp ? 1 : .66); D = this.fitFocus(); } // Handy: feste Zoomstufe (die Nachbarn zeigt die Mini-Karte), Begründung in SPEC 3.1
    else { // Desktop: den Zielpunkt zwischen Kern und Agent wählen, bei dem die Kamera am nächsten heran darf und trotzdem alles im Bild bleibt
      const key = `${i}|${this.w}|${this.h}|${this.zs.toFixed(2)}|${this.insetsF.r}|${this.insetsF.l}`; const hit = this.mixCache.get(key);
      if (hit) { tgt = mk(hit.mix); D = hit.D; dx = hit.dx; dy = hit.dy; }
      else {
        let best: Fit & { mix: number } = { mix: FOCUS_MIX, D: 1e9, dx: 0, dy: 0 };
        for (let mix = .2; mix <= .81; mix += .1) { const r = this.fitAll(yaw1, pitch, mk(mix), key + '|' + mix.toFixed(1), i); if (r.D < best.D - .01) best = { ...r, mix }; }
        best.D = Math.max(best.D * FOCUS_PAD, 6); this.mixCache.set(key, best); tgt = mk(best.mix); D = best.D; dx = best.dx; dy = best.dy;
      }
    }
    return { yaw: yaw1, pitch, D, tgt, dx, dy };
  }
  private updateCam(dt: number, snap = false) {
    const k = snap ? 1 : 1 - Math.exp(-dt * 5);
    // Trägheit: Geschwindigkeit klingt aus; danach sanfte Rückkehr zur Mitte
    if (!snap && this.fcs.want === 0) {
      if (this.t - this.lastInput > .06) { this.yaw += this.yawV * dt; this.yawV *= Math.exp(-2.4 * dt); }
      if (this.t - this.lastInput > 4 && !this.ptr.active) { this.yaw = damp(this.yaw, 0, .55, dt); this.pitchU = damp(this.pitchU, 0, .6, dt); }
      if (Math.abs(this.yaw) > 1.0) this.yawV *= Math.exp(-6 * dt);
    }
    if (this.ptr.active && this.t - this.lastInput > .5 && this.fcs.want === 0) { this.yaw = damp(this.yaw, this.ptr.x * .3, 3, dt); this.pitchU = damp(this.pitchU, -this.ptr.y * .07, 3, dt); }
    // Fokus: gedämpfte Feder (kein Überschwingen); bei reduzierter Bewegung sofort
    const om = this.calm ? 60 : 6.2, ze = .93; const target = this.fcs.want;
    if (snap) { this.fcs.amt = target; this.fcs.vel = 0; } else {
      const acc = om * om * (target - this.fcs.amt) - 2 * ze * om * this.fcs.vel; this.fcs.vel += acc * dt; this.fcs.amt += this.fcs.vel * dt;
      this.fcs.amt = MathUtils.clamp(this.fcs.amt, -0.02, 1.02);
    }
    const e = MathUtils.clamp(this.fcs.amt, 0, 1); this.flightSpeed = damp(this.flightSpeed, Math.abs(this.fcs.vel), 6, dt || .016);
    if (this.fcs.want === 0 && this.fcs.amt < .003 && !snap) { this.fcs.agent = -1; this.fPose.init = false; }
    this.zoom += (this.zoomT - this.zoom) * k;
    const sway = this.calm ? 0 : Math.sin(this.t * .13) * .05, swayP = this.calm ? 0 : Math.sin(this.t * .1 + 1) * .012;
    const portrait = MathUtils.clamp((1.15 - this.w / this.h) / .6, 0, 1);
    const yaw0 = this.yaw + sway, pitch0 = MathUtils.lerp(.55, .92, portrait) + this.pitchU + swayP, D0 = this.fitOverview() * this.zoom, tgt0 = this.tgt0.set(0, .05, 0);
    let yaw = yaw0, pitch = pitch0, D = D0; const tgt = this.tgtN.copy(tgt0); let fov = 30;
    const fpJetzt = this.fcs.agent >= 0 ? this.focusPose(this.fcs.agent) : null; // einmal je Bild (vorher zweimal gerechnet)
    if (fpJetzt && e > 0) {
      const fp = fpJetzt; const s = e; const P = this.fPose;
      if (!P.init || snap) { P.yaw = fp.yaw; P.pitch = fp.pitch; P.D = fp.D; P.tgt.copy(fp.tgt); P.dx = fp.dx; P.dy = fp.dy; P.init = true; }
      else { const kk = 1 - Math.exp(-dt * 4.2); P.yaw += angDiff(P.yaw, fp.yaw) * kk; P.pitch += (fp.pitch - P.pitch) * kk; P.D += (fp.D - P.D) * kk; P.tgt.lerp(fp.tgt, kk); P.dx += (fp.dx - P.dx) * kk; P.dy += (fp.dy - P.dy) * kk; }
      yaw = yaw0 + angDiff(yaw0, P.yaw) * s; pitch = MathUtils.lerp(pitch0, P.pitch, s); D = MathUtils.lerp(D0, P.D, s) * (1 + .06 * Math.sin(Math.PI * Math.min(1, s)));
      tgt.lerp(P.tgt, s); fov = MathUtils.lerp(30, this.closeUp || portrait > .5 ? 30 : FOCUS_FOV, this.smooth(s)) + 3 * Math.sin(Math.PI * Math.min(1, s));
      yaw += (this.calm ? 0 : Math.sin(this.t * .2) * .01) * s;
    }
    this.pitchNow = pitch; this.cam.fov = fov;
    this.cam.position.set(tgt.x + D * Math.sin(yaw) * Math.cos(pitch), tgt.y + D * Math.sin(pitch) + .2 * (1 - e), tgt.z + D * Math.cos(yaw) * Math.cos(pitch));
    this.cam.up.set(0, 1, 0); this.cam.lookAt(tgt.x, tgt.y + .05 * (1 - e), tgt.z);
    const roll = (this.calm ? 0 : .02) * Math.sin(Math.PI * e) * Math.sign(angDiff(yaw0, fpJetzt ? fpJetzt.yaw : 0) || 1); if (roll) this.cam.rotateZ(roll);
    this.camPose.pos.copy(this.cam.position); this.camPose.tgt.copy(tgt);
    // Bildausschnitt: Szene mittig im freien Rechteck
    const f = this.free(e); const sh = this.fcs.agent >= 0 ? this.smooth(e) : 0; const cx = f.l + f.w / 2 + this.fPose.dx * sh, cy = f.t + f.h / 2 + this.fPose.dy * sh;
    this.cam.setViewOffset(this.w, this.h, -(cx - this.w / 2), -(cy - this.h / 2), this.w, this.h);
    this.cam.updateProjectionMatrix();
  }

  private wake() { if (!this.running || this.raf) return; this.raf = requestAnimationFrame(this.loop); }
  start() {
    if (this.manual) return;
    if (this.running) return; this.running = true;
    const go = () => { if (!this.running || this.raf) return; this.last = performance.now(); this.gezeichnet = false; this.quali.unterbrich(); this.raf = requestAnimationFrame(this.loop); };
    if (this.compiled) { go(); return; }
    this.compiled = true;
    this.vorab().catch(() => {}).then(go);
  }
  /** Shader vorab übersetzen, ohne die Seite anzuhalten (compileAsync). Zwei Dinge fehlten vorher und hakten dann beim ersten Bild bzw. beim ersten Fokus:
   *  1. Übersetzt wurde für die Leinwand; gezeichnet wird aber in das Render-Ziel der Nachbearbeitung (anderer Farbraum = anderes Programm).
   *  2. Die Körper der Nachbarn werden im Fokus durchsichtig gedimmt; das ist je Material ein weiteres Programm.
   *  Danach die Programme der Nachbearbeitung (beide Fassungen des Abschlusses, Bloom). */
  private async vorab() {
    const mitZiel = () => this.post.mitZiel(() => this.renderer.compileAsync(this.scene, this.cam));
    await mitZiel();
    for (const a of this.agents) a.form.variante(true);
    try { await mitZiel(); } finally { for (const a of this.agents) a.form.variante(false); }
    if (!this.lost) this.post.vorab();
  }
  /** Aufnahme-Modus (nur Prototyp, ?debug=1): Die Schleife steht, advance(ms) rechnet feste Zeitschritte und zeichnet sofort. */
  private manual = false;
  takt(on: boolean) { this.manual = on; if (on) this.stop(); }
  isManual() { return this.manual; }
  advance(ms: number) {
    const dt = ms / 1000; this.t += dt; this.aktiv = Math.max(0, this.aktiv - dt); this.frameMs = ms;
    this.step(dt); this.post.render(dt);
    if (!this.ready) { this.ready = true; this.o.onReady(); }
  }
  stop() { this.running = false; if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; }

  private loop = (_ts: number) => {
    const now = performance.now();
    this.raf = 0; if (!this.running || this.lost) return;
    this.raf = requestAnimationFrame(this.loop);
    // Messwert der Qualitätsregelung: Zeit vom gezeichneten Bild bis zum nächsten Bildtakt des Browsers. Gilt auch in Ruhe (dann wird nur jedes
    // zweite Bild gezeichnet) und zählt nach einer Pause nichts mit, was nie gezeichnet werden sollte.
    if (this.gezeichnet) { this.gezeichnet = false; if (this.o.adaptiv && !document.hidden) this.taktProbe(now - this.lastDraw, now); }
    const cfg = TIERS[this.tier]; const st = this.quali.aktuell;
    const target = this.aktiv > 0 ? st.fps : Math.min(cfg.ruhe, st.fps);
    if (now - this.lastDraw < 1000 / target - 2) return;
    const dt = MathUtils.clamp((now - this.last) / 1000, 0.001, .1); this.last = now; this.lastDraw = now;
    this.frameMs = damp(this.frameMs, dt * 1000, 3, dt);
    this.t += dt; this.aktiv = Math.max(0, this.aktiv - dt);
    const s0 = performance.now(); this.step(dt); this.stepMs = damp(this.stepMs, performance.now() - s0, 4, dt);
    const r0 = performance.now();
    this.post.render(dt);
    this.gezeichnet = true;
    this.subMs = damp(this.subMs, performance.now() - r0, 4, dt);
    if (this.o.debug) { this.renderer.getContext().finish(); this.renderMs = damp(this.renderMs, performance.now() - r0, 4, dt); }
    if (!this.ready) { this.ready = true; this.bootMs = performance.now() - this.born; this.o.onReady(); }
    this.frames.push(now); while (this.frames.length && now - this.frames[0] > 1000) this.frames.shift();
  };

  // ---------- Qualitätsregelung (Regeln: qualitaet.ts) ----------
  /** Eine Messung an die Regelung geben. Öffentlich, damit die Prüfung im Browser Messwerte einspeisen kann (Software-Grafik hält keinen Takt). */
  taktProbe(ms: number, jetzt: number) { this.wendeAn(this.quali.probe(ms, jetzt)); }
  /** Stufe von Hand setzen (Prüfung: künstliche Absenkung); die Regelung läuft danach weiter und darf sich erholen. */
  setzeStufe(stufe: number, grund = 'von Hand') { this.quali.setze(stufe); this.wendeAn({ art: 'stufe', stufe: this.quali.stufe, grund }); }
  qualitaet() { return { stufe: this.quali.stufe, stufen: this.quali.leiter.length, ...this.quali.aktuell, deckel: this.quali.deckel, wartezeit: this.quali.wartezeit, bloomAn: this.post.bloomAn, dofAn: this.post.dofAn, geraetDpr: this.devDpr }; }
  private wendeAn(ev: Ereignis) {
    if (!ev) return;
    if (ev.art === 'zuLangsam') { this.o.onFallback(ev.grund); return; }
    const st = this.quali.aktuell;
    this.post.setEffekte(st.bloom, st.dof);
    this.resize();        // neue Pixeldichte: Größe setzen und sofort neu zeichnen; ohne Änderung der Dichte geschieht dort nichts
    this.kick(.3);
    this.o.onStufe?.(this.quali.stufe, st, ev.grund);
  }

  // ---------- Einzelbild ----------
  private v = new Vector3();
  private proj(p: Vector3, out: { x: number; y: number; z: number }) { this.v.copy(p).project(this.cam); out.x = (this.v.x * .5 + .5) * this.w; out.y = (-this.v.y * .5 + .5) * this.h; out.z = this.v.z; }
  private pxR(p: Vector3, r: number) { return (this.cam.projectionMatrix.elements[5] * this.h * .5 * r) / Math.max(.1, this.cam.position.distanceTo(p)); }
  private step(dt: number) {
    const t = this.t; const hlOn = !!this.hl;
    this.mood = this.calm ? this.moodT : damp(this.mood, this.moodT, 2.6, dt); if (Math.abs(this.mood - this.moodT) < .002) this.mood = this.moodT;
    this.applyMood(this.mood); const m = this.mood; const dark = m < .5;
    this.updateCam(dt);
    this.cam.updateMatrixWorld();
    const e = MathUtils.clamp(this.fcs.amt, 0, 1);
    const fa = this.fcs.agent >= 0 ? this.agents[this.fcs.agent] : null;
    // Himmel folgt der Kamera, dreht sich kaum
    this.skyT = this.calm ? 0 : this.skyT + dt * this.skyK;
    { // Eigenbewegung: sehr langsame Drehung (je Schicht anders) plus Parallax: die Schichten folgen der Kamera nur zu einem Teil (fern 60 %, nah 35 %, Sterne 45 %), der Rest ist der Versatz gegen die Agenten
      const camYaw = Math.atan2(this.cam.position.x - this.camPose.tgt.x, this.cam.position.z - this.camPose.tgt.z);
      const kA = this.calm ? 0 : camYaw * .60 + this.skyT * .0036, kB = this.calm ? 0 : camYaw * .35 + this.skyT * .0061, kS = this.calm ? 0 : camYaw * .45 + this.skyT * .0040;
      (this.dome.mat.uniforms.uRot.value as Vector4).set(Math.cos(kA), Math.sin(kA), Math.cos(kB), Math.sin(kB));
      this.dome.mat.uniforms.uT.value = this.skyT;
      (this.dome.mat.uniforms.uShift.value as Vector2).set(0, this.calm ? 0 : (this.pitchNow - .55) * .35);
      this.stars.points.rotation.y = kS; this.stars.points.position.copy(this.cam.position); this.stars2.points.rotation.y = kS * 1.15; this.stars2.points.position.copy(this.cam.position);
    }
    this.dome.mesh.position.copy(this.cam.position);
    // Tiefenunschärfe: Schärfeebene = Zielpunkt der Kamera (mild); Randunschärfe wächst im Fokus und bei Fahrten
    const scl = this.h * this.dpr * .5 * this.cam.projectionMatrix.elements[5];
    const focusD = this.cam.position.distanceTo(this.camPose.tgt);
    for (const sl of [this.stars, this.stars2]) { const u = sl.mat.uniforms; u.uTime.value = this.skyT; u.uScale.value = scl * (sl === this.stars2 ? L(SD.funkel.groesse, SH.funkel.groesse, this.mood) : 1); u.uFocus.value = focusD; u.uRange.value = Math.max(6, focusD * .55); u.uAper.value = 0; u.uCalm.value = this.calm ? 1 : 0; }
    {
      const fin = this.post.fin.uniforms; fin.uTime.value = t;
      // Ohne Tiefenunschärfe (Qualitätsstufe) entfällt auch die Randunschärfe: beide sammeln je Pixel mehrere Abfragen
      fin.uBlur.value = this.post.dofAn ? (1.2 + e * 1.2 + Math.min(1, this.flightSpeed * .5) * 3.0) * (this.tier === 'hoch' ? 1.2 : 1) : 0;
      fin.uDofK.value = (.6 + e * 2.6 + Math.min(1, this.flightSpeed * .5) * 2.0) * this.dpr; fin.uFocusD.value = focusD;
      let fx = .5, fy = .5; if (fa) { const tmp = this.v.copy(this.camPose.tgt).project(this.cam); fx = tmp.x * .5 + .5; fy = tmp.y * .5 + .5; }
      this.focusPt.x = damp(this.focusPt.x, fx, 5, dt); this.focusPt.y = damp(this.focusPt.y, fy, 5, dt); (fin.uFocus.value as { set: (x: number, y: number) => void }).set(this.focusPt.x, this.focusPt.y);
    }
    // Kern
    const c = this.core; const lageC = this.cA.set(this.lage.ueber ? this.tok.fehler : this.lage.wartet ? this.tok.wartet : this.tok.ink); if (this.lage.ueber) lageC.lerp(GLUTROT, .3);
    c.c.lerp(lageC, 1 - Math.exp(-dt * 2.5));
    const breath = this.calm ? .5 : .5 + .5 * Math.sin(t * 1.4);
    (c.rimMat.uniforms.uC.value as Color).copy(c.c).multiplyScalar(dark ? 1.0 : .62); c.rimMat.uniforms.uK.value = (dark ? .36 : .5) * (.85 + .15 * breath) * (1 - .35 * e);
    { // Hof: Dunkel in der Zustandsfarbe (D1g), Hell überwiegend im Blau des Innenlichts (D1i), größer und kräftiger
      const hD = SD.kern.hof, hH = SH.kern.hof; const hm = c.halo.material as SpriteMaterial;
      hm.color.copy(c.c).lerp(this.hofC.setRGB(L(hD.c[0], hH.c[0], m), L(hD.c[1], hH.c[1], m), L(hD.c[2], hH.c[2], m)), L(hD.anteil, hH.anteil, m));
      hm.opacity = (L(hD.k, hH.k, m) + breath * L(hD.atem, hH.atem, m)) * (1 - .5 * e); c.halo.scale.setScalar(L(hD.groesse, hH.groesse, m)); }
    c.ringsMat.color.copy(c.c).lerp(WEISS, .35);
    c.gyro[0].rotation.y = t * .16; c.gyro[0].rotation.z = .2 + Math.sin(t * .2) * .1;
    c.group.rotation.y = t * .04;
    const cu = this.ground.uniforms; cu.uFade.value = RING * 2.7;
    // Agenten
    const lab = this.lab; let nLab = 0; const tmp = { x: 0, y: 0, z: 0 };
    const merke = (id: string, r: number) => { const q = lab[nLab] ?? (lab[nLab] = { id, x: 0, y: 0, z: 0, r: 0 }); q.id = id; q.x = tmp.x; q.y = tmp.y; q.z = tmp.z; q.r = r; nLab++; };
    const sel = this.selId ? this.sats.get(this.selId) : null; const selAgent = sel ? sel.agentIdx : -1;
    for (const ao of this.agents) {
      ao.cur.lerp(ao.c, 1 - Math.exp(-dt * 4));
      const z = ao.a.zustand; const rm = ao.ringMat;
      const isF = this.fcs.agent === ao.idx;
      const swarmSlow = (this.hoverId && this.sats.get(this.hoverId)?.agentIdx === ao.idx) || selAgent === ao.idx || isF ? .3 : 1;
      ao.slow = damp(ao.slow, swarmSlow, 5, dt);
      ao.dim = damp(ao.dim, this.fcs.agent >= 0 && !isF ? 1 - .66 * e : 1, 5, dt);
      ao.pulse = Math.max(0, ao.pulse - dt);
      const hit = this.hl?.has('projekt:' + ao.a.id) ? 1 : 0; ao.hl = damp(ao.hl, hit, 6, dt);
      rm.uniforms.uSpin.value = z === 'arbeitet' ? -(t * .42) % 1 : 0;
      ao.ring.rotation.z = z === 'arbeitet' ? 0 : t * (z === 'wartet' ? .15 : .03);
      const flick = z === 'fehler' ? .7 + .3 * Math.sin(t * 13) * Math.sin(t * 5.3) : 1;
      const wob = z === 'wartet' ? .85 + .15 * Math.sin(t * 2.1 + ao.idx) : 1;
      const dm = ao.dim;
      rm.uniforms.uA.value = (z === 'bereit' ? .35 : z === 'still' ? .3 : .95) * (dark ? 1 : .8) * flick * wob * (1 + ao.hl * .6) * dm;
      ao.ring2.rotation.z = -t * .3; ao.ring2.scale.setScalar(1 + (z === 'wartet' ? ((t * .35 + ao.idx * .3) % 1) * .22 : 0));
      ao.ring2.visible = z === 'wartet' || z === 'arbeitet';
      ao.ring2Mat.uniforms.uA.value = (z === 'wartet' ? (1 - ((t * .35 + ao.idx * .3) % 1)) * .8 : z === 'arbeitet' ? .22 : 0) * dm;
      (ao.ring2Mat.uniforms.uC.value as Color).copy(ao.cur); (rm.uniforms.uC.value as Color).copy(ao.cur);
      ao.form.dim(dm);
      // Herz (nur Formen mit Hohlraum): kleiner Akzentpunkt, atmet
      if (ao.heart) { const heartK = (z === 'wartet' ? .9 + .3 * Math.sin(t * 2.1 + ao.idx) : z === 'arbeitet' ? 1 + .25 * Math.sin(t * 3 + ao.idx) : z === 'fehler' ? .7 + .5 * Math.sin(t * 13) * Math.sin(t * 5.3) : z === 'bereit' ? .7 : .3) + ao.hl * .4; ao.heartMat.color.copy(ao.idc).multiplyScalar((dark ? 1.9 : .8) * heartK * (.4 + .6 * dm)); ao.heartMat.transparent = true; ao.heartMat.opacity = dm; }
      const hm = ao.halo.material as SpriteMaterial; hm.color.copy(ao.idc);
      const base = (dark ? .10 : 0) * ao.k * (z === 'wartet' ? .8 + .2 * Math.sin(t * 2.1 + ao.idx) : 1) + ao.hl * .25 + (ao.pulse > 0 ? .2 * Math.min(1, ao.pulse) : 0);
      hm.opacity = base * dm; ao.halo.scale.setScalar(2.2 + (ao.hl + Math.min(1, ao.pulse)) * .6);
      ao.g.position.set(ao.pos.x, ao.pos.y + Math.sin(t * .5 + ao.idx * 1.7) * .05, ao.pos.z);
      // Charakter: Arbeitsgrad geglättet, Herzschlag (Doppelschlag beim Arbeiten, sonst ruhiges Atmen)
      ao.arb = damp(ao.arb, z === 'arbeitet' ? 1 : 0, 3, dt);
      const bph = (t * 1.35) % 1; const beatT = z === 'arbeitet' ? Math.exp(-bph * 9) + .7 * Math.exp(-(((bph - .24) + 1) % 1) * 11) : .25 + .2 * Math.sin(t * 1.1 + ao.idx);
      ao.beat = this.calm ? .3 : damp(ao.beat, beatT, 24, dt);
      ao.form.tick(this.calm ? 0 : t, dt, { z, arb: ao.arb, dm, slow: ao.slow, hl: ao.hl, beat: ao.beat }, ao.idx);
      if (ao.pingT >= 0) { ao.pingT += dt; const p = ao.pingT / 1.3; const pm = ao.ping.material as SpriteMaterial; if (p >= 1) { ao.pingT = -1; pm.opacity = 0; ao.ping.visible = false; } else { ao.ping.visible = true; ao.ping.scale.setScalar(1.4 + p * 2.6); pm.opacity = (1 - p) * .7; } }
      this.proj(ao.g.position, tmp); merke(ao.a.id, this.pxR(ao.g.position, AGENT_R));
      const gi = ao.idx; (cu.uAg.value as Vector3[])[gi].set(ao.pos.x, -ao.pos.z, L(ao.k * .5 + ao.hl * .5, .85 + ao.hl * .15, m) * dm); (cu.uAc.value as Color[])[gi].copy(ao.idc);
    }
    this.proj(NULLPUNKT, tmp); merke('core', this.pxR(NULLPUNKT, CORE_R)); lab.length = nLab;
    // Strahlen (Frage wartet): dünne Bogenlinie mit einem ruhig wandernden Punkt
    for (const b of this.beams) {
      b.mat.uniforms.uTime.value = t; const ao = this.agents[b.agent];
      (b.mat.uniforms.uC.value as Color).set(ao.a.ueber ? this.tok.fehler : this.tok.wartet);
      b.mat.uniforms.uA.value = (dark ? .6 : .6) * (hlOn ? (this.hl!.has('projekt:' + ao.a.id) ? 1.6 : .45) : 1) * (1 - e * .6);
      b.sparks.forEach((s, i) => { const u = (t * .22 + i / 3) % 1; s.position.copy(b.curve.getPoint(u, this.vA)); (s.material as SpriteMaterial).opacity = Math.sin(u * Math.PI) * .75 * (1 - e * .6) * (dark ? 1 : .8); (s.material as SpriteMaterial).color.set(ao.a.ueber ? this.tok.fehler : this.tok.wartet); s.scale.setScalar(.2 + Math.sin(u * Math.PI) * .1); });
    }
    // Fächer: Basis der Zielpose (Kamera schaut dorthin, auch während der Fahrt stabil)
    let fanRight = this.rgt, fanUp = this.upv;
    if (fa) {
      const fp = this.fPose.init ? this.fPose : this.focusPose(fa.idx); const cp = this.vA.set(fp.tgt.x + fp.D * Math.sin(fp.yaw) * Math.cos(fp.pitch), fp.tgt.y + fp.D * Math.sin(fp.pitch), fp.tgt.z + fp.D * Math.cos(fp.yaw) * Math.cos(fp.pitch));
      this.fwd.copy(fp.tgt).sub(cp).normalize(); this.rgt.crossVectors(this.fwd, OBEN).normalize(); this.upv.crossVectors(this.rgt, this.fwd).normalize(); fanRight = this.rgt; fanUp = this.upv;
    }
    const fanN = Math.max(1, this.fanIds.length);
    // Satelliten als Punkte
    const tr = tmp; let nPts = 0; let nLn = 0;
    const dotCol = this.cA;
    for (const s of this.sats.values()) {
      const ao = this.agents[s.agentIdx] ?? this.agents[0]; if (!ao) continue;
      const fi = this.fanIds.indexOf(s.o.id); s.fanIdx = fi;
      const inFan = !!fa && fa.idx === s.agentIdx && fi >= 0 && this.fcs.want > 0;
      s.fan = damp(s.fan, inFan && e > .3 ? 1 : 0, s.fanRate, dt); if (s.fan < .002) s.fan = 0;
      s.phase += s.omega * dt * ao.slow * (1 - s.fan);
      const th = s.phase; const x0 = Math.cos(th) * s.r, z0 = Math.sin(th) * s.r;
      const y1 = -z0 * Math.sin(s.tilt), z1 = z0 * Math.cos(s.tilt);
      const cn = Math.cos(s.node), sn = Math.sin(s.node);
      const lx = x0 * cn + z1 * sn, lz = -x0 * sn + z1 * cn;
      s.spawn = s.spawn > 0 && s.spawn < 1 ? Math.min(1, s.spawn + dt / .9) : s.spawn;
      const ez = s.spawn >= 1 ? 1 : 1 - Math.pow(1 - s.spawn, 3);
      const isHit = hlOn && (s.o.ids.some((i) => this.hl!.has(i)) || this.hl!.has('projekt:' + s.o.gruppe));
      const isExact = hlOn && s.o.ids.some((i) => this.hl!.has(i));
      // Sichtbarkeit: Übersicht nur Neues (höchstens nMax je Projekt: 4, ab 11 Projekten 2); im Fokus alle Punkte des Projekts; Suchtreffer immer
      const ownFocus = !!fa && fa.idx === s.agentIdx;
      const basisVis = ownFocus ? 1 - (1 - (s.o.neu && s.rankNeu < this.nMax ? 1 : 0)) * (1 - this.smooth(e)) : (s.o.neu && s.rankNeu < this.nMax ? 1 : 0);
      s.zielVis = s.weg ? 0 : Math.max(basisVis, isExact ? 1 : 0) * deckkraft(s.o.alter) * (this.kinds && !this.kinds.has(s.o.art) ? .12 : 1);
      const dimT = (hlOn ? (isExact ? 1 : isHit ? .6 : .2) : 1) * (this.fcs.agent >= 0 && !ownFocus ? 1 - .7 * e : 1);
      s.dim = damp(s.dim, dimT, 6, dt); s.vis = damp(s.vis, s.zielVis, 4, dt);
      s.sel = damp(s.sel, this.selId === s.o.id ? 1 : 0, 10, dt); s.hover = damp(s.hover, this.hoverId === s.o.id ? 1 : 0, 10, dt);
      s.puls = Math.max(0, s.puls - dt * (isExact ? 0 : 1));
      const pulsE = isExact ? .5 + .5 * Math.sin(t * 6.5) : Math.min(1, s.puls);
      let px = ao.g.position.x + lx * ez, py = ao.g.position.y + y1 * ez, pz = ao.g.position.z + lz * ez;
      if (s.fan > 0) {
        const n = Math.min(fanN, 12); const a = (Math.max(0, fi) / n) * Math.PI * 2; const ringR = FAN_R[n > 6 ? fi % 2 : 0]; const bob = this.calm ? 0 : Math.sin(t * .8 + s.phase) * .035;
        const fx = Math.sin(a) * ringR * 1.0, fy = Math.cos(a) * ringR * .92 + bob;
        const f = s.fan * s.fan * (3 - 2 * s.fan);
        const tx = ao.g.position.x + fanRight.x * fx + fanUp.x * fy - this.fwd.x * .35, ty = ao.g.position.y + fanRight.y * fx + fanUp.y * fy - this.fwd.y * .35, tz = ao.g.position.z + fanRight.z * fx + fanUp.z * fy - this.fwd.z * .35;
        px += (tx - px) * f; py += (ty - py) * f; pz += (tz - pz) * f;
      }
      s.wp.set(px, py, pz);
      const br = helligkeit(s.o.alter);
      const op = Math.min(1, s.vis * (.55 + .45 * br) * (.3 + .7 * s.dim) * (1 + .4 * s.hover));  // Hover: heller, nicht größer
      // Farbe: Akzentfarbe des Agenten (dunkel aufgehellt, hell tief)
      dotCol.copy(ao.idc); if (dark) dotCol.lerp(WEISS, .3).multiplyScalar(1.5); else dotCol.multiplyScalar(.85);
      const base = (this.w < 600 ? 3.0 : 3.4) * L(SD.punkte.groesse, SH.punkte.groesse, m); // Radius in CSS-Pixeln: nur wenige Pixel (hell ×1,3: kein Hof, dafür größer)
      const size = base * (1 + s.fan * .55) * (1 + s.sel * .9 + pulsE * .5) * (s.o.n > 1 ? 1.15 : 1) * (.25 + .75 * ez);
      const hi = nPts++;
      this.dotA.pos.setXYZ(hi, px, py, pz); this.dotA.col.setXYZ(hi, dotCol.r, dotCol.g, dotCol.b); this.dotA.size.setX(hi, size * (s.vis > .01 ? 1 : 0)); this.dotA.alpha.setX(hi, op * (dark ? 1 : .95)); this.dotA.shape!.setX(hi, SHAPE[s.o.art]);
      if (isExact || s.sel > .5 || s.puls > 0) { const p = (t * .9 + hash(s.o.id)) % 1; this.pingA.pos.setXYZ(hi, px, py, pz); this.pingA.col.setXYZ(hi, dotCol.r, dotCol.g, dotCol.b); this.pingA.size.setX(hi, size * (1.4 + p * 2.6)); this.pingA.alpha.setX(hi, (1 - p) * .6 * s.vis); } else if (s.hover > .04) { this.pingA.pos.setXYZ(hi, px, py, pz); this.pingA.col.setXYZ(hi, dotCol.r, dotCol.g, dotCol.b); this.pingA.size.setX(hi, size * 2.1); this.pingA.alpha.setX(hi, .6 * s.hover * s.vis); } /* Hover: feiner ruhender Ring statt Vergrößerung */ else { this.pingA.alpha.setX(hi, 0); this.pingA.size.setX(hi, 0); }
      // Verbindung im Fokus: dünne Linie vom Rand des Agenten zum Punkt
      const lk = s.fan * s.vis * (.5 + .5 * s.dim) * (1 + s.sel * .8 + s.hover * .5);
      if (lk > .01) {
        const dir = this.vA.set(px, py, pz).sub(ao.g.position); const len = dir.length() || 1; const from = this.vB.copy(ao.g.position).addScaledVector(dir, (AGENT_R * 1.25) / len);
        const li = nLn++; this.lineA.pos.setXYZ(li * 2, from.x, from.y, from.z); this.lineA.pos.setXYZ(li * 2 + 1, px, py, pz);
        this.lineA.col.setXYZ(li * 2, dotCol.r, dotCol.g, dotCol.b); this.lineA.col.setXYZ(li * 2 + 1, dotCol.r, dotCol.g, dotCol.b);
        this.lineA.alpha.setX(li * 2, .02 * lk); this.lineA.alpha.setX(li * 2 + 1, (dark ? .30 : .42) * lk);
      }
      this.proj(s.wp, tr); s.sx = tr.x; s.sy = tr.y; s.sz = tr.z; s.sr = size;
    }
    for (const [id, s] of this.sats) if (s.weg && s.vis < .02) this.sats.delete(id);
    for (const a of [this.dotA, this.pingA]) { a.pos.needsUpdate = a.col.needsUpdate = a.size.needsUpdate = a.alpha.needsUpdate = true; a.shape!.needsUpdate = true; }
    this.lineA.pos.needsUpdate = this.lineA.col.needsUpdate = this.lineA.alpha.needsUpdate = true;
    this.dotPts.geometry.setDrawRange(0, nPts); this.pingPts.geometry.setDrawRange(0, nPts); this.lineSeg.geometry.setDrawRange(0, nLn * 2);
    this.dotMat.uniforms.uPx.value = this.dpr; this.pingMat.uniforms.uPx.value = this.dpr;
    if (this.o.onLabels && (this.t - this.lastLabels > .03 || this.aktiv > 0)) { this.lastLabels = this.t; this.o.onLabels(lab); }
  }
  private smooth(x: number) { const k = Math.min(1, Math.max(0, x)); return k * k * (3 - 2 * k); }

  dispose() {
    this.stop(); this.ro.disconnect();
    this.scene.traverse((o: Object3D) => { const m = o as Mesh; if (m.geometry) m.geometry.dispose(); const mat = m.material as Material | Material[] | undefined; if (mat) (Array.isArray(mat) ? mat : [mat]).forEach((x) => x.dispose()); });
    for (const a of this.agents) a.form.dispose();
    this.tile?.dispose(); this.glow.dispose(); this.ringT.dispose(); this.env.d?.dispose(); this.env.h?.dispose(); this.post.dispose();
    this.renderer.dispose(); this.renderer.forceContextLoss();
  }
}
