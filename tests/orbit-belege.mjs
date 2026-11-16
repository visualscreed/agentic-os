#!/usr/bin/env node
// Belege für den Orbit: Screenshots (390, 1024, 1440) und Lighthouse (mobil) der gebauten Oberfläche mit den Testdaten aus tests/fixture.mjs.
// Wie tests/vorschau.mjs: Die Instanz hört nur auf 127.0.0.1, auf einem freien Port, mit einem Wegwerf-Home unter .tmp/, und endet mit
// diesem Skript. Angemeldet wird mit dem Software-Passkey der Tests; der Browser bekommt Sitzung und Tailscale-Kopfzeile mitgeschickt.
//
// Aufruf:  CHROME_PATH=/pfad/zu/chrome node tests/orbit-belege.mjs [--bilder <ordner>] [--breiten 390,1024,1440] [--web3d <dist>] [--lighthouse <läufe>] [--aus <ordner>] [--web <dist>] [--name <kürzel>]
//   --bilder      Screenshots in diesen Ordner (z. B. docs/belege/orbit)
//   --web3d       Belege-Build mit Prüfschalter für die 3D-Bilder (ORBIT_PRUEF=1 npm --prefix web run build → .tmp/dist-pruef):
//                 Stufe wie am Gerät, Automatik aus, Kamerafahrten nach fester Uhr eingeschwungen. Ohne --web3d kommen auch die
//                 3D-Bilder aus dem ausgelieferten Build; dort schaltet die Automatik ohne Grafikkarte bald auf 2D zurück.
//   --pause       zählt gerechnete Bilder der Szene am Handy: Bühne sichtbar, Blatt ganz darüber, wieder sichtbar (braucht --web3d)
//   --lighthouse  Anzahl Läufe je Seite (Heute in Automatik, Inbox, Inbox-Detail einer offenen Frage); Rohdaten nach --aus (Standard .tmp/orbit-messung),
//                 Tabelle auf die Konsole. Gemessen wird eine schreibende Instanz (Phase 2: Antwortfeld, „⊕“); --seiten heute-auto,inbox,inbox-detail wählt aus.
//                 --bench-min <n>: Läufe mit geringerer Rechenleistung (benchmarkIndex) gelten als gestört. Gemessen wird die dunkle Fassung (--hell: die helle); „angemeldet“ und „himmel“ in der Tabelle belegen, was geladen wurde.
//                 --last-max <n>: vor jedem Lauf warten, bis die Last des Rechners (1-Minuten-Mittel aus /proc/loadavg) unter n liegt
//                 (höchstens --last-warten Minuten, Standard 20); die Last vor und nach jedem Lauf steht im Ergebnis. Ein Lauf zählt dann nur,
//                 wenn die Last auch nach dem Lauf unter n liegt; sonst gilt er als gestört und wird wiederholt bzw. verworfen.
//   --d1i         Belege zur Abnahme D1i in diesen Ordner (z. B. docs/belege/orbit-d1i): Bilder 390, 1024, 1440 in beiden Stimmungen
//                 (2D, 3D, Fokus, Ablage, Suche; Fallback-Bilder sparsam: ohne Transparenz bei 390 und 1440, ohne backdrop-filter bei 390),
//                 dazu Messwerte bei jeder Breite: Kontrast je Ansicht, Zahl am Kern, Himmelsfarbe unten, Zahl der Flächen mit
//                 backdrop-filter, Farben der 2D-Scheiben, Fallback. Braucht --web3d. --ohne-bf <dist>: Kopie des Builds, in der die
//                 @supports-Regel „ohne backdrop-filter“ immer greift (Gegenprobe für Browser ohne backdrop-filter).
//   --d1j         Belege zur Abnahme D1j in diesen Ordner (z. B. docs/belege/hq-mitte), braucht --web3d: je Breite 390, 1024, 1440 und Stimmung
//                 Übersicht, Fokus, HQ, Leiste, Pausiert, 2D, 2D-Blatt (Handy dazu fokus-ablage) mit Kontrast, Unschärfe und Zeichen-Kontrast (H3),
//                 danach H3 an Platz 4 (gedämpft + Fokus, Smaragd, Dunkel; --ohne-h3 lässt das aus). --register <datei>: Namen der fünf Projekte
//                 (liest nur name, status, farbe, zeichen der ersten 5 Einträge). --projekte 20: nur Übersicht mit 20 Projekten und die
//                 Überdeckungen der Etiketten am Desktop. --stufe (Standard mittel), --breiten und --stimmung wie bei --d1i.
//   --d1j-zaehlen Unschärfe (Übersicht, HQ, Suche) und Überdeckungen der Etiketten bei 5, 10, 15, 20 Projekten (--mengen), 390/1024/1440 (375 mit --breiten),
//                 Dunkel; schreibt zaehlung.json in den Ordner. Braucht --web3d.
//   --web         anderer Build (z. B. der Stand vor dem Orbit, zum Vergleich)
// Der Browser läuft ohne Grafikkarte (Software-WebGL). Die Automatik erkennt das und bleibt bei 2D; für die 3D-Bilder schaltet das Skript
// „3D trotzdem einschalten“ in der Oberfläche. Bildraten aus diesem Lauf sagen nichts über echte Geräte.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { erstelleApp } from '../server/http/server.mjs';
import { erzeugeEinladung } from '../server/auth/einladung.mjs';
import { REPO, aufraeumen } from './hilfen.mjs';
import { baueHeim, testConfig, LOGIN } from './fixture.mjs';
import { neuesGeraet } from './passkey-geraet.mjs';

const arg = (name, std) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : std; };
const CHROME = process.env.CHROME_PATH;
if (!CHROME || !fs.existsSync(CHROME)) { console.error('CHROME_PATH fehlt oder zeigt auf keine Datei (Chromium wird für Bilder und Lighthouse gebraucht).'); process.exit(2); }
const TMP = path.join(REPO, '.tmp');
const WEB = path.resolve(arg('web', path.join(REPO, 'web/dist')));
const BILDER = arg('bilder', null);
const WEB3D = arg('web3d', null) ? path.resolve(arg('web3d', '')) : null;
const LAEUFE = Number(arg('lighthouse', 0));
const AUS = path.resolve(arg('aus', path.join(TMP, 'orbit-messung')));
const NAME = arg('name', 'orbit');
const PAUSE = process.argv.includes('--pause'); // prüft im Belege-Build (--web3d), dass die Szene steht, solange das Blatt die Bühne am Handy ganz verdeckt
const BENCH_MIN = Number(arg('bench-min', 0)); // Untergrenze der Rechenleistung je Lauf (siehe Lighthouse-Abschnitt)
const SEITEN = arg('seiten', '').split(',').filter(Boolean); // z. B. --seiten heute-auto
const HELL_LH = process.argv.includes('--hell'); // Lighthouse misst sonst die dunkle (freigegebene) Fassung
const D1I = arg('d1i', null);
const D1J = arg('d1j', null);
const MENGE = Number(arg('projekte', 5)); // --d1j: 5 (Übersicht, Fokus, HQ, Leiste, Pausiert, 2D) oder 20 (Übersicht, Überdeckungen am Desktop)
/** --register <datei>: nur name, status, farbe, zeichen der ersten 5 Einträge (read-only), als Namen der Testdaten. Belege im Repo nur mit Testnamen
 *  (Entscheidung Tristan 14.11.2026): Dateien unter ~/hq/ und das echte Register (projekte.json außerhalb von tests/) werden abgelehnt. */
