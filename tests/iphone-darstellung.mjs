#!/usr/bin/env node
// Prüfung der Orbit-Darstellung im echten Browser (iPhone-Befund 14.11.2026). Ergänzt tests/darstellung.test.mjs um alles, was nur mit
// Leinwand und Layout prüfbar ist. Läuft gegen den Belege-Build (ORBIT_PRUEF=1 npm --prefix web run build → .tmp/dist-pruef) mit den
// Testdaten aus tests/fixture.mjs; Browser und Instanz: tests/pw-hilfen.mjs (Playwright aus PW_DIR, Standard .tmp/pw).
//
// Aufruf:  node tests/iphone-darstellung.mjs [--web3d <dist>] [--browser chromium|webkit] [--nur <teile>] [--bilder <ordner>] [--name <kürzel>] [--vorher]
//   --nur     Teile, mit Komma getrennt: leinwand, helligkeit, qualitaet, kontext, etiketten, haenger, griff (Standard: alle)
//   --bilder  Screenshots 390 × 844 (Übersicht, Fokus, eingespeister Ausreißer) in diesen Ordner, Dateiname mit --name (z. B. nachher)
//   --vorher  Lauf gegen einen alten Stand (z. B. den Belege-Build von main): Abweichungen werden nur berichtet, das Skript endet mit 0.
//             Dient als Gegenprobe: dieselben Messungen zeigen dort die Fehler.
//
// Teile:
//   leinwand    Nach einer Größenänderung (auch einer ohne Änderung) und in jedem Bild einer Fokusfahrt ist die Leinwand gezeichnet, nie schwarz.
//   helligkeit  Die Szene bleibt im erlaubten Helligkeitsbereich (Gleitkomma-Ziel ausgelesen, beide Stimmungen). Ein künstlich eingespeister
//               Ausreißer an einem Projekt (sehr groß, unendlich, ungültig) macht das Bild weder schwarz noch weiß.
//   qualitaet   Künstliche Absenkung über eingespeiste Messwerte: Effekte fallen weg, die Auflösung der Leinwand bleibt (nie unter 1,5 auf
//               Retina); mit gutem Takt erholt sich die Stufe wieder bis ganz oben. Dazu Geräteklasse „hoch“ (Dichte 2 → 1,5 → 2) und „niedrig“.
//   kontext     Verlorener Grafikkontext: Die Szene wird neu aufgebaut, in richtiger Auflösung; nach dem dritten Verlust bleibt es bei 2D.
//   etiketten   390 × 844 und 375 × 667: Kein Etikett liegt unter Kopfzeile, Griff, Suche oder Navigation, in jeder Drehung der Kamera.
//   haenger     Der erste Fokus übersetzt kein neues Shader-Programm (alles vorab übersetzt).
//   griff       Am Handy ein Griff ohne Text mit dem Namen „Lage und Inbox öffnen“, Tippen öffnet das Blatt; am Desktop weder Griff noch Kapsel.
// Der Browser läuft ohne Grafikkarte (Software-WebGL): Bildraten aus diesem Lauf sagen nichts über echte Geräte; geprüft werden Inhalte und Regeln.
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './hilfen.mjs';
import { starteInstanz, starteBrowser, oeffne, dreiD, fest, schlaf } from './pw-hilfen.mjs';

const arg = (name, std) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : std; };
const WEB3D = path.resolve(arg('web3d', path.join(REPO, '.tmp/dist-pruef')));
const BROWSER = arg('browser', 'chromium');
const NUR = arg('nur', '').split(',').filter(Boolean);
const BILDER = arg('bilder', null) ? path.resolve(arg('bilder', '')) : null;
const NAME = arg('name', 'nachher');
const VORHER = process.argv.includes('--vorher');
const will = (teil) => !NUR.length || NUR.includes(teil);

const bericht = {}; const fehler = [];
const pruefe = (ok, text) => { if (!ok) { fehler.push(text); console.log('  ✖ ' + text); } else console.log('  ✔ ' + text); return ok; };

// ---------- Messungen in der Seite ----------
/** Leinwand so, wie sie gerade ist, in ein kleines 2D-Bild lesen (im selben Schritt wie das Zeichnen, sonst ist der Puffer schon abgegeben). */
const LESE = `(() => { const c = document.querySelector('.o3__canvas'); const k = document.createElement('canvas'); k.width = 130; k.height = Math.round(130 * c.height / c.width);
  const g = k.getContext('2d', { willReadFrequently: true }); g.drawImage(c, 0, 0, k.width, k.height); const d = g.getImageData(0, 0, k.width, k.height).data; const n = k.width * k.height;
  let schwarz = 0, weiss = 0, sum = 0; for (let i = 0; i < n; i++) { const l = d[i * 4] * .2126 + d[i * 4 + 1] * .7152 + d[i * 4 + 2] * .0722; sum += l; if (l < 2) schwarz++; if (l > 250) weiss++; }
  return { mittel: Number((sum / n).toFixed(1)), schwarz: Number((schwarz / n).toFixed(3)), weiss: Number((weiss / n).toFixed(3)), breite: c.width, hoehe: c.height }; })()`;
