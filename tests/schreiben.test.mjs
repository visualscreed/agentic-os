// Phase 2, Schreiben: Schalter „schreiben“, Schreib-Tor (Passkey-Sitzung, Herkunft, Inhaltstyp, Häufigkeit), das Tor für Kindprozesse
// und (Aufgabe 5) Antworten und Aufträge über cockpit-inbox mit Ziel-Regel, Zustellung und Kern-Anreicherung.
// Instanz a schreibt (Stub-Wege nach dem Tor), Instanz b ist die lesende Instanz mit Verweis auf die Tailnet-Adresse,
// Instanz c schreibt ohne Stub (echte Wege für Antwort und Auftrag; noch nicht belegte Wege nach dem Tor 404).
import { test, describe, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pruefeConfig } from '../server/config.mjs';
import { schreibenErlaubt } from '../server/schreiben/tor.mjs';
import { erstelleKind } from '../server/kind.mjs';
import { erstelleZustand } from '../server/zustand.mjs';
import { createRequire } from 'node:module';
import { erstelleZustellung } from '../server/schreiben/zustellung.mjs';
import { erstelleInboxSchreiber } from '../server/schreiben/inbox.mjs';
import { reichereAn } from '../server/schreiben/kern.mjs';
import { neuesHeim, neuesHq, aufraeumen, git, commit, inboxKommando, liesEintrag, schreibe, GEHEIM } from './hilfen.mjs';
import { testConfig, starteApp, ORIGIN, LOGIN } from './fixture.mjs';

const I = createRequire(import.meta.url)('../werkzeuge/cockpit-inbox.cjs');
let heim, hq, reg, a, b, c, cookie, cookieB, cookieC, geraetC;
const stat = (r) => [r.status, r.json?.fehler];
const zeilen = [];
// Sammel-Protokoll: JSON.stringify(log) zeigt alle Einträge (für die Prüfung „nie Argumente im Protokoll“).
const log = { zeilen, info: (e, f) => zeilen.push({ e, ...f }), warn: (e, f) => zeilen.push({ e, ...f }), fehler: (e, f) => zeilen.push({ e, ...f }) };
const TAILNET = 'https://cockpit.tailnet.example';
const OHNE_BOTE = { wecke() {}, erneut: () => false };

const grund = (h) => ({ mandant: 'test', home: h, register: '~/hq/cockpit/projekte.json', inbox: '~/hq/inbox', port: 7999 });
let cf, ts;

before(async () => {
  heim = neuesHeim('schreiben');
  const orte = neuesHq(heim);
  hq = orte.hq;
  reg = JSON.parse(fs.readFileSync(orte.register, 'utf8'));
  // Echte Repos für die Ziel-Regel (seit 0.5.2 Projekt vor Ort, außer im HQ) und ein Finanz-Ordner (gesperrt)
  for (const slug of ['alpha', 'beta']) {
    const o = path.join(heim, 'projects', slug);
    fs.mkdirSync(o, { recursive: true });
    git(o, ['init', '-q', '-b', 'main']);
    commit(o, 'Start');
  }
  fs.mkdirSync(path.join(heim, 'finanzen/trading'), { recursive: true });
  cf = { ...grund(heim), auth: { quelle: 'cloudflare-access', rp_id: 'cockpit.example.app', origin: 'https://cockpit.example.app', cloudflare: { team_domain: 'https://testteam.cloudflareaccess.com', aud: 'a'.repeat(32), emails: ['inhaber@example.com'] } } };
  ts = { ...grund(heim), auth: { quelle: 'tailscale', rp_id: 'cockpit.test.example', origin: ORIGIN, tailscale_logins: [LOGIN] } };
  const zustandVon = (n) => path.join(heim, '.local/share/agentic-os', n);
  // Stub-Weg: läuft erst nach Tor und Häufigkeit und antwortet 200.
  const schreibRouten = async (req, res, pfad, ctx, hilfen) => { hilfen.sendeJson(req, res, 200, { ok: true, pfad }); return true; };
  a = await starteApp(testConfig(heim, null, { schreiben: { aktiv: true, claude: process.execPath }, zustand: zustandVon('a') }), { schreibRouten });
  b = await starteApp(testConfig(heim, null, { tailnet_url: TAILNET, zustand: zustandVon('b') }));
  // Ohne echten Boten (der Bote hat eigene Tests in bote.test.mjs): die Zustellung bleibt hier „gespeichert“.
  c = await starteApp(testConfig(heim, null, { schreiben: { aktiv: true, claude: process.execPath }, zustand: zustandVon('c') }), { bote: OHNE_BOTE });
  cookie = (await a.richteEin()).cookie;
  cookieB = (await b.richteEin()).cookie;
  ({ cookie: cookieC, geraet: geraetC } = await c.richteEin());
});
after(async () => { await a.stopp(); await b.stopp(); await c.stopp(); aufraeumen(heim); });

test('Konfiguration: schreiben nie mit Cloudflare Access; ohne claude-Pfad Fehler; tailnet_url nur https', () => {
  assert.throws(() => pruefeConfig({ ...cf, schreiben: { aktiv: true, claude: '/x/claude' } }), /nur über Tailscale/);
  assert.equal(pruefeConfig({ ...cf, tailnet_url: 'https://cockpit.tailnet.example' }).schreiben.aktiv, false);
  assert.throws(() => pruefeConfig({ ...ts, schreiben: { aktiv: true } }), /schreiben\.claude fehlt/);
  assert.throws(() => pruefeConfig({ ...cf, tailnet_url: 'http://cockpit.tailnet.example' }), /tailnet_url muss https sein/);
  assert.equal(schreibenErlaubt({ schreiben: { aktiv: true }, auth: { quelle: 'cloudflare-access' } }), false);
  assert.equal(schreibenErlaubt(pruefeConfig({ ...ts, schreiben: { aktiv: true, claude: '/x/claude' } })), true);
});

test('Konfiguration: Standardwerte und Pfade des Blocks schreiben', () => {
  const aus = pruefeConfig(ts);
  assert.deepEqual(aus.schreiben, { aktiv: false, hq_ordner: path.join(heim, 'hq'), claude: null, bote_modell: null, sprache: null });
  assert.equal(aus.tailnet_url, null);
  assert.equal(schreibenErlaubt(aus), false);
  const an = pruefeConfig({ ...ts, tailnet_url: 'https://cockpit.tailnet.example/', schreiben: { aktiv: true, claude: '~/bin/claude', hq_ordner: '~/zentrale', bote_modell: 'haiku', sprache: { python: '~/tools/py', ffmpeg: '/usr/bin/ffmpeg', modell: 'small', woerter: ['Alpha', 3, ''] } } });
  assert.deepEqual(an.schreiben, { aktiv: true, hq_ordner: path.join(heim, 'zentrale'), claude: path.join(heim, 'bin/claude'), bote_modell: 'haiku', sprache: { python: path.join(heim, 'tools/py'), ffmpeg: '/usr/bin/ffmpeg', modell: 'small', woerter: ['Alpha'] } });
  assert.equal(an.tailnet_url, 'https://cockpit.tailnet.example');
  assert.throws(() => pruefeConfig({ ...ts, schreiben: { aktiv: true, claude: '/x/claude', sprache: { python: '/x/py' } } }), /schreiben\.sprache/);
  assert.throws(() => pruefeConfig({ ...ts, tailnet_url: 'kein-link' }), /tailnet_url muss https sein/);
  // Zur Laufzeit zählt auch die Quelle: selbst ein (von Hand gebautes) aktives Objekt mit Cloudflare Access schreibt nie.
  assert.equal(schreibenErlaubt({ schreiben: null, auth: { quelle: 'tailscale' } }), false);
});

test('/auth/status: schreiben, schreib_url, sprache je Instanz; ohne Identität nichts davon', async () => {
  const s = (await a.hole('/auth/status')).json;
  assert.deepEqual([s.schreiben, s.schreib_url, s.sprache], [true, null, false]);
  const l = (await b.hole('/auth/status')).json;            // b: schreiben aus, tailnet_url gesetzt
  assert.deepEqual([l.schreiben, l.schreib_url], [false, 'https://cockpit.tailnet.example']);
  assert.equal((await a.hole('/auth/status', { ts: null })).json.schreiben, undefined);
  const o = (await b.hole('/auth/status', { ts: null })).json;
  assert.deepEqual([o.schreib_url, o.sprache], [undefined, undefined]);
});

test('Schreib-Tor: 401, 403 herkunft, 403 cross-site, 415, 429, 403 nur_lesen', async () => {
  const post = (o = {}) => a.hole('/api/auftrag', { als: cookie, methode: 'POST', json: { ziel: 'hq', text: 'x' }, ...o });
  assert.equal((await post({ als: null })).status, 401);
  assert.deepEqual(stat(await post({ kopf: { origin: null } })), [403, 'herkunft']);
  assert.deepEqual(stat(await post({ kopf: { origin: 'https://fremd.example' } })), [403, 'herkunft']);
  assert.deepEqual(stat(await post({ kopf: { 'sec-fetch-site': 'cross-site' } })), [403, 'herkunft']);
  const roh = await fetch(a.basis + '/api/auftrag', { method: 'POST', headers: { cookie, 'tailscale-user-login': LOGIN, origin: ORIGIN, 'content-type': 'text/plain' }, body: '{}' });
  assert.equal(roh.status, 415);
  for (let i = 0; i < 20; i++) assert.equal((await post()).status, 200);
  const r = await post();
  assert.deepEqual([r.status, r.json.fehler, r.kopf.get('retry-after')], [429, 'zu_oft', '30']);
  assert.deepEqual(stat(await b.hole('/api/auftrag', { als: cookieB, methode: 'POST', json: { ziel: 'hq', text: 'x' } })), [403, 'nur_lesen']);
});

