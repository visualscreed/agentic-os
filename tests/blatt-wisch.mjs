#!/usr/bin/env node
// Wischgeste auf dem Projekt-Blatt am Handy im echten Browser (Fehler 24.11.2026, Cockpit-Auftrag hq 20261124-232059).
// Am Handy öffnet das erste Tippen auf ein Projekt die Fokus-Ebene als Blatt unten. Ein Wisch nach oben auf diesem Blatt zog bis 0.4.4
// die Seite mit: Das Blatt „Lage und Inbox“ von Heute schob sich darüber. Erwartung: Der Wisch zieht genau dieses Blatt auf volle Höhe,
// die Seite dahinter bewegt sich nie. Regeln: web/src/lib/blatt-geste.ts (Unit-Test tests/blatt-geste.test.mjs).
//
// Touch über CDP (Input.dispatchTouchEvent), Chromium mit Touch-Emulation (isMobile, hasTouch). Testdaten aus tests/fixture.mjs.
// Läuft gegen den Belege-Build (ORBIT_PRUEF=1 npm --prefix web run build → .tmp/dist-pruef).
//
// Aufruf:  node tests/blatt-wisch.mjs [--web3d <dist>] [--bilder <ordner>] [--name vorher|nachher] [--vorher] [--chrome <pfad>]
//   --vorher  Gegenprobe gegen einen alten Stand: Abweichungen werden nur berichtet, das Skript endet mit 0.
//   --chrome  eigener Chromium (sonst der aus PW_DIR wie in tests/pw-hilfen.mjs)
// Nachbesserung 25.11.2026 (docs/belege/2026-11-25-projekt-blatt-wisch-2): S2 halb + Wisch nach unten schließt (kurzer Wisch federt zurück,
// voll + langer schneller Wisch schließt direkt), S1 Griff antippbar und per Tastatur, S3 Stufen über transform (Höhe bleibt gleich,
// beim Ziehen kein Layout je Bild), K2 Stillhalten vor dem Loslassen zählt nicht als Wurf, K3 Tippen mit Zittern startet keinen Zug.
// Messgröße „sicht“: sichtbarer Teil des Blatts in der Bühne (das Blatt hat immer volle Höhe und wird verschoben).
// Code-Review 25.11.2026 (Teil review): F1 zweiter Finger während eines Zugs, R1 Projektwechsel während des Schließens, K1 Stufe beim
// Projektwechsel vor dem ersten Bild zurück, K4 Pinch-Zoom im Inhalt; Teil review-desktop: R2 Touch-Hörer nur unter 900 px.
// Teile: handy (390 × 844 und 375 × 667, Dunkel und Hell), heute (Blatt „Lage und Inbox“ ohne offenes Projekt), desktop (1440 × 900
// unverändert), ruhig (prefers-reduced-motion: Stufenwechsel ohne Übergang), blatt2d (Projekt-Blatt im 2D-Rückfall gibt nichts an die Seite).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { REPO } from './hilfen.mjs';
import { starteInstanz, starteBrowser, oeffne, dreiD, fest, schlaf } from './pw-hilfen.mjs';

const arg = (name, std) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : std; };
const WEB3D = path.resolve(arg('web3d', path.join(REPO, '.tmp/dist-pruef')));
const BILDER = arg('bilder', null) ? path.resolve(arg('bilder', '')) : null;
const NAME = arg('name', 'nachher');
const VORHER = process.argv.includes('--vorher');
const CHROME = arg('chrome', null);
const NUR = arg('nur', '').split(',').filter(Boolean);
const will = (t) => !NUR.length || NUR.includes(t);

const fehler = []; const bericht = {};
const pruefe = (ok, text) => { if (!ok) { fehler.push(text); console.log('  ✖ ' + text); } else console.log('  ✔ ' + text); return ok; };
const bild = async (page, datei) => { if (!BILDER) return; fs.mkdirSync(BILDER, { recursive: true }); await page.screenshot({ path: path.join(BILDER, datei) }); };

async function browserStarten() {
  if (!CHROME) return starteBrowser('chromium');
  const pwDir = path.resolve(process.env.PW_DIR || path.join(REPO, '.tmp/pw'));
  const pw = createRequire(path.join(pwDir, 'package.json'))('playwright');
  return pw.chromium.launch({ executablePath: CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-compositing', '--force-color-profile=srgb', '--hide-scrollbars', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
}

/** Wisch mit einem Finger über CDP: von (x, y0) nach (x, y1) in `schritte` Bewegungen à 16 ms, dann loslassen. */
async function wisch(cdp, x, y0, y1, schritte = 14, { halten = 0, takt = 16 } = {}) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
  for (let i = 1; i <= schritte; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: Math.round(y0 + (y1 - y0) * i / schritte) }] }); await schlaf(takt); }
  if (halten) await schlaf(halten); // Finger hält vor dem Loslassen still (K2)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
