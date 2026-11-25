// HTTP-Dienst: Zugriff (E7), Geheimnisse (E5), Finanzen (E6), Entwürfe in der Sandbox, Suche, zweite Instanz (E10).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { erzeugeEinladung } from '../server/auth/einladung.mjs';
import { aufraeumen, schreibe, MUSTER, PNG, GEHEIM, inboxKommando } from './hilfen.mjs';
import { baueHeim, testConfig, starteHindsight, starteApp, schreibeOberflaeche, ORIGIN, LOGIN } from './fixture.mjs';
import { neuesGeraet } from './passkey-geraet.mjs';

let f, hs, config, a, als, kern;
let jetzt = Date.now();
const uhr = () => jetzt;

before(async () => {
  f = baueHeim('http');
  schreibeOberflaeche(f.heim);
  hs = await starteHindsight();
  config = testConfig(f.heim, hs.url);
  a = await starteApp(config, { uhr });
  als = (await a.richteEin()).cookie;
  kern = (await a.hole('/api/kern', { als })).json;
});
after(async () => { await a.stopp(); await hs.stopp(); aufraeumen(f.heim); });

/** Anfrage mit unverändertem Pfad (fetch würde „..“ schon selbst auflösen). */
function roh(port, pfad, kopf = {}) {
  return new Promise((ok, fehler) => {
    const r = http.request({ host: '127.0.0.1', port, path: pfad, method: 'GET', headers: { host: `127.0.0.1:${port}`, 'tailscale-user-login': LOGIN, ...kopf } }, (res) => {
      let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => ok({ status: res.statusCode, text: t, kopf: res.headers }));
    });
    r.on('error', fehler); r.end();
  });
}
const dateiId = (name) => { for (const d of a.app.index.aktuell().dateien.values()) if (d.name === name) return d.id; return null; };

// ───────────────────────── E7 Zugriff ─────────────────────────

test('E7 Ohne Passkey-Sitzung liefert jede /api-Adresse 401 – auch unbekannte, auch mit erfundenem Cookie; Dateien ebenso', async () => {
  const pfade = ['/api', '/api/', '/api/kern', '/api/artefakte', '/api/artefakte/abc', '/api/skills/memory-filing', '/api/suche?q=kalender', '/api/system', '/api/datei/x/text',
    '/api/entwurf/x', '/api/gibt-es-nicht', '/api/kern/extra', `/f/${dateiId('angebot.pdf')}`, '/f/f00000000000000000000'];
  for (const p of pfade) {
    for (const cookie of [undefined, '__Host-aos-test=erfunden-erfunden-erfunden-erfunden', '__Host-aos-test=', 'anderes=1']) {
      const r = await a.hole(p, { als: cookie });
      assert.equal(r.status, 401, `${p} mit ${cookie}`);
      assert.equal(r.json.fehler, 'nicht_angemeldet');
      assert.equal(r.kopf.get('cache-control'), 'no-store');
    }
  }
  const post = await a.hole('/api/suche/gedaechtnis', { methode: 'POST', json: { q: 'kalender' } });
  assert.equal(post.status, 401);
  assert.equal((await a.hole('/api/kern', { als })).status, 200, 'mit Sitzung geht es');
});

test('E7 Der Dienst hört nur auf 127.0.0.1', () => {
  assert.equal(a.app.server.address().address, '127.0.0.1');
  assert.equal(a.app.server.address().family, 'IPv4');
});

test('Tailscale-Identität: ohne oder mit fremdem Konto 403, auch mit gültiger Sitzung; die Sitzung gilt nur für ihr Konto', async () => {
  assert.equal((await a.hole('/api/kern', { als, ts: null })).status, 401, 'ohne Kopfzeile passt die Sitzung zu keinem Konto');
  assert.equal((await a.hole('/api/kern', { als, ts: 'fremd@example.com' })).status, 401);
  const st = (await a.hole('/auth/status', { ts: 'fremd@example.com' })).json;
  assert.deepEqual([st.angemeldet, st.tailscale], [false, 'nicht_freigegeben']);
  assert.equal(st.passkeys, undefined);
  const o = await a.hole('/auth/anmeldung/optionen', { methode: 'POST', json: {}, ts: 'fremd@example.com' });
  assert.equal(o.status, 403); assert.equal(o.json.fehler, 'tailscale_konto_nicht_freigegeben');
  assert.equal((await a.hole('/auth/anmeldung/optionen', { methode: 'POST', json: {}, ts: null })).status, 403);
  assert.equal((await a.hole('/auth/status', { ts: LOGIN.toUpperCase() })).json.tailscale, 'ok', 'Groß-/Kleinschreibung egal');
});

