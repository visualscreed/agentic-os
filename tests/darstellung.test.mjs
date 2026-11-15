// Darstellung des Orbits am Handy (iPhone-Befund 14.11.2026): Qualitätsregelung mit Erholung und Untergrenze der Pixeldichte, Lage der
// Etiketten im freien Bereich der Bühne, Schutz der Shader gegen Ausreißer. Die Logik liegt in reinen Modulen
// (web/src/orbit/orbit3d/qualitaet.ts, orbit3d/schutz.ts, orbit/etiketten.ts); was nur im Browser prüfbar ist (Leinwand nach Größenänderung,
// Helligkeit der Körper, Auflösung nach Absenkung, echte Kästen der Etiketten), prüft tests/iphone-darstellung.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './hilfen.mjs';

const Q = await import('../web/src/orbit/orbit3d/qualitaet.ts');
const E = await import('../web/src/orbit/etiketten.ts');
const S = await import('../web/src/orbit/orbit3d/schutz.ts');
const WEB = path.join(REPO, 'web');
const lies = (p) => fs.readFileSync(path.join(WEB, p), 'utf8');

// ───────────────────────── Qualitätsregelung ─────────────────────────

const IPHONE = { geraetDpr: 3, dprMax: 1.5, bloom: true, dof: true, fps: 60 };   // Geräteklasse „mittel“
const RETINA = { geraetDpr: 2, dprMax: 2, bloom: true, dof: true, fps: 60 };     // Geräteklasse „hoch“
/** Regelung mit Messwerten füttern: `ms(stufe)` = Zeit bis zum nächsten Bildtakt auf dieser Stufe. Liefert die Ereignisse. */
function lauf(q, sekunden, ms, t0 = 0) {
  const ev = []; let t = t0;
  while (t < t0 + sekunden * 1000) { const d = ms(q.stufe, t); t += d; const e = q.probe(d, t); if (e) ev.push({ ...e, t: Math.round(t) }); }
  return { ev, t };
}

test('Qualität: Leiter senkt erst Effekte, dann die Pixeldichte, zuletzt die Bildrate; nie unter 1,5 auf Retina', () => {
  assert.deepEqual(Q.leiter(IPHONE), [
    { dpr: 1.5, bloom: true, dof: true, fps: 60 }, { dpr: 1.5, bloom: true, dof: false, fps: 60 }, { dpr: 1.5, bloom: false, dof: false, fps: 60 }, { dpr: 1.5, bloom: false, dof: false, fps: 30 },
  ], 'iPhone: die Auflösung bleibt auf jeder Stufe gleich');
  assert.deepEqual(Q.leiter(RETINA).map((s) => [s.dpr, s.bloom, s.dof, s.fps]), [[2, true, true, 60], [2, true, false, 60], [2, false, false, 60], [1.5, false, false, 60], [1.5, false, false, 30]]);
  assert.deepEqual(Q.leiter({ geraetDpr: 1, dprMax: 2, bloom: true, dof: true, fps: 60 }).map((s) => s.dpr), [1, 1, 1, 1], 'Bildschirm mit Dichte 1: nie darunter, nie hochgerechnet');
  assert.deepEqual(Q.leiter({ geraetDpr: 3, dprMax: 1.5, bloom: false, dof: false, fps: 30 }), [{ dpr: 1.5, bloom: false, dof: false, fps: 30 }], 'schwaches Gerät: eine Stufe, aber mit 1,5');
  for (const geraetDpr of [1, 1.25, 1.5, 2, 2.625, 3, 4]) for (const dprMax of [1.5, 2]) for (const s of Q.leiter({ geraetDpr, dprMax, bloom: true, dof: true, fps: 60 })) {
    assert.ok(s.dpr >= Math.min(geraetDpr, Q.DPR_MIN) - 1e-9, `Dichte ${s.dpr} bei Gerät ${geraetDpr}`);
    assert.ok(s.dpr <= geraetDpr + 1e-9, 'nie mehr Pixel als der Bildschirm hat');
  }
  const l = Q.leiter(RETINA); for (let i = 1; i < l.length; i++) assert.ok(l[i].dpr <= l[i - 1].dpr && l[i].fps <= l[i - 1].fps, 'Leiter fällt monoton');
  assert.throws(() => new Q.Qualitaet([]));
});

