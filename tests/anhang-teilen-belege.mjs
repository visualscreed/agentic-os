#!/usr/bin/env node
// Browser-Belege „Anhang teilen/herunterladen“ (25.11.2026), nicht Teil von `npm test`.
// Bilder `<ordner>/<breite>_<zustand>[-hell].png` bei 390 (dpr 2, als iPhone) und 1440, dazu `pruefung.json` mit Prüfwerten aus dem Browser.
// Echtes iOS-Teilen ist headless nicht prüfbar: Für „Teilen“ setzt das Skript eine Attrappe von navigator.share/canShare ein und
// hält fest, ob share() mit Datei (Name, Typ, Größe) und noch aktiver Nutzergeste (navigator.userActivation.isActive) aufgerufen wurde.
//
// Aufruf:  npm run build && PW_DIR=<ordner mit playwright> CHROME_PATH=<chromium> node tests/anhang-teilen-belege.mjs [ordner]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { REPO, schreibe, PNG, inboxKommando } from './hilfen.mjs';
import { starteInstanz, oeffne, schlaf } from './pw-hilfen.mjs';

const ORDNER = path.resolve(process.argv[2] || path.join(REPO, 'docs/belege/2026-11-25-anhang-teilen'));
const WEB = path.join(REPO, 'web/dist');
const PW_DIR = path.resolve(process.env.PW_DIR || path.join(REPO, '.tmp/pw'));
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
fs.mkdirSync(ORDNER, { recursive: true });

const pw = createRequire(path.join(PW_DIR, 'package.json'))('playwright');
const browser = await pw.chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ['--force-color-profile=srgb', '--hide-scrollbars'] });

// Lesende Instanz (wie Cloudflare): Dateien ausliefern ist Lesen
const s = await starteInstanz(WEB, 'anhang-teilen', {});
const p = (...t) => path.join(s.heim, ...t);
// Testdaten: ein kleines gültiges PDF, ein Bild, ein Office-Dokument und ein SVG (SVG wird nicht geteilt)
const PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj 4 0 obj<</Length 60>>stream\nBT /F1 28 Tf 60 760 Td (Angebot Nordlicht Studio) Tj ET\nendstream endobj 5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';
schreibe(p('projects/alpha/design/angebot/Angebot Nordlicht Studio – Kontaktseite.pdf'), PDF);
schreibe(p('projects/alpha/design/angebot/kalender-vorschau.png'), PNG);
schreibe(p('projects/alpha/design/angebot/leistungen.docx'), 'PK docx');
// über 5 MB: in der Inbox nicht vorab geladen („Vorbereiten“, Befund C1)
schreibe(p('projects/alpha/design/angebot/Bauplan gross.pdf'), Buffer.concat([Buffer.from(PDF), Buffer.alloc(6 * 1024 * 1024, 32)]));
schreibe(p('projects/alpha/design/angebot/logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
const r = inboxKommando(s.heim, ['info', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Angebot für die Kontaktseite ist fertig',
  '--text', 'Das Angebot liegt als PDF bei, dazu die Leistungsübersicht und eine Vorschau des Kalenders.',
  ...['Angebot Nordlicht Studio – Kontaktseite.pdf', 'leistungen.docx', 'kalender-vorschau.png', 'Bauplan gross.pdf', 'logo.svg'].flatMap((n) => ['--anhang', p('projects/alpha/design/angebot', n)])],
{ cwd: p('projects/alpha') });
if (r.code !== 0) throw new Error('Eintrag: ' + r.fehler);
const ID = r.aus;
await s.scanne();

const ATTRAPPE = () => {
  window.__geteilt = [];
  if (window.__sparen) Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d) => Boolean(d && Array.isArray(d.files) && d.files.every((f) => f instanceof File)) });
  Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => {
    const f = d.files[0];
    window.__geteilt.push({ name: f.name, typ: f.type, bytes: f.size, titel: d.title, geste_aktiv: navigator.userActivation ? navigator.userActivation.isActive : null, anfang: await f.slice(0, 8).text() });
  } });
};
const pruefung = {};
const zeigeAnhaenge = async (page) => { await page.locator('#h-anh').scrollIntoViewIfNeeded(); await page.evaluate(() => window.scrollBy(0, 160)); await schlaf(250); };

