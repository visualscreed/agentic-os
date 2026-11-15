// Formen der Agenten (D1f): EINE Materialfamilie, Unterscheidung nur über Silhouette, eine Akzentfarbe und Bewegung.
//  Material: dunkles, fein gebürstetes Glas-Metall mit Lichtkante (Dunkel) bzw. satiniertes Porzellan mit gebürstetem Titan (Hell). Kein Papier, Gold, Neon, keine Transmission.
//  kreisel = drei Ringe (HQ)   knoten = Torusknoten (Designer)   kubus = gerundeter Würfel (Coder)   linse = Linse mit Griff (Researcher)   stapel = Scheibenstapel (Librarian)
//  D1h (hell): farbiges Glas statt Porzellan: Körper im satten Körperton der Identität (`farbe[2]`), Metallteile eloxiert in derselben Farbe, Akzente als helle Einlagen.
//  D1i (dunkel): getöntes dunkles Glas: der Körperton färbt auch in Dunkel den Körper (Tönung, Innenleuchten, farbige Lichtkante), damit beide Fassungen
//  dieselbe Farbidentität tragen. Keine Neonfläche: die Farbe sitzt im Glas. Alle Werte je Stimmung: stimmung.ts (Token-Schicht).
//  kapsel, kristall = Reserve. Die Akzentfarbe sitzt nur an kleinen Details (Ringmarken, Linie, Leiterbahnen, Herz), nie auf der ganzen Fläche.
import {
  AdditiveBlending, CapsuleGeometry, Color, CylinderGeometry, DodecahedronGeometry, Group, LatheGeometry, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial,
  NormalBlending, PlaneGeometry, ShaderChunk, SphereGeometry, SRGBColorSpace, CanvasTexture, TorusGeometry, TorusKnotGeometry, Vector2, BoxGeometry, Sprite, SpriteMaterial, type BufferGeometry, type Material, type ShaderMaterial, type Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { BewegungArt, Identitaet } from '../../data/identitaet';
import { GLUT, PROJEKT, STIMMUNG, ZEICHEN, zeichenFarbe, type KoerperTon } from './stimmung';
import { hashS } from './plaetze';
import { GRENZEN, schuetzeMaterial } from './schutz';

export interface FormState { z: 'arbeitet' | 'wartet' | 'bereit' | 'still' | 'fehler'; arb: number; dm: number; slow: number; hl: number; beat: number }
export interface AgentForm {
  group: Group;
  /** Anteil der Herz-Kugel im Inneren (0 = verdeckt) */
  herz: number;
  mood(m: number): void;
  /** Dimmen der ganzen Form (1 = voll, 0 = fast weg), für „andere Agenten im Fokus“ */
  dim(k: number): void;
  tick(t: number, dt: number, s: FormState, idx: number): void;
  /** Nur zum Vorab-Übersetzen der Shader: alle Körpermaterialien durchsichtig (true) bzw. wieder so, wie die Dimmung sie braucht (false).
   *  Die durchsichtige Fassung ist ein eigenes Shader-Programm; ohne Vorab-Übersetzung hakt der erste Fokus (die Nachbarn werden gedimmt). */
  variante(durchsichtig: boolean): void;
  dispose(): void;
}
export interface FormOpts { hi: boolean; rimMat: ShaderMaterial }
/** D1j: Projektkörper mit dem Zeichen, das der Kamera zugewandt auf dem Glas liegt (Richtung zur Kamera, im Raum des Körpers, normiert) */
export interface ProjektForm extends AgentForm { face(dir: Vector3): void; /** nur Kontrastmessung: Zeichen aus- und einblenden */ zeichen(an: boolean): void; /** gedämpft: Kugel heller (Hell), Zeichenfarbe danach (H3) */ gedaempft(an: boolean): void }
/** Größe der Formen in der Szene (D1e: 1,2; D1f: 0,84; D1g: 0,96, damit das Material zur Geltung kommt, die Mitte bleibt frei) */
export const FORM_SCALE = 0.96;

const L = (a: number, b: number, m: number) => a + (b - a) * m;

function circuitTex(): CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = '#fff'; g.lineWidth = 5; g.strokeRect(6, 6, 244, 244);
  g.lineWidth = 2.4; g.lineCap = 'round'; g.lineJoin = 'round';
  let s = 11; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < 6; i++) {
    let x = 24 + Math.floor(r() * 8) * 26, y = 24 + Math.floor(r() * 8) * 26; g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 4; k++) { if (k % 2) y += (r() > .5 ? 1 : -1) * (26 + Math.floor(r() * 3) * 26); else x += (r() > .5 ? 1 : -1) * (26 + Math.floor(r() * 3) * 26); x = Math.min(232, Math.max(24, x)); y = Math.min(232, Math.max(24, y)); g.lineTo(x, y); }
    g.globalAlpha = .7; g.stroke(); g.globalAlpha = 1; g.fillStyle = '#fff'; g.fillRect(x - 3.5, y - 3.5, 7, 7);
  }
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; t.anisotropy = 4; return t;
}
function stripeTex(): CanvasTexture { // eine feine Linie entlang des Knotens
  const c = document.createElement('canvas'); c.width = 8; c.height = 64; const g = c.getContext('2d')!;
  g.fillStyle = '#000'; g.fillRect(0, 0, 8, 64); const gr = g.createLinearGradient(0, 28, 0, 36); gr.addColorStop(0, '#000'); gr.addColorStop(.5, '#fff'); gr.addColorStop(1, '#000'); g.fillStyle = gr; g.fillRect(0, 28, 8, 8);
  const t = new CanvasTexture(c); t.colorSpace = SRGBColorSpace; return t;
}