const REGISTER = arg('register', null);
if (REGISTER) {
  const echt = fs.realpathSync(path.resolve(REGISTER)); const hq = path.join(process.env.HOME || '/nonexistent', 'hq') + path.sep;
  if (echt.startsWith(hq) || (path.basename(echt) === 'projekte.json' && !echt.startsWith(path.join(REPO, 'tests') + path.sep))) {
    console.error(`--register ${REGISTER}: abgelehnt. Belege im Repo zeigen nur Testnamen; das echte Register (~/hq/…) darf hier nicht gelesen werden. Nimm tests/belege-namen.json.`); process.exit(2);
  }
}
const NAMEN = REGISTER ? JSON.parse(fs.readFileSync(arg('register', ''), 'utf8')).projekte.slice(0, 5).map(({ name, status, farbe, zeichen }) => ({ name, status, farbe, zeichen })) : null;
const OHNE_BF = arg('ohne-bf', null) ? path.resolve(arg('ohne-bf', '')) : null;
const LAST_MAX = Number(arg('last-max', 0)); // 0 = Last nicht prüfen
const LAST_WARTEN = Number(arg('last-warten', 20)) * 60000;
/** Last des Rechners: 1-Minuten-Mittel der lauffähigen Prozesse (wie „uptime“) */
const last = () => Number(fs.readFileSync('/proc/loadavg', 'utf8').split(' ')[0]);
const schlaf = (ms) => new Promise((r) => setTimeout(r, ms));
const frei = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const FLAGS = ['--headless=new', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-compositing'];

// ---------- Instanz mit Testdaten, angemeldet ----------
async function starte(web = WEB, testdaten = {}, { schreiben = false } = {}) {
  if (!fs.existsSync(path.join(web, 'index.html'))) throw new Error('Build fehlt: ' + web);
  const f = baueHeim('orbit-belege', testdaten);
  const port = await frei();
  const origin = `http://localhost:${port}`;
  // schreiben: Phase-2-Stand (Antwortfeld, „⊕“, Ticket-Knöpfe). Der claude-Pfad wird nie aufgerufen: Lighthouse sendet nichts, also startet kein Bote.
  const config = testConfig(f.heim, null, { port, web, auth: { rp_id: 'localhost', origin, tailscale_pruefen: true, tailscale_logins: [LOGIN], tailscale_proxy_uid: 'aus' }, ...(schreiben ? { schreiben: { aktiv: true, claude: process.execPath } } : {}) });
  const app = erstelleApp(config, { still: true });
  await app.lausche(port);
  // Letzter Besuch vor anderthalb Tagen: damit es im Orbit „Neues seit dem letzten Besuch“ gibt
  app.zustand.schreibe('besuch', { aktuell: new Date(Date.now() - 36 * 3600000).toISOString(), davor: null });
  const basis = `http://127.0.0.1:${port}`;
  const hole = async (pfad, json) => {
    const r = await fetch(basis + pfad, { method: 'POST', headers: { 'tailscale-user-login': LOGIN, 'content-type': 'application/json', origin }, body: JSON.stringify(json) });
    return { status: r.status, kopf: r.headers, json: await r.json().catch(() => null) };
  };
  const geraet = neuesGeraet({ rpId: 'localhost', origin });
  const einladung = erzeugeEinladung(app.zustand).token;
  const o = await hole('/auth/registrierung/optionen', { einladung });
  const r = await hole('/auth/registrierung/pruefen', { einladung, vorgang: o.json.vorgang, antwort: geraet.registriere(o.json.optionen), name: 'Belege' });
  if (r.status !== 200) throw new Error('Anmeldung für die Belege fehlgeschlagen: ' + r.status);
  const kopf = { Cookie: r.kopf.get('set-cookie').split(';')[0], 'Tailscale-User-Login': LOGIN };
  return { origin, kopf, ids: f.ids, stopp: async () => { await app.schliesse(); aufraeumen(f.heim); } };
}

// ---------- Kleiner Zugang zum Browser über das Entwickler-Protokoll (ohne Pakete) ----------
async function browser({ width, height, dpr = 1, mobile = false, scheme = 'dark', reduced = false, kopf }) {
  const medien = (x = {}) => [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }, ...(x.transparenz ? [{ name: 'prefers-reduced-transparency', value: 'reduce' }] : [])];
  fs.mkdirSync(TMP, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP, 'chrom-'));
  const port = await frei();
  const proc = spawn(CHROME, [...FLAGS, `--remote-debugging-port=${port}`, `--user-data-dir=${dir}`, '--hide-scrollbars', '--mute-audio', '--force-color-profile=srgb', '--no-first-run', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', `--window-size=${width},${height}`, 'about:blank'], { stdio: 'ignore' });
  let liste = [];
  for (let i = 0; i < 80; i++) { try { liste = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (liste.some((t) => t.type === 'page')) break; } catch { /* startet noch */ } await schlaf(250); }
  const ziel = liste.find((t) => t.type === 'page'); if (!ziel) { proc.kill('SIGKILL'); throw new Error('Chromium startet nicht'); }
  const ws = new WebSocket(ziel.webSocketDebuggerUrl);
  await new Promise((ok, nein) => { ws.onopen = ok; ws.onerror = nein; });
  let id = 0; const offen = new Map(); const konsole = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && offen.has(d.id)) { const { ok, nein } = offen.get(d.id); offen.delete(d.id); if (d.error) nein(new Error(d.error.message)); else ok(d.result); }
    else if (d.method === 'Runtime.exceptionThrown') konsole.push('Ausnahme: ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
    else if (d.method === 'Log.entryAdded' && ['error', 'warning'].includes(d.params.entry.level)) konsole.push(`${d.params.entry.level}: ${d.params.entry.text}`);
  };
  const send = (method, params = {}) => new Promise((ok, nein) => { const i = ++id; offen.set(i, { ok, nein }); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable');
  await send('Network.setExtraHTTPHeaders', { headers: kopf });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile });
  if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await send('Emulation.setEmulatedMedia', { features: medien() });
  const b = {
    konsole, dpr,
    /** Einstellung des Geräts „Transparenz reduzieren“ ein- oder ausschalten (prefers-reduced-transparency) */
    async transparenzReduziert(an) { await send('Emulation.setEmulatedMedia', { features: medien({ transparenz: an }) }); },
    async bildDaten() { const r = await send('Page.captureScreenshot', { format: 'png' }); return Buffer.from(r.data, 'base64'); },
    async gehe(url, warte = 1200) { await send('Page.navigate', { url }); await schlaf(warte); },
    async js(ausdruck) { const r = await send('Runtime.evaluate', { expression: ausdruck, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; },
    async bis(ausdruck, ms = 30000, was = ausdruck) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await b.js(ausdruck)) return Date.now() - t0; await schlaf(250); } throw new Error('Zeit abgelaufen: ' + was); },
    async bild(datei) { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.mkdirSync(path.dirname(datei), { recursive: true }); fs.writeFileSync(datei, Buffer.from(r.data, 'base64')); console.log('  Bild', path.relative(REPO, datei)); },
    async taste(key, mod = 0) { const code = key.length === 1 ? 'Key' + key.toUpperCase() : key; const vk = key.length === 1 ? key.toUpperCase().charCodeAt(0) : ({ Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, ArrowRight: 39, ArrowLeft: 37 })[key] || 0; const k = { key, code, windowsVirtualKeyCode: vk, modifiers: mod }; await send('Input.dispatchKeyEvent', { type: 'keyDown', ...k, ...(key.length === 1 && !mod ? { text: key } : {}) }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...k }); },
    async tippe(text) { for (const z of text) { await send('Input.dispatchKeyEvent', { type: 'keyDown', text: z, key: z }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: z }); await schlaf(60); } },
    async maus(x, y) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' }); },
    async ende() { try { ws.close(); } catch { /* egal */ } proc.kill('SIGKILL'); await schlaf(200); fs.rmSync(dir, { recursive: true, force: true }); },
  };
  return b;
}

// ---------- Bilder ----------
const klick = (b, sel) => b.js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return false; e.click(); return true; })()`);
/** Wartet, bis die Kamerafahrt steht: Lage des gewählten Etiketts ändert sich zwei Sekunden lang nicht mehr */
async function eingeschwungen(b, sel, ms = 90000) {
  const t0 = Date.now(); let alt = ''; let ruhigSeit = Date.now();
  while (Date.now() - t0 < ms) {
    const jetzt = await b.js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); return e ? e.style.transform : ''; })()`);
    if (jetzt !== alt) { alt = jetzt; ruhigSeit = Date.now(); } else if (jetzt && Date.now() - ruhigSeit > 2000) return Date.now() - t0;
    await schlaf(300);
  }
  return -1;
}
async function dreiD(b) {
  await b.bis(`!!document.querySelector('.o3note__b')`, 30000, 'Hinweis „Einfache 2D-Ansicht“');
  await klick(b, '.o3note__b');
  const ms = await b.bis(`!!document.querySelector('.o3slot.is-ready')`, 240000, '3D-Szene bereit');
  await b.bis(`!document.querySelector('.o3__hint')`, 12000, 'Hinweis ausgeblendet').catch(() => {});
  await schlaf(2500);
  return ms;
}
/** Nur im Belege-Build: Szene nach fester Uhr weiterrechnen (die Software-Grafik schafft die Fahrt nicht in Echtzeit). Danach steht die Schleife;
 *  so bleibt der Oberfläche Luft für Ebenen, Suche und Umschalter, und vor jedem Bild wird wieder gerechnet. */
// Schrittweite 100 ms: so groß wie der größte Zeitschritt der echten Schleife. Größere Schritte (der Entwurf nahm 150 ms) liegen über der
// Stabilitätsgrenze der Kamerafeder (ω = 6,2, ζ = 0,93); die Fahrt pendelt dann zwischen den Anschlägen und steht nie.
const fest = async (b, ms) => { await b.js('window.__orbit.takt(true)'); for (let t = 0; t < ms; t += 100) await b.js('window.__orbit.advance(100)'); };
const rechtecke = `(() => { const r = (e) => { const q = e.getBoundingClientRect(); return [Math.round(q.left), Math.round(q.top), Math.round(q.right), Math.round(q.bottom)]; }; const f = document.querySelector('.fokus'); return { liste: f ? r(f) : null, zeilen: document.querySelectorAll('.frow').length, neu: document.querySelectorAll('.frow.is-neu').length, mini: !!document.querySelector('.omini'), etiketten: [...document.querySelectorAll('.o3tag')].map((e) => { const t = /translate3d\\(([-\\d.]+)px, ([-\\d.]+)px/.exec(e.style.transform) || [0, 0, 0]; const o = document.querySelector('.o3').getBoundingClientRect(); return { id: e.dataset.id, fokus: e.classList.contains('is-on'), r: r(e.querySelector('.o3tag__pill')), mitte: [Math.round(Number(t[1]) + o.left), Math.round(Number(t[2]) + o.top)], radius: Math.round(Number(e.dataset.r || 0)) }; }), breite: innerWidth, hoehe: innerHeight }; })()`;
/** Desktop: Rechteck je Agent = Körper (Kreis aus Mitte und Radius der Szene) plus Etikett. Das Etikett des Agenten im Fokus ist ausgeblendet (sein Name steht in der Liste). */
const kasten = (e) => { const k = [e.mitte[0] - e.radius, e.mitte[1] - e.radius, e.mitte[0] + e.radius, e.mitte[1] + e.radius]; return e.fokus ? k : [Math.min(k[0], e.r[0]), Math.min(k[1], e.r[1]), Math.max(k[2], e.r[2]), Math.max(k[3], e.r[3])]; };
/** Stehen alle Agenten samt Etikett vollständig im Bild und links von der Liste? */
const innen = (m) => !!m.liste && m.etiketten.length > 0 && m.etiketten.map(kasten).every((k) => k[0] >= 0 && k[1] >= 0 && k[3] <= m.hoehe && k[2] <= m.liste[0]);
const abstand = (m) => (m.liste ? m.liste[0] - Math.max(...m.etiketten.map((e) => kasten(e)[2])) : null);

