#!/usr/bin/env node
// Stand-Text und andere Langtexte bleiben am Handy im Bild (Fehler 25.11.2026: in der Karte „Stand vom …“ der Projektansicht
// liefen am iPhone die Zeilen rechts aus dem Bild). Ursache: lange Wörter ohne Umbruchstelle (Dokument-Kennungen, Pfade, Adressen).
// Nur Testdaten (tests/fixture.mjs, ein langer Stand für alpha über die Hindsight-Attrappe, eine Inbox-Frage mit langen Kennungen).
//
// Gemessen wird je Ansicht: Breite der Seite (scrollWidth ≤ innerWidth) und ob ein Element in den geprüften Karten rechts über
// die Karte hinausragt (getBoundingClientRect, 1 px Toleranz). Ansichten: Projektseite (Karte „Stand vom …“), Projekt-Blatt
// (2D, Handy), Fokus-Ebene (3D, Handy als Blatt und Desktop rechts), „Als Nächstes“ (Handy im Blatt, Desktop als Ebene).
//
// Aufruf:  node tests/stand-anzeige.mjs [--web <dist>] [--bilder <ordner>] [--name vorher|nachher] [--vorher] [--chrome <pfad>] [--nur teil,…]
//   --vorher  Gegenprobe gegen den alten Stand: Abweichungen werden nur berichtet, das Skript endet mit 0.
//   Teile: seite, blatt, fokus, naechstes, frage (Inbox-Detail der Testfrage, volle Größe).  Build: ORBIT_PRUEF=1 npm --prefix web run build → .tmp/dist-pruef
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { REPO, inboxKommando } from './hilfen.mjs';
import { starteHindsight } from './fixture.mjs';
import { starteInstanz, starteBrowser, oeffne, dreiD, fest, schlaf } from './pw-hilfen.mjs';

const arg = (name, std) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : std; };
const WEB = path.resolve(arg('web', path.join(REPO, '.tmp/dist-pruef')));
const BILDER = arg('bilder', null) ? path.resolve(arg('bilder', '')) : null;
const NAME = arg('name', 'nachher');
const VORHER = process.argv.includes('--vorher');
const CHROME = arg('chrome', process.env.CHROME_PATH || null);
const NUR = arg('nur', '').split(',').filter(Boolean);
const will = (t) => !NUR.length || NUR.includes(t);

const fehler = []; const bericht = {};
const pruefe = (ok, text) => { if (!ok) { fehler.push(text); console.log('  ✖ ' + text); } else console.log('  ✔ ' + text); return ok; };
const bild = async (page, datei, opts = {}) => { if (!BILDER) return; fs.mkdirSync(BILDER, { recursive: true }); await page.screenshot({ path: path.join(BILDER, datei), ...opts }); };