/** Die eine Materialfamilie. kind 'body' = Glas, 'trim' = Beschlag (Metall). Stimmung m: 0 = dunkel, 1 = hell. */
type Kind = 'body' | 'trim';
// Werte je Stimmung: stimmung.ts (Token-Schicht)
const famTon = (k: Kind) => ({ d: STIMMUNG.dunkel.koerper[k], h: STIMMUNG.hell.koerper[k] });
const FAM = { body: famTon('body'), trim: famTon('trim') };
const WEISS = new Color(1, 1, 1);
/** Glow-Ton einer Identität: Farbton und Sättigung des Körpertons, einheitliche Helligkeit (damit HQ-Blau und Honiggold gleich hell leuchten) */
export function glowTon(c: Color): Color { const o = { h: 0, s: 0, l: 0 }; c.getHSL(o); return new Color().setHSL(o.h, Math.min(1, Math.max(GLUT.sMin, o.s)), GLUT.l); }
/** Farbe eines Familienmaterials in einer Stimmung (linear): Grundfarbe + Körperton (zu Weiß gemischt) · Anteil */
function tonFarbe(s: KoerperTon, ton: Color): readonly [number, number, number] { const t = ton.clone().lerp(WEISS, s.tonWeiss).multiplyScalar(s.ton); return [s.c[0] + t.r, s.c[1] + t.g, s.c[2] + t.b]; }
/** Gemeinsame Kante aller Familienmaterialien (D1g): Dunkel = feine, kühle Lichtkante (Fresnel, additiv), Hell = feine, tiefe Kante (multiplikativ).
 *  Greift auch dort, wo kein Rim-Mantel liegt (Würfel). Werte setzt scene.ts je Stimmung über `famEdge`. */
export const famEdge = { light: { value: new Color(.30, .42, .62) }, dark: { value: 0 }, pw: { value: 3.2 } };
/** `ton` = Körperton der Identität (farbe[2]). Lichtkante und Innenleuchten sind je Material eigene Uniformen (Kantenfarbe = gemeinsames
 *  Kantenlicht, zum Glow-Ton gemischt); Abdunkelung und Potenz der Kante bleiben gemeinsam. Kein neues Shadermerkmal, keine Textur.
 *  innerK = Anteil des Innenleuchtens (D1j: Projektkugel 0,5, siehe PROJEKT.innerK). */
