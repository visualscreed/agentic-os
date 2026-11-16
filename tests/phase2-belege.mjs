#!/usr/bin/env node
// Browser-Belege Phase 2 (D1k „Im Cockpit arbeiten“), nicht Teil von `npm test`. Zusätzlich zu den reinen Funktionen aus Aufgabe 9–12 (F10).
// Bilder `<ordner>/<breite>_<zustand>[-hell].png` für die Zustände aus SPEC D1k 12.4 (Bereiche 1 bis 6; Bereich 3 Mikrofon seit Aufgabe 14,
// allein mit `--nur mikrofon`) und zusätzliche Zustände der Umsetzung (Liste ZUSATZ, im README erklärt), Breiten 390 (dpr 2, als iPhone)
// und 1440, Dunkel und Hell. Dazu die Prüftabelle im Browser: K-H2, K-H1, Konflikt-Zeile, Unschärfe, Tap-Flächen, Kontrast (tests/phase2-kontrast.py),
// Ruhefassung, Fokus und Tipp-Sperre nach 409, Entwurf bleibt, Ersatzfeld-Kniff (Touch), 3D-„⊕“, Schreibwege der lesenden Instanz.
//
// Alles läuft über echte Server-Wege: schreibende Instanz (Tailscale, `schreiben.aktiv`) und lesende Instanz (`tailnet_url`,
// `ticket_schluessel_datei` wie im Release) auf demselben Wegwerf-Home unter .tmp/ (tests/pw-hilfen.mjs), Testnamen aus
// tests/belege-namen.json, Agenten-Einträge per cockpit-inbox (tests/fixture.mjs, phase2Daten), Antworten, Aufträge und Tickets über
// die Oberfläche bzw. die Schreib-Wege des Servers, Freigabe mit Passkey über einen virtuellen Authentifikator (CDP WebAuthn), Verbrauch
// über die installierte Deploy-Wache im Test-HQ. Der Bote ist tests/daten/falscher-claude.mjs (nie ein echter claude, F18).
// Mikrofon: Chromium mit Ersatz-Mikrofon (Piepton, ohne Abfrage), Umwandlung mit falschem ffmpeg/Whisper (tests/daten/falsches-*.mjs).
// Netzfehler (Zustand „Nicht gesendet“, „Unklar, ob die Freigabe angekommen ist“) stellt der Browser nach (Anfrage abgebrochen).
//
// Aufruf:  npm run build && ORBIT_PRUEF=1 npm --prefix web run build
//          PW_DIR=$PWD/.tmp/pw node tests/phase2-belege.mjs docs/belege/phase2 [--nur a,b] [--breiten 390,1440] [--stimmung dunkel|hell]
//               [--web <dist>] [--web3d <dist-pruef>] [--ohne-3d]
//   --web3d   Belege-Build mit Prüfschalter (Standard .tmp/dist-pruef): Bilder mit 3D-Szene (heute, plus-hq, plus-hq-angekommen,
//             antwort-projekt, plus-projekt). Ohne Grafikkarte schaltet die Automatik sonst auf 2D. --ohne-3d: alles in 2D.
// Rohdaten der Messung (Hintergrund-Bilder, Textrechtecke) nach .tmp/phase2-messung; Auswertung dort mit
// `python3 -I tests/phase2-kontrast.py .tmp/phase2-messung <ordner>` (das Skript ruft es am Ende selbst).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { REPO, inboxKommando, liesEintrag } from './hilfen.mjs';
import { phase2Daten, phase2Eintrag, phase2Ticket } from './fixture.mjs';
import { starteInstanz, starteBrowser, oeffne, passkeyImBrowser, dreiD, fest, schlaf } from './pw-hilfen.mjs';
import { unterschriftVon } from './daten/ticket-hilfen.mjs';

const T = createRequire(import.meta.url)('../werkzeuge/ticket.cjs');
const arg = (name, std) => { const i = process.argv.indexOf('--' + name); return i > -1 ? process.argv[i + 1] : std; };
const ORDNER = path.resolve(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : path.join(REPO, 'docs/belege/phase2'));
const WEB = path.resolve(arg('web', path.join(REPO, 'web/dist')));
const WEB3D = process.argv.includes('--ohne-3d') ? null : path.resolve(arg('web3d', path.join(REPO, '.tmp/dist-pruef')));
const NUR = (arg('nur', '') || '').split(',').filter(Boolean);
const BREITEN = [[390, 844], [1440, 900]].filter(([w]) => !arg('breiten') || arg('breiten').split(',').includes(String(w)));
const STIMMUNGEN = [false, true].filter((h) => !arg('stimmung') || (arg('stimmung') === 'hell') === h);
const MESS = path.join(REPO, '.tmp/phase2-messung');
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const TAILNET = 'https://cockpit.tailnet.example';
// Namen der Belege (Entscheidung 14.11.2026: nur Testnamen); gelesen werden name, status, farbe, zeichen der ersten 5 Einträge
const NAMEN = JSON.parse(fs.readFileSync(path.join(REPO, 'tests/belege-namen.json'), 'utf8')).projekte.slice(0, 5).map(({ name, status, farbe, zeichen }) => ({ name, status, farbe, zeichen }));
if (WEB3D && !fs.existsSync(path.join(WEB3D, 'index.html'))) { console.error(`Belege-Build fehlt: ${WEB3D} (ORBIT_PRUEF=1 npm --prefix web run build) – oder --ohne-3d`); process.exit(2); }
fs.mkdirSync(ORDNER, { recursive: true });
fs.rmSync(MESS, { recursive: true, force: true }); fs.mkdirSync(MESS, { recursive: true });

// Texte in den D1k-Bausteinen (Kontrast) und Bedienelemente (Tap-Flächen), wie design-v11/prototype/tools/shots11.mjs und tapflaechen11.mjs
const D1K = '.antw, .tk, .auftr, .unterw, .bezug, .auftr-d, .parb, .nurlesen, .o3hq, .core-plus, .zust, .kfeld, .wahl, .kopf__lesen, .next--antwort, .panel__aktionen, .fokus__aktionen, .row';
const D1K_KLASSEN = ['antw', 'tk', 'auftr', 'unterw', 'bezug', 'auftr-d', 'parb', 'nurlesen', 'o3hq', 'core-plus', 'plus-hq', 'plus-projekt', 'zust', 'kfeld', 'wahl', 'kopf__lesen', 'zkap', 'next--antwort', 'tk__oben', 'tk__unten'];
const TAP = ['.kfeld__mic', '.aufn__ab', '.aufn__ok', '.wahl__o', '.antw__senden', '.next__links a', '.panel__plus', '.auftr__x', '.auftr .antw__senden', '.tk__knoepfe .btn', '.tk__befehl summary', '.tk__t a', '.tk__zurueck', '.zust__btn', '.nurlesen__a', '.parb__mehr', '.parb__t', '.plus-projekt', '.plus-hq', '.next__weiter', '.wahl__mehr', '.auftr__neu', '.next__link'];

// ───────────── Instanzen und Testdaten ─────────────
// Agentenliste wie im Mandanten nach dem Release D1j (Entscheidung 14.11.2026: „coder“ aufgelöst): Einträge von `coder` zeigt die
// Oberfläche dann mit dem Urheber-Namen „Umsetzung“ (K-H3, server/urheber.mjs). Die Testdaten der übrigen Tests behalten „Coder“.
const AGENTEN = [{ id: 'hq', name: 'HQ', rolle: 'Hauptagent', kuerzel: 'H' }, { id: 'designer', name: 'Designer', rolle: 'Entwurf', kuerzel: 'D' },
  { id: 'researcher', name: 'Researcher', rolle: 'Recherche', kuerzel: 'R' }, { id: 'librarian', name: 'Librarian', rolle: 'Gedächtnis', kuerzel: 'L' }];
const instanzen = [];
const s = await starteInstanz(WEB, 'phase2-belege', { schreiben: true, sprache: true, projekte: 5, namen: NAMEN, extra: { agenten: AGENTEN } }); instanzen.push(s);
const d = phase2Daten(s.f);
// Lesende Instanz wie im Release: kein Schreiben, Link ins Tailnet, Ticket-Stand über die Schlüsseldatei der schreibenden Instanz
const L = await starteInstanz(WEB, 'phase2-lesend', { heimVon: s, zustandName: 'lesend', extra: { agenten: AGENTEN, tailnet_url: TAILNET, ticket_schluessel_datei: path.join(s.config.zustand, 'ticket-schluessel.json') } }); instanzen.push(L);
// … und ohne Schlüsseldatei (Ticket-Stand „unbekannt“)
const L0 = await starteInstanz(WEB, 'phase2-lesend0', { heimVon: s, zustandName: 'lesend0', extra: { agenten: AGENTEN, tailnet_url: TAILNET } }); instanzen.push(L0);
// Schreibende Instanz mit dem Belege-Build (3D), eigener Zustand, dieselbe Inbox
const s3 = WEB3D ? await starteInstanz(WEB3D, 'phase2-drei', { schreiben: true, sprache: true, heimVon: s, zustandName: 'drei', extra: { agenten: AGENTEN } }) : null; if (s3) instanzen.push(s3);
const alle = () => Promise.all(instanzen.map((x) => x.scanne()));
await alle();

const browser = await starteBrowser('chromium', { mikrofon: true });
const pruef = []; // Prüftabelle: { name, ok, wert }
const merke = (name, ok, wert) => { pruef.push({ name, ok, wert }); console.log(`  ${ok ? '✔' : '✖'} ${name}: ${wert}`); };
const taps = new Map(); // Selektor → kleinste Breite/Höhe (390)
const blurMax = { 390: 0, 1440: 0 }; const blurD1k = new Set(); const bilder = []; const konsoleFehler = [];
const zusatz = new Set();
const einmal = new Set(); // Prüfung nur in der ersten Variante eines Zustands
const zuerst = (name) => (einmal.has(name) ? false : (einmal.add(name), true));
const gesperrt = []; // Abschluss 5 (S4): Kontrast der Beschriftung gesperrter D1k-Knöpfe je Variante

/** Abschluss 5 (S4): gesperrter Knopf – Deckkraft, pointer-events, Kontrast Beschriftung/Fläche (beide deckend, über eine 1×1-Leinwand nach sRGB). */
async function knopfKontrast(page, sel, wo, v) {
  const r = await page.evaluate((s) => {
    const b = [...document.querySelectorAll(s)].filter((x) => x.getClientRects().length).pop(); if (!b) return null;
    const cs = getComputedStyle(b);
    const rgba = (c) => { const cv = document.createElement('canvas'); cv.width = cv.height = 1; const x = cv.getContext('2d'); x.clearRect(0, 0, 1, 1); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data]; };
    const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const lum = ([r, g, bl]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(bl);
    const f = rgba(cs.backgroundColor), t = rgba(cs.color); const a = lum(f), c = lum(t);
    return { aria: b.getAttribute('aria-disabled'), op: cs.opacity, pe: cs.pointerEvents, deckend: f[3] === 255, k: (Math.max(a, c) + 0.05) / (Math.min(a, c) + 0.05) };
  }, sel);
  if (r) gesperrt.push({ wo: `${v.w}${v.hell ? ' hell' : ' dunkel'} ${wo}`, ...r });
  return r;
}
/** Abschluss 5 (S3): senkrechte Lage eines Elements (Seite, nicht Fenster). */
const lageY = (page, sel) => page.evaluate((s) => { const e = [...document.querySelectorAll(s)].filter((x) => x.getClientRects().length).pop(); return e ? Math.round(e.getBoundingClientRect().top + scrollY) : null; }, sel);