/** Tippen mit einem Finger; `zittern` px Bewegung zwischen Aufsetzen und Loslassen (K3). */
async function tipp(cdp, x, y, zittern = 0) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  if (zittern) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 1, y: y + zittern }] }); await schlaf(16); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const layouts = async (cdp) => (await cdp.send('Performance.getMetrics')).metrics.find((m) => m.name === 'LayoutCount').value;

const lage = (page) => page.evaluate(() => {
  const r = (e) => { if (!e) return null; const q = e.getBoundingClientRect(); return { oben: Math.round(q.top), hoehe: Math.round(q.height), links: Math.round(q.left), breite: Math.round(q.width) }; };
  const f = document.querySelector('.fokus'); const l = document.querySelector('.fokus__liste'); const kopf = document.querySelector('.fokus .fokus__kopf');
  const g = document.querySelector('.fokus__grip'); const bu = f?.parentElement?.getBoundingClientRect();
  const sicht = f && bu ? Math.round(Math.min(bu.bottom, f.getBoundingClientRect().bottom) - Math.max(bu.top, f.getBoundingClientRect().top)) : null;
  return { scrollY: Math.round(scrollY), innen: innerHeight, fokus: r(f), sicht, kopf: r(kopf), voll: !!f?.classList.contains('is-voll'), offen: !!f,
    griff: g && { ...r(g), expanded: g.getAttribute('aria-expanded'), label: g.getAttribute('aria-label'), sichtbar: getComputedStyle(g).display !== 'none' },
    uebergangArt: f ? getComputedStyle(f).transitionProperty : null, liste: l && { oben: Math.round(l.scrollTop), hoehe: l.scrollHeight, sicht: l.clientHeight },
    blatt: r(document.querySelector('.blatt')), sheet: !!document.querySelector('.sheet.is-open'), uebergang: f ? getComputedStyle(f).transitionDuration : null };
});

async function fokusOeffnen(page, id = 'alpha') {
  await page.evaluate((i) => document.querySelector(`.o3tag[data-id="${i}"]`).click(), id);
  await page.waitForSelector('.fokus', { timeout: 15000 }); await schlaf(400); await fest(page, 4500); await schlaf(700);
}