async function bilder(s, s3, ordner) {
  const out = path.resolve(ordner); const werte = {}; const pruef = s3 !== s;
  const nur = arg('breiten', '').split(',').filter(Boolean).map(Number); // z. B. --breiten 1440: nur diese Breite neu aufnehmen
  for (const [w, h, dpr, fokusId] of [[390, 844, 2, 'designer'], [1024, 768, 1, 'coder'], [1440, 900, 1, 'designer']]) {
    if (nur.length && !nur.includes(w)) continue;
    const mobile = w < 900;
    console.log(`Breite ${w}`);
    // 1) Automatik (ausgelieferter Build): ohne Grafikkarte bleibt es bei 2D
    let b = await browser({ width: w, height: h, dpr, mobile, kopf: s.kopf });
    await b.gehe(s.origin + '/', 800);
    await b.bis(`!!document.querySelector('.stage .orb')`, 20000, '2D-Bühne');
    await b.bis(`!!document.querySelector('.o3note')`, 20000, 'Entscheidung der Automatik');
    await schlaf(1500);
    werte[`${w}_automatik`] = { hinweis: await b.js(`document.querySelector('.o3note')?.textContent || ''`), chunk_3d_geladen: await b.js(`performance.getEntriesByType('resource').some((e) => /Orbit3D/.test(e.name))`) };
    await b.bild(`${out}/${w}_heute-2d.png`);
    await klick(b, '.orb[data-id="designer"]'); await b.bis(`!!document.querySelector('.sheet.is-open')`, 8000, 'Blatt des Agenten'); await schlaf(900);
    await b.bild(`${out}/${w}_heute-2d-agent.png`);
    if (w === 390) { await klick(b, '.sheet__close'); await schlaf(600); await b.js('window.scrollTo(0, 640)'); await schlaf(1200); await b.bild(`${out}/${w}_heute-blatt.png`); }
    if (b.konsole.length) werte[`${w}_konsole_2d`] = b.konsole.slice(0, 5);
    await b.ende();

    // 2) Bewegung reduziert: 3D wird gar nicht geladen, nichts bewegt sich
    if (w === 390) {
      b = await browser({ width: w, height: h, dpr, mobile, reduced: true, kopf: s.kopf });
      await b.gehe(s.origin + '/', 800); await b.bis(`!!document.querySelector('.o3note')`, 20000, 'Ruhefassung'); await schlaf(2500);
      werte.ruhefassung = { hinweis: await b.js(`document.querySelector('.o3note')?.textContent || ''`), chunk_3d_geladen: await b.js(`performance.getEntriesByType('resource').some((e) => /Orbit3D/.test(e.name))`), laufende_animationen: await b.js(`document.getAnimations().filter((a) => a.playState === 'running').length`) };
      await b.bild(`${out}/${w}_heute-ruhefassung.png`);
      await b.ende();
    }

    // 3) 3D (von Hand eingeschaltet, Software-Grafik): Übersicht, Fokus, am Desktop die Ebenen und die Suche
    b = await browser({ width: w, height: h, dpr, mobile, kopf: s3.kopf });
    try {
    await b.gehe(s3.origin + (pruef ? '/?adapt=0' : '/'), 800); // Stufe wie am Gerät (Handy: mittel, Desktop: hoch); nur die Automatik ist aus
    werte[`${w}_3d`] = { bereit_ms: await dreiD(b), stufe: await b.js(`document.querySelector('.o3')?.dataset.tier || ''`) };
    if (pruef) { await fest(b, 1500); }
    await b.bild(`${out}/${w}_heute-3d.png`);
    if (w === 1440) {
      for (const [taste, name] of [['t', 'team'], ['n', 'next'], ['o', 'orbit']]) { await b.maus(700, 300); await b.taste(taste); await schlaf(1800); await b.bild(`${out}/${w}_ebene-${name}.png`); await b.taste('Escape'); await schlaf(900); }
    }
    await klick(b, `.o3tag[data-id="${fokusId}"]`);
    await b.bis(`!!document.querySelector('.fokus')`, 10000, 'Fokus-Ebene');
    if (pruef) { await schlaf(700); await fest(b, 4500); } else await eingeschwungen(b, `.o3tag[data-id="${fokusId}"]`);
    await schlaf(600);
    // Steht die Fahrt? Maß ist die Fokus-Stärke der Szene (1 = angekommen); die Körper schweben danach weiter, das ist gewollt
    if (pruef) for (let i = 0; i < 3 && Math.abs((await b.js('window.__orbit.focusAmt()')) - 1) > 0.01; i++) await fest(b, 2000);
    const m = await b.js(rechtecke);
    werte[`${w}_fokus`] = { ...(pruef ? { fokus_staerke: Number((await b.js('window.__orbit.focusAmt()')).toFixed(3)) } : {}), agent: fokusId, zeilen: m.zeilen, davon_neu: m.neu, mini_karte: m.mini, liste: m.liste, ...(mobile ? {} : { alle_etiketten_im_bild_links_der_liste: innen(m), abstand_zur_liste_px: abstand(m), links_px: Math.min(...m.etiketten.map((e) => kasten(e)[0])) }), ...(pruef ? { anteil_agent: Number((await b.js('window.__orbit.focusShare()')).toFixed(3)) } : {}) };
    await b.bild(`${out}/${w}_heute-fokus.png`);
    if (pruef && w === 1440) {
      // Fokus auf jeden Agenten: kein Nachbar abgeschnitten (Pfeiltaste wechselt den Agenten)
      const reihe = [];
      for (let i = 0; i < 4; i++) { await b.taste('ArrowRight'); await schlaf(500); await fest(b, 4500); const q = await b.js(rechtecke); reihe.push({ agent: await b.js(`document.querySelector('.o3tag.is-on')?.dataset.id`), innen: innen(q), abstand_zur_liste_px: abstand(q), anteil: Number((await b.js('window.__orbit.focusShare()')).toFixed(3)) }); }
      werte[`${w}_fokus_alle_agenten`] = reihe;
    }
    await b.taste('Escape'); await schlaf(600);
    if (w === 1440 && pruef) {
      await fest(b, 3000); // zurück in die Übersicht
      // Suche: Treffer leuchten im Orbit auf; „Im Orbit zeigen“ fliegt zum Agenten und wählt das Objekt
      await b.taste('/'); await b.bis(`!!document.querySelector('.pal__in input')`, 20000, 'Suche offen'); await b.tippe('kalender');
      await b.bis(`document.querySelectorAll('.pal [role="option"]').length > 0`, 15000, 'Treffer der Suche'); await schlaf(800);
      await fest(b, 1200);
      await b.bild(`${out}/${w}_suche.png`);
      werte.suche = { treffer: await b.js(`document.querySelectorAll('.pal [role="option"]').length`), davon_im_orbit: await b.js(`document.querySelectorAll('.pal [role="option"] .hit__orbit, .pal [role="option"][data-orbit]').length`) };
      // Treffer aus der Gruppe „Artefakte“ wählen (ein Objekt im Orbit), dann Strg+Eingabe = im Orbit zeigen
      const gewaehlt = `(() => { const o = document.querySelector('.pal [role="option"][aria-selected="true"]'); return o ? { gruppe: o.closest('[role="group"]')?.querySelector('[cmdk-group-heading]')?.textContent || '', titel: o.querySelector('.hit__t')?.textContent || '' } : null; })()`;
      for (let i = 0; i < 12 && !/^Artefakte/.test((await b.js(gewaehlt))?.gruppe || ''); i++) { await b.taste('ArrowDown'); await schlaf(200); }
      werte.suche.gewaehlter_treffer = await b.js(gewaehlt);
      await b.taste('Enter', 2);
      await b.bis(`!!document.querySelector('.fokus')`, 8000, 'Im Orbit zeigen: Fokus');
      await fest(b, 3000);
      werte.suche.im_orbit = await b.js(`({ agent: document.querySelector('.fokus__name')?.textContent || null, gewaehlt: document.querySelector('.frow.is-sel .frow__t')?.textContent || null })`);
      await b.bild(`${out}/${w}_suche-im-orbit.png`);
      await b.taste('Escape'); await schlaf(300); await b.taste('Escape'); await schlaf(500); await fest(b, 3000);
      // Hell (Platzhalter D1g): ein Bild als Beleg, dass die Umschaltung über die Token-Schicht greift
      await klick(b, '.mood'); await schlaf(2500); await fest(b, 3000);
      werte.hell = { thema: await b.js(`document.documentElement.dataset.theme`), grund: await b.js(`getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()`) };
      await b.bild(`${out}/${w}_heute-3d-hell-platzhalter.png`);
    }
    } catch (err) { werte[`${w}_fehler_3d`] = String(err.message || err); console.error('  Fehler:', err.message || err); }
    if (b.konsole.length) werte[`${w}_konsole_3d`] = [...new Set(b.konsole)].slice(0, 3);
    await b.ende();
    fs.mkdirSync(AUS, { recursive: true }); fs.writeFileSync(path.join(AUS, `${NAME}-bilder.json`), JSON.stringify(werte, null, 2)); // Zwischenstand, falls der Lauf abbricht
  }
  return werte;
}

// ---------- Abnahme D1i: Messungen im Browser ----------
/** PNG lesen (8 Bit, RGB oder RGBA, ohne Interlacing: das Format der Chromium-Screenshots), ohne Pakete */
function pngLesen(buf) {
  let p = 8, w = 0, h = 0, typ = 0; const teile = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p); const name = buf.toString('latin1', p + 4, p + 8); const d = buf.subarray(p + 8, p + 8 + len);
    if (name === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); typ = d[9]; if (d[8] !== 8 || d[12] !== 0) throw new Error('PNG: nur 8 Bit ohne Interlacing'); }
    else if (name === 'IDAT') teile.push(d); else if (name === 'IEND') break;
    p += 12 + len;
  }
  const k = typ === 6 ? 4 : typ === 2 ? 3 : 0; if (!k) throw new Error('PNG: Farbtyp ' + typ);
  const roh = zlib.inflateSync(Buffer.concat(teile)); const zeile = w * k; const px = Buffer.alloc(w * h * k);
  for (let y = 0; y < h; y++) {
    const f = roh[y * (zeile + 1)], ein = y * (zeile + 1) + 1, aus = y * zeile;
    for (let x = 0; x < zeile; x++) {
      const a = x >= k ? px[aus + x - k] : 0, b = y ? px[aus - zeile + x] : 0, c = x >= k && y ? px[aus - zeile + x - k] : 0; let v = roh[ein + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[aus + x] = v & 255;
    }
  }
  return { w, h, k, px };
}
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const hellig = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
/** Textfarbe aus getComputedStyle: rgb()/rgba() (0 … 255) oder color(srgb …) (0 … 1) */
function farbeLesen(t) {
  const z = (t.match(/-?[\d.]+(?:e-?\d+)?%?/g) || []).map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : parseFloat(x)));
  if (/^color\(srgb/.test(t)) return { r: z[0] * 255, g: z[1] * 255, b: z[2] * 255, a: z[3] ?? 1 };
  return { r: z[0], g: z[1], b: z[2], a: z[3] ?? 1 };
}
/** Sammelt sichtbare Textstücke (Rechteck der Glyphen, berechnete Farbe, Deckkraft aller Vorfahren). Verdeckte und in Listen abgeschnittene zählen nicht. Verfahren wie im Entwurf (design-v9, tools/kontrast.mjs). */
const TEXTE = `(() => { const res = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
  while ((n = w.nextNode())) { const t = n.textContent.trim(); if (!t) continue; const e = n.parentElement; const cs = getComputedStyle(e); if (cs.visibility === 'hidden' || cs.display === 'none') continue; if (e.closest('.sr-only')) continue;
    const rg = document.createRange(); rg.selectNodeContents(n); let r = rg.getBoundingClientRect();
    // Gekürzter Text (Auslassungspunkte): nur der sichtbare Teil zählt, sonst reicht das Rechteck über das eigene Feld hinaus auf fremden Grund
    if (/(hidden|clip)/.test(cs.overflowX + cs.overflowY)) { const er = e.getBoundingClientRect(); const l = Math.max(r.left, er.left), t0 = Math.max(r.top, er.top), re = Math.min(r.right, er.right), bo = Math.min(r.bottom, er.bottom); r = { left: l, top: t0, right: re, bottom: bo, width: Math.max(0, re - l), height: Math.max(0, bo - t0) }; }
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
    let op = 1; for (let p = e; p; p = p.parentElement) op *= +getComputedStyle(p).opacity; if (op < 0.05) continue;
    const cx = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)), cy = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)); const top = document.elementFromPoint(cx, cy); if (!(top && (e.contains(top) || top.contains(e)))) continue;
    if (innerWidth < 900 && document.documentElement.dataset.scrolled === '1' && r.top + r.height / 2 > innerHeight - 160) continue; // Handy, gescrollt: die untersten 160 px liegen unter der Ablage der Leisten (.app::after, blendet den Inhalt dort absichtlich aus)
    let cl = false; let teil = false; for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const ps = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(ps.overflowY + ps.overflowX)) { const pr = p.getBoundingClientRect(); const iw = Math.max(0, Math.min(r.right, pr.right) - Math.max(r.left, pr.left)), ih = Math.max(0, Math.min(r.bottom, pr.bottom) - Math.max(r.top, pr.top)); if (iw * ih < 0.6 * r.width * r.height) { cl = true; break; }
      // D1j: nur der sichtbare Teil zählt (abgeschnittene Zeile am Rand einer Liste: dort liegt kein Text, sondern Rand oder Himmel)
      if (iw * ih < r.width * r.height - 0.5) { const l = Math.max(r.left, pr.left), t0 = Math.max(r.top, pr.top); r = { left: l, top: t0, right: l + iw, bottom: t0 + ih, width: iw, height: ih }; teil = true; } } } if (cl) continue;
    // D1j: Text teilweise unter einer anderen Fläche (z. B. Etikett unter der Ebene „Projekte“): sieben Punkte auf der Mittellinie, gemessen wird
    // nur die längste zusammenhängende sichtbare Strecke; unter zwei sichtbaren Punkten gilt der Text als verdeckt
    { const n = 7, cy2 = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)); const vis = []; for (let i = 0; i < n; i++) { const x = Math.min(innerWidth - 1, Math.max(0, r.left + r.width * (i + 0.5) / n)); const tp = document.elementFromPoint(x, cy2); vis.push(!!tp && (e.contains(tp) || tp.contains(e))); }
      let best = [0, -1], a = -1; for (let i = 0; i <= n; i++) { if (i < n && vis[i]) { if (a < 0) a = i; } else if (a >= 0) { if (i - 1 - a > best[1] - best[0]) best = [a, i - 1]; a = -1; } }
      if (best[1] - best[0] + 1 < 2) continue; if (best[1] - best[0] + 1 < n) { const st = r.width / n; const l = r.left + best[0] * st, re = r.left + (best[1] + 1) * st; r = { left: l, top: r.top, right: re, bottom: r.bottom, width: re - l, height: r.height }; teil = true; } }
    res.push({ t: t.slice(0, 28), cls: ((e.className && typeof e.className === 'string') ? e.className : '').split(' ')[0] || e.tagName, x: r.left, y: r.top, w: r.width, h: r.height, color: cs.color, fs: parseFloat(cs.fontSize), fw: +cs.fontWeight, op, kern: !!e.closest('.core__num, .o3core__num'), ...(teil ? { teil: true } : {}) }); }
  return res; })()`;