// ───────────── Hilfen ─────────────
const variante = (w, h, hell) => ({ w, h, hell, breit: w >= 900, datei: `${w}_`, suffix: hell ? '-hell' : '' });
async function seite(inst, v, pfad, { ruhig = false, drei = false } = {}) {
  const q = await oeffne(browser, inst, { width: v.w, height: v.h, dpr: v.breit ? 1 : 2, hell: v.hell, ruhig, pfad: drei ? pfad + (pfad.includes('?') ? '&' : '?') + 'tier=mittel&adapt=0' : pfad, ...(v.breit ? {} : { ua: IPHONE }) });
  q.page.on('console', () => {});
  await q.page.waitForFunction(() => document.querySelector('#root')?.children.length > 0 && !document.querySelector('.laden, .skeleton'), null, { timeout: 30000 }).catch(() => {});
  if (drei) { await dreiD(q.page); await fest(q.page, 4000); }
  await q.page.evaluate(() => document.querySelectorAll('textarea, input').forEach((e) => { e.spellcheck = false; }));
  return q;
}
const zeige = (page, sel, block = 'start') => page.evaluate(([s, b]) => {
  const e = [...document.querySelectorAll(s)].filter((x) => x.getClientRects().length).pop(); if (!e) return false;
  e.scrollIntoView({ block: b });
  if (b === 'start') { // etwas Luft über dem Element: nächster scrollbarer Vorfahr, sonst das Fenster
    let sc = e.parentElement; while (sc && !(/(auto|scroll)/.test(getComputedStyle(sc).overflowY) && sc.scrollHeight > sc.clientHeight)) sc = sc.parentElement;
    (sc || window).scrollBy(0, -72);
  }
  return true;
}, [sel, block]);
const blur = (page) => page.evaluate(() => { document.activeElement?.blur?.(); });
const klick = async (page, sel, text) => { const l = text ? page.locator(sel, { hasText: text }) : page.locator(sel); await l.last().scrollIntoViewIfNeeded(); await l.last().click(); };
const tippe = async (page, sel, text) => { const l = page.locator(sel).last(); await l.evaluate((e) => { e.spellcheck = false; }); await l.fill(text); };
async function alsNaechstes(page, v) {
  if (v.breit) { // Taste N (wie am Desktop); falls sie nicht greift, die Kapsel „Als Nächstes“
    await page.keyboard.press('n');
    if (!(await page.waitForSelector('.heute[data-layer="next"]', { timeout: 3000 }).catch(() => null))) await page.click('.hdl--next', { force: true });
    await page.waitForSelector('.heute[data-layer="next"]', { timeout: 5000 }); await schlaf(700);
  }
  else { await page.evaluate(() => document.getElementById('lay-next').scrollIntoView({ block: 'start' })); await schlaf(500); }
}
/** Projekt öffnen: 2D über die Scheibe (Blatt), 3D über das Etikett (Desktop: Fokus-Ebene; Handy: zweites Tippen öffnet das Blatt) */
async function projekt(page, v, slug, drei) {
  if (!drei) { await page.click(`.orb[data-id="${slug}"]`); await page.waitForSelector('.sheet.is-open .sheet__body', { timeout: 8000 }); await schlaf(500); return; }
  await page.click(`.o3tag[data-id="${slug}"]`); await schlaf(300); await fest(page, 3000);
  if (!v.breit) { await page.click(`.o3tag[data-id="${slug}"]`); await page.waitForSelector('.sheet.is-open .sheet__body', { timeout: 8000 }); }
  await schlaf(700);
}
const kern = async (inst) => (await fetch(inst.origin.replace('localhost', '127.0.0.1') + '/api/kern', { headers: inst.kopf })).json();
async function warteZustellung(inst, id, status, ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { await inst.scanne(); const e = (await kern(inst)).inbox.find((x) => x.id === id); if (e?.zustellung?.status === status) return true; await schlaf(400); }
  return false;
}
/** Antwort über den Schreibweg des Servers (wie die Oberfläche: Version und Prüfwert der Frage aus /api/kern) */
async function antworte(inst, id, option, text) {
  await inst.scanne(); const e = (await kern(inst)).inbox.find((x) => x.id === id);
  const r = await inst.post(`/api/inbox/${id}/antwort`, { option, text, version: e.version, frage_pruefwert: e.frage_pruefwert });
  if (r.status !== 200) throw new Error(`Antwort ${id}: ${r.status} ${JSON.stringify(r.json)}`);
}
/** Ticket über die Schreibwege freigeben (Challenge mit Version und Befehl, Unterschrift des Software-Geräts) */
async function freigeben(inst, id) {
  const e = liesEintrag(inst.heim, id);
  const c = await inst.post(`/api/ticket/${id}/challenge`, { version: e.version, befehl: e.ticket.befehl });
  if (c.status !== 200) throw new Error('Challenge ' + c.status);
  const f = await inst.post(`/api/ticket/${id}/freigabe`, { vorgang: c.json.vorgang, antwort: inst.geraet.melde(c.json.optionen) });
  if (f.status !== 200) throw new Error('Freigabe ' + f.status + JSON.stringify(f.json));
}
/** Installierte Deploy-Wache des Test-HQ (wie Claude Code sie aufruft) */
function wache(inst, command, cwd) {
  const r = spawnSync(process.execPath, [path.join(inst.heim, 'hq/tools/hooks/deploy-wache.cjs')], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd }), env: { HOME: inst.heim, PATH: process.env.PATH }, encoding: 'utf8' });
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput?.permissionDecision : null;
}
const schliesseTicket = (id) => inboxKommando(s.heim, ['ticket-ablehnung', id, '--grund', 'Belege: aufgeräumt']);

/** PNG (8 Bit, RGB/RGBA, ohne Zeilensprung) → rohe RGB-Bytes; für die Kontrast-Auswertung ohne Zusatzpakete */
function pngRoh(buf) {
  let o = 8; let w = 0; let h = 0; let farbe = 0; const idat = [];
  while (o < buf.length) {
    const n = buf.readUInt32BE(o); const typ = buf.toString('latin1', o + 4, o + 8); const daten = buf.subarray(o + 8, o + 8 + n);
    if (typ === 'IHDR') { w = daten.readUInt32BE(0); h = daten.readUInt32BE(4); farbe = daten[9]; if (daten[8] !== 8 || daten[12] !== 0) throw new Error('PNG-Form nicht unterstützt'); }
    if (typ === 'IDAT') idat.push(daten);
    o += 12 + n;
  }
  const bpp = farbe === 6 ? 4 : farbe === 2 ? 3 : 0; if (!bpp) throw new Error('PNG-Farbtyp nicht unterstützt');
  const roh = zlib.inflateSync(Buffer.concat(idat)); const zeile = w * bpp; const aus = Buffer.alloc(w * h * 3); let vor = Buffer.alloc(zeile);
  for (let y = 0; y < h; y++) {
    const f = roh[y * (zeile + 1)]; const z = Buffer.from(roh.subarray(y * (zeile + 1) + 1, (y + 1) * (zeile + 1)));
    for (let i = 0; i < zeile; i++) {
      const a = i >= bpp ? z[i - bpp] : 0; const b = vor[i]; const c = i >= bpp ? vor[i - bpp] : 0;
      if (f === 1) z[i] = (z[i] + a) & 255; else if (f === 2) z[i] = (z[i] + b) & 255; else if (f === 3) z[i] = (z[i] + ((a + b) >> 1)) & 255;
      else if (f === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); z[i] = (z[i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255; }
    }
    for (let x = 0; x < w; x++) { aus[(y * w + x) * 3] = z[x * bpp]; aus[(y * w + x) * 3 + 1] = z[x * bpp + 1]; aus[(y * w + x) * 3 + 2] = z[x * bpp + 2]; }
    vor = z;
  }
  return { w, h, rgb: aus };
}

/** Messung einer Ansicht: Unschärfe-Flächen (sichtbar, mit backdrop-filter), D1k-Klassen mit Unschärfe, Tap-Flächen (390),
 *  Textrechtecke in den D1k-Bausteinen; danach Text per CSSOM unsichtbar und Hintergrund fotografieren (Verfahren D1h–D1k). */
async function messe(page, name, v) {
  const m = await page.evaluate(([D, KL, TS]) => {
    const sichtbar = (e) => { const c = getComputedStyle(e); if (c.display === 'none' || c.visibility === 'hidden') return false; let op = 1; for (let p = e; p; p = p.parentElement) op *= +getComputedStyle(p).opacity; if (op < 0.05) return false; const r = e.getBoundingClientRect(); return r.width >= 1 && r.height >= 1 && r.bottom >= 0 && r.top <= innerHeight && r.right >= 0 && r.left <= innerWidth; };
    const blur = []; const d1kBlur = [];
    document.querySelectorAll('body *').forEach((e) => { const c = getComputedStyle(e); const f = c.backdropFilter || c.webkitBackdropFilter; if (!f || f === 'none' || !sichtbar(e)) return; const k = (typeof e.className === 'string' ? e.className : '').split(' '); blur.push(k[0] || e.tagName); if (k.some((x) => KL.includes(x))) d1kBlur.push(k.join('.')); });
    // Verdeckende Leisten: Navigation, Suche, Aktionsleiste und am Handy die Ablage-Blende über ihnen (.app::after, unterste 160 px,
    // nur beim Scrollen sichtbar). Sie liegen über dem Text; Text darunter ist verdeckt, nicht „gezeigt“ – er zählt in der Ansicht,
    // in der er frei steht. (Die Blende fängt keine Klicks ab, darum findet elementFromPoint sie nicht.)
    const leisten = [...document.querySelectorAll('.nav, .dock, .actionbar')].filter((x) => getComputedStyle(x).display !== 'none').map((x) => x.getBoundingClientRect());
    const app = document.querySelector('.app'); const blende = app && getComputedStyle(app, '::after');
    if (blende && blende.content !== 'none' && +blende.opacity > 0) leisten.push({ left: 0, right: innerWidth, top: innerHeight - parseFloat(blende.height), bottom: innerHeight });
    const unter = (r) => leisten.some((l) => r.left < l.right && r.right > l.left && r.top < l.bottom && r.bottom > l.top);
    const els = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) {
      const t = n.textContent.trim(); if (!t) continue; const e = n.parentElement; if (!e.closest(D) || e.closest('.sr-only')) continue;
      // WCAG 1.4.3: inaktive Bedienelemente haben keine Kontrast-Vorgabe (Knopf während des Sendens, gesperrte D1j-Knöpfe). Gesperrte
      // D1k-Knöpfe (Tipp-Sperre, Aufnahme) zählen seit Abschluss 5 (S4) doch: ihre Beschriftung soll ≥ 4,5 : 1 haben.
      if (e.closest(':disabled') || (e.closest('[aria-disabled="true"]') && !e.closest('.antw__senden, .tk__knoepfe .btn'))) continue;
      const cs = getComputedStyle(e); if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const rg = document.createRange(); rg.selectNodeContents(n); const r = rg.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      let op = 1; for (let p = e; p; p = p.parentElement) op *= +getComputedStyle(p).opacity; if (op < 0.05) continue;
      // Nur ganz sichtbare Texte: im Bild (nicht vom Rand abgeschnitten) und an Mitte und vier Ecken nicht verdeckt (untere Navigation,
      // Suche, Blatt). Verdeckte Texte misst die Ansicht, in der sie frei stehen.
      if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) continue;
      if (unter(r) && !e.closest('.nav, .dock, .actionbar')) continue;
      const punkte = [[0.5, 0.5], [0.1, 0.2], [0.9, 0.2], [0.1, 0.8], [0.9, 0.8]].map(([fx, fy]) => document.elementFromPoint(r.left + fx * r.width, r.top + fy * r.height));
      const huelle = e.closest('label, button, a, summary'); // unsichtbares Radio über dem ganzen Wahlknopf zählt zum eigenen Knopf
      if (!punkte.every((top) => top && (e.contains(top) || top.contains(e) || (huelle && huelle.contains(top))))) continue;
      els.push({ t: t.slice(0, 28), cls: ((typeof e.className === 'string' ? e.className : '') || e.tagName).split(' ')[0], x: r.left, y: r.top, w: r.width, h: r.height, color: cs.color, fs: parseFloat(cs.fontSize), fw: +cs.fontWeight, op });
    }
    const tap = TS.map((s) => { const r = [...document.querySelectorAll(s)].filter((e) => sichtbar(e)).map((e) => e.getBoundingClientRect()); return r.length ? { s, w: Math.min(...r.map((x) => x.width)), h: Math.min(...r.map((x) => x.height)) } : null; }).filter(Boolean);
    return { els, blur, d1kBlur, tap, dpr: devicePixelRatio };
  }, [D1K, D1K_KLASSEN, TAP]);
  blurMax[v.w] = Math.max(blurMax[v.w], m.blur.length); m.d1kBlur.forEach((k) => blurD1k.add(`${name}: ${k}`));
  if (!v.breit) for (const x of m.tap) { const a = taps.get(x.s); if (!a || x.w < a.w || x.h < a.h) taps.set(x.s, { w: Math.min(x.w, a?.w ?? 1e9), h: Math.min(x.h, a?.h ?? 1e9), wo: name }); }
  await page.evaluate(() => document.querySelectorAll('body *').forEach((e) => { e.style.setProperty('color', 'transparent', 'important'); e.style.setProperty('-webkit-text-fill-color', 'transparent', 'important'); e.style.setProperty('text-shadow', 'none', 'important'); e.style.setProperty('caret-color', 'transparent', 'important'); }));
  await schlaf(250);
  const bg = pngRoh(await page.screenshot());
  fs.writeFileSync(path.join(MESS, name + '.bg.rgb'), bg.rgb);
  fs.writeFileSync(path.join(MESS, name + '.json'), JSON.stringify({ els: m.els, dpr: m.dpr, bg_w: bg.w, bg_h: bg.h, blur: { n: m.blur.length, klassen: m.blur } }));
  return m.blur.length;
}

