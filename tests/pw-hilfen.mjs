// Gemeinsamer Unterbau für Prüfungen im echten Browser (Playwright): eine angemeldete Instanz mit den Testdaten aus tests/fixture.mjs
// und eine Seite in Handy- oder Desktop-Größe. Wie tests/orbit-belege.mjs: Die Instanz hört nur auf 127.0.0.1, auf einem freien Port,
// mit einem Wegwerf-Home unter .tmp/, und endet mit dem aufrufenden Skript.
//
// Playwright gehört nicht zu den Paketen des Projekts. Es wird aus PW_DIR geladen (Standard: .tmp/pw, dort einmalig
// „npm i playwright && PLAYWRIGHT_BROWSERS_PATH=$PWD/browsers npx playwright install chromium webkit“). Fehlt es, endet das Skript mit Hinweis.
// WebKit braucht zusätzlich Systembibliotheken (GTK 4 u. a.); fehlen sie, meldet starteBrowser das als eigenen Fehler.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { erstelleApp } from '../server/http/server.mjs';
import { erzeugeEinladung } from '../server/auth/einladung.mjs';
import { REPO, aufraeumen, neuesHq } from './hilfen.mjs';
import { baueHeim, testConfig, LOGIN } from './fixture.mjs';
import { neuesGeraet } from './passkey-geraet.mjs';

export const schlaf = (ms) => new Promise((r) => setTimeout(r, ms));
const frei = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const PW_DIR = path.resolve(process.env.PW_DIR || path.join(REPO, '.tmp/pw'));

/** Instanz mit Testdaten, angemeldet mit dem Software-Passkey der Tests. `kopf` muss der Browser mitschicken.
 *  `registerProjekte` ersetzt die Projektliste des Registers, `projekte` (3 | 5 | 8 | 10 | 15 | 20) und `namen` wählen die Testdaten (siehe baueHeim), `extra` ergänzt die Konfiguration (z. B. scan_sekunden).
 *  `register()` liest das Register im Wegwerf-Home, `schreibeRegister(projekte)` schreibt es neu, `scanne()` liest den Index sofort neu ein. */
export async function starteInstanz(web, name = 'pw', { registerProjekte, projekte, namen, extra = {} } = {}) {
  if (!fs.existsSync(path.join(web, 'index.html'))) throw new Error('Build fehlt: ' + web);
  const f = baueHeim(name, { registerProjekte, projekte, namen });
  const port = await frei();
  const origin = `http://localhost:${port}`;
  const config = testConfig(f.heim, null, { port, web, auth: { rp_id: 'localhost', origin, tailscale_pruefen: true, tailscale_logins: [LOGIN], tailscale_proxy_uid: 'aus' }, ...extra });
  const app = erstelleApp(config, { still: true });
  await app.lausche(port);
  app.zustand.schreibe('besuch', { aktuell: new Date(Date.now() - 36 * 3600000).toISOString(), davor: null }); // damit es „Neues seit dem letzten Besuch“ gibt
  const hole = async (pfad, json) => {
    const r = await fetch(`http://127.0.0.1:${port}${pfad}`, { method: 'POST', headers: { 'tailscale-user-login': LOGIN, 'content-type': 'application/json', origin }, body: JSON.stringify(json) });
    return { status: r.status, kopf: r.headers, json: await r.json().catch(() => null) };
  };
  const geraet = neuesGeraet({ rpId: 'localhost', origin });
  const einladung = erzeugeEinladung(app.zustand).token;
  const o = await hole('/auth/registrierung/optionen', { einladung });
  const r = await hole('/auth/registrierung/pruefen', { einladung, vorgang: o.json.vorgang, antwort: geraet.registriere(o.json.optionen), name: 'Browser-Prüfung' });
  if (r.status !== 200) throw new Error('Anmeldung für die Browser-Prüfung fehlgeschlagen: ' + r.status);
  const kopf = { Cookie: r.kopf.get('set-cookie').split(';')[0], 'Tailscale-User-Login': LOGIN };
  const schreibeRegister = (projekte) => neuesHq(f.heim, { projekte });
  const register = () => JSON.parse(fs.readFileSync(path.join(f.heim, 'hq/cockpit/projekte.json'), 'utf8'));
  const scanne = () => app.index.scanne();
  return { origin, kopf, register, schreibeRegister, scanne, stopp: async () => { await app.schliesse(); aufraeumen(f.heim); } };
}

/** Browser starten: 'chromium' (Software-WebGL, wie die Belege) oder 'webkit'. */
export async function starteBrowser(art = 'chromium') {
  let pw;
  process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(PW_DIR, 'browsers'); // muss vor dem Laden von Playwright stehen
  try { pw = createRequire(path.join(PW_DIR, 'package.json'))('playwright'); }
  catch { throw new Error(`Playwright fehlt unter ${PW_DIR} (PW_DIR setzen oder dort installieren, siehe Kopf von tests/pw-hilfen.mjs)`); }
  if (art === 'webkit') return pw.webkit.launch();
  return pw.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-compositing', '--force-color-profile=srgb', '--hide-scrollbars', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
}

/** Seite in Gerätegröße (Handy: Touch, grober Zeiger). Die Kopfzeilen der Anmeldung gehen bei jeder Anfrage mit. `ruhig`: reduzierte Bewegung (Orbit bleibt 2D). */
export async function oeffne(browser, s, { width, height, dpr = 2, mobile = width < 900, hell = false, pfad = '/', ruhig = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr, isMobile: mobile && browser.browserType().name() !== 'firefox', hasTouch: mobile, colorScheme: hell ? 'light' : 'dark', reducedMotion: ruhig ? 'reduce' : 'no-preference', extraHTTPHeaders: s.kopf });
  const page = await ctx.newPage();
  const konsole = [];
  page.on('pageerror', (e) => konsole.push('Ausnahme: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') konsole.push('error: ' + m.text()); });
  await page.goto(s.origin + pfad, { waitUntil: 'load' });
  return { page, ctx, konsole };
}

/** 3D einschalten und warten, bis die Szene steht. Ohne Grafikkarte bleibt die Automatik bei 2D; dann schaltet das Skript von Hand um. */
export async function dreiD(page, ms = 240000) {
  await page.waitForFunction(() => !!document.querySelector('.o3slot.is-ready') || !!document.querySelector('.o3note__b'), null, { timeout: 60000 });
  if (!(await page.evaluate(() => !!document.querySelector('.o3slot.is-ready')))) await page.evaluate(() => document.querySelector('.o3note__b').click());
  await page.waitForFunction(() => !!document.querySelector('.o3slot.is-ready') && !!window.__orbit, null, { timeout: ms });
}

/** Szene nach fester Uhr rechnen (Prüf-Build): Schleife anhalten, `ms` in Schritten weiterrechnen und zeichnen. */
export const fest = (page, ms, schritt = 100) => page.evaluate(([m, s]) => { const o = window.__orbit; o.takt(true); for (let t = 0; t < m; t += s) o.advance(s); }, [ms, schritt]);