async function aufnahme(name, { width, height, hell = false, teilen = false, route = null, pfad = '/inbox/' + ID, vor = null, init = null }) {
  const mobil = width < 900;
  const { page, ctx, konsole } = await oeffne(browser, s, { width, height, hell, mobile: mobil, ua: mobil ? IPHONE : undefined, pfad: '/' });
  if (init) await ctx.addInitScript(init);
  if (teilen) await ctx.addInitScript(ATTRAPPE);
  if (route) await ctx.route('**/f/**', route);
  await page.goto(s.origin + pfad, { waitUntil: 'load' });
  await page.waitForSelector('.detail__title');
  await schlaf(500);
  if (vor) await vor(page);
  const datei = `${width}_${name}${hell ? '-hell' : ''}.png`;
  await page.screenshot({ path: path.join(ORDNER, datei) });
  const knoepfe = await page.$$eval('.teilen', (l) => l.map((e) => ({ tag: e.tagName, text: e.textContent.trim(), label: e.getAttribute('aria-label'), href: e.getAttribute('href'), busy: e.getAttribute('aria-busy'), w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height) })));
  pruefung[datei] = { knoepfe, konsole };
  return { page, ctx };
}

const FEST = { 390: 844, 1440: 900 };
for (const hell of [false, true]) {
  for (const w of [390, 1440]) {
    // Inbox: am iPhone „Teilen“ (Attrappe), am Desktop ohne Share-API „Herunterladen“
    const a = await aufnahme('inbox-anhaenge', { width: w, height: FEST[w], hell, teilen: w === 390, vor: zeigeAnhaenge });
    // Datei-Ansicht des PDF (über den Anhang geöffnet)
    await a.page.locator('.attach__link', { hasText: 'Kontaktseite' }).click();
    await a.page.waitForSelector('.viewer__pdfframe'); await schlaf(800);
    const datei = `${w}_pdf-ansicht${hell ? '-hell' : ''}.png`;
    await a.page.screenshot({ path: path.join(ORDNER, datei) });
    pruefung[datei] = { knoepfe: await a.page.$$eval('.actionbar .btn', (l) => l.map((e) => ({ text: e.textContent.trim(), label: e.getAttribute('aria-label'), href: e.getAttribute('href'), w: Math.round(e.getBoundingClientRect().width), h: Math.round(e.getBoundingClientRect().height) }))) };
    if (w === 390 && !hell) {
      // Tippen auf „Teilen“: share() muss mit der Datei und in der Nutzergeste laufen
      await a.page.locator('.actionbar button.teilen').click();
      await schlaf(300);
      pruefung.tippen_pdf_ansicht = await a.page.evaluate(() => window.__geteilt);
    }
    await a.ctx.close();
  }
}
// Zustände am iPhone (dunkel): lädt (Abruf hängt), Fehler (Abruf scheitert), nicht unterstützt (keine Share-API → Herunterladen)
let haengt = [];
const l = await aufnahme('zustand-laedt', { width: 390, height: 844, teilen: true, route: (rt) => { haengt.push(rt); }, vor: zeigeAnhaenge });
await l.ctx.close().catch(() => {}); haengt = [];
const fe = await aufnahme('zustand-fehler', { width: 390, height: 844, teilen: true, route: (rt) => rt.fulfill({ status: 500, body: 'x' }), vor: zeigeAnhaenge });
await fe.ctx.close();
const nu = await aufnahme('zustand-nicht-unterstuetzt', { width: 390, height: 844, teilen: false, vor: zeigeAnhaenge });
// Desktop-Rückfall: Download-Adresse liefert attachment
const href = await nu.page.locator('a.teilen').first().getAttribute('href');
const kopf = await nu.page.evaluate(async (h) => { const x = await fetch(h, { method: 'HEAD' }); return { status: x.status, cd: x.headers.get('content-disposition'), typ: x.headers.get('content-type') }; }, href);
pruefung.download_kopf = { href, ...kopf };
await nu.ctx.close();
// Tippen auf den Anhang-Knopf in der Inbox
const t = await aufnahme('inbox-getippt', { width: 390, height: 844, teilen: true, vor: zeigeAnhaenge });
await t.page.locator('button.teilen--symbol').first().click(); await schlaf(300);
pruefung.tippen_inbox = await t.page.evaluate(() => window.__geteilt);
await t.ctx.close();