test('Anmeldung: Einladung (einmalig, 10 Minuten) → Passkey → Sitzung; Cookie-Regeln; Ersatz-Passkey; Fehlerfälle', async () => {
  const heim2 = baueHeim('auth'); schreibeOberflaeche(heim2.heim);
  let t = Date.now();
  const cfg = testConfig(heim2.heim, null);
  const b = await starteApp(cfg, { uhr: () => t });
  try {
    let st = (await b.hole('/auth/status')).json;
    assert.deepEqual([st.angemeldet, st.eingerichtet, st.tailscale, st.name], [false, false, 'ok', 'Testzentrale']);
    assert.equal((await b.hole('/auth/anmeldung/optionen', { methode: 'POST', json: {} })).status, 409, 'noch kein Passkey');
    // Registrierung nur mit gültiger Einladung
    assert.equal((await b.hole('/auth/registrierung/optionen', { methode: 'POST', json: {} })).json.fehler, 'einladung_fehlt');
    assert.equal((await b.hole('/auth/registrierung/optionen', { methode: 'POST', json: { einladung: 'x'.repeat(43) } })).json.fehler, 'einladung_ungueltig');
    const alt = erzeugeEinladung(b.app.zustand, () => t - 11 * 60 * 1000).token;
    assert.equal((await b.hole('/auth/registrierung/optionen', { methode: 'POST', json: { einladung: alt } })).json.fehler, 'einladung_abgelaufen');
    // falsche Herkunft
    const einl = erzeugeEinladung(b.app.zustand, () => t).token;
    assert.equal((await b.hole('/auth/registrierung/optionen', { methode: 'POST', json: { einladung: einl }, kopf: { origin: 'https://boese.example' } })).status, 403);
    assert.equal((await b.hole('/auth/registrierung/optionen', { methode: 'POST', json: { einladung: einl }, kopf: { origin: undefined } })).status, 403);
    // Gerät ohne Nutzerprüfung (kein Face ID) wird abgelehnt, die Einladung bleibt gültig
    const geraet = neuesGeraet({ rpId: cfg.auth.rp_id, origin: ORIGIN });
    let o = (await b.hole('/auth/registrierung/optionen', { methode: 'POST', json: { einladung: einl } })).json;
    assert.equal(o.optionen.rp.id, 'cockpit.test.example'); assert.equal(o.optionen.authenticatorSelection.userVerification, 'required'); assert.equal(o.optionen.attestation, 'none');
    assert.equal((await b.hole('/auth/registrierung/pruefen', { methode: 'POST', json: { einladung: einl, vorgang: o.vorgang, antwort: geraet.registriere(o.optionen, { ohneNutzerpruefung: true }) } })).status, 400);
    o = (await b.hole('/auth/registrierung/optionen', { methode: 'POST', json: { einladung: einl } })).json;
    assert.equal((await b.hole('/auth/registrierung/pruefen', { methode: 'POST', json: { einladung: einl, vorgang: o.vorgang, antwort: geraet.registriere(o.optionen, { herkunft: 'https://boese.example' }) } })).status, 400, 'fremde Herkunft im Passkey');
    // richtig
    o = (await b.hole('/auth/registrierung/optionen', { methode: 'POST', json: { einladung: einl } })).json;
    const r = await b.hole('/auth/registrierung/pruefen', { methode: 'POST', json: { einladung: einl, vorgang: o.vorgang, antwort: geraet.registriere(o.optionen), name: 'iPhone <13>' } });
    assert.equal(r.status, 200, r.text);
    const sc = r.kopf.get('set-cookie');
    assert.match(sc, /^__Host-aos-test=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200$/);
    const c1 = sc.split(';')[0];
    assert.equal((await b.hole('/api/kern', { als: c1 })).status, 200);
    // Einladung ist verbraucht
    const zweites = neuesGeraet({ rpId: cfg.auth.rp_id, origin: ORIGIN });
    assert.equal((await b.hole('/auth/registrierung/optionen', { methode: 'POST', json: { einladung: einl } })).json.fehler, 'einladung_benutzt');
    // Ersatz-Passkey direkt danach über die Sitzung (10 Minuten)
    st = (await b.hole('/auth/status', { als: c1 })).json;
    assert.deepEqual([st.angemeldet, st.darf_registrieren, st.passkeys], [true, true, 1]);
    o = (await b.hole('/auth/registrierung/optionen', { methode: 'POST', json: {}, als: c1 })).json;
    assert.equal(o.optionen.excludeCredentials.length, 1, 'vorhandener Passkey wird ausgeschlossen');
    assert.equal((await b.hole('/auth/registrierung/pruefen', { methode: 'POST', json: { vorgang: o.vorgang, antwort: zweites.registriere(o.optionen), name: 'Ersatz' }, als: c1 })).json.anzahl, 2);
    t += 11 * 60 * 1000;
    assert.equal((await b.hole('/auth/registrierung/optionen', { methode: 'POST', json: {}, als: c1 })).status, 403, 'später nur noch mit neuer Einladung');
    // Zustand: Dateien 600, kein Klartext-Token, Gerätename bereinigt
    const zd = cfg.zustand;
    for (const n of ['passkeys.json', 'sitzungen.json', 'einladungen.json', 'instanz.json']) assert.equal(fs.statSync(path.join(zd, n)).mode & 0o777, 0o600, n);
    assert.ok(!fs.readFileSync(path.join(zd, 'sitzungen.json'), 'utf8').includes(c1.split('=')[1]));
    assert.ok(!fs.readFileSync(path.join(zd, 'einladungen.json'), 'utf8').includes(einl));
    assert.equal(JSON.parse(fs.readFileSync(path.join(zd, 'passkeys.json'), 'utf8')).schluessel[0].name, 'iPhone 13');

    // Anmelden mit dem Passkey
    const ok = await b.meldeAn(geraet);
    assert.equal(ok.antwort.status, 200); assert.equal((await b.hole('/api/system', { als: ok.cookie })).status, 200);
    // Fehlerfälle: falsche Signatur, fremde Herkunft, unbekannter Passkey, alter Vorgang
    assert.equal((await b.meldeAn(geraet, { andererSchluessel: true })).antwort.json.fehler, 'pruefung_fehlgeschlagen');
    assert.equal((await b.meldeAn(geraet, { herkunft: 'https://boese.example' })).antwort.status, 401);
    assert.equal((await b.meldeAn(neuesGeraet({ rpId: cfg.auth.rp_id, origin: ORIGIN }))).antwort.json.fehler, 'passkey_unbekannt');
    const opt = (await b.hole('/auth/anmeldung/optionen', { methode: 'POST', json: {} })).json;
    assert.equal(opt.optionen.allowCredentials.length, 2, 'angeboten werden genau die hinterlegten Passkeys');
    assert.equal(opt.optionen.userVerification, 'required');
    const antwort = geraet.melde(opt.optionen);
    assert.equal((await b.hole('/auth/anmeldung/pruefen', { methode: 'POST', json: { vorgang: opt.vorgang, antwort } })).status, 200);
    assert.equal((await b.hole('/auth/anmeldung/pruefen', { methode: 'POST', json: { vorgang: opt.vorgang, antwort } })).status, 401, 'Vorgang ist einmalig');
    // nach 5 Fehlversuchen kurz gesperrt
    await b.meldeAn(geraet, { andererSchluessel: true });
    const gesperrt = await b.hole('/auth/anmeldung/optionen', { methode: 'POST', json: {} });
    assert.equal(gesperrt.status, 429); assert.equal(gesperrt.json.fehler, 'gesperrt'); assert.ok(gesperrt.json.warten_s > 0 && gesperrt.json.warten_s <= 300);
    assert.ok((await b.hole('/auth/status')).json.gesperrt_s > 0);
    t += 5 * 60 * 1000 + 1000;
    assert.equal((await b.meldeAn(geraet)).antwort.status, 200);

    // Sitzung: 2 Stunden ohne Aktivität, 12 Stunden insgesamt
    const s1 = (await b.meldeAn(geraet)).cookie;
    t += 119 * 60 * 1000; assert.equal((await b.hole('/api/system', { als: s1 })).status, 200);
    t += 121 * 60 * 1000;
    const abgelaufen = await b.hole('/api/system', { als: s1 });
    assert.equal(abgelaufen.status, 401); assert.equal(abgelaufen.json.grund, 'abgelaufen');
    const s2 = (await b.meldeAn(geraet)).cookie;
    for (let i = 0; i < 7; i++) { t += 100 * 60 * 1000; assert.equal((await b.hole('/api/system', { als: s2 })).status, 200, `Stunde ${(i + 1) * 100 / 60}`); }
    t += 30 * 60 * 1000;
    assert.equal((await b.hole('/api/system', { als: s2 })).status, 401, 'nach 12 Stunden ist Schluss, auch bei Aktivität');
    // Abmelden
    const s3 = (await b.meldeAn(geraet)).cookie;
    const ab = await b.hole('/auth/abmelden', { methode: 'POST', json: {}, als: s3 });
    assert.match(ab.kopf.get('set-cookie'), /Max-Age=0/);
    assert.equal((await b.hole('/api/system', { als: s3 })).status, 401);
    // Protokoll: keine Tokens, keine Konten
    const logText = JSON.stringify(b.log);
    assert.ok(!logText.includes(einl) && !logText.includes(c1.split('=')[1]) && !logText.includes(LOGIN));
  } finally { await b.stopp(); aufraeumen(heim2.heim); }
});

