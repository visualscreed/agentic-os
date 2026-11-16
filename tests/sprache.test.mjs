// Phase 2, Aufgabe 14: Sprache. POST /api/sprache nimmt den Ton (audio/*, höchstens 5 MB), legt ihn als Wegwerfdatei im Zustand ab,
// wandelt ihn mit ffmpeg (Rohdaten) und faster-whisper (server/sprache/whisper.py) um und löscht beide Dateien danach – auch bei
// Fehler und Zeitlimit. Protokoll nur Dauer und Ergebnis, nie Text oder Ton.
// npm test startet nie ein echtes ffmpeg oder Whisper: config.schreiben.sprache.python/ffmpeg zeigen auf tests/daten/falsches-*.mjs
// (Kopie nach <heim>/bin mit #!<node>), die ihre Aufrufe nach <heim>/bin/protokoll.jsonl schreiben.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { neuesHeim, neuesHq, aufraeumen, REPO } from './hilfen.mjs';
import { testConfig, starteApp, schreibeOberflaeche, LOGIN } from './fixture.mjs';
import { wortliste } from '../server/sprache.mjs';
import { grundKopfzeilen } from '../server/http/kopfzeilen.mjs';

let heim, config, a, b, c, d, cookie, cookieB, cookieC, cookieD, configD;
const bin = (...t) => path.join(heim, 'bin', ...t);
const setzeModus = (m) => { fs.writeFileSync(bin('modus.txt'), m); fs.rmSync(bin('protokoll.jsonl'), { force: true }); };
const protokoll = () => { try { return fs.readFileSync(bin('protokoll.jsonl'), 'utf8').split('\n').filter(Boolean).map((z) => JSON.parse(z)); } catch { return []; } };
const stat = (r) => [r.status, r.json?.fehler];
const cookies = new Map();
const ton = (mime, buf, inst = a) => inst.hole('/api/sprache', { als: cookies.get(inst), methode: 'POST', roh: buf, kopf: { 'content-type': mime } });
const kopiere = (quelle, ziel) => {
  const z = fs.readFileSync(path.join(REPO, 'tests/daten', quelle), 'utf8').split('\n');
  z[0] = `#!${process.execPath}`;
  fs.writeFileSync(bin(ziel), z.join('\n'), { mode: 0o700 });
  fs.chmodSync(bin(ziel), 0o700);
};

before(async () => {
  heim = neuesHeim('sprache');
  neuesHq(heim);
  schreibeOberflaeche(heim);
  fs.mkdirSync(bin(), { recursive: true });
  kopiere('falsches-whisper.mjs', 'python');
  kopiere('falsches-ffmpeg.mjs', 'ffmpeg');
  setzeModus('ok');
  const sprache = { python: bin('python'), ffmpeg: bin('ffmpeg'), modell: 'small', woerter: ['Kalender'] };
  const z = (n) => path.join(heim, '.local/share/agentic-os', n);
  config = testConfig(heim, null, { schreiben: { aktiv: true, claude: bin('claude'), sprache }, zustand: z('a') });
  a = await starteApp(config);
  // lesende Instanz (Schalter aus, Sprache eingetragen) und schreibende ohne Sprache
  b = await starteApp(testConfig(heim, null, { schreiben: { aktiv: false, sprache }, zustand: z('b') }));
  c = await starteApp(testConfig(heim, null, { schreiben: { aktiv: true, claude: bin('claude') }, zustand: z('c') }));
  // wie a, aber mit kurzem Zeitlimit für die Umwandlung (300 ms), eigener Zustand
  configD = testConfig(heim, null, { schreiben: { aktiv: true, claude: bin('claude'), sprache }, zustand: z('d') });
  d = await starteApp(configD, { spracheZeitlimitMs: 300, jsonZeitlimitMs: 300 });
  for (const inst of [a, b, c, d]) cookies.set(inst, (await inst.richteEin()).cookie);
  [cookie, cookieB, cookieC, cookieD] = [a, b, c, d].map((x) => cookies.get(x));
});
after(async () => { for (const x of [a, b, c, d]) await x?.stopp(); aufraeumen(heim); });