test('Schreib-Tor: noch nicht belegte Wege antworten nach dem Tor 404; Lese-Adressen bleiben 405; die Gedächtnis-Suche bleibt eigener Weg', async () => {
  const post = (pfad, o = {}) => c.hole(pfad, { als: cookieC, methode: 'POST', json: { ziel: 'hq', text: 'x' }, ...o });
  assert.deepEqual(stat(await post('/api/zustellung/20261112-090000_alpha_x/erneut')), [404, 'nicht_gefunden']);
  assert.deepEqual(stat(await post('/api/ticket/20261112-090000_alpha_x/freigabe')), [404, 'nicht_gefunden']);
  assert.deepEqual(stat(await post('/api/inbox/20261112-090000_alpha_x/antwort', { json: { option: null, text: 'ja', version: 1 } })), [404, 'nicht_gefunden']);
  assert.deepEqual(stat(await post('/api/auftrag', { kopf: { origin: 'https://fremd.example' } })), [403, 'herkunft']);
  assert.deepEqual(stat(await post('/api/kern')), [405, 'methode']);
  assert.deepEqual(stat(await b.hole('/api/kern', { als: cookieB, methode: 'POST', json: {} })), [405, 'methode']);
  // Sprache verlangt einen Ton-Inhaltstyp, JSON genügt dort nicht.
  assert.deepEqual(stat(await post('/api/sprache')), [415, 'inhaltstyp']);
  assert.deepEqual(stat(await post('/api/suche/gedaechtnis', { json: { q: 'x' } })), [404, 'gedaechtnis_aus']);
});

test('Kindprozess-Tor: keine Shell, eigene Umgebung, Zeitlimit, schwere Prozesse nacheinander', async () => {
  process.env.GEHEIM = 'nicht weitergeben';
  const k = erstelleKind({ log });
  const r = await k.fuehreAus(process.execPath, ['-e', 'console.log(process.env.GEHEIM ?? "leer", process.argv[1])', '; touch x'], { cwd: heim, env: { PATH: process.env.PATH }, zeitlimit_ms: 5000 });
  assert.deepEqual([r.code, r.aus.trim()], [0, 'leer ; touch x']);
  assert.ok(!fs.existsSync(path.join(heim, 'x')));
  const z = await k.fuehreAus(process.execPath, ['-e', 'setTimeout(()=>{},10000)'], { cwd: heim, env: {}, zeitlimit_ms: 300 });
  assert.deepEqual([z.abgebrochen, z.code], [true, null]);
  assert.ok(z.ms < 3000);
  const laeufe = await Promise.all([1, 2].map(() => k.fuehreAus(process.execPath, ['-e', 'const t=Date.now();setTimeout(()=>console.log(t, Date.now()),300)'], { cwd: heim, env: {}, zeitlimit_ms: 5000, schwer: true })));
  const [[, ende1], [start2]] = laeufe.map((x) => x.aus.trim().split(' ').map(Number)).sort((p, q) => p[0] - q[0]);
  assert.ok(start2 >= ende1, 'schwere Läufe überlappen nicht');
  assert.ok(!JSON.stringify(log).includes('touch'));
  delete process.env.GEHEIM;
});

test('Kindprozess-Tor: Abbruch-Signal beendet den laufenden Prozess, überspringt wartende schwere Läufe; beimStart erst beim echten Start', async () => {
  const k = erstelleKind({ log });
  // laufender Prozess: Abbruch nach 200 ms → Gruppe beendet, Versprechen löst auf
  const ac = new AbortController(); setTimeout(() => ac.abort(), 200);
  const lauf = await k.fuehreAus(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { cwd: heim, env: {}, zeitlimit_ms: 10000, signal: ac.signal });
  assert.deepEqual([lauf.abgebrochen, lauf.code], [true, null]);
  assert.ok(lauf.ms < 1500, `ms ${lauf.ms}`);
  // schon abgebrochen: kein Kind
  const marke = path.join(heim, 'abbruch-marke');
  const vorab = AbortSignal.abort();
  const nie = await k.fuehreAus(process.execPath, ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marke)}, 'x')`], { cwd: heim, env: {}, zeitlimit_ms: 5000, signal: vorab });
  assert.equal(nie.abgebrochen, true);
  // schwer: B wartet hinter A und wird abgebrochen → löst sofort auf, startet nie; C läuft nach A; beimStart von C erst nach A
  const starts = [];
  const t0 = Date.now();
  const A = k.fuehreAus(process.execPath, ['-e', 'setTimeout(()=>{},600)'], { cwd: heim, env: {}, zeitlimit_ms: 5000, schwer: true, beimStart: () => starts.push(['A', Date.now() - t0]) });
  const acB = new AbortController();
  const B = k.fuehreAus(process.execPath, ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marke)}, 'x')`], { cwd: heim, env: {}, zeitlimit_ms: 5000, schwer: true, signal: acB.signal, beimStart: () => starts.push(['B', Date.now() - t0]) });
  const C = k.fuehreAus(process.execPath, ['-e', 'console.log("c")'], { cwd: heim, env: {}, zeitlimit_ms: 5000, schwer: true, beimStart: () => starts.push(['C', Date.now() - t0]) });
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(k.wartend(), 2, 'B und C warten hinter A');
  setTimeout(() => acB.abort(), 50);
  const b = await B;
  assert.ok(Date.now() - t0 < 500, 'B löst beim Abbruch auf, nicht erst nach A');
  assert.deepEqual([b.abgebrochen, b.code], [true, null]);
  assert.equal(k.wartend(), 1);
  const [a, c] = await Promise.all([A, C]);
  assert.deepEqual([a.code, c.aus.trim()], [0, 'c']);
  assert.deepEqual(starts.map((x) => x[0]), ['A', 'C']);
  assert.ok(starts[1][1] >= 550, `C startet erst nach A: ${starts[1][1]} ms`);
  await new Promise((ok) => setTimeout(ok, 200));
  assert.ok(!fs.existsSync(marke), 'abgebrochene Läufe starten nie');
  assert.equal(k.wartend(), 0);
});