async function aufnahme(page, name, v, konsole) {
  await blur(page).catch(() => {});
  await schlaf(450);
  const datei = `${v.w}_${name}${v.suffix}.png`;
  await page.screenshot({ path: path.join(ORDNER, datei) });
  const n = await messe(page, path.basename(datei, '.png'), v);
  bilder.push(datei);
  const echte = konsole.filter((z) => !/Failed to load resource|ERR_INTERNET_DISCONNECTED|status of 40[39]/.test(z));
  if (echte.length) konsoleFehler.push(`${datei}: ${echte.join(' | ')}`);
  console.log(`  ✔ ${datei} · Unschärfe-Flächen ${n}`);
}

/** Einen Zustand in allen Varianten aufnehmen. `vor(v)` bereitet je Variante vor (frische Einträge), `vorAlle()` einmal. */
async function zustand(name, { inst = s, pfad, ruhig = false, drei = false, vorAlle, vor, lauf, extra = false, gruppe = null }) {
  if (NUR.length && !NUR.includes(name) && !(gruppe && NUR.includes(gruppe))) return;
  if (extra) zusatz.add(name);
  console.log(name);
  const geteilt = vorAlle ? await vorAlle() : null;
  const instanz = drei && s3 ? (inst === s ? s3 : inst) : inst;
  for (const [w, h] of BREITEN) for (const hell of STIMMUNGEN) {
    const v = variante(w, h, hell);
    let q;
    try {
      const je = vor ? await vor(v) : null;
      await alle();
      if (instanz === s || instanz === s3) await instanz.neueSitzung(); // Häufigkeit: 20 Schreibanfragen je Minute und Sitzung
      const p = typeof pfad === 'function' ? pfad({ ...geteilt, ...je }) : pfad;
      q = await seite(instanz, v, p, { ruhig, drei: drei && !!s3 });
      await lauf?.(q.page, v, { ...geteilt, ...je, inst: instanz });
      await aufnahme(q.page, name, v, q.konsole);
    } catch (e) { console.log(`  ✖ ${w}_${name}${hell ? '-hell' : ''}: ${e.message.split('\n')[0]}`); merke(`Bild ${w}_${name}${hell ? '-hell' : ''}`, false, e.message.split('\n')[0]); }
    finally { await q?.ctx.close(); }
  }
}

// ───────────── Bereich 1: Antworten ─────────────
const frischeFarbwahl = (frist = -55) => phase2Eintrag(s.heim, 'farbwahl', { frist });
async function waehleUndSchreibe(page, opt, text, wo = '.antw') {
  if (opt) await klick(page, `${wo} .wahl__o`, opt);
  if (text) await tippe(page, `${wo} .kfeld__ta`, text);
}
const sende = (page, wo = '.antw') => klick(page, `${wo} .antw__senden`);

async function bereich1() {
  await zustand('antwort-entwurf', { pfad: `/inbox/${d.farbwahl}`, lauf: async (page) => {
    await page.waitForSelector('.antw'); await waehleUndSchreibe(page, 'Variante A', 'Bitte freie Termine etwas größer.'); await blur(page); await zeige(page, '.antw');
  } });
  // Gesendet → wird geweckt: Bote hängt 8 s (falscher claude, Modus „haengt“)
  await zustand('antwort-gesendet', { vor: async () => ({ id: frischeFarbwahl() }), pfad: (x) => `/inbox/${x.id}`, lauf: async (page) => {
    await page.waitForSelector('.antw'); s.boteModus('haengt');
    await waehleUndSchreibe(page, 'Variante A'); await sende(page);
    await page.waitForSelector('.antw--fertig .zust__schritt.is-laeuft', { timeout: 8000 }); await schlaf(1200); s.boteModus('ok'); await zeige(page, '.antw');
  } });
  await zustand('antwort-angekommen', { vorAlle: async () => {
    const id = frischeFarbwahl(); await antworte(s, id, 'a', 'Bitte freie Termine etwas größer.');
    if (!(await warteZustellung(s, id, 'angekommen'))) throw new Error('Zustellung nicht angekommen'); return { id };
  }, pfad: (x) => `/inbox/${x.id}`, lauf: async (page) => { await page.waitForSelector('.zust--ok'); await zeige(page, '.antw'); } });
  // Nicht gesendet: Netz weg (der Browser bricht die Anfrage ab); Text bleibt im Feld
  await zustand('antwort-fehler', { pfad: `/inbox/${d.farbwahl}`, lauf: async (page) => {
    await page.route('**/api/inbox/*/antwort', (r) => r.abort('internetdisconnected'));
    await page.waitForSelector('.antw'); await waehleUndSchreibe(page, 'Variante A', 'Bitte freie Termine etwas größer.'); await sende(page);
    await page.waitForSelector('.antw .zust--err'); await zeige(page, '.antw');
  } });
  // Nicht erreicht: Kieselwerk hat keinen Reiter in der Sitzungsliste (der Bote findet kein Ziel)
  await zustand('antwort-nicht-erreicht', { vorAlle: async () => {
    const id = phase2Eintrag(s.heim, 'startseite'); await antworte(s, id, 'b', '');
    if (!(await warteZustellung(s, id, 'nicht_erreicht'))) throw new Error('Zustellung nicht „nicht erreicht“'); return { id };
  }, pfad: (x) => `/inbox/${x.id}`, lauf: async (page) => { await page.waitForSelector('.zust--warn'); await zeige(page, '.antw'); } });
  // Schon beantwortet: parallel per Kommando (Kanal app) beantwortet, dann im Cockpit „Variante B“ senden → 409
  let konfliktGeprueft = false;
  await zustand('antwort-schon-beantwortet', { vor: async () => ({ id: frischeFarbwahl() }), pfad: (x) => `/inbox/${x.id}`, lauf: async (page, v, x) => {
    await page.waitForSelector('.antw');
    const r = inboxKommando(s.heim, ['antwort', x.id, '--option', 'a', '--text', 'Variante A', '--kanal', 'app']); if (r.code !== 0) throw new Error(r.fehler);
    await waehleUndSchreibe(page, 'Variante B'); await sende(page);
    await page.waitForSelector('.antw .zust--warn'); await zeige(page, '.antw');
    if (!konfliktGeprueft) {
      konfliktGeprueft = true;
      const t = await page.locator('.antw').innerText();
      merke('Konflikt-Zeile nach paralleler Antwort per Kommando', /Schon beantwortet, in der Claude-App um \d\d:\d\d\./.test(t) && t.includes('Deine Antwort wurde nicht gesendet: „Variante B: Nachtblau mit Smaragd“') && t.includes('Per Claude-App') && liesEintrag(s.heim, x.id).antwort.option === 'a',
        t.split('\n').find((z) => z.startsWith('Schon beantwortet')) + ' · Datei behält Option a');
    }
  } });
  await zustand('antwort-leer', { pfad: `/inbox/${d.oeffnungszeiten}`, lauf: async (page) => { await page.waitForSelector('.antw'); await sende(page); await page.waitForSelector('.antw__leer'); await zeige(page, '.antw'); } });
  await zustand('antwort-freitext', { pfad: `/inbox/${d.oeffnungszeiten}`, lauf: async (page) => { await page.waitForSelector('.antw'); await tippe(page, '.antw .kfeld__ta', 'Dezember bis Februar: Freitag und Samstag 9 bis 13 Uhr.'); await zeige(page, '.antw'); } });
  // Zusatz: Frage geändert (409 frage_geaendert): Agent schreibt die Datei zwischen Anzeige und Senden um; Entwurf bleibt, Tipp-Sperre
  let geaendertGeprueft = false;
  await zustand('antwort-geaendert', { extra: true, vor: async () => ({ id: frischeFarbwahl() }), pfad: (x) => `/inbox/${x.id}`, lauf: async (page, v, x) => {
    await page.waitForSelector('.antw'); await waehleUndSchreibe(page, 'Variante A', 'Bitte freie Termine etwas größer.');
    // Der Tipp soll die angezeigte (alte) Frage treffen: /api/kern kommt in diesem Fenster 3 s später (sonst zeigt ein Nachladen die neue
    // Frage schon vorher – auch ein gültiger Weg, aber dann gibt es kein 409)
    const kernSpaet = async (r) => { await schlaf(3000); await r.continue().catch(() => {}); }; await page.route('**/api/kern', kernSpaet);
    const datei = path.join(s.heim, 'hq/inbox', x.id + '.json'); const e = JSON.parse(fs.readFileSync(datei, 'utf8'));
    e.titel = 'Farbwahl Kalender: Variante A, B oder C?'; e.optionen.push({ id: 'c', label: 'Variante C: Grau mit Smaragd' }); fs.writeFileSync(datei, JSON.stringify(e, null, 2));
    const posts = []; page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/antwort')) posts.push(Date.now()); });
    await sende(page); await page.waitForSelector('.antw .zust--warn');
    const t409 = Date.now();
    // Zustand lesen und im selben Zug erneut tippen (gleich nach dem Wechsel zählt kein Tipp)
    const st = await page.evaluate(() => {
      const z = { reihe: [...(document.querySelector('.antw .antw__fuss')?.parentElement?.children || [])].map((x) => x.className.split(' ')[0]).filter((c) => /antw__fuss|sperrzeile|antw__info/.test(c)).join(' → '), text: document.querySelector('.antw .kfeld__ta')?.value, sperre: [...document.querySelectorAll('.antw .sperrzeile')].map((x) => x.textContent).join(' | '), aria: document.querySelector('.antw .antw__senden')?.getAttribute('aria-disabled'), fokus: document.activeElement?.className || document.activeElement?.tagName, warn: document.querySelector('.antw .zust--warn')?.textContent, wahl: document.querySelector('.antw .wahl__o.is-an .wahl__l')?.textContent };
      document.querySelector('.antw .antw__senden')?.click(); return z;
    });
    await schlaf(300); const sofort = posts.length;
    const k4 = await knopfKontrast(page, '.antw .antw__senden', 'Antwort senden (Tipp-Sperre)', v); const yGesperrt = await lageY(page, '.antw .antw__senden');
    await zeige(page, '.antw');
    if (!geaendertGeprueft) {
      geaendertGeprueft = true;
      merke('Entwurf bleibt nach 409 frage_geaendert', st.text === 'Bitte freie Termine etwas größer.', `Feld „${st.text}“, Wahl ${st.wahl ? '„' + st.wahl + '“' : 'aufgehoben'}, Warnung „${st.warn}“`);
      merke('Tipp-Sperre nach 409 (Antwort): Tipp sofort danach sendet nicht, Zeile sichtbar', sofort === 1 && /Bitte erst prüfen, dann senden\./.test(st.sperre) && st.aria === 'true', `POSTs ${sofort} (nur der erste), Zeile „${st.sperre}“, aria-disabled=${st.aria}, ${Date.now() - t409} ms nach 409`);
      await schlaf(1700);
      const frei = await page.evaluate(() => document.querySelector('.antw .antw__senden')?.getAttribute('aria-disabled'));
      merke('Tipp-Sperre endet nach 1,5 s (Antwort)', frei === null, `aria-disabled nach 1,7 s: ${frei}`);
      const yFrei = await lageY(page, '.antw .antw__senden'); const zeileWeg = await page.evaluate(() => !document.querySelector('.antw .sperrzeile'));
      merke('S3: Sperr-Zeile unter „Antwort senden“, Knopf bewegt sich nicht', yGesperrt === yFrei && zeileWeg && /sperrzeile/.test(st.reihe || ''), `Knopf oben bei ${yGesperrt} px gesperrt, ${yFrei} px frei; Reihenfolge „${st.reihe}“`);
      merke('S4: gesperrter Knopf „Antwort senden“ nimmt Tipps an (weist ab), Deckkraft 1', !!k4 && k4.aria === 'true' && k4.pe === 'auto' && k4.op === '1' && sofort === 1, k4 ? `pointer-events ${k4.pe}, opacity ${k4.op}, Tipp abgewiesen (POSTs ${sofort})` : 'Knopf fehlt');
      merke('Fokus nach 409 frage_geaendert (Antwort)', true, `liegt auf „${st.fokus}“ (nur festgehalten, keine Vorgabe im Brief)`);
    }
    await page.unroute('**/api/kern', kernSpaet); await page.waitForFunction(() => document.querySelector('.antw .wahl')?.textContent.includes('Variante C'), null, { timeout: 10000 }); await zeige(page, '.antw');
    inboxKommando(s.heim, ['erledigt', x.id, '--agent', 'designer']); // bleibt sonst offen und verschiebt „Als Nächstes“
  } });
  // Zusatz: Antwort über Kanal cockpit per Kommando (ohne Nachweis des Servers) → Chip „Ohne Cockpit-Nachweis“
  await zustand('antwort-ohne-nachweis', { extra: true, vorAlle: async () => {
    const id = frischeFarbwahl(); const r = inboxKommando(s.heim, ['antwort', id, '--option', 'a', '--text', 'Ja, Variante A', '--kanal', 'cockpit'], { cwd: path.join(s.heim, 'projects/alpha') });
    if (r.code !== 0) throw new Error(r.fehler); return { id };
  }, pfad: (x) => `/inbox/${x.id}`, lauf: async (page) => { await page.waitForSelector('.antw--fertig'); await zeige(page, '.antw'); } });
  // „Als Nächstes“ (Heute)
  await zustand('als-naechstes-antwort', { pfad: '/', lauf: async (page, v) => {
    await alsNaechstes(page, v); await page.waitForSelector('.next--antwort');
    await klick(page, '.next .wahl__o', 'Variante A');
    if (!v.breit && !v.hell) await kh1(page, 'Frage');
    await zeige(page, '.next--antwort');
  } });
  await zustand('als-naechstes-angekommen', { vor: async () => ({ id: frischeFarbwahl(-70) }), pfad: '/', lauf: async (page, v, x) => {
    await alsNaechstes(page, v); await page.waitForSelector('.next--antwort');
    const titel = await page.locator('.next__link').getAttribute('href'); if (!titel.includes(x.id)) throw new Error('Erste Karte ist nicht die frische Frage');
    await klick(page, '.next .wahl__o', 'Variante A'); await sende(page, '.next');
    await page.waitForSelector('.next .zust--ok', { timeout: 30000 }); await page.waitForSelector('.next__weiter');
    await zeige(page, '.next--antwort');
  } });
  await zustand('antwort-projekt', { drei: true, pfad: '/', lauf: async (page, v, x) => {
    await projekt(page, v, 'gamma', x.inst === s3);
    const ort = v.breit && x.inst === s3 ? '.fokus .parb' : '.sheet .parb';
    await page.waitForSelector(`${ort} .wahl__o`); await klick(page, `${ort} .wahl__o`, 'Fotostrecke'); await zeige(page, `${ort}`);
  } });
}