/** Kontrast (WCAG 2.x) aller sichtbaren Texte der Ansicht gegen den fotografierten Hintergrund: Text per CSSOM durchsichtig, Bild, Text zurück.
 *  Wert je Text = 5. Perzentil der Pixel unter der Glyphenbox (Rechteck um 1 px verkleinert). Soll: 4,5 : 1, große Schrift (ab 24 px bzw. 18,66 px fett) 3 : 1. */
async function kontrast(b) {
  // Nur laufende Animationen anhalten und genau diese danach fortsetzen: play() auf einer beendeten Animation startet sie neu (Fund D1j: die
  // Kapseln .hdl liefen mit ihrer Einblendung von vorn an und fehlten in der folgenden Zählung der Unschärfe)
  await b.js(`window.__angehalten = document.getAnimations().filter((a) => a.playState === 'running'); window.__angehalten.forEach((a) => { try { a.pause(); } catch { /* egal */ } })`);
  const els = await b.js(TEXTE);
  await b.js(`(() => { const s = new CSSStyleSheet(); s.replaceSync('*, *::before, *::after { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; caret-color: transparent !important; }'); window.__ohneText = s; document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; })()`);
  await schlaf(350);
  const bild = pngLesen(await b.bildDaten());
  await b.js(`(() => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter((x) => x !== window.__ohneText); (window.__angehalten || []).forEach((a) => { try { a.play(); } catch { /* egal */ } }); })()`);
  await schlaf(150);
  const S = b.dpr; const zeilen = [];
  for (const e of els) {
    const f = farbeLesen(e.color); const a = f.a * e.op;
    const x0 = Math.max(0, Math.round((e.x + 1) * S)), y0 = Math.max(0, Math.round((e.y + 1) * S)), x1 = Math.min(bild.w, Math.round((e.x + e.w - 1) * S)), y1 = Math.min(bild.h, Math.round((e.y + e.h - 1) * S));
    const c = [];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * bild.w + x) * bild.k; const r = bild.px[i], g = bild.px[i + 1], bl = bild.px[i + 2]; const lb = hellig(r, g, bl), lt = hellig(r * (1 - a) + f.r * a, g * (1 - a) + f.g * a, bl * (1 - a) + f.b * a); c.push((Math.max(lb, lt) + 0.05) / (Math.min(lb, lt) + 0.05)); }
    if (!c.length) continue;
    c.sort((p, q) => p - q); const pos = 0.05 * (c.length - 1); const u = Math.floor(pos); const p5 = c[u] + (c[Math.min(c.length - 1, u + 1)] - c[u]) * (pos - u);
    const gross = e.fs >= 24 || (e.fs >= 18.66 && e.fw >= 700);
    zeilen.push({ kontrast: Number(p5.toFixed(2)), soll: gross ? 3 : 4.5, klasse: e.cls, text: e.t, px: Math.round(e.fs), ...(e.kern ? { kern: true } : {}), ...(e.teil ? { nur_sichtbarer_teil: true } : {}) });
  }
  zeilen.sort((p, q) => p.kontrast - q.kontrast);
  // Himmel unten am Rand (schmale Streifen neben den Etiketten, 55 bis 72 % der Höhe): mittlere Farbe. Beleg für „Hochformat hell: unten kein Pfirsich“ (Pfirsich: Rot deutlich über Blau)
  const mittel = (xa, xb) => { let r = 0, g = 0, bl = 0, n = 0; for (let y = Math.round(bild.h * .55); y < Math.round(bild.h * .72); y++) for (let x = Math.round(bild.w * xa); x < Math.round(bild.w * xb); x++) { const i = (y * bild.w + x) * bild.k; r += bild.px[i]; g += bild.px[i + 1]; bl += bild.px[i + 2]; n++; } return [Math.round(r / n), Math.round(g / n), Math.round(bl / n)]; };
  const kern = zeilen.find((z) => z.kern);
  return { texte: zeilen.length, unter_soll: zeilen.filter((z) => z.kontrast < z.soll), schlechtester: zeilen[0] || null, die_fuenf_knappsten: zeilen.slice(0, 5), ...(kern ? { zahl_am_kern: kern.kontrast } : {}), himmel_unten: { links_rgb: mittel(0, .025), rechts_rgb: mittel(.975, 1) } };
}
/** Zählt sichtbare Flächen mit backdrop-filter (berechnet ≠ none, im Bild, Deckkraft über 5 %); Fläche als Anteil am Bild (Überlappung zählt doppelt) */
const BLUR = `(() => { const res = []; document.querySelectorAll('body *').forEach((e) => { const c = getComputedStyle(e); const f = c.backdropFilter || c.webkitBackdropFilter; if (!f || f === 'none') return; if (c.display === 'none' || c.visibility === 'hidden') return;
  let op = 1; for (let p = e; p; p = p.parentElement) op *= +getComputedStyle(p).opacity; if (op < 0.05) return; const r = e.getBoundingClientRect(); if (r.width < 1 || r.height < 1 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return;
  res.push({ c: (e.className && e.className.toString().split(' ')[0]) || e.tagName, a: Math.round(Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.round(Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)) }); });
  const by = {}; res.forEach((x) => { by[x.c] = (by[x.c] || 0) + 1; }); return { anzahl: res.length, flaeche_prozent: Number((100 * res.reduce((s, x) => s + x.a, 0) / (innerWidth * innerHeight)).toFixed(1)), flaechen: by }; })()`;
/** Glasflächen der Ansicht: Durchsicht (backdrop-filter) und Deckung der Grundfarbe. „Satt“ heißt: kein backdrop-filter und Grundfarbe ohne Alpha. */
const GLAS = `(() => { const sel = '.nav, .actionbar, .dock__search, .dock__next, .topbar__search, .o3card, .omini, .auth__card, .fokus, .sheet__panel, .pal__box, .blatt, .panel, .dock__cmd, .o3tag__pill, .o3near__l, .o3sat__lbl, .hdl, .mood, .kopf .sysbtn, .topbar .sysbtn, .zurueck, .o3__hint, .fokus__zu, .o3__btn, .lay-next .hinweise .banner';
  const res = {}; document.querySelectorAll(sel).forEach((e) => { const c = getComputedStyle(e); if (c.display === 'none') return; const k = (e.className && e.className.toString().split(' ')[0]) || e.tagName; const m = (c.backgroundColor.match(/[\\d.]+/g) || []).map(Number); const alpha = /^rgba|\\//.test(c.backgroundColor) ? (m[3] ?? 1) : 1;
    const x = res[k] || (res[k] = { n: 0, mit_durchsicht: 0, grund_durchscheinend: 0, sichel: 0 }); x.n++; if ((c.backdropFilter || 'none') !== 'none') x.mit_durchsicht++; if (alpha < 1) x.grund_durchscheinend++; if (/inset/.test(c.boxShadow)) x.sichel++; });
  return { reduziert: matchMedia('(prefers-reduced-transparency: reduce)').matches, flaechen: res, mit_durchsicht: Object.values(res).reduce((s, x) => s + x.mit_durchsicht, 0), grund_durchscheinend: Object.values(res).reduce((s, x) => s + x.grund_durchscheinend, 0), irgendwo_backdrop_filter: [...document.querySelectorAll('body *')].filter((e) => (getComputedStyle(e).backdropFilter || 'none') !== 'none').length }; })()`;
/** 2D-Scheiben: Körperton je Agent am Element und die berechnete Fläche (Beleg, dass die Scheibe die Farbe der Identität trägt) */
const SCHEIBEN = `(() => ({ agenten: [...document.querySelectorAll('.stage .orb')].map((o) => { const c = getComputedStyle(o); const d = getComputedStyle(o.querySelector('.orb__disc')); return { id: o.dataset.id, akzent: c.getPropertyValue('--id-d').trim(), koerper: c.getPropertyValue('--id-k').trim(), flaeche: d.backgroundImage.replace(/\\s+/g, ' ').slice(0, 220), grund: d.backgroundColor }; }), kern: (() => { const k = document.querySelector('.stage .core'); if (!k) return null; const c = getComputedStyle(k); return { flaeche: c.backgroundImage.replace(/\\s+/g, ' ').slice(0, 200), zahl_farbe: getComputedStyle(k.querySelector('.core__num')).color }; })(), himmel: getComputedStyle(document.querySelector('.buehne')).backgroundImage.match(/himmel-(dunkel|hell-hoch|hell)-/)?.[1] || '' }))()`;