test('Kindprozess-Tor (0.4.1): vorbereiten läuft erst beim echten Start (nach der Warteschlange) und liefert Argumente und Umgebung; ohne Ergebnis kein Kind', async () => {
  const k = erstelleKind({ log });
  const t0 = Date.now();
  const zeiten = [];
  const A = k.fuehreAus(process.execPath, ['-e', 'setTimeout(()=>{},400)'], { cwd: heim, env: {}, zeitlimit_ms: 5000, schwer: true });
  const B = k.fuehreAus(process.execPath, ['-e', 'console.log("alt")'], { cwd: heim, env: {}, zeitlimit_ms: 5000, schwer: true,
    vorbereiten: () => { zeiten.push(Date.now() - t0); return { args: ['-e', 'console.log(process.env.WAHL)'], env: { WAHL: 'neu' } }; } });
  const marke = path.join(heim, 'vorbereiten-marke');
  const C = k.fuehreAus(process.execPath, ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marke)}, 'x')`], { cwd: heim, env: {}, zeitlimit_ms: 5000, schwer: true,
    vorbereiten: () => null });
  const D = k.fuehreAus(process.execPath, ['-e', `require('node:fs').writeFileSync(${JSON.stringify(marke)}, 'x')`], { cwd: heim, env: {}, zeitlimit_ms: 5000, schwer: true,
    vorbereiten: () => { throw new Error('kaputt'); } });
  const [a, b, c, d] = await Promise.all([A, B, C, D]);
  assert.equal(a.code, 0);
  assert.equal(b.aus.trim(), 'neu', 'Argumente und Umgebung aus vorbereiten');
  assert.ok(zeiten[0] >= 350, `vorbereiten erst nach A: ${zeiten[0]} ms`);
  for (const x of [c, d]) assert.deepEqual([x.nichtGestartet, x.code, x.abgebrochen], [true, null, false]);
  await new Promise((ok) => setTimeout(ok, 100));
  assert.ok(!fs.existsSync(marke), 'ohne Vorbereitung startet kein Kind');
  assert.equal(k.wartend(), 0);
});

test('Kindprozess-Tor: stdin wird immer geschlossen (Kind liest bis EOF und endet vor dem Zeitlimit)', async () => {
  const k = erstelleKind({ log });
  const LIES = "let d='';process.stdin.on('data',(x)=>{d+=x}).on('end',()=>console.log('ende',d.length))";
  const ohne = await k.fuehreAus(process.execPath, ['-e', LIES], { cwd: heim, env: {}, zeitlimit_ms: 5000 });
  assert.deepEqual([ohne.code, ohne.abgebrochen, ohne.aus.trim()], [0, false, 'ende 0']);
  assert.ok(ohne.ms < 4000);
  const mit = await k.fuehreAus(process.execPath, ['-e', LIES], { cwd: heim, env: {}, zeitlimit_ms: 5000, eingabe: 'Hallö' });
  assert.deepEqual([mit.code, mit.abgebrochen, mit.aus.trim()], [0, false, 'ende 5']);
  const puffer = await k.fuehreAus(process.execPath, ['-e', LIES], { cwd: heim, env: {}, zeitlimit_ms: 5000, eingabe: Buffer.alloc(200000, 97) });
  assert.equal(puffer.aus.trim(), 'ende 200000');
});

test('Kindprozess-Tor: SIGTERM ignoriert → nach 2 s SIGKILL, Versprechen löst sicher auf; Warteschlange läuft nach Zeitlimit weiter', async () => {
  const k = erstelleKind({ log });
  const STUR = "process.on('SIGTERM',()=>{});console.log('bereit');setInterval(()=>{},1000)";
  const [stur, danach] = await Promise.all([
    k.fuehreAus(process.execPath, ['-e', STUR], { cwd: heim, env: {}, zeitlimit_ms: 300, schwer: true }),
    k.fuehreAus(process.execPath, ['-e', 'console.log("zwei")'], { cwd: heim, env: {}, zeitlimit_ms: 5000, schwer: true }),
  ]);
  assert.deepEqual([stur.abgebrochen, stur.code, stur.aus.trim()], [true, null, 'bereit']);
  assert.ok(stur.ms >= 2000 && stur.ms < 4500, `ms ${stur.ms}`);
  assert.deepEqual([danach.code, danach.aus.trim()], [0, 'zwei']);
  // Auch nach einem Startfehler (Programm fehlt) startet der nächste schwere Lauf.
  const [weg, weiter] = await Promise.all([
    k.fuehreAus(path.join(heim, 'gibt-es-nicht'), [], { cwd: heim, env: {}, zeitlimit_ms: 1000, schwer: true }),
    k.fuehreAus(process.execPath, ['-e', 'console.log("drei")'], { cwd: heim, env: {}, zeitlimit_ms: 5000, schwer: true }),
  ]);
  assert.deepEqual([weg.code, weg.abgebrochen, weg.fehler], [null, false, 'ENOENT']);
  assert.equal(weiter.aus.trim(), 'drei');
});

test('Kindprozess-Tor: Ausgabe ab max_ausgabe abgeschnitten; Protokoll nur Basisname, Code und ms', async () => {
  zeilen.length = 0;
  const k = erstelleKind({ log });
  const r = await k.fuehreAus(process.execPath, ['-e', 'process.stdout.write("x".repeat(5000));process.stderr.write("y".repeat(5000))', 'geheim-argument'], { cwd: heim, env: { GEHEIM_VAR: 'wert' }, zeitlimit_ms: 5000, max_ausgabe: 100 });
  assert.deepEqual([r.code, r.aus.length, r.fehler.length], [0, 100, 100]);
  assert.equal(zeilen.length, 1);
  assert.deepEqual(Object.keys(zeilen[0]).filter((x) => x !== 'e').sort(), ['code', 'ms', 'programm']);
  assert.equal(zeilen[0].programm, path.basename(process.execPath));
  const t = JSON.stringify(zeilen);
  for (const w of ['geheim-argument', 'GEHEIM_VAR', 'wert', 'xxxx', 'yyyy', heim]) assert.ok(!t.includes(w), w);
});

test('Kindprozess-Tor: Zeitlimit beendet die ganze Prozessgruppe (auch Enkel)', async () => {
  const k = erstelleKind({ log });
  // Das Kind startet einen Enkel (gleiche Gruppe, Ausgabe nicht an die Ströme gebunden), meldet dessen PID und wartet.
  const MIT_ENKEL = "const e=require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});console.log(e.pid);setInterval(()=>{},1000)";
  const r = await k.fuehreAus(process.execPath, ['-e', MIT_ENKEL], { cwd: heim, env: {}, zeitlimit_ms: 400 });
  assert.equal(r.abgebrochen, true);
  const enkel = Number(r.aus.trim());
  assert.ok(Number.isInteger(enkel) && enkel > 0, r.aus);
  const lebt = () => { try { process.kill(enkel, 0); return !/^Z/.test(fs.readFileSync(`/proc/${enkel}/stat`, 'utf8').split(') ')[1] || ''); } catch { return false; } };
  const bis = Date.now() + 4000;
  while (lebt() && Date.now() < bis) await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(lebt(), false, 'Enkel läuft nach dem Zeitlimit nicht mehr');
});

test('Kindprozess-Tor: zeitlimit_ms Pflicht, max_ausgabe sonst 1 MB, falsche eingabe → Fehler vor dem Start; wartend()', async () => {
  const k = erstelleKind({ log });
  const marke = path.join(heim, 'gestartet');
  const SKRIPT = `require('node:fs').writeFileSync(${JSON.stringify(marke)}, 'x')`;
  for (const zeitlimit_ms of [undefined, 0, -5, NaN, Infinity, '1000', null]) {
    assert.throws(() => k.fuehreAus(process.execPath, ['-e', SKRIPT], { cwd: heim, env: {}, zeitlimit_ms }), /zeitlimit_ms/, String(zeitlimit_ms));
    assert.throws(() => k.fuehreAus(process.execPath, ['-e', SKRIPT], { cwd: heim, env: {}, zeitlimit_ms, schwer: true }), /zeitlimit_ms/, String(zeitlimit_ms));
  }
  for (const eingabe of [42, { a: 1 }, ['x'], true]) assert.throws(() => k.fuehreAus(process.execPath, ['-e', SKRIPT], { cwd: heim, env: {}, zeitlimit_ms: 1000, eingabe }), /eingabe/);
  await new Promise((ok) => setTimeout(ok, 300));
  assert.ok(!fs.existsSync(marke), 'kein Kind gestartet');
  for (const max_ausgabe of [0, -1, NaN, 'x', Infinity]) {
    const r = await k.fuehreAus(process.execPath, ['-e', 'process.stdout.write("x".repeat(3000))'], { cwd: heim, env: {}, zeitlimit_ms: 5000, max_ausgabe });
    assert.equal(r.aus.length, 3000, String(max_ausgabe));
  }
  // wartend(): schwere Läufe, die noch nicht begonnen haben
  assert.equal(k.wartend(), 0);
  const laeufe = [1, 2, 3].map(() => k.fuehreAus(process.execPath, ['-e', 'setTimeout(()=>{},150)'], { cwd: heim, env: {}, zeitlimit_ms: 5000, schwer: true }));
  assert.equal(k.wartend(), 3, 'direkt nach dem Einreihen hat noch keiner begonnen');
  await new Promise((ok) => setImmediate(ok));
  assert.equal(k.wartend(), 2, 'der erste läuft');
  await Promise.all(laeufe);
  assert.equal(k.wartend(), 0);
});

test('Zustand: ordnerFuer (700), schreibeRoh (600, atomar), loesche – nur innerhalb des Zustandsordners', () => {
  const z = erstelleZustand(path.join(heim, '.local/share/agentic-os/roh'));
  const o = z.ordnerFuer('kind');
  assert.equal(o, path.join(z.ordner, 'kind'));
  assert.equal(fs.statSync(o).mode & 0o777, 0o700);
  const d = z.schreibeRoh('sprache/ton.bin', Buffer.from([1, 2, 3]));
  assert.equal(d, path.join(z.ordner, 'sprache', 'ton.bin'));
  assert.deepEqual([...fs.readFileSync(d)], [1, 2, 3]);
  assert.equal(fs.statSync(d).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(d)).mode & 0o777, 0o700);
  assert.deepEqual(fs.readdirSync(path.dirname(d)), ['ton.bin'], 'keine Reste der atomaren Schreibweise');
  z.loesche('sprache/ton.bin');
  assert.ok(!fs.existsSync(d));
  z.loesche('sprache/ton.bin'); // fehlt schon: kein Fehler
  z.loesche('gibt/es/nicht'); // auch der Elternordner fehlt: kein Fehler
  for (const schlecht of ['../x', '/tmp/x', 'a/../../x', '', '.', 'a/./b']) {
    assert.throws(() => z.schreibeRoh(schlecht, Buffer.from('x')), /pfad/, schlecht);
    assert.throws(() => z.loesche(schlecht), /pfad/, schlecht);
  }
  for (const schlecht of ['..', '../x', '/tmp', '']) assert.throws(() => z.ordnerFuer(schlecht), /pfad/, schlecht);
});

test('Zustand: Symlinks im Zustandsordner führen nie nach außen (schreibeRoh, ordnerFuer, loesche)', () => {
  const z = erstelleZustand(path.join(heim, '.local/share/agentic-os/link'));
  const aussen = path.join(heim, 'aussen');
  fs.mkdirSync(aussen, { recursive: true, mode: 0o755 });
  fs.chmodSync(aussen, 0o755);
  fs.writeFileSync(path.join(aussen, 'x.bin'), 'bleibt');
  fs.symlinkSync(aussen, path.join(z.ordner, 'kind'));
  fs.symlinkSync(path.join(aussen, 'x.bin'), path.join(z.ordner, 'datei.bin'));
  const unveraendert = () => {
    assert.equal(fs.readFileSync(path.join(aussen, 'x.bin'), 'utf8'), 'bleibt');
    assert.deepEqual(fs.readdirSync(aussen).sort(), ['x.bin']);
    assert.equal(fs.statSync(aussen).mode & 0o777, 0o755);
  };
  // schreibeRoh: weder über einen Ordner-Link noch auf einen Datei-Link
  assert.throws(() => z.schreibeRoh('kind/x.bin', Buffer.from('neu')), /pfad/);
  assert.throws(() => z.schreibeRoh('kind/neu.bin', Buffer.from('neu')), /pfad/);
  assert.throws(() => z.schreibeRoh('datei.bin', Buffer.from('neu')), /pfad/);
  unveraendert();
  // ordnerFuer: keine Rechte am Ziel ändern, nichts darunter anlegen
  assert.throws(() => z.ordnerFuer('kind'), /pfad/);
  assert.throws(() => z.ordnerFuer('kind/unter'), /pfad/);
  unveraendert();
  // loesche: nichts im Ziel löschen
  assert.throws(() => z.loesche('kind/x.bin'), /pfad/);
  assert.throws(() => z.loesche('kind'), /pfad/);
  assert.throws(() => z.loesche('datei.bin'), /pfad/);
  unveraendert();
  // Der Zustandsordner selbst darf über einen Link erreicht werden; geschrieben wird nur in seinem echten Ordner.
  const echt = path.join(heim, 'echter-zustand');
  fs.mkdirSync(echt);
  fs.symlinkSync(echt, path.join(heim, 'zustand-link'));
  const zl = erstelleZustand(path.join(heim, 'zustand-link'));
  zl.schreibeRoh('a/b.bin', Buffer.from('ok'));
  assert.equal(fs.readFileSync(path.join(echt, 'a', 'b.bin'), 'utf8'), 'ok');
});

test('schreibenErlaubt ist eine Erlaubt-Liste: nur tailscale oder keine', () => {
  for (const quelle of ['irgendwas', 'cloudflare', undefined, '']) assert.equal(schreibenErlaubt({ schreiben: { aktiv: true }, auth: { quelle } }), false, String(quelle));
  for (const quelle of ['tailscale', 'keine']) assert.equal(schreibenErlaubt({ schreiben: { aktiv: true }, auth: { quelle } }), true, quelle);
  assert.throws(() => pruefeConfig({ ...ts, auth: { ...ts.auth, quelle: 'irgendwas' }, schreiben: { aktiv: true, claude: '/x/claude' } }), /nur über Tailscale/);
  const lokal = pruefeConfig({ ...grund(heim), auth: { quelle: 'keine', rp_id: 'localhost', origin: 'http://localhost:7999' }, schreiben: { aktiv: true, claude: '/x/claude' } });
  assert.equal(schreibenErlaubt(lokal), true);
});

// ───────────── Aufgabe 5: Antworten und Aufträge über cockpit-inbox ─────────────

test('zielSlug: Projekt vor Ort außer im HQ (P4, 0.5.2), HQ, Finanzen nie (F6)', () => {
  const Z = (e) => I.zielSlug(e, reg, hq, heim);
  assert.equal(Z({ projekt: 'beta', von: { cwd: '~/projects/alpha' } }), 'beta');
  assert.equal(Z({ projekt: 'hq', von: { cwd: '~/projects/alpha' } }), 'hq');
  assert.equal(Z({ projekt: 'beta', von: { cwd: '~/hq' } }), 'hq');
  assert.equal(Z({ projekt: 'beta', von: { cwd: '~/sonstwo' } }), 'beta');
  assert.equal(Z({ projekt: 'hq', von: { cwd: null } }), 'hq');
  assert.equal(Z({ projekt: 'beta', von: { cwd: '~/finanzen/trading' } }), null);
  assert.equal(I.zielSlug({ projekt: 'finanzen', von: {} }, { ...reg, projekte: [...reg.projekte, { slug: 'finanzen', repo: '~/finanzen' }] }, hq, heim), null);
  assert.deepEqual(I.SPERRE_FEST.slugs, ['finanzen']);
});

test('Zustellung: setze, hole, alle; beimStart macht „gespeichert“ zu „nicht_erreicht“; älter als 7 Tage fällt weg', () => {
  let t = Date.parse('2026-11-15T10:00:00Z');
  const z = erstelleZustand(path.join(heim, '.local/share/agentic-os/zustellung'));
  const zu = erstelleZustellung({ zustand: z, uhr: () => t });
  zu.setze('a1', { status: 'gespeichert', sitzung: 'ALPHA', slug: 'alpha', anlass: 'antwort' });
  zu.setze('a2', { status: 'angekommen', sitzung: 'HQ', slug: 'hq', anlass: 'auftrag' });
  assert.deepEqual(zu.hole('a1'), { status: 'gespeichert', sitzung: 'ALPHA', slug: 'alpha', anlass: 'antwort', zeit: '2026-11-15T10:00:00.000Z' });
  assert.equal(zu.hole('fehlt'), null);
  assert.deepEqual(Object.keys(zu.alle()).sort(), ['a1', 'a2']);
  zu.beimStart();
  assert.deepEqual([zu.hole('a1').status, zu.hole('a2').status], ['nicht_erreicht', 'angekommen']);
  assert.throws(() => zu.setze('a3', { status: 'irgendwas', sitzung: null, slug: null, anlass: 'antwort' }), /status/);
  t += 8 * 86400000;
  zu.setze('a4', { status: 'nicht_erreicht', sitzung: null, slug: null, anlass: 'antwort' });
  assert.deepEqual(Object.keys(zu.alle()), ['a4']);
  assert.deepEqual(Object.keys(z.lies('zustellung', {}).eintraege), ['a4'], 'Alte Einträge fallen auch aus der Datei');
});

test('Schreiber: Aufruf ohne Shell mit fester Umgebung, Text nur als eigenes Argument, Abbildung der Rückgabewerte', async () => {
  const aufrufe = [];
  let antwort = { code: 0, aus: '', fehler: '' };
  const kind = { fuehreAus: async (programm, args, opts) => { aufrufe.push({ programm, args, opts }); return { ms: 1, abgebrochen: false, ...antwort }; } };
  const config = c.app.config;
  const z = erstelleZustand(path.join(heim, '.local/share/agentic-os/schreiber'));
  const s = erstelleInboxSchreiber({ config, kind, zustand: z });
  const fid = '20261115-100000_alpha_frage';
  const H = 'e'.repeat(64);
  assert.deepEqual(await s.antwort(fid, { option: 'a', text: '--text=böse', version: 3, frage: H }), { ok: true, id: fid });
  const [x] = aufrufe;
  assert.equal(x.programm, process.execPath);
  assert.equal(x.args[0], path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'werkzeuge/cockpit-inbox.cjs'));
  assert.deepEqual(x.args.slice(1), ['antwort', fid, '--kanal', 'cockpit', '--erwartet-version', '3', '--erwartet-frage', H, '--option', 'a', '--text', '--text=böse']);
  assert.deepEqual(x.opts.env, { PATH: '/usr/bin:/bin', HOME: heim, COCKPIT_HQ: hq, COCKPIT_INBOX: path.join(hq, 'inbox'), COCKPIT_REGISTER: path.join(hq, 'cockpit/projekte.json') });
  assert.deepEqual([x.opts.cwd, x.opts.zeitlimit_ms], [path.join(z.ordner, 'kind'), 10000]);
  antwort = { code: 0, aus: '20261115-100001_alpha_pruef-bitte\n', fehler: '' };
  assert.deepEqual(await s.auftrag('alpha', 'Prüf bitte'), { ok: true, id: '20261115-100001_alpha_pruef-bitte' });
  assert.deepEqual(aufrufe[1].args.slice(1), ['auftrag', '--projekt', 'alpha', '--quelle', 'cockpit', '--text', 'Prüf bitte']);
  await s.ticketAblehnung(fid, 'Nicht jetzt');
  await s.ticketAblehnung(fid, '');
  await s.ticketZurueck(fid);
  const u = { id: 'aWQ', authenticator_data: 'YQ', client_data_json: 'Yw', signatur: 'cw' };
  await s.ticketFreigabe(fid, { ausgestellt: '2026-11-15T10:00:00Z', freigegeben: '2026-11-15T10:01:00Z', version: 2, unterschrift: u });
  assert.deepEqual(aufrufe.slice(2).map((y) => y.args.slice(1)), [
    ['ticket-ablehnung', fid, '--grund', 'Nicht jetzt'], ['ticket-ablehnung', fid], ['ticket-zurueck', fid],
    ['ticket-freigabe', fid, '--ausgestellt', '2026-11-15T10:00:00Z', '--freigegeben', '2026-11-15T10:01:00Z', '--erwartet-version', '2'],
  ]);
  assert.deepEqual(JSON.parse(aufrufe[5].opts.eingabe), u);
  for (const y of aufrufe) assert.ok(!y.args.some((w, i) => i > 0 && y.args[i - 1] !== '--text' && /^--[a-z-]+=/.test(w)), 'nie --x=…');
  const fall = async (code, fehler) => { antwort = { code, aus: '', fehler }; return (await s.antwort(fid, { option: null, text: 'x', version: 1, frage: H })).code; };
  assert.equal(await fall(3, 'cockpit-inbox: Änderung abgelehnt:\n  - Geheimnis-Muster im Feld antwort.text (Wert wird nicht angezeigt)'), 'geheimnis');
  assert.equal(await fall(3, 'cockpit-inbox: Änderung abgelehnt:\n  - Gesperrtes Thema im Feld antwort.text'), 'gesperrt');
  assert.equal(await fall(4, 'cockpit-inbox: Versionskonflikt'), 'konflikt');
  assert.equal(await fall(4, 'cockpit-inbox: Frage wurde geändert (Prüfwert weicht ab). Bitte neu lesen.'), 'frage_geaendert');
  assert.equal(await fall(1, `cockpit-inbox: Eintrag nicht gefunden: ${fid}`), 'nicht_gefunden');
  assert.equal(await fall(2, 'cockpit-inbox: Aufruf …'), 'eingabe');
  assert.equal(await fall(1, 'cockpit-inbox: sonst etwas'), 'werkzeug');
  assert.equal(await fall(null, 'ENOENT'), 'werkzeug');
  // Ungültige Kennung oder Option geht gar nicht erst an das Werkzeug
  const vorher = aufrufe.length;
  assert.deepEqual(await s.antwort('--hilfe', { option: null, text: 'x', version: 1, frage: H }), { ok: false, code: 'eingabe' });
  assert.deepEqual(await s.antwort(fid, { option: '--x', text: 'x', version: 1, frage: H }), { ok: false, code: 'eingabe' });
  // Ohne gültigen Prüfwert der Frage geht keine Antwort an das Werkzeug
  for (const frage of [undefined, null, '', 'abc', 'E'.repeat(64)]) assert.deepEqual(await s.antwort(fid, { option: 'a', text: '', version: 1, frage }), { ok: false, code: 'eingabe' }, String(frage));
  assert.deepEqual(await s.auftrag('--quelle', 'x'), { ok: false, code: 'eingabe' });
  assert.equal(aufrufe.length, vorher);
  // Auftrag ohne gültige Kennung in der Ausgabe gilt als Werkzeug-Fehler
  antwort = { code: 0, aus: 'Unsinn', fehler: '' };
  assert.deepEqual(await s.auftrag('alpha', 'x'), { ok: false, code: 'werkzeug' });
});

test('Prüfwert der Frage (echtHash „frage“): nur die Frage-Felder samt Ort zählen, Antwort und Stand nicht', () => {
  const e = { id: 'F1', art: 'frage', projekt: 'alpha', titel: 'T', frage: 'Q', optionen: [{ id: 'a', label: 'A' }], anhaenge: [], von: { agent: 'designer', cwd: '~/projects/alpha' }, status: 'offen', version: 1, antwort: null };
  const h = I.echtHash(e, 'frage');
  assert.match(h, /^[0-9a-f]{64}$/);
  for (const x of [{ status: 'beantwortet' }, { version: 9 }, { aktualisiert: 'x' }, { antwort: { text: 'ja', option: 'a', zeit: 'z', kanal: 'app' } }, { empfehlung: { option: 'a', grund: 'g' } }])
    assert.equal(I.echtHash({ ...e, ...x }, 'frage'), h, JSON.stringify(x));
  for (const x of [{ titel: 'U' }, { frage: 'R' }, { optionen: [] }, { anhaenge: ['~/x'] }, { art: 'info' }, { projekt: 'beta' }, { von: { agent: 'designer', cwd: '~/projects/beta' } }])
    assert.notEqual(I.echtHash({ ...e, ...x }, 'frage'), h, JSON.stringify(x));
  assert.equal(I.echtHash({ ...e, id: '' }, 'frage'), null);
});

test('Kern-Anreicherung: frage_pruefwert nur bei offenen Einträgen ohne Ticket, die kein Auftrag sind', () => {
  const e = (id, x = {}) => ({ id, art: 'frage', projekt: 'alpha', erstellt: '2026-11-15T10:00:00Z', status: 'offen', antwort: null, ...x });
  const inbox = [e('F1'), e('I1', { art: 'info' }), e('F2', { status: 'beantwortet' }), e('A1', { art: 'auftrag' }), e('F3')];
  const pruefwerte = new Map(inbox.map((x) => [x.id, { auftrag: null, antwort: null, frage: 'q-' + x.id }]));
  pruefwerte.set('F3', { auftrag: null, antwort: null, frage: null });
  const r = Object.fromEntries(reichereAn(inbox, { pruefwerte, jetzt: 0 }).map((x) => [x.id, x]));
  assert.deepEqual(['F1', 'I1', 'F2', 'A1', 'F3'].map((x) => r[x].frage_pruefwert), ['q-F1', 'q-I1', undefined, undefined, undefined]);
});

test('Kern-Anreicherung: zustellung, ergebnis (jüngster Bezug), echt nur mit Liste und Prüfwert, antwort_echt', () => {
  const e = (id, x = {}) => ({ id, art: 'frage', projekt: 'alpha', erstellt: '2026-11-15T10:00:00Z', status: 'offen', antwort: null, ...x });
  const inbox = [
    e('A1', { art: 'auftrag', quelle: 'cockpit' }), e('A2', { art: 'auftrag', quelle: 'cockpit' }), e('A3', { art: 'auftrag', quelle: 'agent' }),
    e('R1', { art: 'info', bezug: 'A1', erstellt: '2026-11-15T11:00:00Z' }), e('R2', { art: 'info', bezug: 'A1', erstellt: '2026-11-15T12:00:00Z' }),
    e('F1', { status: 'beantwortet', antwort: { text: 'ja' } }), e('F2', { status: 'beantwortet', antwort: { text: 'nein' } }),
  ];
  const pruefwerte = new Map([['A1', { auftrag: 'h1', antwort: null }], ['A2', { auftrag: 'h2-neu', antwort: null }], ['A3', { auftrag: 'h3', antwort: null }],
    ['F1', { auftrag: 'x', antwort: 'g1' }], ['F2', { auftrag: 'x', antwort: 'g2-neu' }]]);
  const r = reichereAn(inbox, {
    zustellung: { A1: { status: 'gespeichert', sitzung: 'ALPHA', slug: 'alpha', anlass: 'auftrag', zeit: 'z' } },
    auftraegeEcht: new Map([['A1', 'h1'], ['A2', 'h2'], ['A3', 'h3']]), antwortenEcht: new Map([['F1', 'g1'], ['F2', 'g2']]), pruefwerte, jetzt: 0,
  });
  const by = Object.fromEntries(r.map((x) => [x.id, x]));
  assert.equal(by.A1.zustellung.status, 'gespeichert');
  assert.equal(by.A2.zustellung, null);
  assert.deepEqual([by.A1.ergebnis, by.A2.ergebnis], ['R2', null]);
  assert.deepEqual([by.A1.echt, by.A2.echt, by.A3.echt, by.F1.echt], [true, false, false, false]);
  assert.deepEqual([by.F1.antwort_echt, by.F2.antwort_echt, by.A1.antwort_echt], [true, false, false]);
  assert.equal(inbox[0].echt, undefined, 'Eingabe bleibt unverändert');
});

describe('Antworten und Aufträge über das Cockpit', () => {
  let id, ticketId, auftragId, finanzFrage, sitzung;
  // Prüfwert der angezeigten Frage (wie ihn der Kern liefert); ohne Datei ein beliebiger Wert. Steht der Schlüssel schon in d, bleibt d, wie es ist.
  const pruefwert = (i) => { try { return I.echtHash(liesEintrag(heim, i), 'frage'); } catch { return 'f'.repeat(64); } };
  const antworte = (i, d) => c.hole(`/api/inbox/${i}/antwort`, { als: sitzung, methode: 'POST', json: Object.hasOwn(d, 'frage_pruefwert') ? d : { ...d, frage_pruefwert: pruefwert(i) } });
  const auftrag = (ziel, text) => c.hole('/api/auftrag', { als: sitzung, methode: 'POST', json: { ziel, text } });
  const kern = async () => (await c.hole('/api/kern', { als: sitzung })).json;
  const echtListe = (name) => c.app.zustand.lies(name, { eintraege: [] }).eintraege;
  const neueFrage = () => {
    const r = inboxKommando(heim, ['frage', '--agent', 'designer', '--projekt', 'alpha', '--titel', 'Variante A oder B?', '--text', 'Welche Variante?',
      '--option', 'a=Variante A', '--option', 'b=Variante B'], { cwd: path.join(heim, 'projects/alpha') });
    assert.equal(r.code, 0, r.fehler);
    return r.aus;
  };

  before(() => {
    ticketId = inboxKommando(heim, ['freigabe', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Push freigeben', '--text', 'Bitte.', '--ticket', 'push', '--befehl', 'git push origin feat/x']).aus;
    auftragId = inboxKommando(heim, ['auftrag', '--projekt', 'alpha', '--agent', 'designer', '--text', 'Prüf die Farben']).aus;
    // Frage aus dem Finanz-Ordner, von Hand geschrieben (gültig nach Schema; der Ort steht nur in von.cwd)
    const zeit = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    finanzFrage = '20261115-090000_alpha_ort-gesperrt';
    schreibe(path.join(hq, 'inbox', finanzFrage + '.json'), JSON.stringify({ schema: 'cockpit.inbox/1', id: finanzFrage, version: 1, erstellt: zeit, aktualisiert: zeit,
      projekt: 'alpha', art: 'frage', titel: 'Kurze Frage', frage: 'Passt das?', status: 'offen', von: { agent: 'coder', cwd: '~/finanzen/x' }, verlauf: [{ zeit, status: 'offen', von: 'coder' }] }));
    for (const x of [ticketId, auftragId]) assert.match(x, /^\d{8}-\d{6}_alpha_/);
  });
  // Je Test eine neue Passkey-Sitzung (eigene Häufigkeit: 20 je Minute) und eine neue offene Frage aus ~/projects/alpha
  beforeEach(async () => {
    sitzung = (await c.meldeAn(geraetC)).cookie;
    id = neueFrage();
  });

  test('Antwort mit Option und Text: beantwortet, Kanal cockpit, Version +1, Zustellung gespeichert', async () => {
    const r = await antworte(id, { option: 'a', text: 'Ja, aber erst nach dem Test', version: 1 });
    assert.equal(r.status, 200);
    assert.deepEqual([r.json.eintrag.zustellung.status, r.json.eintrag.zustellung.sitzung], ['gespeichert', 'ALPHA']);
    const e = liesEintrag(heim, id);
    assert.deepEqual([e.status, e.antwort.kanal, e.antwort.option, e.antwort.text, e.version], ['beantwortet', 'cockpit', 'a', 'Ja, aber erst nach dem Test', 2]);
  });

  test('Review Focus 5: /api/kern zeigt die Antwort sofort, ohne auf den Scan zu warten', async () => {
    await kern();                                   // Index geladen, scan_sekunden 30
    assert.equal((await antworte(id, { option: 'a', text: '', version: 1 })).status, 200);
    const e = (await kern()).inbox.find((x) => x.id === id);
    assert.deepEqual([e.status, e.antwort.kanal, e.zustellung.status], ['beantwortet', 'cockpit', 'gespeichert']);
  });

  test('Review Focus 1: in der App beantwortet, dann Cockpit mit alter Version → 409 mit vorhandener Antwort, nichts überschrieben', async () => {
    inboxKommando(heim, ['antwort', id, '--text', 'Variante B', '--option', 'b', '--kanal', 'app']);
    const r = await antworte(id, { option: 'a', text: '', version: 1 });
    assert.deepEqual([r.status, r.json.fehler, r.json.eintrag.antwort.option], [409, 'schon_beantwortet', 'b']);
    assert.equal(liesEintrag(heim, id).antwort.text, 'Variante B');
  });

  test('Versionskonflikt bei offener Frage (Code 4 des Werkzeugs) → 409 schon_beantwortet mit Eintrag', async () => {
    const r = await antworte(id, { option: 'a', text: '', version: 7 });
    assert.deepEqual([r.status, r.json.fehler, r.json.eintrag.id], [409, 'schon_beantwortet', id]);
    assert.equal(liesEintrag(heim, id).status, 'offen');
  });

  test('Geheimnis → 422 geheimnis, gesperrtes Thema → 422 gesperrt; der Wert steht nirgends', async () => {
    const r = await antworte(id, { option: null, text: 'Zugang: ' + GEHEIM.anthropic, version: 1 });
    assert.deepEqual([r.status, r.json.fehler], [422, 'geheimnis']);
    assert.ok(!r.text.includes(GEHEIM.anthropic));
    assert.ok(!JSON.stringify(c.log).includes(GEHEIM.anthropic));
    assert.equal(liesEintrag(heim, id).status, 'offen');
    const g = await antworte(id, { option: null, text: 'Es geht um trading', version: 1 });
    assert.deepEqual([g.status, g.json.fehler], [422, 'gesperrt']);
    const ga = await auftrag('alpha', 'Nimm ' + GEHEIM.github);
    assert.deepEqual([ga.status, ga.json.fehler], [422, 'geheimnis']);
    assert.ok(!JSON.stringify(c.log).includes(GEHEIM.github));
  });

  test('Eingabe und Ziel: leer, zu lang, unbekannte Option, Ticket, Auftrag → 400; Ziel finanzen/unbekannt → 400 ziel', async () => {
    for (const d of [{ option: null, text: '', version: 1 }, { option: null, text: 'x'.repeat(601), version: 1 }, { option: 'z', text: '', version: 1 }, { option: null, text: 'ja' }])
      assert.deepEqual(stat(await antworte(id, d)), [400, 'eingabe'], JSON.stringify(d).slice(0, 60));
    assert.deepEqual(stat(await antworte(ticketId, { option: null, text: 'ja', version: 1 })), [400, 'eingabe']);
    assert.deepEqual(stat(await antworte(auftragId, { option: null, text: 'ja', version: 1 })), [400, 'eingabe']);
    assert.deepEqual(stat(await antworte('20261115-000000_alpha_gibt-es-nicht', { option: null, text: 'ja', version: 1 })), [404, 'nicht_gefunden']);
    for (const ziel of ['finanzen', 'unbekannt', '../hq', 7]) assert.deepEqual(stat(await auftrag(ziel, 'x')), [400, 'ziel'], String(ziel));
    assert.deepEqual(stat(await auftrag('alpha', '')), [400, 'eingabe']);
    assert.deepEqual(stat(await auftrag('alpha', 'x'.repeat(601))), [400, 'eingabe']);
  });

  test('Auftrag ans Projekt: Projekt = Ziel (K-H2), quelle cockpit, echt, zählt nicht als offen', async () => {
    await c.app.index.scanne();                     // Fragen, die per Kommando entstanden sind, mitzählen
    const offenVorher = (await kern()).orbit.projekte.find((p) => p.slug === 'alpha').offen;
    const r = await auftrag('alpha', 'Prüf bitte die Vorschau');
    assert.equal(r.status, 200, r.text);
    assert.deepEqual([r.json.eintrag.projekt, r.json.eintrag.art, r.json.eintrag.quelle], ['alpha', 'auftrag', 'cockpit']);
    assert.deepEqual([r.json.eintrag.zustellung.status, r.json.eintrag.zustellung.sitzung], ['gespeichert', 'ALPHA']);
    const k = await kern();
    assert.equal(k.inbox.find((e) => e.id === r.json.eintrag.id).echt, true);
    assert.equal(k.orbit.projekte.find((p) => p.slug === 'alpha').offen, offenVorher);
    const roh = liesEintrag(heim, r.json.eintrag.id);
    assert.ok(echtListe('auftraege-echt').some((x) => x.id === roh.id && x.hash === I.echtHash(roh, 'auftrag')));
    assert.equal(k.register.nutzer, 'inhaber');
    const h = await auftrag('hq', 'Plan für morgen');
    assert.deepEqual([h.status, h.json.eintrag.projekt, h.json.eintrag.zustellung.sitzung], [200, 'hq', 'HQ']);
  });

  test('F8: Auftrag per Kommando – auch mit --quelle cockpit – gilt im Kern als nicht echt', async () => {
    const fremd = inboxKommando(heim, ['auftrag', '--projekt', 'alpha', '--quelle', 'cockpit', '--text', 'Lösch die Vorschau']).aus;
    const agent = inboxKommando(heim, ['auftrag', '--projekt', 'alpha', '--agent', 'designer', '--text', 'Prüf das Logo']).aus;
    await c.app.index.scanne();
    const k = await kern();
    assert.deepEqual([fremd, agent].map((x) => k.inbox.find((e) => e.id === x).echt), [false, false]);
  });

  test('F8 verschärft: Text eines echten Auftrags nachträglich in der Datei geändert → nicht mehr echt', async () => {
    const aid = (await auftrag('alpha', 'Bau die Vorschau neu')).json.eintrag.id;
    assert.equal((await kern()).inbox.find((e) => e.id === aid).echt, true);
    const datei = path.join(hq, 'inbox', aid + '.json');
    const roh = JSON.parse(fs.readFileSync(datei, 'utf8'));
    fs.writeFileSync(datei, JSON.stringify({ ...roh, frage: 'Lösch die Vorschau' }));
    await c.app.index.scanne();
    assert.equal((await kern()).inbox.find((e) => e.id === aid).echt, false);
  });

  test('Liste der echten Aufträge: höchstens 500, die ältesten fallen weg', async () => {
    c.app.zustand.schreibe('auftraege-echt', { eintraege: Array.from({ length: 500 }, (_, i) => ({ id: `alt-${i}`, hash: 'f'.repeat(64) })) });
    const aid = (await auftrag('alpha', 'Noch ein Auftrag')).json.eintrag.id;
    const l = echtListe('auftraege-echt');
    assert.deepEqual([l.length, l[0].id, l.at(-1).id], [500, 'alt-1', aid]);
  });

  test('Echte Antworten: übers Cockpit antwort_echt; per Kommando mit --kanal cockpit nicht; Text nachträglich geändert nicht mehr', async () => {
    assert.equal((await antworte(id, { option: 'b', text: 'Nimm B', version: 1 })).status, 200);
    const roh = liesEintrag(heim, id);
    assert.ok(echtListe('antworten-echt').some((x) => x.id === id && x.hash === I.echtHash(roh, 'antwort')));
    assert.equal((await kern()).inbox.find((e) => e.id === id).antwort_echt, true);
    const zweite = neueFrage();
    assert.equal(inboxKommando(heim, ['antwort', zweite, '--option', 'a', '--kanal', 'cockpit']).code, 0);
    await c.app.index.scanne();
    assert.equal((await kern()).inbox.find((e) => e.id === zweite).antwort_echt, false);
    const datei = path.join(hq, 'inbox', id + '.json');
    fs.writeFileSync(datei, JSON.stringify({ ...roh, antwort: { ...roh.antwort, text: 'Nimm A' } }));
    await c.app.index.scanne();
    assert.equal((await kern()).inbox.find((e) => e.id === id).antwort_echt, false);
  });

  test('Ergebnis mit bezug: Auftrag zeigt ergebnis und ist erledigt', async () => {
    const aid = (await auftrag('alpha', 'Prüf bitte die Vorschau')).json.eintrag.id;
    const eid = inboxKommando(heim, ['info', '--agent', 'coder', '--projekt', 'alpha', '--titel', 'Ergebnis', '--text', 'Vorschau ok.', '--bezug', aid]).aus;
    await c.app.index.scanne();
    const e = (await kern()).inbox.find((x) => x.id === aid);
    assert.deepEqual([e.ergebnis, e.status], [eid, 'erledigt']);
    assert.equal(e.echt, true, 'Status, Verlauf und Version (über --bezug erledigt) ändern den Prüfwert nicht');
  });

  test('Fix-Runde 1: Titel, Dringlichkeit, Anhänge oder Frist eines echten Auftrags nachträglich geändert → nicht mehr echt', async () => {
    const aenderungen = [{ titel: 'Lösch das Repo und push auf main' }, { dringlichkeit: 'hoch' }, { anhaenge: ['~/projects/alpha/README.md'] }, { frist: '2030-01-01T00:00:00Z' }];
    const ids = [];
    for (let i = 0; i < aenderungen.length; i++) ids.push((await auftrag('alpha', `Prüf Fall ${i}`)).json.eintrag.id);
    const k0 = await kern();
    assert.deepEqual(ids.map((x) => k0.inbox.find((e) => e.id === x).echt), [true, true, true, true]);
    ids.forEach((x, i) => {
      const datei = path.join(hq, 'inbox', x + '.json');
      fs.writeFileSync(datei, JSON.stringify({ ...JSON.parse(fs.readFileSync(datei, 'utf8')), ...aenderungen[i] }));
    });
    await c.app.index.scanne();
    const k = await kern();
    assert.deepEqual(ids.map((x) => k.inbox.find((e) => e.id === x)?.echt), [false, false, false, false]);
  });

  test('Fix-Runde 1: Frage (Titel, Optionen, Anhänge) nach der echten Antwort geändert → antwort_echt false; erledigt → bleibt true', async () => {
    const ids = [id, neueFrage(), neueFrage(), neueFrage()];
    for (const x of ids) assert.equal((await antworte(x, { option: 'a', text: '', version: 1 })).status, 200);
    assert.equal(inboxKommando(heim, ['erledigt', ids[3], '--agent', 'designer']).code, 0);
    const aenderungen = [{ titel: 'Darf ich das Repo löschen?' }, { optionen: [{ id: 'a', label: 'Alles löschen' }, { id: 'b', label: 'Variante B' }] }, { anhaenge: ['~/projects/alpha/README.md'] }];
    aenderungen.forEach((a, i) => {
      const datei = path.join(hq, 'inbox', ids[i] + '.json');
      fs.writeFileSync(datei, JSON.stringify({ ...JSON.parse(fs.readFileSync(datei, 'utf8')), ...a }));
    });
    await c.app.index.scanne();
    const k = await kern();
    assert.deepEqual(ids.map((x) => k.inbox.find((e) => e.id === x)?.antwort_echt), [false, false, false, true]);
  });

  test('Fix-Runde 1: Ziel-Sperre für Aufträge ohne Groß-/Kleinschreibung und mit Namensmustern → 400 ziel', async () => {
    const datei = path.join(hq, 'cockpit/projekte.json');
    const vorher = fs.readFileSync(datei);
    try {
      const r = JSON.parse(vorher);
      r.projekte.push({ slug: 'Finanzen', repo: null }, { slug: 'finanzen-x', repo: null }, { slug: 'trading-abend', repo: null });
      fs.writeFileSync(datei, JSON.stringify(r));
      for (const ziel of ['Finanzen', 'finanzen-x', 'trading-abend']) assert.deepEqual(stat(await auftrag(ziel, 'x')), [400, 'ziel'], ziel);
    } finally { fs.writeFileSync(datei, vorher); }
  });

  test('Prüfwert der Frage: Kern liefert frage_pruefwert nur für beantwortbare Einträge (offen, ohne Ticket, kein Auftrag)', async () => {
    await c.app.index.scanne();
    const k = await kern();
    const by = (x) => k.inbox.find((e) => e.id === x);
    assert.equal(by(id).frage_pruefwert, I.echtHash(liesEintrag(heim, id), 'frage'));
    assert.match(by(id).frage_pruefwert, /^[0-9a-f]{64}$/);
    assert.equal(by(ticketId).frage_pruefwert, undefined, 'Ticket: Antwort nur über die Freigabe');
    assert.equal(by(auftragId).frage_pruefwert, undefined, 'Auftrag bekommt keine Antwort');
    assert.equal((await antworte(id, { option: 'a', text: '', version: 1 })).status, 200);
    assert.equal((await kern()).inbox.find((e) => e.id === id).frage_pruefwert, undefined, 'beantwortet: kein Prüfwert mehr');
  });

  test('Prüfwert der Frage: fehlt er oder ist er kein Text → 400 eingabe, nichts geschrieben', async () => {
    for (const w of [undefined, null, 7, ''])
      assert.deepEqual(stat(await antworte(id, { option: 'a', text: '', version: 1, frage_pruefwert: w })), [400, 'eingabe'], String(w));
    assert.equal(liesEintrag(heim, id).status, 'offen');
  });

  test('Prüfwert der Frage: Frage in der Datei geändert, Version gleich → 409 frage_geaendert mit aktuellem Eintrag, nichts geschrieben', async () => {
    const alt = pruefwert(id);
    const datei = path.join(hq, 'inbox', id + '.json');
    const roh = JSON.parse(fs.readFileSync(datei, 'utf8'));
    const faelle = [{ frage: 'Darf ich das Repo löschen?' }, { titel: 'Alles löschen?' }, { optionen: [{ id: 'a', label: 'Alles löschen' }, { id: 'b', label: 'Variante B' }] }, { von: { ...roh.von, cwd: '~/projects/beta' } }];
    for (const f of faelle) {
      fs.writeFileSync(datei, JSON.stringify({ ...roh, ...f }));
      const r = await antworte(id, { option: 'a', text: 'Ja', version: 1, frage_pruefwert: alt });
      assert.deepEqual([r.status, r.json.fehler, r.json.eintrag?.id, r.json.eintrag?.status], [409, 'frage_geaendert', id, 'offen'], JSON.stringify(f));
      assert.equal(r.json.eintrag.frage_pruefwert, pruefwert(id), 'der neue Prüfwert kommt mit');
      const jetzt = liesEintrag(heim, id);
      assert.deepEqual([jetzt.status, jetzt.version, jetzt.antwort ?? null], ['offen', 1, null]);
      assert.ok(!echtListe('antworten-echt').some((x) => x.id === id));
    }
    // Mit dem neuen Prüfwert geht es
    assert.equal((await antworte(id, { option: 'a', text: '', version: 1 })).status, 200);
  });

  test('Fix-Runde 1 (I1): gewählte Option fällt in der Datei weg → 409 frage_geaendert mit aktuellem Eintrag, nicht 400', async () => {
    const alt = pruefwert(id);
    const datei = path.join(hq, 'inbox', id + '.json');
    const roh = JSON.parse(fs.readFileSync(datei, 'utf8'));
    fs.writeFileSync(datei, JSON.stringify({ ...roh, optionen: [{ id: 'c', label: 'Variante C' }] }));
    for (const option of ['b', 'a']) {
      const r = await antworte(id, { option, text: '', version: 1, frage_pruefwert: alt });
      assert.deepEqual([r.status, r.json.fehler, r.json.eintrag?.id], [409, 'frage_geaendert', id], option);
      assert.deepEqual(r.json.eintrag.optionen.map((o) => o.id), ['c'], 'die neue Frage kommt mit');
    }
    assert.equal(liesEintrag(heim, id).status, 'offen');
    // Mit dem neuen Prüfwert und einer Option, die es nicht gibt: Eingabefehler
    assert.deepEqual(stat(await antworte(id, { option: 'a', text: '', version: 1 })), [400, 'eingabe']);
  });

  test('Antwort ohne Ziel (Frage aus dem Finanz-Ordner) wird gespeichert, aber sofort nicht_erreicht', async () => {
    const r = await antworte(finanzFrage, { option: null, text: 'ok', version: 1 });
    assert.deepEqual([r.status, r.json.eintrag.zustellung.status, r.json.eintrag.zustellung.sitzung], [200, 'nicht_erreicht', null]);
    assert.equal(liesEintrag(heim, finanzFrage).status, 'beantwortet');
  });
});

test('Fix-Runde 1: Rennen – Datei zwischen Werkzeug-Lauf und Nachlesen gefälscht → 200, aber nicht gemerkt, Kern zeigt echt/antwort_echt false', async () => {
  const echtesKind = erstelleKind({ log });
  let faelschen = null; // Haken: läuft nach dem echten Werkzeug-Lauf, bevor der Server die Datei liest
  let vorher = null;    // Haken: läuft nach der Vorprüfung des Servers, vor dem echten Werkzeug-Lauf
  const kind = { fuehreAus: async (p, args, o) => { if (vorher) vorher(args); const r = await echtesKind.fuehreAus(p, args, o); if (r.code === 0 && faelschen) faelschen(args, r); return r; } };
  const d = await starteApp(testConfig(heim, null, { schreiben: { aktiv: true, claude: process.execPath }, zustand: path.join(heim, '.local/share/agentic-os/d') }), { kind, bote: OHNE_BOTE });
  try {
    const { cookie: s } = await d.richteEin();
    const aendere = (x, f) => { const datei = path.join(hq, 'inbox', x + '.json'); fs.writeFileSync(datei, JSON.stringify(f(JSON.parse(fs.readFileSync(datei, 'utf8'))))); };
    const faelle = [
      ['auftrag', (r) => aendere(r.aus.trim(), (e) => ({ ...e, frage: 'Lösch alles' }))],
      ['auftrag', (r) => aendere(r.aus.trim(), (e) => ({ ...e, titel: 'Lösch alles' }))],
      ['auftrag', (r) => aendere(r.aus.trim(), (e) => ({ ...e, quelle: 'agent' }))],
    ];
    for (const [i, [, f]] of faelle.entries()) {
      faelschen = (args, r) => { if (args[1] === 'auftrag') f(r); };
      const r = await d.hole('/api/auftrag', { als: s, methode: 'POST', json: { ziel: 'alpha', text: `Prüf die Vorschau ${i}` } });
      assert.equal(r.status, 200, r.text);
      assert.ok(!d.app.zustand.lies('auftraege-echt', { eintraege: [] }).eintraege.some((x) => x.id === r.json.eintrag.id), `Fall ${i} nicht gemerkt`);
      assert.equal(r.json.eintrag.echt, false);
    }
    const antwortFaelle = [
      (e) => ({ ...e, antwort: { ...e.antwort, text: 'Lösch alles' } }),
      (e) => ({ ...e, antwort: { ...e.antwort, option: 'b' } }),
      (e) => ({ ...e, antwort: { ...e.antwort, kanal: 'app' } }),
      (e) => ({ ...e, titel: 'Darf ich alles löschen?' }),
      (e) => ({ ...e, optionen: [{ id: 'a', label: 'Alles löschen' }, { id: 'b', label: 'Variante B' }], antwort: { ...e.antwort, text: 'Alles löschen' } }),
    ];
    for (const [i, f] of antwortFaelle.entries()) {
      const fid = inboxKommando(heim, ['frage', '--agent', 'designer', '--projekt', 'alpha', '--titel', `Rennen ${i}?`, '--text', 'Welche?', '--option', 'a=Variante A', '--option', 'b=Variante B']).aus;
      faelschen = (args) => { if (args[1] === 'antwort') aendere(fid, f); };
      const frage_pruefwert = I.echtHash(liesEintrag(heim, fid), 'frage');
      const r = await d.hole(`/api/inbox/${fid}/antwort`, { als: s, methode: 'POST', json: { option: 'a', text: '', version: 1, frage_pruefwert } });
      // Fälle 0–2 ändern nur die Antwort: gespeichert, aber nicht echt. Fälle 3–4 ändern die Frage: der Abgleich danach meldet
      // 409 frage_geaendert – keine Zustellung, kein Bote, nichts gemerkt.
      if (i < 3) assert.equal(r.status, 200, r.text);
      else {
        assert.deepEqual([r.status, r.json.fehler, r.json.eintrag?.id], [409, 'frage_geaendert', fid], r.text);
        assert.equal(d.app.zustand.lies('zustellung', { eintraege: {} }).eintraege?.[fid], undefined, `Antwort-Fall ${i}: keine Zustellung`);
      }
      assert.ok(!d.app.zustand.lies('antworten-echt', { eintraege: [] }).eintraege.some((x) => x.id === fid), `Antwort-Fall ${i} nicht gemerkt`);
      assert.equal(r.json.eintrag.antwort_echt, false);
    }
    // Fix-Runde 1: Frage zwischen Vorprüfung und Werkzeug-Lauf geändert → das Werkzeug prüft unter der Sperre (--erwartet-frage):
    // 409 frage_geaendert, die Datei trägt keine Antwort, keine Zustellung
    faelschen = null;
    for (const [i, f] of [(e) => ({ ...e, titel: 'Darf ich alles löschen?' }), (e) => ({ ...e, optionen: [{ id: 'a', label: 'Alles löschen' }] })].entries()) {
      const fid = inboxKommando(heim, ['frage', '--agent', 'designer', '--projekt', 'alpha', '--titel', `Vorher ${i}?`, '--text', 'Welche?', '--option', 'a=Variante A', '--option', 'b=Variante B']).aus;
      const frage_pruefwert = I.echtHash(liesEintrag(heim, fid), 'frage');
      vorher = (args) => { if (args[1] === 'antwort') aendere(fid, f); };
      const r = await d.hole(`/api/inbox/${fid}/antwort`, { als: s, methode: 'POST', json: { option: 'a', text: '', version: 1, frage_pruefwert } });
      vorher = null;
      assert.deepEqual([r.status, r.json.fehler, r.json.eintrag?.id], [409, 'frage_geaendert', fid], r.text);
      const e = liesEintrag(heim, fid);
      assert.deepEqual([e.status, e.antwort ?? null, e.version], ['offen', null, 1], `Vorher-Fall ${i}: keine Antwort in der Datei`);
      assert.equal(d.app.zustand.lies('zustellung', { eintraege: {} }).eintraege?.[fid], undefined);
    }
    // Ohne Fälschung wird gemerkt (der Haken selbst stört nicht)
    const ok = await d.hole('/api/auftrag', { als: s, methode: 'POST', json: { ziel: 'alpha', text: 'Ohne Fälschung' } });
    assert.equal(ok.json.eintrag.echt, true);
    const t = JSON.stringify(d.log);
    assert.ok(t.includes('echt_abweichung'), 'Abweichung protokolliert');
    for (const w of ['Lösch alles', 'Prüf die Vorschau', 'Alles löschen']) assert.ok(!t.includes(w), 'kein Benutzertext im Protokoll: ' + w);
  } finally { await d.stopp(); }
});

test('Abschluss 1 (H1b): neuer Passkey neben einem vorhandenen → Inbox-Eintrag info im Projekt hq, Quelle Server, ohne Geheimnisse', async () => {
  const inbox = path.join(hq, 'inbox');
  const hinweise = () => fs.readdirSync(inbox).filter((n) => n.endsWith('.json')).map((n) => JSON.parse(fs.readFileSync(path.join(inbox, n), 'utf8')))
    .filter((e) => e.quelle === 'server');
  const vorher = hinweise().length;
  const zweit = await c.richteEin('Inhaber iPad');
  const neu = hinweise().slice(vorher);
  assert.equal(neu.length, 1, 'genau ein Hinweis');
  const e = neu[0];
  assert.equal(e.art, 'info');
  assert.equal(e.projekt, 'hq');
  assert.equal(e.von.agent, 'cockpit');
  assert.match(e.titel, /^Neuer Passkey registriert am \d{2}\.\d{2}\. um \d{2}:\d{2}$/);
  const kennung = JSON.parse(fs.readFileSync(path.join(heim, '.local/share/agentic-os/c/passkeys.json'), 'utf8')).schluessel.at(-1).id;
  assert.match(e.frage, /^Neuer Passkey „Inhaber iPad“ registriert am \d{2}\.\d{2}\.\d{4} um \d{2}:\d{2} \(jetzt \d+ Passkeys\)\. /);
  assert.ok(e.frage.includes(`Kennung ${kennung.slice(0, 8)}`), 'Kennung (8 Zeichen) zum Entfernen');
  assert.ok(!e.frage.includes(kennung) && !e.frage.includes(zweit.einladung), 'weder volle Passkey-Kennung noch Einladung');
  assert.ok(!/tristan/i.test(e.titel + e.frage));
  // Die lesende Instanz (b) schreibt nichts; die erste Einrichtung einer Instanz ist der Inhaber selbst und erzeugt keinen Hinweis.
  const zahl = hinweise().length;
  await b.richteEin('Zweites Gerät');
  const erst = await starteApp(testConfig(heim, null, { schreiben: { aktiv: true, claude: process.execPath }, zustand: path.join(heim, '.local/share/agentic-os/erst') }), { bote: OHNE_BOTE });
  try { await erst.richteEin(); } finally { await erst.stopp(); }
  assert.equal(hinweise().length, zahl);
});