test('Eingaben: nur GET/HEAD/POST, feste Adressen, JSON-Pflicht, Größenlimit', async () => {
  for (const m of ['PUT', 'DELETE', 'PATCH']) assert.equal((await a.hole('/api/kern', { als, methode: m })).status, 405, m);
  assert.equal((await a.hole('/api/kern', { als, methode: 'POST', json: {} })).status, 405);
  assert.equal((await a.hole('/', { methode: 'POST', json: {} })).status, 405);
  assert.equal((await roh(a.port, '/api/kern', { host: 'boese.example', cookie: als })).status, 421, 'fremder Host-Name (DNS-Rebinding)');
  assert.equal((await roh(a.port, '/', { host: 'cockpit.test.example' })).status, 200, 'eingetragene Adresse');
  const r = await fetch(a.basis + '/auth/anmeldung/optionen', { method: 'POST', headers: { 'tailscale-user-login': LOGIN, origin: ORIGIN, 'content-type': 'text/plain' }, body: '{}' });
  assert.equal(r.status, 415);
  const gross = await a.hole('/auth/anmeldung/pruefen', { methode: 'POST', json: { x: 'y'.repeat(70000) } });
  assert.equal(gross.status, 413);
  assert.equal((await a.hole('/api/kern', { als, kopf: { 'sec-fetch-site': 'cross-site' } })).status, 403, 'Aufruf von fremder Seite');
  assert.equal((await a.hole('/api/kern', { als, kopf: { 'sec-fetch-site': 'same-origin' } })).status, 200);
  const head = await a.hole('/api/kern', { als, methode: 'HEAD' });
  assert.equal(head.status, 200); assert.equal(head.text, '');
});

// ───────────────────────── E5 / E6 Geheimnisse und Finanzen ─────────────────────────

async function alleAntworten() {
  const texte = [];
  const hol = async (p, opt = {}) => { const r = await a.hole(p, { als, ...opt }); texte.push([p, r.text]); return r; };
  const k = (await hol('/api/kern')).json;
  await hol('/api/system');
  const liste = (await hol('/api/artefakte')).json;
  for (const x of liste.artefakte) {
    const d = (await hol(`/api/artefakte/${x.id}`)).json;
    for (const dat of d.dateien) if (['text', 'bericht', 'plan'].includes(dat.art)) await hol(`/api/datei/${dat.id}/text`);
  }
  for (const s of k.skills) await hol(`/api/skills/${encodeURIComponent(s.name)}`);
  for (const q of ['kalender', 'zugang', 'a', 'e', 'i', 'trading', 'finanzen', 'ledger', 'schlüssel', 'password', 'credentials', 'env', 'key', 'sk-ant', 'ghp']) {
    await hol(`/api/suche?q=${encodeURIComponent(q)}&limit=14`);
    for (const t of ['inbox', 'projekte', 'artefakte', 'skills', 'commits']) await hol(`/api/suche?q=${encodeURIComponent(q)}&typ=${t}&limit=14`);
  }
  for (const q of ['kalender', 'zugang schlüssel', 'trading depot', 'steuer']) await hol('/api/suche/gedaechtnis', { methode: 'POST', json: { q } });
  await hol('/auth/status');
  return texte;
}

