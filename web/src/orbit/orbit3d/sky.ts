// Himmel für die Orbit-Szene (D1g): lebendiger, aber gedämpft. Der strukturierte Nebel aus D1e ist zurück, mit einem Bruchteil von Kontrast und Sättigung.
// Dunkel: Schwarzblau + kühler Nebel (Stahlblau, Blaugrün, Hauch Kaltviolett) mit feinen Adern und Körnung, zwei Schichten mit eigener Drift und eigenem Parallax, feines Funkeln.
// Hell (D1h „Tageslicht“): Verlauf kühles Morgenblau (links oben) → Perlmutt → warmer Pfirsich (rechts unten), darüber dieselben zwei Nebelschichten als zarte
// Farbschleier und weiche Lichtbänder von links oben. D1i: im Hochformat (Handy) endet der Verlauf unten in Perlmutt-Flieder statt Pfirsich (uPort, uWarmP).
// Je Pixel 5 Rauschabfragen auf einer kleinen, nahtlosen Textur (256 px, einmal erzeugt). Abbildung: stereografisch von oben (winkeltreu, keine Streckung am Boden-Pol, keine Naht).
// Dasselbe Himmelslicht wird einmal in 256 × 128 gebacken (PMREM) und liefert die Lichtkanten (Softboxen) für das Glas-Metall der Agenten.
import {
  AdditiveBlending, BackSide, BufferGeometry, Color, EquirectangularReflectionMapping, Float32BufferAttribute, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Mesh, NormalBlending,
  OrthographicCamera, PlaneGeometry, PMREMGenerator, Points, RepeatWrapping, Scene, ShaderMaterial, SphereGeometry, UnsignedByteType, Vector2, Vector3, Vector4, WebGLRenderTarget,
  type Texture, type WebGLRenderer,
} from 'three';

// Die Farbwerte des Himmels je Stimmung stehen in stimmung.ts (Token-Schicht). (Funkeln: Sterne, siehe scene.ts buildStars)
import { STIMMUNG, type SkyMood } from './stimmung';
export type { SkyMood };
export const SKY_DUNKEL: SkyMood = STIMMUNG.dunkel.himmel;
export const SKY_HELL: SkyMood = STIMMUNG.hell.himmel;

const QUAD_V = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy*2.0, 0.0, 1.0); }`;

// ---------- Rauschtextur (nahtlos) ----------
const TILE_F = `varying vec2 vUv;
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
vec2 g(vec2 p){ float a = h(p)*6.2831853; return vec2(cos(a), sin(a)); }
float pn(vec2 p, float per, vec2 s){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*f*(f*(f*6.-15.)+10.);
  float a=dot(g(mod(i,per)+s), f), b=dot(g(mod(i+vec2(1,0),per)+s), f-vec2(1,0)), c=dot(g(mod(i+vec2(0,1),per)+s), f-vec2(0,1)), d=dot(g(mod(i+vec2(1,1),per)+s), f-vec2(1,1));
  return mix(mix(a,b,u.x), mix(c,d,u.x), u.y); }