// ---------- Handy: Wisch auf dem Fokus-Blatt ----------
async function handy(browser, s, { width, height, hell }) {
  const tag = `${width}${hell ? '-hell' : ''}`;
  console.log(`\nHandy ${width} × ${height} ${hell ? 'Hell' : 'Dunkel'}`);
  const { page, ctx, konsole } = await oeffne(browser, s, { width, height, hell });
  try {
    await dreiD(page); await fokusOeffnen(page);
    const cdp = await ctx.newCDPSession(page);
    const a = await lage(page);
    await bild(page, `${tag}_1-fokus-halb_${NAME}.png`);
    // Unterer Rand des Blatts: Die unsichtbare Leiste mit der Suche darf dort keine Berührung annehmen
    const unten = await page.evaluate(() => [...document.querySelectorAll('.dock > *')].filter((e) => getComputedStyle(e).pointerEvents !== 'none').map((e) => e.className));
    pruefe(!unten.length, `${tag}: unsichtbare Leiste unter dem Blatt nimmt keine Berührung an (${unten.join(', ') || 'keine'})`);
    // 1. Wisch nach oben am Kopf des Blatts (Layouts nur während der Bewegungen gezählt, ohne das Loslassen)
    await cdp.send('Performance.enable');
    const xm = Math.round(width / 2);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: xm, y: a.kopf.oben + 20 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: xm, y: a.kopf.oben + 2 }] }); await schlaf(16);
    const l0 = await layouts(cdp);
    for (let i = 1; i <= 14; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: xm, y: Math.round(a.kopf.oben + 2 - 278 * i / 14) }] }); await schlaf(16); }
    const l1 = await layouts(cdp);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await schlaf(900);
    const b = await lage(page);
    await bild(page, `${tag}_2-wisch-kopf_${NAME}.png`);
    const r = { vorher: a, nach_kopf: b, layout_beim_ziehen: l1 - l0 };
    pruefe(b.scrollY === a.scrollY, `${tag}: Wisch am Kopf bewegt die Seite nicht (scrollY ${a.scrollY} → ${b.scrollY})`);
    pruefe(b.blatt.oben === a.blatt.oben, `${tag}: Blatt „Lage und Inbox“ bleibt, wo es war (oben ${a.blatt.oben} → ${b.blatt.oben})`);
    pruefe(b.voll && b.sicht >= height * 0.85, `${tag}: Projekt-Blatt auf voller Höhe (sichtbar ${a.sicht} → ${b.sicht} px von ${height})`);
    pruefe(a.fokus.hoehe === b.fokus.hoehe && /transform/.test(a.uebergangArt) && !/height/.test(a.uebergangArt), `${tag}: S3: Stufe wechselt über die Verschiebung, Höhe bleibt (${a.fokus.hoehe} → ${b.fokus.hoehe} px, Übergang: ${a.uebergangArt})`);
    pruefe(r.layout_beim_ziehen <= 2, `${tag}: S3: beim Ziehen kein Layout je Bild (${r.layout_beim_ziehen} Layouts in 14 Bewegungen)`);
    // 2. voll: Wisch nach oben im Inhalt scrollt den Inhalt, nicht die Seite
    if (b.voll) {
      await wisch(cdp, Math.round(width / 2), height - 120, height - 420); await schlaf(900);
      const c = await lage(page); r.nach_inhalt = c;
      await bild(page, `${tag}_3-voll-inhalt-gescrollt_${NAME}.png`);
      pruefe(c.scrollY === a.scrollY && c.liste.oben > b.liste.oben && c.voll, `${tag}: voll: Wisch im Inhalt scrollt den Inhalt (${b.liste.oben} → ${c.liste.oben}), die Seite bleibt (scrollY ${c.scrollY})`);
      // 3. Inhalt ans Ende, dann weiter nach oben: nichts geht an die Seite
      await page.evaluate(() => { const l = document.querySelector('.fokus__liste'); l.scrollTop = l.scrollHeight; }); await schlaf(200);
      await wisch(cdp, Math.round(width / 2), height - 120, height - 420); await schlaf(900);
      const d = await lage(page); r.am_ende = d;
      pruefe(d.scrollY === a.scrollY && d.blatt.oben === a.blatt.oben, `${tag}: Inhalt am Ende, Wisch nach oben: Seite bleibt (scrollY ${d.scrollY})`);
      // 4. Wisch nach unten am Kopf: zurück auf halb
      await wisch(cdp, Math.round(width / 2), d.kopf.oben + 20, d.kopf.oben + 300); await schlaf(900);
      const e = await lage(page); r.zurueck = e;
      await bild(page, `${tag}_4-zurueck-halb_${NAME}.png`);
      pruefe(e.offen && !e.voll && Math.abs(e.sicht - a.sicht) <= 2 && e.scrollY === a.scrollY, `${tag}: Wisch nach unten am Kopf: wieder halb (sichtbar ${e.sicht} px), Seite bleibt`);
      // 5. halb: Wisch nach oben im Inhalt zieht ebenfalls das Blatt auf (erst aufziehen, dann lesen)
      await wisch(cdp, Math.round(width / 2), height - 60, height - 330); await schlaf(900);
      const f = await lage(page); r.halb_inhalt = f;
      pruefe(f.voll && f.scrollY === a.scrollY, `${tag}: halb: Wisch nach oben im Inhalt zieht das Blatt auf (voll: ${f.voll}), Seite bleibt (scrollY ${f.scrollY})`);
      // 6. Tippen auf eine Zeile bleibt ein Tippen (kein Ziehen): X am Kopf schließt die Fokus-Ebene
      const x = await page.evaluate(() => { const b = document.querySelector('.fokus__x'); const q = b?.getBoundingClientRect(); return q && q.width ? [q.left + q.width / 2, q.top + q.height / 2] : null; });
      if (x) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x[0], y: x[1] }] }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await schlaf(900);
        pruefe(!(await page.evaluate(() => !!document.querySelector('.fokus'))), `${tag}: voll: X am Kopf ist sichtbar und schließt die Fokus-Ebene`);
      } else pruefe(false, `${tag}: voll: X am Kopf sichtbar`);
      try { await neueFaelle(page, cdp, tag, width, height, a, r); } // eine Ausnahme (z. B. Ebene ließ sich nicht wieder öffnen) zählt als Abweichung
      catch (err) { pruefe(false, `${tag}: neue Fälle abgebrochen: ${String(err.message).split('\n')[0]}`); }
    }
    pruefe(!konsole.length, `${tag}: keine Fehler in der Konsole ${konsole.join(' | ')}`);
    bericht[`handy-${tag}`] = r;
  } finally { await ctx.close(); }
}