/** Szene ohne Nachbearbeitung in ein Gleitkomma-Ziel zeichnen und die größte Helligkeit lesen (linear, vor Bloom und Tonwertkurve). */
const HDR = `(() => { const o = window.__orbit; const R = o.renderer; const RT = o.tile.constructor; const W = Math.round(o.w * o.dpr), H = Math.round(o.h * o.dpr);
  const rt = (window.__rt && window.__rt.width === W && window.__rt.height === H) ? window.__rt : (window.__rt = new RT(W, H, { type: 1015 }));
  const buf = (window.__buf && window.__buf.length === W * H * 4) ? window.__buf : (window.__buf = new Float32Array(W * H * 4));
  R.setRenderTarget(rt); R.clear(); R.render(o.scene, o.cam); R.readRenderTargetPixels(rt, 0, 0, W, H, buf); R.setRenderTarget(null);
  let max = 0, nan = 0, inf = 0; for (let p = 0; p < W * H; p++) { const r = buf[p * 4], g = buf[p * 4 + 1], b = buf[p * 4 + 2]; if (r !== r || g !== g || b !== b) { nan++; continue; } const m = Math.max(r, g, b); if (!isFinite(m)) { inf++; continue; } if (m > max) max = m; }
  return { max: Number(max.toFixed(2)), nan, inf }; })()`;
const js = (page, ausdruck) => page.evaluate(ausdruck);
const bild = async (page, datei) => { if (!BILDER) return; fs.mkdirSync(BILDER, { recursive: true }); await page.screenshot({ path: path.join(BILDER, datei) }); console.log('  Bild', path.relative(REPO, path.join(BILDER, datei))); };

async function seite(browser, s, opt) {
  const q = await oeffne(browser, s, opt);
  await dreiD(q.page);
  await fest(q.page, 1500);
  return q;
}
const fokus = async (page, id, ms = 4500) => { await page.evaluate((i) => document.querySelector(`.o3tag[data-id="${i}"]`).click(), id); await page.waitForSelector('.fokus', { timeout: 15000 }); await schlaf(400); await fest(page, ms); };

// ---------- Teile ----------
async function leinwand(browser, s) {
  console.log('Leinwand: nach Größenänderung und im Fokus gezeichnet');
  const { page, ctx, konsole } = await seite(browser, s, { width: 390, height: 844, dpr: 3, pfad: '/?adapt=0' });
  const r = {};
  r.normal = await js(page, `(() => { window.__orbit.advance(0); return ${LESE}; })()`);
  // 1) Größenänderung ohne Änderung (der ResizeObserver meldet sich auch so): Leinwand darf nicht leer werden
  r.ohne_aenderung = await js(page, `(() => { const o = window.__orbit; o.advance(0); o.resize(); return ${LESE}; })()`);
  // 2) echte Größenänderung (Bühne niedriger): sofort neu gezeichnet, im selben Schritt, ohne auf die Bildschleife zu warten
  r.neue_groesse = await js(page, `(() => { const o = window.__orbit; const b = document.querySelector('.buehne'); b.style.minHeight = '0'; b.style.height = '700px'; o.resize(); return ${LESE}; })()`);
  // 3) dasselbe über den ResizeObserver (wie am Gerät): danach stimmt die Größe der Leinwand
  await js(page, `(() => { const b = document.querySelector('.buehne'); b.style.height = ''; b.style.minHeight = ''; })()`); await schlaf(600);
  r.zurueck = await js(page, `(() => { const o = window.__orbit; const c = document.querySelector('.o3__canvas'); return { breite: c.width, hoehe: c.height, soll: [Math.round(o.w * o.dpr), Math.round(o.h * o.dpr)] }; })()`);
  // 4) Fokusfahrt: jedes Bild der Fahrt lesen
  await page.evaluate(() => document.querySelector('.o3tag[data-id="alpha"]').click()); await page.waitForSelector('.fokus', { timeout: 15000 }); await schlaf(300);
  const fahrt = []; for (let i = 0; i < 24; i++) fahrt.push(await js(page, `(() => { window.__orbit.takt(true); window.__orbit.advance(50); return ${LESE}; })()`));
  r.fahrt = { bilder: fahrt.length, dunkelstes: Math.min(...fahrt.map((f) => f.mittel)), schwarz_max: Math.max(...fahrt.map((f) => f.schwarz)) };
  await fest(page, 3000);
  // 5) Größenänderung im Fokus
  r.fokus_neue_groesse = await js(page, `(() => { const o = window.__orbit; const b = document.querySelector('.buehne'); b.style.minHeight = '0'; b.style.height = '720px'; o.resize(); return ${LESE}; })()`);
  r.konsole = konsole.slice(0, 5);
  bericht.leinwand = r;
  pruefe(r.normal.mittel > 8 && r.normal.schwarz < .5, `Ausgangsbild gezeichnet (Helligkeit ${r.normal.mittel})`);
  pruefe(r.ohne_aenderung.mittel > 8 && r.ohne_aenderung.schwarz < .5, `resize() ohne Änderung leert die Leinwand nicht (Helligkeit ${r.ohne_aenderung.mittel}, schwarz ${r.ohne_aenderung.schwarz})`);
  pruefe(r.neue_groesse.mittel > 8 && r.neue_groesse.schwarz < .5, `nach echter Größenänderung sofort gezeichnet (Helligkeit ${r.neue_groesse.mittel}, schwarz ${r.neue_groesse.schwarz})`);
  pruefe(r.zurueck.breite === r.zurueck.soll[0] && r.zurueck.hoehe === r.zurueck.soll[1], `ResizeObserver setzt die Größe der Leinwand (${r.zurueck.breite} × ${r.zurueck.hoehe})`);
  pruefe(r.fahrt.dunkelstes > 8 && r.fahrt.schwarz_max < .5, `Fokusfahrt: kein schwarzes Bild in ${r.fahrt.bilder} Bildern (dunkelstes ${r.fahrt.dunkelstes})`);
  pruefe(r.fokus_neue_groesse.mittel > 8 && r.fokus_neue_groesse.schwarz < .5, `Größenänderung im Fokus sofort gezeichnet (Helligkeit ${r.fokus_neue_groesse.mittel})`);
  await ctx.close();
}