async function browserStarten() {
  if (!CHROME) return starteBrowser('chromium');
  const pwDir = path.resolve(process.env.PW_DIR || path.join(REPO, '.tmp/pw'));
  const pw = createRequire(path.join(pwDir, 'package.json'))('playwright');
  return pw.chromium.launch({ executablePath: CHROME, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-compositing', '--force-color-profile=srgb', '--hide-scrollbars', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
}

// ---------- Testdaten: Langtexte ohne Umbruchstelle (wie echte Kennungen, aber erfunden) ----------
const KENNUNG = 'entscheidung:testkunde:2026-11-25-dam-prototyp-antworten';
const STAND = [
  '[IST-STAND] ALPHA – Stand 25.11.2026',
  `Stand: Prototyp steht, Antworten liegen unter ${KENNUNG} und stand:alpha-kalender-varianten-farbabstimmung-endfassung; Belege unter ~/projects/alpha/docs/belege/2026-11-25-kalender-farbabstimmung-endfassung/.`,
  'Nächster Schritt: Freigabe holen über https://vorschau.example/alpha/kalender/varianten-farbabstimmung-endfassung-2026-11-25 (Designer)',
  `Wartet auf: Inhaber – ${KENNUNG}`,
  'Zuletzt entschieden: 25.11.2026 – Schrift bleibt, siehe entscheidung:testkunde:2026-11-24-schrift-bleibt-wie-im-prototyp-vereinbart',
  'Live/Vorschau: https://vorschau.example/alpha',
].join('\n');

/** Elemente in `wurzel` (Selektor), die rechts über ihre Karte bzw. das Fenster hinausragen; dazu die Breite der Seite. */
// Gemessen wird gegen die Breite des Geräts, nicht gegen innerWidth: Am Handy (isMobile) wächst das Layout-Fenster mit zu breitem Inhalt mit.
const ueberstand = (page, wurzel) => page.evaluate(([sel, W]) => {
  const doc = Math.max(document.documentElement.scrollWidth, innerWidth);
  const raus = [];
  for (const w of document.querySelectorAll(sel)) {
    const wr = w.getBoundingClientRect(); if (!wr.width) continue;
    const rechts = Math.min(wr.right, W);
    const name = (e) => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).join('.') : '');
    // Kästen: kein Element ragt rechts über die geprüfte Ebene bzw. den Bildschirm hinaus
    for (const e of w.querySelectorAll('*')) {
      const r = e.getBoundingClientRect(); if (!r.width || !r.height || e.closest('.sr-only')) continue;
      if (r.right > rechts + 1) raus.push({ el: name(e), rechts: Math.round(r.right), grenze: Math.round(rechts), text: (e.textContent || '').slice(0, 50) });
    }
    // Text: keine Textzeile ragt über ihre Karte (.card) bzw. die Ebene hinaus (auch wenn die Karte den Überstand abschneidet)
    const tw = document.createTreeWalker(w, NodeFilter.SHOW_TEXT);
    for (let t = tw.nextNode(); t; t = tw.nextNode()) {
      if (!t.textContent.trim() || t.parentElement.closest('.sr-only')) continue; // nur für Vorleser, absichtlich unsichtbar
      const k = t.parentElement.closest('.card'); const grenze = Math.min(rechts, k && w.contains(k) ? k.getBoundingClientRect().right : Infinity);
      const rg = document.createRange(); rg.selectNodeContents(t);
      for (const r of rg.getClientRects()) if (r.width && r.right > grenze + 1) { raus.push({ el: 'Text in ' + name(t.parentElement), rechts: Math.round(r.right), grenze: Math.round(grenze), text: t.textContent.slice(0, 50) }); break; }
    }
  }
  return { fenster: W, seite: doc, raus: raus.slice(0, 8), anzahl: raus.length };
}, [wurzel, page.viewportSize().width]);

const meldung = (m) => `Seite ${m.seite}/${m.fenster} px, ${m.anzahl} Element(e) zu breit${m.anzahl ? ': ' + m.raus.slice(0, 3).map((x) => `${x.el} (rechts ${x.rechts} > ${x.grenze}) „${x.text}…“`).join('; ') : ''}`;
const ok = (m) => m.seite <= m.fenster && m.anzahl === 0;
const tag = (w, hell) => `${w}${hell ? '-hell' : '-dunkel'}`;
const GROESSEN = [[390, 844], [375, 667], [1440, 900]];

// ---------- Projektseite: Karte „Stand vom …“ ----------
async function seite(browser, s, { width, height, hell }) {
  const { page, ctx, konsole } = await oeffne(browser, s, { width, height, hell, dpr: width < 900 ? 3 : 1, pfad: '/projekte/alpha' });
  try {
    await page.waitForSelector('.card.stand', { timeout: 15000 }); await schlaf(600);
    const m = await ueberstand(page, '.card.stand');
    const st = await page.evaluate(() => document.querySelector('.card.stand dd.lead')?.textContent);
    await page.evaluate(() => document.querySelector('.card.stand').scrollIntoView({ block: 'start' })); await page.evaluate(() => scrollBy(0, -90)); await schlaf(300);
    await bild(page, `${tag(width, hell)}_projektseite-stand_${NAME}.png`);
    pruefe(st && st.includes(KENNUNG), `${tag(width, hell)} Projektseite: Testdaten-Stand steht in der Karte`);
    pruefe(ok(m), `${tag(width, hell)} Projektseite, Karte „Stand vom …“: ${meldung(m)}`);
    pruefe(!konsole.length, `${tag(width, hell)} Projektseite: keine Fehler in der Konsole ${konsole.join(' | ')}`);
    bericht[`seite_${tag(width, hell)}`] = m;
  } finally { await ctx.close(); }
}

