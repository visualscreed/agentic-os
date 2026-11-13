// Nachbearbeitung (D1e), ohne EffectComposer: Szene → Render-Ziel (HalfFloat, MSAA, mit Tiefentextur) → Bloom (nur Werte über der Schwelle) → Abschluss-Shader.
// Abschluss: Tiefenunschärfe ÜBER DEN TIEFENPUFFER (Zerstreuungskreis aus Abstand zur Schärfeebene, Sammeln mit Gewichtung nach Zerstreuungskreis des Nachbarpixels,
// damit scharfe Vordergrundkanten nicht in den unscharfen Hintergrund bluten), dazu Randunschärfe, chromatische Aberration, Vignette, Korn und Tonwertkurve (ACES ↔ neutral, stetig überblendbar).
import { Color, DepthTexture, HalfFloatType, ShaderMaterial, Vector2, WebGLRenderTarget, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

const FIN_V = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const FIN_F = `uniform sampler2D tDiffuse; uniform sampler2D tDepth; uniform vec2 uRes; uniform float uTime; uniform float uVig; uniform float uCA; uniform float uBlur; uniform vec2 uFocus; uniform float uExp; uniform float uMood; uniform float uGrain; uniform vec3 uVigCol; uniform float uSat;
uniform float uDofK; uniform float uFocusD; uniform float uNear; uniform float uFar; uniform float uSkyCoc;
varying vec2 vUv;
float hh(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0); }
vec3 neutral(vec3 color){ const float startC = 0.8 - 0.04; const float desat = 0.15; float x = min(color.r, min(color.g, color.b)); float offset = x < 0.08 ? x - 6.25*x*x : 0.04; color -= offset;
  float peak = max(color.r, max(color.g, color.b)); if (peak < startC) return color; float d = 1.0 - startC; float np = 1.0 - d*d/(peak + d - startC); color *= np/peak;
  float g = 1.0 - 1.0/(desat*(peak - np) + 1.0); return mix(color, vec3(np), g); }
vec3 enc(vec3 c){ return mix(c*12.92, 1.055*pow(max(c, vec3(0.0)), vec3(1.0/2.4)) - 0.055, step(vec3(0.0031308), c)); }
#ifdef DOF
float linD(float d){ float z = d*2.0 - 1.0; return 2.0*uNear*uFar/(uFar + uNear - z*(uFar - uNear)); }
// Zerstreuungskreis in Pixeln (0 … uDofK). Himmel (kein Tiefenwert) bekommt nur einen Teil, damit der Nebel scharf genug bleibt.
float coc(vec2 uv){ float dp = texture2D(tDepth, uv).x; if (dp > .9999) return uSkyCoc * uDofK;
  float d = linD(dp); float c = (d - uFocusD) / (uFocusD*.42); float a = max(abs(c) - .16, 0.0); return clamp(a, 0.0, 1.0) * uDofK * (c < 0.0 ? 1.0 : .85); }
#endif
void main(){
  float asp = uRes.x/uRes.y; vec2 p = (vUv - uFocus) * vec2(asp, 1.0);
  float edge = smoothstep(.22, 1.05, length(p));
  vec2 px = 1.0 / uRes; vec2 dir = normalize(p + 1e-5) / vec2(asp, 1.0);
  float ca = uCA * edge * 2.0;
  float rad = uBlur * edge;                        // Randunschärfe in Pixeln
  float c0 = 0.0;
  #ifdef DOF
  c0 = coc(vUv);
  #endif
  vec3 col;
  float R = max(rad, c0);
  if (R > .35) {
    col = vec3(0.0); float wsum = 0.0;
    for (int i = 0; i < DOF_N; i++) { float fi = float(i); float a = fi * 2.39996; float r = sqrt((fi + .5) / float(DOF_N)); vec2 o = vec2(cos(a), sin(a)) * r * R * px;
      vec3 s = vec3(texture2D(tDiffuse, vUv + o + dir*px*ca).r, texture2D(tDiffuse, vUv + o).g, texture2D(tDiffuse, vUv + o - dir*px*ca).b);
      float w = 1.0;
      #ifdef DOF
      if (rad <= c0) { float ct = coc(vUv + o); float dist = r * R; w = max(smoothstep(dist - 1.0, dist + 1.0, ct), .03); }
      #endif
      col += s * w; wsum += w; }
    col /= wsum;
  } else col = vec3(texture2D(tDiffuse, vUv + dir*px*ca).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - dir*px*ca).b);
  col *= uExp;
  col = mix(aces(col), neutral(col), uMood);
  float l = dot(col, vec3(.2126,.7152,.0722)); col = mix(vec3(l), col, uSat);
  float v = smoothstep(.40, 1.28, length((vUv - .5) * vec2(asp*.82, 1.0)));
  col = mix(col, uVigCol, v * uVig);
  col = enc(col);
  col += (hh(gl_FragCoord.xy + fract(uTime) * 91.7) - .5) * uGrain;
  gl_FragColor = vec4(col, 1.0);
}`;

export interface Post {
  bloom: UnrealBloomPass; fin: ShaderMaterial; dof: boolean;
  setSize(w: number, h: number, dpr: number): void; render(dt: number): void; dispose(): void;
}

export function makePost(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, opts: { msaa: boolean; bloomScale: number; dof: number }): Post {
  const dof = opts.dof > 0;
  const rt = new WebGLRenderTarget(4, 4, { type: HalfFloatType, samples: opts.msaa ? 4 : 0, depthTexture: dof ? new DepthTexture(4, 4) : undefined });
  const bloom = new UnrealBloomPass(new Vector2(256, 256), .6, .55, 1.0);
  const fin = new ShaderMaterial({
    vertexShader: FIN_V, fragmentShader: FIN_F, depthTest: false, depthWrite: false, defines: { DOF_N: dof && opts.dof >= 2 ? 14 : 9, ...(dof ? { DOF: 1 } : {}) },
    uniforms: { tDiffuse: { value: rt.texture }, tDepth: { value: dof ? rt.depthTexture : null }, uRes: { value: new Vector2(1, 1) }, uTime: { value: 0 }, uVig: { value: .5 }, uCA: { value: .8 }, uBlur: { value: 0 }, uFocus: { value: new Vector2(.5, .5) }, uExp: { value: 1 }, uMood: { value: 0 }, uGrain: { value: .012 }, uVigCol: { value: new Color(0, 0, 0) }, uSat: { value: 1 },
      uDofK: { value: 0 }, uFocusD: { value: 20 }, uNear: { value: camera.near }, uFar: { value: camera.far }, uSkyCoc: { value: .08 } },
  });
  const quad = new FullScreenQuad(fin);
  return {
    bloom, fin, dof,
    setSize(w, h, dpr) {
      rt.setSize(Math.round(w * dpr), Math.round(h * dpr));
      bloom.setSize(w * dpr * opts.bloomScale, h * dpr * opts.bloomScale);
      (fin.uniforms.uRes.value as Vector2).set(w * dpr, h * dpr);
    },
    render(dt) {
      fin.uniforms.uNear.value = camera.near; fin.uniforms.uFar.value = camera.far;
      renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, camera);
      bloom.render(renderer, null as never, rt, dt, false);
      renderer.setRenderTarget(null); quad.render(renderer);
    },
    dispose() { rt.dispose(); rt.depthTexture?.dispose(); bloom.dispose(); fin.dispose(); quad.dispose(); },
  };
}