test('Qualität: echte Last senkt die Stufe, bis der Takt reicht; die Pixeldichte bleibt', () => {
  const q = new Q.Qualitaet(Q.leiter(IPHONE));
  // Bildzeit je Stufe: voll 40 ms (25 Bilder/s), ohne Tiefenunschärfe 30 ms, ohne Bloom 20 ms (50 Bilder/s: reicht)
  const { ev } = lauf(q, 60, (s) => [40, 30, 20, 14][s]);
  assert.deepEqual(ev.map((e) => e.stufe), [1, 2]);
  assert.equal(q.stufe, 2); assert.equal(q.aktuell.dpr, 1.5); assert.equal(q.aktuell.fps, 60);
  assert.ok(ev[0].t >= 3900 && ev[0].t <= 4200, 'zwei langsame Fenster (je 2 s) in Folge, nicht eines: ' + ev[0].t);
  assert.match(ev[0].grund, /Bildtakt 25 < 43/);
});

test('Qualität: nach einer Absenkung erholt sich die Stufe wieder (vorher: nie, erst Neuladen half)', () => {
  const q = new Q.Qualitaet(Q.leiter(IPHONE));
  let { t } = lauf(q, 30, (s) => [40, 30, 20, 14][s]);
  assert.equal(q.stufe, 2);
  // Die Last ist weg (16,7 ms auf jeder Stufe): nach je 10 s gutem Takt eine Stufe hinauf, bis ganz oben
  const r = lauf(q, 40, () => 16.7, t); t = r.t;
  assert.deepEqual(r.ev.map((e) => e.stufe), [1, 0]);
  assert.equal(q.stufe, 0); assert.deepEqual(q.aktuell, { dpr: 1.5, bloom: true, dof: true, fps: 60 });
  const abstand = r.ev[1].t - r.ev[0].t; assert.ok(abstand >= 10000 && abstand <= 12500, 'Wartezeit je Stufe etwa 10 s: ' + abstand);
  // Künstliche Absenkung von außen (Prüfung): erholt sich genauso
  q.setze(3); assert.equal(q.stufe, 3); assert.equal(q.aktuell.fps, 30);
  lauf(q, 60, () => 16.7, t);
  assert.equal(q.stufe, 0);
});

test('Qualität: Hysterese, kein Pendeln (ein gescheiterter Versuch hinauf verdoppelt die Wartezeit)', () => {
  const q = new Q.Qualitaet(Q.leiter(IPHONE));
  // Dauerlast: volle Qualität schafft 25 Bilder/s, ohne Tiefenunschärfe 60. Die Regelung versucht es wieder, aber immer seltener.
  const { ev } = lauf(q, 600, (s) => (s === 0 ? 40 : 16.7));
  const hinauf = ev.filter((e) => e.stufe === 0).map((e) => e.t);
  assert.ok(hinauf.length >= 3 && hinauf.length <= 7, 'in zehn Minuten nur wenige Versuche: ' + hinauf.length);
  const pausen = hinauf.slice(1).map((t, i) => t - hinauf[i]);
  for (let i = 1; i < pausen.length; i++) assert.ok(pausen[i] > pausen[i - 1] * 1.5, 'Abstände wachsen: ' + pausen.join(', '));
  assert.ok(q.wartezeit <= Q.REGELN.erholungMaxMs);
  // Hält die Stufe nach dem Hinaufgehen, gilt wieder die kurze Wartezeit
  const q2 = new Q.Qualitaet(Q.leiter(IPHONE)); let r = lauf(q2, 40, (s) => (s === 0 ? 40 : 16.7)); // einmal gescheitert
  assert.ok(q2.wartezeit > Q.REGELN.erholungMs);
  r = lauf(q2, 200, () => 16.7, r.t); assert.equal(q2.stufe, 0); assert.equal(q2.wartezeit, Q.REGELN.erholungMs);
});