async function helligkeit(browser, s) {
  console.log('Helligkeit: Bereich der Szene und eingespeiste Ausreißer');
  const r = {};
  for (const hell of [false, true]) {
    const { page, ctx } = await seite(browser, s, { width: 390, height: 844, dpr: 3, pfad: '/?adapt=0', hell });
    const name = hell ? 'hell' : 'dunkel';
    // Übersicht mit gedrehter Kamera und Fokus auf die Körper mit gebürsteten Flächen: größte Helligkeit vor der Nachbearbeitung
    const werte = [];
    for (let i = 0; i < 16; i++) werte.push(await js(page, `(() => { const o = window.__orbit; o.takt(true); o.yaw = ${(-1.1 + 2.2 * i / 15).toFixed(3)}; o.yawV = 0; o.lastInput = o.t; o.advance(100); return ${HDR}; })()`));
    await js(page, `(() => { const o = window.__orbit; o.yaw = 0; o.advance(100); })()`);
    for (const id of ['gamma', 'alpha']) { await fokus(page, id, 3000); for (let i = 0; i < 6; i++) werte.push(await js(page, `(() => { window.__orbit.advance(100); return ${HDR}; })()`)); await page.evaluate(() => document.querySelector('.zurueck').click()); await schlaf(300); await fest(page, 2500); }
    r[name] = { bilder: werte.length, max: Math.max(...werte.map((w) => w.max)), nan: werte.reduce((a, w) => a + w.nan, 0), inf: werte.reduce((a, w) => a + w.inf, 0) };
    if (!hell) {
      // Ausreißer einspeisen: Der GANZE Körper eines Projekts strahlt für ein Bild mit einem riesigen, unendlichen bzw. ungültigen Wert (schlimmster
      // Fall; am iPhone waren es vermutlich wenige Pixel). Über onBeforeRender, also nach allem, was die Szene je Bild an den Materialien setzt.
      await js(page, `window.__speiseAus = (a, wert) => { const alt = []; a.g.traverse((q) => { if (q.material && q.material.isMeshPhysicalMaterial) { const m = q.material; alt.push([q, q.onBeforeRender, m, m.emissive.clone(), m.emissiveIntensity]); q.onBeforeRender = () => { m.emissive.setRGB(1, 1, 1); m.emissiveIntensity = wert; }; } });
        return () => { for (const [q, f, m, e, i] of alt) { q.onBeforeRender = f; m.emissive.copy(e); m.emissiveIntensity = i; } }; }`);
      const ausreisser = {};
      for (const [art, wert] of [['gross', '3000'], ['unendlich', '1e30'], ['ungueltig', 'NaN']]) {
        ausreisser[art] = await js(page, `(() => { const o = window.__orbit; const out = {}; o.advance(0); const normal = ${LESE};
          for (const a of o.agents) { const zurueck = window.__speiseAus(a, ${wert});
            o.advance(0); const bild = ${LESE}; const hdr = ${HDR}; zurueck();
            o.advance(0); const danach = ${LESE};
            out[a.a.id] = { normal: normal.mittel, mittel: bild.mittel, schwarz: bild.schwarz, weiss: bild.weiss, weiss_normal: normal.weiss, hdr_max: hdr.max, hdr_nan: hdr.nan, hdr_inf: hdr.inf, danach: danach.mittel }; }
          return out; })()`);
      }
      r.ausreisser = ausreisser;
      // Glanzspitze nachstellen (vermutete Ursache am iPhone): wenige Pixel vor dem Körper des Projekts gamma mit einem Wert weit über dem Bereich,
      // als eigenes kleines Flächenstück ohne den Schutz der Körper-Materialien. Hier greift nur die Nachbearbeitung (Klemme vor dem Bloom, Abschluss).
      await js(page, `window.__funke = (wert, px) => { const o = window.__orbit; const a = o.agents.find((x) => x.a.id === 'gamma'); const Mesh = o.groundMesh.constructor, Flaeche = o.groundMesh.geometry.constructor, Mat = a.rimMat.constructor;
        const ort = a.g.position.clone(); const zurKamera = o.cam.position.clone().sub(ort).normalize(); ort.add(zurKamera);
        const d = o.cam.position.distanceTo(ort); const seite = 2 * d * Math.tan(o.cam.fov * Math.PI / 360) / o.h * (px / o.dpr);
        const m = new Mesh(new Flaeche(seite, seite), new Mat({ depthTest: false, vertexShader: 'void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: 'void main(){ gl_FragColor = vec4(vec3(' + wert.toFixed(1) + '), 1.0); }' }));
        m.position.copy(ort); m.quaternion.copy(o.cam.quaternion); m.renderOrder = 99; o.scene.add(m);
        return () => { o.scene.remove(m); m.geometry.dispose(); m.material.dispose(); }; }`);
      r.spitze = {};
      for (const [name, wert, px] of [['2 × 2 Pixel mit 2000', 2000, 2], ['2 × 2 Pixel mit 60000', 60000, 2], ['4 × 4 Pixel mit 60000', 60000, 4]]) {
        r.spitze[name] = await js(page, `(() => { const o = window.__orbit; o.advance(0); const normal = ${LESE}; const weg = window.__funke(${wert}, ${px}); o.advance(0); const bild = ${LESE}; weg(); o.advance(0); const danach = ${LESE};
          return { normal: normal.mittel, mittel: bild.mittel, weiss: bild.weiss, weiss_normal: normal.weiss, schwarz: bild.schwarz, danach: danach.mittel }; })()`);
      }
      await js(page, `(() => { window.__weg = window.__funke(60000, 2); window.__orbit.advance(0); })()`);
      await bild(page, `390_glanzspitze-${NAME}.png`);
      await js(page, `(() => { window.__weg(); window.__orbit.advance(0); })()`);
      await js(page, `(() => { const o = window.__orbit; window.__zurueck = window.__speiseAus(o.agents.find((x) => x.a.id === 'gamma'), 1e30); o.advance(0); })()`);
      await bild(page, `390_ausreisser-${NAME}.png`);
      await js(page, `(() => { window.__zurueck(); window.__orbit.advance(0); })()`);
    }
    await ctx.close();
  }
  bericht.helligkeit = r;
  for (const n of ['dunkel', 'hell']) pruefe(r[n].max <= 10 && r[n].nan === 0 && r[n].inf === 0, `${n}: größte Helligkeit der Szene ${r[n].max} (Grenze der Körper 8), kein NaN, kein Inf in ${r[n].bilder} Bildern`);
  for (const [art, je] of Object.entries(r.ausreisser)) {
    const w = Object.values(je); const heller = Math.max(...w.map((x) => x.mittel - x.normal)), weiss = Math.max(...w.map((x) => x.weiss - x.weiss_normal));
    pruefe(w.every((x) => x.schwarz < .5 && x.mittel > 8), `Ausreißer „${art}“ am ganzen Körper, an jedem der ${w.length} Projekte: Bild nie schwarz (schwarzer Anteil höchstens ${Math.max(...w.map((x) => x.schwarz))})`);
    // Grenze des schlimmsten Falls: Der Körper selbst darf für das eine Bild hell sein (er steht am Anschlag), das Bild als Ganzes nicht.
    // Ohne Schutz: ganzes Bild weiß (weißer Anteil 0,74) bzw. schwarz.
    pruefe(heller <= 26 && weiss <= .02, `Ausreißer „${art}“: Schaden begrenzt auf den Körper und einen Schein darum (Helligkeit des Bildes im Mittel um höchstens ${heller.toFixed(1)} von 255 verändert, weißer Anteil höchstens +${weiss.toFixed(3)})`);
    pruefe(w.every((x) => x.hdr_max <= 12 && x.hdr_nan === 0 && x.hdr_inf === 0), `Ausreißer „${art}“: Abgabe der Körper geklemmt (größter Wert der Szene ${Math.max(...w.map((x) => x.hdr_max))}: Körper höchstens 8, dazu aufgesetzte Lichtkanten; kein NaN, kein Inf)`);
    pruefe(w.every((x) => Math.abs(x.danach - x.normal) < 1.5), `Ausreißer „${art}“: das Bild danach ist wieder das alte`);
  }
  for (const [name, x] of Object.entries(r.spitze)) pruefe(x.mittel - x.normal <= 1.5 && x.weiss - x.weiss_normal <= .002 && x.schwarz < .5, `Glanzspitze (${name}): im Bild praktisch nicht zu sehen (im Mittel +${(x.mittel - x.normal).toFixed(1)} von 255, weißer Anteil +${(x.weiss - x.weiss_normal).toFixed(3)})`);
}