function famMat(kind: Kind, extra: ConstructorParameters<typeof MeshPhysicalMaterial>[0] = {}, ton: Color, innerK = 1) {
  const { d, h } = FAM[kind];
  const cD = tonFarbe(d, ton), cH = tonFarbe(h, ton); const glow = glowTon(ton);
  const inner = { value: new Color(0, 0, 0) }; const edgeC = { value: new Color().copy(famEdge.light.value) };
  const m = new MeshPhysicalMaterial({ color: new Color().setRGB(cD[0], cD[1], cD[2]), metalness: d.met, roughness: d.ro, anisotropy: 0, clearcoat: d.cc, clearcoatRoughness: d.ccr, envMapIntensity: d.env, ...extra });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uEdgeL = edgeC; sh.uniforms.uEdgeD = famEdge.dark; sh.uniforms.uEdgeP = famEdge.pw; sh.uniforms.uInner = inner;
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', 'uniform vec3 uEdgeL; uniform float uEdgeD; uniform float uEdgeP; uniform vec3 uInner;\nvoid main() {')
      .replace('#include <opaque_fragment>', 'float ndv = saturate(dot(normal, normalize(vViewPosition)));\n  float edgeF = pow(1.0 - ndv, uEdgeP);\n  outgoingLight = outgoingLight * (1.0 - uEdgeD * edgeF) + uEdgeL * edgeF + uInner * (.30 + .70 * pow(ndv, 1.25));\n#include <opaque_fragment>');
    sh.fragmentShader = schuetzeMaterial(sh.fragmentShader, ShaderChunk.envmap_physical_pars_fragment); // Tangentenrahmen orthonormal, Umgebungslicht und Abgabe geklemmt, kein NaN (schutz.ts)
  };
  const mood = (mm: number) => {
    m.color.setRGB(L(cD[0], cH[0], mm), L(cD[1], cH[1], mm), L(cD[2], cH[2], mm));
    m.metalness = L(d.met, h.met, mm); m.roughness = Math.max(GRENZEN.rauMin, L(d.ro, h.ro, mm)); m.clearcoat = L(d.cc, h.cc, mm); m.clearcoatRoughness = Math.max(GRENZEN.rauMin, L(d.ccr, h.ccr, mm)); m.envMapIntensity = L(d.env, h.env, mm);
    inner.value.copy(glow).multiplyScalar(L(d.innen, h.innen, mm) * innerK);            // Innenleuchten (Dunkel), in Hell 0
    edgeC.value.copy(famEdge.light.value).lerp(glow, L(d.kante, h.kante, mm));          // Lichtkante: Einheitslicht (von scene.ts je Stimmung gesetzt) → Glow-Ton
  };
  return { m, mood };
}