// Vorbereiten: große Datei (6 MB) in der Inbox, erstes Tippen lädt, zweites teilt
const v = await aufnahme('zustand-vorbereiten', { width: 390, height: 844, teilen: true, vor: zeigeAnhaenge });
const gross = v.page.locator('.attach__item--teilen', { hasText: 'Bauplan' }).locator('button.teilen');
pruefung.vorbereiten = { vor: await gross.getAttribute('aria-label') };
await gross.click(); await v.page.waitForFunction(() => [...document.querySelectorAll('button.teilen')].some((b) => /^Jetzt teilen/.test(b.getAttribute('aria-label') || '')), null, { timeout: 20000 });
await v.page.screenshot({ path: path.join(ORDNER, '390_zustand-vorbereitet.png') });
pruefung.vorbereiten.nach_erstem_tippen = await gross.getAttribute('aria-label');
pruefung.vorbereiten.geteilt_nach_erstem = await v.page.evaluate(() => window.__geteilt.length);
await gross.click(); await schlaf(300);
pruefung.vorbereiten.geteilt_nach_zweitem = await v.page.evaluate(() => window.__geteilt.map((x) => ({ name: x.name, bytes: x.bytes, geste_aktiv: x.geste_aktiv })));
await v.ctx.close();
// Daten sparen: nichts vorab, alle teilbaren Anhänge „Vorbereiten“
const sp = await aufnahme('zustand-daten-sparen', { width: 390, height: 844, teilen: true, vor: zeigeAnhaenge, init: () => { window.__sparen = true; } });
await sp.ctx.close();

// Messung Aktionsleiste (Design-Review-Blocker): Bild- und PDF-Ansicht bei 375 und 390, mit und ohne Share-API
const messung = [];
for (const w of [375, 390]) {
  for (const teilen of [true, false]) {
    for (const datei of ['kalender-vorschau.png', 'Angebot Nordlicht Studio – Kontaktseite.pdf']) {
      const m = await aufnahme(`aktionsleiste-${datei.endsWith('.png') ? 'bild' : 'pdf'}-${teilen ? 'teilen' : 'herunterladen'}`, { width: w, height: 844, teilen,
        vor: async (page) => { await page.locator('.attach__link', { hasText: datei }).click(); await page.waitForSelector('.actionbar .teilen'); await schlaf(600); } });
      messung.push({ breite: w, datei, teilen, ...(await m.page.evaluate(() => {
        const bar = document.querySelector('.actionbar').getBoundingClientRect();
        const innen = bar.right - parseFloat(getComputedStyle(document.querySelector('.actionbar')).paddingRight);
        const knoepfe = [...document.querySelectorAll('.actionbar a, .actionbar button')].map((e) => { const r = e.getBoundingClientRect(); return { text: e.textContent.trim(), label: e.getAttribute('aria-label'), links: Math.round(r.left), rechts: Math.round(r.right), w: Math.round(r.width), h: Math.round(r.height) }; });
        return { leiste_rechts: Math.round(bar.right), innen_rechts: Math.round(innen), seite_breit: document.documentElement.scrollWidth, fenster: innerWidth, knoepfe, ueberstand: Math.max(0, ...knoepfe.map((k) => k.rechts - innen)) };
      })) });
      await m.ctx.close();
    }
  }
}
pruefung.messung_aktionsleiste = messung;
fs.writeFileSync(path.join(ORDNER, 'pruefung.json'), JSON.stringify(pruefung, null, 2) + '\n');
console.log(JSON.stringify({ tippen_inbox: pruefung.tippen_inbox, tippen_pdf_ansicht: pruefung.tippen_pdf_ansicht, download_kopf: pruefung.download_kopf, vorbereiten: pruefung.vorbereiten }, null, 1));
for (const m of pruefung.messung_aktionsleiste) console.log(`${m.breite} ${m.teilen ? 'teilen       ' : 'herunterladen'} ${m.datei.slice(0, 18).padEnd(18)} innen_rechts=${m.innen_rechts} knöpfe=${m.knoepfe.map((k) => `[${k.links}–${k.rechts} ${k.w}x${k.h}]`).join(' ')} überstand=${m.ueberstand} seitenbreite=${m.seite_breit}/${m.fenster}`);
await browser.close();
await s.stopp();