async function qualitaet(browser, s) {
  console.log('Qualität: künstliche Absenkung und Erholung der Auflösung');
  const r = {};
  // Messwerte einspeisen: `ms` je Bildtakt (eine Zahl oder eine Liste je Stufe) über `sek` Sekunden (eigene Uhr; die echte Bildrate der
  // Software-Grafik bleibt außen vor). Je Stufe verschieden, weil die Regelung sonst zu Recht annimmt, das Gerät bremse (Stromsparmodus).
  // `neu` = die Leinwand hat ihre Größe geändert (dann muss sie im selben Schritt neu gezeichnet sein; `bild` = ihre Helligkeit).
  const SPEISE = `window.__speise = (ms, sek) => { const o = window.__orbit; const c = document.querySelector('.o3__canvas'); window.__uhr = window.__uhr || 1e7; const stufen = []; let x = 0; while (x < sek * 1000) { const vor = o.qualitaet().stufe; const d = Array.isArray(ms) ? ms[vor] : ms; x += d; window.__uhr += d; const breite = c.width; o.taktProbe(d, window.__uhr); const q = o.qualitaet(); if (q.stufe !== vor) stufen.push({ stufe: q.stufe, dpr: q.dpr, bloom: q.bloomAn, dof: q.dofAn, fps: q.fps, breite: c.width, neu: c.width !== breite, bild: ${LESE}.mittel }); } return stufen; }`;
  const zustand = `(() => { const o = window.__orbit; const q = o.qualitaet(); const c = document.querySelector('.o3__canvas'); return { stufe: q.stufe, stufen: q.stufen, dpr: q.dpr, bloom: q.bloomAn, dof: q.dofAn, breite: c.width, css: c.clientWidth, attr: document.querySelector('.o3').dataset.stufe ?? null, klasse: document.querySelector('.o3').dataset.tier }; })()`;
  { // iPhone (Geräteklasse „mittel“, Bildschirm-Dichte 3)
    const { page, ctx } = await seite(browser, s, { width: 390, height: 844, dpr: 3, pfad: '/?adapt=0' });
    await js(page, SPEISE);
    const a = { start: await js(page, zustand) };
    a.absenkung = await js(page, `window.__speise([40, 36, 32, 28], 30)`); // zu langsam auf jeder Stufe mit 60 Bildern: Leiter hinunter
    a.unten = await js(page, zustand);
    a.erholung = await js(page, `window.__speise(16.7, 60)`);      // 60 Bilder/s: wieder hinauf
    a.oben = await js(page, zustand);
    await js(page, `window.__orbit.setzeStufe(3, 'Prüfung')`); a.von_hand = await js(page, zustand);
    a.erholung2 = await js(page, `window.__speise(16.7, 60)`); a.ende = await js(page, zustand);
    r.iphone = a; await ctx.close();
  }
  { // Geräteklasse „hoch“ auf Retina (Dichte 2): die Auflösung sinkt als Letztes auf 1,5 und kommt zurück
    const { page, ctx } = await seite(browser, s, { width: 480, height: 420, dpr: 2, mobile: false, pfad: '/?adapt=0&tier=hoch' }); // kleines Fenster: die Software-Grafik braucht sonst Minuten je Bild
    await js(page, SPEISE);
    const a = { start: await js(page, zustand) };
    a.absenkung = await js(page, `window.__speise([40, 36, 32, 28, 24], 40)`); a.unten = await js(page, zustand);
    a.erholung = await js(page, `window.__speise(16.7, 80)`); a.oben = await js(page, zustand);
    r.hoch = a; await ctx.close();
  }
  { // Geräteklasse „niedrig“ (schwaches Gerät) auf Retina: nie Dichte 1, immer mit Kantenglättung über das Render-Ziel
    const { page, ctx } = await seite(browser, s, { width: 390, height: 844, dpr: 3, pfad: '/?adapt=0&tier=niedrig' });
    r.niedrig = { start: await js(page, zustand), bild: await js(page, `(() => { window.__orbit.advance(0); return ${LESE}; })()`) };
    await bild(page, `390_stufe-niedrig-${NAME}.png`);
    await ctx.close();
  }
  bericht.qualitaet = r;
  const i = r.iphone;
  pruefe(i.start.stufe === 0 && i.start.dpr === 1.5 && i.start.breite === 585 && i.start.bloom && i.start.dof, `iPhone, Start: Stufe 0, Dichte 1,5, Leinwand ${i.start.breite} px breit, Bloom und Tiefenunschärfe an`);
  pruefe(i.unten.stufe === i.unten.stufen - 1 && !i.unten.bloom && !i.unten.dof, `iPhone, abgesenkt: Stufe ${i.unten.stufe} von ${i.unten.stufen - 1}, Effekte aus`);
  pruefe([i.unten, ...i.absenkung].every((x) => x.breite === 585 && x.dpr === 1.5), `iPhone: Auflösung bleibt auf jeder Stufe bei ${i.unten.breite} px (Dichte 1,5), abgeschaltet werden nur Effekte`);
  pruefe(i.absenkung.length === 3 && [...i.absenkung, ...i.erholung].every((x) => !x.neu), 'iPhone: kein Stufenwechsel fasst die Leinwand an (kein Leeren, kein Neuaufbau)');
  pruefe(i.oben.stufe === 0 && i.oben.bloom && i.oben.dof && i.oben.breite === 585 && i.oben.attr === '0', `iPhone, erholt: Stufe 0, Effekte wieder an (${i.erholung.length} Schritte hinauf)`);
  pruefe(i.von_hand.stufe === 3 && i.ende.stufe === 0 && i.ende.bloom, 'iPhone: von Hand abgesenkt (Stufe 3) und wieder erholt');
  const h = r.hoch;
  pruefe(h.start.dpr === 2 && h.start.breite === h.start.css * 2, `hoch, Start: Dichte 2 (Leinwand ${h.start.breite} px für ${h.start.css} px)`);
  pruefe(h.unten.dpr === 1.5 && h.unten.breite === Math.round(h.start.css * 1.5), `hoch, ganz unten: Dichte 1,5 (Leinwand ${h.unten.breite} px), nicht darunter`);
  pruefe(h.absenkung.findIndex((x) => x.dpr < 2) >= 2, 'hoch: die Auflösung sinkt erst nach Tiefenunschärfe und Bloom');
  pruefe(h.oben.stufe === 0 && h.oben.dpr === 2 && h.oben.breite === h.start.breite, `hoch, erholt: wieder Dichte 2 (Leinwand ${h.oben.breite} px)`);
  const neu = [...h.absenkung, ...h.erholung].filter((x) => x.neu);
  pruefe(neu.length === 2 && neu.every((x) => x.bild > 8), `hoch: bei jedem Wechsel der Auflösung im selben Schritt neu gezeichnet (Helligkeit ${neu.map((x) => x.bild).join(', ')})`);
  const n = r.niedrig;
  pruefe(n.start.klasse === 'niedrig' && n.start.dpr === 1.5 && n.start.breite === 585 && n.bild.mittel > 8, `niedrig: Dichte 1,5 (Leinwand ${n.start.breite} px), gezeichnet`);
}