export function buildAgentForm(idt: Identitaet, o: FormOpts): AgentForm {
  const root = new Group(); const group = new Group(); group.add(root); group.scale.setScalar(FORM_SCALE);
  const mats: Material[] = []; const geos: BufferGeometry[] = []; const textures: CanvasTexture[] = [];
  const moods: ((m: number) => void)[] = []; const ticks: ((t: number, dt: number, s: FormState, idx: number) => void)[] = [];
  // Körperton (Glas) aus der Identität; Einlagen: Dunkel = Akzentfarbe, Hell = Körperton, zu Weiß aufgehellt
  const ton = new Color(idt.farbe[2]);
  const cD = new Color(idt.farbe[0]).lerp(WEISS, STIMMUNG.dunkel.einlage.weiss), cH = ton.clone().lerp(WEISS, STIMMUNG.hell.einlage.weiss); const ph = hashS(idt.id) * 6.283;
  const reg = <T extends Material>(m: T) => { mats.push(m); return m; };
  const geo = <T extends BufferGeometry>(g: T) => { geos.push(g); return g; };
  let dimNow = 1; // gedimmte Körper (Nachbarn im Fokus) spiegeln weniger Umgebungslicht: kein Glanzfleck an einem Nachbarn, der leiser sein soll als der Agent im Fokus
  const fam = (kind: Kind, extra?: ConstructorParameters<typeof MeshPhysicalMaterial>[0]) => { const f = famMat(kind, extra, ton); reg(f.m); moods.push((mm) => { f.mood(mm); f.m.envMapIntensity *= .3 + .7 * dimNow; }); return f.m; };
  /** Gebürstete Flächen: Anisotropie nur auf Drehkörpern (Scheiben, Linse) mit sauberem Tangentenfeld; auf Ringen und Knoten erzeugt sie Blendfehler */
  const bruest = (m: MeshPhysicalMaterial, k = .5) => { m.anisotropy = k; return m; };
  const rim = (parent: Group, g: BufferGeometry, sc = 1) => { const r = new Mesh(g, o.rimMat); r.scale.setScalar(sc); parent.add(r); return r; };
  /** Akzent: nur kleine leuchtende Details. Dunkel: heller Ton, leuchtend; hell: tiefer Ton, kaum Glanz. */
  const accent = (intD: number, intH: number, extra: ConstructorParameters<typeof MeshStandardMaterial>[0] = {}) => {
    const a = reg(new MeshStandardMaterial({ color: 0x000000, emissive: cD.clone(), emissiveIntensity: intD, roughness: .5, ...extra })); const base = { d: intD, h: intH, k: 1 };
    moods.push((mm) => { a.emissive.copy(cD).lerp(cH, mm); (a.userData as { base: typeof base }).base = base; base.k = L(base.d, base.h, mm); a.emissiveIntensity = base.k; });
    return a;
  };
  let herz = .5;

  switch (idt.form) {
    case 'kreisel': {
      herz = .30;
      const metal = fam('trim'); const dark = fam('body'); const acc = accent(1.5, .9);
      const rings: Group[] = [];
      ([[.74, .034, 1.15, .2], [.6, .03, .35, -.6], [.46, .028, .9, .9]] as const).forEach(([rad, tube, rx, rz], i) => {
        const piv = new Group(); piv.rotation.set(rx, 0, rz);
        piv.add(new Mesh(geo(new TorusGeometry(rad, tube, 18, o.hi ? 120 : 60)), i === 1 ? dark : metal));
        rim(piv, geo(new TorusGeometry(rad, tube * 1.9, 8, o.hi ? 96 : 48)), 1);
        const nub = new Mesh(geo(new SphereGeometry(tube * 1.7, 12, 8)), acc); nub.position.set(rad, 0, 0); piv.add(nub);   // Akzent: Marke am Ring, man sieht die Drehung
        root.add(piv); rings.push(piv);
      });
      root.add(new Mesh(geo(new DodecahedronGeometry(.15, 0)), dark));
      ticks.push((t, _dt, s) => { const k = (1 + s.arb * .9) * idt.bewegung.tempo * s.slow; rings[0].rotation.y = t * .5 * k; rings[1].rotation.x = .35 + t * .38 * k; rings[2].rotation.z = .9 - t * .3 * k; });
      break;
    }
    case 'knoten': {
      herz = .0;
      const tex = stripeTex(); textures.push(tex);
      const m = fam('body', { emissive: cD.clone(), emissiveMap: tex, emissiveIntensity: 1.2 });
      const base = { d: 1.3, h: .55 };
      moods.push((mm) => { m.emissive.copy(cD).lerp(cH, mm); (m.userData as { e: number }).e = L(base.d, base.h, mm); });
      root.add(new Mesh(geo(new TorusKnotGeometry(.4, .125, o.hi ? 220 : 110, o.hi ? 28 : 14, 2, 3)), m)); rim(root, geo(new TorusKnotGeometry(.4, .145, o.hi ? 160 : 80, o.hi ? 16 : 8, 2, 3)), 1);
      ticks.push((t, _dt, s) => { m.emissiveIntensity = ((m.userData as { e?: number }).e ?? 1) * (1 + s.arb * .35 + .08 * Math.sin(t * 2.2 + ph)); });
      break;
    }
    case 'kubus': {
      herz = 0;
      const tex = circuitTex(); textures.push(tex);
      const m = fam('body', { emissive: cD.clone(), emissiveMap: tex, emissiveIntensity: .9 });
      const base = { d: .95, h: .5 };
      moods.push((mm) => { m.emissive.copy(cD).lerp(cH, mm); (m.userData as { e: number }).e = L(base.d, base.h, mm); });
      root.add(new Mesh(geo(new RoundedBoxGeometry(.9, .9, .9, 4, .12)), m));
      ticks.push((t, _dt, s) => { const p = s.beat; m.emissiveIntensity = ((m.userData as { e?: number }).e ?? 1) * (1 + p * .9 + s.arb * .2) * (.6 + .4 * s.dm); void t; });
      break;
    }
    case 'linse': {
      herz = 0;
      const R = .5; const prof: Vector2[] = []; const N = 14;
      for (let i = 0; i <= N; i++) { const x = (i / N) * R; prof.push(new Vector2(x, -.15 * Math.pow(1 - (x / R) ** 2, .85))); }
      for (let i = N; i >= 0; i--) { const x = (i / N) * R; prof.push(new Vector2(x, .15 * Math.pow(1 - (x / R) ** 2, .85))); }
      const lensRoot = new Group(); lensRoot.rotation.x = Math.PI / 2; lensRoot.position.set(-.1, .08, 0); root.add(lensRoot);
      const glass = fam('body'); const trim = bruest(fam('trim'), .6); const acc = accent(1.5, .9); void glass;
      lensRoot.add(new Mesh(geo(new LatheGeometry(prof, o.hi ? 72 : 36)), trim)); rim(lensRoot, geo(new LatheGeometry(prof.map((p) => new Vector2(p.x * 1.03, p.y * 1.25)), 48)), 1);
      const ring = new Mesh(geo(new TorusGeometry(R * 1.01, .03, 12, 96)), glass); ring.rotation.x = Math.PI / 2; lensRoot.add(ring);
      const handle = new Group(); handle.rotation.z = .78; root.add(handle);
      const hm = new Mesh(geo(new CylinderGeometry(.05, .058, .3, 18)), trim); hm.position.y = -(R + .22); handle.add(hm); handle.position.set(-.1, .08, 0);
      const beam = reg(new MeshBasicMaterial({ color: cD.clone().multiplyScalar(1.6), transparent: true, opacity: .8, blending: AdditiveBlending, depthWrite: false })); const bm = new Mesh(geo(new PlaneGeometry(1, .026)), beam); bm.rotation.x = -Math.PI / 2; bm.position.set(0, .2, 0); lensRoot.add(bm);
      void acc;
      moods.push((mm) => { beam.color.copy(cD).lerp(cH, mm).multiplyScalar(L(1.5, .9, mm)); const bl = mm < .5 ? AdditiveBlending : NormalBlending; if (beam.blending !== bl) { beam.blending = bl; beam.needsUpdate = true; } }); // nur beim Wechsel: needsUpdate in jedem Bild ließ three das Programm jedes Bild neu prüfen
      ticks.push((t, _dt, s) => { const sp = .9 * idt.bewegung.tempo * (1 + s.arb * 1.2); const y = Math.sin(t * sp + ph) * R * .78; bm.position.z = y; bm.position.y = .2; bm.scale.x = 2 * Math.sqrt(Math.max(0, R * R - y * y)) * .92; beam.opacity = (.5 + .4 * s.dm) * (s.z === 'still' ? .3 : 1); });
      break;
    }
    case 'stapel': {
      herz = 0;
      const n = 5; const radii = [.5, .6, .54, .62, .5]; const slabs: Group[] = [];
      const dark = bruest(fam('body'), .2); const trim = bruest(fam('trim'), .25); const acc = accent(1.4, .8);
      for (let i = 0; i < n; i++) {
        const r = radii[i], h = .105, b = .034; const pts = [new Vector2(0, -h / 2), new Vector2(r - b, -h / 2), new Vector2(r - b * .3, -h / 2 + b * .35), new Vector2(r, -h / 2 + b), new Vector2(r, h / 2 - b), new Vector2(r - b * .3, h / 2 - b * .35), new Vector2(r - b, h / 2), new Vector2(0, h / 2)];
        const sg = geo(new LatheGeometry(pts, o.hi ? 64 : 32)); const slab = new Group(); slab.position.y = (i - (n - 1) / 2) * .15;
        slab.add(new Mesh(sg, i % 2 ? trim : dark)); rim(slab, sg, 1.03);
        const mk = new Mesh(geo(new BoxGeometry(.07, .05, .045)), acc); mk.position.set(r, 0, 0); slab.add(mk);
        slab.rotation.y = i * 1.3; root.add(slab); slabs.push(slab);
      }
      root.rotation.x = .38;
      ticks.push((t, _dt, s) => { const k = .14 * idt.bewegung.tempo * s.slow * (1 + s.arb * .8); slabs.forEach((sl, i) => { sl.rotation.y = i * 1.3 + t * k * (i % 2 ? 1 : -1) * (1 + i * .12); }); });
      break;
    }
    case 'kapsel': {
      herz = 0;
      const m = fam('body'); const acc = accent(1.4, .8);
      const cg = geo(new CapsuleGeometry(.27, .52, 10, 28)); const mesh = new Mesh(cg, m); mesh.rotation.z = .6; root.add(mesh); const rm = rim(root, cg, 1.035); rm.rotation.z = .6;
      const band = new Mesh(geo(new TorusGeometry(.275, .014, 8, 64)), acc); band.rotation.x = Math.PI / 2; mesh.add(band);
      break;
    }
    default: { // kristall
      herz = 0;
      const m = fam('body', { flatShading: true }); const acc = accent(1.4, .8);
      const dg = geo(new DodecahedronGeometry(.56, 0)); root.add(new Mesh(dg, m)); rim(root, dg, 1.03);
      const edge = new Mesh(geo(new TorusGeometry(.5, .012, 8, 64)), acc); edge.rotation.x = Math.PI / 2; root.add(edge);
    }
  }

  const art: BewegungArt = idt.bewegung.art; const tp = idt.bewegung.tempo;
  const pat = (t: number, s: FormState) => {
    const a = s.arb;
    switch (art) {
      case 'kreisel': root.rotation.y = t * .16 * tp; root.rotation.x = .25 + Math.sin(t * .13 + ph) * .1; break;
      case 'schweben': root.position.y = Math.sin(t * .7 * tp + ph) * .05; root.rotation.y = t * (.2 + a * .25) * tp; root.rotation.z = Math.sin(t * .5 * tp + ph) * .2; root.rotation.x = .35 + Math.sin(t * .31) * .1; root.scale.setScalar(1 + .025 * Math.sin(t * 1.3 + ph)); break;
      case 'puls': {
        const per = a > .5 ? 1.7 : 3.4; const u = t / per; const k = Math.floor(u); const f = Math.min(1, (u - k) * 3.2); const e = 1 - Math.pow(1 - f, 3);
        root.rotation.y = (k + e) * Math.PI / 2 + .4; root.rotation.x = .5 + Math.sin(t * .3) * .05; root.rotation.z = .12;
        root.scale.setScalar(1 + .05 * s.beat); break; }
      case 'scan': root.rotation.y = Math.sin(t * .42 * tp + ph) * .5; root.rotation.x = Math.sin(t * .29 + ph) * .16; root.rotation.z = Math.sin(t * .22) * .06; break;
      case 'kreisen': root.position.x = Math.cos(t * .32 * tp + ph) * .09; root.position.z = Math.sin(t * .32 * tp + ph) * .09; root.position.y = Math.sin(t * .32 * tp * 2 + ph) * .02; root.rotation.y = t * .08 * tp; break;
      default: root.rotation.y = t * .1 * tp; root.rotation.z = Math.sin(t * .3 + ph) * .06; break;
    }
  };

  let lastDim = 1;
  return {
    group, herz,
    mood: (m) => moods.forEach((f) => f(m)),
    dim: (k) => {
      dimNow = k; if (Math.abs(k - lastDim) < .004) return; lastDim = k; const fade = k < .995;
      for (const mt of mats) { const tr = (mt as Material & { transparent: boolean }); if (tr.transparent !== fade && !(mt instanceof MeshBasicMaterial)) { tr.transparent = fade; mt.needsUpdate = true; } if (!(mt instanceof MeshBasicMaterial)) mt.opacity = L(.22, 1, k); else mt.opacity = L(.1, .8, k); }
    },
    tick: (t, dt, s, idx) => { pat(t, s); ticks.forEach((f) => f(t, dt, s, idx)); },
    variante: (durchsichtig) => { const soll = durchsichtig || lastDim < .995; for (const mt of mats) { if (mt instanceof MeshBasicMaterial) continue; if (mt.transparent !== soll) { mt.transparent = soll; mt.needsUpdate = true; } } },
    dispose: () => { mats.forEach((m) => m.dispose()); geos.forEach((g) => g.dispose()); textures.forEach((x) => x.dispose()); },
  };
}