test('E5 Muster-Suche über alle API-Antworten: 0 Treffer; verbotene Dateien werden nie gelistet', async () => {
  const texte = await alleAntworten();
  assert.ok(texte.length > 100, 'genug Antworten geprüft: ' + texte.length);
  const verboten = ['.env', 'produktion.env', 'config.local', 'kunde.png', 'kunden.pdf', 'zugang.key', 'server.pem', 'daten.sqlite', 'daten.db', 'fehler.log', 'riesig.png', 'zugangsdaten.png',
    'chart.png', 'aussen.png', '.credentials', 'verlauf.md', 'alt.png', 'buchhaltung', 'TESTTESTTEST', 'SuperGeheim', 'MIIEvTEST'];
  for (const [p, t] of texte) {
    for (const m of MUSTER) assert.ok(!m.test(t), `Muster ${m} in ${p}`);
    for (const v of verboten) assert.ok(!t.includes(v), `„${v}“ in ${p}`);
    assert.ok(!t.includes(f.heim), `absoluter Pfad in ${p}`);
  }
  assert.ok(texte.some(([, t]) => t.includes('[ausgeblendet]')), 'Ersetztes ist als ausgeblendet sichtbar');
  const sys = (await a.hole('/api/system', { als })).json;
  assert.ok(sys.ausgeblendet.geheimnis > 0 && sys.ausgeblendet.thema > 0, 'Treffer werden gezählt (ohne Wert)');
});