// ---------- Projekt-Blatt (Handy, 2D): Liste „Projekte“ im Blatt → Blatt mit denselben Abschnitten ----------
async function blatt(browser, s, { width, height, hell }) {
  const { page, ctx } = await oeffne(browser, s, { width, height, hell, dpr: 3 });
  try {
    await page.waitForSelector('.pz', { timeout: 20000 }); await schlaf(1500);
    const geklickt = await page.evaluate(() => { const z = [...document.querySelectorAll('.pz')].find((e) => /ALPHA/.test(e.textContent)); if (z) { z.click(); return true; } return false; });
    if (!pruefe(geklickt, `${tag(width, hell)} Projekt-Blatt: Zeile ALPHA gefunden`)) return;
    await page.waitForSelector('.sheet.is-open .stand', { timeout: 8000 }); await schlaf(900);
    await page.evaluate(() => { const st = document.querySelector('.sheet.is-open .stand'); st.scrollIntoView({ block: 'start' }); }); await schlaf(400);
    const m = await ueberstand(page, '.sheet.is-open .sheet__panel');
    await bild(page, `${tag(width, hell)}_projektblatt-stand_${NAME}.png`);
    pruefe(ok(m), `${tag(width, hell)} Projekt-Blatt: ${meldung(m)}`);
    bericht[`blatt_${tag(width, hell)}`] = m;
  } finally { await ctx.close(); }
}

// ---------- Fokus-Ebene (3D): Handy als Blatt unten, Desktop rechts ----------
async function fokus(browser, s, { width, height, hell }) {
  const { page, ctx } = await oeffne(browser, s, { width, height, hell, dpr: width < 900 ? 3 : 1 });
  try {
    await dreiD(page);
    await page.evaluate(() => document.querySelector('.o3tag[data-id="alpha"]').click());
    await page.waitForSelector('.fokus .stand', { timeout: 15000 }); await schlaf(400); await fest(page, 4500); await schlaf(700);
    if (width < 900) { await page.focus('.fokus__grip'); await page.keyboard.press('Enter'); await schlaf(900); } // Handy: Blatt auf volle Höhe
    await page.evaluate(() => { const st = document.querySelector('.fokus .stand'); const l = st.closest('.fokus__liste') || st.parentElement; l.scrollTop = st.offsetTop - 60; }); await schlaf(400);
    const m = await ueberstand(page, '.fokus');
    await bild(page, `${tag(width, hell)}_fokus-stand_${NAME}.png`);
    pruefe(ok(m), `${tag(width, hell)} Fokus-Ebene: ${meldung(m)}`);
    bericht[`fokus_${tag(width, hell)}`] = m;
  } finally { await ctx.close(); }
}

// ---------- „Als Nächstes“: Handy im Blatt unter der Bühne, Desktop als Ebene (Taste N) ----------
// ---------- Inbox-Detail der Testfrage (Antwort in voller Größe: Titel, Text, Optionen) ----------
let FRAGE_ID = null;
async function frage(browser, s, { width, height, hell }) {
  const { page, ctx } = await oeffne(browser, s, { width, height, hell, dpr: width < 900 ? 3 : 1, pfad: '/inbox/' + encodeURIComponent(FRAGE_ID) });
  try {
    await page.waitForFunction(() => /dam.prototyp/.test(document.querySelector('main, .main')?.textContent || ''), null, { timeout: 15000 }); await schlaf(600);
    const m = await ueberstand(page, 'main, .main');
    await bild(page, `${tag(width, hell)}_inbox-frage_${NAME}.png`);
    pruefe(ok(m), `${tag(width, hell)} Inbox-Detail der Testfrage: ${meldung(m)}`);
    bericht[`frage_${tag(width, hell)}`] = m;
  } finally { await ctx.close(); }
}