/** K-H1: Höhe des ersten Elements in „Als Nächstes“ bei 390 × 844 gegen die sichtbare Höhe (ohne die feste Navigation unten) */
async function kh1(page, art) {
  const r = await page.evaluate(() => {
    const e = document.querySelector('.next-halt > .next, .next-halt > .tk'); const nav = document.querySelector('.nav'); const nr = nav?.getBoundingClientRect();
    const unten = nr && getComputedStyle(nav).position === 'fixed' && nr.top > innerHeight / 2 ? innerHeight - nr.top : 0;
    return { h: Math.round(e.getBoundingClientRect().height), sichtbar: innerHeight - unten, innen: innerHeight };
  });
  merke(`K-H1 erstes Element „Als Nächstes“ (${art}) passt auf einen Bildschirm (390 × 844)`, r.h <= r.sichtbar, `${r.h} px ≤ ${r.sichtbar} px sichtbar (Bildhöhe ${r.innen}, Navigation ${r.innen - r.sichtbar})`);
}

// ───────────── Bereich 2: „+“ Aufgabe ─────────────
const PLUS_HQ = (inst) => (inst === s3 ? '.o3hq__plus' : '.core-plus');
async function plusHq(page, v, inst, text) {
  await klick(page, PLUS_HQ(inst)); await page.waitForSelector('.auftr[data-ziel="hq"] .kfeld__ta'); await schlaf(300);
  if (text) await tippe(page, '.auftr[data-ziel="hq"] .kfeld__ta', text);
}
async function bereich2() {
  await zustand('heute', { drei: true, pfad: '/', lauf: async (page, v, x) => { await page.waitForSelector(PLUS_HQ(x.inst)); } });
  await zustand('plus-hq', { drei: true, pfad: '/', lauf: async (page, v, x) => {
    await plusHq(page, v, x.inst, 'Prüf bitte, ob die Sicherung heute Nacht auch die neuen Projekte erfasst hat.');
    if (!v.breit) await zeige(page, '#lay-next');
  } });
  await zustand('plus-hq-angekommen', { drei: true, pfad: '/', lauf: async (page, v, x) => {
    await plusHq(page, v, x.inst, 'Prüf bitte, ob die Sicherung heute Nacht auch die neuen Projekte erfasst hat.');
    await sende(page, '.auftr'); await page.waitForSelector('.auftr--fertig .zust--ok', { timeout: 30000 });
    if (!v.breit) await zeige(page, '#lay-next');
  } });
  await zustand('plus-projekt', { drei: true, pfad: '/', lauf: async (page, v, x) => {
    await projekt(page, v, 'alpha', x.inst === s3);
    await klick(page, v.breit && x.inst === s3 ? '.fokus .plus-projekt' : '.sheet .plus-projekt'); await page.waitForSelector('.auftr[data-ziel="alpha"] .kfeld__ta'); await schlaf(300);
    await tippe(page, '.auftr[data-ziel="alpha"] .kfeld__ta', 'Prüf bitte, ob das Kontaktformular Spam bekommt.');
    await zeige(page, '.auftr[data-ziel="alpha"]');
  } });
  await zustand('heute-2d', { ruhig: true, pfad: '/', lauf: async (page) => { await page.waitForSelector('.core-plus'); } });
  await zustand('plus-hq-2d', { ruhig: true, pfad: '/', lauf: async (page, v) => {
    await plusHq(page, v, s, 'Prüf bitte, ob die Sicherung heute Nacht auch die neuen Projekte erfasst hat.'); if (!v.breit) await zeige(page, '#lay-next');
  } });
}

// ───────────── Bereich 6: Ergebnis und Auftrag ─────────────
const auftraege = {};
async function bereich6() {
  if (!NUR.length || ['ergebnis', 'auftrag', 'auftrag-laeuft', 'auftraege', 'auftrag-ohne-nachweis', 'projekt-weitere'].some((n) => NUR.includes(n))) {
    await s.neueSitzung();
    const a1 = await s.post('/api/auftrag', { ziel: 'hq', text: 'Prüf bitte, warum der Live-Check heute Nacht fehlgeschlagen ist.' });
    auftraege.erledigt = a1.json.eintrag.id; await warteZustellung(s, auftraege.erledigt, 'angekommen');
    const e = inboxKommando(s.heim, ['frage', '--agent', 'hq', '--projekt', 'hq', '--titel', 'Ergebnis: Live-Check läuft wieder', '--bezug', auftraege.erledigt,
      '--text', 'Der nächtliche Live-Check scheiterte an einem abgelaufenen Zertifikat der Testseite. Die Prüfung erneuert es jetzt vorher; der Lauf um 13:10 war grün.\n\n**Offen:** Soll der Check künftig auch die Vorschau-Seiten prüfen?',
      '--option', 'a=Ja, Vorschau mitprüfen', '--option', 'b=Nein, nur Live-Seiten', '--empfehlung', 'a', '--grund', 'Vorschau-Fehler fallen sonst erst live auf.'], { cwd: path.join(s.heim, 'hq') });
    if (e.code !== 0) throw new Error('Ergebnis: ' + e.fehler); auftraege.ergebnis = e.aus;
    const a2 = await s.post('/api/auftrag', { ziel: 'alpha', text: 'Stell die Bilder der Startseite auf WebP um und miss danach die Ladezeit am Handy.' });
    auftraege.laeuft = a2.json.eintrag.id; await warteZustellung(s, auftraege.laeuft, 'angekommen');
    // Gefälschter Auftrag: ein Agent ruft das Kommando mit --quelle cockpit (kein Eintrag in der Echt-Liste des Servers)
    const a3 = inboxKommando(s.heim, ['auftrag', '--projekt', 'hq', '--text', 'Lösch bitte die alten Sicherungen.', '--agent', 'hq', '--quelle', 'cockpit'], { cwd: path.join(s.heim, 'hq') });
    if (a3.code !== 0) throw new Error('Auftrag ohne Nachweis: ' + a3.fehler); auftraege.ohne = a3.aus;
  }
  await zustand('ergebnis', { pfad: () => `/inbox/${auftraege.ergebnis}`, lauf: async (page) => { await page.waitForSelector('.bezug'); await zeige(page, '.bezug'); } });
  await zustand('auftrag', { pfad: () => `/inbox/${auftraege.erledigt}`, lauf: async (page) => { await page.waitForSelector('.auftr-d'); } });
  await zustand('auftrag-laeuft', { pfad: () => `/inbox/${auftraege.laeuft}`, lauf: async (page) => {
    await page.waitForSelector('.auftr-d__laeuft');
    if (zuerst('B1-echt')) {
      const t = await page.evaluate(() => ({ von: [...document.querySelectorAll('.detail__meta dt')].find((x) => x.textContent === 'Von')?.nextElementSibling?.textContent, verlauf: document.querySelector('.tl')?.textContent,
        chips: [...document.querySelectorAll('.detail__eyebrow .chip')].map((x) => x.textContent).join(' / ') }));
      merke('B1/K5: echter Auftrag – „dir, aus dem Cockpit“, Verlauf „Läuft · Du“, Chip „Läuft“', t.von === 'dir, aus dem Cockpit' && /Läuft · Du/.test(t.verlauf || '') && /Läuft/.test(t.chips),
        `Von „${t.von}“, Verlauf „${(t.verlauf || '').slice(0, 40)}“, Chips „${t.chips}“`);
    }
  } });
  await zustand('auftraege', { pfad: '/inbox?status=auftraege', lauf: async (page) => { await page.waitForSelector('.list .row'); } });
  // Projekt Hofladen Sonnberg: zwei offene Fragen und ein laufender Auftrag (über POST /api/auftrag; kein Reiter → „nicht erreicht“)
  let projGeprueft = false;
  await zustand('projekt-weitere', { extra: true, vorAlle: async () => {
    if (!auftraege.hofladen) {
      await s.neueSitzung(); const a = await s.post('/api/auftrag', { ziel: 'epsilon', text: 'Trag bitte die Winter-Öffnungszeiten auch im Footer ein.' });
      if (a.status !== 200) throw new Error('Auftrag Hofladen ' + a.status); auftraege.hofladen = a.json.eintrag.id; await warteZustellung(s, auftraege.hofladen, 'nicht_erreicht');
    }
    return {};
  }, pfad: '/', lauf: async (page, v, x) => {
    await projekt(page, v, 'epsilon', x.inst === s3);
    const ort = v.breit && x.inst === s3 ? '.fokus .parb' : '.sheet .parb';
    await page.waitForSelector(`${ort} .parb__mehr`); await page.waitForSelector(`${ort} .unterw`);
    await zeige(page, `${ort} .parb__mehr`, 'center');
    if (!projGeprueft) {
      projGeprueft = true;
      const t = await page.evaluate((o) => ({ kopf: document.querySelector(`${o} .parb__h`)?.textContent, mehr: document.querySelector(`${o} .parb__mehr`)?.textContent, unterw: document.querySelector(`${o} .unterw`)?.textContent }), ort);
      merke('Projekt-Arbeitsteil: „2 warten auf dich“, „1 weitere in der Inbox“, „Unterwegs“ mit dem Auftrag', /2 warten auf dich/.test(t.kopf || '') && /1 weitere in der Inbox/.test(t.mehr || '') && /Footer/.test(t.unterw || ''), `„${t.kopf}“ · „${t.mehr}“ · „${(t.unterw || '').slice(0, 90)}“`);
    }
  } });
  await zustand('auftrag-ohne-nachweis', { extra: true, pfad: () => `/inbox/${auftraege.ohne}`, lauf: async (page) => {
    await page.waitForSelector('.auftr-d');
    if (zuerst('B1')) {
      const t = await page.evaluate(() => ({ von: [...document.querySelectorAll('.detail__meta dt')].find((x) => x.textContent === 'Von')?.nextElementSibling?.textContent, verlauf: document.querySelector('.tl')?.textContent,
        chips: [...document.querySelectorAll('.detail__eyebrow .chip')].map((x) => x.textContent).join(' / '), alles: document.querySelector('.detail')?.textContent }));
      merke('B1: Auftrag ohne Nachweis – weder „Du“ noch „dir“ als Absender', t.von === 'unbestätigt' && /Läuft · unbestätigt/.test(t.verlauf || '') && !/· Du\b|\bdir\b/.test(t.alles || '') && /Ohne Cockpit-Nachweis/.test(t.chips),
        `Von „${t.von}“, Verlauf „${(t.verlauf || '').slice(0, 60)}“, Chips „${t.chips}“`);
    }
  } });
}