test('Qualität: Ruhe, Pause und einzelne Aussetzer gelten nicht als langsam (das senkte die Stufe am iPhone ohne Not)', () => {
  const q = new Q.Qualitaet(Q.leiter(IPHONE));
  // Ruhe: Die Szene zeichnet nur jedes zweite Bild, der Bildtakt des Browsers bleibt bei 16,7 ms. Gemessen wird der Takt, nicht die Zahl der Bilder.
  let t = 0; const ev = [];
  for (let i = 0; i < 1800; i++) { t += 33.3; const e = q.probe(16.7, t); if (e) ev.push(e); }
  assert.deepEqual(ev, []); assert.equal(q.stufe, 0);
  // Pause (Blatt über der Bühne, Tab im Hintergrund): danach beginnt das Fenster neu; fünf Pausen hintereinander ändern nichts
  for (let p = 0; p < 5; p++) { t += 8000; q.unterbrich(); for (let i = 0; i < 30; i++) { t += 16.7; const e = q.probe(16.7, t); if (e) ev.push(e); } }
  assert.deepEqual(ev, []);
  // Einzelne Aussetzer (Shader übersetzen, Speicherbereinigung): der Median des Fensters bleibt beim Takt
  for (let i = 0; i < 600; i++) { const d = i % 40 === 0 ? 400 : 16.7; t += d; const e = q.probe(d, t); if (e) ev.push(e); }
  assert.deepEqual(ev, []); assert.equal(q.stufe, 0);
  // Ungültige Messwerte werden übergangen
  assert.equal(q.probe(0, t), null); assert.equal(q.probe(-5, t), null); assert.equal(q.probe(NaN, t), null); assert.equal(q.probe(Infinity, t), null);
});

test('Qualität: Stromsparmodus (Bildtakt vom Gerät auf 30 begrenzt): volle Qualität statt dauerhaft abgesenkt', () => {
  const q = new Q.Qualitaet(Q.leiter(IPHONE));
  const a = lauf(q, 60, () => 33.3);
  assert.equal(q.stufe, 0, 'die Leiter hat nichts gebracht, also zurück nach oben'); assert.ok(q.deckel > 29 && q.deckel < 31);
  assert.equal(a.ev.at(-1).stufe, 0); assert.match(a.ev.at(-1).grund, /vom Gerät begrenzt/);
  assert.ok(a.ev.every((e) => e.art === 'stufe'), 'kein Rückfall auf 2D');
  // Solange das Gerät bremst, bleibt es ruhig oben
  const b = lauf(q, 120, () => 33.3, a.t); assert.deepEqual(b.ev, []); assert.equal(q.stufe, 0);
  // Der Stromsparmodus endet: die Begrenzung fällt weg, und echte Last würde wieder erkannt
  const c = lauf(q, 10, () => 16.7, b.t); assert.equal(q.deckel, null);
  lauf(q, 30, (s) => [40, 16.7, 16.7, 16.7][s], c.t); assert.equal(q.stufe, 1);
});

test('Qualität: hoffnungslos langsam: gleich ganz hinunter, dann Rückfall auf 2D', () => {
  const q = new Q.Qualitaet(Q.leiter(IPHONE));
  const { ev } = lauf(q, 60, () => 250);
  assert.deepEqual(ev.slice(0, 2).map((e) => [e.art, e.stufe]), [['stufe', 3], ['zuLangsam', undefined]]);
  assert.match(ev[1].grund, /zu langsam \(4 Bilder\/s\)/);
  // eine einzige Stufe (schwaches Gerät): direkt der Rückfall
  const q1 = new Q.Qualitaet(Q.leiter({ geraetDpr: 3, dprMax: 1.5, bloom: false, dof: false, fps: 30 }));
  assert.equal(lauf(q1, 20, () => 250).ev[0].art, 'zuLangsam');
  // unten langsam, aber benutzbar (20 Bilder/s): bleibt 3D
  const q2 = new Q.Qualitaet(Q.leiter(IPHONE)); const r = lauf(q2, 120, (s) => [70, 65, 60, 50][s]);
  assert.equal(q2.stufe, 3); assert.ok(r.ev.every((e) => e.art === 'stufe'));
});