test('E6 Finanzen: „finanzen“, „trading“, „ledger“ kommen in keiner API-Antwort vor; Hindsight nur mit der einen Bank', async () => {
  const texte = await alleAntworten();
  for (const [p, t] of texte) assert.ok(!/finanzen|trading|ledger/i.test(t), `gesperrtes Thema in ${p}`);
  for (const x of hs.anfragen) assert.match(x.pfad, /^\/v1\/default\/banks\/testbank\//, 'nur die Bank aus der Konfiguration');
  const methoden = new Set(hs.anfragen.map((x) => `${x.methode} ${x.pfad.replace(/stand%3A.*/, 'stand:…')}`));
  assert.deepEqual([...methoden].sort(), ['GET /v1/default/banks/testbank/documents/stand:…', 'POST /v1/default/banks/testbank/memories/recall']);
  const protokoll = a.log.filter((z) => z.ereignis === 'hindsight_abruf' || z.ereignis === 'gedaechtnis_abruf');
  assert.ok(protokoll.length > 0 && protokoll.every((z) => z.bank === 'testbank'));
});

test('E5 Pfad-Tricks (../, URL-kodiert, doppelt kodiert, Backslash) liefern 404 – mit und ohne Sitzung', async () => {
  const id = dateiId('angebot.pdf');
  const tricks = ['/f/../../etc/passwd', '/f/..%2f..%2fetc%2fpasswd', '/f/%2e%2e/%2e%2e/etc/passwd', '/f/%252e%252e%252fetc', `/f/${id}/../../x`, `/f/${id}%00.png`, '/f/..\\..\\etc\\passwd',
    '/api/../f/x', '/api/artefakte/..%2f..%2f', '/api/datei/..%2f..%2f.env/text', '/..%2f..%2fetc/passwd', '/../../etc/passwd', '//etc/passwd', '/entwurf/../../etc/passwd',
    '/assets/..%2f..%2findex.html', '/api/kern/%2e%2e', '/f/%2E%2E%2F', '/.env', '/api/%5c..%5c'];
  for (const p of tricks) {
    for (const cookie of [als, undefined]) {
      const r = await roh(a.port, p, cookie ? { cookie } : {});
      assert.equal(r.status, 404, `${p} → ${r.status}`);
      assert.ok(!/root:|GEHEIM/.test(r.text));
    }
  }
  for (const p of ['/f/abc', '/f/f123', `/f/${id}x`, '/f/' + 'g'.repeat(21), '/f/f' + '0'.repeat(20), '/api/artefakte/a0000', '/api/datei/f00000000000000000000/text', '/api/skills/buchhaltung', '/api/entwurf/' + id]) {
    assert.equal((await a.hole(p, { als })).status, 404, p);
  }
});

test('E5 Dateien nur über Kennungen aus dem Index: richtige Kopfzeilen, Teilabruf, kein Rohtext für HTML/Markdown', async () => {
  const bild = await a.hole(`/f/${dateiId('kalender-a-390.png')}`, { als });
  assert.equal(bild.status, 200); assert.equal(bild.kopf.get('content-type'), 'image/png'); assert.ok(bild.roh.equals(PNG));
  assert.equal(bild.kopf.get('x-content-type-options'), 'nosniff'); assert.match(bild.kopf.get('content-security-policy'), /default-src 'none'.*sandbox/);
  assert.equal(bild.kopf.get('cross-origin-resource-policy'), 'same-origin'); assert.match(bild.kopf.get('cache-control'), /^private/);
  assert.equal((await a.hole(`/f/${dateiId('kalender-a-390.png')}`, { als, kopf: { 'if-none-match': bild.kopf.get('etag') } })).status, 304);
  const teil = await a.hole(`/f/${dateiId('film.mp4')}`, { als, kopf: { range: 'bytes=100-199' } });
  assert.equal(teil.status, 206); assert.equal(teil.kopf.get('content-range'), 'bytes 100-199/2000'); assert.equal(teil.roh.length, 100); assert.equal(teil.kopf.get('content-type'), 'video/mp4');
  assert.equal((await a.hole(`/f/${dateiId('film.mp4')}`, { als, kopf: { range: 'bytes=5000-' } })).status, 416);
  const doc = await a.hole(`/f/${dateiId('onepager.docx')}`, { als });
  assert.equal(doc.kopf.get('content-disposition'), `attachment; filename="onepager.docx"; filename*=UTF-8''onepager.docx`);
  const pdf = await a.hole(`/f/${dateiId('angebot-link.pdf')}`, { als });
  assert.equal(pdf.status, 200, 'Symlink mit Ziel im selben freigegebenen Ordner'); assert.equal(pdf.kopf.get('content-type'), 'application/pdf');
  assert.equal((await a.hole(`/f/${dateiId('index.html')}`, { als })).status, 404, 'HTML nie auf dem Cockpit-Ursprung');
  assert.equal((await a.hole(`/f/${dateiId('notiz.md')}`, { als })).status, 404, 'Markdown nur gefiltert');
  assert.equal((await a.hole(`/f/${dateiId('kalender-a-390.png')}`, { als, kopf: { 'sec-fetch-site': 'cross-site' } })).status, 403);
});

test('E5 Nachträglich getauschte Datei (Symlink auf Zugangsdaten oder Finanzen) wird beim Abruf abgewiesen', async () => {
  const ziel = f.p('projects/alpha/design/d2/kalender-b-390.png');
  const id = dateiId('kalender-b-390.png');
  assert.equal((await a.hole(`/f/${id}`, { als })).status, 200);
  fs.unlinkSync(ziel); fs.symlinkSync(f.p('.claude/.credentials.json'), ziel);
  try {
    const r = await a.hole(`/f/${id}`, { als });
    assert.equal(r.status, 404); assert.ok(!r.text.includes('accessToken'));
    fs.unlinkSync(ziel); fs.symlinkSync(f.p('finanzen/trading/chart.png'), ziel);
    assert.equal((await a.hole(`/f/${id}`, { als })).status, 404);
    fs.unlinkSync(ziel);
    assert.equal((await a.hole(`/f/${id}`, { als })).status, 404, 'gelöscht');
  } finally { try { fs.unlinkSync(ziel); } catch { /* schon weg */ } schreibe(ziel, PNG, new Date(Date.now() - 2 * 86400000 - 3 * 3600000)); }
});

test('Markdown-Berichte: gerendert ohne HTML-Durchlass, Geheimnisse ersetzt', async () => {
  const r = await a.hole(`/api/datei/${dateiId('notiz.md')}/text`, { als });
  assert.equal(r.status, 200);
  assert.ok(!/<script|<img|href="javascript/i.test(r.json.html));
  assert.match(r.json.html, /<h1>Notiz<\/h1>/);
  assert.match(r.json.html, /\[ausgeblendet\]/);
  const b = await a.hole(`/api/datei/${dateiId('BERICHT.md')}/text`, { als });
  assert.match(b.json.html, /<div class="tablewrap"/);
  assert.equal((await a.hole(`/api/datei/${dateiId('angebot.pdf')}/text`, { als })).status, 404);
});

// ───────────────────────── HTML-Entwürfe in der Sandbox ─────────────────────────

test('HTML-Entwurf: eigener Pfad, Sandbox-CSP ohne allow-same-origin, Nebendateien nur aus dem Entwurfs-Ordner, Zugang läuft ab', async () => {
  const z = await a.hole(`/api/entwurf/${dateiId('index.html')}`, { als });
  assert.equal(z.status, 200);
  assert.match(z.json.url, /^\/entwurf\/[A-Za-z0-9_-]{32}\/index\.html$/);
  const basis = z.json.url.replace(/index\.html$/, '');
  const seite = await a.hole(z.json.url); // ohne Cookie: der Entwurf bekommt das Cockpit-Cookie nie zu sehen
  assert.equal(seite.status, 200); assert.match(seite.text, /<h1>Entwurf<\/h1>/);
  const csp = seite.kopf.get('content-security-policy');
  assert.match(csp, /^sandbox allow-scripts; default-src 'none'; /); assert.match(csp, /; frame-ancestors 'self'$/);
  assert.ok(!csp.includes('allow-same-origin'));
  assert.equal(seite.kopf.get('x-frame-options'), null); assert.equal(seite.kopf.get('referrer-policy'), 'no-referrer'); assert.equal(seite.kopf.get('cache-control'), 'no-store');
  assert.equal(seite.kopf.get('set-cookie'), null);
  for (const [n, typ] of [['stil.css', 'text/css; charset=utf-8'], ['app.js', 'text/javascript; charset=utf-8'], ['fonts/schrift.woff2', 'font/woff2']]) {
    const r = await a.hole(basis + n);
    assert.equal(r.status, 200, n); assert.equal(r.kopf.get('content-type'), typ); assert.equal(r.kopf.get('content-security-policy'), csp); assert.equal(r.kopf.get('access-control-allow-origin'), '*');
  }
  for (const n of ['.geheim/x.css', 'zugang.env', 'gibt-es-nicht.css', 'unterordner/', '']) assert.equal((await a.hole(basis + n)).status, 404, n);
  for (const n of ['../angebot.pdf', '../.env', '../../../../.claude/.credentials.json', '..%2f.env', '%2e%2e/angebot.pdf', '../private/kunde.png']) assert.equal((await roh(a.port, basis + n)).status, 404, n);
  assert.equal((await a.hole('/entwurf/' + 'x'.repeat(32) + '/index.html')).status, 404, 'erfundener Zugang');
  assert.equal((await a.hole(z.json.url, { ts: null })).status, 403, 'ohne Tailscale-Konto');
  assert.equal((await a.hole(z.json.url, { methode: 'POST', json: {} })).status, 405);
  // die Cockpit-Seiten selbst dürfen nirgends eingebettet werden
  assert.match((await a.hole('/')).kopf.get('content-security-policy'), /frame-ancestors 'none'/);
  jetzt += 31 * 60 * 1000;
  assert.equal((await a.hole(z.json.url)).status, 404, 'Zugang nach 30 Minuten abgelaufen');
  assert.equal((await a.hole('/api/system', { als })).status, 200, 'die Sitzung selbst gilt weiter');
});

// ───────────────────────── Oberfläche und Kopfzeilen ─────────────────────────

test('Oberfläche: strenge CSP, keine Daten ohne Anmeldung, Einzelseiten-Adressen, feste Dateitabelle', async () => {
  const start = await a.hole('/', { ts: null });
  assert.equal(start.status, 200, 'die leere Hülle lädt immer (sie zeigt dann „nicht freigegeben“)');
  assert.equal(start.kopf.get('content-security-policy'), "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src 'self'; media-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  for (const [k, v] of [['x-content-type-options', 'nosniff'], ['referrer-policy', 'no-referrer'], ['x-frame-options', 'DENY'], ['cross-origin-opener-policy', 'same-origin'], ['strict-transport-security', 'max-age=31536000'], ['cache-control', 'no-cache']]) assert.equal(start.kopf.get(k), v, k);
  for (const p of ['/inbox', '/inbox/20261112-160503_alpha_x', '/artefakte/a123/4', '/projekte/alpha', '/skills/memory-filing', '/anmeldung', '/einladung', '/system']) {
    const r = await a.hole(p);
    assert.equal(r.status, 200, p); assert.equal(r.text, start.text);
  }
  const js = await a.hole('/assets/app-abc.js');
  assert.equal(js.kopf.get('cache-control'), 'public, max-age=31536000, immutable'); assert.match(js.kopf.get('content-type'), /^text\/javascript/);
  for (const p of ['/assets/fehlt.js', '/index.php', '/robots.txt', '/favicon.ico']) assert.equal((await a.hole(p)).status, 404, p);
  assert.ok(!start.text.includes('alpha') && !start.text.includes('Kalender'), 'die Hülle enthält keine Daten');
});

test('Kern-Daten: Register, Inbox, Stände, Commits, Skills, Agenten, Orbit, Systemzeile; ETag und gzip', async () => {
  const r = await a.hole('/api/kern', { als });
  const k = r.json;
  assert.deepEqual(k.register.projekte.map((p) => p.slug), ['alpha', 'beta', 'gamma']);
  assert.equal(k.register.projekte[0].repo, '~/projects/alpha'); assert.equal(k.register.projekte[0].repoAbs, undefined);
  assert.equal(k.inbox.length, 4); assert.equal(k.fehler.length, 2);
  assert.deepEqual(k.system.quellen.map((q) => q.id), ['register', 'git', 'dateien', 'hindsight', 'skills', 'inbox']);
  assert.ok(k.system.quellen.every((q) => q.ok));
  assert.equal(k.system.anzeige_name, 'Testzentrale'); assert.equal(k.system.gedaechtnis, true); assert.equal(k.system.agenten_live, false);
  assert.equal(k.agenten.length, 5); assert.ok(k.orbit.objekte.length > 0); assert.equal(k.orbit.tage, 7);
  // D1j: Projekte im Orbit, Objekte gerecht verteilt (höchstens 60 Punkte), Urheber-Namen fertig vom Server
  assert.deepEqual(k.orbit.projekte.map((p) => p.slug), ['alpha', 'beta', 'gamma']);
  const beta = k.orbit.projekte.find((p) => p.slug === 'beta');
  assert.equal(beta.gedaempft, true); assert.equal(beta.offen, 1);
  assert.ok(k.orbit.projekte.every((p) => typeof p.neu === 'number'), 'neu je Projekt');
  assert.ok(k.orbit.objekte.filter((o) => !o.sammel).length <= 60);
  assert.ok(k.orbit.objekte.filter((o) => !o.sammel).every((o) => Number.isInteger(o.rang) && !('neu' in o)));
  assert.ok(k.artefakte_anzahl > 5); assert.ok(k.artefakte_letzte.alpha.length === 4 && k.artefakte_letzte.alpha[0].dateien.length <= 4);
  assert.equal(k.urheber.coder, 'Coder', 'Name aus der Konfiguration gewinnt');
  for (const o of k.orbit.objekte) assert.equal(typeof k.urheber[o.agent], 'string', 'Urheber-Name für ' + o.agent);
  assert.ok(typeof k.neu.artefakte === 'number' && !Number.isNaN(Date.parse(k.neu.seit)));
  assert.equal(k.suchIndex, undefined); assert.equal(k.dateien, undefined); assert.equal(k.registerIntern, undefined);
  const etag = r.kopf.get('etag');
  assert.equal((await a.hole('/api/kern', { als, kopf: { 'if-none-match': etag } })).status, 304);
  const gz = await fetch(a.basis + '/api/kern', { headers: { cookie: als, 'tailscale-user-login': LOGIN, 'accept-encoding': 'gzip' } });
  assert.equal(gz.headers.get('content-encoding'), 'gzip');
  const liste = (await a.hole('/api/artefakte?projekt=alpha&art=bild', { als })).json;
  assert.ok(liste.artefakte.length >= 2 && liste.artefakte.every((x) => x.projekt === 'alpha' && x.art === 'bild' && x.dateien.length <= 4));
  assert.ok(liste.artefakte.find((x) => x.anzahl === 12));
  const detail = (await a.hole(`/api/artefakte/${liste.artefakte.find((x) => x.anzahl === 12).id}`, { als })).json;
  assert.equal(detail.dateien.length, 12); assert.deepEqual(detail.dateien[0].bild, { w: 1, h: 1 });
  assert.equal((await a.hole('/api/artefakte?projekt=-', { als })).json.artefakte.every((x) => x.projekt === null), true);
  const skill = (await a.hole('/api/skills/memory-filing', { als })).json;
  assert.equal(skill.diff[0].datei, 'memory-filing/SKILL.md'); assert.equal(skill.commit.length, 7);
});

// ───────────────────────── Suche ─────────────────────────

test('Such-API: Gruppen mit Trefferzahl, Grenzen für Eingaben, Suchwort steht nie im Protokoll', async () => {
  const r = await a.hole('/api/suche?q=kalender&typ=alle&limit=4', { als });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json).sort(), ['dauer_ms', 'gruppen', 'index_alter_s', 'q']);
  assert.ok(r.json.gruppen.length >= 3 && r.json.gruppen.every((g) => g.treffer.length <= 4 && g.gesamt >= g.treffer.length));
  assert.equal((await a.hole('/api/suche?q=kalender&typ=commits&limit=99', { als })).json.gruppen[0].gruppe, 'commits');
  for (const p of ['/api/suche', '/api/suche?q=', '/api/suche?q=' + 'x'.repeat(121), '/api/suche?q=a&typ=gedaechtnis', '/api/suche?q=a&typ=unsinn']) assert.equal((await a.hole(p, { als })).status, 400, p);
  await a.hole('/api/suche?q=einzigartigessuchwort123', { als });
  assert.ok(!JSON.stringify(a.log).includes('einzigartigessuchwort123'), 'Suchwort im Protokoll');
});

test('Gedächtnis-Suche: enger Aufruf, Sperrliste verwirft Treffer, Text-Filter, Zwischenspeicher, Grenzen, Ausfall', async () => {
  const vorher = hs.anfragen.filter((x) => x.methode === 'POST').length;
  const r = await a.hole('/api/suche/gedaechtnis', { als, methode: 'POST', json: { q: 'kalender entscheidung xyz', limit: 6 } });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.quelle, 'hindsight');
  assert.deepEqual(r.json.treffer.map((t) => t.titel), ['Für ALPHA wurde entschieden, den Kalender zuerst zu bauen.', 'Kalender-Zugang: der Schlüssel lautet [ausgeblendet] und gilt bis Dezember.'], 'Depot, Steuer und gesperrter Tag sind verworfen');
  assert.equal(r.json.treffer[0].ziel, '/projekte/alpha'); assert.deepEqual(r.json.treffer[0].orbit_ids, ['projekt:alpha']); assert.equal(r.json.treffer[0].gruppe, 'gedaechtnis');
  assert.ok(r.json.treffer.every((t) => t.snippet.length <= 240 && /^mem:[0-9a-f]{16}$/.test(t.id)));
  const anfrage = hs.anfragen.filter((x) => x.methode === 'POST').pop();
  const koerper = JSON.parse(anfrage.koerper);
  assert.equal(koerper.query, 'kalender entscheidung xyz'); assert.equal(koerper.budget, 'low'); assert.equal(koerper.trace, false);
  assert.deepEqual(koerper.tag_groups, [{ not: { tags: ['finanz-tag'], match: 'any_strict' } }]);
  await a.hole('/api/suche/gedaechtnis', { als, methode: 'POST', json: { q: 'kalender entscheidung xyz', limit: 6 } });
  assert.equal(hs.anfragen.filter((x) => x.methode === 'POST').length, vorher + 1, 'zweite gleiche Anfrage kommt aus dem Zwischenspeicher (60 s)');
  assert.ok(!JSON.stringify(a.log).includes('entscheidung xyz'), 'Suchanfrage wird nicht protokolliert');
  const z = a.log.filter((x) => x.ereignis === 'gedaechtnis_abruf').pop();
  assert.deepEqual([z.bank, z.treffer, z.verworfen], ['testbank', 2, 3]);
  // gesperrte Anfrage geht gar nicht erst hinaus
  const n = hs.anfragen.length;
  assert.deepEqual((await a.hole('/api/suche/gedaechtnis', { als, methode: 'POST', json: { q: 'mein depot' } })).json.treffer, []);
  assert.equal(hs.anfragen.length, n);
  assert.equal((await a.hole('/api/suche/gedaechtnis', { als, methode: 'POST', json: { q: 'ab' } })).status, 400);
  assert.equal((await a.hole('/api/suche/gedaechtnis', { als, methode: 'POST', json: { q: 'kalender' }, kopf: { origin: 'https://boese.example' } })).status, 403);
  hs.ausfall(true);
  try {
    const aus = await a.hole('/api/suche/gedaechtnis', { als, methode: 'POST', json: { q: 'etwas anderes' } });
    assert.ok([502, 504].includes(aus.status)); assert.ok(['ausfall', 'zeitlimit'].includes(aus.json.fehler));
    // zweiter Fehler in Folge: der Aufruf pausiert 5 Minuten, damit sich im Gedächtnis-Dienst nichts staut
    await a.hole('/api/suche/gedaechtnis', { als, methode: 'POST', json: { q: 'noch etwas anderes' } });
    const m = hs.anfragen.length;
    const pause = await a.hole('/api/suche/gedaechtnis', { als, methode: 'POST', json: { q: 'drittes suchwort' } });
    assert.equal(pause.status, 503); assert.equal(pause.json.fehler, 'pausiert');
    assert.equal(hs.anfragen.length, m, 'während der Pause geht nichts hinaus');
  } finally { hs.ausfall(false); }
  jetzt += 5 * 60 * 1000 + 1000;
  assert.equal((await a.hole('/api/suche/gedaechtnis', { als, methode: 'POST', json: { q: 'drittes suchwort' } })).status, 200, 'nach der Pause wieder erreichbar');
  let letzter;
  for (let i = 0; i < 32; i++) letzter = await a.hole('/api/suche/gedaechtnis', { als, methode: 'POST', json: { q: 'kalender entscheidung xyz' } });
  assert.equal(letzter.status, 429, 'höchstens 30 je Minute');
  // abgeschaltet: Adresse gibt es nicht
  const heim3 = baueHeim('ohne-ged'); schreibeOberflaeche(heim3.heim);
  const c = await starteApp(testConfig(heim3.heim, hs.url, { gedaechtnis: { aktiv: false } }));
  try {
    const cc = (await c.richteEin()).cookie;
    assert.equal((await c.hole('/api/suche/gedaechtnis', { als: cc, methode: 'POST', json: { q: 'kalender' } })).status, 404);
    assert.equal((await c.hole('/api/kern', { als: cc })).json.system.gedaechtnis, false);
  } finally { await c.stopp(); aufraeumen(heim3.heim); }
});