async function kontext(browser, s) {
  console.log('Kontext: verlorener Grafikkontext, Neuaufbau in richtiger Auflösung');
  const { page, ctx } = await seite(browser, s, { width: 390, height: 844, dpr: 3, pfad: '/?adapt=0' });
  const r = { aufbauten: [] };
  const verliere = () => page.evaluate(() => { window.__alt = window.__orbit; window.__orbit.renderer.getContext().getExtension('WEBGL_lose_context').loseContext(); });
  for (let i = 0; i < 2; i++) {
    await verliere();
    await page.waitForFunction(() => !!window.__orbit && window.__orbit !== window.__alt && !!document.querySelector('.o3slot.is-ready'), null, { timeout: 240000 });
    await fest(page, 800);
    r.aufbauten.push(await js(page, `(() => { const o = window.__orbit; o.advance(0); const b = ${LESE}; const q = o.qualitaet(); return { stufe: q.stufe, dpr: q.dpr, breite: b.breite, mittel: b.mittel, hinweis: document.querySelector('.o3note')?.textContent ?? '' }; })()`));
  }
  await verliere();
  await page.waitForFunction(() => !!document.querySelector('.o3note'), null, { timeout: 60000 });
  r.danach = await js(page, `({ hinweis: document.querySelector('.o3note').textContent, zweiD: !!document.querySelector('.stage .orb'), dreiD: !!document.querySelector('.o3slot.is-ready') })`);
  bericht.kontext = r;
  pruefe(r.aufbauten.length === 2 && r.aufbauten.every((a) => a.breite === 585 && a.dpr === 1.5 && a.stufe === 0 && a.mittel > 8 && !a.hinweis), `zweimal neu aufgebaut: Leinwand ${r.aufbauten.map((a) => a.breite).join(', ')} px, Stufe 0, gezeichnet`);
  pruefe(/kontext/i.test(r.danach.hinweis) && r.danach.zweiD && !r.danach.dreiD, `dritter Verlust: 2D mit Hinweis („${r.danach.hinweis.slice(0, 60)}“)`);
  await ctx.close();
}