float fb(vec2 uv, vec2 s, int oct){ float v=0., a=.5, per=8., nrm=0.; vec2 p=uv*per; for(int i=0;i<5;i++){ if (i>=oct) break; v+=a*pn(p, per, s+float(i)*7.3); nrm+=a; p*=2.; per*=2.; a*=.5; } return clamp(v/nrm*.95+.5, 0., 1.); }
void main(){
  float n1 = fb(vUv, vec2(1.1,2.3), 2), n2 = fb(vUv, vec2(5.7,3.1), 4), n3 = fb(vUv, vec2(9.2,8.4), 3), n4 = fb(vUv, vec2(4.4,6.6), 5);
  float r = 1.0 - abs(2.0*n2 - 1.0); r = r*r*r;                 // Kammlinien: dünne helle Adern
  gl_FragColor = vec4(n1, r, n3, n4);
}`;
export function buildNoiseTile(renderer: WebGLRenderer, size: number): WebGLRenderTarget {
  const rt = new WebGLRenderTarget(size, size, { type: UnsignedByteType, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true, depthBuffer: false });
  rt.texture.wrapS = rt.texture.wrapT = RepeatWrapping;
  const m = new ShaderMaterial({ vertexShader: QUAD_V, fragmentShader: TILE_F, depthTest: false, depthWrite: false });
  const q = new Mesh(new PlaneGeometry(1, 1), m); const sc = new Scene(); sc.add(q);
  const prev = renderer.getRenderTarget(); renderer.setRenderTarget(rt); renderer.render(sc, new OrthographicCamera(-1, 1, 1, -1, 0, 1)); renderer.setRenderTarget(prev);
  q.geometry.dispose(); m.dispose(); return rt;
}


// ---------- Himmelskugel (je Pixel: Verlauf + zwei Nebelschichten + ein weiches Licht; 5 Rauschabfragen) ----------
const DOME_V = `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position = p.xyww; }`;
export interface Dome { mesh: Mesh; mat: ShaderMaterial }
export function skyDome(tile: WebGLRenderTarget, lite = false): Dome {
  const v3 = () => new Vector3();
  const mat = new ShaderMaterial({
    side: BackSide, depthWrite: false, depthTest: false, defines: lite ? { LITE: 1 } : {},
    uniforms: { tN: { value: tile.texture }, uTop: { value: new Color() }, uBot: { value: new Color() }, uA: { value: v3() }, uB: { value: v3() }, uW: { value: v3() }, uGain: { value: 1 }, uWisp: { value: 1 },
      uGlow: { value: new Color() }, uGlowA: { value: 0 }, uCool: { value: new Color() }, uPearl: { value: new Color() }, uWarm: { value: new Color() }, uGradK: { value: 0 }, uBeam: { value: new Color() }, uBeamK: { value: 0 }, uPort: { value: 0 }, uWarmP: { value: new Color() }, uGlowDir: { value: new Vector3(-.55, .45, -.7).normalize() }, uRot: { value: new Vector4(1, 0, 1, 0) }, uT: { value: 0 }, uShift: { value: new Vector2() } },
    vertexShader: DOME_V,
    fragmentShader: `uniform sampler2D tN; uniform vec3 uTop; uniform vec3 uBot; uniform vec3 uA; uniform vec3 uB; uniform vec3 uW; uniform float uGain; uniform float uWisp;
      uniform vec3 uGlow; uniform float uGlowA; uniform vec3 uCool; uniform vec3 uPearl; uniform vec3 uWarm; uniform float uGradK; uniform vec3 uBeam; uniform float uBeamK; uniform float uPort; uniform vec3 uWarmP; uniform vec3 uGlowDir; uniform vec4 uRot; uniform float uT; uniform vec2 uShift; varying vec3 vD;
      vec4 N(vec2 p){ return texture2D(tN, p); }
      vec3 rot(vec3 d, vec2 cs){ return vec3(cs.x*d.x - cs.y*d.z, d.y, cs.y*d.x + cs.x*d.z); }
      vec2 st(vec3 d){ return d.xz / (1.0 - min(d.y, .6)); }          // stereografisch von oben: winkeltreu, glatt unter dem Horizont
      void main(){ vec3 d = normalize(vD);
        float y = d.y*.5 + .5;
        vec3 col = mix(uBot, uTop, smoothstep(.12, .92, y));
        // Schicht A (fern): breite Massen, bewegt sich kaum mit der Kamera, driftet langsam
        vec2 pA = st(rot(d, uRot.xy))*.55 + uShift*.5 + vec2(uT*.0016, uT*.0009);
        vec2 w = N(pA*.5 + .13).rb - .5;
        vec2 q = pA + w*.55;
        vec4 L2 = N(q*.7);
        float broad = L2.r*.82 + N(q*1.3 + .3).r*.18;
        float mass = smoothstep(.30, .72, broad);
        vec3 neb = mix(uA, uB, smoothstep(.30, .80, L2.b)) * mass;
        // Schicht B (näher): feine Adern und Körnung, andere Richtung, mehr Parallax
        vec2 pB = st(rot(d, uRot.zw))*.8 + uShift + vec2(-uT*.0026, uT*.0014);
        vec4 nb = N(pB*1.15 + w*.3);
        #ifdef LITE
        float fine = .5;
        #else
        float fine = N(pB*5.0 + .21).a;
        #endif
        float wisp = nb.g * smoothstep(.28, .66, broad) * (.5 + .9*fine);
        // Kontur der Massen: eine dünne, unterbrochene Lichtkante (pixelscharf über die Bildschirmableitung), wie die Staubränder in D1e, nur blass und kühl
        float gw = max(fwidth(broad), .00005); float ed = abs(broad - .56) / gw; float edge = (exp(-ed*ed*.07)*.7 + exp(-ed*ed*.012)*.3) * (.2 + .8*smoothstep(.35, .7, nb.a));
        // D1h (nur Hell, uGradK = 0 im Dunkel): Morgendämmerung als Verlauf quer über das Bild (kühl links oben, warm rechts unten), nur unter dem Nebel
        vec3 dg = rot(d, uRot.xy);   // der Verlauf folgt der Kamera zu 60 % (wie die ferne Schicht): beim Fokus kippt Kühl/Warm nicht um
        float gq = smoothstep(-.95, -.18, dg.x*.55 + dg.z*.85 + (q.x - pA.x)*.5);
        vec3 gc = mix(mix(uCool, uPearl, smoothstep(.0, .55, gq)), mix(uWarm, uWarmP, uPort), smoothstep(.45, 1.0, gq));   // D1i: Hochformat: unten Perlmutt-Flieder statt Pfirsich
        col = mix(col, gc, uGradK);
        col += (neb * (.65 + .7*fine) ) * uGain + uW * (wisp + edge*.55) * uWisp;
        // Lichtbänder (Hell, uBeamK = 0 im Dunkel): weiche, breite Schrägbänder, langsam wandernd, von der Nebelmasse moduliert
        float sh = dot(st(d), vec2(.80, -.60)); float bm = sin(sh*5.2 + w.x*5.0 + uT*.011) * .5 + .5; bm = smoothstep(.45, 1.0, bm); col += uBeam * uBeamK * bm * (.35 + .9*L2.r);
        float l = max(dot(d, uGlowDir), 0.0); col += uGlow * (pow(l, 2.2)*.55 + pow(l, 9.0)*.45) * uGlowA;
        gl_FragColor = vec4(col, 1.0); }`,
  });
  return { mesh: new Mesh(new SphereGeometry(60, 32, 16), mat), mat };
}

// ---------- Umgebungslicht (PMREM): Verlauf + Softboxen, das gibt dem Glas-Metall seine Lichtkanten ----------
const BAKE_F = `varying vec2 vUv; uniform vec3 uTop; uniform vec3 uBot; uniform float uLights; uniform float uLight;
float box(vec3 d, vec3 c, float w, float h){ vec3 up = abs(c.y) > .95 ? vec3(1.,0.,0.) : vec3(0.,1.,0.); vec3 r = normalize(cross(up, c)); vec3 u = cross(c, r); float z = dot(d, c); if (z < .05) return 0.; vec2 p = vec2(dot(d, r), dot(d, u))/z; vec2 q = abs(p) - vec2(w, h); return 1.0 - smoothstep(0.0, .16, max(q.x, q.y)); }
void main(){
  float phi = (vUv.x - .5) * 6.2831853; float th = (vUv.y - .5) * 3.1415927;
  vec3 d = vec3(cos(th)*cos(phi), sin(th), cos(th)*sin(phi));
  vec3 col = mix(uBot, uTop, smoothstep(-.4, .9, d.y));
  float k = mix(1.0, .42, uLight);
  col += vec3(.80,.88,1.0) * box(d, normalize(vec3(-.6,.7,.45)), .26, .12) * 5.0 * k;        // kleine Hauptbox links oben: ein klarer Glanz
  col += vec3(.70,.82,1.0) * box(d, normalize(vec3(.9,.25,-.35)), .05, .55) * 3.2 * k;       // schmaler Streifen rechts: Lichtkante
  col += vec3(.95,.90,.84) * box(d, normalize(vec3(-.2,-.55,.8)), .45, .07) * 1.1 * k;       // flache Aufhellung unten
  col += vec3(.80,.88,1.0) * box(d, normalize(vec3(0.,1.,0.)), .5, .5) * .5 * k;            // Deckenfläche
  col += vec3(.62,.78,1.0) * box(d, normalize(vec3(-.95,.12,-.25)), .06, .6) * .9 * k;       // schmaler Streifen links: zweite Lichtkante (D1g)
  gl_FragColor = vec4(col, 1.0);
}`;
const QUAD_V2 = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy*2.0, 0.0, 1.0); }`;
export function buildEnv(renderer: WebGLRenderer, mood: SkyMood): Texture {
  const rt = new WebGLRenderTarget(256, 128, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
  const m = new ShaderMaterial({ vertexShader: QUAD_V2, fragmentShader: BAKE_F, depthTest: false, depthWrite: false, uniforms: { uTop: { value: new Color().setRGB(mood.top[0], mood.top[1], mood.top[2]) }, uBot: { value: new Color().setRGB(mood.bot[0], mood.bot[1], mood.bot[2]) }, uLights: { value: 1 }, uLight: { value: mood.lights } } });
  const quad = new Mesh(new PlaneGeometry(1, 1), m); const sc = new Scene(); sc.add(quad);
  const prev = renderer.getRenderTarget(); renderer.setRenderTarget(rt); renderer.render(sc, new OrthographicCamera(-1, 1, 1, -1, 0, 1)); renderer.setRenderTarget(prev);
  rt.texture.mapping = EquirectangularReflectionMapping;
  const pm = new PMREMGenerator(renderer); const env = pm.fromEquirectangular(rt.texture).texture; pm.dispose(); rt.dispose(); quad.geometry.dispose(); m.dispose();
  return env;
}

// ---------- Punkte: Sterne, Staub, Bokeh ----------
const PT_V = `attribute float aSize; attribute float aPhase; attribute vec3 aCol; uniform float uScale; uniform float uTime; uniform float uFocus; uniform float uRange; uniform float uAper; uniform float uTw; uniform float uCalm;
varying float vA; varying vec3 vC; varying float vCoc; uniform vec3 uTint; uniform float uTintK;
void main(){ vec4 mv = modelViewMatrix*vec4(position,1.0); float dist = -mv.z;
  float coc = clamp(abs(dist - uFocus) / uRange, 0.0, 1.0) * uAper; vCoc = coc;
  float tw = 1.0 + uTw * sin(uTime*(.7 + aPhase*1.9) + aPhase*40.0) * (1.0 - uCalm);
  float size = aSize * (1.0 + coc*3.2) * uScale / max(.1, dist);
  gl_PointSize = clamp(size, 1.0, 260.0);
  vA = tw / (1.0 + coc*coc*7.0); vC = mix(aCol, uTint, uTintK);
    gl_Position = projectionMatrix*mv; }`;
const PT_F = `varying float vA; varying vec3 vC; varying float vCoc; uniform float uRim; uniform float uAlpha;
void main(){ float d = length(gl_PointCoord-.5)*2.0; if (d > 1.0) discard;
  float core = exp(-d*d*5.5);
  float disc = (1.0 - smoothstep(.82, 1.0, d)) * (.35 + .65*smoothstep(.55, .95, d) * uRim);
  float a = mix(core, disc, clamp(vCoc*1.6, 0.0, 1.0));
  gl_FragColor = vec4(vC, a * vA * uAlpha);
#include <colorspace_fragment>
}`;

export interface PointLayer { points: Points; mat: ShaderMaterial }
export function pointLayer(n: number, gen: (i: number, out: { p: Vector3; size: number; col: Color; ph: number }) => void, opts: { additive: boolean; rim?: number; alpha?: number; tw?: number; occ?: number }): PointLayer {
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), ph = new Float32Array(n);
  const o = { p: new Vector3(), size: 1, col: new Color(), ph: 0 };
  for (let i = 0; i < n; i++) { gen(i, o); pos.set([o.p.x, o.p.y, o.p.z], i * 3); col.set([o.col.r, o.col.g, o.col.b], i * 3); size[i] = o.size; ph[i] = o.ph; }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3)); g.setAttribute('aCol', new Float32BufferAttribute(col, 3)); g.setAttribute('aSize', new Float32BufferAttribute(size, 1)); g.setAttribute('aPhase', new Float32BufferAttribute(ph, 1));
  const mat = new ShaderMaterial({
    vertexShader: PT_V, fragmentShader: PT_F, transparent: true, depthWrite: false, blending: opts.additive ? AdditiveBlending : NormalBlending,
    uniforms: { uScale: { value: 400 }, uTime: { value: 0 }, uFocus: { value: 30 }, uRange: { value: 18 }, uAper: { value: 0 }, uTw: { value: opts.tw ?? 0 }, uCalm: { value: 0 }, uRim: { value: opts.rim ?? 0 }, uAlpha: { value: opts.alpha ?? 1 }, uTint: { value: new Color(1, 1, 1) }, uTintK: { value: 0 } },
  });
  const points = new Points(g, mat); points.frustumCulled = false;
  return { points, mat };
}