// ───────────────────────── Etiketten am Handy ─────────────────────────

const FREI_390 = { l: 0, t: 62, r: 390, b: 674 }, FREI_375 = { l: 0, t: 62, r: 375, b: 497 };
const KAPSEL = { w: 150, h: 36 };
const innen = (k, f) => k.t >= f.t - 1e-6 && k.b <= f.b + 1e-6;

test('Etiketten: bleiben im freien Bereich, notfalls auf der anderen Seite des Körpers', () => {
  // Körper weit unten (Coder im Befund): Wunsch „unten“ ragte unter die Kapsel bzw. Suche, also nach oben
  const unten = E.platziere({ x: 290, y: 650, r: 22 }, KAPSEL, FREI_390, false);
  assert.equal(unten.oben, true); assert.equal(unten.sy, 0); assert.ok(innen(E.kastenMitLage({ x: 290, y: 650, r: 22 }, KAPSEL, unten), FREI_390));
  // Körper weit oben (HQ): Wunsch „oben“ ragte unter die Kopfzeile, also nach unten
  const oben = E.platziere({ x: 200, y: 110, r: 22 }, KAPSEL, FREI_390, true);
  assert.equal(oben.oben, false); assert.ok(innen(E.kastenMitLage({ x: 200, y: 110, r: 22 }, KAPSEL, oben), FREI_390));
  // Platz auf der Wunschseite: nichts ändert sich
  assert.deepEqual(E.platziere({ x: 200, y: 300, r: 22 }, KAPSEL, FREI_390, false), { oben: false, sx: 0, sy: 0 });
  assert.deepEqual(E.platziere({ x: 200, y: 300, r: 22 }, KAPSEL, FREI_390, true), { oben: true, sx: 0, sy: 0 });
  // Keine Seite passt (sehr flacher Bereich): in den Bereich geschoben, nie unter Kopfzeile oder Suche
  const eng = { l: 0, t: 62, r: 375, b: 150 }; const p = { x: 180, y: 105, r: 24 };
  for (const w of [true, false]) { const l = E.platziere(p, KAPSEL, eng, w); assert.notEqual(l.sy, 0); assert.ok(innen(E.kastenMitLage(p, KAPSEL, l), eng)); }
});

test('Etiketten: seitlich ganz im Bild (auch breite Kapseln am Rand), ruhiges Halten der Seite', () => {
  const breit = { w: 212, h: 36 }; // „Researcher bereit +9“
  const l = E.platziere({ x: 30, y: 400, r: 22 }, breit, FREI_390, false); const k = E.kastenMitLage({ x: 30, y: 400, r: 22 }, breit, l);
  assert.ok(k.l >= E.RAND && k.r <= 390 - E.RAND, 'links nicht abgeschnitten');
  const r = E.platziere({ x: 380, y: 400, r: 22 }, breit, FREI_390, false); assert.ok(E.kastenMitLage({ x: 380, y: 400, r: 22 }, breit, r).r <= 390 - E.RAND);
  const riesig = { w: 420, h: 36 }; const m = E.kastenMitLage({ x: 100, y: 400, r: 22 }, riesig, E.platziere({ x: 100, y: 400, r: 22 }, riesig, FREI_390, false));
  assert.equal((m.l + m.r) / 2, 195, 'breiter als die Bühne: mittig');
  // Halten: Ein Etikett, das gewechselt hat, springt erst zurück, wenn auf der Wunschseite spürbar Platz ist (der Körper schwebt um einige Pixel)
  const grenze = FREI_390.b - 36 - (22 + 7); // y, bei dem „unten“ genau passt
  assert.equal(E.platziere({ x: 200, y: grenze, r: 22 }, KAPSEL, FREI_390, false).oben, false, 'ohne Vorgeschichte: passt, also Wunschseite');
  assert.equal(E.platziere({ x: 200, y: grenze - 3, r: 22 }, KAPSEL, FREI_390, false, true).oben, true, 'war oben, unten nur 3 px Luft: bleibt oben');
  assert.equal(E.platziere({ x: 200, y: grenze - E.HALTEN - 1, r: 22 }, KAPSEL, FREI_390, false, true).oben, false, 'genug Luft: zurück');
});