async function d1i(s, s3, sOhneBf, ordner) {
  const out = path.resolve(ordner); const werte = {};
  const nur = arg('breiten', '').split(',').filter(Boolean).map(Number); const nurStimmung = arg('stimmung', '');
  const speichere = () => { fs.mkdirSync(AUS, { recursive: true }); fs.writeFileSync(path.join(AUS, `${NAME}-d1i.json`), JSON.stringify(werte, null, 2)); };
  for (const stimmung of ['dunkel', 'hell']) {
    if (nurStimmung && nurStimmung !== stimmung) continue;
    const scheme = stimmung === 'hell' ? 'light' : 'dark'; const e = stimmung === 'hell' ? '-hell' : '';
    for (const [w, h, dpr, fokusId] of [[390, 844, 2, 'designer'], [1024, 768, 1, 'designer'], [1440, 900, 1, 'designer']]) {
      if (nur.length && !nur.includes(w)) continue;
      const mobile = w < 900; const k = `${stimmung}_${w}`; const v = werte[k] = { kontrast: {}, unschaerfe: {} };
      console.log(`${stimmung}, Breite ${w}`);
      // 1) Automatik (ausgelieferter Build): ohne Grafikkarte bleibt es bei 2D. Scheiben in Agentenfarbe, Kern, Blatt des Agenten
      let b = await browser({ width: w, height: h, dpr, mobile, scheme, kopf: s.kopf });
      try {
        await b.gehe(s.origin + '/', 800);
        await b.bis(`!!document.querySelector('.stage .orb')`, 20000, '2D-Bühne'); await b.bis(`!!document.querySelector('.o3note')`, 20000, 'Entscheidung der Automatik'); await schlaf(1800);
        v.thema = await b.js(`document.documentElement.dataset.theme`);
        v.zweiD = { ...(await b.js(SCHEIBEN)), chunk_3d_geladen: await b.js(`performance.getEntriesByType('resource').some((x) => /Orbit3D/.test(x.name))`), himmel_geladen: await b.js(`performance.getEntriesByType('resource').map((x) => /himmel-(dunkel|hell-hoch|hell)-/.exec(x.name)?.[1]).filter(Boolean)`) };
        await b.bild(`${out}/${w}_heute-2d${e}.png`);
        v.kontrast['heute-2d'] = await kontrast(b); v.unschaerfe['heute-2d'] = await b.js(BLUR);
        await klick(b, '.orb[data-id="designer"]'); await b.bis(`!!document.querySelector('.sheet.is-open')`, 8000, 'Blatt des Agenten'); await schlaf(900);
        await b.bild(`${out}/${w}_heute-2d-agent${e}.png`);
        v.kontrast['heute-2d-agent'] = await kontrast(b); v.unschaerfe['heute-2d-agent'] = await b.js(BLUR);
        if (w === 390) { await klick(b, '.sheet__close'); await schlaf(600); await b.js('window.scrollTo(0, 640)'); await schlaf(1200); await b.bild(`${out}/${w}_heute-blatt${e}.png`); v.kontrast['heute-blatt'] = await kontrast(b); }
      } catch (err) { v.fehler_2d = String(err.message || err); console.error('  Fehler 2D:', err.message || err); }
      if (b.konsole.length) v.konsole_2d = [...new Set(b.konsole)].slice(0, 5);
      await b.ende(); speichere();

      // 2) 3D (Belege-Build, von Hand eingeschaltet): Übersicht, Fokus, Ablage, Suche; danach dieselbe Sitzung mit „Transparenz reduzieren“
      b = await browser({ width: w, height: h, dpr, mobile, scheme, kopf: s3.kopf });
      try {
        await b.gehe(s3.origin + '/?adapt=0', 800);
        v.dreiD = { bereit_ms: await dreiD(b), stufe: await b.js(`document.querySelector('.o3')?.dataset.tier || ''`) };
        await fest(b, 1500);
        await b.bild(`${out}/${w}_heute-3d${e}.png`);
        v.kontrast.heute = await kontrast(b); v.unschaerfe.uebersicht = await b.js(BLUR);
        await klick(b, `.o3tag[data-id="${fokusId}"]`); await b.bis(`!!document.querySelector('.fokus')`, 10000, 'Fokus-Ebene'); await schlaf(700); await fest(b, 4500);
        for (let i = 0; i < 3 && Math.abs((await b.js('window.__orbit.focusAmt()')) - 1) > 0.01; i++) await fest(b, 2000);
        await schlaf(500);
        await b.bild(`${out}/${w}_heute-fokus${e}.png`);
        v.kontrast.fokus = await kontrast(b); v.unschaerfe.fokus = await b.js(BLUR);
        // Ablage: am Handy den Agenten im Fokus noch einmal antippen, am Desktop „Details“
        await klick(b, mobile ? `.o3tag[data-id="${fokusId}"]` : '.fokus__details'); await b.bis(`!!document.querySelector('.sheet.is-open')`, 8000, 'Blatt des Agenten (Ablage)'); await schlaf(1000); await fest(b, 300);
        await b.bild(`${out}/${w}_heute-ablage${e}.png`);
        v.kontrast.ablage = await kontrast(b); v.unschaerfe.ablage = await b.js(BLUR);
        await klick(b, '.sheet__close'); await schlaf(700); await b.taste('Escape'); await schlaf(600); await fest(b, 3000);
        // Suche / Befehlspalette
        await klick(b, mobile ? '.dock__search' : '.topbar__search'); await b.bis(`!!document.querySelector('.pal__in input')`, 20000, 'Suche offen'); await schlaf(500); await b.tippe('design');
        await b.bis(`document.querySelectorAll('.pal [role="option"]').length > 0`, 15000, 'Treffer der Suche'); await schlaf(900); await fest(b, 300);
        await b.bild(`${out}/${w}_suche${e}.png`);
        v.kontrast.suche = await kontrast(b); v.unschaerfe.suche = await b.js(BLUR);
        // Fallback: Transparenz reduziert (Einstellung des Geräts). Palette offen, danach Übersicht
        await b.transparenzReduziert(true); await schlaf(700); await fest(b, 200);
        v.fallback_ohne_transparenz = { suche: await b.js(GLAS) };
        if (w === 1440) await b.bild(`${out}/${w}_fallback-ohne-transparenz-suche${e}.png`); // Bilder der Fallbacks sparsam (gemessen wird bei jeder Breite)
        v.kontrast['fallback-suche'] = await kontrast(b);
        await b.taste('Escape'); await schlaf(400); await b.taste('Escape'); await schlaf(600); await fest(b, 1500);
        v.fallback_ohne_transparenz.uebersicht = await b.js(GLAS);
        if (w !== 1024) await b.bild(`${out}/${w}_fallback-ohne-transparenz${e}.png`);
        v.kontrast['fallback-heute'] = await kontrast(b);
        await b.transparenzReduziert(false);
      } catch (err) { v.fehler_3d = String(err.message || err); console.error('  Fehler 3D:', err.message || err); }
      if (b.konsole.length) v.konsole_3d = [...new Set(b.konsole)].slice(0, 3);
      await b.ende(); speichere();

      // 3) Gegenprobe „ohne backdrop-filter“: Build-Kopie, in der die @supports-Regel immer greift (2D reicht: dieselbe Regel, dieselben Flächen)
      if (sOhneBf && w !== 1024) {
        b = await browser({ width: w, height: h, dpr, mobile, scheme, kopf: sOhneBf.kopf });
        try {
          await b.gehe(sOhneBf.origin + '/', 800); await b.bis(`!!document.querySelector('.stage .orb')`, 20000, '2D-Bühne'); await schlaf(1500);
          await klick(b, mobile ? '.dock__search' : '.topbar__search'); await b.bis(`!!document.querySelector('.pal__box')`, 20000, 'Suche offen'); await schlaf(800);
          const g = await b.js(GLAS); v.fallback_ohne_backdrop_filter = { regel_greift: true, grund_durchscheinend: g.grund_durchscheinend, flaechen: Object.fromEntries(Object.entries(g.flaechen).map(([n, x]) => [n, { n: x.n, grund_durchscheinend: x.grund_durchscheinend, sichel: x.sichel }])) };
          if (w === 390) await b.bild(`${out}/${w}_fallback-ohne-backdrop-filter${e}.png`);
        } catch (err) { v.fehler_ohne_bf = String(err.message || err); console.error('  Fehler Gegenprobe:', err.message || err); }
        await b.ende(); speichere();
      }
    }
  }
  return werte;
}

// ---------- Abnahme D1j: HQ in der Mitte, Projekte im Orbit ----------
/** Zeichen-Kontrast je Projekt (H3): Bild mit und ohne Zeichen auf den Kugeln (window.__orbit.zeichenSichtbar), Glyphen-Pixel = Pixel mit
 *  Unterschied > 8 (größter Farbkanal) in der Box um die Mitte des Körpers (halbe Seite 0,6 × Radius), und zwar in Richtung der Füllung
 *  (Weiß: heller, Tinte: dunkler; die Kontur liegt auf der anderen Seite). Wert = Kontrast zwischen dem Median der Glyphen-Pixel und dem
 *  Median der übrigen Pixel der Kugel in derselben Box (Kreis 0,6 × Radius). Kugeln unter einer Fläche der Oberfläche und Zeichen unter
 *  12 Glyphen-Pixeln zählen nicht (stehen mit Grund im Ergebnis). Soll ≥ 3 : 1. Dazu „Strichkern“ (Median des Viertels mit dem größten
 *  Unterschied, Verfahren der Messung in Aufgabe 6). Im Fokus zählen die Nachbarn nicht in die Bewertung (Tiefenunschärfe), stehen aber im Ergebnis. */