// ---------- D1j: Projektkörper (EIN Körper für alle Projekte) ----------
/** Zeichen als Textur (128 px, keine Datei, keine Netzanfrage). Die Farbe sitzt in der Textur (H3: zeichenFarbe je Stimmung, mit Kontur),
 *  das Material bleibt weiß. Neu gezeichnet wird nur beim Wechsel der Stimmung. */
function zeichneZeichen(c: HTMLCanvasElement, z: string, f: { fill: string; kontur: string }) {
  const g = c.getContext('2d')!; g.clearRect(0, 0, 128, 128); g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `600 ${z.length > 1 ? 58 : 74}px "Geist Variable", system-ui, sans-serif`;
  g.lineJoin = 'round'; g.lineWidth = ZEICHEN.konturPx; g.strokeStyle = f.kontur; g.globalAlpha = ZEICHEN.konturDeckkraft; g.strokeText(z, 64, 70);
  g.globalAlpha = 1; g.fillStyle = f.fill; g.fillText(z, 64, 70);
}
/**
 * „Glaskugel“: Kugel aus getöntem Glas in der Körperfarbe des Projekts (dieselbe Materialfamilie wie die Agenten: D1i-Nachtglas in Dunkel,
 * D1h-Farbglas in Hell), das Zeichen (1–2 Buchstaben) liegt der Kamera zugewandt auf dem Glas. Den Ring um die Kugel bildet der Zustandsring
 * der Szene (Zustand = Ring, Identität = Fläche); der Körper hat keinen eigenen Metallring. HQ = Perle mit drei Ringen, Projekt = Kugel mit einem Ring.
 */
