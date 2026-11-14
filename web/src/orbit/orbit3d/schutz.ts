// Schutz der Shader gegen Ausreißer (iPhone-Befund 14.11.2026: der Körper des Librarian wurde für ein Bild zur weißen Lichtkugel, im Fokus auf den
// Researcher war die Szene für ein Bild schwarz). Reine Textbausteine ohne three.js, damit tests/darstellung.test.mjs sie gegen die Shader des
// installierten three-Pakets prüfen kann.
//
// Belegt (tests/iphone-darstellung.mjs speist es ein): Gibt ein einziges Material für ein Bild einen Wert weit über dem üblichen Bereich ab, verteilt
// der Bloom ihn als weiße Lichtkugel; überschreitet der Wert den Bereich des Render-Ziels (Inf) oder ist er ungültig (NaN), wird das GANZE Bild schwarz.
// Nicht nachgestellt (Software-Grafik löst es nicht aus): woher der Ausreißer am iPhone kommt. Beide Vorfälle trafen Körper mit gebürsteten Flächen
// (Anisotropie auf Drehkörpern: Scheibenstapel, Linse). Dort gibt es zwei Stellen, die ohne Grenze wachsen können:
//  a) three leitet den Tangentenrahmen der Anisotropie aus den UV-Ableitungen ab und teilt Tangente und Bitangente durch die LÄNGERE der beiden.
//     Wo die UV-Koordinaten ungleich gestreckt sind (Fase und Rand einer Scheibe, Mitte einer Linse oder Kugel), ist die kürzere fast null; die
//     Glanzverteilung und der Sichtbarkeitsterm rechnen aber mit Einheitsvektoren (D ~ 1 / Länge⁴, V ohne Obergrenze).
//  b) Die Spiegelung der Umgebung wird je Pixel aus einer Würfeltextur gelesen; ein ungültiger Wert dort trifft eine ebene Fläche als Ganzes.
// Abhilfe an jeder Stelle der Kette, damit kein einzelner Wert mehr ein Bild zerstören kann:
//  1. Tangentenrahmen je Pixel orthonormal (a), 2. Umgebungslicht beim Lesen geklemmt (b), 3. Abgabe jedes Körpers geklemmt und ohne NaN,
//  4. dieselbe Klemme vor dem Bloom und im Abschluss (post.ts), falls ein anderes Material ausreißt.

/** Technische Grenzen (kein Stimmungswert, gilt in beiden Fassungen).
 *  hdrMax = größte Helligkeit (linear), die ein Körper bzw. ein Pixel der Szene abgeben darf. Die hellsten gewollten Stellen (Spiegelung der
 *  Softbox, Stärke 5) liegen darunter; alles darüber ist eine Glanzspitze von unter einem Pixel, die nur als Flackern und im Bloom sichtbar würde.
 *  envMax = größter Wert des Umgebungslichts (gebacken: Softbox 5 plus Verlauf, gemessen 5,13).
 *  bloomMax = größter Wert, den der Bloom verteilt. Der Bloom macht aus einem hellen Körper erst die Lichtkugel (er verteilt, was über der
 *  Schwelle liegt, über ein Vielfaches der Fläche); er bekommt deshalb nicht mehr als die hellste gewollte Stelle der dunklen Fassung
 *  (gemessen 4,88; in der hellen Fassung ist der Bloom mit Stärke 0,04 fast aus).
 *  rauMin = Mindest-Rauheit von Körper und Klarlack: darunter wird der Glanzpunkt einer Lampe kleiner als ein Pixel und flimmert. */
export const GRENZEN = { hdrMax: 8, envMax: 6, bloomMax: 5, rauMin: 0.08 } as const;

/** GLSL: Farbe auf ±m klemmen, NaN wird 0. Klemme und NaN-Abfrage zugleich, weil min/max bei NaN je nach Grafiktreiber anders antworten. */
export const REIN_GLSL = `vec3 reinBis(vec3 c, float m){ c = min(max(c, vec3(-m)), vec3(m)); bvec3 n = isnan(c); return vec3(n.x ? 0.0 : c.x, n.y ? 0.0 : c.y, n.z ? 0.0 : c.z); }
vec3 rein(vec3 c){ return reinBis(c, ${GRENZEN.hdrMax.toFixed(1)}); }`;