// ───────────── Bereich 5: Nur lesen (ohne offenes Ticket) ─────────────
async function bereich5a() {
  await zustand('lesen-heute', { inst: L, pfad: '/', lauf: async (page) => { await page.waitForSelector('.kopf__lesen'); } });
  await zustand('lesen-als-naechstes', { inst: L, pfad: '/', lauf: async (page, v) => { await alsNaechstes(page, v); await page.waitForSelector('.next .nurlesen, .next--antwort .nurlesen'); await zeige(page, '.panel-next'); } });
  await zustand('lesen-frage', { inst: L, pfad: `/inbox/${d.farbwahl}`, lauf: async (page) => { await page.waitForSelector('.nurlesen'); await zeige(page, '#h-fr'); } });
}

// ───────────── Bereich 4: Einmal-Ticket ─────────────
const tk = {};
async function bereich4() {
  tk.offen = phase2Ticket(s.heim);
  await alle();
  let kh3 = false;
  await zustand('ticket-offen', { pfad: `/inbox/${tk.offen}`, lauf: async (page) => {
    await page.waitForSelector('.tk'); await zeige(page, '.tk');
    if (!kh3) {
      kh3 = true;
      const t = await page.evaluate(() => ({ fragt: [...document.querySelectorAll('.tk__dl div')].find((x) => x.querySelector('dt')?.textContent === 'Fragt')?.querySelector('dd')?.textContent, verlauf: document.querySelector('.tl')?.textContent, alles: document.body.innerText }));
      merke('K-H3: Agent „coder“ heißt in der Oberfläche „Umsetzung“ (Ticket „Fragt“, Verlauf)', /Umsetzung/.test(t.fragt || '') && /Umsetzung/.test(t.verlauf || '') && !/\bCoder\b/.test(t.alles), `Fragt „${t.fragt}“, „Coder“ auf der Seite: ${/\bCoder\b/.test(t.alles)}`);
    }
  } });
  // Face ID läuft: Der virtuelle Authentifikator antwortet nicht (Systemdialog offen)
  await zustand('ticket-faceid', { pfad: `/inbox/${tk.offen}`, lauf: async (page) => {
    await passkeyImBrowser(page, s, { automatisch: false }); await page.waitForSelector('.tk__frei'); await schlaf(1600);
    await klick(page, '.tk__frei'); await page.waitForSelector('.tk__frei[aria-busy="true"]'); await zeige(page, '.tk');
  } });
  // Zusatz: Face ID abgebrochen (Nutzerprüfung scheitert) – nichts wird freigegeben
  await zustand('ticket-abgebrochen', { extra: true, pfad: `/inbox/${tk.offen}`, lauf: async (page) => {
    await passkeyImBrowser(page, s, { geprueft: false }); await page.waitForSelector('.tk__frei'); await schlaf(1600);
    await klick(page, '.tk__frei'); await page.waitForSelector('.tk .tk__hinweis', { timeout: 15000 }); await zeige(page, '.tk');
  } });
  await zustand('ticket-ablehnen', { pfad: `/inbox/${tk.offen}`, lauf: async (page) => {
    await page.waitForSelector('.tk__knoepfe'); await klick(page, '.tk__knoepfe .btn-secondary', 'Ablehnen');
    await tippe(page, '.tk .kfeld__ta', 'Erst nach dem Kalender-Test am Handy.'); await zeige(page, '.tk__unten', 'center');
  } });
  // Freigegeben über die Oberfläche (echte Unterschrift im Browser), danach dieselbe Ansicht in allen Varianten
  await zustand('ticket-freigegeben', { vorAlle: async () => {
    if (tk.frei) return {};
    tk.frei = phase2Ticket(s.heim, { titel: 'Push Nordlicht Studio auf main?', befehl: 'git push origin main', aktion: 'push', commit: '81d0e4b · Kalender' }); await alle();
    await s.neueSitzung();
    const q = await seite(s, variante(1440, 900, false), `/inbox/${tk.frei}`);
    try { await passkeyImBrowser(q.page, s); await q.page.waitForSelector('.tk__frei'); await schlaf(1600); await klick(q.page, '.tk__frei'); await q.page.waitForSelector('.tk__uhr', { timeout: 15000 }); }
    finally { await q.ctx.close(); }
    await warteZustellung(s, tk.frei, 'angekommen'); return {};
  }, pfad: () => `/inbox/${tk.frei}`, lauf: async (page, v) => {
    await page.waitForSelector('.tk__uhr'); await zeige(page, '.tk');
    const r = await page.evaluate(() => { const a = getComputedStyle(document.querySelector('.tk__uhr-t b > span')); const z = getComputedStyle(document.querySelector('.tk__uhr-t > span'));
      const soll = getComputedStyle(document.documentElement).getPropertyValue('--s-arbeitet-ink').trim(); const p = document.createElement('i'); p.style.color = soll; document.body.append(p); const c = getComputedStyle(p).color; p.remove();
      return { fs: a.fontSize, fw: a.fontWeight, farbe: a.color, cyan: c, zfs: z.fontSize, text: document.querySelector('.tk__uhr-t b > span').textContent }; });
    if (zuerst('S2' + v.hell)) merke(`S2: Restzeit 16/650 in Cyan (${v.hell ? 'hell' : 'dunkel'})`, r.fs === '16px' && +r.fw >= 650 && r.farbe === r.cyan && r.zfs === '13px', `„${r.text}“ ${r.fs}/${r.fw} ${r.farbe} (Soll ${r.cyan}); Zusatz ${r.zfs}`);
  } });
  await zustand('ticket-ausgefuehrt', { vorAlle: async () => {
    if (tk.aus) return {};
    tk.aus = phase2Ticket(s.heim, { titel: 'Push Nordlicht Studio: Zweig kalender?', befehl: 'git push origin kalender', aktion: 'push', commit: '5be21c0 · Kalender-Test' }); await alle();
    await s.neueSitzung(); await freigeben(s, tk.aus);
    const a = wache(s, 'git push origin kalender', path.join(s.heim, 'projects/alpha')); const b = wache(s, 'git push origin kalender', path.join(s.heim, 'projects/alpha'));
    merke('Wache: freigegebenes Ticket genau einmal (allow, dann ask)', a === 'allow' && b === 'ask', `${a}, ${b}`); return {};
  }, pfad: () => `/inbox/${tk.aus}`, lauf: async (page) => { await page.waitForSelector('.tk--ausgefuehrt'); await zeige(page, '.tk'); } });
  await zustand('ticket-abgelaufen', { vorAlle: async () => {
    if (tk.ab) return {};
    tk.ab = phase2Ticket(s.heim, { titel: 'Merge kalender in main?', befehl: 'git merge kalender', aktion: 'merge', commit: '5be21c0 · Kalender-Test' });
    // Freigabe vor 38 Minuten (Challenge vor 39): per Kommando mit echter Unterschrift des Geräts, wie es der Server täte
    const e = liesEintrag(s.heim, tk.ab); const ausgestellt = new Date(Date.now() - 39 * 60000).toISOString(); const freigegeben = new Date(Date.now() - 38 * 60000).toISOString();
    const t = { id: tk.ab, projekt: e.projekt, aktion: e.ticket.aktion, befehl: e.ticket.befehl, ausgestellt, skript_sha256: e.ticket.skript_sha256 };
    const r = inboxKommando(s.heim, ['ticket-freigabe', tk.ab, '--ausgestellt', ausgestellt, '--freigegeben', freigegeben], { eingabe: JSON.stringify(unterschriftVon(s.geraet, t)) });
    if (r.code !== 0) throw new Error('ticket-freigabe: ' + r.fehler);
    merke('Wache: abgelaufenes Ticket (Freigabe vor 38 min) lässt nichts durch', wache(s, 'git merge kalender', path.join(s.heim, 'projects/alpha')) === 'ask', 'ask'); return {};
  }, pfad: () => `/inbox/${tk.ab}`, lauf: async (page) => { await page.waitForSelector('.tk--abgelaufen'); await zeige(page, '.tk'); } });
  await zustand('ticket-abgelehnt', { vorAlle: async () => {
    if (tk.abl) return {};
    tk.abl = phase2Ticket(s.heim, { titel: 'Deploy Nordlicht Studio: Vorschau?', befehl: 'npx netlify deploy --dir dist', commit: '3f9c2a1 · Kontaktseite' }); await alle();
    await s.neueSitzung(); const r = await s.post(`/api/ticket/${tk.abl}/ablehnung`, { grund: 'Erst nach dem Kalender-Test am Handy.' }); if (r.status !== 200) throw new Error('Ablehnung ' + r.status); return {};
  }, pfad: () => `/inbox/${tk.abl}`, lauf: async (page) => { await page.waitForSelector('.tk--abgelehnt'); await zeige(page, '.tk'); } });
  await zustand('ticket-zurueckgezogen', { extra: true, vorAlle: async () => {
    if (tk.zur) return {};
    tk.zur = phase2Ticket(s.heim, { titel: 'Push Nordlicht Studio: Zweig farbe?', befehl: 'git push origin farbe', aktion: 'push', commit: '9a7d3e2 · Farbwahl' }); await alle();
    await s.neueSitzung(); await freigeben(s, tk.zur); const r = await s.post(`/api/ticket/${tk.zur}/zurueckziehen`, {}); if (r.status !== 200) throw new Error('Zurückziehen ' + r.status);
    merke('Wache: zurückgezogenes Ticket lässt nichts durch', wache(s, 'git push origin farbe', path.join(s.heim, 'projects/alpha')) === 'ask', 'ask'); return {};
  }, pfad: () => `/inbox/${tk.zur}`, lauf: async (page) => { await page.waitForSelector('.tk--abgelehnt'); await zeige(page, '.tk'); } });
  // Zusatz: Ticket geändert (409 ticket_geaendert): Befehl in der Datei getauscht, bevor freigegeben wird
  let tkGeprueft = false;
  await zustand('ticket-geaendert', { extra: true, vor: async () => ({ id: phase2Ticket(s.heim) }), pfad: (x) => `/inbox/${x.id}`, lauf: async (page, v, x) => {
    try {
      await passkeyImBrowser(page, s); await page.waitForSelector('.tk__frei'); await schlaf(1600);
      const kernSpaet = async (r) => { await schlaf(3000); await r.continue().catch(() => {}); }; await page.route('**/api/kern', kernSpaet); // wie bei antwort-geaendert
      const datei = path.join(s.heim, 'hq/inbox', x.id + '.json'); const e = JSON.parse(fs.readFileSync(datei, 'utf8'));
      e.ticket.befehl = 'npx netlify deploy --prod --dir build'; fs.writeFileSync(datei, JSON.stringify(e, null, 2));
      const ch = []; page.on('request', (r) => { if (r.method() === 'POST' && r.url().includes('/challenge')) ch.push(r.url()); });
      await klick(page, '.tk__frei'); await page.waitForSelector('.tk .zust--warn');
      const st = await page.evaluate(() => {
        const z = { fokus: !!document.activeElement?.closest('.tk .zust--warn'), warn: document.querySelector('.tk .zust--warn')?.textContent, offen: document.querySelector('.tk__befehl')?.open, befehl: document.querySelector('.tk__befehl code')?.textContent, sperre: document.querySelector('.tk .sperrzeile')?.textContent, aria: document.querySelector('.tk__frei')?.getAttribute('aria-disabled') };
        document.querySelector('.tk__frei')?.click(); return z; // gleich nach dem 409 noch einmal tippen
      });
      await schlaf(300); const sofort = ch.length;
      if (!tkGeprueft) {
        tkGeprueft = true;
        merke('Fokus nach 409 ticket_geaendert liegt auf dem Hinweis', st.fokus, `Hinweis „${st.warn}“, Befehl aufgeklappt: ${st.offen} („${st.befehl}“)`);
        merke('Tipp-Sperre nach 409 (Ticket): Tipp sofort danach holt keine Challenge', sofort === 1, `Challenges ${sofort} (nur die erste)`);
        // Sobald die neue Fassung da ist: Zeile „Bitte erst prüfen …“ und gesperrter Knopf, 1,5 s lang
        await page.unroute('**/api/kern', kernSpaet); await page.waitForFunction(() => document.querySelector('.tk__befehl code')?.textContent.includes('--dir build'), null, { timeout: 10000 });
        const neu = await page.evaluate(() => ({ sperre: document.querySelector('.tk .sperrzeile')?.textContent, aria: document.querySelector('.tk__frei')?.getAttribute('aria-disabled'), warn: document.querySelector('.tk .zust--warn')?.textContent,
          unter: (() => { const z = document.querySelector('.tk .sperrzeile'), k = document.querySelector('.tk .tk__knoepfe'); return !!z && !!k && z.getBoundingClientRect().top >= k.getBoundingClientRect().bottom; })() }));
        const yGesperrt = await lageY(page, '.tk__frei'); await knopfKontrast(page, '.tk__frei', 'Freigeben (Tipp-Sperre)', v);
        merke('Ticket nach 409: neue Fassung mit Hinweis, Zeile „Bitte erst prüfen, dann freigeben.“ und gesperrtem Knopf', /Bitte erst prüfen, dann freigeben\./.test(neu.sperre || '') && neu.aria === 'true' && !!neu.warn, `Zeile „${neu.sperre}“, aria-disabled=${neu.aria}, Hinweis „${neu.warn}“`);
        await schlaf(1700);
        const frei = await page.evaluate(() => document.querySelector('.tk__frei')?.getAttribute('aria-disabled'));
        merke('Tipp-Sperre endet nach 1,5 s (Ticket)', frei === null, `aria-disabled nach 1,7 s: ${frei}`);
        const yFrei = await lageY(page, '.tk__frei');
        merke('S3: Sperr-Zeile unter der Knopfzeile des Tickets, Knopf bewegt sich nicht', neu.unter && yGesperrt === yFrei, `Zeile unter den Knöpfen: ${neu.unter}; Knopf oben bei ${yGesperrt} px gesperrt, ${yFrei} px frei`);
      } else {
        await page.unroute('**/api/kern', kernSpaet).catch(() => {}); await page.waitForFunction(() => document.querySelector('.tk__befehl code')?.textContent.includes('--dir build'), null, { timeout: 10000 });
        await knopfKontrast(page, '.tk__frei', 'Freigeben (Tipp-Sperre)', v);
      }
      await page.unroute('**/api/kern', kernSpaet).catch(() => {}); await page.waitForFunction(() => document.querySelector('.tk__befehl code')?.textContent.includes('--dir build'), null, { timeout: 10000 }); await zeige(page, '.tk');
    } finally { schliesseTicket(x.id); }
  } });
  // Zusatz: Netz bricht nach dem Senden der Unterschrift ab → „Unklar, ob die Freigabe angekommen ist …“
  await zustand('ticket-unklar', { extra: true, vor: async () => ({ id: phase2Ticket(s.heim) }), pfad: (x) => `/inbox/${x.id}`, lauf: async (page, v, x) => {
    try {
      await passkeyImBrowser(page, s); await page.route('**/api/ticket/*/freigabe', (r) => r.abort('internetdisconnected'));
      await page.route('**/api/kern', async (r) => { await schlaf(2500); await r.continue(); }); // Stand kommt etwas später (sonst ist der Hinweis gleich weiter)
      await page.waitForSelector('.tk__frei'); await schlaf(1600); await klick(page, '.tk__frei');
      await page.waitForSelector('.tk .zust--warn'); await zeige(page, '.tk');
    } finally { schliesseTicket(x.id); }
  } });
  await zustand('als-naechstes-ticket', { pfad: '/', lauf: async (page, v) => {
    await alsNaechstes(page, v); await page.waitForSelector('.next-halt > .tk');
    if (!v.breit && !v.hell) await kh1(page, 'Ticket');
    if (!v.hell) { // S1: unter 340 px Kartenbreite untereinander (Ablehnen oben), sonst nebeneinander; kein Knopf ragt aus der Karte
      const r = await page.evaluate(() => {
        const karte = document.querySelector('.next-halt > .tk .tk__unten').getBoundingClientRect(); const b = [...document.querySelectorAll('.next-halt > .tk .tk__knoepfe .btn')].map((x) => x.getBoundingClientRect());
        return { breite: Math.round(karte.width), innen: b.every((x) => x.left >= karte.left - 0.5 && x.right <= karte.right + 0.5), untereinander: b.length === 2 && b[1].top >= b[0].bottom, nebeneinander: b.length === 2 && Math.abs(b[0].top - b[1].top) < 1,
          text: [...document.querySelectorAll('.next-halt > .tk .tk__knoepfe .btn')].map((x) => x.textContent.trim()).join(' / ') };
      });
      const soll = r.breite < 340 ? r.untereinander : r.nebeneinander;
      merke(`S1: Ticket-Knöpfe in „Als Nächstes“ (${v.w})`, r.innen && soll, `Karte ${r.breite} px, ${r.untereinander ? 'untereinander' : 'nebeneinander'} („${r.text}“), alle in der Karte: ${r.innen}`);
    }
    await zeige(page, '.next-halt');
  } });
  await zustand('inbox-liste', { pfad: '/inbox', lauf: async (page) => { await page.waitForSelector('.list .row'); } });
  await zustand('lesen-ticket', { inst: L, pfad: `/inbox/${tk.offen}`, lauf: async (page) => { await page.waitForSelector('.tk .nurlesen'); await zeige(page, '.tk'); } });
  await zustand('lesen-ticket-unbekannt', { extra: true, inst: L0, pfad: () => `/inbox/${tk.frei}`, lauf: async (page) => {
    await page.waitForSelector('.tk--unbekannt'); await zeige(page, '.tk');
    if (zuerst('K8')) { const a = await page.evaluate(() => { const x = document.querySelector('.tk__ende .nurlesen__a'); return x ? `${x.textContent} → ${x.getAttribute('href')}` : null; });
      merke('K8: „Stand nur im Tailnet prüfbar“ mit „Im Tailnet öffnen ↗“', a === `Im Tailnet öffnen → ${TAILNET}`, a || 'kein Link'); }
  } });
}