async function zeichenKontrast(b, lage, stimmung) {
  const { zeichenFarbe } = await import('../web/src/orbit/orbit3d/stimmung.ts');
  const info = await b.js(`(() => { const o = window.__orbit; o.zeichenSichtbar(true); o.advance(0); const c = document.querySelector('.o3__canvas').getBoundingClientRect(); const on = document.querySelector('.o3tag--projekt.is-on')?.dataset.id ?? null;
    return { on, lab: o.lab.filter((p) => p.id !== 'core').map((p) => { const x = p.x + c.left, y = p.y + c.top; const im = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight; const e = im ? document.elementFromPoint(x, y) : null; return { id: p.id, x, y, r: p.r, im, frei: !!e && !!e.closest('.o3') && !e.closest('.fokus, .sheet, .blatt, .panel, .pal') }; }) }; })()`);
  const mit = pngLesen(await b.bildDaten());
  await b.js('(() => { const o = window.__orbit; o.zeichenSichtbar(false); o.advance(0); })()');
  const ohne = pngLesen(await b.bildDaten());
  await b.js('(() => { const o = window.__orbit; o.zeichenSichtbar(true); o.advance(0); })()');
  const S = b.dpr; const L = (bild, i) => hellig(bild.px[i], bild.px[i + 1], bild.px[i + 2]); const K = (x, y) => (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  const med = (a) => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
  const je = {};
  for (const p of info.lab) {
    const l = lage[p.id]; if (!l) continue;
    if (!p.im || !p.frei) { je[p.id] = { zaehlt: false, grund: p.im ? 'verdeckt' : 'außerhalb' }; continue; }
    const fill = zeichenFarbe(l.farbe, stimmung, l.gedaempft && info.on !== p.id).fill; const heller = fill.toLowerCase() === '#ffffff';
    const R = 0.6 * p.r * S, cx = p.x * S, cy = p.y * S; const gl = [], rest = [], kd = [];
    for (let y = Math.max(0, Math.floor(cy - R)); y < Math.min(mit.h, cy + R); y++) for (let x = Math.max(0, Math.floor(cx - R)); x < Math.min(mit.w, cx + R); x++) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > R * R) continue;
      const i = (y * mit.w + x) * mit.k; const d = Math.max(...[0, 1, 2].map((k) => Math.abs(mit.px[i + k] - ohne.px[i + k])));
      if (d <= 8) { rest.push(L(mit, i)); continue; }
      const dl = L(mit, i) - L(ohne, i); if (heller ? dl > 0 : dl < 0) { gl.push(L(mit, i)); kd.push([d, L(mit, i)]); }
    }
    if (gl.length < 12 || rest.length < 12) { je[p.id] = { zaehlt: false, grund: 'zu klein', glyphen_px: gl.length, radius_px: Math.round(p.r) }; continue; }
    // Zum Vergleich mit Aufgabe 6: „Strichkern“ = Median des Viertels der Glyphen-Pixel mit dem größten Unterschied (Kanten außen vor)
    const kern = kd.sort((u, w2) => w2[0] - u[0]).slice(0, Math.max(3, Math.floor(kd.length / 4))).map((x) => x[1]);
    je[p.id] = { zaehlt: true, kontrast: Number(K(med(gl), med(rest)).toFixed(2)), strichkern: Number(K(med(kern), med(rest)).toFixed(2)), fuellung: fill, gedaempft: l.gedaempft && info.on !== p.id, fokus: info.on === p.id, ...(info.on && info.on !== p.id ? { nachbar_unscharf: true } : {}), glyphen_px: gl.length, radius_px: Math.round(p.r) };
  }
  // Im Fokus liegen die Nachbarn bewusst in der Tiefenunschärfe (D1i): sie stehen im Ergebnis, die Bewertung trägt die Kugel im Fokus
  const werte = Object.entries(je).filter(([, v]) => v.zaehlt && !v.nachbar_unscharf);
  const min = werte.length ? werte.reduce((a, x) => (x[1].kontrast < a[1].kontrast ? x : a)) : null;
  const minK = werte.length ? Math.min(...werte.map(([, v]) => v.strichkern)) : null;
  return { gemessen: werte.length, nachbarn_unscharf: Object.values(je).filter((v) => v.nachbar_unscharf).length, unter_3: werte.filter(([, v]) => v.kontrast < 3).map(([id, v]) => ({ id, kontrast: v.kontrast, strichkern: v.strichkern })), schlechtester: min ? { id: min[0], kontrast: min[1].kontrast } : null, kleinster_strichkern: minK, je };
}
/** Überdeckungen der Etiketten (Kapseln .o3tag__pill) mit anderen Etiketten, fremden Zahl-Abzeichen, der HQ-Kapsel und den Flächen der Hülle
 *  (Desktop: Navigation, Suche, Kopf, Kapseln, offene Ebenen; Handy: Kopfzeile, Griff, Suche, Navigation), paarweise (Rechtecke aus dem Layout).
 *  Paare ohne Etikett (Abzeichen × Abzeichen, Hülle × Hülle) zählen nicht. */
const UEBERDECKUNG = `(() => { const q = (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }; const k = [];
  const sicht = (e) => { if (!e.getClientRects().length) return false; const c = getComputedStyle(e); return c.visibility !== 'hidden' && c.display !== 'none' && +c.opacity > .05; };
  const huelle = innerWidth < 900 ? '.kopf__titel, .kopf__aktion, .griff, .dock__search, .nav' : '.nav, .topbar__search, .kopf__titel, .mood, .topbar .sysbtn, .kopf .sysbtn, .hdl, .panel-projekte, .panel-next, .fokus, .omini, .zurueck';
  document.querySelectorAll(huelle).forEach((e, i) => { if (sicht(e)) k.push({ id: 'huelle' + i, art: (e.className.toString().split(' ')[0] || e.tagName), r: q(e) }); });
  document.querySelectorAll('.o3tag--projekt').forEach((e) => { const p = e.querySelector('.o3tag__pill'); if (p && getComputedStyle(p).visibility !== 'hidden' && p.getClientRects().length) k.push({ id: e.dataset.id, art: 'etikett', r: q(p) }); const z = e.querySelector('.o3tag__badge'); if (z) k.push({ id: e.dataset.id, art: 'abzeichen', r: q(z) }); });
  const h = document.querySelector('.o3core-w .o3hq'); if (h) k.push({ id: 'hq', art: 'hq-kapsel', r: q(h) });
  const s = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const paare = []; for (let i = 0; i < k.length; i++) for (let j = i + 1; j < k.length; j++) { if (k[i].id === k[j].id || (k[i].art !== 'etikett' && k[j].art !== 'etikett')) continue; const f = s(k[i].r, k[j].r); if (f > 1) paare.push({ a: k[i].id + '/' + k[i].art, b: k[j].id + '/' + k[j].art, px2: Math.round(f) }); }
  return { kaesten: k.length, etiketten: k.filter((x) => x.art === 'etikett').length, ueberdeckungen: paare }; })()`;
/** Kamera auf `yaw` drehen, rechnen, der Auflösung der Überdeckungen Zeit lassen (sie läuft höchstens alle 240 ms und wirkt im nächsten Bild), messen */
const lagenMessen = async (b, n = 10) => { const lagen = [];
  for (let i = 0; i <= n; i++) { const yaw = -1.1 + 2.2 * i / n;
    await b.js(`(() => { const o = window.__orbit; o.yaw = ${yaw.toFixed(3)}; o.yawV = 0; o.lastInput = o.t; o.advance(100); o.advance(100); o.advance(100); })()`);
    await schlaf(300); await b.js('window.__orbit.advance(16)'); await schlaf(60); await b.js('window.__orbit.advance(16)'); await schlaf(60);
    lagen.push({ yaw: Number(yaw.toFixed(2)), ...(await b.js(UEBERDECKUNG)) }); }
  return { lagen: lagen.length, etiketten: lagen[0].etiketten, mit_ueberdeckung: lagen.filter((x) => x.ueberdeckungen.length).length, paare_gesamt: lagen.reduce((s2, x) => s2 + x.ueberdeckungen.length, 0), mit_huelle: lagen.reduce((s2, x) => s2 + x.ueberdeckungen.filter((u) => /huelle/.test(u.a + u.b)).length, 0), beispiele: lagen.flatMap((x) => x.ueberdeckungen.map((u) => ({ yaw: x.yaw, ...u }))).slice(0, 12) }; };