test('Umwandeln: Text zurück, Ton- und Rohdatei danach gelöscht, Protokoll ohne Text', async () => {
  const r = await ton('audio/mp4', Buffer.alloc(10240, 1));
  assert.deepEqual([r.status, r.json.text, typeof r.json.dauer_ms], [200, 'Prüf bitte die Vorschau', 'number']);
  assert.deepEqual(fs.readdirSync(path.join(config.zustand, 'sprache')), []);
  assert.ok(!JSON.stringify(a.log).includes('Vorschau'));
  assert.ok(a.log.some((l) => l.ereignis === 'sprache' && l.ergebnis === 'ok'));
  // Die Rohdaten von ffmpeg lagen beim Aufruf von Whisper vor (gleicher Pfad), danach ist auch diese Datei weg
  const p = protokoll(); const ff = p.find((x) => x.programm === 'ffmpeg'); const py = p.find((x) => x.programm === 'python');
  assert.equal(py.roh_da, true);
  assert.equal(py.args[2], ff.args.at(-1));
  assert.ok(py.args[2].startsWith(path.join(config.zustand, 'sprache') + path.sep));
  // Protokoll-Zeile: genau Dauer und Ergebnis
  const z = a.log.find((l) => l.ereignis === 'sprache');
  assert.deepEqual(Object.keys(z).sort(), ['dauer_ms', 'ereignis', 'ergebnis', 'stufe']);
});

test('Leer, Fehler, Zeitlimit: 200 leer bzw. 500 umwandeln, Dateien trotzdem gelöscht', async () => {
  setzeModus('leer'); const l = await ton('audio/webm;codecs=opus', Buffer.alloc(1024, 1));
  assert.deepEqual([l.status, l.json.text], [200, '']);
  setzeModus('fehler'); assert.deepEqual(stat(await ton('audio/mp4', Buffer.alloc(1024, 1))), [500, 'umwandeln']);
  // Zeitlimit: Instanz d mit opts.spracheZeitlimitMs = 300 (a braucht für den Test „Grenzen“ das volle Zeitlimit)
  setzeModus('langsam'); assert.deepEqual(stat(await ton('audio/mp4', Buffer.alloc(1024, 1), d)), [500, 'umwandeln']);
  assert.deepEqual(fs.readdirSync(path.join(config.zustand, 'sprache')), []);
  assert.deepEqual(fs.readdirSync(path.join(configD.zustand, 'sprache')), []);
  assert.deepEqual(a.log.filter((x) => x.ereignis === 'sprache').map((x) => x.ergebnis).slice(-2), ['leer', 'fehler']);
  assert.deepEqual(d.log.filter((x) => x.ereignis === 'sprache').map((x) => x.ergebnis), ['fehler']);
  assert.ok(!JSON.stringify(d.log).includes('Vorschau'));
});