test('Etiketten: an jedem Ort der Bühne im freien Bereich (390 × 844 und 375 × 667)', () => {
  let z = 7; const zufall = () => { z = (z * 16807) % 2147483647; return z / 2147483647; };
  for (const f of [FREI_390, FREI_375]) for (let i = 0; i < 4000; i++) {
    const p = { x: zufall() * f.r, y: f.t - 40 + zufall() * (f.b - f.t + 80), r: 14 + zufall() * 22 }; const m = { w: 110 + zufall() * 110, h: 30 + zufall() * 10 };
    for (const w of [true, false]) for (const bisher of [undefined, true, false]) {
      const l = E.platziere(p, m, f, w, bisher); const k = E.kastenMitLage(p, m, l);
      assert.ok(innen(k, f), `senkrecht außerhalb: ${JSON.stringify({ p, m, l, k })}`);
      assert.ok(k.l >= f.l + E.RAND - 1e-6 && k.r <= f.r - E.RAND + 1e-6, `seitlich außerhalb: ${JSON.stringify({ p, m, l, k })}`);
    }
  }
});

// ohne seitliches Ausrücken (maxDx 0): nur die Kennungen, die auf die Gegenseite wechseln (die Regel des Handys vor dem Ausrücken)
const wechsler = (basis, gegen, fest) => [...E.ordneEtiketten(basis, gegen, fest, { l: -1e6, t: -1e6, r: 1e6, b: 1e6 }, 0)].filter(([, l]) => l.seite).map(([id]) => id);

test('Etiketten D1j: unten kein Platz → darüber; Überdeckungen wechseln die Seite, Abzeichen und HQ-Zeile sind Hindernisse', () => {
  assert.equal(E.wunschOben({ x: 200, y: 300, r: 20 }, 400, 900, true), true, 'über dem Kern');
  assert.equal(E.wunschOben({ x: 200, y: 760, r: 20 }, 400, 900, true), true, 'unten Dock');
  assert.equal(E.wunschOben({ x: 200, y: 500, r: 20 }, 400, 900, true), false);
  assert.equal(E.wunschOben({ x: 200, y: 600, r: 20 }, 400, 844, false), true, 'Handy: Griff 214 px');
  const k = (id, l, t, z) => ({ id, l, t, r: l + 100, b: t + 30, z });
  const basis = [k('a', 0, 0, 0.1), k('b', 50, 10, 0.5), k('c', 400, 0, 0.2)];
  const gegen = new Map([['a', k('a', 0, 100, 0.1)], ['b', k('b', 50, 100, 0.5)], ['c', k('c', 400, 100, 0.2)]]);
  assert.deepEqual(wechsler(basis, gegen, []), ['b'], 'das hintere weicht aus');
  assert.deepEqual(wechsler(basis, gegen, [{ l: 390, t: 0, r: 520, b: 40 }]).sort(), ['b', 'c'], 'Abzeichen als Hindernis');
  assert.deepEqual(wechsler([k('a', 0, 0, 0)], new Map([['a', k('a', 0, 100, 0)]]), [{ l: 0, t: 90, r: 200, b: 200 }, { l: 0, t: 0, r: 200, b: 40 }]), [], 'Gegenseite belegt: bleibt');
});

test('Etiketten D1j: das eigene Abzeichen ist für das eigene Etikett kein Hindernis (sonst wechselt ein Etikett über dem Körper grundlos)', () => {
  const k = (id, l, t) => ({ id, l, t, r: l + 56, b: t + 30, z: 0.3 });
  const eigenes = { l: 40, t: 25, r: 62, b: 47, id: 'a' };
  assert.deepEqual(wechsler([k('a', 0, 0)], new Map([['a', k('a', 0, 100)]]), [eigenes]), [], 'eigenes Abzeichen');
  assert.deepEqual(wechsler([k('b', 0, 0)], new Map([['b', k('b', 0, 100)]]), [eigenes]), ['b'], 'fremdes Abzeichen bleibt Hindernis');
});