test('Urheber: ohne „coder“ in der Konfiguration behalten Commits ihre Marke, der Name kommt aus den Identitäten', async () => {
  const heim4 = baueHeim('ohne-coder'); schreibeOberflaeche(heim4.heim);
  const c = await starteApp(testConfig(heim4.heim, hs.url, { agenten: config.agenten.filter((x) => x.id !== 'coder') }));
  try {
    const cc = (await c.richteEin()).cookie;
    const k = (await c.hole('/api/kern', { als: cc })).json;
    assert.ok(!k.agenten.some((l) => l.agent.id === 'coder'));
    const commits = k.orbit.objekte.filter((o) => o.art === 'commit');
    assert.ok(commits.length > 0 && commits.some((o) => o.agent === 'coder'), 'Commit-Objekte behalten agent: coder');
    assert.equal(k.urheber.coder, 'Umsetzung');
    const r = (await c.hole('/api/suche?q=varianten&typ=commits', { als: cc })).json;
    const t = r.gruppen.find((g) => g.gruppe === 'commits').treffer[0];
    assert.match(t.meta, /Umsetzung/);
  } finally { await c.stopp(); aufraeumen(heim4.heim); }
});

// ───────────────────────── E10 Mandanten ─────────────────────────

test('E10 Zweite Instanz mit eigener Konfiguration und eigenem Ordner läuft parallel und zeigt nur ihre Daten', async () => {
  const heim2 = baueHeim('zwei'); schreibeOberflaeche(heim2.heim);
  // eigener Bestand: anderes Register, andere Inbox
  const reg = JSON.parse(fs.readFileSync(heim2.hq.register, 'utf8'));
  reg.projekte = [{ slug: 'kunde-eins', name: 'Kunde Eins', status: 'aktiv', repo: null, artefakt_ordner: [], research_stichworte: ['kunde'], hindsight_stand: 'stand:kunde-eins' }];
  reg.weitere_ordner = []; reg.research_ordner = null;
  fs.writeFileSync(heim2.hq.register, JSON.stringify(reg));
  for (const n of fs.readdirSync(heim2.hq.inbox)) fs.unlinkSync(path.join(heim2.hq.inbox, n));
  inboxKommando(heim2.heim, ['frage', '--agent', 'hq', '--projekt', 'kunde-eins', '--titel', 'Nur beim zweiten Mandanten', '--text', 'ok']);
  const cfg2 = testConfig(heim2.heim, null, { mandant: 'zwei', anzeige_name: 'Kunde Eins', zustand: path.join(heim2.heim, '.local/share/agentic-os/zwei'), skills: [], projekte_ordner: null });
  const b = await starteApp(cfg2);
  try {
    assert.notEqual(b.port, a.port);
    const c2 = (await b.richteEin()).cookie;
    assert.match(c2, /^__Host-aos-zwei=/);
    const k2 = (await b.hole('/api/kern', { als: c2 })).json;
    const k1 = (await a.hole('/api/kern', { als })).json;
    assert.deepEqual(k2.register.projekte.map((p) => p.slug), ['kunde-eins']);
    assert.deepEqual(k2.inbox.map((e) => e.titel), ['Nur beim zweiten Mandanten']);
    assert.equal(k2.system.anzeige_name, 'Kunde Eins');
    assert.equal(k2.artefakte_anzahl, 0); assert.equal(k2.skills.length, 0);
    assert.ok(!JSON.stringify(k2).includes('Farbwahl') && !JSON.stringify(k2).includes('alpha'));
    assert.deepEqual(k1.register.projekte.map((p) => p.slug), ['alpha', 'beta', 'gamma']);
    assert.ok(!JSON.stringify(k1).includes('Kunde Eins'));
    // Sitzungen gelten nur für die eigene Instanz
    assert.equal((await b.hole('/api/kern', { als })).status, 401);
    assert.equal((await a.hole('/api/kern', { als: c2 })).status, 401);
    assert.equal((await a.hole('/api/kern', { als: c2.replace('zwei', 'test') })).status, 401);
    assert.notEqual(cfg2.zustand, config.zustand);
    assert.ok(fs.existsSync(path.join(cfg2.zustand, 'passkeys.json')) && fs.existsSync(path.join(config.zustand, 'passkeys.json')));
  } finally { await b.stopp(); aufraeumen(heim2.heim); }
});
