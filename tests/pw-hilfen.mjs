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
import { spawnSync } from 'node:child_process';
import { erstelleApp } from '../server/http/server.mjs';
import { erzeugeEinladung } from '../server/auth/einladung.mjs';
import { REPO, aufraeumen, neuesHq, hilfsProzess, registerEintrag } from './hilfen.mjs';
import { baueHeim, testConfig, LOGIN } from './fixture.mjs';
import { neuesGeraet } from './passkey-geraet.mjs';

export const schlaf = (ms) => new Promise((r) => setTimeout(r, ms));
const frei = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const PW_DIR = path.resolve(process.env.PW_DIR || path.join(REPO, '.tmp/pw'));

/** Instanz mit Testdaten, angemeldet mit dem Software-Passkey der Tests. `kopf` muss der Browser mitschicken.
 *  `registerProjekte` ersetzt die Projektliste des Registers, `projekte` (3 | 5 | 8 | 10 | 15 | 20) und `namen` wählen die Testdaten (siehe baueHeim), `extra` ergänzt die Konfiguration (z. B. scan_sekunden).
 *  `register()` liest das Register im Wegwerf-Home, `schreibeRegister(projekte)` schreibt es neu, `scanne()` liest den Index sofort neu ein.
 *  Phase 2 (Belege, tests/phase2-belege.mjs):
 *  - `schreiben: true`: schreibende Instanz. Als „claude“ dient tests/daten/falscher-claude.mjs (<heim>/bin/claude, nie ein echter Lauf, F18;
 *    `boteModus(m)` setzt dessen Modus), die Hooks samt Deploy-Wache werden ins Test-HQ installiert (werkzeuge/installieren.cjs --hooks).
 *    Seit 0.4.1 weckt der Bote nur einen lebenden Chat aus dem Register: Für hq und jedes Projekt des Registers läuft dafür ein
 *    kleiner Hilfsprozess mit Eintrag unter <heim>/.claude/sessions (endet mit stopp()).
 *  - `heimVon`: eine zweite Instanz auf demselben Wegwerf-Home (eigener Zustand `zustandName`), z. B. die lesende mit `extra: { tailnet_url }`
 *    und – wie im Release – `ticket_schluessel_datei` auf die Schlüsseldatei der schreibenden Instanz.
 *  - `post(pfad, json)`: schreibende Anfrage wie der Browser (Sitzung, Origin); `geraet`: der Software-Passkey (für passkeyImBrowser).
 *  - `sprache: true` (Aufgabe 14, nur mit `schreiben`): Spracheingabe mit falschem ffmpeg und falschem Whisper (tests/daten/falsches-*.mjs
 *    unter <heim>/bin/sprache, nie ein echtes Modell); `spracheModus(m)` setzt dessen Modus (ok | leer | fehler | langsam | haengt). */