test('Grenzen: > 5 MB 413, text/plain 415, zweite gleichzeitige 429, lesend 403 nur_lesen, ohne sprache 403 sprache_aus', async () => {
  assert.deepEqual(stat(await ton('audio/mp4', Buffer.alloc(5 * 1024 * 1024 + 1))), [413, 'zu_gross']);
  assert.deepEqual(stat(await ton('text/plain', Buffer.alloc(10))), [415, 'inhaltstyp']);
  assert.deepEqual(stat(await ton('audio/wav', Buffer.alloc(10))), [415, 'inhaltstyp']);
  setzeModus('langsam');
  const [x, y] = await Promise.all([ton('audio/mp4', Buffer.alloc(10, 1)), ton('audio/mp4', Buffer.alloc(10, 1))]);
  assert.deepEqual([x.status, y.status].sort(), [200, 429]);
  assert.equal([x, y].find((r) => r.status === 429).json.fehler, 'zu_oft');
  assert.deepEqual(stat(await ton('audio/mp4', Buffer.alloc(10, 1), b)), [403, 'nur_lesen']);
  assert.deepEqual(stat(await ton('audio/mp4', Buffer.alloc(10, 1), c)), [403, 'sprache_aus']);
  assert.deepEqual(stat(await ton('audio/mp4', Buffer.alloc(0))), [400, 'eingabe']);
  // fremde Herkunft wie bei jedem Schreibweg
  assert.deepEqual(stat(await a.hole('/api/sprache', { als: cookie, methode: 'POST', roh: Buffer.alloc(10, 1), kopf: { 'content-type': 'audio/mp4', origin: 'https://fremd.example' } })), [403, 'herkunft']);
});

test('Häufigkeit: höchstens 6 Umwandlungen je Minute und Sitzung', async () => {
  setzeModus('ok');
  const neu = (await a.richteEin()).cookie; // eigene Sitzung (die übrigen Tests nutzen die erste)
  const s = [];
  for (let i = 0; i < 7; i++) s.push((await a.hole('/api/sprache', { als: neu, methode: 'POST', roh: Buffer.alloc(10, 1), kopf: { 'content-type': 'audio/mp4' } })).status);
  assert.deepEqual(s, [200, 200, 200, 200, 200, 200, 429]);
});

test('Aufrufe: ffmpeg schneidet bei 120 s, Python mit -I und offline, Wortliste aus dem Register, keine Shell', async () => {
  setzeModus('ok'); await ton('audio/mp4', Buffer.alloc(10, 1));
  const p = protokoll();
  const ff = p.find((x) => x.programm === 'ffmpeg'), py = p.find((x) => x.programm === 'python');
  for (const s of ['-t', '120', '-ar', '16000', '-ac', '1', '-f', 'f32le']) assert.ok(ff.args.includes(s), s);
  assert.equal(py.args[0], '-I');
  assert.equal(py.args[1], path.join(REPO, 'server/sprache/whisper.py'));
  assert.equal(py.args[3], 'small');
  assert.equal(py.env.HF_HUB_OFFLINE, '1');
  assert.equal(py.env.OMP_NUM_THREADS, '2');
  assert.deepEqual(Object.keys(py.env).filter((k) => !['HOME', 'PATH', 'HF_HUB_OFFLINE', 'OMP_NUM_THREADS'].includes(k)), [], 'nur die festen Variablen');
  assert.equal(py.env.HOME, heim);
  assert.ok(['ALPHA', 'HQ', 'Kalender'].every((w) => py.args.at(-1).includes(w)));
  // ffmpeg: Demuxer nach dem Inhaltstyp fest, nur das Datei-Protokoll (keine Playlists, keine Netzadressen)
  assert.deepEqual(ff.args.slice(ff.args.indexOf('-f'), ff.args.indexOf('-f') + 2), ['-f', 'mov']);
  assert.ok(ff.args.includes('-nostdin') && ff.args.join(' ').includes('-protocol_whitelist file'));
});

test('Permissions-Policy: Mikrofon nur auf der schreibenden Instanz mit Sprache', async () => {
  assert.match((await a.hole('/')).kopf.get('permissions-policy'), /microphone=\(self\)/);
  assert.match((await b.hole('/')).kopf.get('permissions-policy'), /microphone=\(\)/);
  assert.match((await c.hole('/')).kopf.get('permissions-policy'), /microphone=\(\)/);
});

test('/auth/status meldet sprache nur mit Schalter und Sprache', async () => {
  assert.equal((await a.hole('/auth/status', { als: cookie })).json.sprache, true);
  assert.equal((await b.hole('/auth/status', { als: cookieB })).json.sprache, false);
  assert.equal((await c.hole('/auth/status', { als: cookieC })).json.sprache, false);
  assert.ok(cookieD);
});