// ---------- Nachbesserung 25.11.2026: S2 Schließen, S1 Griff, K2, K3 ----------
const ZITTERN = Number(arg('zittern', '5')); // unter ENTSCHEIDUNG_PX (6)
async function neueFaelle(page, cdp, tag, width, height, a, r) {
  const xm = Math.round(width / 2);
  const halbWie = (z) => z.offen && !z.voll && Math.abs(z.sicht - a.sicht) <= 2;
  // K3: Tippen mit 2 px Zittern auf den Kopf startet keinen Zug
  await fokusOeffnen(page);
  const z0 = await lage(page);
  const kx = Math.round(width * 0.3); // links im Kopf (Name), nicht auf dem Griff
  await page.evaluate(() => {
    const f = document.querySelector('.fokus'); window.__k3 = { seen: [], moves: 0 };
    window.__k3mo = new MutationObserver((ms) => { for (const m of ms) window.__k3.seen.push(m.attributeName + ': ' + f.getAttribute(m.attributeName)); }); window.__k3mo.observe(f, { attributes: true, attributeOldValue: true });
    window.__k3mv = () => { window.__k3.moves++; }; document.addEventListener('touchmove', window.__k3mv, { passive: true });
  });
  await tipp(cdp, kx, z0.kopf.oben + 14, ZITTERN); await schlaf(500);
  const k3 = await page.evaluate(() => { window.__k3mo.disconnect(); document.removeEventListener('touchmove', window.__k3mv); return window.__k3; });
  let k3s = null;
  if (!k3.moves) { // Chromium schluckt kleine Bewegungen beim Tippen (Touch-Slop); dann dieselbe Folge als Touch-Ereignisse im Dokument
    k3s = await page.evaluate(([x, y, z]) => {
      const f = document.querySelector('.fokus'); const ziel = document.elementFromPoint(x, y); const seen = [];
      const mo = new MutationObserver(() => {}); mo.observe(f, { attributes: true });
      const pt = (yy) => new Touch({ identifier: 7, target: ziel, clientX: x, clientY: yy });
      const send = (art, yy) => ziel.dispatchEvent(new TouchEvent(art, { bubbles: true, cancelable: true, touches: yy == null ? [] : [pt(yy)], targetTouches: yy == null ? [] : [pt(yy)], changedTouches: [pt(yy ?? y)] }));
      const zustand = () => { const t = [f.classList.contains('is-drag') ? 'is-drag' : '', f.style.height ? 'height ' + f.style.height : '', f.style.transform ? 'transform ' + f.style.transform : ''].filter(Boolean).join(', '); if (t) seen.push('nach Bewegung: ' + t); };
      send('touchstart', y); send('touchmove', y + z); zustand(); send('touchmove', y + z - 1); zustand(); send('touchend', null);
      return new Promise((ok) => setTimeout(() => { mo.disconnect(); ok({ seen, ziel: ziel.className }); }, 50));
    }, [kx, z0.kopf.oben + 14, ZITTERN]);
  }
  await schlaf(500);
  const z1 = await lage(page);
  const seen = k3s ? k3s.seen : k3.seen;
  pruefe(!seen.some((x) => /is-drag|height|translateY/.test(x)) && halbWie(z1), `${tag}: K3: Tippen mit ${ZITTERN} px Zittern startet keinen Zug (${k3.moves ? `${k3.moves} Bewegung(en) über CDP` : 'CDP-Bewegung von Chromium geschluckt (Touch-Slop), als Touch-Ereignisse im Dokument'}; Änderungen am Blatt: ${seen.length ? seen.join(' ; ') : 'keine'})`);
  // S2: kurzer Wisch nach unten in halb federt zurück
  await wisch(cdp, kx, z0.kopf.oben + 20, z0.kopf.oben + 50, 8, { takt: 40 }); await schlaf(900);
  const z2 = await lage(page);
  await bild(page, `${tag}_5-kurz-runter-federt_${NAME}.png`);
  pruefe(halbWie(z2) && z2.scrollY === a.scrollY, `${tag}: S2: kurzer, langsamer Wisch nach unten (30 px) federt zurück auf halb (sichtbar ${z2.sicht} px)`);
  // K2: 40 px schnell nach unten (unter der Wegschwelle), dann vor dem Loslassen stillhalten: kein Wurf
  await wisch(cdp, kx, z0.kopf.oben + 20, z0.kopf.oben + 60, 2, { takt: 8, halten: 220 }); await schlaf(900);
  const z3 = await lage(page);
  pruefe(halbWie(z3), `${tag}: K2: schneller Zug (40 px) und vor dem Loslassen stillgehalten: kein Wurf, bleibt halb (sichtbar ${z3.sicht} px)`);
  await wisch(cdp, kx, z0.kopf.oben + 20, z0.kopf.oben + 60, 2, { takt: 8 }); await schlaf(900);
  const z3b = await lage(page);
  pruefe(!z3b.offen, `${tag}: K2 Gegenprobe: derselbe Zug ohne Stillhalten ist ein Wurf und schließt (offen: ${z3b.offen})`);
  if (!z3b.offen) await fokusOeffnen(page);
  // S1: Griff antippen halb → voll → halb
  pruefe(z3.griff?.sichtbar && z3.griff.hoehe >= 44 && z3.griff.expanded === 'false' && z3.griff.label === 'Blatt ganz öffnen', `${tag}: S1: Griff ist ein Knopf (${z3.griff?.breite} × ${z3.griff?.hoehe} px, aria-expanded ${z3.griff?.expanded}, „${z3.griff?.label}“)`);
  const gm = [z3.griff.links + z3.griff.breite / 2, z3.griff.oben + z3.griff.hoehe / 2];
  await tipp(cdp, gm[0], gm[1]); await schlaf(900);
  const z4 = await lage(page);
  await bild(page, `${tag}_6-griff-voll_${NAME}.png`);
  pruefe(z4.voll && z4.sicht >= height * 0.85 && z4.griff.expanded === 'true' && z4.griff.label === 'Blatt verkleinern' && z4.scrollY === a.scrollY, `${tag}: S1: Griff antippen öffnet ganz (sichtbar ${z4.sicht} px, aria-expanded ${z4.griff.expanded}, „${z4.griff.label}“)`);
  const gm2 = [z4.griff.links + z4.griff.breite / 2, z4.griff.oben + z4.griff.hoehe / 2];
  await tipp(cdp, gm2[0], gm2[1]); await schlaf(900);
  const z5 = await lage(page);
  pruefe(halbWie(z5) && z5.griff.expanded === 'false', `${tag}: S1: Griff nochmal antippen: wieder halb (sichtbar ${z5.sicht} px)`);
  // S1: Tastatur am Griff (Enter, Leertaste)
  await page.focus('.fokus__grip'); await page.keyboard.press('Enter'); await schlaf(900);
  const z6 = await lage(page);
  await page.keyboard.press(' '); await schlaf(900);
  const z7 = await lage(page);
  pruefe(z6.voll && halbWie(z7), `${tag}: S1: Tastatur am Griff: Enter öffnet ganz (voll: ${z6.voll}), Leertaste verkleinert (voll: ${z7.voll})`);
  // Tastatur in den Inhalt (halb): Der untere Teil liegt außerhalb des Bildes, also öffnet das Blatt ganz
  let imInhalt = false;
  for (let i = 0; i < 12 && !imInhalt; i++) { await page.keyboard.press('Tab'); imInhalt = await page.evaluate(() => !!document.activeElement?.closest('.fokus__liste')); }
  await schlaf(900);
  const z7b = await lage(page);
  pruefe(imInhalt && z7b.voll, `${tag}: Tab in den Inhalt öffnet das Blatt ganz (im Inhalt: ${imInhalt}, voll: ${z7b.voll})`);
  await page.focus('.fokus__grip'); await page.keyboard.press('Enter'); await schlaf(900);
  // S2: Wisch nach unten in halb über der Schwelle schließt die Fokus-Ebene, die Seite bleibt
  await wisch(cdp, kx, z0.kopf.oben + 20, z0.kopf.oben + 300); await schlaf(900);
  const z8 = await lage(page);
  await bild(page, `${tag}_7-halb-runter-zu_${NAME}.png`);
  pruefe(!z8.offen && z8.scrollY === a.scrollY && z8.blatt?.oben === a.blatt.oben, `${tag}: S2: halb + Wisch nach unten schließt die Fokus-Ebene (offen: ${z8.offen}), Seite und Blatt „Lage und Inbox“ bleiben`);
  // S2 voll: langer, schneller Wisch vom Kopf über halb hinaus schließt direkt
  await fokusOeffnen(page);
  const y0 = await lage(page);
  await wisch(cdp, kx, y0.kopf.oben + 20, y0.kopf.oben - 260); await schlaf(900);
  const y1 = await lage(page);
  await wisch(cdp, kx, y1.kopf.oben + 20, y1.kopf.oben + 20 + Math.round(height * 0.7), 10); await schlaf(900);
  const y2 = await lage(page);
  pruefe(y1.voll && !y2.offen && y2.scrollY === a.scrollY, `${tag}: S2: voll + langer, schneller Wisch über halb hinaus schließt direkt (offen: ${y2.offen})`);
  // Zug in feinen Schritten (2 px) im Inhalt: die Totzone gibt nichts an das Scrollen des Inhalts oder der Seite ab
  await fokusOeffnen(page);
  const w0 = await lage(page);
  await wisch(cdp, kx, height - 60, height - 200, 70, { takt: 8 }); await schlaf(900);
  const w1 = await lage(page);
  pruefe(w1.voll && w1.scrollY === a.scrollY && w1.liste.oben === w0.liste.oben, `${tag}: halb: Zug in 2-px-Schritten im Inhalt zieht das Blatt auf (voll: ${w1.voll}), Inhalt und Seite bleiben (Inhalt ${w0.liste.oben} → ${w1.liste.oben})`);
  Object.assign(r, { k3, k3s, kurz: z2, k2: z3, griff_voll: z4, griff_halb: z5, taste: [z6, z7], halb_zu: z8, voll_zu: y2, fein: w1 });
}