export async function starteInstanz(web, name = 'pw', { registerProjekte, projekte, namen, extra = {}, schreiben = false, sprache = false, heimVon = null, zustandName = name, boteZustellMs } = {}) {
  if (!fs.existsSync(path.join(web, 'index.html'))) throw new Error('Build fehlt: ' + web);
  const f = heimVon ? heimVon.f : baueHeim(name, { registerProjekte, projekte, namen });
  const port = await frei();
  const origin = `http://localhost:${port}`;
  const bin = path.join(f.heim, 'bin');
  const zustand = path.join(f.heim, '.local/share/agentic-os', zustandName);
  const sprachOrt = path.join(bin, 'sprache');
  const spracheBlock = sprache ? { sprache: { python: path.join(sprachOrt, 'python'), ffmpeg: path.join(sprachOrt, 'ffmpeg'), modell: 'small', woerter: [] } } : {};
  const schreibBlock = schreiben ? { schreiben: { aktiv: true, claude: path.join(bin, 'claude'), ...spracheBlock } } : {};
  if (sprache && !fs.existsSync(path.join(sprachOrt, 'python'))) {
    fs.mkdirSync(sprachOrt, { recursive: true });
    for (const [quelle, ziel] of [['falsches-whisper.mjs', 'python'], ['falsches-ffmpeg.mjs', 'ffmpeg']]) {
      const z = fs.readFileSync(path.join(REPO, 'tests/daten', quelle), 'utf8').split('\n'); z[0] = `#!${process.execPath}`;
      fs.writeFileSync(path.join(sprachOrt, ziel), z.join('\n'), { mode: 0o700 });
    }
    fs.writeFileSync(path.join(sprachOrt, 'modus.txt'), 'ok');
  }
  const chatProzesse = [];
  if (schreiben && !heimVon) { // eine zweite Instanz im selben Home nutzt Bote-Attrappe und Hooks der ersten (cockpit-dienst.json zeigt auf deren Zustand)
    const reg = JSON.parse(fs.readFileSync(path.join(f.heim, 'hq/cockpit/projekte.json'), 'utf8'));
    for (const slug of ['hq', ...reg.projekte.map((p) => p.slug).filter((x) => typeof x === 'string')]) {
      const h = hilfsProzess({ tmux: `rc-${slug}`, zwischen: 2 }); chatProzesse.push(h); // Chat unter „tmux -L rc-<slug>“ (Herkunft)
      registerEintrag(f.heim, { ...h, slug, name: `${slug}-chat`, cwd: slug === 'hq' ? path.join(f.heim, 'hq') : f.heim });
    }
    fs.mkdirSync(bin, { recursive: true });
    const quelle = fs.readFileSync(path.join(REPO, 'tests/daten/falscher-claude.mjs'), 'utf8').split('\n');
    quelle[0] = `#!${process.execPath}`;
    fs.writeFileSync(path.join(bin, 'claude'), quelle.join('\n'), { mode: 0o700 });
    fs.copyFileSync(path.join(REPO, 'tests/daten/listagents-beispiel.txt'), path.join(bin, 'listagents-beispiel.txt'));
    fs.writeFileSync(path.join(bin, 'modus.txt'), 'ok');
    // Werkzeug, Hooks und cockpit-dienst.json ins Test-HQ (wie der Release-Schritt 2, nur im Wegwerf-Home)
    const r = spawnSync(process.execPath, [path.join(REPO, 'werkzeuge/installieren.cjs'), '--hq', path.join(f.heim, 'hq'), '--hooks', '--dienst-zustand', zustand],
      { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: f.heim } });
    if (r.status !== 0) throw new Error('Installation ins Test-HQ fehlgeschlagen: ' + r.stderr);
  }
  const config = testConfig(f.heim, null, { port, web, zustand, auth: { rp_id: 'localhost', origin, tailscale_pruefen: true, tailscale_logins: [LOGIN], tailscale_proxy_uid: 'aus' }, ...schreibBlock, ...extra });
  const app = erstelleApp(config, { still: true, ...(boteZustellMs ? { boteZustellMs } : {}) });
  await app.lausche(port);
  app.zustand.schreibe('besuch', { aktuell: new Date(Date.now() - 36 * 3600000).toISOString(), davor: null }); // damit es „Neues seit dem letzten Besuch“ gibt
  const hole = async (pfad, json, extraKopf = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}${pfad}`, { method: 'POST', headers: { 'tailscale-user-login': LOGIN, 'content-type': 'application/json', origin, ...extraKopf }, body: JSON.stringify(json) });
    return { status: r.status, kopf: r.headers, json: await r.json().catch(() => null) };
  };
  /** Neues Software-Gerät über eine Einladung anlegen; liefert Gerät und Sitzungs-Cookie */
  const neuesGeraetMitSitzung = async (name) => {
    const g = neuesGeraet({ rpId: 'localhost', origin });
    const einladung = erzeugeEinladung(app.zustand).token;
    const o = await hole('/auth/registrierung/optionen', { einladung });
    const r = await hole('/auth/registrierung/pruefen', { einladung, vorgang: o.json.vorgang, antwort: g.registriere(o.json.optionen), name });
    if (r.status !== 200) throw new Error('Anmeldung für die Browser-Prüfung fehlgeschlagen: ' + r.status);
    return { g, cookie: r.kopf.get('set-cookie').split(';')[0] };
  };
  const { g: geraet, cookie: c0 } = await neuesGeraetMitSitzung('Browser-Prüfung');
  let cookie = c0;
  const kopf = { Cookie: cookie, 'Tailscale-User-Login': LOGIN };
  // Eigenes Gerät für den virtuellen Authentifikator des Browsers (sein Zähler steigt dort; das Software-Gerät bleibt bei 0)
  const browserGeraet = schreiben ? (await neuesGeraetMitSitzung('Browser-Passkey')).g : null;
  /** Neue Sitzung (Häufigkeit: 20 Schreibanfragen je Minute und Sitzung): Anmeldung mit dem Software-Passkey, neues Cookie für `kopf` und
   *  `post`. Kein neues Gerät je Sitzung: Die Liste allowCredentials bliebe sonst nicht klein wie am echten Gerät. */
  const neueSitzung = async () => {
    const o = await hole('/auth/anmeldung/optionen', {});
    const a = await hole('/auth/anmeldung/pruefen', { vorgang: o.json.vorgang, antwort: geraet.melde(o.json.optionen) });
    if (a.status !== 200) throw new Error('Neue Sitzung fehlgeschlagen: ' + a.status);
    cookie = a.kopf.get('set-cookie').split(';')[0]; kopf.Cookie = cookie;
  };
  /** Zähler eines Passkeys laut Server (für den virtuellen Authentifikator: er muss darüber weiterzählen) */
  const zaehler = (id) => (app.zustand.lies('passkeys', { schluessel: [] }).schluessel.find((x) => x.id === id) || {}).zaehler || 0;
  const schreibeRegister = (projekte) => neuesHq(f.heim, { projekte });
  const register = () => JSON.parse(fs.readFileSync(path.join(f.heim, 'hq/cockpit/projekte.json'), 'utf8'));
  const scanne = () => app.index.scanne();
  const post = (pfad, json) => hole(pfad, json, { cookie });
  const boteModus = (m) => fs.writeFileSync(path.join(bin, 'modus.txt'), m);
  const spracheModus = (m) => fs.writeFileSync(path.join(sprachOrt, 'modus.txt'), m);
  return {
    origin, kopf, register, schreibeRegister, scanne, post, geraet, browserGeraet, zaehler, neueSitzung, config, f, heim: f.heim, ids: f.ids, boteModus, spracheModus,
    stopp: async () => { await app.schliesse(); for (const p of chatProzesse) p.beende(); if (!heimVon) aufraeumen(f.heim); },
  };
}

/** Legt im Prüf-Browser einen virtuellen Authentifikator (CDP WebAuthn, mit Nutzerprüfung) mit dem Browser-Passkey der Instanz `s` an
 *  (Zähler ab dem Stand des Servers, damit jede Unterschrift höher zählt).
 *  `automatisch: false` lässt den Systemdialog offen (Zustand „Face ID läuft“), `geprueft: false` lässt die Nutzerprüfung scheitern
 *  (Abbruch). Liefert { cdp, id, setze({ automatisch, geprueft }) }. */
export async function passkeyImBrowser(page, s, { automatisch = true, geprueft = true } = {}) {
  const geraet = s.browserGeraet;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable', { enableUI: false });
  const { authenticatorId: id } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: geprueft, automaticPresenceSimulation: automatisch } });
  await cdp.send('WebAuthn.addCredential', { authenticatorId: id, credential: {
    credentialId: Buffer.from(geraet.id, 'base64url').toString('base64'), isResidentCredential: false, rpId: geraet.rpId, privateKey: geraet.pkcs8, signCount: s.zaehler(geraet.id) } });
  const setze = async ({ automatisch: a, geprueft: g } = {}) => {
    if (g !== undefined) await cdp.send('WebAuthn.setUserVerified', { authenticatorId: id, isUserVerified: g });
    if (a !== undefined) await cdp.send('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId: id, enabled: a });
  };
  return { cdp, id, setze };
}

/** Browser starten: 'chromium' (Software-WebGL, wie die Belege) oder 'webkit'. `mikrofon: true` (nur Chromium): Ersatz-Mikrofon
 *  (Piepton) ohne Abfrage – für die Belege der Spracheingabe. */
export async function starteBrowser(art = 'chromium', { mikrofon = false } = {}) {
  let pw;
  process.env.PLAYWRIGHT_BROWSERS_PATH ||= path.join(PW_DIR, 'browsers'); // muss vor dem Laden von Playwright stehen
  try { pw = createRequire(path.join(PW_DIR, 'package.json'))('playwright'); }
  catch { throw new Error(`Playwright fehlt unter ${PW_DIR} (PW_DIR setzen oder dort installieren, siehe Kopf von tests/pw-hilfen.mjs)`); }
  if (art === 'webkit') return pw.webkit.launch();
  return pw.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-compositing', '--force-color-profile=srgb', '--hide-scrollbars', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    ...(mikrofon ? ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] : [])] });
}

/** Seite in Gerätegröße (Handy: Touch, grober Zeiger). Die Kopfzeilen der Anmeldung gehen bei jeder Anfrage mit. `ruhig`: reduzierte Bewegung (Orbit bleibt 2D).
 *  `ua`: eigene Kennung des Browsers (Belege: iPhone, damit die Karte „Face ID“ sagt). */
export async function oeffne(browser, s, { width, height, dpr = 2, mobile = width < 900, hell = false, pfad = '/', ruhig = false, ua } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr, ...(ua ? { userAgent: ua } : {}), isMobile: mobile && browser.browserType().name() !== 'firefox', hasTouch: mobile, colorScheme: hell ? 'light' : 'dark', reducedMotion: ruhig ? 'reduce' : 'no-preference', extraHTTPHeaders: s.kopf });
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