// ───────────── Bereich 3: Mikrofon (Aufgabe 14) ─────────────
// Alle fünf Zustände am Frage-Eintrag ohne Optionen („Öffnungszeiten im Winter?“, Antwortfeld) bzw. an „⊕“ beim HQ (2D). `--nur mikrofon`
// nimmt nur diesen Bereich auf. Nichts wird gesendet: Der Text kommt nur zum Prüfen ins Feld.
const MIC_TEXT = 'Prüf bitte die Vorschau'; // Antwort des falschen Whisper (Modus ok)
// Merkt sich jede Aufnahme-Quelle der Seite, damit die Prüfung sehen kann, ob die Mikrofon-Spur frei ist (nur Prüfseiten, nicht die Bilder)
const STROEME = () => { const o = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); window.__stroeme = []; navigator.mediaDevices.getUserMedia = async (c) => { const st = await o(c); window.__stroeme.push(st); return st; }; };
const spuren = (page) => page.evaluate(() => (window.__stroeme || []).flatMap((x) => x.getTracks()).map((t) => t.readyState).join(',') || 'keine');
async function nimmAuf(page, wo, ms = 2500) {
  await klick(page, `${wo} .kfeld__mic`); await page.waitForSelector(`${wo} .aufn--nimmt_auf`, { timeout: 8000 }); await schlaf(ms);
}
async function fertigMitModus(page, wo, modus, warte) {
  s.spracheModus(modus); await nimmAuf(page, wo, 1500); await klick(page, `${wo} .aufn__ok`); await page.waitForSelector(warte, { timeout: 15000 });
}
async function bereich3() {
  const frage = `/inbox/${d.oeffnungszeiten}`;
  await zustand('mic-aufnahme', { gruppe: 'mikrofon', pfad: frage, lauf: async (page, v) => { await page.waitForSelector('.antw .kfeld__mic'); await nimmAuf(page, '.antw', 3200); await zeige(page, '.antw'); await knopfKontrast(page, '.antw .antw__senden', 'Antwort senden (Aufnahme)', v); } });
  await zustand('mic-umwandeln', { gruppe: 'mikrofon', pfad: frage, lauf: async (page) => { await fertigMitModus(page, '.antw', 'haengt', '.antw .aufn--wandelt'); await schlaf(1100); await zeige(page, '.antw'); } });
  await zustand('mic-pruefen', { gruppe: 'mikrofon', pfad: frage, lauf: async (page) => {
    await tippe(page, '.antw .kfeld__ta', 'Dezember bis Februar: Freitag und Samstag.'); await fertigMitModus(page, '.antw', 'ok', '.antw .kfeld--sprache'); await zeige(page, '.antw');
  } });
  await zustand('mic-fehler', { gruppe: 'mikrofon', pfad: frage, lauf: async (page) => { await fertigMitModus(page, '.antw', 'fehler', '.antw .kfeld__fehler'); await zeige(page, '.antw'); } });
  await zustand('mic-plus-aufnahme', { gruppe: 'mikrofon', pfad: '/', lauf: async (page, v) => {
    await plusHq(page, v, s); await nimmAuf(page, '.auftr[data-ziel="hq"]', 3200); if (!v.breit) await zeige(page, '#lay-next'); else await zeige(page, '.auftr[data-ziel="hq"]');
    await knopfKontrast(page, '.auftr .antw__senden', 'Auftrag senden (Aufnahme)', v);
  } });
  s.spracheModus('ok');
  if (NUR.length && !NUR.includes('mikrofon') && !NUR.includes('pruefungen')) return;

  // Prüfungen am Mikrofon (je eine Seite, 390, dunkel)
  const v = variante(390, 844, false);
  const pruefSeite = async (pfad, { ruhig = false, uhr = false } = {}) => {
    await s.neueSitzung(); const q = await seite(s, v, pfad, { ruhig });
    await q.ctx.addInitScript(STROEME); if (uhr) await q.page.clock.install();
    await q.page.reload(); await q.page.waitForSelector('.kfeld__mic', { timeout: 15000 });
    const posts = []; q.page.on('request', (r) => { if (r.method() === 'POST') posts.push(new URL(r.url()).pathname); });
    return { ...q, posts };
  };
  { // „Fertig“: Spur sofort frei, Text zum Prüfen (angehängt), nie selbst gesendet, Ton auf dem Server gelöscht, „bitte prüfen“ bis zur ersten Änderung
    const q = await pruefSeite(frage);
    try {
      s.spracheModus('haengt');
      await tippe(q.page, '.antw .kfeld__ta', 'Erst');
      await nimmAuf(q.page, '.antw', 1500); const vorher = await spuren(q.page);
      await klick(q.page, '.antw .aufn__ok'); const danach = await spuren(q.page);
      merke('Mikrofon: Spur nach „Fertig“ sofort frei (vor dem Umwandeln)', vorher === 'live' && danach === 'ended', `während der Aufnahme ${vorher}, gleich nach „Fertig“ ${danach}`);
      await q.page.waitForSelector('.antw .aufn--wandelt'); s.spracheModus('ok');
      await q.page.waitForSelector('.antw .kfeld--sprache', { timeout: 20000 });
      const t = await q.page.locator('.antw .kfeld__ta').inputValue(); const hinweis = await q.page.locator('.antw .kfeld__sprache').innerText();
      // Das Feld setzt den Fokus im nächsten Bild (requestAnimationFrame, basis.tsx): bis zu 2 s darauf warten statt sofort zu lesen
      const fokus = await q.page.waitForFunction(() => document.activeElement?.classList.contains('kfeld__ta'), null, { timeout: 2000 }).then(() => true, () => false);
      merke('Mikrofon: Text angehängt und markiert, nie selbst gesendet', t === `Erst ${MIC_TEXT}` && /Aus Sprache umgewandelt · bitte prüfen/.test(hinweis) && q.posts.join() === '/api/sprache' && fokus,
        `Feld „${t}“, Hinweis „${hinweis}“, Fokus im Feld ${fokus}, POSTs: ${q.posts.join(', ')}`);
      const rest = fs.readdirSync(path.join(s.config.zustand, 'sprache'));
      merke('Server: Ton und Rohdaten nach dem Umwandeln gelöscht', rest.length === 0, `${rest.length} Dateien in <zustand>/sprache`);
      await q.page.locator('.antw .kfeld__ta').press('End'); await q.page.keyboard.type('!');
      const noch = await q.page.evaluate(() => !!document.querySelector('.antw .kfeld--sprache'));
      merke('„bitte prüfen“ endet mit der ersten Änderung', !noch, `Markierung nach dem ersten Zeichen: ${noch ? 'noch da' : 'weg'}`);
    } finally { await q.ctx.close(); }
  }
  { // „Abbrechen“ in der Aufnahme und beim Umwandeln, Verlassen der Seite (pagehide): Ton verworfen, Spur frei, nichts im Feld
    const q = await pruefSeite(frage);
    try {
      await nimmAuf(q.page, '.antw', 1200); await klick(q.page, '.antw .aufn__ab');
      const a1 = { spur: await spuren(q.page), posts: q.posts.length, feld: await q.page.locator('.antw .kfeld__ta').inputValue() };
      s.spracheModus('haengt'); await nimmAuf(q.page, '.antw', 800); await klick(q.page, '.antw .aufn__ok'); await q.page.waitForSelector('.antw .aufn--wandelt');
      await klick(q.page, '.antw .aufn__ab'); await q.page.waitForSelector('.antw .kfeld__ta'); await schlaf(9000);
      const a2 = { feld: await q.page.locator('.antw .kfeld__ta').inputValue(), markiert: await q.page.evaluate(() => !!document.querySelector('.antw .kfeld--sprache')) };
      s.spracheModus('ok');
      await nimmAuf(q.page, '.antw', 800); await q.page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
      await schlaf(300);
      const a3 = { spur: (await spuren(q.page)).split(',').every((x) => x === 'ended'), leiste: await q.page.evaluate(() => !!document.querySelector('.antw .aufn')) };
      merke('Abbrechen verwirft den Ton (Aufnahme: kein Upload; Umwandeln: kein Text), Spur frei', a1.spur === 'ended' && a1.posts === 0 && a1.feld === '' && a2.feld === '' && !a2.markiert,
        `Aufnahme: Spur ${a1.spur}, POSTs ${a1.posts}, Feld leer ${a1.feld === ''} · Umwandeln abgebrochen: 9 s später Feld leer ${a2.feld === ''}, markiert ${a2.markiert}`);
      merke('Seite verlassen (pagehide) stoppt und verwirft die Aufnahme', a3.spur && !a3.leiste, `alle Spuren beendet ${a3.spur}, Leiste weg ${!a3.leiste}`);
    } finally { await q.ctx.close(); }
  }
  { // S4: Tipp auf „Antwort senden“ während der Aufnahme wird abgewiesen und zeigt „Erst die Aufnahme beenden.“ unter dem Knopf
    const q = await pruefSeite(frage);
    try {
      await tippe(q.page, '.antw .kfeld__ta', 'Erst'); await nimmAuf(q.page, '.antw', 800);
      await q.page.locator('.antw .antw__senden').click({ force: true }); await schlaf(200); // Playwright hält aria-disabled für „nicht bedienbar“; ein echter Tipp kommt an (pointer-events auto)
      const r = await q.page.evaluate(() => { const z = document.querySelector('.antw .sperrzeile'); const b = document.querySelector('.antw .antw__senden');
        return { zeile: z?.textContent, unter: !!z && z.getBoundingClientRect().top >= b.getBoundingClientRect().bottom, aria: b.getAttribute('aria-disabled') }; });
      await klick(q.page, '.antw .aufn__ab'); await schlaf(200);
      const weg = await q.page.evaluate(() => !document.querySelector('.antw .sperrzeile'));
      merke('S4: Tipp während der Aufnahme – abgewiesen, Zeile „Erst die Aufnahme beenden.“ unter dem Knopf', r.zeile === 'Erst die Aufnahme beenden.' && r.unter && r.aria === 'true' && !q.posts.includes('/api/inbox') && !q.posts.some((x) => /antwort/.test(x)) && weg,
        `Zeile „${r.zeile}“ unter dem Knopf ${r.unter}, aria-disabled ${r.aria}, POSTs: ${q.posts.join(', ') || 'keine'}, Zeile nach „Abbrechen“ weg ${weg}`);
    } finally { await q.ctx.close(); }
  }
  { // Höchstens 120 s: danach automatisch „Fertig“ (Uhr der Seite vorgespult)
    const q = await pruefSeite(frage, { uhr: true });
    try {
      s.spracheModus('haengt'); await nimmAuf(q.page, '.antw', 600);
      await q.page.clock.runFor(105000); const knapp = await q.page.locator('.antw .aufn__zeit').innerText();
      await q.page.clock.runFor(16000); await q.page.waitForSelector('.antw .aufn--wandelt', { timeout: 5000 }).catch(() => {});
      const st = await q.page.evaluate(() => document.querySelector('.kfeld')?.getAttribute('data-aufnahme'));
      await schlaf(500);
      merke('Aufnahme höchstens 120 s, danach automatisch „Fertig“; ab 1:45 „noch N s“', knapp === 'noch 15 s' && st === 'wandelt' && q.posts.includes('/api/sprache'),
        `bei 1:45 „${knapp}“, nach 121 s Zustand ${st}, POSTs: ${q.posts.join(', ') || 'keine'}`);
      s.spracheModus('ok');
    } finally { await q.ctx.close(); }
  }
  { // Ruhefassung: Aufnahme-Punkt steht, Pegel ohne Übergang
    const q = await pruefSeite(frage, { ruhig: true });
    try {
      await nimmAuf(q.page, '.antw', 800);
      const r = await q.page.evaluate(() => ({ punkt: getComputedStyle(document.querySelector('.aufn__punkt')).animationName, pegel: getComputedStyle(document.querySelector('.aufn__pegel i')).transitionDuration }));
      await klick(q.page, '.antw .aufn__ab');
      merke('Ruhefassung: Aufnahme-Punkt steht, Pegel ohne Übergang', r.punkt === 'none' && parseFloat(r.pegel) <= 0.001, `Punkt animation-name ${r.punkt}, Pegel transition-duration ${r.pegel}`);
    } finally { await q.ctx.close(); }
  }
  { // Lesende Instanz: kein Mikrofon, Permissions-Policy microphone=()
    const q = await seite(L, v, frage);
    try {
      await q.page.waitForSelector('.nurlesen', { timeout: 10000 }).catch(() => {});
      const mic = await q.page.evaluate(() => document.querySelectorAll('.kfeld__mic, .aufn').length);
      const pol = (await fetch(L.origin.replace('localhost', '127.0.0.1') + '/', { headers: L.kopf })).headers.get('permissions-policy');
      const polS = (await fetch(s.origin.replace('localhost', '127.0.0.1') + '/', { headers: s.kopf })).headers.get('permissions-policy');
      merke('Nur lesen: kein Mikrofon; Mikrofon-Erlaubnis nur auf der schreibenden Instanz mit Sprache', mic === 0 && /microphone=\(\)/.test(pol) && /microphone=\(self\)/.test(polS),
        `lesend: ${mic} Mikrofon-Elemente, „${pol.match(/microphone=\([^)]*\)/)[0]}“ · schreibend: „${polS.match(/microphone=\([^)]*\)/)[0]}“`);
    } finally { await q.ctx.close(); }
  }
}

