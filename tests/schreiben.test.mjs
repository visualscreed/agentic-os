// Phase 2, Schreiben: Schalter „schreiben“, Schreib-Tor (Passkey-Sitzung, Herkunft, Inhaltstyp, Häufigkeit) und das Tor für Kindprozesse.
// Instanz a schreibt (Stub-Wege nach dem Tor), Instanz b ist die lesende Instanz mit Verweis auf die Tailnet-Adresse,
// Instanz c schreibt ohne Stub (leerer Verteiler: nach dem Tor 404).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pruefeConfig } from '../server/config.mjs';
import { schreibenErlaubt } from '../server/schreiben/tor.mjs';
import { erstelleKind } from '../server/kind.mjs';
import { erstelleZustand } from '../server/zustand.mjs';
import { neuesHeim, neuesHq, aufraeumen } from './hilfen.mjs';
import { testConfig, starteApp, ORIGIN, LOGIN } from './fixture.mjs';

let heim, a, b, c, cookie, cookieB, cookieC;
const stat = (r) => [r.status, r.json?.fehler];
const zeilen = [];
// Sammel-Protokoll: JSON.stringify(log) zeigt alle Einträge (für die Prüfung „nie Argumente im Protokoll“).
const log = { zeilen, info: (e, f) => zeilen.push({ e, ...f }), warn: (e, f) => zeilen.push({ e, ...f }), fehler: (e, f) => zeilen.push({ e, ...f }) };
const TAILNET = 'https://cockpit.tailnet.example';

const grund = (h) => ({ mandant: 'test', home: h, register: '~/hq/cockpit/projekte.json', inbox: '~/hq/inbox', port: 7999 });
let cf, ts;

before(async () => {
  heim = neuesHeim('schreiben');
  neuesHq(heim);
  cf = { ...grund(heim), auth: { quelle: 'cloudflare-access', rp_id: 'cockpit.example.app', origin: 'https://cockpit.example.app', cloudflare: { team_domain: 'https://testteam.cloudflareaccess.com', aud: 'a'.repeat(32), emails: ['inhaber@example.com'] } } };
  ts = { ...grund(heim), auth: { quelle: 'tailscale', rp_id: 'cockpit.test.example', origin: ORIGIN, tailscale_logins: [LOGIN] } };
  const zustandVon = (n) => path.join(heim, '.local/share/agentic-os', n);
  // Stub-Weg: läuft erst nach Tor und Häufigkeit und antwortet 200.
  const schreibRouten = async (req, res, pfad, ctx, hilfen) => { hilfen.sendeJson(req, res, 200, { ok: true, pfad }); return true; };
  a = await starteApp(testConfig(heim, null, { schreiben: { aktiv: true, claude: process.execPath }, zustand: zustandVon('a') }), { schreibRouten });
  b = await starteApp(testConfig(heim, null, { tailnet_url: TAILNET, zustand: zustandVon('b') }));
  c = await starteApp(testConfig(heim, null, { schreiben: { aktiv: true, claude: process.execPath }, zustand: zustandVon('c') }));
  cookie = (await a.richteEin()).cookie;
  cookieB = (await b.richteEin()).cookie;
  cookieC = (await c.richteEin()).cookie;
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

test('Schreib-Tor: leerer Verteiler antwortet nach dem Tor 404; Lese-Adressen bleiben 405; die Gedächtnis-Suche bleibt eigener Weg', async () => {
  const post = (pfad, o = {}) => c.hole(pfad, { als: cookieC, methode: 'POST', json: { ziel: 'hq', text: 'x' }, ...o });
  assert.deepEqual(stat(await post('/api/auftrag')), [404, 'nicht_gefunden']);
  assert.deepEqual(stat(await post('/api/inbox/20261112-090000_alpha_x/antwort')), [404, 'nicht_gefunden']);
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