test('Etiketten D1j Desktop: sind beide Seiten belegt, rückt das Etikett seitlich aus (höchstens maxDx, im Rahmen); Hindernisse der Hülle zählen', () => {
  const k = (id, l, t, z) => ({ id, l, t, r: l + 100, b: t + 30, z });
  const rahmen = { l: 0, t: 0, r: 1000, b: 800 };
  // a vorn bei 200; b dahinter überlappt a auf beiden Seiten → rückt nach rechts neben a (a.r = 300 → b.l = 302)
  const basis = [k('a', 200, 100, 0.1), k('b', 250, 105, 0.5)];
  const gegen = new Map([['a', k('a', 200, 200, 0.1)], ['b', k('b', 250, 200, 0.5)]]);
  const g = E.ordneEtiketten(basis, gegen, [{ l: 200, t: 190, r: 360, b: 240 }], rahmen, 80);
  assert.deepEqual(g.get('a'), { seite: false, dx: 0 });
  assert.deepEqual(g.get('b'), { seite: false, dx: 52 }, 'kleinster freier Versatz');
  // Hindernis der Hülle (Navigation) unter dem Wunschplatz: Wechsel auf die Gegenseite
  const n = E.ordneEtiketten([k('c', 400, 700, 0.2)], new Map([['c', k('c', 400, 600, 0.2)]]), [{ l: 300, t: 690, r: 700, b: 800 }], rahmen, 80);
  assert.deepEqual(n.get('c'), { seite: true, dx: 0 });
  // nichts frei innerhalb maxDx bzw. im Rahmen: bleibt, wo es ist
  const voll = E.ordneEtiketten([k('d', 0, 0, 0.1), k('e', 0, 0, 0.2)], new Map(), [], { l: 0, t: 0, r: 120, b: 800 }, 80);
  assert.deepEqual(voll.get('e'), { seite: false, dx: 0 });
  // ohne Ausrücken (maxDx 0) bleibt es die einfache Regel: Seitenwechsel
  assert.deepEqual(wechsler(basis, gegen, []), ['b']);
});

// ───────────────────────── Schutz gegen Ausreißer ─────────────────────────