// ---------- Heute: Blatt „Lage und Inbox“ ohne offenes Projekt ----------
async function heute(browser, s) {
  console.log('\nHeute ohne offenes Projekt (390 × 844)');
  const { page, ctx } = await oeffne(browser, s, { width: 390, height: 844 });
  try {
    await dreiD(page); await schlaf(500);
    const cdp = await ctx.newCDPSession(page);
    const a = await lage(page);
    await wisch(cdp, 195, 560, 160); await schlaf(1200);
    const b = await lage(page);
    await bild(page, `390_heute-blatt-wisch_${NAME}.png`);
    pruefe(b.scrollY > a.scrollY + 150 && b.blatt.oben < a.blatt.oben - 150, `Heute: Wisch nach oben auf der Bühne zieht das Blatt hoch (scrollY ${a.scrollY} → ${b.scrollY}, Blatt oben ${a.blatt.oben} → ${b.blatt.oben})`);
    await page.tap('.griff').catch(() => {}); // Griff nach oben gescrollt ausgeblendet: nur prüfen, dass er oben antippbar ist
    await page.evaluate(() => scrollTo(0, 0)); await schlaf(600);
    await page.tap('.griff'); await schlaf(1500);
    const c = await lage(page);
    pruefe(c.scrollY > 200 && c.blatt.oben < 200, `Heute: Tippen auf den Griff öffnet das Blatt (scrollY ${c.scrollY})`);
    bericht.heute = { a, b, c };
  } finally { await ctx.close(); }
}