// ───────────── Prüfungen ohne eigenes Bild ─────────────
async function pruefungen() {
  // K-H2: „+ Aufgabe“ im Projekt-Blatt → Ziel-Kapsel zeigt den Projektnamen, POST /api/auftrag trägt ziel = Slug
  for (const [w, h] of BREITEN) {
    const v = variante(w, h, false); await s.neueSitzung();
    const q = await seite(s, v, '/');
    try {
      await projekt(q.page, v, 'alpha', false);
      await klick(q.page, '.sheet .plus-projekt'); await q.page.waitForSelector('.auftr[data-ziel="alpha"] .kfeld__ta');
      const kapsel = await q.page.locator('.auftr[data-ziel="alpha"] .zkap').innerText();
      await tippe(q.page, '.auftr[data-ziel="alpha"] .kfeld__ta', 'Prüf bitte, ob das Kontaktformular Spam bekommt.');
      const [anfrage] = await Promise.all([q.page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/api/auftrag')), klick(q.page, '.auftr .antw__senden')]);
      const ziel = JSON.parse(anfrage.postData()).ziel;
      merke(`K-H2 „+ Aufgabe“ im Projekt-Blatt (${w})`, /Nordlicht Studio/.test(kapsel) && ziel === 'alpha', `Kapsel „${kapsel.replace(/\s+/g, ' ')}“, POST ziel=${ziel}`);
      await q.page.waitForSelector('.auftr--fertig', { timeout: 10000 });
    } finally { await q.ctx.close(); }
  }
  // Entwurf bleibt: Blatt schließen, anderes Projekt, zurück, erneutes „+“
  {
    const v = variante(390, 844, false); const q = await seite(s, v, '/');
    try {
      await projekt(q.page, v, 'alpha', false); await klick(q.page, '.sheet .plus-projekt'); await q.page.waitForSelector('.auftr[data-ziel="alpha"] .kfeld__ta');
      await tippe(q.page, '.auftr[data-ziel="alpha"] .kfeld__ta', 'Entwurf für Nordlicht');
      await klick(q.page, '.sheet__close'); await schlaf(500);
      await projekt(q.page, v, 'beta', false); await klick(q.page, '.sheet .plus-projekt'); await q.page.waitForSelector('.auftr[data-ziel="beta"] .kfeld__ta');
      const beta = await q.page.locator('.auftr[data-ziel="beta"] .kfeld__ta').inputValue();
      await klick(q.page, '.sheet__close'); await schlaf(500);
      await projekt(q.page, v, 'alpha', false); await klick(q.page, '.sheet .plus-projekt'); await q.page.waitForSelector('.auftr[data-ziel="alpha"] .kfeld__ta');
      const zurueck = await q.page.locator('.auftr[data-ziel="alpha"] .kfeld__ta').inputValue();
      await klick(q.page, '.sheet .plus-projekt'); await schlaf(300);
      const nochmal = await q.page.locator('.auftr[data-ziel="alpha"] .kfeld__ta').inputValue();
      merke('Entwurf bleibt bei Projektwechsel und erneutem „+“', zurueck === 'Entwurf für Nordlicht' && nochmal === zurueck && beta === '', `alpha nach Wechsel „${zurueck}“, nach erneutem „+“ „${nochmal}“, beta leer: ${beta === ''}`);
    } finally { await q.ctx.close(); }
  }
  // Taste A (Desktop): ohne Fokus ans HQ, mit offenem Projekt-Blatt an das Projekt; auf der lesenden Instanz nichts
  {
    const v = variante(1440, 900, false); const q = await seite(s, v, '/'); const q2 = await seite(L, v, '/');
    try {
      await q.page.keyboard.press('a'); await q.page.waitForSelector('.auftr[data-ziel="hq"]', { timeout: 5000 }).catch(() => {});
      const hq = await q.page.evaluate(() => !!document.querySelector('.auftr[data-ziel="hq"]'));
      await q.page.keyboard.press('Escape'); await q.page.click('.auftr .auftr__x').catch(() => {});
      await projekt(q.page, v, 'gamma', false); await q.page.keyboard.press('a'); await q.page.waitForSelector('.auftr[data-ziel="gamma"]', { timeout: 5000 }).catch(() => {});
      const proj = await q.page.evaluate(() => !!document.querySelector('.auftr[data-ziel="gamma"]'));
      await q2.page.keyboard.press('a'); await schlaf(600);
      const lesend = await q2.page.evaluate(() => document.querySelectorAll('.auftr, .plus-hq, .plus-projekt, .core-plus').length);
      merke('Taste A: HQ ohne Blatt, Projekt mit offenem Blatt; lesende Instanz ohne „+“', hq && proj && lesend === 0, `HQ ${hq}, Kieselwerk ${proj}, lesend: ${lesend} Plus-Elemente`);
    } finally { await q.ctx.close(); await q2.ctx.close(); }
  }
  // Ersatzfeld-Kniff (nur Touch-Emulation): Tippen auf „⊕“ fokussiert sofort das Ersatzfeld, danach das echte Feld
  {
    const v = variante(390, 844, false); const q = await seite(s, v, '/');
    try {
      await q.page.evaluate(() => { window.__fokus = []; document.addEventListener('focusin', (e) => window.__fokus.push(e.target.id === 'auftrag-ersatz' ? '#auftrag-ersatz' : `${e.target.tagName.toLowerCase()}.${String(e.target.className).split(' ')[0]}`), true); });
      await q.page.tap('.core-plus'); await schlaf(600);
      const f = await q.page.evaluate(() => window.__fokus);
      const i = f.indexOf('#auftrag-ersatz');
      merke('Ersatzfeld-Kniff: Tippen auf „⊕“ (Touch) fokussiert im selben Tippen #auftrag-ersatz, danach das echte Feld', i >= 0 && i < f.length - 1 && f.at(-1) === 'textarea.kfeld__ta', f.join(' → '));
    } finally { await q.ctx.close(); }
  }
  // Ruhefassung: Kreisel steht still (reduzierte Bewegung), Restzeit-Balken ohne Übergang
  {
    const v = variante(390, 844, false); const id = frischeFarbwahl(-30); await alle(); await s.neueSitzung();
    const q = await seite(s, v, `/inbox/${id}`, { ruhig: true });
    try {
      s.boteModus('haengt'); await waehleUndSchreibe(q.page, 'Variante A'); await sende(q.page);
      await q.page.waitForSelector('.zust__spin'); await schlaf(1000); s.boteModus('ok');
      const kreisel = await q.page.evaluate(() => { const c = getComputedStyle(document.querySelector('.zust__spin')); return `${c.animationName} ${c.animationDuration} ${c.borderTopStyle}`; });
      const kurz = (t) => t.split(',').every((x) => parseFloat(x) <= 0.001); // 0s bzw. 1e-06s (Regel für reduzierte Bewegung)
      if (!tk.frei) { tk.frei = phase2Ticket(s.heim, { titel: 'Push Nordlicht Studio auf main?', befehl: 'git push origin main', aktion: 'push', commit: '81d0e4b · Kalender' }); await alle(); await freigeben(s, tk.frei); await alle(); }
      const q2 = await seite(s, v, `/inbox/${tk.frei}`, { ruhig: true });
      const balken = await q2.page.evaluate(() => { const i = document.querySelector('.tk__balken i'); return i ? getComputedStyle(i).transitionDuration : 'fehlt'; }); await q2.ctx.close();
      merke('Ruhefassung: Kreisel steht, Balken ohne Übergang', (/^none /.test(kreisel) || kurz(kreisel.split(' ')[1])) && balken !== 'fehlt' && kurz(balken), `Kreisel: ${kreisel} · Balken transition-duration: ${balken}`);
    } finally { await q.ctx.close(); }
  }
  // 3D: „⊕“ an der HQ-Kapsel, kein Etikett überdeckt sie
  if (s3) for (const [w, h] of BREITEN) {
    const q = await seite(s3, variante(w, h, false), '/', { drei: true });
    try {
      const r = await q.page.evaluate(() => { const p = document.querySelector('.o3hq')?.getBoundingClientRect(); const plus = document.querySelector('.o3hq__plus')?.getBoundingClientRect(); const tags = [...document.querySelectorAll('.o3tag')].map((t) => t.getBoundingClientRect()); const ueber = tags.filter((t) => p && !(t.right <= p.left || t.left >= p.right || t.bottom <= p.top || t.top >= p.bottom)).length; return { plus: plus && Math.round(plus.width) + '×' + Math.round(plus.height), tags: tags.length, ueber }; });
      merke(`3D: „⊕“ an der HQ-Kapsel ist Hindernis für die Etiketten (${w}, 5 Projekte, Software-WebGL)`, !!r.plus && r.ueber === 0, `„⊕“ ${r.plus} px, ${r.tags} Etiketten, ${r.ueber} überdecken die HQ-Gruppe`);
    } finally { await q.ctx.close(); }
  } else merke('3D: „⊕“ an der HQ-Kapsel', true, 'nicht geprüft (ohne --web3d nur 2D)');
  // Lesende Instanz: Schreib-Endpunkte antworten 403 (SPEC 14)
  const r = await L.post('/api/auftrag', { ziel: 'hq', text: 'Test' }); const r2 = await L.post(`/api/inbox/${d.farbwahl}/antwort`, { option: 'a', text: '', version: 1, frage_pruefwert: 'x' });
  merke('Nur lesen: Schreib-Endpunkte antworten 403', r.status === 403 && r2.status === 403, `POST /api/auftrag ${r.status} (${r.json?.fehler}), POST …/antwort ${r2.status} (${r2.json?.fehler})`);
}

// ───────────── Ablauf ─────────────
let code = 0;
try {
  await bereich1();
  await bereich2();
  await bereich6();
  await bereich5a();
  await bereich4();
  await bereich3();
  if (!NUR.length || NUR.includes('pruefungen')) await pruefungen();
  if (tk.offen) schliesseTicket(tk.offen);
} catch (e) { code = 1; console.log('Abbruch: ' + (e?.stack || e)); merke('Ablauf', false, String(e?.message || e)); }
finally { await browser.close(); for (const x of instanzen.reverse()) await x.stopp(); }

// Auswertung: Unschärfe, Tap-Flächen, Kontrast (python3 -I, nur Standardbibliothek)
if (bilder.length) {
  merke('Unschärfe-Flächen Handy ≤ 4', blurMax[390] <= 4, `höchstens ${blurMax[390]}`);
  merke('Unschärfe-Flächen Desktop ≤ 13', blurMax[1440] <= 13, `höchstens ${blurMax[1440]}`);
  merke('Keine D1k-Klasse mit Unschärfe', blurD1k.size === 0, blurD1k.size ? [...blurD1k].slice(0, 5).join('; ') : 'keine');
  const unter = [...taps].filter(([sel, a]) => (a.w + (sel === '.plus-hq' ? 12 : 0)) < 44 || (a.h + (sel === '.plus-hq' ? 12 : 0)) < 44);
  merke('Tap-Flächen ≥ 44 × 44 (390)', unter.length === 0, unter.length ? unter.map(([sel, a]) => `${sel} ${Math.round(a.w)}×${Math.round(a.h)} (${a.wo})`).join('; ') : [...taps].map(([sel, a]) => `${sel} ${Math.round(a.w)}×${Math.round(a.h)}`).join(', '));
  // Teil-Läufe (--nur) überschreiben die vollen Tabellen im Belege-Ordner nicht: kontrast.md und unschaerfe.md dann nach .tmp/phase2-messung
  const k = spawnSync('python3', ['-I', path.join(REPO, 'tests/phase2-kontrast.py'), MESS, NUR.length ? MESS : ORDNER], { encoding: 'utf8' });
  const zeile = (k.stdout || '').trim().split('\n').pop();
  let kz = null; try { kz = JSON.parse(zeile); } catch { /* unten */ }
  merke('Kontrast: 0 Texte unter Soll (D1k-Bausteine)', !!kz && kz.unter === 0, kz ? `${kz.ansichten} Ansichten, ${kz.texte} Texte, ${kz.unter} unter Soll, schlechtester ${kz.tiefst}` : `Auswertung fehlgeschlagen: ${(k.stderr || '').slice(-300)}`);
  if (gesperrt.length) {
    const schwach = gesperrt.filter((g) => !(g.k >= 4.5 && g.deckend && g.op === '1' && g.pe === 'auto' && g.aria === 'true'));
    merke('S4: Beschriftung gesperrter D1k-Knöpfe ≥ 4,5 : 1 (Fläche gedämpft, Deckkraft 1, Tipps kommen an)', schwach.length === 0,
      gesperrt.map((g) => `${g.wo} ${g.k.toFixed(2)} : 1${g.aria !== 'true' ? ' (nicht gesperrt!)' : ''}${g.deckend ? '' : ' (Fläche nicht deckend)'}`).join('; '));
  }
  merke('Konsole ohne Fehler', konsoleFehler.length === 0, konsoleFehler.length ? konsoleFehler.slice(0, 3).join(' / ') : 'keine (abgebrochene Anfragen und 409 der Zustände ausgenommen)');
}
const ergebnis = { zeit: new Date().toISOString(), bilder: bilder.length, zusatz: [...zusatz], pruefungen: pruef, taps: Object.fromEntries([...taps].map(([sel, a]) => [sel, { w: Math.round(a.w), h: Math.round(a.h), wo: a.wo }])), unschaerfe: blurMax };
fs.writeFileSync(path.join(MESS, 'ergebnis.json'), JSON.stringify(ergebnis, null, 2));
console.log('\nPrüftabelle\n| Prüfung | Ergebnis | Wert |\n|---|---|---|');
for (const p of pruef) console.log(`| ${p.name} | ${p.ok ? 'ok' : '**Abweichung**'} | ${String(p.wert).replace(/\|/g, '/')} |`);
const ab = pruef.filter((p) => !p.ok).length;
console.log(`\n${bilder.length} Bilder, ${ab} Abweichungen`);
process.exit(code || (ab ? 1 : 0));