test('Schutz: die Ansatzstellen in den Shadern des installierten three-Pakets sind noch da', async () => {
  const drei = path.join(WEB, 'node_modules/three');
  const phys = (await import(path.join(drei, 'src/renderers/shaders/ShaderLib/meshphysical.glsl.js'))).fragment;
  const umgebung = (await import(path.join(drei, 'src/renderers/shaders/ShaderChunk/envmap_physical_pars_fragment.glsl.js'))).default;
  const schwelle = fs.readFileSync(path.join(drei, 'examples/jsm/shaders/LuminosityHighPassShader.js'), 'utf8');
  // Material: Tangentenrahmen nach dem Lichtmodell, Klemme vor der Abgabe, Umgebungslicht beim Lesen geklemmt, `rein` vor der ersten Verwendung
  const m = S.schuetzeMaterial(phys, umgebung);
  assert.ok(m.indexOf('vec3 rein(vec3 c)') > 0 && m.indexOf('vec3 rein(vec3 c)') < m.indexOf('reinBis( envMapColor.rgb, ENV_MAX )'));
  assert.ok(m.indexOf('#include <lights_physical_fragment>') < m.indexOf('material.anisotropyB = cross( normal, material.anisotropyT );'));
  assert.ok(m.indexOf('outgoingLight = rein( outgoingLight );') < m.indexOf('#include <opaque_fragment>'));
  assert.equal(m.split('envMapColor.rgb * envMapIntensity').length, 1, 'kein ungeklemmtes Lesen des Umgebungslichts mehr');
  assert.ok(m.split('reinBis( envMapColor.rgb, ENV_MAX )').length >= 3, 'Spiegelung und Grundlicht');
  assert.match(m, /#define ENV_MAX 6\.0/);
  assert.equal(m.includes('#include <envmap_physical_pars_fragment>'), false);
  // Eigene Ersetzungen der Materialien (Kante, Innenleuchten) stehen vor der Klemme
  const eigen = S.schuetzeMaterial(phys.replace('#include <opaque_fragment>', 'outgoingLight += vec3(9.0);\n#include <opaque_fragment>'), umgebung);
  assert.ok(eigen.indexOf('outgoingLight += vec3(9.0);') < eigen.indexOf('outgoingLight = rein( outgoingLight );'));
  // Bloom: Schwellenfilter
  const sf = /fragmentShader: \/\* glsl \*\/`([\s\S]*?)`/.exec(schwelle)[1]; const g = S.schuetzeSchwelle(sf);
  assert.ok(g.includes(S.SCHWELLE_LESEN + ' texel.rgb = max( reinBis( texel.rgb, 5.0 ), vec3( 0.0 ) );')); assert.ok(g.indexOf('vec3 rein(vec3 c)') < g.indexOf('void main()'));
  // Passt ein Shader nicht mehr (neue three-Fassung), bricht der Aufbau ab (dann bleibt die 2D-Fassung) statt still ohne Schutz zu laufen
  assert.throws(() => S.schuetzeMaterial('void main() {}', umgebung), /passt nicht mehr/);
  assert.throws(() => S.schuetzeMaterial(phys, 'vec3 nichts;'), /passt nicht mehr/);
  assert.throws(() => S.schuetzeSchwelle('void main() {}'), /passt nicht mehr/);
  assert.ok(S.GRENZEN.hdrMax > S.GRENZEN.envMax && S.GRENZEN.envMax > 5.2, 'Grenzen über den gewollten Werten (Softbox 5, gemessen 5,13)');
  assert.ok(S.GRENZEN.bloomMax > 4.88 && S.GRENZEN.bloomMax <= S.GRENZEN.hdrMax, 'der Bloom bekommt die hellste gewollte Stelle der dunklen Fassung (4,88), aber nicht mehr als ein Körper abgeben darf');
  assert.ok(S.GRENZEN.rauMin >= 0.0525, 'nicht unter der Rauheit, die three selbst erzwingt');
});

test('Schutz und Regelung sind in der Szene verdrahtet (Regeln im Code)', () => {
  const sz = lies('src/orbit/orbit3d/scene.ts'), ag = lies('src/orbit/orbit3d/agenten.ts'), po = lies('src/orbit/orbit3d/post.ts');
  // Körper und Kern: Schutz in onBeforeCompile; Mindest-Rauheit beim Überblenden
  assert.match(ag, /sh\.fragmentShader = schuetzeMaterial\(sh\.fragmentShader, ShaderChunk\.envmap_physical_pars_fragment\)/);
  assert.match(sz, /sh\.fragmentShader = schuetzeMaterial\(sh\.fragmentShader, ShaderChunk\.envmap_physical_pars_fragment\)/);
  assert.match(ag, /m\.roughness = Math\.max\(GRENZEN\.rauMin, /); assert.match(ag, /m\.clearcoatRoughness = Math\.max\(GRENZEN\.rauMin, /);
  // Lichtkante: Basis der Potenz begrenzt (pow mit negativer Basis ist nicht definiert)
  assert.match(sz, /float ndv = clamp\(dot\(normalize\(vN\), normalize\(vV\)\), 0\.0, 1\.0\); float f = pow\(1\.0-ndv, uP\)/);
  // Nachbearbeitung: Schwellenfilter geschützt, jede Abfrage der Szene im Abschluss über `tx` (geklemmt)
  assert.match(po, /schuetzeSchwelle\(bloom\.materialHighPassFilter\.fragmentShader\)/);
  const abschluss = /const FIN_F = `([\s\S]*?)`;/.exec(po)[1];
  assert.equal(abschluss.split('texture2D(tDiffuse').length, 2, 'die Szene wird nur an einer Stelle gelesen (in tx)');
  assert.match(abschluss, /vec3 tx\(vec2 uv\)\{ return rein\(texture2D\(tDiffuse, uv\)\.rgb\); \}/);
  // Immer über das Render-Ziel (Kantenglättung), keine Stufe mit Pixeldichte unter 1,5, keine Einbahnstraße mehr
  assert.equal(/renderer\.render\(this\.scene, this\.cam\)/.test(sz), false, 'kein direktes Zeichnen ohne Nachbearbeitung');
  assert.equal(/setTier|slowCount|adaptAt/.test(sz), false, 'die alte Absenkung ohne Rückweg ist weg');
  const stufen = /const TIERS[^=]*= \{([\s\S]*?)\n\};/.exec(sz)[1];
  assert.deepEqual([...stufen.matchAll(/dpr: ([\d.]+)/g)].map((m) => Number(m[1])), [2, 1.5, 1.5]);
  assert.match(po, /samples: 4/);
  // Größenänderung: sofort neu zeichnen; ohne Änderung die Leinwand nicht anfassen
  assert.match(sz, /if \(groesse === this\.groesse\) return;/); assert.match(sz, /this\.updateCam\(0, true\); this\.kick\(\.5\);\n    this\.zeichneSofort\(\);/);
  // Shader vorab: für das Render-Ziel und in der durchsichtigen Fassung
  assert.match(sz, /this\.post\.mitZiel\(\(\) => this\.renderer\.compileAsync\(this\.scene, this\.cam\)\)/); assert.match(sz, /a\.form\.variante\(true\)/);
});

test('Handy: Griff statt Kapsel „Lage und Inbox“, Desktop unverändert', () => {
  const heute = lies('src/views/Heute.tsx'), v4 = lies('src/styles/v4.css');
  assert.match(heute, /className=\{`griff\$\{gescrollt \|\| fokus \? ' is-weg' : ''\}`\} aria-label="Lage und Inbox öffnen"/);
  assert.match(heute, /<span className="griff__leiste" aria-hidden="true" \/>/);
  assert.equal(/>Lage und Inbox</.test(heute), false, 'kein sichtbarer Text mehr');
  assert.equal(/className=\{?[`"']cue/.test(heute), false);
  for (const datei of fs.readdirSync(path.join(WEB, 'src/styles'))) assert.equal(/\.cue\b/.test(lies('src/styles/' + datei)), false, datei + ': Regeln der Kapsel entfernt');
  // Griff: schlank (Leiste 40 × 5), Trefferfläche mindestens 24 px hoch, direkt über der Suche (deren Oberkante: 88 + 48 = 136 px über dem Rand)
  const griff = /\.griff \{([^}]*)\}/.exec(v4)[1];
  assert.match(griff, /bottom: calc\(138px \+ var\(--safe-b\)\)/); assert.match(griff, /width: 88px; height: 28px/);
  assert.match(v4, /\.griff__leiste \{[^}]*width: 40px; height: 5px/);
  assert.match(v4, /\.griff\.is-weg \{[^}]*visibility: hidden/, 'verborgen auch für Screenreader');
  // Desktop: weder Griff noch „Orbit“-Knopf
  assert.match(v4, /@media \(min-width: 900px\) \{[\s\S]*?\.zurueck, \.griff \{ display: none; \}/);
  // Desktop-Kapseln am Rand (D1j): Projekte (P) links, Als Nächstes (N) rechts, Im Orbit (O) unten; keine Team-Kapsel (T) mehr
  const kapseln = [...heute.matchAll(/className=\{?[`"]hdl hdl--[^>]*aria-keyshortcuts="(\w)"/g)].map((m) => m[1]);
  assert.deepEqual(kapseln, ['P', 'N', 'O']);
  assert.match(heute, /className="hdl hdl--team hdl--projekte"/, 'Lage links mittig aus den Regeln der bisherigen Kapsel');
});