// ---------- Desktop 1440: unverändert ----------
async function desktop(browser, s) {
  console.log('\nDesktop 1440 × 900');
  const { page, ctx } = await oeffne(browser, s, { width: 1440, height: 900, dpr: 1 });
  try {
    await dreiD(page); await fokusOeffnen(page);
    const a = await lage(page);
    await bild(page, `1440_fokus_${NAME}.png`);
    pruefe(a.fokus && a.fokus.oben === 78 && a.fokus.breite === 400 && a.fokus.hoehe === 900 - 78 - 24 && !a.voll, `Desktop: Fokus-Ebene rechts wie bisher (oben ${a.fokus?.oben}, Breite ${a.fokus?.breite}, Höhe ${a.fokus?.hoehe})`);
    await page.mouse.move(1200, 500); await page.mouse.wheel(0, 400); await schlaf(500);
    const b = await lage(page);
    pruefe(!b.voll && b.fokus.hoehe === a.fokus.hoehe, 'Desktop: Mausrad ändert die Ebene nicht');
    bericht.desktop = { a, b };
  } finally { await ctx.close(); }
}

// ---------- prefers-reduced-motion ----------
async function ruhig(browser, s) {
  console.log('\nprefers-reduced-motion (390 × 844)');
  const { page, ctx } = await oeffne(browser, s, { width: 390, height: 844, ruhig: true });
  try {
    await dreiD(page); await fokusOeffnen(page);
    const cdp = await ctx.newCDPSession(page);
    const a = await lage(page);
    await wisch(cdp, 195, a.kopf.oben + 20, a.kopf.oben - 260);
    await schlaf(60); // ohne Übergang steht die volle Höhe sofort
    const b = await lage(page);
    await bild(page, `390_ruhig-voll_${NAME}.png`);
    pruefe(b.voll && b.scrollY === a.scrollY && b.sicht >= 844 * 0.85, `ruhig: Wisch zieht auf volle Höhe, Seite bleibt (sichtbar ${b.sicht}, scrollY ${b.scrollY})`);
    pruefe((b.uebergang || '0s').split(',').every((x) => parseFloat(x) < 0.01), `ruhig: kein Übergang (transition-duration ${b.uebergang})`);
    await page.focus('.fokus__grip'); await page.keyboard.press('Enter'); await schlaf(60);
    const c = await lage(page);
    pruefe(c.offen && !c.voll && Math.abs(c.sicht - a.sicht) <= 2, `ruhig: Griff verkleinert sofort auf halb (sichtbar ${c.sicht})`);
    await wisch(cdp, 195, c.kopf.oben + 20, c.kopf.oben + 300); await schlaf(60);
    const d = await lage(page);
    pruefe(!d.offen, `ruhig: Wisch nach unten in halb schließt sofort (offen: ${d.offen})`);
    bericht.ruhig = { a, b, c, d };
  } finally { await ctx.close(); }
}