async function d1j(ordner, { menge, namen }) {
  const out = path.resolve(ordner); const werte = { menge, ...(namen ? { namen: namen.map((n) => n.name) } : {}) };
  const nur = arg('breiten', '').split(',').filter(Boolean).map(Number); const nurStimmung = arg('stimmung', '');
  const speichere = () => { fs.mkdirSync(AUS, { recursive: true }); fs.writeFileSync(path.join(AUS, `${NAME}-d1j-${menge}.json`), JSON.stringify(werte, null, 2)); };
  const opts = { projekte: menge, namen };
  const s2 = menge === 20 ? null : await starte(WEB, opts); const s3 = await starte(WEB3D, opts);
  const kern = async (b) => b.js(`fetch('/api/kern').then((r) => r.json()).then((k) => k.orbit.projekte)`);
  const STUFE = arg('stufe', 'mittel');
  try {
    for (const stimmung of ['dunkel', 'hell']) {
      if (nurStimmung && nurStimmung !== stimmung) continue;
      const scheme = stimmung === 'hell' ? 'light' : 'dark'; const e = stimmung === 'hell' ? '-hell' : '';
      for (const [w, h, dpr, fokusId] of [[390, 844, 2, 'alpha'], [1024, 768, 1, 'beta'], [1440, 900, 1, 'alpha']]) {
        if (nur.length && !nur.includes(w)) continue;
        const mobile = w < 900; const v = werte[`${stimmung}_${w}`] = { kontrast: {}, unschaerfe: {}, zeichen: {} };
        console.log(`D1j ${menge} Projekte, ${stimmung}, Breite ${w}`);
        const ansicht = async (b, name, { zeichen = true } = {}) => {
          await b.bild(`${out}/${w}_${name}${e}.png`);
          v.kontrast[name] = await kontrast(b); v.unschaerfe[name] = await b.js(BLUR);
          if (zeichen) { const lage = Object.fromEntries((await kern(b)).map((p) => [p.slug, p])); await b.js('window.__orbit.advance(0)'); v.zeichen[name] = await zeichenKontrast(b, lage, stimmung); }
          speichere();
        };
        // 1) 3D (Belege-Build, Stufe fest, Automatik aus)
        let b = await browser({ width: w, height: h, dpr, mobile, scheme, kopf: s3.kopf });
        try {
          await b.gehe(s3.origin + `/?tier=${STUFE}&adapt=0`, 800);
          v.dreiD = { bereit_ms: await dreiD(b), stufe: await b.js(`document.querySelector('.o3')?.dataset.tier || ''`), projekte: (await kern(b)).length };
          await fest(b, 2500);
          await ansicht(b, `uebersicht-${menge}`);
          if (menge === 20) {
            if (!mobile) { v.ueberdeckung = await lagenMessen(b); speichere(); }
          } else {
          // Fokus (Desktop: Ebene rechts, Handy: Blatt)
          await klick(b, `.o3tag--projekt[data-id="${fokusId}"]`); await b.bis(`!!document.querySelector('.fokus') || !!document.querySelector('.o3tag--projekt.is-on')`, 10000, 'Fokus'); await schlaf(700); await fest(b, 4500);
          for (let i = 0; i < 3 && Math.abs((await b.js('window.__orbit.focusAmt()')) - 1) > 0.01; i++) await fest(b, 2000);
          await ansicht(b, 'fokus');
          if (mobile) { // zweites Tippen: Ablage mit dem Projekt-Inhalt
            await klick(b, `.o3tag--projekt[data-id="${fokusId}"]`); await b.bis(`!!document.querySelector('.sheet.is-open')`, 8000, 'Projekt-Blatt (Ablage)'); await schlaf(1000); await fest(b, 300);
            await ansicht(b, 'fokus-ablage');
            await klick(b, '.sheet__close'); await schlaf(700);
          }
          await b.taste('Escape'); await schlaf(500); if (await b.js(`!!document.querySelector('.zurueck')`)) await klick(b, '.zurueck'); await schlaf(400); await fest(b, 3500);
          // HQ antippen (Desktop: Ebene „Als Nächstes“, Handy: Blatt)
          await klick(b, '.o3core--hq'); await schlaf(1500); await fest(b, 300);
          v.hq = await b.js(`({ ebene: document.querySelector('.heute')?.dataset.layer || '', blatt_oben: Math.round(document.getElementById('lay-next')?.getBoundingClientRect().top ?? -1) })`);
          await ansicht(b, 'hq', { zeichen: !mobile });
          if (mobile) { await b.js('window.scrollTo(0, 0)'); await schlaf(1200); } else { await b.taste('Escape'); await schlaf(600); }
          await fest(b, 1500);
          // Leiste „Projekte“ (Desktop: Taste P, Handy: Liste im Blatt)
          if (mobile) { await b.js(`document.getElementById('lay-projekte').scrollIntoView({ block: 'start' })`); await schlaf(1200); }
          else { await b.maus(5, 5); await b.taste('p'); await b.bis(`document.querySelector('.heute')?.dataset.layer === 'projekte'`, 8000, 'Ebene Projekte'); await schlaf(900); await fest(b, 300); }
          await ansicht(b, 'leiste', { zeichen: !mobile });
          // Pausiertes Projekt (beta, 1 offen): Desktop Etikett überfahren, Handy Zeile in der Liste
          if (mobile) { await b.js(`document.querySelector('#lay-projekte .pz--ged, #lay-projekte .pz')?.scrollIntoView({ block: 'center' })`); await schlaf(900); }
          else {
            await b.taste('Escape'); await schlaf(600); await fest(b, 1500);
            const m = await b.js(`(() => { const p = document.querySelector('.o3tag--projekt[data-id="beta"] .o3tag__pill')?.getBoundingClientRect(); return p ? [p.left + p.width / 2, p.top + p.height / 2] : null; })()`);
            if (m) { await b.maus(m[0], m[1]); await schlaf(700); await fest(b, 200); }
          }
          v.pausiert = await b.js(`(() => { const e = document.querySelector('.o3tag--projekt[data-id="beta"]'); const z = document.querySelector('#lay-projekte .pz--ged'); return { etikett: e ? { gedaempft: e.classList.contains('o3tag--ged'), zeile: e.querySelector('.o3tag__state')?.textContent || '' } : null, liste: z?.textContent?.trim().slice(0, 60) || null }; })()`);
          await ansicht(b, 'pausiert', { zeichen: !mobile });
          } // 20 Projekte: nur Übersicht und Überdeckungen; der Browser endet in jedem Fall unten (sonst blieb der Lauf am Ende hängen)
        } catch (err) { v.fehler_3d = String(err.message || err); console.error('  Fehler 3D:', err.message || err); }
        if (b.konsole.length) v.konsole_3d = [...new Set(b.konsole)].slice(0, 3);
        await b.ende(); speichere();
        if (!s2) continue;
        // 2) 2D-Rückfall (ausgelieferter Build, Automatik ohne Grafikkarte) und Projekt-Blatt
        b = await browser({ width: w, height: h, dpr, mobile, scheme, kopf: s2.kopf });
        try {
          await b.gehe(s2.origin + '/', 800);
          await b.bis(`!!document.querySelector('.stage .core')`, 20000, '2D-Bühne'); await b.bis(`!!document.querySelector('.o3note')`, 20000, 'Entscheidung der Automatik'); await schlaf(1800);
          v.zweiD = { scheiben: await b.js(`[...document.querySelectorAll('.stage .orb[data-id]')].map((o) => o.dataset.id)`), chunk_3d_geladen: await b.js(`performance.getEntriesByType('resource').some((x) => /Orbit3D/.test(x.name))`) };
          await ansicht(b, '2d', { zeichen: false });
          await klick(b, '.stage .orb[data-id="beta"]'); await b.bis(`!!document.querySelector('.sheet.is-open')`, 8000, 'Projekt-Blatt'); await schlaf(1000);
          await ansicht(b, '2d-blatt', { zeichen: false });
        } catch (err) { v.fehler_2d = String(err.message || err); console.error('  Fehler 2D:', err.message || err); }
        if (b.konsole.length) v.konsole_2d = [...new Set(b.konsole)].slice(0, 5);
        await b.ende(); speichere();
      }
    }
  } finally { if (s2) await s2.stopp(); await s3.stopp(); }
  return werte;
}

/** H3: Zeichen gedämpft + Fokus in Dunkel an Platz 4 (198°) im Fünfeck, Körper Smaragd (Satz-Eintrag 0). epsilon (Platz 4, 1 offen) wird
 *  dafür pausiert und bekommt den Smaragd-Satz; die übrigen Namen wie im Lauf. Gemessen wird das Projekt im Fokus, dazu ungedämpft zum Vergleich. */
async function h3Platz4(namen) {
  const satz = JSON.parse(fs.readFileSync(path.join(REPO, 'server/projekt-farben.json'), 'utf8')).satz; const smaragd = satz.find((x) => x.name === 'Smaragd').farbe;
  const werte = {};
  for (const [fall, status] of [['gedaempft', 'pausiert'], ['ungedaempft', 'aktiv']]) {
    const nm = [...(namen || []).slice(0, 4), ...Array.from({ length: Math.max(0, 4 - (namen || []).length) }, () => ({}))]; nm[4] = { status, farbe: smaragd };
    const s3 = await starte(WEB3D, { projekte: 5, namen: nm });
    try {
      for (const [w, h, dpr] of [[1440, 900, 1], [390, 844, 2]]) {
        const b = await browser({ width: w, height: h, dpr, mobile: w < 900, scheme: 'dark', kopf: s3.kopf });
        try {
          await b.gehe(s3.origin + `/?tier=${arg('stufe', 'mittel')}&adapt=0`, 800); await dreiD(b); await fest(b, 2500);
          const lage = Object.fromEntries((await b.js(`fetch('/api/kern').then((r) => r.json()).then((k) => k.orbit.projekte)`)).map((p) => [p.slug, p]));
          await klick(b, '.o3tag--projekt[data-id="epsilon"]'); await b.bis(`!!document.querySelector('.o3tag--projekt.is-on')`, 10000, 'Fokus epsilon'); await schlaf(700); await fest(b, 4500);
          for (let i = 0; i < 3 && Math.abs((await b.js('window.__orbit.focusAmt()')) - 1) > 0.01; i++) await fest(b, 2000);
          const z = await zeichenKontrast(b, lage, 'dunkel');
          werte[`${fall}_${w}`] = { platz: lage.epsilon.platz, ...z.je.epsilon, status: lage.epsilon.status, projekt_gedaempft: lage.epsilon.gedaempft }; // im Fokus hebt die Szene die Dämpfung auf (gedaempft am Zeichen = false)
          if (fall === 'gedaempft') await b.bild(path.join(path.resolve(D1J), `${w}_h3-platz4-gedaempft-fokus.png`));
        } catch (err) { werte[`${fall}_${w}`] = { fehler: String(err.message || err) }; }
        await b.ende();
      }
    } finally { await s3.stopp(); }
  }
  return werte;
}

/** --d1j-zaehlen <ordner>: je Menge (5, 10, 15, 20) und Breite (390, 1024, 1440), Dunkel: Flächen mit backdrop-filter in Übersicht, HQ
 *  (Ebene „Als Nächstes“ bzw. Blatt) und offener Suche, dazu die Überdeckungen der Etiketten in 11 Kameralagen. Schreibt zaehlung.json. */
async function zaehlen(ordner) {
  const werte = {}; const nur = arg('breiten', '').split(',').filter(Boolean).map(Number);
  const speichere = () => { fs.mkdirSync(path.resolve(ordner), { recursive: true }); fs.writeFileSync(path.join(path.resolve(ordner), 'zaehlung.json'), JSON.stringify(werte, null, 1)); };
  for (const menge of arg('mengen', '5,10,15,20').split(',').map(Number)) {
    const s3 = await starte(WEB3D, { projekte: menge });
    try {
      for (const [w, h, dpr] of [[390, 844, 2], [375, 667, 2], [1024, 768, 1], [1440, 900, 1]]) {
        if (!nur.length && w === 375) continue; // 375 × 667 nur auf Wunsch (--breiten 375)
        if (nur.length && !nur.includes(w)) continue;
        console.log(`Zählung ${menge} Projekte, Breite ${w}`);
        const mobile = w < 900; const v = werte[`${menge}_${w}`] = {};
        const b = await browser({ width: w, height: h, dpr, mobile, scheme: 'dark', kopf: s3.kopf });
        try {
          await b.gehe(s3.origin + `/?tier=${arg('stufe', 'mittel')}&adapt=0`, 800); await dreiD(b); await fest(b, 2500);
          v.projekte = await b.js(`document.querySelectorAll('.o3tag--projekt').length`); v.klasse_dicht = await b.js(`document.querySelector('.o3').classList.contains('o3--kapseln-dicht')`);
          v.unschaerfe = { uebersicht: await b.js(BLUR) };
          v.ueberdeckung = await lagenMessen(b);
          await b.js(`(() => { const o = window.__orbit; o.yaw = 0; o.advance(100); })()`); await fest(b, 1000);
          await klick(b, '.o3core--hq'); await schlaf(1500); await fest(b, 300); v.unschaerfe.hq = await b.js(BLUR);
          if (mobile) { await b.js('window.scrollTo(0, 0)'); await schlaf(1000); } else { await b.taste('Escape'); await schlaf(600); }
          await klick(b, mobile ? '.dock__search' : '.topbar__search'); await b.bis(`!!document.querySelector('.pal__in input')`, 20000, 'Suche offen'); await schlaf(800); await fest(b, 200);
          v.unschaerfe.suche = await b.js(BLUR);
          v.groesster_wert = Math.max(...Object.values(v.unschaerfe).map((x) => x.anzahl)); v.budget = mobile ? 4 : 13;
        } catch (err) { v.fehler = String(err.message || err); console.error('  Fehler:', err.message || err); }
        if (b.konsole.length) v.konsole = [...new Set(b.konsole)].slice(0, 3);
        await b.ende(); speichere();
      }
    } finally { await s3.stopp(); }
  }
  return werte;
}