async function etiketten(browser, s) {
  console.log('Etiketten: frei von Kopfzeile, Griff, Suche und Navigation');
  const r = {};
  const MESSE = `(() => { const q = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.left * 10) / 10, Math.round(b.top * 10) / 10, Math.round(b.right * 10) / 10, Math.round(b.bottom * 10) / 10]; };
    const sichtbar = (e) => { const c = getComputedStyle(e); return c.display !== 'none' && c.visibility !== 'hidden' && e.getClientRects().length > 0; };
    const hind = {}; for (const [name, sel] of [['kopf-titel', '.kopf__titel'], ['kopf-aktion', '.kopf__aktion'], ['griff', '.griff'], ['kapsel', '.cue'], ['suche', '.dock__search'], ['navigation', '.nav']]) { const e = document.querySelector(sel); if (e && sichtbar(e)) hind[name] = q(e); }
    const et = {}; for (const e of document.querySelectorAll('.o3tag')) et[e.dataset.id] = { kasten: q(e.querySelector('.o3tag__pill')), oben: e.classList.contains('o3tag--up') };
    return { hind, et, breite: innerWidth, hoehe: innerHeight }; })()`;
  const schneidet = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  for (const [w, h] of [[390, 844], [375, 667]]) {
    const { page, ctx } = await seite(browser, s, { width: w, height: h, dpr: 3, pfad: '/?adapt=0' });
    const kollisionen = []; let lagen = 0, gewechselt = 0, aussen = 0; let luft = 1e9;
    for (let i = 0; i <= 22; i++) {
      const yaw = -1.1 + 2.2 * i / 22;
      const m = await js(page, `(() => { const o = window.__orbit; o.takt(true); o.yaw = ${yaw.toFixed(3)}; o.yawV = 0; o.lastInput = o.t; o.advance(100); o.advance(100); o.advance(100); return ${MESSE}; })()`);
      for (const [id, e] of Object.entries(m.et)) {
        lagen++;
        if (e.kasten[0] < 0 || e.kasten[2] > m.breite) aussen++;
        for (const [name, k] of Object.entries(m.hind)) { if (schneidet(e.kasten, k)) kollisionen.push({ yaw: Number(yaw.toFixed(2)), etikett: id, mit: name }); }
        if (m.hind.griff) luft = Math.min(luft, m.hind.griff[1] - e.kasten[3]); if (m.hind['kopf-aktion']) luft = Math.min(luft, e.kasten[1] - m.hind['kopf-aktion'][3]);
      }
      if (i === 11) { r[`${w}_mitte`] = m; if (w === 390) await bild(page, `390_uebersicht-${NAME}.png`); else await bild(page, `375_uebersicht-${NAME}.png`); }
      gewechselt += Object.values(m.et).filter((e) => e.oben).length;
    }
    r[`${w}x${h}`] = { lagen, kollisionen: kollisionen.length, je_hindernis: kollisionen.reduce((a, k) => { a[k.mit] = (a[k.mit] || 0) + 1; return a; }, {}), beispiele: kollisionen.slice(0, 4), seitlich_abgeschnitten: aussen, kleinster_abstand_px: Number(luft.toFixed(1)), hindernisse: Object.keys(r[`${w}_mitte`].hind) };
    await ctx.close();
  }
  bericht.etiketten = r;
  for (const g of ['390x844', '375x667']) {
    pruefe(r[g].kollisionen === 0, `${g}: keine Überdeckung in ${r[g].lagen} Lagen (Hindernisse: ${r[g].hindernisse.join(', ')}; kleinster Abstand ${r[g].kleinster_abstand_px} px)${r[g].kollisionen ? ' – ' + JSON.stringify(r[g].je_hindernis) : ''}`);
    pruefe(r[g].seitlich_abgeschnitten === 0, `${g}: kein Etikett seitlich abgeschnitten${r[g].seitlich_abgeschnitten ? ' (' + r[g].seitlich_abgeschnitten + ' Lagen)' : ''}`);
  }
}