// ---------- 2D-Rückfall: Projekt-Blatt (ProjektSheet) ----------
async function blatt2d(browser, s) {
  console.log('\n2D-Rückfall: Projekt-Blatt (390 × 844)');
  const { page, ctx } = await oeffne(browser, s, { width: 390, height: 844 });
  try {
    await page.waitForSelector('.pz', { timeout: 20000 }); await schlaf(1500); // ohne Grafikkarte bleibt die Automatik bei 2D
    // Projekt-Blatt über die Liste im Blatt öffnen (2D: Zeile öffnet das Blatt)
    const offen = await page.evaluate(() => { const z = document.querySelector('.pz'); if (z) { z.click(); return true; } return false; });
    if (!offen) { console.log('  – Projekt-Blatt im 2D-Rückfall nicht geöffnet (Zeile nicht gefunden), Teil übersprungen'); return; }
    await page.waitForSelector('.sheet.is-open', { timeout: 8000 }); await schlaf(800);
    const cdp = await ctx.newCDPSession(page);
    const a = await lage(page);
    const kopf = await page.evaluate(() => Math.round(document.querySelector('.sheet .fokus__kopf').getBoundingClientRect().top));
    await wisch(cdp, 195, kopf + 20, kopf - 200); await schlaf(800);
    const b = await lage(page);
    await bild(page, `390_2d-projektblatt-wisch_${NAME}.png`);
    pruefe(b.scrollY === a.scrollY && b.sheet, `2D: Wisch am Kopf des Projekt-Blatts bewegt die Seite dahinter nicht (scrollY ${a.scrollY} → ${b.scrollY})`);
    // K7: Zug am Griff schließt ab derselben Schwelle wie das Fokus-Blatt (48 px statt 90 px), hier 60 px langsam
    const gr = await page.evaluate(() => { const q = document.querySelector('.sheet__grab').getBoundingClientRect(); return [Math.round(q.left + q.width / 2), Math.round(q.top + q.height / 2)]; });
    await wisch(cdp, gr[0], gr[1], gr[1] + 60, 8, { takt: 40 }); await schlaf(900);
    const c = await lage(page);
    pruefe(!c.sheet && c.scrollY === a.scrollY, `2D: K7: Zug am Griff um 60 px (langsam) schließt das Projekt-Blatt (offen: ${c.sheet})`);
    bericht.blatt2d = { a, b, c };
  } finally { await ctx.close(); }
}