// ---------- Pausieren ----------
/** Zählt, wie viele Bilder die Szene in einem Zeitfenster rechnet (nur im Belege-Build: Zugang über window.__orbit). */
async function pause(s3) {
  let b = await browser({ width: 390, height: 844, dpr: 1, mobile: true, kopf: s3.kopf });
  try {
    await b.gehe(s3.origin + '/?tier=niedrig&adapt=0', 800);
    await dreiD(b);
    // Bilder zählen: die Szene meldet jedes gerechnete Bild über die Etiketten-Rückgabe; hier genügt der Zähler des Renderers
    const bilderIn = async (ms) => { const a = await b.js('window.__orbit.renderer.info.render.frame'); await schlaf(ms); return (await b.js('window.__orbit.renderer.info.render.frame')) - a; };
    const sichtbar = await bilderIn(4000);
    // Am Handy haftet die Bühne oben, das Blatt schiebt sich darüber: weit genug scrollen, bis es sie ganz verdeckt
    await b.js('window.scrollTo(0, 1100)'); await schlaf(1500);
    const lage = await b.js(`({ blatt_oberkante_px: Math.round(document.getElementById('lage').getBoundingClientRect().top), gemeldet_verdeckt: document.querySelector('.heute').dataset.verdeckt })`);
    const verdeckt = await bilderIn(4000);
    await b.js('window.scrollTo(0, 0)'); await schlaf(1500);
    const zurueck = await bilderIn(4000);
    const oben = await b.js(`document.querySelector('.heute').dataset.verdeckt`);
    await b.ende();
    // Gegenprobe am Desktop: dort gibt es kein Blatt über der Bühne, die Szene darf nie als verdeckt gelten
    b = await browser({ width: 1440, height: 900, dpr: 1, kopf: s3.kopf });
    await b.gehe(s3.origin + '/?tier=niedrig&adapt=0', 800);
    await dreiD(b);
    const desktop = { bilder_in_4s: await bilderIn(4000), gemeldet_verdeckt: await b.js(`document.querySelector('.heute').dataset.verdeckt`) };
    return { handy: { bilder_in_4s: { sichtbar, blatt_ueber_der_buehne: verdeckt, wieder_sichtbar: zurueck }, ...lage, gemeldet_nach_sprung_zurueck: oben }, desktop };
  } finally { await b.ende(); }
}

// ---------- Lighthouse ----------
/** Startet ein Programm, ohne diesen Prozess anzuhalten (hier läuft auch die Instanz, die Lighthouse abfragt) */
const starteProgramm = (befehl, args, env, ms) => new Promise((ok) => {
  const p = spawn(befehl, args, { env, stdio: ['ignore', 'ignore', 'pipe'] }); let fehler = '';
  p.stderr.on('data', (d) => { fehler = (fehler + d).slice(-2000); });
  const t = setTimeout(() => p.kill('SIGKILL'), ms);
  p.on('close', (status) => { clearTimeout(t); ok({ status, fehler }); });
  p.on('error', (e) => { clearTimeout(t); ok({ status: -1, fehler: String(e) }); });
});
async function lighthouse(url, kopf, name, lauf) {
  fs.mkdirSync(AUS, { recursive: true });
  // Last des Rechners: erst messen, wenn sie unter der Grenze liegt (sonst warten); der Wert vor und nach dem Lauf steht im Ergebnis
  const t0 = Date.now(); let lastVor = last(); let gewartet = 0;
  while (LAST_MAX && lastVor >= LAST_MAX && Date.now() - t0 < LAST_WARTEN) { await schlaf(15000); lastVor = last(); gewartet = Math.round((Date.now() - t0) / 1000); }
  if (LAST_MAX && lastVor >= LAST_MAX) throw new Error(`Last ${lastVor} bleibt über ${LAST_MAX} (nach ${gewartet} s Warten): kein Lauf`);
  const kopfDatei = path.join(TMP, `lh-kopf-${process.pid}.json`); fs.writeFileSync(kopfDatei, JSON.stringify(kopf), { mode: 0o600 });
  const ziel = path.join(AUS, `${NAME}-${name}-${lauf}.json`);
  const r = await starteProgramm('npx', ['--yes', 'lighthouse@13.6.0', url, '--only-categories=performance,accessibility,best-practices', '--form-factor=mobile', '--screenEmulation.mobile=true',
    `--chrome-flags=${[...FLAGS, ...(HELL_LH ? [] : ['--force-dark-mode'])].join(' ')}`, `--extra-headers=${kopfDatei}`, '--output=json', `--output-path=${ziel}`, '--quiet'],
  { ...process.env, CHROME_PATH: CHROME }, 240000);
  fs.rmSync(kopfDatei, { force: true });
  if (r.status !== 0 || !fs.existsSync(ziel)) throw new Error(`Lighthouse (${name}) fehlgeschlagen: ${(r.fehler || '').slice(-400)}`);
  const j = JSON.parse(fs.readFileSync(ziel, 'utf8'));
  // Die Rohdaten enthalten die mitgeschickten Kopfzeilen (Sitzung der Wegwerf-Instanz): vor dem Ablegen entfernen
  if (j.configSettings) j.configSettings.extraHeaders = null;
  fs.writeFileSync(ziel, JSON.stringify(j));
  const a = (k) => j.audits[k]?.numericValue;
  return { last_vor: lastVor, last_nach: last(), ...(gewartet ? { gewartet_s: gewartet } : {}), zeit: new Date().toISOString().slice(11, 19), leistung: Math.round(j.categories.performance.score * 100), zugang: Math.round(j.categories.accessibility.score * 100), praxis: Math.round(j.categories['best-practices'].score * 100),
    fcp: Math.round(a('first-contentful-paint')), lcp: Math.round(a('largest-contentful-paint')), tbt: Math.round(a('total-blocking-time')), cls: Number((a('cumulative-layout-shift') || 0).toFixed(3)), kb: Math.round((a('total-byte-weight') || 0) / 1024),
    orbit3d_geladen: (j.audits['network-requests']?.details?.items || []).some((x) => /Orbit3D/.test(x.url)), angemeldet: (j.audits['network-requests']?.details?.items || []).some((x) => /\/api\/kern$/.test(x.url) && x.statusCode === 200),
    bench: Math.round(j.environment?.benchmarkIndex || 0),
    himmel: ((j.audits['network-requests']?.details?.items || []).map((x) => /himmel-(dunkel|hell-hoch|hell)-/.exec(x.url)?.[1]).find(Boolean)) || 'keiner', endadresse: new URL(j.finalDisplayedUrl || j.finalUrl || url).pathname };
}
const median = (l) => [...l].sort((x, y) => x - y)[Math.floor(l.length / 2)];

// ---------- Ablauf ----------
const s = await starte();
const s3 = (BILDER || PAUSE || D1I) && WEB3D ? await starte(WEB3D) : s;
if ((D1I || D1J || arg('d1j-zaehlen', null)) && !WEB3D) { await s.stopp(); console.error('--d1i und --d1j brauchen --web3d (Belege-Build mit Prüfschalter).'); process.exit(2); }
const sOhneBf = D1I && OHNE_BF ? await starte(OHNE_BF) : null;
const bericht = { zeit: new Date().toISOString(), last_beim_start: last(), build: path.relative(REPO, WEB), ...(WEB3D ? { build_3d_bilder: path.relative(REPO, WEB3D) } : {}), chrom: path.basename(path.dirname(path.dirname(CHROME))) };
try {
  if (BILDER) bericht.bilder = await bilder(s, s3, BILDER);
  if (PAUSE) bericht.pause = await pause(s3);
  if (D1I) bericht.d1i = await d1i(s, s3, sOhneBf, D1I);
  if (arg('d1j-zaehlen', null)) bericht.zaehlung = await zaehlen(arg('d1j-zaehlen', ''));
  if (D1J) {
    bericht.d1j = await d1j(D1J, { menge: MENGE, namen: MENGE === 20 ? null : NAMEN });
    if (MENGE !== 20 && !process.argv.includes('--ohne-h3')) bericht.d1j.h3_platz4 = await h3Platz4(NAMEN);
    fs.writeFileSync(path.join(AUS, `${NAME}-d1j-${MENGE}.json`), JSON.stringify(bericht.d1j, null, 2));
  }
  if (LAEUFE > 0) {
    bericht.lighthouse = {};
    // Der Rechner ist nicht allein: Lighthouse misst je Lauf seine eigene Rechenleistung (benchmarkIndex). Läufe, in denen sie unter 80 % des
    // besten Laufs der Reihe liegt (oder unter --bench-min, falls eine ganze Reihe gestört ist), sind durch fremde Last gestört und zählen
    // nicht in den Median; sie werden ersetzt (höchstens LAEUFE zusätzliche Läufe) und mit Punktzahl ausgewiesen. Rohdaten aller Läufe bleiben liegen.
    const sL = await starte(WEB, {}, { schreiben: true });
    try {
    for (const [name, pfad] of [['heute-auto', '/'], ['inbox', '/inbox'], ['inbox-detail', `/inbox/${sL.ids.frage}`]].filter(([n]) => !SEITEN.length || SEITEN.includes(n))) {
      // Mit --last-max zählt ein Lauf außerdem nur, wenn die Last auch nach dem Lauf unter der Grenze liegt (sonst lief währenddessen etwas Fremdes mit)
      const alle = []; const gut = () => { const best = Math.max(...alle.map((x) => x.bench)); return alle.filter((x) => x.bench >= Math.max(0.8 * best, BENCH_MIN) && (!LAST_MAX || x.last_nach < LAST_MAX)); };
      for (let i = 1; i <= LAEUFE * 2 && (alle.length < LAEUFE || gut().length < LAEUFE); i++) {
        try { alle.push(await lighthouse(sL.origin + pfad, sL.kopf, name, i)); console.log(`  Lighthouse ${name} ${i}:`, JSON.stringify(alle.at(-1))); }
        catch (err) { console.error(`  Lighthouse ${name} ${i}: Lauf ohne Ergebnis (${String(err.message || err).slice(0, 160)})`); }
      }
      const l = gut(); const weg = alle.filter((x) => !l.includes(x));
      if (!l.length) { bericht.lighthouse[name] = { laeufe: 0 }; continue; }
      bericht.lighthouse[name] = { laeufe: l.length, leistung: median(l.map((x) => x.leistung)), leistung_spanne: [Math.min(...l.map((x) => x.leistung)), Math.max(...l.map((x) => x.leistung))], zugang: median(l.map((x) => x.zugang)), praxis: median(l.map((x) => x.praxis)),
        fcp_ms: median(l.map((x) => x.fcp)), lcp_ms: median(l.map((x) => x.lcp)), tbt_ms: median(l.map((x) => x.tbt)), cls: median(l.map((x) => x.cls)), uebertragen_kb: median(l.map((x) => x.kb)), rechenleistung: median(l.map((x) => x.bench)),
        last_vor_je_lauf: l.map((x) => x.last_vor), last_nach_je_lauf: l.map((x) => x.last_nach), leistung_je_lauf: l.map((x) => x.leistung), tbt_je_lauf: l.map((x) => x.tbt),
        gestoert_verworfen: weg.map((x) => ({ leistung: x.leistung, rechenleistung: x.bench, last_vor: x.last_vor, last_nach: x.last_nach })),
        orbit3d_geladen: l.some((x) => x.orbit3d_geladen), angemeldet: l.every((x) => x.angemeldet), himmel: [...new Set(l.map((x) => x.himmel))].join(','), endadresse: l[0].endadresse };
    }
    } finally { await sL.stopp(); }
  }
} finally { await s.stopp(); if (s3 !== s) await s3.stopp(); if (sOhneBf) await sOhneBf.stopp(); }
console.log(JSON.stringify(bericht, null, 2));