export function buildProjektForm(idt: Identitaet, zeichen: string, o: FormOpts): ProjektForm {
  const root = new Group(); const group = new Group(); group.add(root); group.scale.setScalar(FORM_SCALE);
  const ph = hashS(idt.id) * 6.283;
  let dimNow = 1, lastDim = 1;
  const f = famMat('body', { roughness: .2 }, new Color(idt.farbe[2]), PROJEKT.innerK);
  const R = .40;
  const kugel = new SphereGeometry(R, o.hi ? 56 : 32, o.hi ? 40 : 22), mantel = new SphereGeometry(R * 1.035, o.hi ? 40 : 20, o.hi ? 28 : 14);
  root.add(new Mesh(kugel, f.m)); root.add(new Mesh(mantel, o.rimMat));
  // Zeichen: Sprite (immer zur Kamera), liegt auf der Glasfläche; die Szene setzt die Richtung je Bild (face)
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const tex = new CanvasTexture(c); tex.colorSpace = SRGBColorSpace; tex.anisotropy = 4;
  const zMat = new SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: true });
  const zSpr = new Sprite(zMat); zSpr.scale.setScalar(zeichen.length > 1 ? .42 : .36); zSpr.renderOrder = 4; group.add(zSpr);
  let seite: 'dunkel' | 'hell' | null = null; let ged = false;
  return {
    group, herz: 0,
    mood: (m) => {
      f.mood(m); f.m.envMapIntensity *= .3 + .7 * dimNow;
      const s = m < .5 ? 'dunkel' : 'hell'; if (s !== seite) { seite = s; zeichneZeichen(c, zeichen, zeichenFarbe(idt.farbe, s, ged)); tex.needsUpdate = true; }
    },
    dim: (k) => {
      dimNow = k; if (Math.abs(k - lastDim) < .004) return; lastDim = k; const fade = k < .995;
      if (f.m.transparent !== fade) { f.m.transparent = fade; f.m.needsUpdate = true; }
      // Zeichen: „gedämpft“ (Körper 46 %) lässt es stehen (J8: keine Deckkraft am Text, H3: 3 : 1); erst darunter (Nachbarn im Fokus) tritt es zurück
      f.m.opacity = L(.22, 1, k); zMat.opacity = L(.15, 1, Math.min(1, k / PROJEKT.gedaempftKoerper));
    },
    tick: (t, _dt, s) => { root.rotation.y = t * .1 * idt.bewegung.tempo * s.slow + ph; },
    variante: (durchsichtig) => { const soll = durchsichtig || lastDim < .995; if (f.m.transparent !== soll) { f.m.transparent = soll; f.m.needsUpdate = true; } },
    face: (d) => { zSpr.position.copy(d).multiplyScalar(R * 1.1); },
    zeichen: (an) => { zSpr.visible = an; },
    gedaempft: (an) => { if (an !== ged) { ged = an; seite = null; } }, // beim nächsten mood() neu gezeichnet
    dispose: () => { f.m.dispose(); zMat.dispose(); kugel.dispose(); mantel.dispose(); tex.dispose(); },
  };
}