test('Körper ohne Content-Length: über 5 MB 413, über 10 MB getrennt; abgebrochener Upload gibt die Sitzung wieder frei', async () => {
  setzeModus('ok');
  const neu = (await a.richteEin()).cookie;
  const strom = (bytes, abbruch = false) => new ReadableStream({
    start(c) { let n = 0; const stueck = Buffer.alloc(256 * 1024, 1); while (n < bytes) { c.enqueue(stueck); n += stueck.length; } if (abbruch) c.error(new Error('weg')); else c.close(); },
  });
  const sende = (body) => fetch(a.basis + '/api/sprache', { method: 'POST', duplex: 'half', body,
    headers: { 'tailscale-user-login': 'inhaber@example.com', cookie: neu, origin: config.auth.origin, 'content-type': 'audio/mp4' } });
  const r = await sende(strom(11 * 1024 * 1024)).then((x) => x.status, () => 'getrennt');
  assert.ok(r === 413 || r === 'getrennt', String(r));
  await sende(strom(512 * 1024, true)).catch(() => {});
  await new Promise((ok) => setTimeout(ok, 100));
  const danach = await a.hole('/api/sprache', { als: neu, methode: 'POST', roh: Buffer.alloc(10, 1), kopf: { 'content-type': 'audio/mp4' } });
  assert.equal(danach.status, 200, 'Sitzung nicht mehr „laufend“');
});

// ───────────── Fix-Runde 1 (Review Aufgabe 14) ─────────────
async function warteBis(f, ms = 5000) {
  const bis = Date.now() + ms;
  while (!f()) { if (Date.now() > bis) throw new Error('Zeit abgelaufen beim Warten'); await new Promise((ok) => setTimeout(ok, 20)); }
}

test('Neustart: Reste in <zustand>/sprache aus einem abgebrochenen Lauf werden beim Start gelöscht', async () => {
  const z = path.join(heim, '.local/share/agentic-os', 'e');
  fs.mkdirSync(path.join(z, 'sprache'), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(z, 'sprache', 'abc.bin'), 'ton'); fs.writeFileSync(path.join(z, 'sprache', 'abc.f32'), 'roh');
  const e = await starteApp(testConfig(heim, null, { schreiben: { aktiv: true, claude: bin('claude') }, zustand: z }));
  try {
    assert.deepEqual(fs.existsSync(path.join(z, 'sprache')) ? fs.readdirSync(path.join(z, 'sprache')) : [], [], 'auch ohne schreiben.sprache');
  } finally { await e.stopp(); }
});

test('Abbruch durch das Gerät: Umwandlung endet sofort (Prozess beendet), Dateien gelöscht, Protokoll „abgebrochen“, Sitzung frei', async () => {
  setzeModus('langsam');
  const neu = (await a.richteEin()).cookie;
  const vorher = a.log.filter((x) => x.ereignis === 'sprache').length;
  const ac = new AbortController();
  const t0 = Date.now();
  const anfrage = fetch(a.basis + '/api/sprache', { method: 'POST', signal: ac.signal, body: Buffer.alloc(10, 1),
    headers: { 'tailscale-user-login': LOGIN, cookie: neu, origin: config.auth.origin, 'content-type': 'audio/mp4' } }).catch((e) => e.name);
  await warteBis(() => protokoll().some((x) => x.programm === 'python'));
  ac.abort();
  assert.equal(await anfrage, 'AbortError');
  await warteBis(() => a.log.filter((x) => x.ereignis === 'sprache').length > vorher);
  const z = a.log.filter((x) => x.ereignis === 'sprache').at(-1);
  assert.equal(z.ergebnis, 'abgebrochen');
  assert.ok(Date.now() - t0 < 1800, `endet vor dem langsamen Whisper (2 s): ${Date.now() - t0} ms`);
  assert.deepEqual(fs.readdirSync(path.join(config.zustand, 'sprache')), []);
  setzeModus('ok');
  const r = await a.hole('/api/sprache', { als: neu, methode: 'POST', roh: Buffer.alloc(10, 1), kopf: { 'content-type': 'audio/mp4' } });
  assert.deepEqual([r.status, r.json.text], [200, 'Prüf bitte die Vorschau'], 'Sitzung nicht mehr „laufend“');
});

