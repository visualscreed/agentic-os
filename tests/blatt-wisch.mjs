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
async function wisch(cdp, x, y0, y1, schritte = 14) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
  for (let i = 1; i <= schritte; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: Math.round(y0 + (y1 - y0) * i / schritte) }] }); await schlaf(16); }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

const lage = (page) => page.evaluate(() => {
  const r = (e) => { if (!e) return null; const q = e.getBoundingClientRect(); return { oben: Math.round(q.top), hoehe: Math.round(q.height), links: Math.round(q.left), breite: Math.round(q.width) }; };
  const f = document.querySelector('.fokus'); const l = document.querySelector('.fokus__liste'); const kopf = document.querySelector('.fokus .fokus__kopf');
  return { scrollY: Math.round(scrollY), innen: innerHeight, fokus: r(f), kopf: r(kopf), voll: !!f?.classList.contains('is-voll'), liste: l && { oben: Math.round(l.scrollTop), hoehe: l.scrollHeight, sicht: l.clientHeight },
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
    // 1. Wisch nach oben am Kopf des Blatts
    await wisch(cdp, Math.round(width / 2), a.kopf.oben + 20, a.kopf.oben - 260); await schlaf(900);
    const b = await lage(page);
    await bild(page, `${tag}_2-wisch-kopf_${NAME}.png`);
    const r = { vorher: a, nach_kopf: b };
    pruefe(b.scrollY === a.scrollY, `${tag}: Wisch am Kopf bewegt die Seite nicht (scrollY ${a.scrollY} → ${b.scrollY})`);
    pruefe(b.blatt.oben === a.blatt.oben, `${tag}: Blatt „Lage und Inbox“ bleibt, wo es war (oben ${a.blatt.oben} → ${b.blatt.oben})`);
    pruefe(b.voll && b.fokus.hoehe >= height * 0.85, `${tag}: Projekt-Blatt auf voller Höhe (${a.fokus.hoehe} → ${b.fokus.hoehe} px von ${height})`);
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
      pruefe(!e.voll && Math.abs(e.fokus.hoehe - a.fokus.hoehe) <= 2 && e.scrollY === a.scrollY, `${tag}: Wisch nach unten am Kopf: wieder halb (${e.fokus.hoehe} px), Seite bleibt`);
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
    }
    pruefe(!konsole.length, `${tag}: keine Fehler in der Konsole ${konsole.join(' | ')}`);
    bericht[`handy-${tag}`] = r;
  } finally { await ctx.close(); }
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
    pruefe(b.voll && b.scrollY === a.scrollY && b.fokus.hoehe >= 844 * 0.85, `ruhig: Wisch zieht auf volle Höhe, Seite bleibt (Höhe ${b.fokus.hoehe}, scrollY ${b.scrollY})`);
    pruefe((b.uebergang || '0s').split(',').every((x) => parseFloat(x) < 0.01), `ruhig: kein Übergang (transition-duration ${b.uebergang})`);
    bericht.ruhig = { a, b };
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
    bericht.blatt2d = { a, b };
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
} finally { await browser.close(); await s.stopp(); }
if (BILDER) fs.writeFileSync(path.join(BILDER, `bericht_${NAME}.json`), JSON.stringify(bericht, null, 2));
console.log(`\n${fehler.length ? `${fehler.length} Abweichung(en)` : 'Alles wie erwartet'}${VORHER ? ' (Gegenprobe, endet mit 0)' : ''}`);
process.exit(fehler.length && !VORHER ? 1 : 0);