async function naechstes(browser, s, { width, height, hell }) {
  const { page, ctx } = await oeffne(browser, s, { width, height, hell, dpr: width < 900 ? 3 : 1 });
  try {
    await page.waitForSelector('.pz, .o3slot', { state: 'attached', timeout: 20000 }); await schlaf(1500);
    if (width >= 900) { await page.keyboard.press('n'); await schlaf(900); }
    const sel = width >= 900 ? '.lay-next' : '.blatt';
    await page.waitForSelector(sel, { timeout: 8000 });
    await page.evaluate((x) => { const w = document.querySelector(x); const t = [...w.querySelectorAll('*')].find((e) => e.children.length === 0 && /dam.prototyp/.test(e.textContent)); (t || w).scrollIntoView({ block: 'center' }); }, sel); await schlaf(600);
    const da = await page.evaluate((x) => /dam.prototyp/.test(document.querySelector(x)?.textContent || ''), sel);
    const m = await ueberstand(page, sel);
    await bild(page, `${tag(width, hell)}_als-naechstes_${NAME}.png`);
    pruefe(da, `${tag(width, hell)} „Als Nächstes“: Testfrage mit langer Kennung steht drin`);
    pruefe(ok(m), `${tag(width, hell)} „Als Nächstes“: ${meldung(m)}`);
    bericht[`naechstes_${tag(width, hell)}`] = m;
  } finally { await ctx.close(); }
}

const hs = await starteHindsight({ staende: { 'stand:alpha': { original_text: STAND, updated_at: new Date(Date.now() - 3600000).toISOString() } } });
const browser = await browserStarten();
const s = await starteInstanz(WEB, 'stand-anzeige', { extra: { hindsight: { url: hs.url, bank: 'testbank', zeitlimit_ms: 800 } } });
try {
  const r = inboxKommando(s.heim, ['frage', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Prüfen: entscheidung:testkunde:20261125_dam_prototyp_antworten_v2', '--text', `Bitte ${KENNUNG} und https://vorschau.example/alpha/kalender/varianten-farbabstimmung-endfassung-2026-11-25 ansehen.`, '--option', 'a=stand:alpha-kalender-varianten-farbabstimmung-endfassung', '--option', 'b=Später']);
  if (r.code !== 0) throw new Error('Testfrage nicht angelegt: ' + r.fehler);
  FRAGE_ID = r.aus;
  await s.scanne();
  for (const [width, height] of GROESSEN) for (const hell of [false, true]) {
    console.log(`\n${width} × ${height} ${hell ? 'hell' : 'dunkel'}`);
    if (will('seite')) await seite(browser, s, { width, height, hell });
    if (will('blatt') && width < 900) await blatt(browser, s, { width, height, hell });
    if (will('fokus')) await fokus(browser, s, { width, height, hell });
    if (will('naechstes')) await naechstes(browser, s, { width, height, hell });
    if (will('frage')) await frage(browser, s, { width, height, hell });
  }
} finally { await browser.close(); await s.stopp(); await hs.stopp(); }
if (BILDER) fs.writeFileSync(path.join(BILDER, `bericht_${NAME}.json`), JSON.stringify(bericht, null, 2));
console.log(`\n${fehler.length ? `${fehler.length} Abweichung(en)` : 'Alles wie erwartet'}${VORHER ? ' (Gegenprobe, endet mit 0)' : ''}`);
process.exit(fehler.length && !VORHER ? 1 : 0);