test('Wortliste: Steuerzeichen (auch NUL) werden Leerzeichen; bei Überlänge bleiben die Register-Namen, und zwar am Ende (Whisper kürzt vorn)', () => {
  const reg = { projekte: [{ slug: 'alpha', name: 'AL\u0000PHA' }, { slug: 'beta', name: 'Be\u0007ta\nReisen' }, { slug: 'finanzen', name: 'Geheim' }] };
  const w = wortliste(reg, ['Kalender', 'X\u001fY']);
  assert.ok(!/[\u0000-\u001f\u007f]/.test(w), JSON.stringify(w));
  assert.ok(!w.includes('Geheim'));
  assert.ok(w.endsWith('HQ, AL PHA, Be ta Reisen'), w);
  assert.ok(w.startsWith('Kalender, X Y'), w);
  const viele = Array.from({ length: 300 }, (_, i) => `Wort${i}`);
  const lang = wortliste(reg, viele);
  assert.ok(lang.length <= 600, String(lang.length));
  assert.ok(lang.endsWith('HQ, AL PHA, Be ta Reisen'), lang.slice(-60));
  assert.ok(lang.startsWith('Wort0, Wort1'), 'Wörter der Konfiguration in ihrer Reihenfolge, so viele Platz haben');
});

test('Permissions-Policy: Cloudflare-Instanz nie mit Mikrofon (auch mit Sprache im Block)', () => {
  const sprache = { python: '/x/python', ffmpeg: '/x/ffmpeg', modell: 'small', woerter: [] };
  const cf = testConfig(heim, null, { auth: { quelle: 'cloudflare-access', rp_id: 'cockpit.test.example', origin: 'https://cockpit.test.example',
    cloudflare: { team_domain: 'https://testteam.cloudflareaccess.com', aud: ['a'.repeat(64)], emails: ['inhaber@example.com'] } }, schreiben: { aktiv: false, sprache } });
  assert.match(grundKopfzeilen(cf)['Permissions-Policy'], /microphone=\(\)/);
  // selbst wenn der Schalter an wäre (Konfigurationsfehler, hier von Hand gebaut): Laufzeit-Sperre über schreibenErlaubt
  const erzwungen = { ...cf, auth: { ...cf.auth }, schreiben: { ...cf.schreiben, aktiv: true } };
  assert.match(grundKopfzeilen(erzwungen)['Permissions-Policy'], /microphone=\(\)/);
});

test('Upload-Zeit: /api/sprache darf mindestens 120 s hochladen; JSON-Körper bleiben kurz (Instanz d: 300 ms)', async () => {
  assert.ok(a.app.server.requestTimeout >= 120000, String(a.app.server.requestTimeout));
  const e = await d.richteEin();
  let schiebe;
  const koerper = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"ziel":"hq",')); schiebe = () => { c.enqueue(new TextEncoder().encode('"text":"x"}')); c.close(); }; } });
  const anfrage = fetch(d.basis + '/api/auftrag', { method: 'POST', duplex: 'half', body: koerper,
    headers: { 'tailscale-user-login': LOGIN, cookie: e.cookie, origin: configD.auth.origin, 'content-type': 'application/json' } });
  await new Promise((ok) => setTimeout(ok, 700)); try { schiebe(); } catch { /* Verbindung schon zu */ }
  const r = await anfrage.then((x) => x.status, () => 'getrennt');
  assert.ok(r === 408 || r === 'getrennt', String(r));
});