async function haenger(browser, s) {
  console.log('Hänger: Shader vorab übersetzt');
  const { page, ctx } = await seite(browser, s, { width: 390, height: 844, dpr: 3, pfad: '/?adapt=0' });
  const zahl = () => js(page, `window.__orbit.renderer.info.programs.length`);
  const r = { nach_start: await zahl() };
  await fokus(page, 'alpha'); r.nach_erstem_fokus = await zahl();
  await bild(page, `390_fokus-${NAME}.png`);
  await page.evaluate(() => document.querySelector('.omini__a:not(.is-on)').click()); await schlaf(300); await fest(page, 4500); r.nach_wechsel = await zahl();
  await page.evaluate(() => document.querySelector('.zurueck').click()); await schlaf(300); await fest(page, 3000); r.zurueck = await zahl();
  bericht.haenger = r;
  pruefe(r.nach_erstem_fokus === r.nach_start && r.nach_wechsel === r.nach_start && r.zurueck === r.nach_start, `Shader-Programme: ${r.nach_start} nach dem Start, ${r.nach_erstem_fokus} nach dem ersten Fokus, ${r.nach_wechsel} nach dem Wechsel (keines kommt dazu)`);
  await ctx.close();
}

async function griff(browser, s) {
  console.log('Griff: Handy und Desktop');
  const r = {};
  {
    const { page, ctx } = await seite(browser, s, { width: 390, height: 844, dpr: 3, pfad: '/?adapt=0' });
    r.handy = await js(page, `(() => { const g = document.querySelector('.griff'); const su = document.querySelector('.dock__search').getBoundingClientRect(); if (!g) return { griff: false, kapsel: !!document.querySelector('.cue') };
      const b = g.getBoundingClientRect(); const l = g.querySelector('.griff__leiste').getBoundingClientRect();
      return { griff: true, kapsel: !!document.querySelector('.cue'), tag: g.tagName, name: g.getAttribute('aria-label'), text: g.textContent.trim(), flaeche: [Math.round(b.width), Math.round(b.height)], leiste: [Math.round(l.width), Math.round(l.height)], abstand_zur_suche: Math.round(su.top - b.bottom), mittig: Math.abs((b.left + b.right) / 2 - innerWidth / 2) < 1, tabindex: g.tabIndex }; })()`);
    if (r.handy.griff) {
      r.handy.im_zugangsbaum = (await page.getByRole('button', { name: 'Lage und Inbox öffnen', exact: true }).count()) === 1; // Rolle und Name, wie ein Screenreader sie liest
      await page.tap('.griff'); await schlaf(1500);
      r.handy.nach_tippen = await js(page, `({ scrollY: Math.round(scrollY), blatt_oben: Math.round(document.querySelector('.blatt').getBoundingClientRect().top), griff_weg: document.querySelector('.griff').classList.contains('is-weg'), sichtbar: getComputedStyle(document.querySelector('.griff')).visibility })`);
    }
    await ctx.close();
  }
  {
    const { page, ctx } = await oeffne(browser, s, { width: 1440, height: 900, dpr: 1, mobile: false, pfad: '/?adapt=0' });
    await page.waitForSelector('.buehne', { timeout: 30000 }); await schlaf(1500);
    r.desktop = await js(page, `(() => { const g = document.querySelector('.griff, .cue'); return { vorhanden: !!g, sichtbar: g ? getComputedStyle(g).display !== 'none' : false, kapseln: [...document.querySelectorAll('.hdl .hdl__t')].map((t) => t.textContent.trim()) }; })()`);
    await ctx.close();
  }
  bericht.griff = r;
  const g = r.handy;
  pruefe(g.griff && !g.kapsel, 'Handy: Griff vorhanden, Kapsel „Lage und Inbox“ entfernt');
  if (g.griff) {
    pruefe(g.tag === 'BUTTON' && g.name === 'Lage und Inbox öffnen' && g.text === '' && g.tabindex === 0, `Handy: Schaltfläche ohne Text mit dem Namen „${g.name}“`);
    pruefe(g.im_zugangsbaum, 'Handy: im Zugangsbaum (Screenreader) als Schaltfläche „Lage und Inbox öffnen“');
    pruefe(g.leiste[0] === 40 && g.leiste[1] === 5 && g.flaeche[1] >= 24 && g.flaeche[0] >= 44 && g.mittig, `Handy: Leiste ${g.leiste.join(' × ')} px, Trefferfläche ${g.flaeche.join(' × ')} px, mittig`);
    pruefe(g.abstand_zur_suche >= 0 && g.abstand_zur_suche <= 6, `Handy: direkt über der Suche (Abstand ${g.abstand_zur_suche} px)`);
    pruefe(g.nach_tippen.scrollY > 200 && g.nach_tippen.blatt_oben < 200 && g.nach_tippen.griff_weg && g.nach_tippen.sichtbar === 'hidden', `Handy: Tippen öffnet das Blatt (gescrollt um ${g.nach_tippen.scrollY} px), der Griff verschwindet`);
  }
  pruefe(!r.desktop.sichtbar && r.desktop.kapseln.join(', ') === 'Projekte, Als Nächstes, Im Orbit', `Desktop: kein Griff, die drei Ebenen-Kapseln (${r.desktop.kapseln.join(', ')})`);
}

