// Befunde M1 bis M6 und G1 bis G4, G6 aus docs/sicherheitspruefung-opus.md: je ein Test, der auf 091e2b3 rot war
// und nach der Behebung grün ist (G5 und G7: siehe Bericht).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { aufraeumen, schreibe, GEHEIM, MUSTER, PNG, REPO } from './hilfen.mjs';
import { baueHeim, testConfig, starteApp, schreibeOberflaeche, ORIGIN, LOGIN } from './fixture.mjs';
import { maskiere, MASKE } from '../server/gemeinsam.mjs';
import { pruefeConfig, ConfigFehler } from '../server/config.mjs';
import { erstellePfadWaechter } from '../server/sicherheit/pfade.mjs';
import { erstelleZustand } from '../server/zustand.mjs';
import { erstellePasskeys } from '../server/auth/passkey.mjs';

let f, a, eing, als;
const zustandIn = (name) => path.join(f.heim, '.local/share/agentic-os', name);
const authMit = (extra) => ({ rp_id: 'cockpit.test.example', origin: ORIGIN, tailscale_logins: [LOGIN], tailscale_proxy_uid: process.getuid(), ...extra });

before(async () => {
  f = baueHeim('mittel');
  schreibeOberflaeche(f.heim);
  const p = f.p;
  // M2: Orte, die nie erscheinen dürfen – diesmal ohne jede Sperre in der Konfiguration, dafür als Wurzeln im Register
  schreibe(p('.claude/plans/plan.md'), '# Plan aus einer Sitzung\n');
  schreibe(p('.verborgen/bild.png'), PNG);
  schreibe(p('.ssh/schluessel.png'), PNG);
  schreibe(p('kunden/liste.pdf'), '%PDF-1.4 kunden');
  schreibe(p('lose.png'), PNG);
  schreibe(p('projects/alpha/unter/.intern/bild.png'), PNG);
  const reg = JSON.parse(fs.readFileSync(f.hq.register, 'utf8'));
  reg.weitere_ordner.push({ pfad: '~/.claude' }, { pfad: '~/.verborgen' }, { pfad: '~/.ssh' }, { pfad: '~/finanzen' }, { pfad: '~/kunden' }, { pfad: '~' });
  reg.projekte[0].artefakt_ordner.push('unter/.intern');
  reg.sperr_ordner = ['~/finanzen', '~/kunden'];
  fs.writeFileSync(f.hq.register, JSON.stringify(reg, null, 2));
  // G4: SVG mit Geheimnis im Text
  schreibe(p('projects/alpha/design/logo-zugang.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text>${GEHEIM.anthropic}</text></svg>`);

  a = await starteApp(testConfig(f.heim, null, { sperren: [] }));
  eing = await a.richteEin();
  als = eing.cookie;
  await a.app.index.hole();
});
after(async () => { await a.stopp(); aufraeumen(f.heim); });

const dateien = () => [...a.app.index.aktuell().dateien.values()];
const dateiId = (name) => (dateien().find((d) => d.name === name) || {}).id || null;
async function entwurfUrl(cookie = als) {
  const d = dateien().find((x) => x.art === 'entwurf' && x.abs.includes('/design/proto/'));
  const z = await a.hole('/api/entwurf/' + d.id, { als: cookie });
  assert.equal(z.status, 200);
  return z.json.url;
}

// ───────────────────────── M1 ─────────────────────────

test('M1 Tailscale-Kopfzeile zählt nur von der Verbindung des Proxys (Besitzer des Client-Sockets); Sperre wächst statt 5 Minuten für alle', async () => {
  // Standard: nur root (tailscaled) darf die Kopfzeile liefern
  assert.equal(pruefeConfig({ mandant: 't', home: '/h', register: 'r', inbox: 'i', port: 7400, auth: { rp_id: 'x.example', origin: 'https://x.example', tailscale_logins: ['a@b.c'] } }).auth.tailscale_proxy_uid, 0);
  // Auswertung der Socket-Tabelle
  const { uidAusTabelle } = await import('../server/auth/herkunft.mjs');
  const tabelle = [
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
    '   0: 0100007F:1C8E 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1001        0 11 1 0000000000000000 100 0 0 10 0',
    '   1: 0100007F:C350 0100007F:1C8E 01 00000000:00000000 00:00000000 00000000     0        0 12 1 0000000000000000 20 4 30 10 -1',
    '   2: 0100007F:1C8E 0100007F:C350 01 00000000:00000000 00:00000000 00000000  1001        0 13 1 0000000000000000 20 4 30 10 -1',
    '   3: 0100007F:C351 0100007F:1C8E 02 00000000:00000000 00:00000000 00000000     0        0 14 1 0000000000000000 20 4 30 10 -1',
  ].join('\n');
  assert.equal(uidAusTabelle(tabelle, { clientAdresse: '127.0.0.1', clientPort: 50000, serverAdresse: '127.0.0.1', serverPort: 7310 }), 0);
  assert.equal(uidAusTabelle(tabelle, { clientAdresse: '127.0.0.1', clientPort: 50001, serverAdresse: '127.0.0.1', serverPort: 7310 }), null, 'nicht aufgebaute Verbindung zählt nicht');
  assert.equal(uidAusTabelle(tabelle, { clientAdresse: '127.0.0.1', clientPort: 50002, serverAdresse: '127.0.0.1', serverPort: 7310 }), null, 'unbekannte Verbindung');
  assert.equal(uidAusTabelle('', { clientAdresse: '127.0.0.1', clientPort: 50000, serverAdresse: '127.0.0.1', serverPort: 7310 }), null);

  // Instanz, deren Proxy unter einem anderen Konto läuft als dieser Test: Die Kopfzeile ist dann gefälscht.
  const b = await starteApp(testConfig(f.heim, null, { mandant: 'm1', zustand: zustandIn('m1'), auth: authMit({ tailscale_proxy_uid: process.getuid() + 4242 }) }));
  try {
    assert.equal((await b.hole('/auth/status')).json.tailscale, 'nicht_freigegeben');
    assert.equal((await b.hole('/auth/anmeldung/optionen', { methode: 'POST', json: {} })).status, 403);
    for (let i = 0; i < 7; i++) assert.equal((await b.hole('/auth/anmeldung/pruefen', { methode: 'POST', json: { vorgang: 'erfunden', antwort: { id: 'x' } } })).status, 403);
    assert.ok(!b.log.some((z) => z.ereignis === 'anmeldung_gesperrt'), 'gefälschte Kopfzeile kann die Anmeldung nicht sperren');
    assert.equal((await b.hole('/entwurf/' + 'x'.repeat(32) + '/index.html')).status, 403);
    assert.ok(b.log.some((z) => z.ereignis === 'kopfzeile_fremde_herkunft'), 'Abweisung steht im Protokoll');
    assert.ok(!JSON.stringify(b.log).includes(LOGIN));
  } finally { await b.stopp(); }
  // Gegenprobe: dieselbe Kopfzeile vom erwarteten Konto gilt
  assert.equal((await a.hole('/auth/status')).json.tailscale, 'ok');

  // Sperre: erste Stufe höchstens 30 Sekunden, weitere Stufen länger, nach einer guten Anmeldung wieder von vorn
  let t = Date.now();
  const c = await starteApp(testConfig(f.heim, null, { mandant: 'm1b', zustand: zustandIn('m1b') }), { uhr: () => t });
  try {
    const { geraet } = await c.richteEin();
    const sperre = async () => {
      for (let i = 0; i < 5; i++) await c.meldeAn(geraet, { andererSchluessel: true });
      const r = await c.hole('/auth/anmeldung/optionen', { methode: 'POST', json: {} });
      assert.equal(r.status, 429);
      return r.json.warten_s;
    };
    const erste = await sperre();
    assert.ok(erste > 0 && erste <= 30, `erste Sperre ${erste} s`);
    t += erste * 1000 + 1000;
    const zweite = await sperre();
    assert.ok(zweite > erste && zweite <= 300, `zweite Sperre ${zweite} s`);
    t += zweite * 1000 + 1000;
    assert.equal((await c.meldeAn(geraet)).antwort.status, 200);
    assert.ok((await sperre()) <= 30, 'nach guter Anmeldung beginnt die Sperre wieder klein');
  } finally { await c.stopp(); }
});

// ───────────────────────── M2 ─────────────────────────

test('M2 Mindest-Sperrliste im Code gilt ohne Konfiguration; versteckte Ordner und das Home sind keine Wurzel; sperr_ordner des Registers gilt', async () => {
  const heim = f.heim;
  const w = erstellePfadWaechter(pruefeConfig({ mandant: 'm2', home: heim, register: '~/hq/cockpit/projekte.json', inbox: '~/hq/inbox', port: 7400, sperren: [], skills: ['~/.claude/skills', '~/.claude', '~/.claude/projects'], auth: authMit({}) }));
  for (const o of ['finanzen', 'finanzen/trading/chart.png', '.hermes', '.hermes/x.png', '.hindsight/x.png', '.ssh/id', '.gnupg/x', '.config/geheim.png', '.aws/credentials', '.claude', '.claude/.credentials.json', '.claude/projects/verlauf.md', '.claude/plans/plan.md', '.claude/agents/x.md']) {
    assert.ok(w.istGesperrt(path.join(heim, o)), `${o} muss ohne Konfiguration gesperrt sein`);
  }
  assert.ok(!w.istGesperrt(path.join(heim, '.claude/skills/memory-filing/SKILL.md')), 'konfigurierter Skill-Ordner bleibt lesbar');
  assert.ok(!w.istGesperrt(path.join(heim, 'projects/alpha/design/d2/kalender-a-390.png')));
  assert.equal(w.pruefeWurzel(path.join(heim, '.verborgen')), null, 'versteckter Ordner als Wurzel');
  assert.equal(w.pruefeWurzel(path.join(heim, 'projects/alpha/unter/.intern')), null, 'versteckter Unterordner als Wurzel');
  assert.equal(w.pruefeWurzel(heim), null, 'das Home selbst als Wurzel');
  assert.equal(w.pruefeWurzel(path.dirname(heim)), null, 'Ordner über dem Home als Wurzel');
  assert.equal(w.pruefeWurzel(path.join(heim, 'ideen')), path.join(heim, 'ideen'));
  assert.equal(w.pruefeWurzel(path.join(heim, '.claude/skills'), { versteckt: true }), path.join(heim, '.claude/skills'), 'Skill-Ordner aus der Konfiguration');
  assert.equal(w.pruefeWurzel(path.join(heim, '.claude'), { versteckt: true }), null);
  assert.equal(w.pruefeWurzel(path.join(heim, '.claude/projects'), { versteckt: true }), null, 'nur skills und agents sind unter .claude ausgenommen');

  // Über den Dienst: Konfiguration ohne Sperren, Register mit verbotenen Wurzeln
  const pfadeImIndex = dateien().map((d) => d.abs);
  assert.ok(pfadeImIndex.length > 20, 'Index gefüllt');
  for (const teil of ['/.claude/', '/.verborgen/', '/.ssh/', '/finanzen/', '/kunden/', '/.intern/', '/backups/', '/.config/']) {
    assert.deepEqual(pfadeImIndex.filter((x) => x.slice(f.heim.length).includes(teil)), [], `Dateien aus ${teil} im Index`);
  }
  assert.ok(!pfadeImIndex.includes(path.join(heim, 'lose.png')), 'Datei direkt im Home');
  assert.ok(pfadeImIndex.some((x) => x.startsWith(path.join(heim, 'ideen') + path.sep)), 'erlaubter weiterer Ordner bleibt');
  const kern = (await a.hole('/api/kern', { als })).json;
  assert.ok(!kern.skills.some((s) => s.name === 'buchhaltung'), 'Skill aus dem Finanz-Ordner');
  assert.ok(kern.skills.some((s) => s.name === 'memory-filing'), 'Skills aus dem konfigurierten Ordner bleiben');
  const alle = await a.hole('/api/artefakte', { als });
  assert.ok(!/plan aus einer sitzung|kunden|\.verborgen|lose\.png/i.test(alle.text));
});

// ───────────────────────── M3 ─────────────────────────

test('M3 Entwurf in der Sandbox ohne fremdes Netz: CSP erlaubt nur den eigenen Entwurfs-Pfad', async () => {
  const url = await entwurfUrl();
  const basis = ORIGIN + url.replace(/[^/]+$/, '');
  for (const n of ['index.html', 'app.js', 'stil.css']) {
    const r = await a.hole(url.replace(/[^/]+$/, '') + n);
    assert.equal(r.status, 200, n);
    const csp = r.kopf.get('content-security-policy');
    const d = Object.fromEntries(csp.split(';').map((x) => x.trim()).filter(Boolean).map((x) => { const [k, ...v] = x.split(/\s+/); return [k, v]; }));
    assert.deepEqual(d.sandbox, ['allow-scripts'], 'Sandbox ohne allow-same-origin');
    assert.deepEqual(d['default-src'], ["'none'"]);
    assert.deepEqual(d['connect-src'], [basis], 'connect-src nur der eigene Entwurf');
    for (const k of ['script-src', 'style-src', 'img-src', 'font-src', 'media-src', 'connect-src']) {
      assert.ok(Array.isArray(d[k]) && d[k].includes(basis), `${k} fehlt oder ohne eigenen Pfad`);
      for (const q of d[k]) assert.ok(q === basis || ["'unsafe-inline'", 'data:', 'blob:'].includes(q), `${k}: fremde Quelle ${q}`);
    }
    assert.ok(!d['connect-src'].includes('data:') && !d['script-src'].includes('data:') && !d['script-src'].includes('blob:'));
    for (const k of ['form-action', 'object-src', 'frame-src', 'base-uri']) assert.deepEqual(d[k], ["'none'"], k);
    assert.deepEqual(d['frame-ancestors'], ["'self'"]);
    assert.ok(!/\*|https:(\s|;|$)|http:(\s|;|$)/.test(csp), 'kein Platzhalter für fremde Adressen');
  }
});

// ───────────────────────── M4 ─────────────────────────

test('M4 systemd-Vorlage: fester Release-Ordner statt Arbeitsbaum, node mit festem Pfad, Härtung, die im Benutzer-Dienst wirkt', () => {
  const u = fs.readFileSync(path.join(REPO, 'systemd/agentic-os@.service'), 'utf8');
  const aktiv = u.split('\n').filter((z) => z && !z.startsWith('#'));
  const wert = (k) => aktiv.filter((z) => z.startsWith(k + '=')).map((z) => z.slice(k.length + 1));
  assert.deepEqual(wert('ExecStart'), ['/usr/bin/node %h/.local/lib/agentic-os/release/server/cli.mjs start %i']);
  assert.deepEqual(wert('WorkingDirectory'), ['%h/.local/lib/agentic-os/release']);
  assert.ok(!aktiv.some((z) => /projects\/|\/usr\/bin\/env/.test(z)), 'kein Start aus dem Arbeitsbaum, kein node aus dem PATH');
  const soll = {
    NoNewPrivileges: 'yes', UMask: '0077', RestrictAddressFamilies: 'AF_INET AF_UNIX', SystemCallArchitectures: 'native', LockPersonality: 'yes',
    RestrictRealtime: 'yes', RestrictSUIDSGID: 'yes', RestrictNamespaces: 'yes', SystemCallErrorNumber: 'EPERM',
  };
  for (const [k, v] of Object.entries(soll)) assert.deepEqual(wert(k), [v], k);
  assert.ok(wert('SystemCallFilter').includes('@system-service'));
  assert.ok(wert('SystemCallFilter').some((v) => v.startsWith('~') && v.includes('@privileged') && v.includes('@mount')));
  // Diese Schalter verhindern im Benutzer-Dienst den Start (218) oder brechen node – sie dürfen nicht aktiv sein.
  for (const k of ['MemoryDenyWriteExecute', 'PrivateDevices', 'ProtectKernelTunables', 'ProtectKernelModules', 'ProtectClock', 'CapabilityBoundingSet', 'ProcSubset']) assert.deepEqual(wert(k), [], k);
  // Und diese wirken im Benutzer-Dienst nicht: Sie stehen nicht als scheinbarer Schutz in der Vorlage.
  for (const k of ['ProtectSystem', 'ProtectHome', 'InaccessiblePaths', 'ReadWritePaths', 'PrivateTmp', 'IPAddressDeny']) assert.deepEqual(wert(k), [], k);
  assert.ok(!/\/home\//.test(u));
});

// ───────────────────────── M5 ─────────────────────────

test('M5 Geheimnis-Filter: Zuweisungen, Bearer, Verbindungs-URLs, JSON-Schlüssel, Kommandozeile – der Wert bleibt nie stehen', () => {
  const W = 'hunter2';
  const muss = [
    ['DB_PASS' + 'WORD=' + W, W], ['pass' + 'word: ' + W, W], ['Passwort: Sommer2026', 'Sommer2026'], ['SECRET_KEY=shortval1', 'shortval1'],
    ['export API_TOKEN="kurz99"', 'kurz99'], ['GITHUB_TOKEN=abc123', 'abc123'], ['PGPASS' + 'WORD=' + W + ' psql -h db', W],
    ['"pass' + 'word": "' + W + '"', W], ['{"db_pass":"' + W + '","user":"app"}', W], ['"apiKey": "abc123def"', 'abc123def'],
    ['{"auth":{"clientSecret":"s3cr3t"}}', 's3cr3t'], ['"private_key_passphrase":"' + W + '"', W], ['{\\"pass' + 'word\\": \\"' + W + '\\"}', W],
    ["client_secret: 'geheim-wert'", 'geheim-wert'], ['dbPassword: "' + W + '"', W], ['$db_pass = "kurz1";', 'kurz1'], ["'pass" + "word' => 'kurz1',", 'kurz1'],
    ['kennwort = Sommer2026', 'Sommer2026'], ['secrets:\n  jwt_secret: ' + W + 'zwei\n  name: x', W + 'zwei'], ['Passwort: geheimwort\nund', 'geheimwort'],
    ['Authorization: Bearer abc123def456', 'abc123def456'], ['Authorization: Basic dXNlcjpwYXNz', 'dXNlcjpwYXNz'], ['Bearer kurz1234abcd', 'kurz1234abcd'],
    ['curl -H "X-Api-Key: 9f8e7d6c" https://api.example/v1', '9f8e7d6c'],
    ['postgres://app:' + W + '@db.example:5432/app', W], ['redis://:' + W + '@127.0.0.1:6379/0', W], ['mysql://root:p@ss:wort9@db/x', 'ss:wort9'],
    ['mongodb+srv://nutzer:' + W + '@cluster0.example.net/db', W], ['https://api.example/v1?access_token=abc123def&x=1', 'abc123def'],
    ['Server=db;User Id=app;Pass' + 'word=' + W + ';', W], ['mysql --pass' + 'word ' + W + ' -u app', W], ['tool --token "kurz 99" los', 'kurz 99'],
    ['PASS' + 'WORD="zwei worte"', 'zwei worte'],
  ];
  for (const [roh, wert] of muss) {
    const r = maskiere(`Vorher ${roh} nachher`);
    assert.ok(r.treffer >= 1, `nicht erkannt: ${roh}`);
    assert.ok(!r.text.includes(wert), `Wert steht noch da: ${roh} → ${r.text}`);
    assert.ok(r.text.includes(MASKE), roh);
    assert.ok(r.text.startsWith('Vorher ') && r.text.endsWith(' nachher'), `Umgebung verändert: ${r.text}`);
  }
  // Gültiges JSON bleibt gültiges JSON (Entwürfe laufen durch den Filter)
  const j = JSON.parse(maskiere('{"name":"x","pass' + 'word":"' + W + '","apiKey":"abc123def","n":1}').text);
  assert.deepEqual(j, { name: 'x', ['pass' + 'word']: MASKE, apiKey: MASKE, n: 1 });
  // Gewöhnlicher Text und Code bleiben unverändert
  const bleibt = [
    'Passwort: bitte selbst setzen und nie weitergeben', 'Das Passwort wird nie gespeichert: nur der Hash.', 'Secret: wird beim Anbieter hinterlegt, nicht im Repo',
    'interface Zugang { pass' + 'word: string; token: string; key: number }', 'max_tokens: 4096', 'tokens=1200 je Anfrage', '--token-farbe: #1a2b3c;',
    '{ key: "home", label: "Start" }', 'const zeilen = liste.map((x) => <li key={x.id}>{x.name}</li>);', 'primary_key: id', 'cache_key: user-list',
    'Token: siehe Abschnitt 3', '<input type="pass' + 'word" name="pass' + 'word" autocomplete="current-pass' + 'word">', 'label: "Passwort"', '"pass' + 'word": ""',
    'ssh://git@github.com/org/repo.git', 'https://example.org/pfad@2x.png', 'http://localhost:7310/pfad?seite=2', 'Mail an info@example.org: Antwort folgt',
    'Bearer Token im Kopf mitschicken', 'Tastatur: de, Monkey=1, Turkey: 3', 'api_key: ${API_KEY}', 'pass' + 'word: process.env.DB_PASS', 'Zeit 12:30 Uhr, Format 16:9',
    'Authorization: nur für angemeldete Nutzer', 'tool --token <wert> --verbose', 'Der Parameter --token steht vor --datei',
  ];
  for (const h of bleibt) assert.deepEqual(maskiere(h), { text: h, treffer: 0 }, h);
  // Lange Zeichenketten ohne Treffer bleiben schnell (kein quadratisches Suchen; vorher brauchten 20.000 Zeichen „a.b-a.b-…“ 2 Sekunden)
  const t0 = Date.now();
  for (const lang of ['a.b-'.repeat(50000), 'ab_'.repeat(70000), 'pass'.repeat(50000), 'x'.repeat(200000), 'https://' + 'a:'.repeat(100000)]) assert.equal(maskiere(lang).treffer, 0);
  assert.ok(Date.now() - t0 < 5000, `Filter zu langsam: ${Date.now() - t0} ms`);
});

// ───────────────────────── M6 ─────────────────────────

test('M6 Entwurfs-Link gilt nur, solange die Sitzung lebt, aus der er stammt', async () => {
  const zweite = (await a.meldeAn(eing.geraet)).cookie;
  const urlZweite = await entwurfUrl(zweite);
  const urlErste = await entwurfUrl(als);
  assert.equal((await a.hole(urlZweite)).status, 200);
  assert.equal((await a.hole(urlZweite.replace(/[^/]+$/, 'stil.css'))).status, 200);
  assert.equal((await a.hole('/auth/abmelden', { methode: 'POST', json: {}, als: zweite })).status, 200);
  assert.equal((await a.hole(urlZweite)).status, 404, 'Link nach dem Abmelden');
  assert.equal((await a.hole(urlZweite.replace(/[^/]+$/, 'stil.css'))).status, 404, 'Nebendatei nach dem Abmelden');
  assert.equal((await a.hole(urlErste)).status, 200, 'Link einer anderen, lebenden Sitzung bleibt');

  // Ablauf der Sitzung (12 Stunden) beendet auch den Link, der kurz davor geholt wurde
  let t = Date.now();
  const b = await starteApp(testConfig(f.heim, null, { mandant: 'm6', zustand: zustandIn('m6') }), { uhr: () => t });
  try {
    const s = (await b.richteEin()).cookie;
    await b.app.index.hole();
    for (let i = 0; i < 7; i++) { t += 100 * 60 * 1000; assert.equal((await b.hole('/api/system', { als: s })).status, 200); }
    t += 15 * 60 * 1000; // 11 h 55 min
    const d = [...b.app.index.aktuell().dateien.values()].find((x) => x.art === 'entwurf');
    const url = (await b.hole('/api/entwurf/' + d.id, { als: s })).json.url;
    assert.equal((await b.hole(url)).status, 200);
    t += 10 * 60 * 1000; // 12 h 5 min: Sitzung abgelaufen, der Link wäre noch 20 Minuten gültig
    assert.equal((await b.hole(url)).status, 404, 'Link nach Ablauf der Sitzung');
  } finally { await b.stopp(); }
});

// ───────────────────────── Gering ─────────────────────────

test('G1 /auth/status verrät ohne geprüfte Identität weder Namen noch Einrichtung noch Sperre', async () => {
  for (const ts of [null, 'fremd@example.com']) {
    const st = (await a.hole('/auth/status', { ts })).json;
    assert.equal(st.tailscale, 'nicht_freigegeben');
    assert.equal(st.angemeldet, false);
    assert.equal(st.name, undefined, 'Anzeigename');
    assert.equal(st.eingerichtet, false, 'eingerichtet (obwohl ein Passkey da ist)');
    assert.equal(st.gesperrt_s, 0);
    assert.ok(!JSON.stringify(st).includes('Testzentrale'));
  }
  const ok = (await a.hole('/auth/status')).json;
  assert.equal(ok.name, 'Testzentrale'); assert.equal(ok.eingerichtet, true);
});

test('G2 Passkey entfernt: Sitzungen dieses Passkeys enden sofort, auch wenn ein anderer Prozess ihn entfernt hat', async () => {
  const cfg = testConfig(f.heim, null, { mandant: 'g2', zustand: zustandIn('g2') });
  const b = await starteApp(cfg);
  try {
    const erstes = await b.richteEin('Erstes');
    // zweiter Passkey direkt nach der Einrichtung (Ersatz), eigene Sitzung über Anmeldung
    const { neuesGeraet } = await import('./passkey-geraet.mjs');
    const zweitGeraet = neuesGeraet({ rpId: cfg.auth.rp_id, origin: cfg.auth.origin });
    const o = await b.hole('/auth/registrierung/optionen', { methode: 'POST', json: {}, als: erstes.cookie });
    assert.equal((await b.hole('/auth/registrierung/pruefen', { methode: 'POST', json: { vorgang: o.json.vorgang, antwort: zweitGeraet.registriere(o.json.optionen), name: 'Zweites' }, als: erstes.cookie })).status, 200);
    const zweite = (await b.meldeAn(zweitGeraet)).cookie;
    assert.equal((await b.hole('/api/system', { als: erstes.cookie })).status, 200);
    assert.equal((await b.hole('/api/system', { als: zweite })).status, 200);
    // wie „agentic-os passkeys --entfernen“: anderer Prozess, gleicher Zustandsordner
    assert.equal(erstellePasskeys({ config: cfg, zustand: erstelleZustand(cfg.zustand) }).entferne(erstes.geraet.id), 1);
    const r = await b.hole('/api/system', { als: erstes.cookie });
    assert.equal(r.status, 401, 'Sitzung des entfernten Passkeys');
    assert.equal((await b.hole('/auth/status', { als: erstes.cookie })).json.angemeldet, false);
    assert.equal((await b.hole('/api/system', { als: zweite })).status, 200, 'Sitzung des anderen Passkeys bleibt');
  } finally { await b.stopp(); }
});

test('G3 Viele offene Anmelde-Vorgänge verwerfen nur die ältesten, nicht alle', async () => {
  const b = await starteApp(testConfig(f.heim, null, { mandant: 'g3', zustand: zustandIn('g3') }));
  try {
    const { geraet } = await b.richteEin();
    const optionen = () => b.hole('/auth/anmeldung/optionen', { methode: 'POST', json: {} });
    for (let i = 0; i < 149; i++) await optionen();
    const meine = (await optionen()).json; // Vorgang Nr. 150
    for (let i = 0; i < 52; i++) await optionen(); // insgesamt 202 offene Vorgänge
    const r = await b.hole('/auth/anmeldung/pruefen', { methode: 'POST', json: { vorgang: meine.vorgang, antwort: geraet.melde(meine.optionen) } });
    assert.equal(r.status, 200, 'laufende Anmeldung wurde verworfen');
  } finally { await b.stopp(); }
});

test('G4 SVG über /f/ läuft durch den Text-Filter', async () => {
  const id = dateiId('logo-zugang.svg');
  assert.ok(id, 'SVG gelistet');
  const r = await a.hole('/f/' + id, { als });
  assert.equal(r.status, 200);
  assert.equal(r.kopf.get('content-type'), 'image/svg+xml');
  assert.match(r.kopf.get('content-security-policy'), /default-src 'none'.*sandbox/);
  assert.ok(!MUSTER[0].test(r.text), 'Geheimnis roh im SVG');
  assert.ok(r.text.includes(MASKE) && r.text.startsWith('<svg'));
  // andere Bilder bleiben unverändert (mit Range)
  const png = await a.hole('/f/' + dateiId('kalender-a-390.png'), { als });
  assert.equal(png.status, 200); assert.ok(png.roh.equals(PNG));
});

test('G6 hindsight.url darf nur auf diesen Rechner zeigen', () => {
  const cfg = (url) => pruefeConfig({ mandant: 'g6', home: '/h', register: 'r', inbox: 'i', port: 7400, hindsight: { url, bank: 'b' }, auth: authMit({}) });
  for (const url of ['http://hindsight.example:9177', 'https://10.0.0.5:9177', 'http://127.0.0.1.example.org:9177', 'http://localhost.example.org']) assert.throws(() => cfg(url), ConfigFehler, url);
  for (const url of ['http://127.0.0.1:9177', 'http://localhost:9177', 'http://[::1]:9177']) assert.doesNotThrow(() => cfg(url), url);
});