/** Stelle im Schwellenfilter des Bloom (three: LuminosityHighPassShader), an der die Szene gelesen wird */
export const SCHWELLE_LESEN = 'vec4 texel = texture2D( tDiffuse, vUv );';
export function schuetzeSchwelle(fragment: string): string {
  if (!fragment.includes(SCHWELLE_LESEN) || !fragment.includes('void main()')) throw new Error('Bloom: Schwellenfilter von three passt nicht mehr zum Schutz gegen Ausreißer');
  return fragment.replace('void main()', REIN_GLSL + '\nvoid main()').replace(SCHWELLE_LESEN, SCHWELLE_LESEN + ` texel.rgb = max( reinBis( texel.rgb, ${GRENZEN.bloomMax.toFixed(1)} ), vec3( 0.0 ) );`);
}

/** Tangentenrahmen der Anisotropie je Pixel orthonormal machen: Tangente senkrecht zur Normalen und auf Länge 1, Bitangente daraus.
 *  Ist die Tangente entartet, kommt sie aus der Bitangente, sonst aus einer festen Achse (dann ohne Vorzugsrichtung, aber endlich). */
const RAHMEN_GLSL = `
#ifdef USE_ANISOTROPY
{
  vec3 aT = material.anisotropyT - normal * dot( normal, material.anisotropyT ); float aL = dot( aT, aT );
  if ( aL < 1e-8 ) { aT = cross( material.anisotropyB, normal ); aL = dot( aT, aT ); }
  if ( aL < 1e-8 ) { aT = cross( normal, abs( normal.y ) < 0.99 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 ) ); aL = dot( aT, aT ); }
  material.anisotropyT = aT * inversesqrt( max( aL, 1e-12 ) );
  material.anisotropyB = cross( normal, material.anisotropyT );
}
#endif`;
const LICHT = '#include <lights_physical_fragment>', ABGABE = '#include <opaque_fragment>', UMGEBUNG = '#include <envmap_physical_pars_fragment>';
/** Stellen im Baustein envmap_physical_pars_fragment von three, an denen das Umgebungslicht gelesen wird (Spiegelung, Rückstrahlung, Grundlicht) */
export const UMGEBUNG_LESEN = [['return envMapColor.rgb * envMapIntensity;', 'return reinBis( envMapColor.rgb, ENV_MAX ) * envMapIntensity;'], ['return PI * envMapColor.rgb * envMapIntensity;', 'return PI * reinBis( envMapColor.rgb, ENV_MAX ) * envMapIntensity;']] as const;

/** Baustein des Umgebungslichts mit Klemme. `baustein` = ShaderChunk.envmap_physical_pars_fragment von three. */
export function schuetzeUmgebung(baustein: string): string {
  let neu = baustein;
  for (const [alt, ersatz] of UMGEBUNG_LESEN) { if (!neu.includes(alt)) throw new Error('Umgebungslicht: Baustein von three passt nicht mehr zum Schutz gegen Ausreißer'); neu = neu.split(alt).join(ersatz); }
  return `#define ENV_MAX ${GRENZEN.envMax.toFixed(1)}\n` + neu;
}

/** Fragment-Shader eines physikalischen Materials (MeshPhysicalMaterial, in onBeforeCompile) schützen. Nach eigenen Ersetzungen aufrufen:
 *  die Klemme steht dann hinter allem, was das Material noch auf die Abgabe addiert. `umgebung` = ShaderChunk.envmap_physical_pars_fragment. */
export function schuetzeMaterial(fragment: string, umgebung: string): string {
  for (const s of [LICHT, ABGABE, UMGEBUNG]) if (!fragment.includes(s)) throw new Error('Material: Shader von three passt nicht mehr zum Schutz gegen Ausreißer (' + s + ')');
  // `rein` steht vor dem Baustein des Umgebungslichts (GLSL kennt eine Funktion erst nach ihrer Definition)
  return fragment.replace(UMGEBUNG, REIN_GLSL + '\n' + schuetzeUmgebung(umgebung)).replace(LICHT, LICHT + RAHMEN_GLSL).replace(ABGABE, 'outgoingLight = rein( outgoingLight );\n' + ABGABE);
}