// ---------- Ablauf ----------
const s = await starteInstanz(WEB3D, 'iphone-darstellung');
let browser;
try {
  browser = await starteBrowser(BROWSER);
  console.log(`Browser: ${BROWSER} ${browser.version()} | Build: ${path.relative(REPO, WEB3D)}${VORHER ? ' | Gegenprobe (alter Stand)' : ''}`);
  for (const [teil, fn] of [['leinwand', leinwand], ['helligkeit', helligkeit], ['qualitaet', qualitaet], ['kontext', kontext], ['etiketten', etiketten], ['haenger', haenger], ['griff', griff]]) {
    if (!will(teil)) continue;
    try { await fn(browser, s); } catch (e) { fehler.push(`${teil}: ${e.message.split('\n')[0]}`); console.log(`  ✖ ${teil}: abgebrochen (${e.message.split('\n')[0]})`); bericht[teil] = { ...(bericht[teil] || {}), abbruch: e.message.split('\n')[0] }; }
  }
} catch (e) { fehler.push('Start: ' + e.message.split('\n')[0]); console.log('✖ ' + e.message.split('\n').slice(0, 3).join(' | ')); }
finally { await browser?.close().catch(() => {}); await s.stopp(); }
const aus = path.join(REPO, '.tmp', `iphone-darstellung-${NAME}-${BROWSER}.json`);
fs.writeFileSync(aus, JSON.stringify({ browser: BROWSER, build: path.relative(REPO, WEB3D), fehler, bericht }, null, 1));
console.log(`\n${fehler.length ? fehler.length + ' Abweichung(en)' : 'Alles in Ordnung'} | Bericht: ${path.relative(REPO, aus)}`);
process.exit(fehler.length && !VORHER ? 1 : 0);