// ---------- Code-Review: F1, R1, K1, K4 (390 × 844) und R2 (1440 ↔ 390) ----------
const dokHoerer = async (cdp, art) => {
  const { result } = await cdp.send('Runtime.evaluate', { expression: 'document' });
  const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId });
  return listeners.filter((l) => l.type === art && !l.passive).length;
};
const blattZustand = (page) => page.evaluate(() => { const f = document.querySelector('.fokus'); return f && { drag: f.classList.contains('is-drag'), zu: f.classList.contains('is-zu'), voll: f.classList.contains('is-voll'), inline: f.style.transform || '' }; });
async function review(browser, s) {
  console.log('\nCode-Review: zweiter Finger, Projektwechsel, Pinch (390 × 844)');
  const { page, ctx, konsole } = await oeffne(browser, s, { width: 390, height: 844 });
  try {
    await dreiD(page); await fokusOeffnen(page);
    const cdp = await ctx.newCDPSession(page);
    const a = await lage(page); const x = 117; const y = a.kopf.oben + 20;
    // F1: Finger A zieht nach oben, Finger B kommt dazu, A zieht weiter, beide los
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }] });
    for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 20 * i, id: 0 }] }); await schlaf(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y - 160, id: 0 }, { x: 300, y: y + 120, id: 1 }] });
    const mitte = await blattZustand(page);
    for (let i = 1; i <= 4; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 160 - 20 * i, id: 0 }, { x: 300, y: y + 120 + 10 * i, id: 1 }] }); await schlaf(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await schlaf(900);
    const f1 = await blattZustand(page); const f1l = await lage(page);
    pruefe(mitte?.drag && f1 && !f1.drag && !f1.inline && f1.voll && f1l.scrollY === a.scrollY, `review: F1: zweiter Finger während des Zugs wird übergangen, der erste zieht zu Ende (beim 2. Finger is-drag: ${mitte?.drag}; danach is-drag: ${f1?.drag}, Inline-transform: „${f1?.inline}“, voll: ${f1?.voll})`);
    // F1: Abbruch (touchcancel) mitten im Zug: aufräumen und in die Stufe einrasten
    await page.focus('.fokus__grip'); await page.keyboard.press('Enter'); await schlaf(900); // zurück auf halb
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }] });
    for (let i = 1; i <= 6; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 25 * i, id: 0 }] }); await schlaf(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }); await schlaf(900);
    const f1c = await blattZustand(page); const f1cl = await lage(page);
    pruefe(f1c && !f1c.drag && !f1c.inline && !f1c.voll && Math.abs(f1cl.sicht - a.sicht) <= 2, `review: F1: abgebrochener Zug räumt auf und rastet in die Stufe ein (is-drag: ${f1c?.drag}, Inline: „${f1c?.inline}“, sichtbar ${f1cl.sicht})`);
    // K1: Projektwechsel aus voll: schon im ersten Bild halb
    const ids = await page.evaluate(() => [...document.querySelectorAll('.o3tag[data-id]')].map((e) => e.dataset.id));
    const anderes = ids.find((i) => i !== 'alpha');
    await page.focus('.fokus__grip'); await page.keyboard.press('Enter'); await schlaf(900); // voll
    const k1 = await page.evaluate((id) => new Promise((ok) => { document.querySelector(`.o3tag[data-id="${id}"]`).click(); requestAnimationFrame(() => ok(document.querySelector('.fokus')?.classList.contains('is-voll'))); }), anderes);
    await schlaf(900);
    pruefe(!!anderes && k1 === false, `review: K1: Wechsel auf ein anderes Projekt („${anderes}“) aus voll ist schon im ersten Bild halb (is-voll im ersten Bild: ${k1})`);
    // R1: Wisch nach unten schließt, in den 260 ms wird ein anderes Projekt angetippt: das neue Blatt steht und nimmt Gesten an
    const b = await lage(page);
    await wisch(cdp, x, b.kopf.oben + 20, b.kopf.oben + 300);
    await page.evaluate(() => document.querySelector('.o3tag[data-id="alpha"]').click()); await schlaf(900);
    const r1 = await blattZustand(page); const r1l = await lage(page);
    pruefe(r1 && !r1.zu && Math.abs(r1l.sicht - a.sicht) <= 2, `review: R1: Projektwechsel während des Schließens: neues Blatt steht halb (is-zu: ${r1?.zu}, sichtbar ${r1l.sicht})`);
    await wisch(cdp, x, r1l.kopf.oben + 20, r1l.kopf.oben - 260); await schlaf(900);
    const r1b = await lage(page);
    pruefe(r1b.voll, `review: R1: danach zieht ein Wisch nach oben das Blatt auf (voll: ${r1b.voll})`);
    // K4: Pinch-Zoom im Inhalt erlaubt, die Seite scrollt nicht, das Blatt bleibt sauber
    await page.focus('.fokus__grip'); await page.keyboard.press('Enter'); await schlaf(900); // halb
    const ta = await page.evaluate(() => getComputedStyle(document.querySelector('.fokus__liste')).touchAction);
    const py = 844 - 150;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 170, y: py, id: 0 }, { x: 220, y: py, id: 1 }] });
    for (let i = 1; i <= 8; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 170 - 12 * i, y: py - 2 * i, id: 0 }, { x: 220 + 12 * i, y: py + 2 * i, id: 1 }] }); await schlaf(16); }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await schlaf(900);
    const k4 = await blattZustand(page); const k4l = await lage(page); const zoom = await page.evaluate(() => visualViewport.scale);
    pruefe(/pinch-zoom/.test(ta) && /pan-y/.test(ta) && zoom > 1.05 && k4 && !k4.drag && !k4.inline && !k4.voll && k4l.scrollY === a.scrollY, `review: K4: Inhalt erlaubt Pinch-Zoom (touch-action: ${ta}), Seite bleibt (scrollY ${k4l.scrollY}), Blatt halb ohne Zug (Zoom danach ${zoom.toFixed(2)})`);
    pruefe(!konsole.length, `review: keine Fehler in der Konsole ${konsole.join(' | ')}`);
    bericht.review = { f1, f1c, k1, r1, r1b: r1b.voll, ta, zoom, k4 };
  } finally { await ctx.close(); }
}
async function reviewDesktop(browser, s) {
  console.log('\nCode-Review: Touch-Hörer nur am Handy (1440 ↔ 390)');
  const { page, ctx } = await oeffne(browser, s, { width: 1440, height: 900, dpr: 1 });
  try {
    await dreiD(page); await fokusOeffnen(page);
    const cdp = await ctx.newCDPSession(page);
    const d1 = await dokHoerer(cdp, 'touchmove');
    await page.setViewportSize({ width: 390, height: 844 }); await schlaf(800);
    const d2 = await dokHoerer(cdp, 'touchmove');
    await page.setViewportSize({ width: 1440, height: 900 }); await schlaf(800);
    const d3 = await dokHoerer(cdp, 'touchmove');
    pruefe(d1 === 0 && d2 === 1 && d3 === 0, `review: R2: nicht passiver touchmove-Hörer am Dokument nur unter 900 px (1440: ${d1}, 390: ${d2}, wieder 1440: ${d3})`);
    bericht.reviewDesktop = { d1, d2, d3 };
  } finally { await ctx.close(); }
}

const browser = await browserStarten();
const s = await starteInstanz(WEB3D, 'blatt-wisch');
try {
  if (will('handy')) for (const [width, height] of [[390, 844], [375, 667]]) for (const hell of [false, true]) await handy(browser, s, { width, height, hell });
  if (will('heute')) await heute(browser, s);
  if (will('desktop')) await desktop(browser, s);
  if (will('ruhig')) await ruhig(browser, s);
  if (will('blatt2d')) await blatt2d(browser, s);
  if (will('review')) await review(browser, s);
  if (will('review-desktop')) await reviewDesktop(browser, s);
} finally { await browser.close(); await s.stopp(); }
if (BILDER) fs.writeFileSync(path.join(BILDER, `bericht_${NAME}.json`), JSON.stringify(bericht, null, 2));
console.log(`\n${fehler.length ? `${fehler.length} Abweichung(en)` : 'Alles wie erwartet'}${VORHER ? ' (Gegenprobe, endet mit 0)' : ''}`);
process.exit(fehler.length && !VORHER ? 1 : 0);
